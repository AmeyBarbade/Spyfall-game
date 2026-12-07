/**
 * Anti-cheat state filter: builds the view of a Mafia room that one specific player is allowed to see.
 * Roles stay hidden until GAME_OVER (even from eliminated players), except that Mafia see each other.
 */
export function sanitizeStateForPlayer(room, recipientId) {
  if (!room) return null
  const isGameOver = room.phase === 'GAME_OVER'
  const recipient = room.players.get(recipientId)
  const recipientRole = room.phase === 'LOBBY' ? null : recipient?.role
  const isMafia = recipientRole === 'MAFIA'

  const players = Array.from(room.players.values())
    .filter((p) => !p.left || room.phase !== 'LOBBY')
    .map((p) => {
      let role = null
      if (isGameOver) role = p.role
      else if (p.id === recipientId) role = recipientRole
      else if (isMafia && p.role === 'MAFIA') role = 'MAFIA'
      return {
        id: p.id,
        name: p.name,
        isHost: p.id === room.hostId,
        isReady: p.isReady,
        isAlive: p.isAlive,
        eliminatedReason: p.eliminatedReason || null,
        isAway: !!p.isAway,
        isDisconnected: !!p.isDisconnected,
        hasLeft: !!p.left,
        disconnectExpiresAt: p.disconnectExpiresAt || null,
        role,
        hasVoted: room.phase === 'DAY_VOTING' ? room.votes.has(p.id) : false,
      }
    })

  const nightOrDawn = room.phase === 'NIGHT' || room.phase === 'DAWN_COOLDOWN'

  let mafiaTargetSync = null
  if (isMafia && nightOrDawn) {
    mafiaTargetSync = {
      targets: Object.fromEntries(room.nightActions.mafiaTargets),
      lockedTarget: room.nightActions.mafiaConsensusTarget || null,
    }
  }

  let myNightAction = null
  if (nightOrDawn && recipient) {
    if (recipientRole === 'MAFIA') myNightAction = room.nightActions.mafiaTargets.get(recipientId) || null
    else if (recipientRole === 'DOCTOR') myNightAction = room.nightActions.doctorTargets.get(recipientId) || null
    else if (recipientRole === 'VILLAGER') myNightAction = room.nightActions.villagerNotes.get(recipientId) || null
  }

  let doctorStatus = null
  if (recipientRole === 'DOCTOR') {
    const state = room.doctorStates.get(recipientId) || { lastSavedId: null, selfSaveUsed: false }
    const rule = room.settings.doctorSelfSaveRule
    doctorStatus = {
      lastSavedId: state.lastSavedId,
      selfSaveUsed: state.selfSaveUsed,
      selfSaveRule: rule,
      canSelfSave: rule === 'unlimited' || (rule === 'once' && !state.selfSaveUsed),
      consecutiveAllowed: !!room.settings.doctorConsecutiveSave,
    }
  }

  let voteState = null
  if (room.phase === 'DAY_VOTING') {
    const counts = {}
    for (const targetId of room.votes.values()) counts[targetId] = (counts[targetId] || 0) + 1
    voteState = { counts, myVote: room.votes.get(recipientId) || null }
  } else if (room.phase === 'EXECUTION_REVEAL' || isGameOver) {
    voteState = { tally: room.lastExecutionTally, executedId: room.lastExecutedId }
  }

  let discussionState = null
  if (room.phase === 'DAY_DISCUSSION') {
    const living = players.filter((p) => p.isAlive)
    discussionState = {
      readyToVoteCount: living.filter((p) => room.readyToVote.has(p.id)).length,
      myReadyToVote: room.readyToVote.has(recipientId),
      livingCount: living.length,
    }
  }

  return {
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    phaseId: room.phaseId,
    roundNumber: room.roundNumber,
    serverNow: Date.now(),
    phaseEndsAt: room.phaseEndsAt,
    nightWarning: !!room.nightWarning,
    nightWarningAt: room.nightWarningAt || null,
    settings: room.settings,
    pass: recipientId === room.hostId ? { expiresAt: room.passExpiresAt } : null,
    players,
    winner: room.winner,
    winReason: room.winReason,
    lastNightResult: room.lastNightResult,
    lastExecutedId: room.phase === 'EXECUTION_REVEAL' || isGameOver ? room.lastExecutedId : null,
    mostSuspectedPlayerId: room.mostSuspectedPlayerId,
    mostSuspectedCount: room.mostSuspectedCount,
    timeline: isGameOver ? room.timeline : undefined,
    mafiaTargetSync,
    myNightAction,
    doctorStatus,
    voteState,
    discussionState,
  }
}
