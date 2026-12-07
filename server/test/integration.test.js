import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'crypto'
import { io as connect } from 'socket.io-client'
import { createConfig } from '../src/config.js'
import { createGameServer } from '../src/server.js'

// ─── Fake Razorpay (same request/response shapes as api.razorpay.com/v1) ───
const KEY_SECRET = 'test_secret_abc'
const rzp = { orders: new Map(), payments: new Map(), n: 0 }
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
async function fakeRazorpay(url, init = {}) {
  const path = new URL(url).pathname.replace('/v1', '')
  const body = init.body ? JSON.parse(init.body) : {}
  let m
  if (init.method === 'POST' && path === '/orders') {
    const order = { id: `order_T${++rzp.n}abcdefgh`, entity: 'order', amount: body.amount, currency: body.currency, receipt: body.receipt, notes: body.notes, status: 'created' }
    rzp.orders.set(order.id, order)
    return json(200, order)
  }
  if ((m = path.match(/^\/orders\/([^/]+)\/payments$/))) {
    return json(200, { entity: 'collection', items: [...rzp.payments.values()].filter((p) => p.order_id === m[1]) })
  }
  if ((m = path.match(/^\/orders\/([^/]+)$/))) return rzp.orders.has(m[1]) ? json(200, rzp.orders.get(m[1])) : json(400, { error: { code: 'BAD_REQUEST_ERROR', description: 'The id provided does not exist' } })
  if ((m = path.match(/^\/payments\/([^/]+)\/capture$/))) {
    const p = rzp.payments.get(m[1])
    p.status = 'captured'
    return json(200, p)
  }
  if ((m = path.match(/^\/payments\/([^/]+)$/))) return rzp.payments.has(m[1]) ? json(200, rzp.payments.get(m[1])) : json(400, { error: { code: 'BAD_REQUEST_ERROR', description: 'The id provided does not exist' } })
  return json(404, {})
}
function pay(orderId, { status = 'captured', createdAt = Math.floor(Date.now() / 1000) } = {}) {
  const order = rzp.orders.get(orderId)
  const payment = { id: `pay_T${++rzp.n}abcdefgh`, entity: 'payment', amount: order.amount, currency: order.currency, status, order_id: orderId, email: 'friend@example.com', contact: '+919876543210', created_at: createdAt }
  rzp.payments.set(payment.id, payment)
  const signature = crypto.createHmac('sha256', KEY_SECRET).update(`${orderId}|${payment.id}`).digest('hex')
  return { payment, signature }
}

let server
let base
before(async () => {
  const config = createConfig({
    NODE_ENV: 'test',
    RAZORPAY_KEY_ID: 'rzp_test_key',
    RAZORPAY_KEY_SECRET: KEY_SECRET,
    PASS_TOKEN_SECRET: 'x'.repeat(40),
    FREE_PASS_CODES: 'FRIENDS24,OLDCODE@2020-01-01',
    SHEET_CSV_URL: 'https://sheet.test/words.csv',
    LOG_LEVEL: 'silent',
  })
  config.port = 0
  const wordsFetch = async () => new Response('Movies,Food\nSholay,Biryani\n"Dil, Chahta Hai",Poha\n')
  server = createGameServer({ config, razorpayFetch: fakeRazorpay, wordsFetch })
  await new Promise((r) => server.httpServer.listen(0, r))
  base = `http://localhost:${server.httpServer.address().port}`
})
const opened = []
after(async () => {
  opened.forEach((s) => s.close())
  await server.close()
})

const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, ...(await r.json()) }))

async function client(ns) {
  const s = connect(base + ns, { transports: ['websocket'], forceNew: true })
  opened.push(s)
  await new Promise((r, j) => { s.on('connect', r); s.on('connect_error', j) })
  s.latest = null
  s.on('state:sync', (st) => (s.latest = st))
  s.on('imposter:state', (st) => (s.latest = st))
  s.call = (event, payload) => new Promise((r) => s.emit(event, payload, r))
  return s
}
const until = async (fn, ms = 4000) => {
  const end = Date.now() + ms
  while (Date.now() < end) { if (fn()) return; await new Promise((r) => setTimeout(r, 20)) }
  throw new Error('timed out waiting for condition')
}

async function buyPass() {
  const order = await post('/api/pass/order', {})
  const { payment, signature } = pay(order.orderId)
  const pass = await post('/api/pass/verify', { orderId: order.orderId, paymentId: payment.id, signature })
  return { order, payment, pass }
}

// ─── Payments ───────────────────────────────────────────────────────

test('words come from the sheet (quoted commas handled)', async () => {
  const res = await fetch(base + '/api/words').then((r) => r.json())
  assert.equal(res.source, 'sheet')
  assert.deepEqual(res.categories.Movies, ['Sholay', 'Dil, Chahta Hai'])
})

