// `npm run sample` — runs the main paths without a server and prints what they produce:
// three collections of the fictional market, the change report, a customer's matched
// listings, the message template, and the fact check passing and rejecting a polished text.
// Everything runs on an in-memory database.
import { openStore } from '../server/db.js'
import { createCustomerStore } from '../server/customers/store.js'
import { createCustomerListings } from '../server/customers/listings.js'
import { polishListings, checkMessagePolish } from '../server/message-polish/check.js'
import { buildMessage } from '../src/customer/message.js'
import { DEMO_COMPLEXES, marketPages } from '../demo/market.js'
import { DEMO_DATA_KEY, DEMO_EXTENSION } from '../demo/seed.js'

const won = n => n >= 10000 ? `${Math.floor(n / 10000)}억${n % 10000 ? ` ${(n % 10000).toLocaleString('ko-KR')}만` : ''}` : `${n.toLocaleString('ko-KR')}만`
const line = (title = '') => console.log(`\n── ${title} ${'─'.repeat(Math.max(0, 56 - title.length * 2))}`)

let clock = new Date('2026-12-01T00:00:00Z')
const store = openStore({ filename: ':memory:', now: () => clock, complexes: DEMO_COMPLEXES.map(({ complex_no, name }) => ({ complex_no, name })) })

line('수집 3회 (가상 시장이 한 칸씩 움직임)')
let last
for (let tick = 0; tick < 3; tick++) {
  const job = store.createJob({ extension: DEMO_EXTENSION })
  const complexes = job.complexes.map(c => ({ complex_no: c.complex_no, pages: marketPages(c.complex_no, { tick, today: clock }) }))
  last = store.ingest(job.id, job.token, { job_id: job.id, complexes })
  console.log(`${tick + 1}회차  ${last.status}  ` + last.complexes.map(c =>
    `${c.name} ${c.received_count}묶음/${c.registration_count}건` + (tick ? ` (+${c.changes.added.length} -${c.changes.removed.length} 가격${c.changes.price_changed.length})` : '')).join(' · '))
  clock = new Date(clock.getTime() + 86400000)
}

line('마지막 회차 가격 변동')
for (const c of last.complexes) for (const change of c.changes.price_changed.slice(0, 2)) {
  const field = change.after.price ? 'price' : 'deposit'
  console.log(`${c.name} 매물 ${change.article_no}: ${won(change.before[field])} → ${won(change.after[field])}`)
}

line('고객 조건과 맞는 매물')
const customers = createCustomerStore(store, { now: () => clock, dataKey: DEMO_DATA_KEY })
const { customer } = customers.create({ alias: '84㎡ 매수 대기', kind: 'buyer' })
customers.addCondition(customer.id, { complex_nos: ['900101', '900103'], trade_type: 'A1', exclusive_keys: [84], price_max: 90000 })
const { listings } = createCustomerListings(customers).current(customer.id)
console.log(`조건: 샘플숲 1단지·데모리버 파크 / 매매 / 전용 84㎡ / 9억 이하 → ${listings.length}건`)
const picked = listings.slice(0, 2)
const template = buildMessage(picked, { links: true })
console.log('\n' + template)

line('AI 문장 다듬기 사실 검증')
const facts = { template, listings: polishListings(picked, true), complexNames: DEMO_COMPLEXES.map(c => c.name) }
const polished = template
  .replace(/^안녕하세요\./, '안녕하세요, 고객님.')
  .replace(/^(\d+)\. (.+)$/gm, (_m, n, body) => `${n}. ${body.replaceAll(' · ', ', ')} 매물이에요.`)
const ok = checkMessagePolish(polished, facts)
console.log(`말투만 바꾼 글  → ${ok.reasons.length ? '버림' : '통과'}`)
const price = facts.listings[0].facts.find(f => f.field === 'price').value
const tampered = polished.replace(price, price.replace(/\d/, d => String((Number(d) + 1) % 10)))
const rejected = checkMessagePolish(tampered, facts)
console.log(`가격을 바꾼 글  → ${rejected.reasons.length ? '버림' : '통과'}  ${JSON.stringify(rejected.reasons)}`)
store.close()
