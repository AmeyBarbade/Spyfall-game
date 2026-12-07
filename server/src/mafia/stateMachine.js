import { allocateRoles, randomItem } from './roleAllocator.js'
import { setParticipantMedia, removeParticipant } from './livekitService.js'

/** Fixed phase lengths in seconds. NIGHT and DAY_DISCUSSION come from the host's settings. */
export const PHASE_SECONDS = Object.freeze({
  ROLE_REVEAL: 6,
  DAWN_COOLDOWN: 3,
  MORNING_REVEAL: 5,
  DAY_VOTING: 25,
  EXECUTION_REVEAL: 5,
})
export const NIGHT_WARNING_SECONDS = 10
const VOTE_FAST_FORWARD_MS = 2500

const MIC_BLOCKED_PHASES = new Set(['ROLE_REVEAL', 'NIGHT', 'DAWN_COOLDOWN', 'MORNING_REVEAL'])

/** What a player may publish to LiveKit in a given phase. */
export function mediaFor(phase, player) {
  if (phase === 'LOBBY' || phase === 'GAME_OVER') return { canPublish: true, mic: true }
  if (!player.isAlive) return { canPublish: false, mic: false }
  return { canPublish: true, mic: !MIC_BLOCKED_PHASES.has(phase) }
}

/**
 * Authoritative 9-phase state machine for one Mafia room:
 * LOBBY → ROLE_REVEAL → NIGHT → DAWN_COOLDOWN → MORNING_REVEAL → DAY_DISCUSSION → DAY_VOTING → EXECUTION_REVEAL → (NIGHT | GAME_OVER)
 */
export class GameStateMachine {
  constructor(room) {
    this.room = room
    this.timer = null
    this.warningTimer = null
    this.fastForwardTimer = null
    this.destroyed = false
    this.appliedMedia = new Map()
  }

  // ─── Timers ────────────────────────────────────────────────────────

  clearTimers() {
    for (const key of ['timer', 'warningTimer', 'fastForwardTimer']) {
      if (this[key]) clearTimeout(this[key])
      this[key] = null
    }
  }

  /** Runs fn after ms, but only if we are still in the same phase (stale timers are harmless). */
  after(ms, fn, slot = 'timer') {
    const phaseId = this.room.phaseId
    if (this[slot]) clearTimeout(this[slot])
    this[slot] = setTimeout(() => {
      this[slot] = null
      if (!this.destroyed && this.room.phaseId === phaseId) fn()
    }, ms)
  }

  destroy() {
    this.destroyed = true
    this.clearTimers()
  }

  phaseSeconds(phase) {
    if (phase === 'NIGHT') return this.room.settings.nightTimer
    if (phase === 'DAY_DISCUSSION') return this.room.settings.discussionTimer
    return PHASE_SECONDS[phase] ?? null
  }

  // ─── Helpers ───────────────────────────────────────────────────────

  get players() {
    return Array.from(this.room.players.values())
  }

  living(role) {
    return this.players.filter((p) => p.isAlive && (!role || p.role === role))
  }

  timeline(entry) {
    this.room.timeline.push({ round: this.room.roundNumber, ...entry })
  }

  /** Pushes LiveKit publish permissions for the current phase; only changed ones are sent. */
  syncMedia() {
    for (const player of this.players) {
      if (player.left) continue
      const media = mediaFor(this.room.phase, player)
      const key = `${media.canPublish}:${media.mic}`
      if (this.appliedMedia.get(player.id) === key) continue
      this.appliedMedia.set(player.id, key)
      Promise.resolve(setParticipantMedia(this.room.code, player.id, media)).catch(() => this.appliedMedia.delete(player.id))
    }
  }

  forgetMedia(playerId) {
    this.appliedMedia.delete(playerId)
  }

  // ─── Transitions ───────────────────────────────────────────────────

