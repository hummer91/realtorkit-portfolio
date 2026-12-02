import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'

const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i
const boundaries = new Set(['request_received', 'first_body_byte', 'body_end', 'parser_done',
  'handler_enter', 'store_return', 'handler_return', 'response_finish', 'premature_close'])
const errorCodes = new Set(['invalid_json', 'payload_too_large', 'unsupported_encoding', 'unsupported_charset',
  'request_aborted', 'invalid_request', 'invalid_token', 'store_unavailable', 'store_error',
  'internal_error', 'catch_up_failed', 'response_closed'])
const safeCount = value => Number.isSafeInteger(value) && value >= 0 ? value : null
const defaultSink = record => console.info(JSON.stringify(record))

function requestId(req) {
  let count = 0, value
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    if (req.rawHeaders[i].toLowerCase() === 'x-rtk-request-id') { count++; value = req.rawHeaders[i + 1] }
  }
  return count === 1 && typeof value === 'string' && value.length === 36 && uuid.test(value) ? value : randomUUID()
}
function declaredLength(req) {
  const value = req.headers['content-length']
  return typeof value === 'string' && /^\d+$/.test(value) ? safeCount(Number(value)) : null
}

// Only primitive allowlisted snapshots cross the sink boundary. No chunk, req, res or error is retained there.
export function createIngestObservation({ sink = defaultSink } = {}) {
  const requests = new WeakMap()
  function mark(req, boundary) { requests.get(req)?.mark(boundary) }
  function fail(req, code) { requests.get(req)?.fail(errorCodes.has(code) ? code : 'internal_error') }
  function error(req, err) {
    const state = requests.get(req)
    if (!state) return
    let code
    switch (err.type) {
      case 'entity.parse.failed': code = 'invalid_json'; break
      case 'entity.too.large': code = 'payload_too_large'; break
      case 'encoding.unsupported': code = 'unsupported_encoding'; break
      case 'charset.unsupported': code = 'unsupported_charset'; break
      case 'request.aborted': code = 'request_aborted'; break
      default:
        code = ['invalid_token', 'invalid_request', 'store_unavailable'].includes(err.code)
          ? err.code : state.seen.has('handler_enter') && !state.seen.has('store_return') ? 'store_error' : 'internal_error'
    }
    state.fail(code)
  }
  function receive(req, res, next) {
    // Express's default route matching is case-insensitive and accepts one trailing slash. req.path excludes query.
    if (req.method !== 'POST' || !/^\/api\/ingest\/?$/i.test(req.path)) return next()
    const id = requestId(req), declared = declaredLength(req), started = performance.now(), seen = new Set()
    let bytes = 0, code = null, outcome = 'pending', status = null, preparedStatus = null
    const responseMethods = []
    function captureStatus() {
      if (status === null && preparedStatus !== null && !res.destroyed && res.socket &&
          !res.socket.destroyed && res.headersSent) status = preparedStatus
    }
    // headersSent alone also becomes true for writeHead without a flush, or end after a destroyed socket.
    // Remember writeHead's committed code, but expose it only after a live write/flush. Later property changes
    // cannot change the prepared header or overwrite the first sent status. All arguments/results pass through.
    for (const name of ['writeHead', 'write', 'end', 'flushHeaders']) {
      const original = res[name], descriptor = Object.getOwnPropertyDescriptor(res, name)
      function observeWrite(...args) {
        const result = Reflect.apply(original, this, args)
        if (name === 'writeHead') {
          if (preparedStatus === null && Number.isInteger(res.statusCode) && res.statusCode >= 100 && res.statusCode <= 599)
            preparedStatus = res.statusCode
        } else captureStatus()
        return result
      }
      res[name] = observeWrite
      responseMethods.push({ name, descriptor, wrapped: observeWrite })
    }
    const state = {
      seen,
      fail(value) { code = value; if (outcome !== 'stored' && outcome !== 'premature_close') outcome = 'failed' },
      mark(boundary) {
        if (!boundaries.has(boundary) || seen.has(boundary)) return
        seen.add(boundary)
        if (boundary === 'store_return') outcome = 'stored'
        if (boundary === 'premature_close') outcome = 'premature_close'
        const elapsed = performance.now() - started
        const record = Object.freeze({
          request_id: id, boundary, at: new Date().toISOString(),
          elapsed_ms: Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= Number.MAX_SAFE_INTEGER ? elapsed : null,
          declared_content_length: declared, origin_body_bytes: bytes,
          request_complete: req.complete === true, response_finished: res.writableFinished === true,
          http_status: status,
          outcome, error_code: code
        })
        try {
          const pending = sink(record)
          if (pending && typeof pending.then === 'function') Promise.resolve(pending).catch(() => {})
        } catch { /* Observability failure must never change HTTP, storage or token consumption. */ }
      }
    }
    requests.set(req, state)
    function removeRequestListeners() {
      req.off('data', observeData)
      req.off('end', observeEnd)
      req.off('error', observeError)
      req.off('close', observeRequestClose)
    }
    function removeResponseListeners() {
      res.off('finish', observeFinish)
      res.off('close', observeResponseClose)
      for (const { name, descriptor, wrapped } of responseMethods) {
        if (res[name] !== wrapped) continue
        if (descriptor) Object.defineProperty(res, name, descriptor)
        else delete res[name]
      }
    }
    function observeData(chunk) {
      const length = Buffer.isBuffer(chunk) ? chunk.length : null
      bytes = bytes === null || length === null ? null : safeCount(bytes + length)
      if (length > 0) state.mark('first_body_byte')
    }
    function observeEnd() {
      state.mark('body_end')
      removeRequestListeners()
    }
    function observeError() { if (!req.complete) state.fail('request_aborted') }
    function observeRequestClose() {
      if (!req.complete) { state.fail('request_aborted'); state.mark('premature_close') }
      removeRequestListeners()
    }
    function observeFinish() {
      captureStatus()
      state.mark('response_finish')
      removeResponseListeners()
    }
    function observeResponseClose() {
      if (!res.writableFinished) {
        if (!req.complete) state.fail('request_aborted')
        else if (code === null) state.fail('response_closed')
        state.mark('premature_close')
      }
      removeResponseListeners()
    }
    req.on('data', observeData)
    req.once('end', observeEnd)
    req.on('error', observeError)
    req.once('close', observeRequestClose)
    res.once('finish', observeFinish)
    res.once('close', observeResponseClose)
    state.mark('request_received')
    next()
  }
  return { receive, mark, fail, error }
}
