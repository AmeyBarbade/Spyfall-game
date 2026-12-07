import express from 'express'
import compression from 'compression'
import cors from 'cors'
import fs from 'fs'
import path from 'path'
import { httpRateLimit, RateLimiter } from './util/rateLimit.js'
import { PassError } from './payments/passService.js'
import { createLegalPages } from './legal/pages.js'

const ORDER_ID = /^order_[A-Za-z0-9]{6,40}$/
const PAYMENT_ID = /^pay_[A-Za-z0-9]{6,40}$/

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()')
  // Razorpay opens bank/3-D Secure pages in popups that must be able to talk back to us.
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000')
  next()
}

export function createApp({ config, passService, wordBank, stats, logger }) {
  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', config.trustProxy)
  app.use(securityHeaders)
  app.use(compression())

  app.get('/health', (req, res) => {
    res.set('Cache-Control', 'no-store').json({
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime()),
      livekit: config.livekit.enabled,
      payments: config.payments.requirePass ? (config.payments.razorpayEnabled ? 'razorpay' : 'codes-only') : 'free',
      ...stats(),
    })
  })

  // ─── API ───────────────────────────────────────────────────────────
  const api = express.Router()
  api.use(cors({ origin: (origin, cb) => cb(null, !origin || config.allowedOrigins.includes(origin)) }))
  api.use(express.json({ limit: '16kb' }))

  const limiters = {
    order: new RateLimiter({ capacity: 10, refillPerSec: 10 / 60 }),
    verify: new RateLimiter({ capacity: 20, refillPerSec: 20 / 60 }),
    redeem: new RateLimiter({ capacity: 6, refillPerSec: 6 / 60 }),
    status: new RateLimiter({ capacity: 60, refillPerSec: 1 }),
  }

  const handle = (fn) => async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store').json(await fn(req.body || {}, req))
    } catch (err) {
      if (err instanceof PassError) return res.status(err.status).json({ error: err.message, code: err.code })
      if (err.code === 'GATEWAY_UNREACHABLE' || err.status) {
        logger.warn('[Payments] Razorpay error:', err.status || '', err.code || '', err.message)
        return res.status(502).json({ error: 'The payment service had a problem. Please try again.', code: 'GATEWAY_ERROR' })
      }
      logger.error('[API] Unexpected error:', err)
      res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'SERVER_ERROR' })
    }
  }
  const bad = (message) => {
    throw new PassError(message, 'BAD_REQUEST', 400)
  }

  api.get('/config', (req, res) => {
    res.set('Cache-Control', 'no-store').json({
      pass: passService.publicInfo(),
      livekitEnabled: config.livekit.enabled,
      brandName: config.business.brandName,
      supportEmail: config.business.email || null,
    })
  })

  api.get('/words', async (req, res) => {
    const words = await wordBank.get()
    res.set('Cache-Control', 'public, max-age=300').json({ source: words.source, categories: words.categories })
  })

  api.post('/pass/order', httpRateLimit(limiters.order, 'order'), handle(() => passService.createOrder()))

  api.post(
    '/pass/verify',
    httpRateLimit(limiters.verify, 'verify'),
    handle(({ orderId, paymentId, signature }) => {
      if (!ORDER_ID.test(orderId || '') || !PAYMENT_ID.test(paymentId || '') || typeof signature !== 'string') bad('Invalid payment details.')
      return passService.verifyCheckout({ orderId, paymentId, signature })
    })
  )

  api.post(
    '/pass/claim',
    httpRateLimit(limiters.verify, 'claim'),
    handle(({ orderId }) => {
      if (!ORDER_ID.test(orderId || '')) bad('Invalid order.')
      return passService.claimOrder({ orderId })
    })
  )

  api.post(
    '/pass/restore',
    httpRateLimit(limiters.verify, 'restore'),
    handle(({ paymentId, contact }) => {
      const id = typeof paymentId === 'string' ? paymentId.trim() : ''
      if (!PAYMENT_ID.test(id)) bad('Payment IDs look like pay_XXXXXXXXXXXXXX (see your Razorpay receipt).')
      if (typeof contact !== 'string' || contact.length > 100) bad('Enter the email or phone number you paid with.')
      return passService.restore({ paymentId: id, contact })
    })
  )

  api.post(
    '/pass/redeem',
    httpRateLimit(limiters.redeem, 'redeem'),
    handle(({ code }) => {
      if (typeof code !== 'string' || code.length > 40) bad('Invalid code.')
      return passService.redeem({ code })
    })
  )

  api.post(
    '/pass/status',
    httpRateLimit(limiters.status, 'status'),
    handle(({ token }) => {
      const pass = typeof token === 'string' ? passService.check(token) : null
      return pass ? { valid: true, expiresAt: pass.exp } : { valid: false }
    })
  )

  api.use((req, res) => res.status(404).json({ error: 'Not found' }))
  app.use('/api', api)

  // ─── Policy pages (Razorpay website verification) ─────────────────
  const legal = createLegalPages(config)
  const legalRoutes = {
    terms: ['/terms', '/terms-and-conditions'],
    privacy: ['/privacy', '/privacy-policy'],
    refunds: ['/refunds', '/refund-policy', '/cancellation-refund-policy'],
    delivery: ['/delivery', '/shipping-policy', '/shipping'],
    contact: ['/contact', '/contact-us', '/about'],
  }
  for (const [key, routes] of Object.entries(legalRoutes)) {
    app.get(routes, (req, res) => res.set('Cache-Control', 'public, max-age=600').type('html').send(legal[key]))
  }

  // ─── Built frontend (vite build → dist/) ──────────────────────────
  const indexFile = path.join(config.distDir, 'index.html')
  if (fs.existsSync(indexFile)) {
    app.use('/assets', express.static(path.join(config.distDir, 'assets'), { immutable: true, maxAge: '365d', index: false }))
    app.use(express.static(config.distDir, { index: false, maxAge: '1h' }))
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/socket.io') || path.extname(req.path)) return next()
      res.set('Cache-Control', 'no-cache').sendFile(indexFile)
    })
  } else {
    app.get('/', (req, res) =>
      res.type('text').send('Game server is running. Build the frontend with `npm run build`, or use the Vite dev server on port 5173.')
    )
  }

  app.use((err, req, res, next) => {
    if (err?.type === 'entity.parse.failed' || err?.type === 'entity.too.large') {
      return res.status(400).json({ error: 'Invalid request.' })
    }
    logger.error('[HTTP] Unhandled error:', err)
    if (res.headersSent) return next(err)
    res.status(500).json({ error: 'Something went wrong.' })
  })

  app.stopLimiters = () => Object.values(limiters).forEach((l) => l.stop())
  return app
}