  transitionTo(nextPhase, overrideSeconds = null) {
    if (this.destroyed) return
    this.clearTimers()
    const room = this.room
    room.phase = nextPhase
    room.phaseId = (room.phaseId || 0) + 1
    const seconds = overrideSeconds ?? this.phaseSeconds(nextPhase)
    room.phaseStartedAt = Date.now()
    room.phaseEndsAt = seconds ? room.phaseStartedAt + seconds * 1000 : null
    room.nightWarning = false
    room.nightWarningAt = null

    room.logger?.debug(`[Mafia ${room.code}] → ${nextPhase} (phase ${room.phaseId}, ${seconds ?? '∞'}s)`)

    switch (nextPhase) {
      case 'LOBBY':
        this.enterLobby()
        break
      case 'ROLE_REVEAL':
        this.enterRoleReveal(seconds)
        break
      case 'NIGHT':
        this.enterNight(seconds)
        break
      case 'DAWN_COOLDOWN':
        this.enterDawnCooldown(seconds)
        break
      case 'MORNING_REVEAL':
        this.enterMorningReveal(seconds)
        break
      case 'DAY_DISCUSSION':
        this.enterDayDiscussion(seconds)
        break
      case 'DAY_VOTING':
        this.enterDayVoting(seconds)
        break
      case 'EXECUTION_REVEAL':
        this.enterExecutionReveal(seconds)
        break
      case 'GAME_OVER':
        room.logger?.info(`[Mafia ${room.code}] Game over: ${room.winner}`)
        break
    }

    if (this.destroyed) return
    this.syncMedia()
    room.broadcastSanitizedState()
  }

  enterLobby() {
    const room = this.room
    // Players who left during the game are dropped now that it's over.
    for (const player of this.players) {
      if (player.left) room.removePlayer(player.id, { silent: true })
    }
    room.resetGameState()
    for (const player of this.players) {
      player.isReady = false
      player.isAlive = true
      player.role = null
      player.eliminatedReason = null
    }
    if (!room.players.has(room.hostId)) room.promoteHost()
  }

  enterRoleReveal(seconds) {
    const room = this.room
    room.resetGameState()
    room.roundNumber = 1
    const roles = allocateRoles(this.players, room.settings)
    for (const player of this.players) {
      player.role = roles.get(player.id) || 'VILLAGER'
      player.isAlive = true
      player.eliminatedReason = null
      if (player.role === 'DOCTOR') room.doctorStates.set(player.id, { lastSavedId: null, selfSaveUsed: false })
    }
    this.after(seconds * 1000, () => this.transitionTo('NIGHT'))
  }

  enterNight(seconds) {
    const room = this.room
    room.nightActions = {
      mafiaTargets: new Map(),
      mafiaConsensusTarget: null,
      doctorTargets: new Map(),
      villagerNotes: new Map(),
    }
    const warningAfter = Math.max(0, seconds - NIGHT_WARNING_SECONDS)
    room.nightWarningAt = room.phaseStartedAt + warningAfter * 1000

    // The warning flips for everyone at the same moment; each client decides whether to show the alarm,
    // so the timing of state updates never reveals who has a night role.
    this.after(
      warningAfter * 1000,
      () => {
        room.nightWarning = true
        room.broadcastSanitizedState()
      },
      'warningTimer'
    )

    this.after(seconds * 1000, () => {
      this.resolveNightTimeout()
      this.transitionTo('DAWN_COOLDOWN')
    })
  }

  /** May this doctor protect this target tonight? */
  doctorCanSave(doctorId, targetId) {
    const room = this.room
    const target = room.players.get(targetId)
    if (!target || !target.isAlive) return false
    const state = room.doctorStates.get(doctorId) || { lastSavedId: null, selfSaveUsed: false }
    if (!room.settings.doctorConsecutiveSave && state.lastSavedId === targetId) return false
    if (targetId === doctorId) {
      if (room.settings.doctorSelfSaveRule === 'never') return false
      if (room.settings.doctorSelfSaveRule === 'once' && state.selfSaveUsed) return false
    }
    return true
  }

