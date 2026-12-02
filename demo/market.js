// Fictional listing market for the public demo. Everything here is made up: complex
// names, brokerages, article numbers and prices. Pages follow the shape the server's
// shared field contract (shared/article-fields.js) validates, so demo data enters through
// the same ingest path as a real collection.
//
// The market moves one "tick" per collection: some listings appear, some are taken down
// and some get a price cut, so refresh results, change counts and customer news all have
// something to show.

export const DEMO_COMPLEXES = Object.freeze([
  {
    complex_no: '900101', name: '샘플숲 1단지', slots: 64, topFloor: 25,
    dongs: ['101', '102', '103', '104', '105', '106'],
    types: [
      { supply: '79', suffix: 'A', exclusive: 59.97, supplyM2: 79.34, base: 61000, directions: ['SS', 'ES'] },
      { supply: '109', suffix: 'A', exclusive: 84.98, supplyM2: 109.12, base: 82000, directions: ['SS', 'WS'] },
      { supply: '109', suffix: 'B', exclusive: 84.91, supplyM2: 108.8, base: 79500, directions: ['EE', 'ES'] },
    ],
  },
  {
    complex_no: '900102', name: '샘플숲 2단지', slots: 46, topFloor: 20,
    dongs: ['201', '202', '203', '204'],
    types: [
      { supply: '80', suffix: '', exclusive: 59.91, supplyM2: 80.21, base: 57500, directions: ['SS', 'ES', 'WS'] },
      { supply: '112', suffix: '', exclusive: 84.95, supplyM2: 112.4, base: 76000, directions: ['SS', 'ES'] },
    ],
  },
  {
    complex_no: '900103', name: '데모리버 파크', slots: 38, topFloor: 30,
    dongs: ['301', '302', '303'],
    types: [
      { supply: '110', suffix: 'A', exclusive: 84.99, supplyM2: 110.5, base: 98000, directions: ['SS', 'WS'] },
      { supply: '147', suffix: 'A', exclusive: 114.86, supplyM2: 147.3, base: 131000, directions: ['SS', 'ES'] },
    ],
  },
])

const BROKERAGES = ['샘플공인중개사사무소', '데모부동산', '예시공인중개사', '가상리버부동산', '테스트숲공인중개사', '모의공인중개사']
const VERIFICATIONS = ['OWNER', 'DOC', 'NONE', 'DOCV2']
const FEATURES = [
  '올수리, 바로 입주 가능해요', '채광 좋은 남향 고층', '확장형, 주방 리모델링', '조용한 안쪽 동',
  '학교 가까운 동, 관리 잘 된 집', '기본형, 입주 협의', '세입자 있음, 만기 협의', '역까지 걸어서 가까운 동',
  '', '', '',
]
const PAGE_SIZE = 30

// Small deterministic PRNG so the same tick always produces the same pages.
function random(seed) {
  let t = seed >>> 0
  return () => {
    t += 0x6d2b79f5
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r)
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}
const pick = (rand, list) => list[Math.floor(rand() * list.length)]

function slotsOf(complex, index) {
  const rand = random(7919 * (index + 1))
  return Array.from({ length: complex.slots }, (_, slot) => {
    const type = pick(rand, complex.types)
    const floor = 1 + Math.floor(rand() * complex.topFloor)
    const roll = rand()
    const trade = roll < 0.55 ? 'A1' : roll < 0.85 ? 'B1' : 'B2'
    const floorPremium = Math.round((floor / complex.topFloor - 0.5) * type.base * 0.06)
    const sale = Math.round((type.base + floorPremium + (rand() - 0.5) * type.base * 0.05) / 100) * 100
    const deposit = trade === 'B1' ? Math.round(sale * (0.52 + rand() * 0.08) / 100) * 100
      : trade === 'B2' ? Math.round(sale * (0.08 + rand() * 0.12) / 1000) * 1000 : 0
    const rent = trade === 'B2' ? Math.round((sale * 0.0016 + rand() * 30) / 5) * 5 : 0
    const brokers = 1 + Math.floor(rand() * rand() * 4)
    return {
      slot, type, floor, trade, sale, deposit, rent,
      dong: pick(rand, complex.dongs),
      direction: pick(rand, type.directions),
      exactFloor: rand() < 0.8,
      feature: pick(rand, FEATURES),
      verification: pick(rand, VERIFICATIONS),
      brokerages: Array.from({ length: brokers }, (_, k) => BROKERAGES[(slot + k * 2) % BROKERAGES.length]),
      // Lifetime on the tick axis: most listings exist from the start, some arrive later,
      // some are taken down, and some get one price cut.
      appear: rand() < 0.82 ? 0 : 1 + Math.floor(rand() * 6),
      vanish: rand() < 0.22 ? 2 + Math.floor(rand() * 7) : Infinity,
      cutAt: rand() < 0.3 ? 1 + Math.floor(rand() * 6) : Infinity,
      cut: (1 + Math.floor(rand() * 3)) * 500,
      ageDays: Math.floor(rand() * 20),
    }
  })
}

