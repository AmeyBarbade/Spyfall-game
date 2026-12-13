import { DEFAULT_CATEGORIES } from './defaultWords.js'

const MAX_CATEGORIES = 100
const MAX_WORDS_PER_CATEGORY = 2000
const MAX_WORD_LENGTH = 60
const MAX_CSV_BYTES = 2 * 1024 * 1024

/** RFC 4180 CSV parser (quoted fields, escaped quotes, CRLF). */
export function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

function cleanWord(value) {
  if (typeof value !== 'string') return ''
  return value.replace(/\s+/g, ' ').trim().slice(0, MAX_WORD_LENGTH)
}

/** Header row = category names, the cells below each header = that category's words. */
export function categoriesFromCsv(text) {
  const rows = parseCsv(text.replace(/^\uFEFF/, ''))
  if (rows.length < 2) return {}
  const headers = rows[0].map(cleanWord)
  const categories = {}
  headers.forEach((header, col) => {
    if (!header || Object.keys(categories).length >= MAX_CATEGORIES) return
    const seen = new Set()
    const words = []
    for (let r = 1; r < rows.length && words.length < MAX_WORDS_PER_CATEGORY; r++) {
      const word = cleanWord(rows[r][col])
      const key = word.toLowerCase()
      if (word && !seen.has(key)) {
        seen.add(key)
        words.push(word)
      }
    }
    if (words.length) categories[header] = words
  })
  return categories
}

/**
 * Word bank backed by the published Google Sheet, cached in memory and refreshed in the background.
 * Falls back to the last good copy, then to the built-in list, so a Google outage never blocks a game.
 */
export function createWordBank({ sheetCsvUrl, refreshMs = 10 * 60 * 1000, fetchImpl = globalThis.fetch, logger }) {
  let state = { categories: DEFAULT_CATEGORIES, source: 'builtin', fetchedAt: 0 }
  let inflight = null
  let lastAttempt = 0
  let firstLoadDone = false

  async function refresh() {
    if (!sheetCsvUrl || !fetchImpl) return state
    if (inflight) return inflight
    lastAttempt = Date.now()
    inflight = (async () => {
      try {
        const res = await fetchImpl(sheetCsvUrl, { signal: AbortSignal.timeout(8000), redirect: 'follow' })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const text = await res.text()
        if (text.length > MAX_CSV_BYTES) throw new Error('sheet too large')
        const categories = categoriesFromCsv(text)
        if (!Object.keys(categories).length) throw new Error('no categories with words found')
        state = { categories, source: 'sheet', fetchedAt: Date.now() }
        logger?.info(`[Words] Loaded ${Object.keys(categories).length} categories from Google Sheet`)
      } catch (err) {
        logger?.warn(`[Words] Google Sheet unavailable (${err.message}); using ${state.source} words`)
      } finally {
        inflight = null
        firstLoadDone = true
      }
      return state
    })()
    return inflight
  }

  return {
    /** Current categories; refreshes in the background when stale. Only the very first load is awaited. */
    async get() {
      if (!lastAttempt || Date.now() - lastAttempt > refreshMs) refresh()
      if (inflight && !firstLoadDone) await inflight
      return state
    },
    peek: () => state,
    refresh,
  }
}
