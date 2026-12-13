import { chromium } from 'playwright'

const BASE = process.env.BASE || 'http://localhost:4100'
const errors = []
const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] })
const mk = async (label) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['camera', 'microphone'] })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(`${label} pageerror: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && errors.push(`${label} console: ${m.text()}`))
  return page
}
const step = (s) => console.log('•', s)

const host = await mk('host')
await host.goto(BASE + '/?game=mafia')
await host.getByPlaceholder(/Vito/).fill('Amey')
await host.getByRole('button', { name: /Create New Mafia Room/ }).click()
await host.getByText('Have a code?').click()
await host.getByPlaceholder('PASS CODE').fill('TEST24')
await host.getByRole('button', { name: 'Use code' }).click()
await host.getByRole('button', { name: /Join Table/ }).waitFor({ timeout: 10000 })
await host.getByRole('button', { name: /Join Table/ }).click()
const roomCode = await host.evaluate(() => localStorage.getItem('mafia_room_code'))
step(`host created Mafia room ${roomCode} with a pass`)

// Small-group mode so 3 players can start.
await host.getByText(/small-group games/).click()
const guests = []
for (const name of ['Bo', 'Cy']) {
  const p = await mk(name)
  await p.goto(`${BASE}/?game=mafia&room=${roomCode}`)
  await p.getByPlaceholder(/Vito/).fill(name)
  await p.getByRole('button', { name: /^Join/ }).click()
  await p.getByRole('button', { name: /Join Table/ }).click()
  await p.getByRole('button', { name: /READY UP/ }).click()
  guests.push(p)
}
step('2 friends joined free and readied up')
await host.waitForTimeout(500)
await host.getByRole('button', { name: /START GAME/ }).last().click()
const all = [host, ...guests]
for (const p of all) await p.getByText('Role Assignment').first().waitFor({ timeout: 10000 })
step('role reveal on all phones')
for (const p of all) await p.getByText(/Night 1/).first().waitFor({ timeout: 15000 })
const banner = await host.locator('body').innerText()
const hasCountdown = /\b0?:?[0-9]{1,2}s?\b/.test(banner)
step(`night 1 reached; countdown visible: ${hasCountdown}`)
await host.screenshot({ path: 'e2e/screenshots/mafia-night.png' })

// Find the Mafia player and make them pick someone.
let mafiaPage = null
for (const p of all) {
  const t = await p.locator('body').innerText()
  if (/Mafia/i.test(t) && /(Choose|Select|target|eliminate)/i.test(t) && /🎯|Target/.test(t)) mafiaPage = p
}
step(`mafia phone identified: ${mafiaPage ? 'yes' : 'no (action bar text differs)'}`)
for (const p of all) await p.getByText(/Morning 1|Dawn/).first().waitFor({ timeout: 40000 })
step('night resolved → morning on all phones')
await host.screenshot({ path: 'e2e/screenshots/mafia-morning.png' })

console.log(errors.length ? `\nBROWSER ERRORS:\n${errors.join('\n')}` : '\nno browser errors')
await browser.close()
