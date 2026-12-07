import crypto from 'crypto'

/** Mafia must stay a strict minority, otherwise they win the moment the game starts. */
export function maxMafiaFor(playerCount) {
  return Math.max(1, Math.floor((playerCount - 1) / 2))
}

function requestedCount(value) {
  if (value === undefined || value === null || value === 'auto') return null
  const n = Number(value)
  return Number.isInteger(n) && n >= 0 ? n : null
}

/**
 * Role counts for a player count and the host's settings.
 * Auto scaling: up to 5 players → 1 Mafia, 6–8 → 2, 9 → 2 (3 with extraMafiaAt9), 10+ → 3.
 */
export function getRoleDistribution(playerCount, settings = {}) {
  let mafiaCount
  const wantedMafia = requestedCount(settings.mafiaCount)
  if (wantedMafia !== null) {
    mafiaCount = wantedMafia
  } else if (playerCount <= 5) {
    mafiaCount = 1
  } else if (playerCount <= 8) {
    mafiaCount = 2
  } else if (playerCount === 9) {
    mafiaCount = settings.extraMafiaAt9 ? 3 : 2
  } else {
    mafiaCount = 3
  }
  mafiaCount = Math.min(Math.max(1, mafiaCount), maxMafiaFor(playerCount))

  const wantedDoctors = requestedCount(settings.doctorCount)
  let doctorCount = wantedDoctors !== null ? wantedDoctors : playerCount >= 3 ? 1 : 0
  // Keep at least one plain villager.
  doctorCount = Math.max(0, Math.min(doctorCount, playerCount - mafiaCount - 1))

  const villagerCount = Math.max(0, playerCount - mafiaCount - doctorCount)
  return { mafiaCount, doctorCount, villagerCount }
}

/** Unbiased Fisher-Yates shuffle using crypto.randomInt. */
export function shuffleArray(array) {
  const arr = [...array]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1)
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

export function randomItem(array) {
  return array.length ? array[crypto.randomInt(0, array.length)] : undefined
}

/** Returns Map<playerId, 'MAFIA' | 'DOCTOR' | 'VILLAGER'>. */
export function allocateRoles(players, settings = {}) {
  const { mafiaCount, doctorCount, villagerCount } = getRoleDistribution(players.length, settings)
  const roles = shuffleArray([
    ...Array(mafiaCount).fill('MAFIA'),
    ...Array(doctorCount).fill('DOCTOR'),
    ...Array(villagerCount).fill('VILLAGER'),
  ])
  const shuffledPlayers = shuffleArray(players)
  const result = new Map()
  shuffledPlayers.forEach((player, i) => result.set(player.id, roles[i]))
  return result
}