  /** Night ended with missing actions: AFK Mafia strike a random innocent; AFK doctors protect a random valid player. */
  resolveNightTimeout() {
    const actions = this.room.nightActions
    const mafias = this.living('MAFIA')
    const validPicks = mafias
      .map((m) => actions.mafiaTargets.get(m.id))
      .filter((id) => {
        const t = this.room.players.get(id)
        return t && t.isAlive && t.role !== 'MAFIA'
      })
    if (mafias.length && validPicks.length === 0) {
      const target = randomItem(this.players.filter((p) => p.isAlive && p.role !== 'MAFIA'))
      if (target) {
        for (const m of mafias) actions.mafiaTargets.set(m.id, target.id)
        actions.mafiaConsensusTarget = target.id
        this.room.logger?.debug(`[Mafia ${this.room.code}] AFK Mafia: random target ${target.name}`)
      }
    }
    for (const doctor of this.living('DOCTOR')) {
      if (actions.doctorTargets.has(doctor.id)) continue
      const options = this.players.filter((p) => p.isAlive && this.doctorCanSave(doctor.id, p.id))
      const pick = randomItem(options)
      if (pick) actions.doctorTargets.set(doctor.id, pick.id)
    }
  }

  enterDawnCooldown(seconds) {
    const room = this.room
    const actions = room.nightActions

    // 1. Mafia target: plurality of living Mafia picks; ties broken at random.
    const counts = new Map()
    for (const mafia of this.living('MAFIA')) {
      const targetId = actions.mafiaTargets.get(mafia.id)
      const target = room.players.get(targetId)
      if (target && target.isAlive && target.role !== 'MAFIA') counts.set(targetId, (counts.get(targetId) || 0) + 1)
    }
    let victimTargetId = null
    if (counts.size) {
      const top = Math.max(...counts.values())
      victimTargetId = randomItem([...counts].filter(([, c]) => c === top).map(([id]) => id))
    }

    // 2. Doctor protection: any living doctor covering the target saves them.
    const protectedIds = new Set()
    for (const doctor of this.living('DOCTOR')) {
      const pick = actions.doctorTargets.get(doctor.id)
      if (pick) protectedIds.add(pick)
    }

    let killedId = null
    let saved = false
    if (victimTargetId) {
      const victim = room.players.get(victimTargetId)
      if (protectedIds.has(victimTargetId)) {
        saved = true
        this.timeline({
          type: 'DOCTOR_SAVE',
          targetId: victimTargetId,
          targetName: victim.name,
          description: `The Doctor protected ${victim.name} from the Mafia!`,
        })
      } else {
        killedId = victimTargetId
        victim.isAlive = false
        victim.eliminatedReason = 'KILLED_BY_MAFIA'
        this.timeline({
          type: 'NIGHT_KILL',
          targetId: victim.id,
          targetName: victim.name,
          description: `${victim.name} was killed in the night.`,
        })
      }
    } else {
      this.timeline({ type: 'PEACEFUL_NIGHT', description: 'The city slept peacefully.' })
    }

    // 3. Doctor memory for the "not the same player twice in a row" and "self-save once" rules.
    for (const [doctorId, state] of room.doctorStates) {
      const pick = actions.doctorTargets.get(doctorId) || null
      state.lastSavedId = pick
      if (pick && pick === doctorId) state.selfSaveUsed = true
    }

    room.lastNightResult = {
      victimId: killedId,
      victimName: killedId ? room.players.get(killedId)?.name : null,
      saved,
    }

    // 4. Villager night notes → "Most suspected" tag (only when there is a clear leader).
    const suspicion = new Map()
    for (const villager of this.living('VILLAGER')) {
      const targetId = actions.villagerNotes.get(villager.id)
      const target = room.players.get(targetId)
      if (target && target.isAlive) suspicion.set(targetId, (suspicion.get(targetId) || 0) + 1)
    }
    room.mostSuspectedPlayerId = null
    room.mostSuspectedCount = 0
    if (suspicion.size) {
      const top = Math.max(...suspicion.values())
      const leaders = [...suspicion].filter(([, c]) => c === top)
      if (leaders.length === 1) {
        room.mostSuspectedPlayerId = leaders[0][0]
        room.mostSuspectedCount = top
      }
    }

    this.after(seconds * 1000, () => this.transitionTo('MORNING_REVEAL'))
  }

  enterMorningReveal(seconds) {
    const result = this.checkWinCondition()
    if (result.gameOver) {
      this.room.winner = result.winner
      this.room.winReason = result.reason
      this.after(seconds * 1000, () => this.transitionTo('GAME_OVER'))
      return
    }
    this.after(seconds * 1000, () => this.transitionTo('DAY_DISCUSSION'))
  }

