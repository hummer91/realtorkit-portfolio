import Database from './sqlite.js'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArticlePrefix, ParseError } from './parse/articles.js'
import { initializeCustomers } from './customers/schema.js'
import { initializeAdCopy } from './ad-copy/store.js'
import { initializeMessagePolish } from './message-polish/store.js'
import { migrateListings, listingTradeTypeCheck } from './listing-schema.js'
import { parseRedevelopmentIngest, redevelopmentAttempts } from './parse/redevelopment-ingest.js'
import { PROTOCOL_VERSION, supportsLargeCollection, LARGE_COLLECTION_PROFILE, GZIP_RESULT_FORMAT, supportsRedevelopment, readNextPageDiagnostic, nextPageDetail } from '../shared/protocol.js'

import { decodeCompressedResults } from './parse/payload.js'
import { PayloadError } from '../shared/payload.js'
import {readFormatDiagnostic,formatFailureDetail,FORMAT_DIAGNOSTIC_FALLBACK} from '../shared/article-fields.js'
import {formatTotalDriftDetail,formatOrderDriftDetail} from '../src/collection-notes.js'
import {readRepeatDiagnostic,formatRepeatDetail,REPEAT_DIAGNOSTIC_FALLBACK} from '../shared/page-overlap.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const statuses = ['running','ok','partial','blocked','parse_error','error']
const terminalErrors = ['blocked','parse_error','error']
// Removals are not judged when a whole collection may have missed listings that moved.
const driftReasons = ['total_drift','order_drift']
const stopReasons = ['limit','page_limit','timeout','http_error','format','repeat','size','tab_closed','blocked','job_time','next_page_unsupported','not_attempted']
const redevelopmentStopReasons=[...stopReasons,'list_missing','recovery','total_changed']
const columns = ['article_no','group_key','complex_no','trade_type','exclusive_key','naver_area_name','exclusive_m2','supply_m2','price','deposit','rent','dong','floor','direction','confirmed_at','exposure_start_date','verification_type','brokerage_name','cp_id','description']
const hash = token => createHash('sha256').update(token).digest('hex')
export class StoreError extends Error {
  constructor(code, status, message) { super(message); this.code=code; this.status=status }
}
const badRequest = message => { throw new StoreError('invalid_request',400,message) }

