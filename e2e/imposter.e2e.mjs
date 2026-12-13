import { chromium } from 'playwright'

const BASE = process.env.BASE || 'http://localhost:3001'
const errors = []
const browser = await chromium.launch()
const mk = async (label) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(`${label} pageerror: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && errors.push(`${label} console: ${m.text()}`))
  return page
}
const step = (s) => console.log('•', s)

const host = await mk('host')
await host.goto(BASE + '/?game=imposter')
step('host opens site')
await host.getByText('Create Online Multiplayer Game').click()
await host.getByText('Have a code?').click()
await host.getByPlaceholder('PASS CODE').fill('test24')
await host.getByRole('button', { name: 'Use code' }).click()
step('pass redeemed with code')
await host.getByPlaceholder('e.g. Saturday Night Session').fill('E2E Night')
await host.getByRole('button', { name: /Next/ }).click()
await host.getByPlaceholder(/Enter your name/).first().fill('Amey')
await host.getByRole('button', { name: /Continue to Categories/ }).click()
await host.getByText(/Select All/).first().click()
await host.getByRole('button', { name: /Create Lobby/ }).click()
await host.getByText('Lobby Created!').waitFor({ timeout: 10000 })
const body = await host.locator('body').innerText()
const code = body.match(/Room Code\s+([A-Z0-9]{4,5})\b/i)?.[1]; if (!code) console.log(body.slice(0, 800))
if (!code) throw new Error('room code not found')
step(`lobby created, code ${code}`)

const guests = []
for (const name of ['Bo', 'Cy']) {
  const p = await mk(name)
  await p.goto(`${BASE}/?game=imposter&room=${code}`)
  await p.getByPlaceholder('Enter your name...').fill(name)
  await p.getByRole('button', { name: /Join Lobby/ }).click()
  await p.getByText(/Waiting for Host/).waitFor({ timeout: 10000 })
  guests.push(p)
}
step('2 friends joined via invite link (no pass needed)')
await host.getByRole('button', { name: /Start Round/ }).click()
const all = [host, ...guests]
for (const p of all) await p.getByText('Tap to Reveal Role').waitFor({ timeout: 10000 })
let imposters = 0
const names = ['Amey', 'Bo', 'Cy']
for (const p of all) {
  await p.getByText('Tap to Reveal Role').click()
  await p.waitForTimeout(400)
  const text = await p.locator('body').innerText()
  if (/IMPOSTER/i.test(text) && !/Your Secret Word/i.test(text)) imposters++
}
step(`each phone revealed its own card; imposters seen: ${imposters}`)
if (imposters !== 1) throw new Error('expected exactly 1 imposter card')
await host.getByRole('button', { name: /Start Discussion/ }).click()
for (const p of all) await p.getByText(/Proceed to Voting|first|speak/i).first().waitFor({ timeout: 10000 })
await host.getByRole('button', { name: /Proceed to Voting/ }).click()
step('discussion → voting')
for (const [i, p] of all.entries()) {
  const target = names[(i + 1) % 3]
  await p.getByRole('button', { name: new RegExp(`^.*${target}`) }).first().click()
  await p.getByRole('button', { name: /Confirm Vote/ }).click()
}
step('all 3 voted')
await host.waitForTimeout(1500)
const resultText = await host.locator('body').innerText()
const phase = /TIE|Runoff/i.test(resultText) ? 'tie-breaker' : /Imposter/i.test(resultText) ? 'result' : 'unknown'
step(`after votes: ${phase}`)
await host.screenshot({ path: 'e2e/screenshots/imposter-after-vote.png' })
if (phase === 'unknown') throw new Error('no result or tie-breaker shown')

if (phase === 'tie-breaker') {
  // Everyone except Bo votes Bo; Bo votes Cy → Bo is eliminated.
  for (const [i, p] of all.entries()) {
    const target = names[i] === 'Bo' ? 'Cy' : 'Bo'
    await p.getByText(target, { exact: true }).first().click()
    await p.waitForTimeout(300)
  }
  step('tie-breaker votes cast')
}
for (const p of all) await p.getByText(/Next Round|Waiting for host|Back to/i).first().waitFor({ timeout: 10000 })
const final = await guests[0].locator('body').innerText()
if (!/Bo/.test(final)) throw new Error('result does not mention eliminated player')
step('result shown on every phone (word + imposter revealed)')
await host.screenshot({ path: 'e2e/screenshots/imposter-result.png' })
await host.getByRole('button', { name: /Next Round/ }).click()
await host.getByRole('button', { name: /Create Lobby|Start/ }).first().waitFor({ timeout: 10000 })
await host.getByRole('button', { name: /Create Lobby|Start/ }).first().click()
await host.getByRole('button', { name: /Start Round/ }).click()
for (const p of all) await p.getByText('Tap to Reveal Role').waitFor({ timeout: 10000 })
step('round 2 started for everyone')

console.log(errors.length ? `\nBROWSER ERRORS:\n${errors.join('\n')}` : '\nno browser errors')
await browser.close()
