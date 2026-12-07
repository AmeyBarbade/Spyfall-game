import crypto from 'crypto'
import { GameStateMachine, mediaFor } from './stateMachine.js'
import { sanitizeStateForPlayer } from './sanitizer.js'
import { createParticipantToken, deleteLiveKitRoom } from './livekitService.js'
import { sanitizeMafiaSettings, MAFIA_DEFAULT_SETTINGS } from './settings.js'
import { ROOM_CODE_ALPHABET } from '../util/validate.js'

export const RECONNECT_GRACE_MS = 45_000
const EMPTY_ROOM_TTL_MS = 3 * 60 * 1000
const MAX_ROOM_AGE_MS = 12 * 60 * 60 * 1000

export function generateRoomCode(length = 4) {
  let code = ''
  for (let i = 0; i < length; i++) code += ROOM_CODE_ALPHABET[crypto.randomInt(ROOM_CODE_ALPHABET.length)]
  return code
}

export class Room {
  constructor({ code, nsp, settings, passExpiresAt = null, logger }) {
    this.code = code
    this.nsp = nsp
    this.logger = logger
    this.hostId = null
    this.createdAt = Date.now()
    this.lastActivityAt = Date.now()
    this.emptySince = null
    this.passExpiresAt = passExpiresAt

    this.phase = 'LOBBY'
    this.phaseId = 1
    this.phaseStartedAt = Date.now()
    this.phaseEndsAt = null
    this.roundNumber = 1
    this.settings = sanitizeMafiaSettings(settings, MAFIA_DEFAULT_SETTINGS)

    this.players = new Map() // playerId → player
    this.sessions = new Map() // sessionToken → playerId
    this.playerSockets = new Map() // playerId → socketId
    this.disconnectTimers = new Map() // playerId → timeout

    this.resetGameState()
    this.fsm = new GameStateMachine(this)
  }

  resetGameState() {
    this.readyToVote = new Set()
    this.votes = new Map()
    this.nightActions = { mafiaTargets: new Map(), mafiaConsensusTarget: null, doctorTargets: new Map(), villagerNotes: new Map() }
    this.doctorStates = new Map()
    this.nightWarning = false
    this.nightWarningAt = null
    this.lastNightResult = null
    this.lastExecutionTally = null
    this.lastExecutedId = null
    this.mostSuspectedPlayerId = null
    this.mostSuspectedCount = 0
    this.winner = null
    this.winReason = null
    this.timeline = []
  }

  get activePlayers() {
    return Array.from(this.players.values()).filter((p) => !p.left)
  }

  nameTaken(name) {
    const lower = name.toLowerCase()
    return this.activePlayers.some((p) => p.name.toLowerCase() === lower)
  }

  addPlayer(name) {
    const player = {
      id: crypto.randomUUID(),
      name,
      sessionToken: crypto.randomBytes(24).toString('base64url'),
      isReady: false,
      isAlive: true,
      role: null,
      eliminatedReason: null,
      isAway: false,
      isDisconnected: false,
      disconnectExpiresAt: null,
      left: false,
      joinedAt: Date.now(),
    }
    this.players.set(player.id, player)
    this.sessions.set(player.sessionToken, player.id)
    if (!this.hostId) this.hostId = player.id
    this.touch()
    return player
  }

  removePlayer(playerId, { silent = false } = {}) {
    const player = this.players.get(playerId)
    if (!player) return
    clearTimeout(this.disconnectTimers.get(playerId))
    this.disconnectTimers.delete(playerId)
    this.sessions.delete(player.sessionToken)
    this.playerSockets.delete(playerId)
    this.players.delete(playerId)
    this.fsm?.forgetMedia(playerId)
    if (this.hostId === playerId) this.promoteHost()
    if (!silent) this.touch()
  }

  getPlayerBySession(sessionToken) {
    const playerId = this.sessions.get(sessionToken)
    const player = playerId ? this.players.get(playerId) : null
    return player && !player.left ? player : null
  }

  /** Binds a socket to a player. Returns the socket id it replaced, if any (e.g. the same player in another tab). */
  bindSocket(playerId, socketId) {
    const previous = this.playerSockets.get(playerId)
    this.playerSockets.set(playerId, socketId)
    clearTimeout(this.disconnectTimers.get(playerId))
    this.disconnectTimers.delete(playerId)
    const player = this.players.get(playerId)
    if (player) {
      player.isDisconnected = false
      player.disconnectExpiresAt = null
    }
    this.emptySince = null
    this.touch()
    return previous && previous !== socketId ? previous : null
  }

  unbindSocket(playerId, socketId) {
    if (this.playerSockets.get(playerId) === socketId) this.playerSockets.delete(playerId)
  }

