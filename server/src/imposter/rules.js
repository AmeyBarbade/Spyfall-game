import crypto from 'crypto'

// Server ports of the original game rules (src/services/randomEngine.js and App.jsx evaluateVotes).
// Behaviour is kept identical; only the place where it runs moved from the host's phone to the server.

export function cryptoShuffle(array) {
  const copy = [...array]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1)
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

/**
 * Anti-streak imposter selection (same rules as before):
 * last round's imposters can't be picked again while enough others exist,
 * and players from two rounds ago are only used after fresh players.
 */
export function selectFairImposters(names, numImposters = 1, history = []) {
  const total = names.length
  const needed = Math.min(numImposters, Math.max(1, total - 1))
  const lastRound = new Set(history.length > 0 ? history[history.length - 1] : [])
  const twoRoundsAgo = new Set(history.length > 1 ? history[history.length - 2] : [])
  const nonRecent = names.filter((n) => !lastRound.has(n))

  let chosen
  if (nonRecent.length >= needed) {
    const fresh = cryptoShuffle(nonRecent.filter((n) => !twoRoundsAgo.has(n)))
    const semi = cryptoShuffle(nonRecent.filter((n) => twoRoundsAgo.has(n)))
    chosen = [...fresh, ...semi].slice(0, needed)
  } else {
    const remaining = cryptoShuffle(names.filter((n) => lastRound.has(n)))
    chosen = [...cryptoShuffle(nonRecent), ...remaining].slice(0, needed)
  }
  const set = new Set(chosen)
  return names.map((name) => ({ name, isImposter: set.has(name) }))
}

/** Civilians weight 2, imposters weight 1: an imposter is half as likely to speak first. */
export function selectStartingSpeaker(players) {
  const weights = players.map((p) => (p.isImposter ? 1 : 2))
  const total = weights.reduce((a, b) => a + b, 0)
  let roll = (crypto.randomInt(0, 2 ** 32) / 2 ** 32) * total
  for (let i = 0; i < players.length; i++) {
    roll -= weights[i]
    if (roll <= 0) return players[i]
  }
  return players[players.length - 1]
}

/**
 * Main vote tally (same as the original evaluateVotes).
 * Returns { result: [names], count } or { tie: { candidates, locked, slots } } or null (no votes).
 */
export function tallyMainVotes(roundNames, votes, numImposters) {
  const numToEliminate = Math.min(numImposters || 1, Math.max(1, roundNames.length - 1))
  const counts = {}
  roundNames.forEach((n) => (counts[n] = 0))
  for (const targets of Object.values(votes)) {
    for (const t of targets) if (counts[t] !== undefined) counts[t]++
  }

  if (numToEliminate <= 1) {
    const max = Math.max(...Object.values(counts))
    if (max === 0) return null
    const leaders = roundNames.filter((n) => counts[n] === max)
    if (leaders.length === 1) return { result: [leaders[0]], count: max }
    return { tie: { candidates: leaders, locked: [], slots: 1 } }
  }

  const sorted = [...roundNames].sort((a, b) => counts[b] - counts[a])
  const v0 = counts[sorted[0]] || 0
  const v1 = counts[sorted[1]] || 0
  const v2 = counts[sorted[2]] || 0
  if (v0 === 0) return null
  if (v1 > v2) return { result: [sorted[0], sorted[1]], count: `${v0} & ${v1}` }
  if (v0 > v1 && v1 === v2) {
    return { tie: { candidates: sorted.filter((n) => counts[n] === v1), locked: [sorted[0]], slots: 1 } }
  }
  // Three or more tied at the top. Bug fix: the runoff must still fill BOTH slots
  // (before, only one player was eliminated even though there were two imposters).
  return { tie: { candidates: sorted.filter((n) => counts[n] === v0), locked: [], slots: 2 } }
}

/**
 * Tie-breaker tally (same as the original evaluateTieVotes: clear winner or revote among the leaders),
 * extended to the 2-slot runoff above using the same 2-imposter rule as the main vote.
 * Returns { result: [names], count } or { revote: { candidates, locked, slots } }.
 */
export function tallyTieVotes(tie, tieVotes) {
  const counts = {}
  tie.candidates.forEach((n) => (counts[n] = 0))
  for (const target of Object.values(tieVotes)) if (counts[target] !== undefined) counts[target]++
  const max = Math.max(...Object.values(counts))

  if (tie.slots <= 1) {
    const top = tie.candidates.filter((n) => counts[n] === max)
    if (top.length === 1 && max > 0) return { result: [...tie.locked, top[0]], count: max }
    return { revote: { candidates: top, locked: tie.locked, slots: 1 } }
  }

  const sorted = [...tie.candidates].sort((a, b) => counts[b] - counts[a])
  const v0 = counts[sorted[0]]
  const v1 = counts[sorted[1]]
  const v2 = counts[sorted[2]] ?? -1
  if (v0 > 0 && v1 > v2) return { result: [...tie.locked, sorted[0], sorted[1]], count: `${v0} & ${v1}` }
  if (v0 > v1 && v1 === v2) {
    return { revote: { candidates: sorted.filter((n) => counts[n] === v1), locked: [...tie.locked, sorted[0]], slots: 1 } }
  }
  return { revote: { candidates: sorted.filter((n) => counts[n] === v0), locked: tie.locked, slots: 2 } }
}
