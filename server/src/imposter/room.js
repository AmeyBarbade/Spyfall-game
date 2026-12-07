import crypto from 'crypto'
import { generateRoomCode } from '../mafia/roomManager.js'
import { selectFairImposters, selectStartingSpeaker, tallyMainVotes, tallyTieVotes } from './rules.js'

export const IMPOSTER_MAX_PLAYERS = 20
export const IMPOSTER_MIN_PLAYERS = 3
const LOBBY_GRACE_MS = 60_000
const HOST_HANDOVER_MS = 20_000
const EMPTY_ROOM_TTL_MS = 5 * 60 * 1000
const MAX_ROOM_AGE_MS = 12 * 60 * 60 * 1000
const AUTO_TALLY_DELAY_MS = 500 // same half-second pause the host's phone used before tallying

/**
 * One online Imposter room. Phases follow the original screens:
 * LOBBY → REVEAL (onlineReveal) → SPEAKER → VOTING → TIE_BREAKER → RESULT → LOBBY
 */
export class ImposterRoom {
  constructor({ code, nsp, logger, hostName, gameName, totalPlayers, numImposters, passExpiresAt }) {
    this.code = code
    this.nsp = nsp
    this.logger = logger
    this.createdAt = Date.now()
    this.emptySince = null
    this.passExpiresAt = passExpiresAt
    this.gameName = gameName
    this.totalPlayers = totalPlayers
    this.numImposters = numImposters
    this.phase = 'LOBBY'
    this.players = new Map() // id → { id, name, sessionToken, joinedAt, connected, socketId, leaveTimer }
    this.sessions = new Map()
    this.hostId = null
    this.pendingWord = null // { word, category } chosen by the host on the category screen
    this.recentImposterHistory = []
    this.round = null
    this.timer = null
    this.addPlayer(hostName)
  }

  // ─── Players ───────────────────────────────────────────────────────

  nameTaken(name) {
    const lower = name.toLowerCase()
    return [...this.players.values()].some((p) => p.name.toLowerCase() === lower)
  }

  addPlayer(name) {
    const player = {
      id: crypto.randomUUID(),
      name,
      sessionToken: crypto.randomBytes(24).toString('base64url'),
      joinedAt: Date.now(),
      connected: false,
      socketId: null,
      leaveTimer: null,
    }
    this.players.set(player.id, player)
    this.sessions.set(player.sessionToken, player.id)
    if (!this.hostId) this.hostId = player.id
    return player
  }

  removePlayer(playerId) {
    const player = this.players.get(playerId)
    if (!player) return
    clearTimeout(player.leaveTimer)
    this.players.delete(playerId)
    this.sessions.delete(player.sessionToken)
    if (this.hostId === playerId) this.promoteHost()
    if (this.round) this.checkVotesComplete()
  }

  promoteHost() {
    const next = [...this.players.values()].sort((a, b) => (b.connected - a.connected) || a.joinedAt - b.joinedAt)[0]
    this.hostId = next ? next.id : null
  }

  bindSocket(playerId, socketId) {
    const player = this.players.get(playerId)
    const previous = player.socketId && player.socketId !== socketId ? player.socketId : null
    clearTimeout(player.leaveTimer)
    player.leaveTimer = null
    player.socketId = socketId
    player.connected = true
    this.emptySince = null
    return previous
  }

  handleSocketDisconnect(playerId, socketId) {
    const player = this.players.get(playerId)
    if (!player || player.socketId !== socketId) return
    player.socketId = null
    player.connected = false
    if (![...this.players.values()].some((p) => p.connected)) this.emptySince = Date.now()
    if (this.hostId === playerId) {
      // A refresh shouldn't cost the host their crown: hand the controls over only if they stay away.
      clearTimeout(this.hostTimer)
      this.hostTimer = setTimeout(() => {
        const host = this.players.get(this.hostId)
        if (host && !host.connected && [...this.players.values()].some((p) => p.connected)) {
          this.promoteHost()
          this.broadcast()
        }
      }, HOST_HANDOVER_MS)
    }
    // People who drop out of the lobby are removed after a minute; mid-round they keep their seat.
    if (this.phase === 'LOBBY') {
      player.leaveTimer = setTimeout(() => {
        if (!player.connected) {
          this.removePlayer(playerId)
          this.broadcast()
        }
      }, LOBBY_GRACE_MS)
    }
    this.broadcast()
  }

