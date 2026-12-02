import {randomUUID} from 'node:crypto'
import {StoreError} from '../db.js'
import {matchesCondition,compareListingPrices,isCustomerTrade,decodeCondition} from './matching.js'
import {createCustomerListings} from './listings.js'
import {invalid,objectInput} from './validation.js'

const decode=row=>({...row,condition_ids:JSON.parse(row.condition_ids),article_nos:JSON.parse(row.article_nos),
  changes:JSON.parse(row.changes),snapshot:JSON.parse(row.snapshot),partial:Boolean(row.partial),existing_ads:Boolean(row.existing_ads)})
function isPriceDrop(row,change) {
  const fields=row.trade_type==='A1'?['price']:row.trade_type==='B1'?['deposit']:['deposit','rent']
  return fields.every(f=>change.after[f]<=change.before[f]) && fields.some(f=>change.after[f]<change.before[f])
}

export function createCustomerNews(customers) {
  const {db,store}=customers,listings=createCustomerListings(customers)
  function scan(jobId,complexNo) {
    return db.transaction(()=>{
      if(db.prepare('SELECT 1 FROM match_scans WHERE job_id=? AND complex_no=?').get(jobId,complexNo))return 0
      const job=store.getJob(jobId),outcome=job?.complexes.find(c=>c.complex_no===complexNo)
      if(!job?.finished_at || !outcome || outcome.status==='running')return 0
      const usable=outcome.status==='ok'||(outcome.status==='partial'&&outcome.received_count>0)
      const changes=usable?store.getChanges(jobId,complexNo):null
      let created=0
      if(changes?.baseline_job_id) {
        const current=store.getListings(jobId,complexNo),byArticle=new Map(current.map(row=>[row.article_no,row]))
        const added=new Set(changes.added),priceChanges=new Map(changes.price_changed.map(change=>[change.article_no,change]))
        const before=store.getListings(changes.baseline_job_id,complexNo),oldAds=new Set(before.map(row=>row.article_no))
        // complex_no is the first listed complex; matchesCondition makes the final call.
        const conditions=db.prepare(`SELECT cc.* FROM customer_conditions cc JOIN customers c ON c.id=cc.customer_id
          WHERE c.status='active' AND (cc.complex_no=? OR EXISTS(SELECT 1 FROM json_each(cc.complex_nos) j WHERE j.value=?))
          AND cc.created_at<? AND cc.updated_at<? ORDER BY cc.rowid`)
          .all(complexNo,complexNo,job.finished_at,job.finished_at).map(decodeCondition)
        const groups=new Map()
        for(const condition of conditions)for(const row of current) {
          if(!matchesCondition(row,condition))continue
          const change=priceChanges.get(row.article_no)
          const kind=added.has(row.article_no)?'new_ad':change&&isPriceDrop(row,change)?'price_drop':null
          if(!kind)continue
          const key=JSON.stringify([condition.customer_id,row.group_key,kind])
          if(!groups.has(key))groups.set(key,{customer_id:condition.customer_id,group_key:row.group_key,kind,condition_ids:new Set(),article_nos:new Set()})
          const group=groups.get(key);group.condition_ids.add(condition.id);group.article_nos.add(row.article_no)
        }
        const complex=db.prepare('SELECT name FROM complexes WHERE complex_no=?').get(complexNo)
        for(const group of groups.values()) {
          const registrations=current.filter(row=>row.group_key===group.group_key&&isCustomerTrade(row.trade_type))
          const partial=outcome.status==='partial',existing=registrations.some(row=>oldAds.has(row.article_no))
          const articleNos=[...group.article_nos]
          const lead=articleNos.map(no=>byArticle.get(no)).sort(compareListingPrices)[0]
          const message=[group.kind==='new_ad'?`새 광고 ${articleNos.length}건 · 새로 보인 광고 — 기존 광고가 다시 올라온 것일 수 있어요`:`가격 인하 ${articleNos.length}건`,
            group.kind==='new_ad'&&existing?'같은 묶음에 기존 광고 있음':null,partial?'부분 수집 회차':null].filter(Boolean).join(' · ')
          const snapshot={...lead,job_id:jobId,complex_no:complexNo,complex_name:complex.name,group_key:group.group_key,
            saved_at:job.finished_at,registrations,article_nos:registrations.map(row=>row.article_no)}
          const event={id:randomUUID(),customer_id:group.customer_id,job_id:jobId,complex_no:complexNo,group_key:group.group_key,
            baseline_job_id:changes.baseline_job_id,kind:group.kind,condition_ids:JSON.stringify([...group.condition_ids]),article_nos:JSON.stringify(articleNos),
            changes:JSON.stringify(articleNos.filter(no=>priceChanges.has(no)).map(no=>priceChanges.get(no))),
            partial:Number(partial),existing_ads:Number(existing),message,snapshot:JSON.stringify(snapshot),created_at:customers.timestamp()}
          const fields=Object.keys(event)
          created+=db.prepare(`INSERT OR IGNORE INTO match_events(${fields.join(',')}) VALUES (${fields.map(f=>'@'+f).join(',')})`).run(event).changes
        }
      }
      const status=!usable?'skipped':changes.baseline_job_id?'compared':'no_baseline'
      const message=status==='no_baseline'?'비교 기준 회차 없음 — 다음 완료 수집부터 비교해요':status==='skipped'?'비교할 수 없는 수집 결과예요.':outcome.status==='partial'?'부분 수집 회차':'비교 완료'
      db.prepare('INSERT INTO match_scans(job_id,complex_no,baseline_job_id,status,message,finished_at,scanned_at) VALUES (?,?,?,?,?,?,?)')
        .run(jobId,complexNo,changes?.baseline_job_id??null,status,message,job.finished_at,customers.timestamp())
      return created
    }).immediate()
  }
  function catchUp() {
    const pending=db.prepare(`SELECT jc.job_id,jc.complex_no FROM job_complexes jc JOIN jobs j ON j.id=jc.job_id
      LEFT JOIN match_scans s ON s.job_id=jc.job_id AND s.complex_no=jc.complex_no
      WHERE j.finished_at IS NOT NULL AND jc.status!='running' AND s.job_id IS NULL ORDER BY j.rowid,jc.rowid`).all()
    let created=0,failed=0
    for(const {job_id,complex_no} of pending) {
      try{created+=scan(job_id,complex_no)}
      catch(error){failed++;console.error('Customer news comparison failed',job_id,complex_no,error.message)}
    }
    return {created,failed}
  }
  function scans(customerId) {
    return db.prepare(`SELECT s.* FROM match_scans s WHERE (? IS NULL OR s.complex_no IN
      (SELECT complex_no FROM customer_conditions WHERE customer_id=?
       UNION SELECT j.value FROM customer_conditions cc,json_each(cc.complex_nos) j WHERE cc.customer_id=?)) ORDER BY s.finished_at DESC,s.rowid DESC`)
      .all(customerId??null,customerId??null,customerId??null)
  }
  function list({customer_id,status='all'}={}) {
    if(customer_id!==undefined) {
      if(typeof customer_id!=='string'||!customer_id)invalid('고객을 골라 주세요.')
      customers.getCustomer(customer_id)
    }
    if(!['all','new','seen','sent'].includes(status))invalid('소식 상태가 올바르지 않습니다.')
    catchUp()
    const news=db.prepare(`SELECT e.* FROM match_events e JOIN customers c ON c.id=e.customer_id
      WHERE (? IS NOT NULL OR c.status='active') AND (? IS NULL OR e.customer_id=?) AND (?='all' OR e.status=?)
      ORDER BY e.created_at DESC,e.rowid DESC`).all(customer_id??null,customer_id??null,customer_id??null,status,status).map(decode)
    return {news,scans:scans(customer_id)}
  }
  function handle(id,input) {
    objectInput(input,['status'])
    if(!['seen','sent'].includes(input.status))invalid('확인함 또는 보냈음을 골라 주세요.')
    return db.transaction(()=>{
      const row=db.prepare('SELECT * FROM match_events WHERE id=?').get(id)
      if(!row)throw new StoreError('not_found',404,'소식을 찾을 수 없습니다.')
      if(row.status!=='new')return {news:decode(row)}
      let consultationId=null
      if(input.status==='sent')consultationId=listings.markSent(row.customer_id,row).consultation.id
      db.prepare('UPDATE match_events SET status=?,handled_at=?,consultation_id=? WHERE id=?')
        .run(input.status,customers.timestamp(),consultationId,id)
      return {news:decode(db.prepare('SELECT * FROM match_events WHERE id=?').get(id))}
    }).immediate()
  }
  function home() {
    catchUp()
    const base=customers.home(),day=base.today
    const counts=new Map(db.prepare(`SELECT customer_id,kind,COUNT(*) n FROM match_events WHERE status='new' GROUP BY customer_id,kind`).all()
      .map(row=>[`${row.customer_id}:${row.kind}`,row.n]))
    const due=customers.list({status:'active'}).map(c=>{
      const contact_due=Boolean(c.next_contact_date&&c.next_contact_date<=day)
      const new_ad=counts.get(`${c.id}:new_ad`)??0,price_drop=counts.get(`${c.id}:price_drop`)??0
      const days_overdue=contact_due?Math.round((Date.parse(day)-Date.parse(c.next_contact_date))/86400000):null
      const reason=[contact_due?(days_overdue?`연락일 ${days_overdue}일 지남`:'오늘 연락'):null,new_ad?`새 광고 ${new_ad}`:null,price_drop?`가격 인하 ${price_drop}`:null].filter(Boolean).join(' · ')
      return {...c,days_overdue,reasons:{contact_due,new_ad,price_drop},reason,news_count:new_ad+price_drop}
    }).filter(c=>c.reasons.contact_due||c.news_count)
    due.sort((a,b)=>Number(b.reasons.contact_due)-Number(a.reasons.contact_due)||(a.reasons.contact_due?a.next_contact_date.localeCompare(b.next_contact_date):0)||a.alias.localeCompare(b.alias,'ko'))
    return {...base,counts:{...base.counts,news_customers:due.filter(c=>c.news_count>0).length},due,news_scans:scans()}
  }
  return {scan,catchUp,list,handle,home}
}
