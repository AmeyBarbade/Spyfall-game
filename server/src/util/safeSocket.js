import { isPlainObject } from './validate.js'

/**
 * Returns an `on(event, handler)` that makes a socket handler safe to expose to the internet:
 *  - a missing, null or non-object payload never throws (it used to crash the whole server)
 *  - sync and async errors are caught and logged instead of becoming unhandled rejections
 *  - every socket is rate limited
 *  - the acknowledgement callback is optional and can only be called once
 */
export function createSafeOn(socket, { limiter, logger, namespace }) {
  return function on(event, handler) {
    socket.on(event, async (...args) => {
      let payload = args[0]
      let ack = args[args.length - 1]
      if (typeof payload === 'function') {
        ack = payload
        payload = {}
      }
      let replied = false
      const reply = (data) => {
        if (replied || typeof ack !== 'function') return
        replied = true
        try {
          ack(data)
        } catch {
          // client callbacks can't hurt us
        }
      }

      if (!limiter.take(socket.id)) {
        reply({ error: 'You are doing that too fast. Please slow down.', code: 'RATE_LIMITED' })
        return
      }
      if (payload === undefined || payload === null) payload = {}
      if (!isPlainObject(payload)) {
        reply({ error: 'Invalid request.', code: 'BAD_REQUEST' })
        return
      }

      try {
        await handler(payload, reply)
      } catch (err) {
        logger.error(`[${namespace}] handler "${event}" failed:`, err)
        reply({ error: 'Something went wrong. Please try again.', code: 'SERVER_ERROR' })
      }
    })
  }
}

export function socketIp(socket, trustProxy) {
  if (trustProxy) {
    const forwarded = socket.handshake.headers['x-forwarded-for']
    if (typeof forwarded === 'string' && forwarded.length) {
      const parts = forwarded.split(',').map((s) => s.trim()).filter(Boolean)
      // With N trusted proxies, the client is the Nth address from the right.
      const idx = Math.max(0, parts.length - trustProxy)
      if (parts[idx]) return parts[idx]
    }
  }
  return socket.handshake.address || 'unknown'
}