  getPlayerBySession(token) {
    const id = this.sessions.get(token)
    return id ? this.players.get(id) : null
  }

  hasValidPass(now = Date.now()) {
    return this.passExpiresAt === null || this.passExpiresAt > now
  }

  // ─── Round flow (host actions) ─────────────────────────────────────

  setWord(word, category) {
    this.pendingWord = { word, category }
  }

  /** Host taps Start Round in the lobby. */
  startRound() {
    if (this.phase !== 'LOBBY') return 'The round has already started.'
    const names = [...this.players.values()].sort((a, b) => a.joinedAt - b.joinedAt).map((p) => p.name)
    if (names.length < IMPOSTER_MIN_PLAYERS) return `Waiting for at least ${IMPOSTER_MIN_PLAYERS} players.`
    if (!this.pendingWord) return 'Pick categories for this round first.'

    const roles = selectFairImposters(names, this.numImposters, this.recentImposterHistory)
    const chosen = roles.filter((p) => p.isImposter).map((p) => p.name)
    if (chosen.length) this.recentImposterHistory = [...this.recentImposterHistory, chosen].slice(-5)

    this.round = {
      players: roles, // [{ name, isImposter }]
      secretWord: this.pendingWord.word,
      category: this.pendingWord.category || 'General',
      startingPlayer: null,
      votes: {}, // voterName → [targetNames]
      tie: null, // { candidates, locked, slots, round, votes: { voterName: targetName } }
      result: null,
    }
    this.pendingWord = null
    this.phase = 'REVEAL'
    return null
  }

  startDiscussion() {
    if (this.phase !== 'REVEAL') return 'Not on the reveal screen.'
    this.round.startingPlayer = selectStartingSpeaker(this.round.players)
    this.phase = 'SPEAKER'
    return null
  }

  startVoting() {
    if (this.phase !== 'SPEAKER') return 'Not on the speaker screen.'
    this.round.votes = {}
    this.round.tie = null
    this.phase = 'VOTING'
    return null
  }

  roundNames() {
    return this.round ? this.round.players.map((p) => p.name) : []
  }

  /** Number of votes each player must pick: one per imposter, never more than the other players. */
  votesPerPlayer() {
    return Math.min(Math.max(1, this.numImposters), Math.max(1, this.roundNames().length - 1))
  }

  castVote(voterName, targets) {
    if (this.phase !== 'VOTING') return 'Voting is not open.'
    const names = this.roundNames()
    if (!names.includes(voterName)) return 'You are not playing this round.'
    if (this.round.votes[voterName]) return 'You already voted.'
    const unique = [...new Set(targets)]
    if (unique.length !== this.votesPerPlayer()) return `Pick ${this.votesPerPlayer()} player(s).`
    if (unique.some((t) => t === voterName || !names.includes(t))) return 'Invalid vote.'
    this.round.votes[voterName] = unique
    this.checkVotesComplete()
    return null
  }

  castTieVote(voterName, target) {
    if (this.phase !== 'TIE_BREAKER') return 'No tie-breaker running.'
    if (!this.roundNames().includes(voterName)) return 'You are not playing this round.'
    if (!this.round.tie.candidates.includes(target) || target === voterName) return 'Invalid vote.'
    this.round.tie.votes[voterName] = target // can be changed until the runoff is decided
    this.checkVotesComplete()
    return null
  }

  /** Votes still needed come from round players who are still in the room. */
  votersPresent() {
    const present = new Set([...this.players.values()].map((p) => p.name))
    return this.roundNames().filter((n) => present.has(n))
  }

