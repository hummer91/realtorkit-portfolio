import {randomUUID} from 'node:crypto'
import {price as priceLabel} from '../../src/listings.js'
import {StoreError} from '../db.js'
import {complexListings} from '../read-model.js'
import {matchesCondition,compareListingPrices,isCustomerTrade,conditionComplexNos} from './matching.js'
import {invalid} from './validation.js'

const pyeong=m2=>m2===null?null:Math.floor(m2/3.305785)
const savedTime=snapshot=>snapshot?.finished_at??snapshot?.created_at??null
function statusMessage(status,snapshot,latest,hidden=false) {
  const value=savedTime(snapshot)
  const parts=value?new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(value)):[]
  const part=type=>parts.find(p=>p.type===type)?.value
  const time=value?`${part('month')}/${part('day')} ${part('hour')}:${part('minute')}`:'기준 시각 없음'
  switch(status) {
    case 'not_collected':return latest?.status==='running'?'수집 중이에요. 저장된 매물은 아직 없어요.':"단지를 추가만 했어요. PC에서 '지금 갱신'하면 채워집니다."
    case 'collection_failed':return `수집하지 못했어요(${latest?.message||latest?.stop_detail||latest?.status||'원인 미상'}). 저장된 매물이 없어요.`
    case 'stale':return hidden?`수집 대상에서 뺀 단지예요. ${time} 저장분을 보여 드려요.`:`최근 갱신에 실패해 ${time} 저장분을 보여 드려요.`
    case 'partial':return `전체 ${snapshot.total_count??'미확인'}개 중 ${snapshot.received_count}개만 저장된 회차예요. 빠진 매물이 있을 수 있어요.`
    case 'no_matches':return `조건에 맞는 매물이 없어요(${time} 저장분 기준).`
    default:return `저장됨 · ${time}`
  }
}
function readComplex(store,complexNo) {
  const view=complexListings(store,complexNo,{includeHidden:true})
  const hidden=store.db.prepare('SELECT hidden_at FROM complexes WHERE complex_no=?').get(complexNo).hidden_at!==null
  const {snapshot,latest_attempt:latest}=view
  let status='ready'
  if(!snapshot)status=latest&&latest.status!=='running'?'collection_failed':'not_collected'
  else if(hidden || (latest&&latest.job_id!==snapshot.id&&latest.status!=='running'))status='stale'
  else if(snapshot.status==='partial')status='partial'
  return {...view,complex:{...view.complex,hidden},status,message:statusMessage(status,snapshot,latest,hidden)}
}
const issueLabels={not_collected:'수집 전',collection_failed:'수집 실패',stale:'이전 저장분',partial:'부분 수집'}
// One complex keeps its own status and message unchanged. Several complexes sum
// their matches; per-complex detail lives in condition.complexes.
function conditionStatus(complexes,total) {
  if(complexes.length===1)return {status:complexes[0].status,message:complexes[0].message}
  const issues=Object.entries(issueLabels).map(([status,label])=>[label,complexes.filter(c=>c.status===status).length]).filter(([,n])=>n)
  const status=total>0?'ready':complexes.every(c=>c.status==='no_matches')?'no_matches':complexes.find(c=>!['ready','no_matches'].includes(c.status)).status
  return {status,message:[`단지 ${complexes.length}곳 · 맞는 물건 ${total}개`,...issues.map(([label,n])=>`${label} ${n}곳`)].join(' · ')}
}
function areasFor(rows) {
  const areas=new Map()
  for(const row of rows) {
    if(!Number.isFinite(row.exclusive_key) || row.exclusive_key<=0)continue
    if(!areas.has(row.exclusive_key))areas.set(row.exclusive_key,{exclusive_key:row.exclusive_key,supply_pyeong:new Set(),naver_area_names:new Set()})
    const area=areas.get(row.exclusive_key)
    if(Number.isFinite(row.supply_m2) && row.supply_m2>0)area.supply_pyeong.add(pyeong(row.supply_m2))
    if(row.naver_area_name)area.naver_area_names.add(row.naver_area_name)
  }
  return [...areas.values()].sort((a,b)=>a.exclusive_key-b.exclusive_key).map(area=>{
    const supply_pyeong=[...area.supply_pyeong].sort((a,b)=>a-b),naver_area_names=[...area.naver_area_names].sort()
    return {...area,supply_pyeong,naver_area_names,label:`전용 ${area.exclusive_key}㎡ · 공급 ${supply_pyeong.length?supply_pyeong.join('·')+'평':'정보 없음'} · ${naver_area_names.join('·')}`}
  })
}
export function createCustomerListings(customers) {
  const {store,db}=customers
  function complexes() {
    return store.getComplexes().filter(complex=>complex.kind==='complex').map(complex=>{
      const view=readComplex(store,complex.complex_no)
      return {...view.complex,status:view.status,message:view.message,snapshot:view.snapshot,latest_attempt:view.latest_attempt,areas:areasFor(view.listings)}
    })
  }
  function current(id) {
    customers.getCustomer(id)
    const conditions=customers.getConditions(id)
    if(!conditions.length)return {status:'no_conditions',message:'희망 조건을 추가하면 맞는 매물을 보여 드려요.',conditions:[],listings:[]}
    const sent=new Map()
    for(const record of customers.getConsultations(id))if(record.kind==='sent')for(const no of record.snapshot.article_nos)if(!sent.has(no))sent.set(no,record.date)
    return forConditions(conditions,sent)
  }
  function forConditions(conditions,sent=new Map()) {
    const views=new Map(),groups=new Map()
    const viewOf=no=>{if(!views.has(no))views.set(no,readComplex(store,no));return views.get(no)}
    const states=conditions.map((condition,index)=>{
      const complexes=conditionComplexNos(condition).map(complexNo=>{
        const view=viewOf(complexNo),matched=view.listings.filter(row=>matchesCondition(row,condition))
        for(const row of matched) {
          const key=JSON.stringify([row.complex_no,row.group_key])
          if(!groups.has(key))groups.set(key,{job_id:view.snapshot.id,complex_no:row.complex_no,complex_name:view.complex.name,group_key:row.group_key,condition_ids:[],registrations:new Map(),condition_order:index,sort_registration:row,saved_at:savedTime(view.snapshot)})
          const group=groups.get(key)
          if(group.condition_order===index&&compareListingPrices(row,group.sort_registration)<0)group.sort_registration=row
          if(!group.condition_ids.includes(condition.id))group.condition_ids.push(condition.id)
          group.registrations.set(row.article_no,row)
        }
        const status=view.status==='ready'&&!matched.length?'no_matches':view.status
        return {complex_no:complexNo,name:view.complex.name,hidden:view.complex.hidden,status,message:statusMessage(status,view.snapshot,view.latest_attempt,view.complex.hidden),
          snapshot:view.snapshot,latest_attempt:view.latest_attempt,matched_count:new Set(matched.map(l=>l.group_key)).size}
      })
      const first=viewOf(complexes[0].complex_no),matched_count=complexes.reduce((sum,c)=>sum+c.matched_count,0)
      return {...condition,complex:first.complex,snapshot:first.snapshot,latest_attempt:first.latest_attempt,...conditionStatus(complexes,matched_count),matched_count,complexes}
    })
    const listings=[...groups.values()].sort((a,b)=>a.condition_order-b.condition_order||compareListingPrices(a.sort_registration,b.sort_registration)).map(({sort_registration,...group})=>{
      const registrations=[...group.registrations.values()].sort(compareListingPrices),lead=registrations[0]
      const sentDates=registrations.map(row=>sent.get(row.article_no)).filter(Boolean).sort()
      return {...lead,...group,registrations,brokerage_count:new Set(registrations.map(row=>row.brokerage_name)).size,
        supply_pyeong:pyeong(lead.supply_m2),article_nos:registrations.map(row=>row.article_no),
        naver_url:`https://fin.land.naver.com/articles/${lead.article_no}`,sent_at:sentDates.at(-1)??null}
    })
    return {status:'ready',conditions:states,listings}
  }
  function markSent(id,input) {
    return db.transaction(()=>{
      customers.getCustomer(id)
      if(!input || typeof input!=='object' || Array.isArray(input) || ['job_id','complex_no','group_key'].some(key=>typeof input[key]!=='string'||!input[key]))invalid('보낸 매물의 회차·단지·묶음이 필요합니다.')
      const {job_id,complex_no,group_key}=input
      const job=store.getJob(job_id)
      if(!job)throw new StoreError('snapshot_gone',409,'저장분이 정리됐어요. 다시 불러와 주세요.')
      const outcome=job.complexes.find(c=>c.complex_no===complex_no)
      const group=store.getListings(job_id,complex_no).filter(l=>l.group_key===group_key)
      if(!outcome || !['ok','partial'].includes(outcome.status)||!group.length)throw new StoreError('not_found',404,'저장된 매물 묶음을 찾을 수 없습니다.')
      const registrations=group.filter(row=>isCustomerTrade(row.trade_type))
      if(!registrations.length)invalid('기타 거래 유형 매물은 고객 안내 기록에 넣지 않습니다.')
      const day=customers.today()
      const existing=db.prepare("SELECT id FROM consultations WHERE customer_id=? AND date=? AND job_id=? AND complex_no=? AND group_key=? AND kind='sent'").get(id,day,job_id,complex_no,group_key)
      if(existing)return {consultation:customers.getConsultations(id).find(c=>c.id===existing.id),created:false}
      const complex=db.prepare('SELECT name FROM complexes WHERE complex_no=?').get(complex_no),lead=registrations[0]
      const snapshot={complex_no,complex_name:complex.name,trade_type:lead.trade_type,dong:lead.dong,floor:lead.floor,
        exclusive_m2:lead.exclusive_m2,exclusive_key:lead.exclusive_key,supply_m2:lead.supply_m2,supply_pyeong:pyeong(lead.supply_m2),naver_area_name:lead.naver_area_name,
        prices:registrations.map(row=>({article_no:row.article_no,trade_type:row.trade_type,price:row.price,deposit:row.deposit,rent:row.rent})),
        article_nos:registrations.map(row=>row.article_no),brokerage_names:[...new Set(registrations.map(row=>row.brokerage_name))],
        confirmed_at:registrations.map(row=>row.confirmed_at),job_id,saved_at:job.finished_at??job.created_at,registrations}
      const trade={A1:'매매',B1:'전세',B2:'월세'}[lead.trade_type]
      const price=priceLabel(lead)
      const row={id:randomUUID(),customer_id:id,kind:'sent',date:day,note:`${complex.name} ${lead.dong===null?'동 미확인':lead.dong+'동'} ${lead.floor===null?'층 미확인':lead.floor+'층'} ${trade} ${price} 안내`,
        snapshot:JSON.stringify(snapshot),job_id,complex_no,group_key,created_at:customers.timestamp()}
      db.prepare('INSERT INTO consultations(id,customer_id,kind,date,note,snapshot,job_id,complex_no,group_key,created_at) VALUES (@id,@customer_id,@kind,@date,@note,@snapshot,@job_id,@complex_no,@group_key,@created_at)').run(row)
      db.prepare('UPDATE customers SET updated_at=? WHERE id=?').run(customers.timestamp(),id)
      return {consultation:customers.getConsultations(id).find(c=>c.id===row.id),created:true}
    }).immediate()
  }
  // Counts an unsaved condition exactly like a saved one; writes nothing.
  function preview(input) {
    const state=forConditions([{id:'preview',...customers.previewCondition(input)}]).conditions[0]
    return {total:state.matched_count,complexes:state.complexes.map(c=>({complex_no:c.complex_no,name:c.name,status:c.status,message:c.message,matched_count:c.matched_count,saved_at:savedTime(c.snapshot)}))}
  }
  return {complexes,current,forConditions,markSent,preview}
}