const isoDate = date => date.toISOString().slice(0, 10)
const minusDays = (date, days) => new Date(date.getTime() - days * 86400000)

function articleOf(complex, s, k, tick, today) {
  const cut = tick >= s.cutAt ? s.cut : 0
  const won = value => value * 10000
  const price = s.trade === 'A1' ? { dealPrice: won(s.sale - cut), warrantyPrice: 0, rentPrice: 0 }
    : s.trade === 'B1' ? { dealPrice: 0, warrantyPrice: won(Math.max(1000, s.deposit - cut)), rentPrice: 0 }
      : { dealPrice: 0, warrantyPrice: won(s.deposit), rentPrice: won(Math.max(10, s.rent - (cut ? 5 : 0))) }
  const band = s.floor > complex.topFloor * 0.66 ? '고' : s.floor > complex.topFloor * 0.33 ? '중' : '저'
  const listed = minusDays(today, s.ageDays + Math.max(0, tick - s.appear))
  return {
    complexName: complex.name,
    complexNumber: Number(complex.complex_no),
    articleNumber: String(9_000_000_000 + Number(complex.complex_no.slice(-1)) * 10_000_000 + s.slot * 10 + k),
    articleName: complex.name,
    dongName: s.dong,
    tradeType: s.trade,
    realEstateType: 'A01',
    spaceInfo: {
      supplySpace: s.type.supplyM2, exclusiveSpace: s.type.exclusive,
      supplySpaceName: s.type.supply, exclusiveSpaceName: String(Math.floor(s.type.exclusive)), nameType: s.type.suffix,
    },
    verificationInfo: {
      verificationType: s.verification, exposureStartDate: isoDate(listed), articleConfirmDate: isoDate(minusDays(today, k)),
    },
    brokerInfo: { cpId: 'demo', brokerageName: s.brokerages[k], brokerName: '데모 중개사' },
    articleDetail: {
      direction: s.direction, floorInfo: `${s.exactFloor ? s.floor : band}/${complex.topFloor}`,
      articleFeatureDescription: s.feature,
    },
    priceInfo: price,
  }
}

const cache = new Map()
const slotsFor = complex => {
  const index = DEMO_COMPLEXES.indexOf(complex)
  if (!cache.has(complex.complex_no)) cache.set(complex.complex_no, slotsOf(complex, index))
  return cache.get(complex.complex_no)
}

// Complexes the person adds in the demo get a small generated market of their own.
function complexFor(complexNo, name) {
  const known = DEMO_COMPLEXES.find(c => c.complex_no === complexNo)
  if (known) return known
  const n = Number(complexNo) % 3
  return { ...DEMO_COMPLEXES[n], complex_no: complexNo, name: name || `단지 ${complexNo}`, slots: 24 }
}

// Pages for one complex at one tick, newest registrations first, PAGE_SIZE groups a page.
export function marketPages(complexNo, { tick = 0, today = new Date(), name } = {}) {
  const complex = complexFor(complexNo, name)
  const live = slotsFor(complex).filter(s => s.appear <= tick && tick < s.vanish)
    .sort((a, b) => (a.ageDays + Math.max(0, tick - a.appear)) - (b.ageDays + Math.max(0, tick - b.appear)) || a.slot - b.slot)
  const groups = live.map(s => {
    const articles = s.brokerages.map((_, k) => articleOf(complex, s, k, tick, today))
    return {
      representativeArticleInfo: articles[0],
      ...(articles.length > 1 ? { duplicatedArticleInfo: { realtorCount: articles.length, articleInfoList: articles } } : {}),
    }
  })
  const pages = []
  for (let start = 0; start === 0 || start < groups.length; start += PAGE_SIZE) {
    const list = groups.slice(start, start + PAGE_SIZE)
    const hasNextPage = start + PAGE_SIZE < groups.length
    pages.push({
      isSuccess: true, detailCode: '', message: '',
      result: {
        seed: `demo-${complexNo}-${tick}`,
        lastInfo: hasNextPage ? [start + PAGE_SIZE, tick, Number(complexNo)] : [],
        hasNextPage, totalCount: groups.length, list,
      },
    })
  }
  return pages
}
