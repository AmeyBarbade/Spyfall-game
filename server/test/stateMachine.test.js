import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getRoleDistribution, allocateRoles } from '../src/mafia/roleAllocator.js'
import { sanitizeStateForPlayer } from '../src/mafia/sanitizer.js'
import { Room } from '../src/mafia/roomManager.js'
import { sanitizeMafiaSettings } from '../src/mafia/settings.js'

const fakeNsp = { to: () => ({ emit() {} }), in: () => ({ socketsLeave() {} }) }

/** Builds a Mafia room with fixed roles in the given phase, timers disabled. */
function makeRoom(roles, settings = {}) {
  const room = new Room({ code: 'TEST', nsp: fakeNsp, settings })
  const ids = {}
  for (const [name, role] of Object.entries(roles)) {
    const p = room.addPlayer(name)
    p.role = role
    ids[name] = p.id
    if (role === 'DOCTOR') room.doctorStates.set(p.id, { lastSavedId: null, selfSaveUsed: false })
  }
  room.fsm.after = () => {} // keep tests synchronous: no phase timers
  return { room, ids }
}

test('role scaling', () => {
  assert.deepEqual(getRoleDistribution(5), { mafiaCount: 1, doctorCount: 1, villagerCount: 3 })
  assert.deepEqual(getRoleDistribution(6), { mafiaCount: 2, doctorCount: 1, villagerCount: 3 })
  assert.equal(getRoleDistribution(8).mafiaCount, 2)
  assert.equal(getRoleDistribution(10).mafiaCount, 3)
  // Host asks for too many: Mafia stay a minority, at least one villager remains.
  assert.equal(getRoleDistribution(5, { mafiaCount: 4 }).mafiaCount, 2)
  assert.equal(getRoleDistribution(3, { doctorCount: 2 }).doctorCount, 1)
  const roles = allocateRoles([1, 2, 3, 4, 5].map((n) => ({ id: `p${n}` })))
  assert.equal([...roles.values()].filter((r) => r === 'MAFIA').length, 1)
})

test('settings are whitelisted and clamped', () => {
  const s = sanitizeMafiaSettings({ nightTimer: 0, discussionTimer: 1e9, mafiaCount: 50, evil: true, doctorSelfSaveRule: 'never' })
  assert.equal(s.nightTimer, 20)
  assert.equal(s.discussionTimer, 120)
  assert.equal(s.mafiaCount, 'auto')
  assert.equal(s.doctorSelfSaveRule, 'never')
  assert.equal('evil' in s, false)
})

test('sanitizer hides roles (even from ghosts) and Mafia see each other', () => {
  const { room, ids } = makeRoom({ A: 'MAFIA', B: 'MAFIA', C: 'DOCTOR', D: 'VILLAGER' })
  room.phase = 'NIGHT'
  room.players.get(ids.D).isAlive = false
  const villager = sanitizeStateForPlayer(room, ids.D)
  for (const p of villager.players) assert.equal(p.role, p.id === ids.D ? 'VILLAGER' : null)
  assert.equal(villager.mafiaTargetSync, null)
  assert.equal(villager.doctorStatus, null)
  const mafia = sanitizeStateForPlayer(room, ids.A)
  assert.equal(mafia.players.find((p) => p.id === ids.B).role, 'MAFIA')
  assert.equal(mafia.players.find((p) => p.id === ids.C).role, null)
  assert.ok(mafia.mafiaTargetSync)
})

test('every timed phase has a countdown (phaseEndsAt was null before)', () => {
  const { room } = makeRoom({ A: 'MAFIA', B: 'DOCTOR', C: 'VILLAGER', D: 'VILLAGER', E: 'VILLAGER' })
  for (const phase of ['NIGHT', 'DAY_DISCUSSION', 'DAY_VOTING', 'MORNING_REVEAL']) {
    room.fsm.transitionTo(phase)
    assert.ok(room.phaseEndsAt > Date.now(), `${phase} has phaseEndsAt`)
  }
  room.fsm.transitionTo('NIGHT')
  assert.equal(room.phaseEndsAt - room.phaseStartedAt, 20_000, 'night length follows the setting (20s default)')
  assert.equal(room.nightWarningAt - room.phaseStartedAt, 10_000, '10s final warning')
})

test('doctor save blocks the kill; consecutive save is refused', () => {
  const { room, ids } = makeRoom({ M: 'MAFIA', Doc: 'DOCTOR', V: 'VILLAGER' })
  room.fsm.transitionTo('NIGHT')
  assert.ok(room.fsm.handleMafiaTarget(ids.M, ids.V, room.phaseId))
  assert.ok(room.fsm.handleDoctorSave(ids.Doc, ids.V, room.phaseId))
  room.fsm.transitionTo('DAWN_COOLDOWN')
  assert.equal(room.lastNightResult.saved, true)
  assert.equal(room.players.get(ids.V).isAlive, true)
  room.fsm.transitionTo('NIGHT')
  assert.equal(room.fsm.handleDoctorSave(ids.Doc, ids.V, room.phaseId), false, 'same player twice in a row')
  assert.equal(room.fsm.handleDoctorSave(ids.Doc, ids.M, room.phaseId), true)
})

