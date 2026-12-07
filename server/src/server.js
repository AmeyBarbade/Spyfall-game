import http from 'http'
import { Server } from 'socket.io'
import { createApp } from './app.js'
import { createLogger } from './util/logger.js'
import { RateLimiter } from './util/rateLimit.js'
import { socketIp } from './util/safeSocket.js'
import { createPassTokens } from './payments/passTokens.js'
import { createPassService } from './payments/passService.js'
import { createRazorpayClient } from './payments/razorpay.js'
import { createWordBank } from './words/wordBank.js'
import { configureLiveKit } from './mafia/livekitService.js'
import { registerMafiaNamespace } from './mafia/handlers.js'
import { registerImposterNamespace } from './imposter/handlers.js'

/**
 * Builds the whole game server (HTTP + Socket.io) without listening, so tests can start it on any port
 * and inject a fake Razorpay or word source.
 */
export function createGameServer({ config, razorpayFetch, wordsFetch, logger = createLogger(config.logLevel) }) {
  configureLiveKit(config.livekit, logger)

  const p = config.payments
  const razorpay = p.razorpayEnabled
    ? createRazorpayClient({ keyId: p.razorpayKeyId, keySecret: p.razorpayKeySecret, fetchImpl: razorpayFetch || globalThis.fetch })
    : null
  const passService = createPassService({ config, razorpay, tokens: createPassTokens(p.tokenSecret) })
  const wordBank = createWordBank({ sheetCsvUrl: config.words.sheetCsvUrl, refreshMs: config.words.refreshMs, fetchImpl: wordsFetch || globalThis.fetch, logger })

  let mafia = null
  let imposter = null
  const stats = () => ({ mafia: mafia?.rooms.stats(), imposter: imposter?.rooms.stats() })

  const app = createApp({ config, passService, wordBank, stats, logger })
  const httpServer = http.createServer(app)
  const io = new Server(httpServer, {
    cors: { origin: (origin, cb) => cb(null, !origin || config.allowedOrigins.includes(origin)) },
    maxHttpBufferSize: 32 * 1024,
    pingInterval: 20_000,
    pingTimeout: 25_000,
  })

  const limiters = {
    events: new RateLimiter({ capacity: 30, refillPerSec: 15 }), // per socket
    create: new RateLimiter({ capacity: 6, refillPerSec: 6 / 60 }), // per IP
    join: new RateLimiter({ capacity: 20, refillPerSec: 20 / 60 }), // per IP
  }
  const ipOf = (socket) => socketIp(socket, config.trustProxy)

  // Cap simultaneous connections per IP so one script can't exhaust the server.
  const connectionsPerIp = new Map()
  io.engine.on('connection', (rawSocket) => {
    const ip = config.trustProxy && rawSocket.request.headers['x-forwarded-for']
      ? String(rawSocket.request.headers['x-forwarded-for']).split(',').map((s) => s.trim()).filter(Boolean).slice(-config.trustProxy)[0]
      : rawSocket.remoteAddress
    const count = (connectionsPerIp.get(ip) || 0) + 1
    if (count > config.limits.maxConnectionsPerIp) {
      rawSocket.close()
      return
    }
    connectionsPerIp.set(ip, count)
    rawSocket.on('close', () => {
      const left = (connectionsPerIp.get(ip) || 1) - 1
      if (left <= 0) connectionsPerIp.delete(ip)
      else connectionsPerIp.set(ip, left)
    })
  })

  const deps = { io, config, passService, logger, limiters, ipOf }
  mafia = registerMafiaNamespace(deps)
  imposter = registerImposterNamespace(deps)

  async function close() {
    io.of('/mafia').emit('server:restarting')
    io.of('/imposter').emit('server:restarting')
    mafia.rooms.stop()
    imposter.rooms.stop()
    Object.values(limiters).forEach((l) => l.stop())
    app.stopLimiters()
    const closing = new Promise((resolve) => io.close(() => resolve()))
    httpServer.closeIdleConnections?.()
    setTimeout(() => httpServer.closeAllConnections?.(), 2000).unref()
    await closing
  }

  return { app, httpServer, io, passService, wordBank, mafia, imposter, logger, close }
}
