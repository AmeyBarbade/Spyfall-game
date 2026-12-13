// Small, dependency-free validators for untrusted socket and HTTP payloads.
// Every function returns a clean value or null; none of them throw.

export const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

// Control characters, zero-width characters and bidi overrides that can be used to spoof names.
// eslint-disable-next-line no-control-regex
const INVISIBLE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g

export function cleanText(value, { max = 60, min = 1 } = {}) {
  if (typeof value !== 'string') return null
  const text = value.normalize('NFC').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim()
  if (text.length < min) return null
  return Array.from(text).slice(0, max).join('')
}

export const cleanPlayerName = (value) => cleanText(value, { max: 16 })

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const ROOM_CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4,6}$/

export function cleanRoomCode(value) {
  if (typeof value !== 'string') return null
  const code = value.trim().toUpperCase()
  return ROOM_CODE_RE.test(code) ? code : null
}

export function cleanId(value) {
  if (typeof value !== 'string') return null
  return /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : null
}

export function cleanToken(value, max = 2048) {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) return null
  return /^[A-Za-z0-9._~+/=-]+$/.test(value) ? value : null
}

export function pickInt(value, { min, max, fallback = null } = {}) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) return fallback
  return n
}

export function pickEnum(value, allowed, fallback = null) {
  return allowed.includes(value) ? value : fallback
}