  /** Starts the reconnect grace period, unless this socket was already replaced by a newer one. */
  handleSocketDisconnect(playerId, socketId) {
    if (this.playerSockets.get(playerId) !== socketId) return
    const player = this.players.get(playerId)
    if (!player || player.left) return
    this.playerSockets.delete(playerId)
    player.isDisconnected = true
    player.disconnectExpiresAt = Date.now() + RECONNECT_GRACE_MS
    if (!this.activePlayers.some((p) => !p.isDisconnected)) this.emptySince = Date.now()
    this.logger?.debug(`[Mafia ${this.code}] ${player.name} disconnected; ${RECONNECT_GRACE_MS / 1000}s to return`)

    clearTimeout(this.disconnectTimers.get(playerId))
    this.disconnectTimers.set(
      playerId,
      setTimeout(() => {
        this.disconnectTimers.delete(playerId)
        if (player.isDisconnected) this.fsm.handlePlayerLeft(playerId, 'DISCONNECTED')
      }, RECONNECT_GRACE_MS)
    )
    if (this.phase === 'DAY_VOTING') this.fsm.checkAllVoted()
    this.broadcastSanitizedState()
  }

  /** Host goes to the longest-standing connected player (falling back to anyone still in the room). */
  promoteHost() {
    const candidates = this.activePlayers.sort((a, b) => a.joinedAt - b.joinedAt)
    const next = candidates.find((p) => !p.isDisconnected) || candidates[0]
    this.hostId = next ? next.id : null
    if (next) this.logger?.debug(`[Mafia ${this.code}] Host is now ${next.name}`)
  }

  touch() {
    this.lastActivityAt = Date.now()
  }

  hasValidPass(now = Date.now()) {
    return this.passExpiresAt === null || this.passExpiresAt > now
  }

  sendStateTo(playerIds) {
    for (const playerId of playerIds) {
      const socketId = this.playerSockets.get(playerId)
      if (socketId) this.nsp.to(socketId).emit('state:sync', sanitizeStateForPlayer(this, playerId))
    }
  }

  broadcastSanitizedState() {
    this.touch()
    this.sendStateTo([...this.playerSockets.keys()])
  }

  async getLiveKitTokenForPlayer(playerId) {
    const player = this.players.get(playerId)
    if (!player) return null
    return createParticipantToken({
      roomName: this.code,
      identity: player.id,
      name: player.name,
      media: mediaFor(this.phase, player),
    })
  }

  destroy(reason = 'closed') {
    this.fsm.destroy()
    for (const timer of this.disconnectTimers.values()) clearTimeout(timer)
    this.disconnectTimers.clear()
    for (const socketId of this.playerSockets.values()) {
      this.nsp.to(socketId).emit('room:closed', { reason })
      this.nsp.in(socketId).socketsLeave(this.code)
    }
    deleteLiveKitRoom(this.code)
  }
}

export class RoomManager {
  constructor({ nsp, logger, maxRooms = 2000 }) {
    this.nsp = nsp
    this.logger = logger
    this.maxRooms = maxRooms
    this.rooms = new Map()
    this.gcTimer = setInterval(() => this.cleanup(), 30_000)
    this.gcTimer.unref?.()
  }

  createRoom({ hostName, settings, passExpiresAt }) {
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
    const room = new Room({ code, nsp: this.nsp, settings, passExpiresAt, logger: this.logger })
    const hostPlayer = room.addPlayer(hostName)
    this.rooms.set(code, room)
    this.logger?.info(`[Mafia] Room ${code} created (${this.rooms.size} open)`)
    return { room, hostPlayer }
  }

  getRoom(code) {
    return code ? this.rooms.get(code) || null : null
  }

  deleteRoom(code, reason) {
    const room = this.rooms.get(code)
    if (!room) return
    room.destroy(reason)
    this.rooms.delete(code)
    this.logger?.info(`[Mafia] Room ${code} closed (${reason})`)
  }

  cleanup(now = Date.now()) {
    for (const [code, room] of this.rooms) {
      const anyoneHere = room.activePlayers.some((p) => !p.isDisconnected)
      if (room.players.size === 0) this.deleteRoom(code, 'empty')
      else if (!anyoneHere && room.emptySince && now - room.emptySince > EMPTY_ROOM_TTL_MS) this.deleteRoom(code, 'abandoned')
      else if (now - room.createdAt > MAX_ROOM_AGE_MS) this.deleteRoom(code, 'expired')
    }
  }

  stats() {
    let players = 0
    for (const room of this.rooms.values()) players += room.activePlayers.length
    return { rooms: this.rooms.size, players }
  }

  stop() {
    clearInterval(this.gcTimer)
    for (const code of [...this.rooms.keys()]) this.deleteRoom(code, 'server_shutdown')
  }
}