test('buy → verify gives a 24h pass; forged signature is rejected', async () => {
  const { pass } = await buyPass()
  assert.ok(pass.token)
  assert.ok(Math.abs(pass.expiresAt - (Date.now() + 24 * 3600e3)) < 5000)
  const order = await post('/api/pass/order', {})
  const { payment } = pay(order.orderId)
  const forged = await post('/api/pass/verify', { orderId: order.orderId, paymentId: payment.id, signature: 'a'.repeat(64) })
  assert.equal(forged.status, 400)
  assert.equal(forged.code, 'BAD_SIGNATURE')
})

test('authorized-but-uncaptured payment gets captured before the pass is issued', async () => {
  const order = await post('/api/pass/order', {})
  const { payment, signature } = pay(order.orderId, { status: 'authorized' })
  const res = await post('/api/pass/verify', { orderId: order.orderId, paymentId: payment.id, signature })
  assert.ok(res.token)
  assert.equal(rzp.payments.get(payment.id).status, 'captured')
})

test('closed tab: claim recovers the pass from the order', async () => {
  const order = await post('/api/pass/order', {})
  assert.equal((await post('/api/pass/claim', { orderId: order.orderId })).pending, true)
  pay(order.orderId)
  assert.ok((await post('/api/pass/claim', { orderId: order.orderId })).token)
})

test('restore needs the matching email/phone and never extends an old pass', async () => {
  const { payment, pass } = await buyPass()
  const wrong = await post('/api/pass/restore', { paymentId: payment.id, contact: 'someone@else.com' })
  assert.equal(wrong.status, 403)
  const ok = await post('/api/pass/restore', { paymentId: payment.id, contact: '98765 43210' })
  assert.equal(ok.expiresAt, pass.expiresAt)
  const oldOrder = await post('/api/pass/order', {})
  const old = pay(oldOrder.orderId, { createdAt: Math.floor(Date.now() / 1000) - 25 * 3600 })
  const expired = await post('/api/pass/restore', { paymentId: old.payment.id, contact: 'friend@example.com' })
  assert.equal(expired.code, 'PASS_EXPIRED')
})

test('free codes: valid, expired and wrong', async () => {
  assert.ok((await post('/api/pass/redeem', { code: 'friends24' })).token)
  assert.equal((await post('/api/pass/redeem', { code: 'OLDCODE' })).code, 'CODE_EXPIRED')
  assert.equal((await post('/api/pass/redeem', { code: 'NOPE' })).code, 'INVALID_CODE')
})

test('policy pages and health respond', async () => {
  for (const path of ['/terms', '/privacy', '/refunds', '/delivery', '/contact']) {
    assert.equal((await fetch(base + path)).status, 200, path)
  }
  assert.equal((await fetch(base + '/health').then((r) => r.json())).status, 'ok')
})

// ─── Mafia over real sockets ────────────────────────────────────────

test('mafia: host needs a pass; friends join free; full game reaches GAME_OVER', async () => {
  const host = await client('/mafia')
  assert.equal((await host.call('room:create', { playerName: 'Host' })).code, 'PASS_REQUIRED')
  const { pass } = await buyPass()
  const created = await host.call('room:create', { playerName: 'Host', passToken: pass.token, initialSettings: { allowDevMode: true } })
  assert.ok(created.success)

  const others = []
  for (const name of ['Bo', 'Cy', 'Di']) {
    const s = await client('/mafia')
    const res = await s.call('room:join', { roomCode: created.roomCode, playerName: name })
    assert.ok(res.success, `${name} joins without a pass`)
    s.playerId = res.playerId
    others.push(s)
  }
  const dup = await client('/mafia')
  assert.equal((await dup.call('room:join', { roomCode: created.roomCode, playerName: 'bo' })).code, 'NAME_TAKEN')
  dup.close()
  for (const s of others) await s.call('lobby:toggleReady', {})
  host.playerId = created.playerId
  const all = [host, ...others]
  const start = await host.call('game:start', {})
  assert.ok(start.success, JSON.stringify(start))
  await until(() => all.every((s) => s.latest?.phase === 'ROLE_REVEAL'))
  for (const s of all) {
    const visible = s.latest.players.filter((p) => p.role)
    assert.ok(visible.some((p) => p.id === s.playerId), 'each player sees their own role')
    if (visible.find((p) => p.id === s.playerId).role !== 'MAFIA') assert.equal(visible.length, 1, 'non-Mafia see only themselves')
  }

  // Fast-forward the clock: drive phases directly through the room's state machine.
  const room = server.mafia.rooms.getRoom(created.roomCode)
  room.fsm.transitionTo('NIGHT')
  const mafia = [...room.players.values()].find((p) => p.role === 'MAFIA')
  const victim = [...room.players.values()].find((p) => p.role !== 'MAFIA')
  const mafiaSocket = all.find((s) => (s.playerId || created.playerId) === mafia.id) || host
  await mafiaSocket.call('night:mafiaTarget', { targetId: victim.id, phaseId: room.phaseId })
  room.fsm.transitionTo('DAWN_COOLDOWN')
  assert.equal(room.lastNightResult.victimId === victim.id || room.lastNightResult.saved, true)
  for (const p of room.players.values()) if (p.role !== 'MAFIA') p.isAlive = p.id === victim.id ? false : p.isAlive
  room.fsm.transitionTo('DAY_VOTING')
  for (const s of all) {
    const id = s.playerId || created.playerId
    if (room.players.get(id).isAlive) await s.call('day:castVote', { targetId: mafia.id === id ? 'SKIP' : mafia.id, phaseId: room.phaseId })
  }
  await until(() => room.phase === 'EXECUTION_REVEAL', 5000)
  assert.equal(room.lastExecutedId, mafia.id)
  assert.equal(room.winner, 'VILLAGERS')
  await until(() => host.latest?.phase === 'EXECUTION_REVEAL')
  assert.equal(host.latest.lastExecutedId, mafia.id, 'execution banner gets the executed player (was always "nobody")')
  all.forEach((s) => s.close())
})

