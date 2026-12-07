import { isPlainObject } from '../util/validate.js'

export const MAFIA_MAX_PLAYERS = 12
export const MAFIA_MIN_PLAYERS = 5
export const MAFIA_MIN_PLAYERS_SMALL_GROUP = 3

export const MAFIA_DEFAULT_SETTINGS = Object.freeze({
  discussionTimer: 120, // seconds
  nightTimer: 20, // seconds; the last 10 are the "final warning"
  doctorSelfSaveRule: 'once', // 'once' | 'never' | 'unlimited'
  doctorConsecutiveSave: false, // may a doctor protect the same player two nights running?
  allowDevMode: false, // "small group" mode: start with 3–4 players
  mafiaCount: 'auto', // 'auto' | 1..4
  doctorCount: 'auto', // 'auto' | 0..2
})

const intIn = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : undefined)

/**
 * Whitelists and clamps host-supplied settings. Unknown keys are dropped and bad values keep the current value,
 * so a modified client can't set a 0-second night or 50 Mafia.
 */
export function sanitizeMafiaSettings(input, base = MAFIA_DEFAULT_SETTINGS) {
  const out = { ...base }
  if (!isPlainObject(input)) return out

  const discussion = intIn(input.discussionTimer, 30, 300)
  if (discussion !== undefined) out.discussionTimer = discussion

  const night = intIn(input.nightTimer, 15, 60)
  if (night !== undefined) out.nightTimer = night

  if (['once', 'never', 'unlimited'].includes(input.doctorSelfSaveRule)) out.doctorSelfSaveRule = input.doctorSelfSaveRule
  if (typeof input.doctorConsecutiveSave === 'boolean') out.doctorConsecutiveSave = input.doctorConsecutiveSave
  if (typeof input.allowDevMode === 'boolean') out.allowDevMode = input.allowDevMode

  if (input.mafiaCount === 'auto' || intIn(input.mafiaCount, 1, 4) !== undefined) out.mafiaCount = input.mafiaCount
  if (input.doctorCount === 'auto' || intIn(input.doctorCount, 0, 2) !== undefined) out.doctorCount = input.doctorCount

  return out
}

export function minPlayersFor(settings) {
  return settings.allowDevMode ? MAFIA_MIN_PLAYERS_SMALL_GROUP : MAFIA_MIN_PLAYERS
}
