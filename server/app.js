import express from 'express'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MAX_INGEST_BYTES } from '../shared/payload.js'
import { StoreError } from './db.js'
import { createSessionAuth } from './auth/session.js'
import { latestJob, complexListings } from './read-model.js'
import { parseComplexLink, ComplexLinkError } from './parse/complex-link.js'
import { customerRoutes } from './customers/routes.js'
import { adCopyRoutes } from './ad-copy/routes.js'
import { createCustomerStore } from './customers/store.js'
import { createCustomerNews } from './customers/news.js'
import { createIngestObservation } from './ingest-observation.js'

const defaultDistDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist')

export function createApp({ store, authorizeJob, authConfig, distDir=defaultDistDir, now, dataKey, ingestObservationSink, adCopySignal, messagePolishSignal, demoRoutes } = {}) {
  const auth=createSessionAuth(authConfig)
  authorizeJob ??= auth.requireSession
  const customers=store?createCustomerStore(store,{now,dataKey}):null
  const news=customers?createCustomerNews(customers):null
  const app = express()
  const ingestObservation = createIngestObservation({ sink: ingestObservationSink })
  app.set('trust proxy', 'loopback')
  app.locals.store = store
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next() })
  app.use(ingestObservation.receive)
  app.post('/api/ingest', express.json({ limit: MAX_INGEST_BYTES }))
  app.use(express.json({ limit: 10*1024*1024 }))
  app.use((req, _res, next) => { ingestObservation.mark(req, 'parser_done'); next() })
  app.get('/api/health', (req, res) => res.json({ ok: true }))
  const requireStore = (_req, _res, next) => next(store ? undefined : new StoreError('store_unavailable', 503, 'Storage is not configured'))
  app.post('/api/login', auth.sameOrigin, auth.login)
  app.post('/api/logout', auth.sameOrigin, auth.requireSession, auth.logout)
  app.get('/api/session', auth.requireSession, (_req,res)=>res.json({ok:true}))
  app.post('/api/jobs', auth.sameOrigin, authorizeJob, requireStore, (req, res) => res.status(201).json(store.createJob({extension:req.body?.extension,complexNo:req.body?.complex_no})))
  app.get('/api/complexes', auth.requireSession, requireStore, (_req,res)=>res.json({complexes:store.getComplexes(),...store.collectionPolicy()}))
  app.post('/api/complexes', auth.sameOrigin, auth.requireSession, requireStore, (req,res)=>{
    const result=store.addComplex(parseComplexLink(req.body?.link))
    res.status(result.restored?200:201).json(result)
  })
  app.delete('/api/complexes/:no', auth.sameOrigin, auth.requireSession, requireStore, (req,res)=>res.json(store.hideComplex(req.params.no)))
  app.get('/api/complexes/:no/listings', auth.requireSession, requireStore, (req,res)=>res.json(complexListings(store,req.params.no)))
  app.get('/api/jobs/latest', auth.requireSession, requireStore, (_req,res)=>res.json({job:latestJob(store)}))
  app.post('/api/ingest', requireStore, async (req, res) => {
    ingestObservation.mark(req, 'handler_enter')
    const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.get('authorization') || '')?.[1]
    const result=await store.ingest(req.body?.job_id, token, req.body)
    ingestObservation.mark(req, 'store_return')
    // Saved ingestion and its response stay valid even if comparison must retry.
    try { news.catchUp() }
    catch { ingestObservation.fail(req, 'catch_up_failed') }
    res.json(result)
    ingestObservation.mark(req, 'handler_return')
  })
  app.use('/api/ad-copy', adCopyRoutes({store,auth,requireStore,now,signal:adCopySignal}))
  app.use('/api', customerRoutes({store,auth,requireStore,now,customers,news,messagePolishSignal}))
  if (demoRoutes) app.use('/api/demo', demoRoutes({store,auth,requireStore}))
  app.use('/api', (_req, res) => res.status(404).json({ error: { code: 'not_found', message: 'Unknown API route' } }))
  app.use('/assets', express.static(path.join(distDir,'assets')))
  app.get('/login', (_req,res)=>res.sendFile(path.join(distDir,'index.html')))
  app.get(['/customer','/customer/'], (req,res)=>auth.read(req)
    ? res.sendFile(path.join(distDir,'customer/index.html'))
    : res.redirect('/login?next=%2Fcustomer'))
  app.get(['/ad-copy','/ad-copy/'], (req,res)=>auth.read(req)
    ? res.sendFile(path.join(distDir,'ad-copy/index.html'))
    : res.redirect('/login?next=%2Fad-copy'))
  app.use((req,res,next)=>auth.read(req)?next():res.redirect('/login'))
  app.use(express.static(distDir))
  app.use((err, req, res, _next) => {
    ingestObservation.error(req, err)
    if (err instanceof StoreError || err instanceof ComplexLinkError) return res.status(err.status).json({ error: { code: err.code, message: err.message } })
    if (err.type === 'entity.too.large') return res.status(413).json({ error: { code: 'payload_too_large', message: `JSON body exceeds ${err.limit} bytes (${err.limit/1024/1024} MiB)` } })
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'invalid_json', message: 'Invalid JSON body' } })
    res.status(500).json({ error: { code: 'internal_error', message: 'Unable to process request' } })
  })
  return app
}
