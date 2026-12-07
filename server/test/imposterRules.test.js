import { test } from 'node:test'
import assert from 'node:assert/strict'
import { selectFairImposters, selectStartingSpeaker, tallyMainVotes, tallyTieVotes } from '../src/imposter/rules.js'

const names = ['A', 'B', 'C', 'D', 'E']

test('anti-streak: last round imposter is never picked again while others exist', () => {
  for (let i = 0; i < 200; i++) {
    const roles = selectFairImposters(names, 1, [['A']])
    assert.equal(roles.find((p) => p.name === 'A').isImposter, false)
    assert.equal(roles.filter((p) => p.isImposter).length, 1)
  }
})

test('imposter count is capped at players - 1', () => {
  assert.equal(selectFairImposters(['A', 'B', 'C'], 5).filter((p) => p.isImposter).length, 2)
})

test('first speaker: imposter is about half as likely as a civilian', () => {
  const players = [{ name: 'I', isImposter: true }, { name: 'C', isImposter: false }]
  let imp = 0
  for (let i = 0; i < 6000; i++) if (selectStartingSpeaker(players).name === 'I') imp++
  assert.ok(imp > 1700 && imp < 2300, `imposter started ${imp}/6000 (expected ~2000)`)
})

test('1 imposter: clear leader is eliminated, tie goes to a runoff', () => {
  assert.deepEqual(tallyMainVotes(names, { A: ['B'], C: ['B'], D: ['A'] }, 1), { result: ['B'], count: 2 })
  const tie = tallyMainVotes(names, { A: ['B'], B: ['A'] }, 1)
  assert.deepEqual(tie.tie.candidates.sort(), ['A', 'B'])
})

test('2 imposters: top two, locked first + runoff for second, 3-way tie fills both slots', () => {
  const clean = tallyMainVotes(names, { A: ['B', 'C'], B: ['C', 'D'], C: ['B', 'D'], D: ['B', 'C'], E: ['B', 'C'] }, 2)
  assert.deepEqual(clean.result.sort(), ['B', 'C'])
  const locked = tallyMainVotes(names, { A: ['B', 'C'], B: ['C', 'D'], C: ['B', 'D'], D: ['C', 'A'], E: ['C', 'B'] }, 2)
  // C=4 locked; B=3 and D=2 → B clear second
  assert.ok(locked.result)
  const runoff = tallyMainVotes(['A', 'B', 'C', 'D'], { A: ['B', 'C'], B: ['C', 'A'], C: ['A', 'B'] }, 2)
  assert.equal(runoff.tie.slots, 2)
  const settled = tallyTieVotes(runoff.tie, { A: 'B', B: 'C', C: 'B', D: 'C' })
  assert.deepEqual(settled.result.sort(), ['B', 'C'])
})

test('runoff still tied → revote among the leaders (host can finalize, as before)', () => {
  const out = tallyTieVotes({ candidates: ['A', 'B', 'C'], locked: [], slots: 1 }, { A: 'B', B: 'A' })
  assert.deepEqual(out.revote.candidates.sort(), ['A', 'B'])
})