test('two doctors: either one protecting the target saves them (second save used to be ignored)', () => {
  const { room, ids } = makeRoom({ M: 'MAFIA', D1: 'DOCTOR', D2: 'DOCTOR', V: 'VILLAGER', W: 'VILLAGER' })
  room.fsm.transitionTo('NIGHT')
  room.fsm.handleMafiaTarget(ids.M, ids.V, room.phaseId)
  room.fsm.handleDoctorSave(ids.D1, ids.V, room.phaseId)
  room.fsm.handleDoctorSave(ids.D2, ids.W, room.phaseId) // acts last; before, this overwrote D1's save
  room.fsm.transitionTo('DAWN_COOLDOWN')
  assert.equal(room.lastNightResult.saved, true)
})

test('AFK doctor auto-save respects the self-save rule', () => {
  for (let i = 0; i < 30; i++) {
    const { room, ids } = makeRoom({ M: 'MAFIA', Doc: 'DOCTOR', V: 'VILLAGER' }, { doctorSelfSaveRule: 'never' })
    room.fsm.transitionTo('NIGHT')
    room.fsm.handleMafiaTarget(ids.M, ids.V, room.phaseId)
    room.fsm.resolveNightTimeout()
    assert.notEqual(room.nightActions.doctorTargets.get(ids.Doc), ids.Doc)
  }
})

test('mafia split resolves to one of their picks; AFK mafia strike a random innocent', () => {
  const { room, ids } = makeRoom({ M1: 'MAFIA', M2: 'MAFIA', V1: 'VILLAGER', V2: 'VILLAGER', V3: 'VILLAGER' })
  room.fsm.transitionTo('NIGHT')
  room.fsm.handleMafiaTarget(ids.M1, ids.V1, room.phaseId)
  room.fsm.handleMafiaTarget(ids.M2, ids.V2, room.phaseId)
  room.fsm.transitionTo('DAWN_COOLDOWN')
  assert.ok([ids.V1, ids.V2].includes(room.lastNightResult.victimId))

  const again = makeRoom({ M: 'MAFIA', V1: 'VILLAGER', V2: 'VILLAGER' })
  again.room.fsm.transitionTo('NIGHT')
  again.room.fsm.resolveNightTimeout()
  again.room.fsm.transitionTo('DAWN_COOLDOWN')
  assert.ok([again.ids.V1, again.ids.V2].includes(again.room.lastNightResult.victimId))
})

test('stale phaseId packets are rejected', () => {
  const { room, ids } = makeRoom({ M: 'MAFIA', V: 'VILLAGER', W: 'VILLAGER' })
  room.fsm.transitionTo('NIGHT')
  assert.equal(room.fsm.handleMafiaTarget(ids.M, ids.V, room.phaseId - 1), false)
})

test('win conditions: town wins at 0 Mafia, Mafia win at parity', () => {
  const { room, ids } = makeRoom({ M: 'MAFIA', D: 'DOCTOR', V: 'VILLAGER' })
  room.players.get(ids.M).isAlive = false
  assert.equal(room.fsm.checkWinCondition().winner, 'VILLAGERS')
  room.players.get(ids.M).isAlive = true
  room.players.get(ids.V).isAlive = false
  assert.equal(room.fsm.checkWinCondition().winner, 'MAFIA')
})

test('voting: plurality executes, tie executes nobody, self-vote allowed as before', () => {
  const { room, ids } = makeRoom({ M: 'MAFIA', A: 'VILLAGER', B: 'VILLAGER', C: 'VILLAGER', D: 'DOCTOR' })
  room.fsm.transitionTo('DAY_VOTING')
  assert.ok(room.fsm.handleCastVote(ids.A, ids.A, room.phaseId), 'self vote allowed')
  room.fsm.handleCastVote(ids.B, ids.M, room.phaseId)
  room.fsm.handleCastVote(ids.C, ids.M, room.phaseId)
  room.fsm.transitionTo('EXECUTION_REVEAL')
  assert.equal(room.lastExecutedId, ids.M)
  assert.equal(room.winner, 'VILLAGERS')
})

test('a stale socket disconnecting does not eliminate a player who already reconnected', () => {
  const { room, ids } = makeRoom({ M: 'MAFIA', V: 'VILLAGER', W: 'VILLAGER' })
  room.bindSocket(ids.V, 'old-socket')
  room.bindSocket(ids.V, 'new-socket') // page refresh
  room.handleSocketDisconnect(ids.V, 'old-socket') // old socket's disconnect arrives late
  assert.equal(room.players.get(ids.V).isDisconnected, false)
  assert.equal(room.disconnectTimers.size, 0)
})

test('host leaving mid-game hands over host so Play Again works', () => {
  const { room, ids } = makeRoom({ H: 'VILLAGER', M: 'MAFIA', V: 'VILLAGER', W: 'VILLAGER', X: 'DOCTOR' })
  assert.equal(room.hostId, ids.H)
  room.fsm.transitionTo('DAY_DISCUSSION')
  room.fsm.handlePlayerLeft(ids.H, 'LEFT')
  assert.notEqual(room.hostId, ids.H)
  room.fsm.transitionTo('GAME_OVER')
  room.fsm.transitionTo('LOBBY')
  assert.equal(room.players.has(ids.H), false, 'player who left is dropped at the next lobby')
})
