import crypto from 'crypto'

/**
 * Party Pass tokens: stateless, HMAC-signed bearer tokens.
 *   token = base64url(JSON payload) + "." + base64url(HMAC-SHA256(payload, secret))
 * Payload: { v: 1, pid: <razorpay payment id | "code:XYZ">, iat, exp } (times in ms)
 *
 * Razorpay stays the source of truth for payments, so no database is needed:
 * a lost token can always be re-issued from the payment itself (see passService.restore).
 */
export function createPassTokens(secret) {
  if (!secret || secret.length < 16) throw new Error('Pass token secret is too short')
  const key = Buffer.from(secret, 'utf8')

  const b64url = (buf) => Buffer.from(buf).toString('base64url')
  const mac = (data) => crypto.createHmac('sha256', key).update(data).digest()

  function sign({ pid, exp, iat = Date.now() }) {
    const body = b64url(JSON.stringify({ v: 1, pid: String(pid), iat, exp }))
    return `${body}.${b64url(mac(body))}`
  }

  function verify(token, now = Date.now()) {
    if (typeof token !== 'string' || token.length > 1024) return null
    const dot = token.indexOf('.')
    if (dot <= 0 || dot !== token.lastIndexOf('.')) return null
    const body = token.slice(0, dot)
    let given
    try {
      given = Buffer.from(token.slice(dot + 1), 'base64url')
    } catch {
      return null
    }
    const expected = mac(body)
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null
    let payload
    try {
      payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
    } catch {
      return null
    }
    if (!payload || payload.v !== 1 || typeof payload.exp !== 'number' || typeof payload.pid !== 'string') return null
    if (payload.exp <= now) return null
    return payload
  }

  return { sign, verify }
}
