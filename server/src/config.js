import dotenv from 'dotenv'
import path from 'path'
import crypto from 'crypto'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Load server/.env once, before anything reads process.env.
dotenv.config({ path: path.resolve(__dirname, '../.env') })

const DEFAULT_SHEET_CSV_URL =
  'https://docs.google.com/spreadsheets/d/e/2PACX-1vSiVxqB_PxhB2bL-hZpuqEmm1PfCtKRkq5L0vXL3QUqhtzdhcUwr9hbbOchEFdj2gY2MMN7xYwbHf9_/pub?gid=0&single=true&output=csv'

// Values copied from .env.example that were never filled in.
const PLACEHOLDER = /your[-_ ]|your-project-name|_here\b|changeme/i

function clean(value) {
  if (typeof value !== 'string') return ''
  const v = value.trim()
  return v && !PLACEHOLDER.test(v) ? v : ''
}

function int(value, fallback, { min = -Infinity, max = Infinity } = {}) {
  const n = Number.parseInt(value, 10)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

function bool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback
  return /^(1|true|yes|on)$/i.test(String(value).trim())
}

function list(value) {
  return String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

/**
 * FREE_PASS_CODES="FRIENDS24,INSTA@2027-01-31"
 * Each code grants one Party Pass. An optional @YYYY-MM-DD suffix makes the code stop working after that date.
 */
function parseFreeCodes(value) {
  return list(value)
    .map((entry) => {
      const [rawCode, rawDate] = entry.split('@')
      const code = (rawCode || '').trim().toUpperCase()
      if (!/^[A-Z0-9_-]{4,32}$/.test(code)) return null
      let expiresAt = null
      if (rawDate) {
        const t = Date.parse(`${rawDate.trim()}T23:59:59+05:30`)
        if (Number.isFinite(t)) expiresAt = t
      }
      return { code, expiresAt }
    })
    .filter(Boolean)
}

export function createConfig(env = process.env) {
  const isProd = env.NODE_ENV === 'production'
  const isTest = env.NODE_ENV === 'test'

  const allowedOrigins = new Set(list(env.ALLOWED_ORIGINS))
  if (clean(env.CLIENT_URL)) allowedOrigins.add(clean(env.CLIENT_URL).replace(/\/$/, ''))
  if (!isProd) {
    allowedOrigins.add('http://localhost:5173')
    allowedOrigins.add('http://127.0.0.1:5173')
  }

  const livekitUrl = clean(env.LIVEKIT_URL)
  const livekitApiKey = clean(env.LIVEKIT_API_KEY)
  const livekitApiSecret = clean(env.LIVEKIT_API_SECRET)

  const razorpayKeyId = clean(env.RAZORPAY_KEY_ID)
  const razorpayKeySecret = clean(env.RAZORPAY_KEY_SECRET)
  const razorpayEnabled = Boolean(razorpayKeyId && razorpayKeySecret)
  const freeCodes = parseFreeCodes(env.FREE_PASS_CODES)

  // Passes are required whenever a way to get one exists, unless REQUIRE_PASS=false.
  const requirePass = bool(env.REQUIRE_PASS, razorpayEnabled || freeCodes.length > 0)

  let tokenSecret = clean(env.PASS_TOKEN_SECRET)
  let tokenSecretIsEphemeral = false
  if (!tokenSecret) {
    if (isProd && requirePass) {
      throw new Error(
        'PASS_TOKEN_SECRET is required in production when passes are enabled. ' +
          'Set it to a long random string (e.g. `node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"`).'
      )
    }
    tokenSecret = crypto.randomBytes(32).toString('hex')
    tokenSecretIsEphemeral = true
  }
  if (tokenSecret.length < 32 && isProd) {
    throw new Error('PASS_TOKEN_SECRET must be at least 32 characters long.')
  }

  const passHours = int(env.PASS_HOURS, 24, { min: 1, max: 24 * 366 })
  const priceInr = int(env.PASS_PRICE_INR, 49, { min: 1, max: 100000 })

  return {
    isProd,
    isTest,
    port: int(env.PORT, 3001, { min: 0, max: 65535 }),
    publicUrl: clean(env.PUBLIC_URL).replace(/\/$/, ''),
    // Render, Railway, Fly and most PaaS run one reverse proxy in front of the app.
    trustProxy: env.TRUST_PROXY !== undefined ? int(env.TRUST_PROXY, 1, { min: 0, max: 10 }) : isProd ? 1 : 0,
    allowedOrigins: [...allowedOrigins],
    distDir: path.resolve(__dirname, '../../dist'),
    logLevel: env.LOG_LEVEL || (isTest ? 'error' : 'info'),

    livekit: {
      url: livekitUrl,
      apiKey: livekitApiKey,
      apiSecret: livekitApiSecret,
      enabled: Boolean(livekitUrl && livekitApiKey && livekitApiSecret),
    },

    payments: {
      requirePass,
      razorpayEnabled,
      razorpayKeyId,
      razorpayKeySecret,
      tokenSecret,
      tokenSecretIsEphemeral,
      currency: 'INR',
      priceInr,
      amountPaise: priceInr * 100,
      hours: passHours,
      productId: `party_pass_${passHours}h`,
      passName: clean(env.PASS_NAME) || (passHours === 24 ? '24-Hour Party Pass' : `${passHours}-Hour Party Pass`),
      freeCodes,
    },

    words: {
      sheetCsvUrl: clean(env.SHEET_CSV_URL) || DEFAULT_SHEET_CSV_URL,
      refreshMs: int(env.WORDS_REFRESH_MINUTES, 10, { min: 1, max: 1440 }) * 60 * 1000,
    },

    business: {
      brandName: clean(env.BRAND_NAME) || 'Imposter & Mafia Party Games',
      legalName: clean(env.BUSINESS_LEGAL_NAME) || clean(env.BUSINESS_NAME) || 'Amey Barbade',
      email: clean(env.SUPPORT_EMAIL),
      phone: clean(env.SUPPORT_PHONE),
      address: clean(env.BUSINESS_ADDRESS),
      jurisdiction: clean(env.BUSINESS_JURISDICTION) || 'India',
    },

    limits: {
      maxRoomsPerGame: int(env.MAX_ROOMS_PER_GAME, 2000, { min: 1 }),
      maxConnectionsPerIp: int(env.MAX_CONNECTIONS_PER_IP, 40, { min: 1 }),
    },
  }
}

export const config = createConfig()
