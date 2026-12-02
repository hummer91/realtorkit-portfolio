// Public copy: the production suite checks the collection pipeline against saved real
// responses, which this repository does not ship. These tests drive the same ingest path
// with pages from the fictional market (demo/market.js).
import test from 'node:test'
import assert from 'node:assert/strict'
import { openStore } from '../server/db.js'
import { validateArticlePage } from '../shared/article-fields.js'
import { marketPages, DEMO_COMPLEXES } from '../demo/market.js'
import { DEMO_EXTENSION } from '../demo/seed.js'

const complexes = DEMO_COMPLEXES.map(({ complex_no, name }) => ({ complex_no, name }))
const today = new Date('2026-12-01T03:00:00Z')
function setup(t, options = {}) {
  const store = openStore({ filename: ':memory:', complexes, ...options })
  t.after(() => store.close())
  return store
}
const send = (store, job, items) => store.ingest(job.id, job.token, { job_id: job.id, complexes: items })
const pagesFor = (no, tick = 0) => marketPages(no, { tick, today })
const groupCount = pages => pages.reduce((sum, page) => sum + page.result.list.length, 0)

test('fictional market pages pass the shared field contract at every tick', () => {
  for (const { complex_no } of complexes) for (let tick = 0; tick < 10; tick++) {
    const pages = pagesFor(complex_no, tick)
    for (const page of pages) assert.equal(validateArticlePage(page, complex_no), null)
    assert.equal(groupCount(pages), pages[0].result.totalCount)
    assert.equal(pages.at(-1).result.hasNextPage, false)
  }
})

test('a full collection saves every group and registration and reports ok per complex', t => {
  const store = setup(t)
  const job = store.createJob({ extension: DEMO_EXTENSION })
  const pages = Object.fromEntries(complexes.map(c => [c.complex_no, pagesFor(c.complex_no)]))
  const result = send(store, job, complexes.map(c => ({ complex_no: c.complex_no, pages: pages[c.complex_no] })))
  assert.equal(result.status, 'ok')
  for (const c of result.complexes) {
    const expected = pages[c.complex_no]
    assert.equal(c.status, 'ok')
    assert.equal(c.received_count, groupCount(expected))
    const registrations = expected.flatMap(p => p.result.list).reduce((n, g) => n + (g.duplicatedArticleInfo?.articleInfoList.length ?? 1), 0)
    assert.equal(c.registration_count, registrations)
  }
  const [row] = store.getListings(job.id, '900101')
  assert.match(String(row.price + row.deposit), /^\d+$/)
  assert.equal(typeof row.is_exclusive, 'boolean')
})

test('the next collection reports added, removed and price-changed listings against the last ok one', t => {
  const store = setup(t)
  let previous
  const seen = { added: 0, removed: 0, price_changed: 0 }
  for (let tick = 0; tick < 6; tick++) {
    const job = store.createJob({ extension: DEMO_EXTENSION, complexNo: '900101' })
    const result = send(store, job, [{ complex_no: '900101', pages: pagesFor('900101', tick) }])
    const changes = result.complexes[0].changes
    if (tick === 0) assert.equal(changes.baseline_job_id, null)
    else {
      assert.equal(changes.baseline_job_id, previous)
      const before = new Set(store.getListings(previous, '900101').map(l => l.article_no))
      const after = new Set(store.getListings(job.id, '900101').map(l => l.article_no))
      assert.deepEqual(changes.added.sort(), [...after].filter(no => !before.has(no)).sort())
      assert.deepEqual(changes.removed.sort(), [...before].filter(no => !after.has(no)).sort())
      for (const change of changes.price_changed) assert.notDeepEqual(change.before, change.after)
      for (const key of Object.keys(seen)) seen[key] += changes[key].length
    }
    previous = job.id
  }
  for (const [key, count] of Object.entries(seen)) assert.ok(count > 0, `${key} never happened`)
})

test('a group that reappears on a later page is dropped whole and the run still completes', t => {
  const store = setup(t)
  const pages = structuredClone(pagesFor('900101'))
  assert.ok(pages.length >= 2)
  pages[1].result.list.unshift(structuredClone(pages[0].result.list[0]))
  const job = store.createJob({ extension: DEMO_EXTENSION, complexNo: '900101' })
  const [c] = send(store, job, [{ complex_no: '900101', pages }]).complexes
  assert.equal(c.status, 'ok')
  assert.equal(c.stop_reason, 'order_drift')
  assert.equal(c.received_count, groupCount(pagesFor('900101')))
})

test('a total that changes between pages keeps every received page and records the swing', t => {
  const store = setup(t)
  const pages = structuredClone(pagesFor('900101'))
  pages[1].result.totalCount += 1
  const job = store.createJob({ extension: DEMO_EXTENSION, complexNo: '900101' })
  const [c] = send(store, job, [{ complex_no: '900101', pages }]).complexes
  assert.equal(c.status, 'ok')
  assert.equal(c.stop_reason, 'total_drift')
  assert.equal(c.received_count, groupCount(pagesFor('900101')))
  assert.match(c.stop_detail, /쪽/)
})

test('a format change on a later page keeps the earlier pages as a partial result', t => {
  const store = setup(t)
  const pages = structuredClone(pagesFor('900101'))
  pages[1].result.list[0].representativeArticleInfo.priceInfo = 'not an object'
  const job = store.createJob({ extension: DEMO_EXTENSION, complexNo: '900101' })
  const [c] = send(store, job, [{ complex_no: '900101', pages }]).complexes
  assert.equal(c.status, 'partial')
  assert.equal(c.stop_reason, 'format')
  assert.equal(c.received_count, pages[0].result.list.length)
  assert.match(c.stop_detail, /서버 형식 검사: 항목=priceInfo 규칙=type 쪽=2/)
})

test('a block stops the job as blocked and other complexes stay unattempted', t => {
  const store = setup(t)
  const job = store.createJob({ extension: DEMO_EXTENSION })
  const result = send(store, job, [{ complex_no: '900101', status: 'blocked', http_status: 429, message: '요청이 많아 멈춤' }])
  assert.equal(result.status, 'blocked')
  const byNo = Object.fromEntries(result.complexes.map(c => [c.complex_no, c]))
  assert.equal(byNo['900101'].stop_reason, 'blocked')
  assert.equal(byNo['900102'].stop_reason, 'not_attempted')
})

test('a job token works once, and only one collection runs at a time', t => {
  const store = setup(t)
  const job = store.createJob({ extension: DEMO_EXTENSION })
  assert.throws(() => store.createJob({ extension: DEMO_EXTENSION }), { code: 'job_running', status: 409 })
  send(store, job, [])
  assert.throws(() => send(store, job, []), { code: 'invalid_token', status: 401 })
  assert.throws(() => store.ingest(job.id, 'wrong', { complexes: [] }), { code: 'invalid_token' })
})

test('a running job that never reports back is closed after the time limit', t => {
  let now = new Date('2026-12-01T00:00:00Z')
  const store = setup(t, { now: () => now, jobTimeoutMs: 60000 })
  const job = store.createJob({ extension: DEMO_EXTENSION })
  now = new Date(now.getTime() + 61000)
  const next = store.createJob({ extension: DEMO_EXTENSION })
  assert.notEqual(next.id, job.id)
  assert.equal(store.getJob(job.id).status, 'error')
  assert.match(store.getJob(job.id).message, /시간 초과/)
})