  enterDayDiscussion(seconds) {
    this.room.readyToVote = new Set()
    this.after(seconds * 1000, () => this.transitionTo('DAY_VOTING'))
  }

  enterDayVoting(seconds) {
    this.room.votes = new Map()
    this.after(seconds * 1000, () => this.transitionTo('EXECUTION_REVEAL'))
  }

  enterExecutionReveal(seconds) {
    const room = this.room
    const tally = {}
    const voters = {}
    for (const [voterId, targetId] of room.votes) {
      const voter = room.players.get(voterId)
      if (!voter || !voter.isAlive) continue
      if (targetId !== 'SKIP') {
        const target = room.players.get(targetId)
        if (!target || !target.isAlive) continue
      }
      tally[targetId] = (tally[targetId] || 0) + 1
      ;(voters[targetId] ||= []).push(voter.name)
    }
    room.lastExecutionTally = { counts: tally, voters }

    let leader = null
    let max = 0
    let tie = false
    for (const [targetId, count] of Object.entries(tally)) {
      if (count > max) {
        max = count
        leader = targetId
        tie = false
      } else if (count === max) {
        tie = true
      }
    }

    let executedId = null
    if (leader && !tie && leader !== 'SKIP') {
      const executed = room.players.get(leader)
      executed.isAlive = false
      executed.eliminatedReason = 'EXECUTED_BY_VOTE'
      executedId = executed.id
      this.timeline({
        type: 'DAY_EXECUTION',
        targetId: executed.id,
        targetName: executed.name,
        votes: max,
        description: `${executed.name} was voted out with ${max} vote${max === 1 ? '' : 's'}.`,
      })
    } else {
      this.timeline({
        type: 'DAY_NO_EXECUTION',
        description: tie ? 'The vote was tied, so nobody was voted out.' : 'The town chose not to vote anyone out.',
      })
    }
    room.lastExecutedId = executedId

    const result = this.checkWinCondition()
    if (result.gameOver) {
      room.winner = result.winner
      room.winReason = result.reason
      this.after(seconds * 1000, () => this.transitionTo('GAME_OVER'))
      return
    }
    this.after(seconds * 1000, () => {
      room.roundNumber += 1
      this.transitionTo('NIGHT')
    })
  }

  /** Town wins when no Mafia are alive; Mafia win at parity. */
  checkWinCondition() {
    let mafia = 0
    let others = 0
    for (const player of this.room.players.values()) {
      if (!player.isAlive) continue
      if (player.role === 'MAFIA') mafia++
      else others++
    }
    if (mafia === 0) return { gameOver: true, winner: 'VILLAGERS', reason: 'All Mafia have been eliminated. The town is safe!' }
    if (mafia >= others) return { gameOver: true, winner: 'MAFIA', reason: 'The Mafia now equal the town. Mafia wins!' }
    return { gameOver: false }
  }

  // ─── Player actions (every one validates phase, phaseId, actor and target) ───

  inPhase(phase, phaseId) {
    return this.room.phase === phase && this.room.phaseId === phaseId
  }

  handleMafiaTarget(playerId, targetId, phaseId) {
    if (!this.inPhase('NIGHT', phaseId)) return false
    const room = this.room
    const actor = room.players.get(playerId)
    if (!actor || !actor.isAlive || actor.role !== 'MAFIA') return false
    const target = room.players.get(targetId)
    if (!target || !target.isAlive || target.role === 'MAFIA') return false

    room.nightActions.mafiaTargets.set(playerId, targetId)
    const mafias = this.living('MAFIA')
    const picks = mafias.map((m) => room.nightActions.mafiaTargets.get(m.id))
    room.nightActions.mafiaConsensusTarget =
      picks.length && picks.every((id) => id === targetId) ? targetId : null

    // Only Mafia need to see this; nobody else gets an update they could time.
    room.sendStateTo(mafias.map((m) => m.id))
    return true
  }

