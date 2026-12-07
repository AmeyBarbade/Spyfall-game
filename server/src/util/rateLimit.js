/**
 * In-memory token bucket rate limiter.
 * capacity: burst size, refillPerSec: steady-state rate.
 */
export class RateLimiter {
  constructor({ capacity, refillPerSec }) {
    this.capacity = capacity
    this.refillPerSec = refillPerSec
    this.buckets = new Map()
    this.sweeper = setInterval(() => this.sweep(), 60_000)
    this.sweeper.unref?.()
  }

  take(key, cost = 1) {
    const now = Date.now()
    let bucket = this.buckets.get(key)
    if (!bucket) {
      bucket = { tokens: this.capacity, updatedAt: now }
      this.buckets.set(key, bucket)
    }
    const elapsed = (now - bucket.updatedAt) / 1000
    bucket.tokens = Math.min(this.capacity, bucket.tokens + elapsed * this.refillPerSec)
    bucket.updatedAt = now
    if (bucket.tokens < cost) return false
    bucket.tokens -= cost
    return true
  }

  sweep() {
    const now = Date.now()
    for (const [key, bucket] of this.buckets) {
      const refilled = bucket.tokens + ((now - bucket.updatedAt) / 1000) * this.refillPerSec
      if (refilled >= this.capacity) this.buckets.delete(key)
    }
  }

  stop() {
    clearInterval(this.sweeper)
  }
}

/** Express middleware factory: one limiter per route group, keyed by client IP. */
export function httpRateLimit(limiter, name) {
  return (req, res, next) => {
    if (limiter.take(`${name}:${req.ip}`)) return next()
    res.status(429).json({ error: 'Too many requests. Please wait a minute and try again.', code: 'RATE_LIMITED' })
  }
}
