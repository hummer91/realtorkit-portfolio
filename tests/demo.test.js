// The demo wiring (public copy): seeded data, the collector round trip through /api/ingest,
// and the mock AI gateway answering the server's real HTTP client.
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createApp } from '../server/app.js'
import { openStore } from '../server/db.js'
import { hashPassword } from '../server/auth/password.js'
import { buildMessage } from '../src/customer/message.js'
import { DEMO_DATA_KEY, DEMO_EXTENSION, marketTick, prepareDemoStore, resetDemoStore } from '../demo/seed.js'
import { DEMO_GATEWAY_TOKEN, demoRoutes } from '../demo/routes.js'

async function start(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'realtorkit-demo-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const distDir = path.join(dir, 'dist')
  mkdirSync(distDir)
  writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><title>demo</title>')
  // Listen first so the mock gateway URL is known before the app reads it.
  const server = http.createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}`
  process.env.RTK_AI_GATEWAY_URL = `${base}/api/demo/gateway`
  process.env.RTK_AI_GATEWAY_TOKEN = DEMO_GATEWAY_TOKEN
  const store = openStore({ filename: prepareDemoStore(path.join(dir, 'state')) })
  const app = createApp({
    store, distDir, dataKey: DEMO_DATA_KEY, demoRoutes: demoRoutes({ marketTick }),
    authConfig: { adminId: 'demo', passwordHash: hashPassword('demo'), sessionSecret: 'x'.repeat(64) },
  })
  server.on('request', app)
  t.after(() => { server.closeAllConnections(); server.close(); store.close() })
  const login = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'demo', password: 'demo' }) })
  assert.equal(login.status, 200)
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const api = async (route, { body, headers = {} } = {}) => {
    const res = await fetch(base + route, { method: body ? 'POST' : 'GET', headers: { cookie, 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) })
    return { status: res.status, ...(await res.json()) }
  }
  return { base, api, store, dir }
}

test('the seed builds three complexes, three collections, customers and news once per version', async t => {
  const { api, store, dir } = await start(t)
  assert.equal((await api('/api/complexes')).complexes.length, 3)
  assert.equal(marketTick(store), 3)
  const home = await api('/api/customer/home')
  assert.equal(home.total_customers, 5)
  assert.ok(home.counts.news_customers > 0)
  // A second start with the same version keeps the database.
  assert.equal(prepareDemoStore(path.join(dir, 'state')), path.join(dir, 'state', 'realtorkit-demo.sqlite'))
  assert.equal(marketTick(store), 3)
})

test('the demo collector round trip goes through the job token and /api/ingest', async t => {
  const { api } = await start(t)
  const job = await api('/api/jobs', { body: { extension: DEMO_EXTENSION } })
  assert.equal(job.status, 'running')
  const { complexes } = await api('/api/demo/pages', { body: { complexes: job.complexes } })
  const result = await api('/api/ingest', {
    headers: { authorization: `Bearer ${job.token}` },
    body: { job_id: job.id, complexes: job.complexes.map((c, i) => ({ complex_no: c.complex_no, pages: complexes[i].pages })) },
  })
  assert.equal(result.status, 'ok')
  assert.equal(result.complexes.every(c => c.status === 'ok'), true)
  const changed = result.complexes.reduce((n, c) => n + c.changes.added.length + c.changes.removed.length + c.changes.price_changed.length, 0)
  assert.ok(changed > 0)
})

test('the mock gateway needs its token, and the fact check drops a polished text that changed a price', async t => {
  const { base, api } = await start(t)
  assert.equal((await fetch(base + '/api/demo/gateway/v1/candidates')).status, 401)
  const buyer = (await api('/api/customers')).customers.find(c => c.kind === 'buyer')
  const rows = (await api(`/api/customers/${buyer.id}/listings`)).listings.slice(0, 2)
  const template = buildMessage(rows, { links: true })
  const listings = rows.map(({ job_id, complex_no, group_key }) => ({ job_id, complex_no, group_key }))
  const states = []
  for (let i = 0; i < 3; i++) {
    const { polish_id } = await api(`/api/customers/${buyer.id}/message-polish`, { body: { listings, links: true, template } })
    let result
    do {
      await new Promise(resolve => setTimeout(resolve, 200))
      result = await api(`/api/customers/${buyer.id}/message-polish/${polish_id}`)
    } while (result.state === 'running')
    states.push(result.state)
    if (result.state === 'ok') assert.match(result.text, /고객님/)
    else assert.ok(result.reasons.some(reason => reason.kind === 'missing' && reason.item === 1))
  }
  assert.deepEqual(states, ['ok', 'ok', 'rejected'])
})

test('a reset wipes what visitors typed and restores the seeded state on the open connection', async t => {
  const { base, api, store, dir } = await start(t)
  assert.deepEqual(await (await fetch(base + '/api/demo/info')).json(), { reset_minutes: 0 })
  assert.equal((await api('/api/customers', { body: { alias: '방문자가 쓴 고객' } })).status, 201)
  assert.equal((await api('/api/customer/home')).total_customers, 6)
  resetDemoStore(store, path.join(dir, 'state', 'realtorkit-demo.sqlite'))
  assert.equal((await api('/api/customer/home')).total_customers, 5)
  assert.equal(marketTick(store), 3)
  assert.equal((await api('/api/customers')).customers.some(c => c.alias === '방문자가 쓴 고객'), false)
})
