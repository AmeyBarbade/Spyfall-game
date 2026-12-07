const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 }

export function createLogger(level = 'info') {
  const threshold = LEVELS[level] ?? LEVELS.info
  const stamp = () => new Date().toISOString()
  const make = (name, fn) => (...args) => {
    if (LEVELS[name] >= threshold) fn(`[${stamp()}] ${name.toUpperCase()}`, ...args)
  }
  return {
    debug: make('debug', console.log),
    info: make('info', console.log),
    warn: make('warn', console.warn),
    error: make('error', console.error),
  }
}
