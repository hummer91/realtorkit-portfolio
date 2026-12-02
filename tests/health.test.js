import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../server/app.js'

test('GET /api/health answers ok', async (t) => {
  const server = createApp().listen(0)
  t.after(() => server.close())
  await new Promise((resolve) => server.once('listening', resolve))
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/health`)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { ok: true })
})
