import { StoreError } from './db.js'
import { directions, directionLabel } from './parse/directions.js'

function directionWarnings(line) {
  const match=/^(\d+|redevelopment:[1-9]\d*): (.+)$/.exec(line)
  if(!match)return null
  if(match[1].startsWith('redevelopment:')&&!Number.isSafeInteger(Number(match[1].split(':')[1])))return null
  let payload
  try { payload=JSON.parse(match[2]) } catch { return null }
  // Redevelopment can carry missing-trade text beside structured warnings.
  const warnings=Array.isArray(payload)?payload:payload?.warnings
  const message=Array.isArray(payload)?'':payload?.message
  // Preserve the entire line if it is not the stored direction-warning shape.
  if(typeof message!=='string'||!Array.isArray(warnings)||!warnings.length||!warnings.every(w=>
    w&&w.code==='unknown_direction'&&typeof w.article_no==='string'&&/^\d+$/.test(w.article_no)&&
    typeof w.value==='string'&&w.value.trim()))return null
  return {complex_no:match[1],warnings,message}
}

function jobMessage(message) {
  const counts=new Map(), lines=[]
  let summaryIndex=-1
  for(const line of message.split('\n')) {
    const parsed=directionWarnings(line)
    if(!parsed) { lines.push(line);continue }
    if(summaryIndex===-1) { summaryIndex=lines.length;lines.push(null) }
    if(parsed.message)lines.push(`${parsed.complex_no}: ${parsed.message}`)
    for(const {value} of parsed.warnings) {
      if(!directions.has(value))counts.set(value,(counts.get(value)||0)+1)
    }
  }
  if(summaryIndex!==-1) {
    if(counts.size)lines[summaryIndex]=`모르는 향 코드: ${[...counts].map(([code,count])=>`${code} ${count}건`).join(', ')}`
    else lines.splice(summaryIndex,1)
  }
  return lines.join('\n')
}

function unknownDirections(job) {
  const groups=new Map(),names=new Map(job.complexes.map(c=>[c.complex_no,c.name]))
  for(const line of job.message.split('\n')) {
    const parsed=directionWarnings(line)
    if(!parsed)continue
    const {complex_no,warnings}=parsed
    for(const {value,article_no} of warnings) {
      if(directions.has(value))continue
      if(!groups.has(value))groups.set(value,{value,count:0,articles:new Map()})
      const group=groups.get(value)
      group.count++
      if(!group.articles.has(article_no))group.articles.set(article_no,{
        article_no,complex_no,complex_name:names.get(complex_no)??null,
        url:`https://fin.land.naver.com/articles/${article_no}`,
      })
    }
  }
  return [...groups.values()].map(group=>({...group,articles:[...group.articles.values()]}))
}

const listingLabel = listing => ({...listing,direction:listing.direction===null?null:directionLabel(listing.direction)})

export function latestJob(store) {
  store.expireStale()
  const row=store.db.prepare('SELECT id FROM jobs ORDER BY rowid DESC LIMIT 1').get()
  if(!row)return null
  const job=store.getJob(row.id)
  return {...job,message:jobMessage(job.message),unknown_directions:unknownDirections(job)}
}
export function latestUsableSnapshot(store,complexNo) {
  return store.db.prepare(`SELECT j.id,j.created_at,j.finished_at,c.status FROM jobs j JOIN job_complexes c ON c.job_id=j.id
    WHERE c.complex_no=? AND (c.status='ok' OR (c.status='partial' AND c.received_count>0)) ORDER BY j.rowid DESC LIMIT 1`).get(complexNo)
}
export function complexListings(store, complexNo, {includeHidden=false}={}) {
  store.expireStale()
  const complex=includeHidden
    ? store.db.prepare('SELECT complex_no,name,kind,source_no FROM complexes WHERE complex_no=?').get(complexNo)
    : store.getComplexes().find(c=>c.complex_no===complexNo)
  if(!complex)throw new StoreError('not_found',404,'등록되지 않은 단지입니다')
  const latest=store.db.prepare(`SELECT c.job_id,c.status,c.message,c.http_status,c.stop_reason,c.stop_detail,c.total_count,c.received_count,c.trade_results,
    (SELECT COUNT(*) FROM listings l WHERE l.job_id=c.job_id AND l.complex_no=c.complex_no) AS registration_count,j.created_at,j.finished_at,j.status AS job_status,j.scope AS job_scope
    FROM job_complexes c JOIN jobs j ON j.id=c.job_id WHERE c.complex_no=? ORDER BY j.rowid DESC LIMIT 1`).get(complexNo)||null
  if(latest){
    if(complex.kind==='redevelopment')latest.trades=JSON.parse(latest.trade_results)
    delete latest.trade_results
  }
  const row=latestUsableSnapshot(store,complexNo)
  const empty={baseline_job_id:null,added:[],removed:[],price_changed:[]}
  if(!row)return {complex,snapshot:null,latest_attempt:latest,listings:[],changes:empty,removed:[]}
  const job=store.getJob(row.id), outcome=job.complexes.find(c=>c.complex_no===complexNo)
  const changes=store.getChanges(row.id,complexNo)
  const removed=changes.baseline_job_id?store.getListings(changes.baseline_job_id,complexNo).filter(l=>changes.removed.includes(l.article_no)):[]
  return {complex,snapshot:{id:job.id,created_at:job.created_at,finished_at:job.finished_at,status:outcome.status,message:outcome.message,stop_reason:outcome.stop_reason,stop_detail:outcome.stop_detail,total_count:outcome.total_count,received_count:outcome.received_count,registration_count:outcome.registration_count,...(complex.kind==='redevelopment'?{trades:outcome.trades}:{})},latest_attempt:latest,listings:store.getListings(row.id,complexNo).map(listingLabel),changes,removed:removed.map(listingLabel)}
}
