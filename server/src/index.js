import { config } from './config.js'
import { createGameServer } from './server.js'

const server = createGameServer({ config })
const { logger } = server

if (config.payments.tokenSecretIsEphemeral && config.payments.requirePass) {
  logger.warn('[Payments] PASS_TOKEN_SECRET is not set: passes stop working whenever the server restarts.')
}
if (config.isProd && config.payments.razorpayEnabled && !config.business.email) {
  logger.warn('[Legal] SUPPORT_EMAIL is not set. Razorpay requires contact details on /contact, /terms and /refunds.')
}

server.wordBank.refresh()

server.httpServer.listen(config.port, () => {
  logger.info('========================================')
  logger.info(` Party games server on port ${config.port} (${config.isProd ? 'production' : 'development'})`)
  logger.info(` LiveKit video: ${config.livekit.enabled ? 'on' : 'mock mode'}`)
  logger.info(
    ` Party Pass: ${!config.payments.requirePass ? 'off (everything free)' : config.payments.razorpayEnabled ? `₹${config.payments.priceInr} via Razorpay` : 'codes only'}`
  )
  logger.info('========================================')
})

let shuttingDown = false
async function shutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  logger.info(`[Server] ${signal} received, shutting down`)
  const force = setTimeout(() => process.exit(0), 8000)
  force.unref()
  try {
    await server.close()
  } finally {
    server.httpServer.close(() => process.exit(0))
  }
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

// Last line of defence: log and keep serving instead of dropping every game in progress.
process.on('unhandledRejection', (err) => logger.error('[Server] Unhandled rejection:', err))
process.on('uncaughtException', (err) => logger.error('[Server] Uncaught exception:', err))