test('mafia: leaving the lobby really removes the player (no ghost blocking Start)', async () => {
  const { pass } = await buyPass()
  const host = await client('/mafia')
  const created = await host.call('room:create', { playerName: 'Host', passToken: pass.token })
  const guest = await client('/mafia')
  await guest.call('room:join', { roomCode: created.roomCode, playerName: 'Guest' })
  await until(() => host.latest?.players.length === 2)
  await guest.call('room:leave', {})
  await until(() => host.latest?.players.length === 1)
  host.close()
  guest.close()
})

// ─── Imposter over real sockets ─────────────────────────────────────

test('imposter: roles stay private, votes resolve, result reveals everything', async () => {
  const { pass } = await buyPass()
  const host = await client('/imposter')
  const created = await host.call('room:create', { playerName: 'Amey', gameName: 'Test Night', totalPlayers: 4, numImposters: 1, passToken: pass.token })
  assert.ok(created.success)
  const guests = []
  for (const name of ['Bo', 'Cy', 'Di']) {
    const s = await client('/imposter')
    assert.ok((await s.call('room:join', { roomCode: created.roomCode, playerName: name })).success)
    guests.push(s)
  }
  const all = [host, ...guests]
  assert.equal((await host.call('host:startRound', {})).error, 'Pick categories for this round first.')
  assert.ok((await host.call('host:setWord', { word: 'Biryani', category: 'Food' })).success)
  assert.ok((await host.call('host:startRound', {})).success)
  await until(() => all.every((s) => s.latest?.phase === 'REVEAL'))

  const imposters = all.filter((s) => s.latest.round.myRole.isImposter)
  assert.equal(imposters.length, 1)
  for (const s of all) {
    const raw = JSON.stringify(s.latest)
    if (s.latest.round.myRole.isImposter) assert.equal(raw.includes('Biryani'), false, 'imposter never receives the word')
    else assert.equal(s.latest.round.myRole.secretWord, 'Biryani')
    assert.equal(s.latest.round.players.some((p) => 'isImposter' in p), false, 'nobody sees roles before the result')
  }

  assert.ok((await host.call('host:startDiscussion', {})).success)
  assert.ok((await host.call('host:startVoting', {})).success)
  await until(() => all.every((s) => s.latest?.phase === 'VOTING'))
  const impName = imposters[0].latest.me.name
  for (const s of all) {
    const me = s.latest.me.name
    const target = me === impName ? all.find((x) => x.latest.me.name !== me).latest.me.name : impName
    assert.ok((await s.call('player:vote', { targets: [target] })).success)
  }
  await until(() => host.latest?.phase === 'RESULT')
  assert.equal(host.latest.round.result.votedPlayer[0].name, impName)
  assert.equal(host.latest.round.result.votedPlayer[0].isImposter, true)
  assert.ok((await host.call('host:nextRound', {})).success)
  await until(() => guests[0].latest?.phase === 'LOBBY')
  all.forEach((s) => s.close())
})

test('imposter: other players only see THAT you voted, not who for', async () => {
  const { pass } = await buyPass()
  const host = await client('/imposter')
  const created = await host.call('room:create', { playerName: 'H', totalPlayers: 3, numImposters: 1, passToken: pass.token })
  const a = await client('/imposter')
  const b = await client('/imposter')
  await a.call('room:join', { roomCode: created.roomCode, playerName: 'A' })
  await b.call('room:join', { roomCode: created.roomCode, playerName: 'B' })
  await host.call('host:setWord', { word: 'Goa', category: 'Places' })
  await host.call('host:startRound', {})
  await host.call('host:startDiscussion', {})
  await host.call('host:startVoting', {})
  await a.call('player:vote', { targets: ['B'] })
  await until(() => b.latest?.round?.votesMap?.A)
  assert.equal(b.latest.round.votesMap.A, true)
  assert.deepEqual(a.latest.round.votesMap.A, ['B'])
  ;[host, a, b].forEach((s) => s.close())
})