  checkVotesComplete() {
    if (!this.round) return
    const ballots = this.phase === 'VOTING' ? this.round.votes : this.phase === 'TIE_BREAKER' ? this.round.tie.votes : null
    if (!ballots) return
    const needed = this.votersPresent()
    if (needed.length >= 2 && needed.every((n) => ballots[n])) {
      clearTimeout(this.timer)
      const phase = this.phase
      this.timer = setTimeout(() => {
        if (this.phase === phase) {
          this.phase === 'VOTING' ? this.evaluateVotes() : this.evaluateTieVotes()
          this.broadcast()
        }
      }, AUTO_TALLY_DELAY_MS)
    }
  }

  /** Host: "Player disconnected? Force tally" (needs at least 2 votes, like before). */
  forceTally() {
    if (this.phase !== 'VOTING') return 'Voting is not open.'
    if (Object.keys(this.round.votes).length < 2) return 'Wait for at least 2 votes.'
    this.evaluateVotes()
    return null
  }

  /** Host: "Finalize votes" in the tie-breaker (needs at least 1 vote, like before). */
  finalizeTieBreaker() {
    if (this.phase !== 'TIE_BREAKER') return 'No tie-breaker running.'
    if (Object.keys(this.round.tie.votes).length === 0) return 'Wait for at least 1 vote.'
    this.evaluateTieVotes()
    return null
  }

  evaluateVotes() {
    const outcome = tallyMainVotes(this.roundNames(), this.round.votes, this.numImposters)
    if (!outcome) return
    if (outcome.result) this.finish(outcome.result, outcome.count, false)
    else this.startTie(outcome.tie, 1)
  }

  evaluateTieVotes() {
    const outcome = tallyTieVotes(this.round.tie, this.round.tie.votes)
    if (outcome.result) this.finish(outcome.result, outcome.count, true)
    else this.startTie(outcome.revote, this.round.tie.round + 1)
  }

  startTie(tie, round) {
    this.round.tie = { ...tie, round, votes: {} }
    this.phase = 'TIE_BREAKER'
  }

  finish(eliminatedNames, count, isTieBreaker) {
    const byName = new Map(this.round.players.map((p) => [p.name, p]))
    this.round.result = {
      votedPlayer: eliminatedNames.map((n) => byName.get(n) || { name: n, isImposter: false }),
      voteDetails: { count, isTieBreaker },
    }
    this.phase = 'RESULT'
  }

  nextRound() {
    if (this.phase !== 'RESULT') return 'The round is not over yet.'
    clearTimeout(this.timer)
    this.round = null
    this.phase = 'LOBBY'
    // People who disconnected during the round now get the normal lobby grace period.
    for (const p of this.players.values()) {
      if (!p.connected && p.socketId === null && !p.leaveTimer) this.handleSocketDisconnectLater(p)
    }
    return null
  }

  handleSocketDisconnectLater(player) {
    player.leaveTimer = setTimeout(() => {
      if (!player.connected) {
        this.removePlayer(player.id)
        this.broadcast()
      }
    }, LOBBY_GRACE_MS)
  }

  // ─── What each phone may see ───────────────────────────────────────

