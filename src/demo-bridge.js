// Public copy: stands in for the Chrome extension bridge (src/extension.js createExtensionBridge).
// It answers the same three messages. On rtk.start it asks the demo server for fictional
// pages, shows per-complex progress, then posts them to /api/ingest with the job token,
// the same request the real extension sends.
import { api } from './data.js'
import { PROTOCOL_VERSION, GZIP_RESULT_FORMAT, LARGE_COLLECTION_PROFILE, MINIMAL_PAGES_CAPABILITY, REDEVELOPMENT_CAPABILITY } from '../shared/protocol.js'

const ping = {
  ok: true, protocol_version: PROTOCOL_VERSION, version: 'demo',
  capabilities: [GZIP_RESULT_FORMAT, LARGE_COLLECTION_PROFILE, MINIMAL_PAGES_CAPABILITY, REDEVELOPMENT_CAPABILITY],
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

export function createDemoBridge() {
  let run = null

  async function collect(job, server) {
    const targets = job.complexes
    run = { ok: true, job_id: job.id, server, phase: 'collecting', state: 'running', done: 0, total: targets.length, message: '가상 수집 준비 중', attempt_state: 'attempted' }
    try {
      const { complexes } = await api('/api/demo/pages', { method: 'POST', body: { complexes: targets } })
      const results = []
      for (const [index, target] of targets.entries()) {
        const result = complexes[index]
        const identity = { complex_no: target.complex_no, ...(target.kind === 'redevelopment' ? { kind: target.kind, source_no: target.source_no } : {}) }
        run.message = `${target.name} 수집 중`
        await wait(700 + (result.pages?.length ?? 1) * 450)
        results.push(result.pages ? { ...identity, pages: result.pages } : { ...identity, status: result.status, message: result.message })
        run.done = index + 1
      }
      run.message = '서버 저장 확인 중'
      run.state = 'done'
      await api('/api/ingest', { method: 'POST', headers: { Authorization: `Bearer ${job.token}` }, body: { job_id: job.id, complexes: results } })
      run.phase = 'finished'
    } catch (error) {
      Object.assign(run, { state: 'error', phase: 'finished', message: error.message })
    }
  }

  return {
    async send(message) {
      if (message.type === 'rtk.ping') return ping
      if (message.type === 'rtk.start') {
        void collect(message.job, message.server)
        return { ok: true }
      }
      if (message.type === 'rtk.status') return run && run.job_id === message.job_id ? { ...run } : { ok: true, state: 'idle' }
      throw Object.assign(new Error('확장 없음'), { kind: 'unavailable' })
    },
  }
}