// Preserve every legacy primary/foreign key. Only new target kinds need a namespace.
function migrateTargetIdentity(db) {
  db.transaction(()=>{
    const fields=db.pragma('table_info(complexes)').map(c=>c.name)
    if (!fields.includes('kind')) db.exec("ALTER TABLE complexes ADD COLUMN kind TEXT NOT NULL DEFAULT 'complex' CHECK(kind IN ('complex','redevelopment'))")
    if (!fields.includes('source_no')) {
      db.exec("ALTER TABLE complexes ADD COLUMN source_no TEXT NOT NULL DEFAULT ''")
      db.exec('UPDATE complexes SET source_no=complex_no')
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS complex_target_identity ON complexes(kind,source_no)')
    if (!db.pragma('table_info(job_complexes)').some(c=>c.name==='trade_results')) db.exec("ALTER TABLE job_complexes ADD COLUMN trade_results TEXT NOT NULL DEFAULT '[]'")
  }).immediate()
}

export function openStore({ filename=path.join(root,'data/realtorkit.sqlite'), complexes, now=()=>new Date(), jobTimeoutMs=30*60*1000, maxComplexes=Number(process.env.RTK_MAX_COMPLEXES??20), maxGroups=Number(process.env.RTK_MAX_ARTICLE_GROUPS??3000) }={}) {
  if (!Number.isSafeInteger(maxComplexes) || maxComplexes<1) throw new Error('Invalid RTK_MAX_COMPLEXES')
  if (!Number.isSafeInteger(maxGroups) || maxGroups<1 || maxGroups>3000) throw new Error('Invalid RTK_MAX_ARTICLE_GROUPS')
  if (filename!==':memory:') mkdirSync(path.dirname(filename),{recursive:true})
  const db=new Database(filename)
  db.pragma('foreign_keys = ON')
  db.pragma('journal_mode = WAL')
  db.pragma('busy_timeout = 5000')
  try {
    db.exec(`
    CREATE TABLE IF NOT EXISTS complexes (complex_no TEXT PRIMARY KEY, name TEXT NOT NULL, hidden_at TEXT);
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY, created_at TEXT NOT NULL, finished_at TEXT,
      status TEXT NOT NULL CHECK(status IN (${statuses.map(s=>`'${s}'`).join(',')})),
      token_hash TEXT, message TEXT NOT NULL DEFAULT ''
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_running_job ON jobs(status) WHERE status='running';
    CREATE TABLE IF NOT EXISTS job_complexes (
      job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      complex_no TEXT NOT NULL REFERENCES complexes(complex_no),
      status TEXT NOT NULL CHECK(status IN (${statuses.map(s=>`'${s}'`).join(',')})),
      total_count INTEGER, received_count INTEGER NOT NULL DEFAULT 0,
      http_status INTEGER, message TEXT NOT NULL DEFAULT '', PRIMARY KEY(job_id,complex_no)
    );
    CREATE TABLE IF NOT EXISTS listings (
      job_id TEXT NOT NULL, article_no TEXT NOT NULL, group_key TEXT NOT NULL, complex_no TEXT NOT NULL,
      trade_type TEXT NOT NULL CHECK(${listingTradeTypeCheck}),
      exclusive_key INTEGER NOT NULL, naver_area_name TEXT NOT NULL, exclusive_m2 REAL NOT NULL, supply_m2 REAL NOT NULL,
      price INTEGER NOT NULL, deposit INTEGER NOT NULL, rent INTEGER NOT NULL,
      dong TEXT NOT NULL, floor TEXT NOT NULL, direction TEXT NOT NULL, confirmed_at TEXT NOT NULL,
      exposure_start_date TEXT,
      verification_type TEXT NOT NULL, brokerage_name TEXT NOT NULL, cp_id TEXT NOT NULL, description TEXT NOT NULL,
      PRIMARY KEY(job_id,article_no),
      FOREIGN KEY(job_id,complex_no) REFERENCES job_complexes(job_id,complex_no) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS listing_groups ON listings(job_id,complex_no,group_key);
    CREATE INDEX IF NOT EXISTS complex_history ON job_complexes(complex_no,status,job_id);
  `)
    if (!db.pragma('table_info(complexes)').some(c=>c.name==='hidden_at')) db.exec('ALTER TABLE complexes ADD COLUMN hidden_at TEXT')
    if (!db.pragma('table_info(jobs)').some(c=>c.name==='max_groups')) db.exec('ALTER TABLE jobs ADD COLUMN max_groups INTEGER')
    if (!db.pragma('table_info(job_complexes)').some(c=>c.name==='stop_reason')) db.exec('ALTER TABLE job_complexes ADD COLUMN stop_reason TEXT')
    if (!db.pragma('table_info(job_complexes)').some(c=>c.name==='stop_detail')) db.exec("ALTER TABLE job_complexes ADD COLUMN stop_detail TEXT NOT NULL DEFAULT ''")
    if (!db.pragma('table_info(listings)').some(c=>c.name==='exposure_start_date')) db.exec('ALTER TABLE listings ADD COLUMN exposure_start_date TEXT')
    initializeCustomers(db)
    initializeAdCopy(db)
    initializeMessagePolish(db)
    migrateTargetIdentity(db)
    migrateListings(db)
    if (!db.pragma('table_info(jobs)').some(c=>c.name==='scope')) db.exec("ALTER TABLE jobs ADD COLUMN scope TEXT NOT NULL DEFAULT 'all' CHECK(scope IN ('all','complex'))")
    db.transaction(()=>{
      if (db.prepare('SELECT 1 FROM complexes LIMIT 1').get()) return
      complexes ??= JSON.parse(readFileSync(path.join(root,'config/complexes.json'),'utf8'))
      if (!Array.isArray(complexes) || !complexes.length) throw new Error('Configure at least one complex')
      const seed=complexes.map(c=>{
        if (!c || !/^\d+$/.test(String(c.complex_no)) || typeof c.name!=='string' || !c.name.trim()) throw new Error('Invalid complex config')
        return {complex_no:String(c.complex_no),name:c.name,source_no:String(c.complex_no)}
      })
      if (new Set(seed.map(c=>c.complex_no)).size!==seed.length) throw new Error('Duplicate complex config')
      const insert=db.prepare('INSERT INTO complexes(complex_no,name,source_no) VALUES (@complex_no,@name,@source_no)')
      seed.forEach(c=>insert.run(c))
    }).immediate()
  } catch(error) { db.close(); throw error }
  const timestamp=()=>now().toISOString()
  const getComplexes=()=>db.prepare('SELECT complex_no,name,kind,source_no FROM complexes WHERE hidden_at IS NULL ORDER BY rowid').all()
  function addComplex(target) {
    const kind=typeof target==='string'?'complex':target?.kind
    const sourceNo=typeof target==='string'?target:target?.no
    if (!['complex','redevelopment'].includes(kind) || typeof sourceNo!=='string' || !/^[1-9]\d*$/.test(sourceNo) || !Number.isSafeInteger(Number(sourceNo))) badRequest('대상 유형과 번호가 올바르지 않습니다.')
    const complexNo=kind==='complex'?sourceNo:`redevelopment:${sourceNo}`
    return db.transaction(()=>{
      const existing=db.prepare('SELECT complex_no,name,kind,source_no,hidden_at FROM complexes WHERE kind=? AND source_no=?').get(kind,sourceNo)
      if (existing && existing.hidden_at===null) throw new StoreError('duplicate',409,'이미 등록된 단지입니다')
      if (db.prepare('SELECT COUNT(*) AS n FROM complexes WHERE hidden_at IS NULL').get().n>=maxComplexes) throw new StoreError('limit_reached',409,`단지는 ${maxComplexes}개까지 등록할 수 있습니다`)
      if (existing) {
        db.prepare('UPDATE complexes SET hidden_at=NULL WHERE complex_no=?').run(complexNo)
        const {hidden_at,...complex}=existing
        return {complex,restored:true}
      }
      const complex={complex_no:complexNo,name:kind==='redevelopment'?`재개발 구역 ${sourceNo}`:`단지 ${sourceNo}`,kind,source_no:sourceNo}
      db.prepare('INSERT INTO complexes(complex_no,name,kind,source_no) VALUES (@complex_no,@name,@kind,@source_no)').run(complex)
      return {complex,restored:false}
    }).immediate()
  }
  function hideComplex(complexNo) {
    const result=db.prepare('UPDATE complexes SET hidden_at=? WHERE complex_no=? AND hidden_at IS NULL').run(timestamp(),complexNo)
    if (!result.changes) throw new StoreError('not_found',404,'등록된 단지가 없습니다')
    return {ok:true}
  }
  function prune() {
    const cutoff=new Date(now().getTime()-90*24*60*60*1000).toISOString()
    return db.prepare("DELETE FROM jobs WHERE status!='running' AND finished_at<?").run(cutoff).changes
  }
  // 확장이 결과를 못 보내고 사라지면(크롬 종료·PC 잠듦) 진행 중 작업이 남아 다음 갱신을 막는다.
  // 제한 시간이 지난 running 작업은 error 로 닫고 토큰을 지운다.
  function expireStale() {
    const cutoff=new Date(now().getTime()-jobTimeoutMs).toISOString()
    const message=`시간 초과: ${Math.round(jobTimeoutMs/60000)}분 안에 결과가 오지 않았다`
    return db.transaction(()=>{
      const stale=db.prepare("SELECT id FROM jobs WHERE status='running' AND created_at<?").all(cutoff).map(j=>j.id)
      for (const id of stale) {
        db.prepare("UPDATE job_complexes SET status='error',message=? WHERE job_id=? AND status='running'").run(message,id)
        db.prepare("UPDATE jobs SET status='error',finished_at=?,token_hash=NULL,message=? WHERE id=?").run(timestamp(),message,id)
      }
      return stale.length
    }).immediate()
  }
  function getJob(id) {
    const job=db.prepare('SELECT id,created_at,finished_at,status,message,max_groups,scope FROM jobs WHERE id=?').get(id)
    if (!job) return null
    job.complexes=db.prepare(`SELECT c.complex_no,x.name,x.kind,x.source_no,c.status,c.total_count,c.received_count,c.http_status,c.message,c.stop_reason,c.stop_detail,c.trade_results,
      (SELECT COUNT(*) FROM listings l WHERE l.job_id=c.job_id AND l.complex_no=c.complex_no) AS registration_count
      FROM job_complexes c JOIN complexes x ON x.complex_no=c.complex_no WHERE c.job_id=? ORDER BY c.rowid`).all(id).map(({trade_results,...c})=>({...c,...(c.kind==='redevelopment'?{trades:JSON.parse(trade_results)}:{})}))
    return job
  }
  function createJob({extension,complexNo}={}) {
    const large=supportsLargeCollection(extension)
    if (maxGroups>1000 && !large) throw new StoreError('extension_update_required',409,'3,000묶음 수집을 지원하는 최신 확장으로 업데이트한 뒤 다시 갱신하세요')
    const id=randomUUID(), token=randomBytes(32).toString('base64url')
    let activeComplexes
    try {
      db.transaction(()=>{
        if (complexNo!==undefined && (typeof complexNo!=='string' || !complexNo.trim())) badRequest('단지 번호가 올바르지 않습니다')
        expireStale()
        if(db.prepare("SELECT 1 FROM jobs WHERE status='running'").get())throw new StoreError('job_running',409,'A refresh job is already running')
        activeComplexes=getComplexes()
        if (complexNo!==undefined) {
          activeComplexes=activeComplexes.filter(c=>c.complex_no===complexNo)
          if (!activeComplexes.length) throw new StoreError('not_found',404,'등록되지 않은 단지입니다')
        }
        if (!activeComplexes.length) throw new StoreError('no_complexes',409,'등록된 단지가 없습니다')
        if(activeComplexes.some(c=>c.kind==='redevelopment') && !supportsRedevelopment(extension))
          throw new StoreError('extension_update_required',409,'재개발 수집을 지원하는 최신 확장으로 업데이트한 뒤 다시 갱신하세요')
        prune()
        db.prepare("INSERT INTO jobs(id,created_at,status,token_hash,max_groups,scope) VALUES (?,?,'running',?,?,?)").run(id,timestamp(),hash(token),maxGroups,complexNo===undefined?'all':'complex')
        const insert=db.prepare("INSERT INTO job_complexes(job_id,complex_no,status) VALUES (?,?,'running')")
        for (const c of activeComplexes) insert.run(id,c.complex_no)
      }).immediate()
    } catch(e) {
      if (e.code==='SQLITE_CONSTRAINT_UNIQUE') throw new StoreError('job_running',409,'A refresh job is already running')
      throw e
    }
    const job=getJob(id)
    return {...job,...(large?{profile:LARGE_COLLECTION_PROFILE}:{}),protocol_version:PROTOCOL_VERSION,expires_at:new Date(Date.parse(job.created_at)+jobTimeoutMs).toISOString(),token,complexes:activeComplexes}
  }
  function getListings(jobId,complexNo) {
    return db.prepare(`SELECT l.*, CASE WHEN x.kind='redevelopment' THEN l.brokerage_count=1
      ELSE (SELECT COUNT(DISTINCT brokerage_name)=1 FROM listings b
      WHERE b.job_id=l.job_id AND b.complex_no=l.complex_no AND b.group_key=l.group_key) END AS is_exclusive
      FROM listings l JOIN complexes x ON x.complex_no=l.complex_no WHERE l.job_id=? AND l.complex_no=? ORDER BY l.rowid`).all(jobId,String(complexNo)).map(l=>({...l,is_exclusive:l.is_exclusive===null?null:Boolean(l.is_exclusive)}))
  }
  function getChanges(jobId,complexNo) {
    complexNo=String(complexNo)
    const current=db.prepare('SELECT status,stop_reason FROM job_complexes WHERE job_id=? AND complex_no=?').get(jobId,complexNo)
    const empty={baseline_job_id:null,added:[],removed:[],price_changed:[]}
    if (!current || !['ok','partial'].includes(current.status)) return empty
    const previous=db.prepare(`SELECT j.id FROM jobs j JOIN job_complexes c ON c.job_id=j.id
      WHERE c.complex_no=? AND c.status='ok' AND j.rowid<(SELECT rowid FROM jobs WHERE id=?)
      ORDER BY j.rowid DESC LIMIT 1`).get(complexNo,jobId)
    if (!previous) return empty
    const before=new Map(getListings(previous.id,complexNo).map(l=>[l.article_no,l]))
    const after=new Map(getListings(jobId,complexNo).map(l=>[l.article_no,l]))
    const prices=l=>({price:l.price,deposit:l.deposit,rent:l.rent})
    return {
      baseline_job_id:previous.id,
      added:[...after.keys()].filter(id=>!before.has(id)),
      removed:current.status==='ok'&&!driftReasons.includes(current.stop_reason) ? [...before.keys()].filter(id=>!after.has(id)) : [],
      price_changed:[...after].filter(([id,l])=>before.has(id)&&['price','deposit','rent'].some(k=>l[k]!==before.get(id)[k]))
        .map(([id,l])=>({article_no:id,before:prices(before.get(id)),after:prices(l)})),
    }
  }
  function readIncoming(jobId,token,body) {
      const job=db.prepare('SELECT * FROM jobs WHERE id=?').get(typeof jobId==='string'?jobId:'')
      if (!job || job.status!=='running' || !job.token_hash || typeof token!=='string' || !timingSafeEqual(Buffer.from(hash(token)),Buffer.from(job.token_hash)))
        throw new StoreError('invalid_token',401,'Invalid or consumed job token')
      if (!body || !Array.isArray(body.complexes)) badRequest('complexes must be an array')
      if (Object.hasOwn(body,'result_format') && !['minimal-pages-v1',GZIP_RESULT_FORMAT].includes(body.result_format)) badRequest('Unsupported result format')
      const targets=getJob(jobId).complexes
      const expected=targets.map(c=>c.complex_no)
      const incoming=new Map()
      for (const item of body.complexes) {
        if (!item || typeof item!=='object' || !expected.includes(String(item.complex_no)) || incoming.has(String(item.complex_no))) badRequest('Unknown or duplicate complex')
        const target=targets.find(c=>c.complex_no===String(item.complex_no))
        if((target.kind==='redevelopment' || item.kind!==undefined || item.source_no!==undefined) &&
          (item.kind!==target.kind || item.source_no!==target.source_no))badRequest('Target identity mismatch')
        if(item.trades!==undefined && (target.kind!=='redevelopment' || !Array.isArray(item.trades) || item.trades.length>3 ||
          item.trades.some(t=>!t || !['A1','B1','B2'].includes(t.trade_type) || !['ok','empty','partial','not_attempted','error','blocked','parse_error'].includes(t.status) ||
            (t.stop_reason!==undefined && ![...redevelopmentStopReasons,'incomplete'].includes(t.stop_reason)) ||
            (t.stop_detail!==undefined && typeof t.stop_detail!=='string')) ||
          new Set(item.trades.map(t=>t.trade_type)).size!==item.trades.length))badRequest('Invalid trade outcomes')
        if (item.status!==undefined && (!terminalErrors.includes(item.status) || item.pages!==undefined || item.stop!==undefined)) badRequest('Use pages or an error status')
        if (item.status===undefined && !Array.isArray(item.pages)) badRequest('pages must be an array')
        if (item.message!==undefined && typeof item.message!=='string') badRequest('message must be a string')
        if (item.http_status!==undefined && (!Number.isInteger(item.http_status) || item.http_status<100 || item.http_status>599)) badRequest('Invalid http_status')
        if (item.stop!==undefined) {
          const stop=item.stop
          if (!stop || typeof stop!=='object' || Array.isArray(stop) || !(target.kind==='redevelopment'?redevelopmentStopReasons:stopReasons).includes(stop.reason)) badRequest('Invalid stop reason')
          if (stop.message!==undefined && typeof stop.message!=='string') badRequest('stop message must be a string')
          if (stop.http_status!==undefined && (!Number.isInteger(stop.http_status) || stop.http_status<100 || stop.http_status>599)) badRequest('Invalid stop http_status')
        }
        const safeDiagnostic=(value,reason)=>{
          const diagnostic=readNextPageDiagnostic(value)
          if(reason!=='timeout' || !diagnostic)badRequest('Invalid next page diagnostic')
          return diagnostic
        }
        let stop=item.stop && Object.hasOwn(item.stop,'next_page')?{
          ...item.stop,next_page:safeDiagnostic(item.stop.next_page,item.stop.reason),
          message:nextPageDetail(safeDiagnostic(item.stop.next_page,item.stop.reason)),
        }:item.stop
        let trades=item.trades?.map(trade=>Object.hasOwn(trade,'next_page')?{
          ...trade,next_page:safeDiagnostic(trade.next_page,trade.stop_reason),
          stop_detail:nextPageDetail(safeDiagnostic(trade.next_page,trade.stop_reason)),
        }:trade)
        // Repeat diagnostics: rebuild the canonical text from the allowlisted
        // object; the extension's own message is never trusted when one is present.
        const safeRepeat=value=>{
          const diagnostic=readRepeatDiagnostic(value)
          return diagnostic?formatRepeatDetail(diagnostic,{source:'extension'}):REPEAT_DIAGNOSTIC_FALLBACK
        }
        if(stop?.reason==='repeat'&&Object.hasOwn(stop,'repeat'))stop={...stop,message:safeRepeat(stop.repeat)}
        trades=trades?.map(trade=>trade.stop_reason==='repeat'&&Object.hasOwn(trade,'repeat')?{...trade,stop_detail:safeRepeat(trade.repeat)}:trade)
        // Old extension messages remain readable. New diagnostics never authorize
        // source text: rebuild from the bounded allowlist, even if it is malformed.
        let message=item.message
        if(target.kind==='complex') {
          const safeFormat=value=>{
            const diagnostic=readFormatDiagnostic(value)
            const detail=diagnostic?formatFailureDetail(diagnostic):FORMAT_DIAGNOSTIC_FALLBACK
            return detail.length<=500?detail:FORMAT_DIAGNOSTIC_FALLBACK
          }
          if(item.status==='parse_error'&&Object.hasOwn(item,'format'))message=safeFormat(item.format)
          if(stop?.reason==='format'&&Object.hasOwn(stop,'format'))stop={...stop,message:safeFormat(stop.format)}
        }
        incoming.set(String(item.complex_no),{...item,...(message===undefined?{}:{message}),...(stop?{stop}:{}),...(trades?{trades}:{})})
      }
      return {job,targets,expected,incoming}
  }
  function ingest(jobId,token,body) {
    if (body?.result_format===GZIP_RESULT_FORMAT) return ingestCompressed(jobId,token,body)
    return saveIngest(jobId,token,body)
  }
  async function ingestCompressed(jobId,token,body) {
    try {
      readIncoming(jobId,token,body)
      // Count the received metadata before replacing diagnostic text with its
      // safe display form; otherwise that replacement can shrink the budget.
      const decoded=await decodeCompressedResults(body.complexes)
      // No SQLite transaction is held across await. Recheck token and status
      // atomically after decoding, since another request may finish this job.
      return saveIngest(jobId,token,{...decoded,result_format:'minimal-pages-v1'})
    } catch(error) {
      if (error instanceof PayloadError) throw new StoreError(error.code,error.status,error.message)
      throw error
    }
  }
  function saveIngest(jobId,token,body) {
    return db.transaction(()=>{
      const {job,targets,expected,incoming}=readIncoming(jobId,token,body)
      const update=db.prepare('UPDATE job_complexes SET status=@status,total_count=@total_count,received_count=@received_count,http_status=@http_status,message=@message,stop_reason=@stop_reason,stop_detail=@stop_detail,trade_results=@trade_results WHERE job_id=@job_id AND complex_no=@complex_no')
      const insert=db.prepare(`INSERT INTO listings(job_id,${columns.join(',')}) VALUES (@job_id,${columns.map(c=>'@'+c).join(',')})`)
      const redevelopmentColumns=[...columns,'land_m2','floor_m2','brokerage_count','real_estate_type','building_type','business_step']
      const insertRedevelopment=db.prepare(`INSERT INTO listings(job_id,${redevelopmentColumns.join(',')}) VALUES (@job_id,${redevelopmentColumns.map(c=>'@'+c).join(',')})`)
      for (const complexNo of expected) {
        const item=incoming.get(complexNo)
        const target=targets.find(c=>c.complex_no===complexNo)
        const record={job_id:jobId,complex_no:complexNo,status:'partial',total_count:null,received_count:0,http_status:item?.stop?.http_status??item?.http_status??null,message:'',stop_reason:'not_attempted',stop_detail:'',trade_results:JSON.stringify(target.kind==='redevelopment'?redevelopmentAttempts(item):[])}
        if (item?.status) {
          record.status=item.status;record.message=(item.message||'').slice(0,2000)
          record.stop_reason=item.status==='blocked'?'blocked':item.status==='parse_error'?'format':null
          record.stop_detail=record.message.slice(0,500)
        }
        else if (item?.pages.length===0 && item.stop) {
          record.stop_reason=item.stop.reason==='limit'?'incomplete':item.stop.reason
          record.status=item.stop.reason==='blocked'?'blocked':['format','repeat'].includes(item.stop.reason)?'parse_error':'error'
          record.message=(item.stop.message||'').slice(0,2000)
          record.stop_detail=record.message.slice(0,500)
        }
        else if (item) {
          try {
            if(target.kind==='redevelopment') {
              const parsed=parseRedevelopmentIngest(item,target,job.max_groups??300)
              Object.assign(record,{status:parsed.status,total_count:parsed.total_count,received_count:parsed.received_count,
                stop_reason:parsed.stop_reason,stop_detail:parsed.stop_detail,message:parsed.message,trade_results:JSON.stringify(parsed.trades)})
              for(const l of parsed.listings)insertRedevelopment.run({...l,job_id:jobId})
              if(parsed.complex_name)db.prepare('UPDATE complexes SET name=? WHERE complex_no=?').run(parsed.complex_name,complexNo)
              update.run(record)
              continue
            }
            const parsed=parseArticlePrefix(item.pages,complexNo,job.max_groups??300)
            const reachedEnd=!parsed.stop_reason && !parsed.has_next_page
            const drift=parsed.changed_pages.length>0
            const overlap=parsed.removed_groups>0
            const totals=parsed.page_total_counts
            // Total-count swing during collection, widened by dropped overlapping groups.
            const swing=totals.reduce((sum,total,i)=>sum+(i?Math.abs(total-totals[i-1]):0),0)+parsed.removed_groups
            const withinDriftRange=parsed.received_count>=Math.min(...totals)-swing && parsed.received_count<=Math.max(...totals)+swing
            const complete=reachedEnd && (drift||overlap?withinDriftRange:parsed.total_count===parsed.received_count)
            const limit=job.max_groups??300
            const extensionReason=item.stop?.reason==='limit'
              ? (parsed.received_count>=limit && parsed.has_next_page && parsed.total_count>parsed.received_count?'limit':null)
              : item.stop?.reason
            record.stop_reason=complete?null:parsed.stop_reason||extensionReason||(parsed.has_next_page?'incomplete':'count_mismatch')
            record.stop_detail=(complete?'':parsed.stop_reason?parsed.stop_detail:item.stop?.message||'').slice(0,500)
            if(reachedEnd&&overlap) {
              record.stop_reason=complete?'order_drift':'count_mismatch'
              record.stop_detail=formatOrderDriftDetail(parsed)
            }
            else if(reachedEnd&&drift) {
              record.stop_reason=complete?'total_drift':'count_mismatch'
              record.stop_detail=formatTotalDriftDetail(parsed)
            }
            record.status=complete?'ok':parsed.received_count>0?'partial':record.stop_reason==='blocked'?'blocked':['format','repeat','total_changed'].includes(record.stop_reason)?'parse_error':'error'
            record.total_count=parsed.total_count;record.received_count=parsed.received_count
            record.message=parsed.warnings.length?JSON.stringify(parsed.warnings):''
            for (const l of parsed.listings) insert.run({...l,job_id:jobId})
            if (parsed.complex_name) db.prepare('UPDATE complexes SET name=? WHERE complex_no=?').run(parsed.complex_name,complexNo)
          } catch(e) {
            if (!(e instanceof ParseError)) throw e
            record.status='parse_error';record.message=e.message
            record.stop_reason=e.reason;record.stop_detail=e.message.slice(0,500)
          }
        }
        update.run(record)
      }
      const perComplex=getJob(jobId).complexes
      const status=perComplex.some(c=>c.status==='blocked'||c.stop_reason==='blocked')?'blocked':['parse_error','error','partial','ok'].find(s=>perComplex.some(c=>c.status===s))
      const message=perComplex.filter(c=>c.message).map(c=>`${c.complex_no}: ${c.message}`).join('\n')
      db.prepare('UPDATE jobs SET status=?,finished_at=?,token_hash=NULL,message=? WHERE id=?').run(status,timestamp(),message,jobId)
      const result=getJob(jobId)
      for (const c of result.complexes) c.changes=getChanges(jobId,c.complex_no)
      prune()
      return result
    }).immediate()
  }
  return {collectionPolicy:()=>({max_groups:maxGroups}),db,close:()=>db.close(),getComplexes,addComplex,hideComplex,createJob,ingest,getJob,getListings,getChanges,prune,expireStale}
}
