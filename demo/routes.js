// Demo-only routes (public copy). Two stand-ins for things the demo cannot reach:
//  1. POST /api/demo/pages   — the Chrome extension's job: pages for the job's targets,
//     made by the fictional market. The browser then sends them to /api/ingest with the
//     job token, exactly like the extension does.
//  2. /api/demo/gateway/v1/* — the AI gateway: fixed, rule-based answers in the gateway's
//     response format, so the server's real client, parsers and fact checks all run.
import { Router } from 'express'
import { setTimeout as sleep } from 'node:timers/promises'
import { marketPages } from './market.js'

export const DEMO_GATEWAY_TOKEN = 'demo-gateway-token'

const candidates = [
  { id: 'demo-plain', model: 'demo-plain-1', agent: 'mock', effort: null, timeoutMs: 20000, available: true, reason: null },
  { id: 'demo-warm', model: 'demo-warm-1', agent: 'mock', effort: 'low', timeoutMs: 20000, available: true, reason: null },
  { id: 'demo-bold', model: 'demo-bold-1', agent: 'mock', effort: 'low', timeoutMs: 20000, available: true, reason: null },
]

const materials = prompt => JSON.parse(prompt.slice(prompt.lastIndexOf('[자료]\n') + 5))

// Ad copy: keep the template lines, change or add a few. demo-bold also writes a line with
// a new number and a sales word so the server's filter shows an excluded line.
function adCopyAnswer(candidate, prompt) {
  const { template } = materials(prompt)
  const sections = new Set(['highlights', 'options', 'contract', 'contact'])
  const lines = template.filter(line => sections.has(line.section))
    .map(line => ({ section: line.section, text: line.text, from: line.id, sources: [], reason: '' }))
  const first = lines.find(line => line.section === 'highlights')
  const contact = lines.find(line => line.section === 'contact')
  if (candidate === 'demo-plain') {
    if (first) Object.assign(first, { text: `${first.text}, 직접 보시면 더 잘 느껴지실 거예요`, sources: ['dong_floor'], reason: '동·층 줄을 말하듯 풀어 씀' })
    if (contact) Object.assign(contact, { text: '편하신 시간에 연락 주시면 바로 안내해 드려요', sources: [], reason: '문의 줄을 부드럽게 바꿈' })
  } else if (candidate === 'demo-warm') {
    lines.splice(first ? lines.indexOf(first) + 1 : 0, 0, {
      section: 'highlights', text: '생활 동선이 편한 구조예요', from: null, sources: ['references'], reason: '참고 문구의 표현을 빌려 생활 편의를 덧붙임',
    })
  } else {
    lines.push({ section: 'highlights', text: '주변 시세보다 3천만 원 낮은 급매예요', from: null, sources: ['references'], reason: '가격 장점을 강조' })
  }
  return JSON.stringify({ lines })
}

// Message polish: rephrase the greeting, listing lines and closing while keeping every
// fact verbatim. Every third request changes one price on purpose, so the demo also shows
// the server's fact check throwing an answer away.
let polishCount = 0
function polishAnswer(prompt) {
  const { template, listings } = materials(prompt)
  let text = template
    .replace(/^안녕하세요\. 찾으시는 조건에 맞는 매물 (\d+)개 보내 드려요\./, '안녕하세요, 고객님. 말씀하신 조건에 맞는 매물 $1개를 골라 정리해 드려요.')
    .replace(/^(\d+)\. (.+)$/gm, (_m, n, body) => `${n}. ${body.replaceAll(' · ', ', ')} 매물이에요.`)
    .replace('보고 싶은 매물 번호를 알려 주시면 방문 일정을 잡아 드릴게요.', '마음에 드는 매물 번호를 알려 주시면 편하신 시간에 맞춰 방문 일정을 잡아 드릴게요.')
  if (++polishCount % 3 === 0) {
    const price = listings[0]?.keep.find(value => /억|만/.test(value))
    if (price) text = text.replace(price, price.replace(/\d/, d => String((Number(d) + 1) % 10)))
  }
  return text
}

export function demoRoutes({ marketTick, resetMinutes = 0 }) {
  return ({ auth, requireStore, store }) => {
    const router = Router()
    router.get('/info', (_req, res) => res.json({ reset_minutes: resetMinutes }))

    router.post('/pages', auth.sameOrigin, auth.requireSession, requireStore, (req, res) => {
      const targets = Array.isArray(req.body?.complexes) ? req.body.complexes.slice(0, 50) : []
      const tick = marketTick(store)
      res.json({
        complexes: targets.map(target => target?.kind === 'redevelopment'
          ? { status: 'error', message: '데모 수집기는 재개발 구역 매물을 만들지 않아요' }
          : { pages: marketPages(String(target?.complex_no), { tick, name: target?.name }) }),
      })
    })

    const gateway = Router()
    gateway.use((req, res, next) => req.get('authorization') === `Bearer ${DEMO_GATEWAY_TOKEN}`
      ? next() : res.status(401).json({ error: { code: 'unauthorized' } }))
    gateway.get('/v1/candidates', (_req, res) => res.json({ version: 1, revision: 'demo-1', candidates }))
    gateway.post('/v1/generate', async (req, res) => {
      const { task, prompt, candidate = 'demo-plain' } = req.body ?? {}
      const started = Date.now()
      await sleep(900 + Math.floor(Math.random() * 1600))
      const text = task?.kind === 'realtorkit-ad-copy' ? adCopyAnswer(candidate, prompt) : polishAnswer(prompt)
      const meta = candidates.find(c => c.id === candidate) ?? candidates[0]
      res.json({
        candidate, agent: meta.agent, model: meta.model, effort: meta.effort, source: 'pinned',
        ms: Date.now() - started, queueMs: 0, error: null, text,
        usage: { inputTokens: Math.ceil(prompt.length / 2), outputTokens: Math.ceil(text.length / 2) },
      })
    })
    router.use('/gateway', gateway)
    return router
  }
}