  handleDoctorSave(playerId, targetId, phaseId) {
    if (!this.inPhase('NIGHT', phaseId)) return false
    const actor = this.room.players.get(playerId)
    if (!actor || !actor.isAlive || actor.role !== 'DOCTOR') return false
    if (!this.doctorCanSave(playerId, targetId)) return false
    this.room.nightActions.doctorTargets.set(playerId, targetId)
    this.room.sendStateTo([playerId])
    return true
  }

  handleVillagerNote(playerId, targetId, phaseId) {
    if (!this.inPhase('NIGHT', phaseId)) return false
    const actor = this.room.players.get(playerId)
    if (!actor || !actor.isAlive || actor.role !== 'VILLAGER') return false
    const target = this.room.players.get(targetId)
    if (!target || !target.isAlive || target.id === playerId) return false
    this.room.nightActions.villagerNotes.set(playerId, targetId)
    this.room.sendStateTo([playerId])
    return true
  }

  handleReadyToVote(playerId, phaseId) {
    if (!this.inPhase('DAY_DISCUSSION', phaseId)) return false
    const player = this.room.players.get(playerId)
    if (!player || !player.isAlive) return false
    const ready = this.room.readyToVote
    if (ready.has(playerId)) ready.delete(playerId)
    else ready.add(playerId)
    if (!this.checkReadyMajority()) this.room.broadcastSanitizedState()
    return true
  }

  /** A strict majority of living players skipping ahead ends the discussion early. */
  checkReadyMajority() {
    if (this.room.phase !== 'DAY_DISCUSSION') return false
    const alive = this.living()
    const ready = alive.filter((p) => this.room.readyToVote.has(p.id)).length
    if (alive.length && ready > alive.length / 2) {
      this.transitionTo('DAY_VOTING')
      return true
    }
    return false
  }

  handleCastVote(playerId, targetId, phaseId) {
    if (!this.inPhase('DAY_VOTING', phaseId)) return false
    const room = this.room
    const voter = room.players.get(playerId)
    if (!voter || !voter.isAlive) return false
    if (targetId !== 'SKIP') {
      const target = room.players.get(targetId)
      if (!target || !target.isAlive || target.id === playerId) return false
    }
    room.votes.set(playerId, targetId)
    room.broadcastSanitizedState()
    this.checkAllVoted()
    return true
  }

  /** When every connected living player has voted, reveal after a short beat instead of waiting out the clock. */
  checkAllVoted() {
    if (this.room.phase !== 'DAY_VOTING') return
    const expected = this.living().filter((p) => !p.isDisconnected)
    if (expected.length && expected.every((p) => this.room.votes.has(p.id))) {
      this.after(VOTE_FAST_FORWARD_MS, () => this.transitionTo('EXECUTION_REVEAL'), 'fastForwardTimer')
    }
  }

  /** The player left for good (explicit leave, kick, or the reconnect grace period ran out). */
  handlePlayerLeft(playerId, reason = 'DISCONNECTED') {
    const room = this.room
    const player = room.players.get(playerId)
    if (!player) return
    removeParticipant(room.code, playerId)
    this.forgetMedia(playerId)

    if (room.phase === 'LOBBY' || room.phase === 'GAME_OVER') {
      room.removePlayer(playerId)
      room.broadcastSanitizedState()
      return
    }

    player.left = true
    player.isDisconnected = true
    room.readyToVote?.delete(playerId)
    if (player.isAlive) {
      player.isAlive = false
      player.eliminatedReason = reason === 'LEFT' ? 'LEFT_GAME' : 'DISCONNECTED'
      this.timeline({
        type: 'DISCONNECT_ELIMINATION',
        targetId: player.id,
        targetName: player.name,
        description: `${player.name} ${reason === 'LEFT' ? 'left the game' : 'lost connection'} and was eliminated.`,
      })
      const result = this.checkWinCondition()
      if (result.gameOver) {
        room.winner = result.winner
        room.winReason = result.reason
        if (room.hostId === playerId) room.promoteHost()
        this.transitionTo('GAME_OVER')
        return
      }
    }
    if (room.hostId === playerId) room.promoteHost()
    if (this.checkReadyMajority()) return
    this.checkAllVoted()
    this.syncMedia()
    room.broadcastSanitizedState()
  }
}
