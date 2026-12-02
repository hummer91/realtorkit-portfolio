// Builds the demo database on first start (public copy). All data is fictional and goes in
// through the same store functions the API uses: collections through createJob + ingest,
// customers through the customer store's validation.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openStore } from '../server/db.js'
import { createCustomerStore } from '../server/customers/store.js'
import { createCustomerNews } from '../server/customers/news.js'
import { importLineTable } from '../server/ad-copy/line-table.js'
import { PROTOCOL_VERSION, GZIP_RESULT_FORMAT, LARGE_COLLECTION_PROFILE, MINIMAL_PAGES_CAPABILITY, REDEVELOPMENT_CAPABILITY } from '../shared/protocol.js'
import { DEMO_COMPLEXES, marketPages } from './market.js'

// Bump when the seed or market changes: a kept state folder is rebuilt on the next start.
export const DEMO_VERSION = 'realtorkit-demo-3'
// Fixed key for the fictional phone numbers (the production key lives in the server's .env).
export const DEMO_DATA_KEY = createHash('sha256').update('realtorkit-public-demo').digest('hex')
// What the demo collector reports instead of a real extension ping.
export const DEMO_EXTENSION = Object.freeze({
  ok: true, protocol_version: PROTOCOL_VERSION, version: 'demo',
  capabilities: [GZIP_RESULT_FORMAT, LARGE_COLLECTION_PROFILE, MINIMAL_PAGES_CAPABILITY, REDEVELOPMENT_CAPABILITY],
})

export const marketTick = store => store.db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status!='running'").get().n

const lineTable = readFileSync(fileURLToPath(new URL('./line-table.csv', import.meta.url)), 'utf8')
const hours = n => n * 3600000
const day = date => date.toISOString().slice(0, 10)

function collect(store, news, at) {
  const job = store.createJob({ extension: DEMO_EXTENSION })
  const tick = marketTick(store)
  const complexes = job.complexes.map(c => ({ complex_no: c.complex_no, pages: marketPages(c.complex_no, { tick, today: at }) }))
  store.ingest(job.id, job.token, { job_id: job.id, complexes })
  news.catchUp()
}

function seedCustomers(customers, today) {
  const add = (input, { conditions = [], properties = [], consultations = [] } = {}) => {
    const { customer } = customers.create(input)
    for (const condition of conditions) customers.addCondition(customer.id, condition)
    for (const property of properties) customers.addProperty(customer.id, property)
    for (const consultation of consultations) customers.addConsultation(customer.id, consultation)
  }
  const before = n => day(new Date(today.getTime() - n * 86400000))
  add({ alias: '신혼부부 전세 (샘플숲)', kind: 'jeonse', phone: '010-0000-0000', note: '초등학교 가까운 동 선호, 내년 봄 입주',
    first_contact_date: before(12), next_contact_date: day(today) }, {
    conditions: [{ complex_nos: ['900101', '900102'], trade_type: 'B1', area_min: 59, area_max: 85, deposit_max: 48000 }],
    consultations: [{ date: before(12), note: '첫 상담. 전세 4억 8천 이하, 두 단지 모두 괜찮다고 함' }, { date: before(3), note: '샘플숲 1단지 저층은 제외해 달라고 함' }],
  })
  add({ alias: '84㎡ 매수 대기', kind: 'buyer', note: '대출 승인 받음, 고층 선호',
    first_contact_date: before(20), next_contact_date: before(1) }, {
    conditions: [{ complex_nos: ['900101', '900103'], trade_type: 'A1', exclusive_keys: [84], price_max: 90000 }],
    consultations: [{ date: before(20), note: '9억 이하 84㎡, 데모리버 파크도 같이 보기로 함' }],
  })
  add({ alias: '데모리버 월세 문의', kind: 'monthly', note: '직장 근처, 반려동물 있음',
    first_contact_date: before(5), next_contact_date: before(-2) }, {
    conditions: [{ complex_nos: ['900103'], trade_type: 'B2', deposit_max: 25000, rent_max: 260 }],
  })
  add({ alias: '샘플숲 1단지 103동 매도인', kind: 'seller', note: '이사 날짜 맞으면 가격 조정 가능',
    first_contact_date: before(30), next_contact_date: before(-5) }, {
    properties: [{ complex_no: '900101', trade_type: 'A1', dong: '103', floor: '15', exclusive_key: 84, price: 83000, note: '올수리, 시스템에어컨' }],
    consultations: [{ date: before(30), note: '매도 의뢰. 시세 확인 후 호가 정하기로 함' }],
  })
  add({ alias: '2단지 소형 매수 (보류)', kind: 'buyer', status: 'paused', note: '전세 만기 뒤 다시 연락',
    first_contact_date: before(45) }, {
    conditions: [{ complex_nos: ['900102'], trade_type: 'A1', exclusive_keys: [59], price_max: 60000 }],
  })
}

function seed(filename, now) {
  let clock = new Date(now.getTime() - hours(75))
  const store = openStore({ filename, now: () => clock, complexes: DEMO_COMPLEXES.map(({ complex_no, name }) => ({ complex_no, name })) })
  try {
    const customers = createCustomerStore(store, { now: () => clock, dataKey: DEMO_DATA_KEY })
    const news = createCustomerNews(customers)
    collect(store, news, clock)
    clock = new Date(now.getTime() - hours(50))
    seedCustomers(customers, clock)
    const preview = importLineTable(store, { csv: lineTable, dry_run: true }, () => clock)
    importLineTable(store, { csv: lineTable, dry_run: false, preview_hash: preview.preview_hash }, () => clock)
    for (const ago of [26, 2]) {
      clock = new Date(now.getTime() - hours(ago))
      collect(store, news, clock)
    }
  } finally {
    store.close()
  }
}

// Returns the database path, rebuilding it when missing, made by another demo version,
// or when `fresh` is set (the hosted demo starts clean every time).
export function prepareDemoStore(stateDir, { now = new Date(), fresh = false } = {}) {
  mkdirSync(stateDir, { recursive: true })
  const filename = path.join(stateDir, 'realtorkit-demo.sqlite')
  const marker = path.join(stateDir, 'demo-version.txt')
  const current = existsSync(marker) ? readFileSync(marker, 'utf8').trim() : null
  if (fresh || current !== DEMO_VERSION || !existsSync(filename)) {
    for (const suffix of ['', '-wal', '-shm']) rmSync(filename + suffix, { force: true })
    seed(filename, now)
    writeFileSync(marker, DEMO_VERSION + '\n')
  }
  return filename
}

// The public demo is shared by every visitor, so whatever they type is wiped on a timer:
// empty every table through the server's own connection, then seed again.
export function resetDemoStore(store, filename, { now = new Date() } = {}) {
  const { db } = store
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").pluck().all()
  db.exec('PRAGMA foreign_keys = OFF')
  try {
    db.transaction(() => { for (const table of tables) db.exec(`DELETE FROM "${table.replaceAll('"', '""')}"`) }).immediate()
  } finally {
    db.exec('PRAGMA foreign_keys = ON')
  }
  seed(filename, now)
}