  viewFor(playerId) {
    const me = this.players.get(playerId)
    const round = this.round
    const inRound = round && me ? round.players.find((p) => p.name === me.name) : null
    const view = {
      code: this.code,
      phase: this.phase,
      gameName: this.gameName,
      totalPlayers: this.totalPlayers,
      numImposters: this.numImposters,
      hostId: this.hostId,
      hostName: this.players.get(this.hostId)?.name || 'Host',
      me: me ? { id: me.id, name: me.name, isHost: me.id === this.hostId } : null,
      hasWord: Boolean(this.pendingWord),
      pass: me && me.id === this.hostId ? { expiresAt: this.passExpiresAt } : null,
      players: [...this.players.values()]
        .sort((a, b) => a.joinedAt - b.joinedAt)
        .map((p) => ({ id: p.id, name: p.name, isHost: p.id === this.hostId, connected: p.connected })),
      round: null,
    }
    if (!round) return view

    view.round = {
      // Everyone sees who is playing, nobody sees who the imposter is until the result.
      players: round.players.map((p) => ({ name: p.name })),
      category: round.category,
      myRole: inRound
        ? { isImposter: inRound.isImposter, secretWord: inRound.isImposter ? 'IMPOSTER' : round.secretWord, category: round.category }
        : null,
      startingPlayer: round.startingPlayer ? { name: round.startingPlayer.name } : null,
      // Main votes are secret: others only see THAT you voted; you see your own choice.
      votesMap: Object.fromEntries(
        Object.entries(round.votes).map(([voter, targets]) => [voter, me && voter === me.name ? targets : true])
      ),
      tie: round.tie
        ? { candidates: round.tie.candidates, lockedEliminated: round.tie.locked.map((name) => ({ name })), round: round.tie.round, votes: round.tie.votes }
        : null,
      result: null,
    }
    if (this.phase === 'RESULT' && round.result) {
      view.round.players = round.players
      view.round.result = { ...round.result, secretWord: round.secretWord, imposters: round.players.filter((p) => p.isImposter) }
    }
    return view
  }

  broadcast() {
    for (const p of this.players.values()) {
      if (p.socketId) this.nsp.to(p.socketId).emit('imposter:state', this.viewFor(p.id))
    }
  }

  destroy(reason) {
    clearTimeout(this.timer)
    clearTimeout(this.hostTimer)
    for (const p of this.players.values()) {
      clearTimeout(p.leaveTimer)
      if (p.socketId) this.nsp.to(p.socketId).emit('room:closed', { reason })
    }
  }
}

export class ImposterRoomManager {
  constructor({ nsp, logger, maxRooms = 2000 }) {
    this.nsp = nsp
    this.logger = logger
    this.maxRooms = maxRooms
    this.rooms = new Map()
    this.gcTimer = setInterval(() => this.cleanup(), 30_000)
    this.gcTimer.unref?.()
  }

  createRoom(options) {
    if (this.rooms.size >= this.maxRooms) {
      const err = new Error('The server is full right now. Please try again in a few minutes.')
      err.code = 'SERVER_FULL'
      throw err
    }
    let code
    for (let attempt = 0; attempt < 50; attempt++) {
      code = generateRoomCode(attempt < 40 ? 4 : 5)
      if (!this.rooms.has(code)) break
    }
    const room = new ImposterRoom({ code, nsp: this.nsp, logger: this.logger, ...options })
    this.rooms.set(code, room)
    this.logger?.info(`[Imposter] Room ${code} created (${this.rooms.size} open)`)
    return room
  }

  getRoom(code) {
    return code ? this.rooms.get(code) || null : null
  }

  deleteRoom(code, reason) {
    const room = this.rooms.get(code)
    if (!room) return
    room.destroy(reason)
    this.rooms.delete(code)
    this.logger?.info(`[Imposter] Room ${code} closed (${reason})`)
  }

  cleanup(now = Date.now()) {
    for (const [code, room] of this.rooms) {
      if (room.players.size === 0) this.deleteRoom(code, 'empty')
      else if (room.emptySince && now - room.emptySince > EMPTY_ROOM_TTL_MS) this.deleteRoom(code, 'abandoned')
      else if (now - room.createdAt > MAX_ROOM_AGE_MS) this.deleteRoom(code, 'expired')
    }
  }

  stats() {
    let players = 0
    for (const room of this.rooms.values()) players += room.players.size
    return { rooms: this.rooms.size, players }
  }

  stop() {
    clearInterval(this.gcTimer)
    for (const code of [...this.rooms.keys()]) this.deleteRoom(code, 'server_shutdown')
  }
}
