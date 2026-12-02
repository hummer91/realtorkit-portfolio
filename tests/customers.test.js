import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtempSync,writeFileSync,mkdirSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {createApp} from '../server/app.js'
import {openStore} from '../server/db.js'
import {hashPassword} from '../server/auth/password.js'

const authConfig={adminId:'customer-test',passwordHash:hashPassword('fixture-password'),sessionSecret:'customer-test-session-secret-long-enough'}
const rows=JSON.parse(readFileSync(new URL('./fixtures/customers/listings.json',import.meta.url)))
const complexes=[{complex_no:'900101',name:'저장 단지'},{complex_no:'900102',name:'실패 단지'},{complex_no:'333',name:'추가 단지'}]

// 보호: 기타 저장이 가능해져도 고객 안내 기록에 undefined 거래 이름이나 기타 등록이 들어가면 안 된다.
test('markSent rejects pure other groups without writing a consultation',async t=>{
 const {store,create,api}=await setup(t),customer=await create({alias:'기타 제외'})
 const other={...rows[0],article_no:'9901',group_key:'9901',trade_type:'B3'}
 // Isolate markSent from the old listings CHECK in the RED run.
 store.db.pragma('ignore_check_constraints = ON')
 const job=snapshot(store,{fixtureRows:[other],total:1,received:1})
 store.db.pragma('ignore_check_constraints = OFF')
 const before=store.db.prepare('SELECT * FROM customers WHERE id=?').get(customer.id)
 const result=await api('POST',`/api/customers/${customer.id}/sent`,{job_id:job,complex_no:'900101',group_key:'9901'})
 assert.equal(result.status,400)
 assert.equal(result.data.error.message,'기타 거래 유형 매물은 고객 안내 기록에 넣지 않습니다.')
 assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n,0)
 assert.deepEqual(store.db.prepare('SELECT * FROM customers WHERE id=?').get(customer.id),before)
})

test('mixed groups keep normal sent notes and snapshots regardless of registration order',async t=>{
 const {store,create,api}=await setup(t),customer=await create({alias:'혼합 안내'})
 for(const trade_type of ['A1','B1','B2'])for(const otherFirst of [false,true]){
  const normal={...rows.find(row=>row.trade_type===trade_type),group_key:'9901'}
  const other={...normal,article_no:'9901',trade_type:'B3',price:9999999,deposit:8888888,rent:7777777,brokerage_name:'기타 중개사',confirmed_at:'2026-11-18'}
  const job=snapshot(store,{fixtureRows:otherFirst?[other,normal]:[normal,other],total:1,received:1})
  const payload={job_id:job,complex_no:'900101',group_key:'9901'}
  const result=await api('POST',`/api/customers/${customer.id}/sent`,payload)
  assert.equal(result.status,201)
  const consultation=result.data.consultation,saved=consultation.snapshot
  assert.equal(saved.trade_type,trade_type)
  assert.deepEqual(saved.article_nos,[normal.article_no])
  assert.deepEqual(saved.prices,[{article_no:normal.article_no,trade_type,price:normal.price,deposit:normal.deposit,rent:normal.rent}])
  assert.deepEqual(saved.brokerage_names,[normal.brokerage_name]);assert.deepEqual(saved.confirmed_at,[normal.confirmed_at])
  assert.deepEqual(saved.registrations.map(row=>row.article_no),[normal.article_no])
  assert.ok(saved.registrations.every(row=>row.trade_type===trade_type))
  assert.doesNotMatch(consultation.note,/기타|undefined/)
  const again=await api('POST',`/api/customers/${customer.id}/sent`,payload)
  assert.equal(again.status,200);assert.deepEqual(again.data.consultation,consultation)
 }
})

test('other trades stay out of customer listings and market and cannot be conditions or properties',async t=>{
 const {store,create,api}=await setup(t)
 const customer=await create({alias:'세 유형'})
 for(const trade_type of ['A1','B1','B2'])assert.equal((await api('POST',`/api/customers/${customer.id}/conditions`,{complex_no:'900101',trade_type})).status,201)
 const {matchesCondition}=await import('../server/customers/matching.js')
 for(const trade_type of ['A1','B1','B2'])for(const other of ['B3','C1','AB_12'])assert.equal(matchesCondition({...rows[0],trade_type:other},{complex_no:'900101',trade_type,exclusive_keys:[]}),false)
 snapshot(store,{fixtureRows:[...rows,{...rows[0],article_no:'9901',trade_type:'B3',price:1}]})
 const listing=await api('GET',`/api/customers/${customer.id}/listings`)
 assert.equal(listing.status,200);assert.deepEqual(listing.data.listings.map(l=>l.trade_type).sort(),['A1','A1','B1','B2','B2'])
 assert.ok(listing.data.listings.every(l=>l.registrations.every(row=>row.trade_type!=='B3')))
 for(const trade_type of ['B3','C1','AB_12']){
  for(const route of ['conditions','properties'])assert.equal((await api('POST',`/api/customers/${customer.id}/${route}`,{complex_no:'900101',trade_type})).status,400)
 }
 for(const trade_type of ['A1','B1','B2']){
  const created=await api('POST',`/api/customers/${customer.id}/properties`,{complex_no:'900101',trade_type})
  assert.equal(created.status,201)
  const market=await api('GET',`/api/customers/${customer.id}/properties/${created.data.property.id}/market`)
  assert.equal(market.status,200);assert.ok(market.data.listings.length)
  assert.ok(market.data.listings.every(l=>l.trade_type===trade_type))
  assert.ok(market.data.listings.every(l=>l.registrations.every(row=>row.trade_type===trade_type)))
 }
 for(const table of ['customer_conditions','customer_properties']){
  const id=store.db.prepare(`SELECT id FROM ${table} LIMIT 1`).get().id
  assert.throws(()=>store.db.prepare(`UPDATE ${table} SET trade_type='B3' WHERE id=?`).run(id),/CHECK constraint failed/)
 }
})
async function setup(t,{filename=':memory:',clock='2026-10-24T03:00:00Z'}={}) {
  const dir=mkdtempSync(path.join(tmpdir(),'customers-'))
  mkdirSync(path.join(dir,'customer'));writeFileSync(path.join(dir,'customer/index.html'),'<html><body>customer fixture entry</body></html>')
  writeFileSync(path.join(dir,'index.html'),'<html><body>existing fixture entry</body></html>')
  let time=new Date(clock)
  const store=openStore({maxGroups:300,filename,complexes,now:()=>time})
  const server=createApp({store,authConfig,distDir:dir,now:()=>time}).listen(0,'127.0.0.1');await once(server,'listening')
  t.after(async()=>{await new Promise(r=>server.close(r));if(store.db.open)store.close();rmSync(dir,{recursive:true,force:true})})
  const base=`http://127.0.0.1:${server.address().port}`
  const request=async(method,url,body,cookie,headers={})=>{
    const response=await fetch(base+url,{method,redirect:'manual',headers:{'content-type':'application/json',...(cookie?{cookie}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})})
    const text=await response.text();let data;try{data=JSON.parse(text)}catch{data=text}return {status:response.status,data,headers:response.headers}
  }
  const login=await request('POST','/api/login',{id:'customer-test',password:'fixture-password'})
  assert.equal(login.status,200)
  const cookie=login.headers.get('set-cookie').split(';')[0]
  const api=(method,url,body)=>request(method,url,body,cookie)
  const create=async data=>{const res=await api('POST','/api/customers',data);assert.equal(res.status,201,JSON.stringify(res.data));return res.data.customer}
  return {store,api,request,cookie,create,setTime:value=>{time=new Date(value)}}
}
function snapshot(store,{status='ok',fixtureRows=rows,total=4,received=4}={}) {
  const job=store.createJob()
  store.db.prepare('UPDATE jobs SET status=?,finished_at=?,token_hash=NULL WHERE id=?').run(status,'2026-10-24T02:30:00.000Z',job.id)
  store.db.prepare('UPDATE job_complexes SET status=?,total_count=?,received_count=? WHERE job_id=? AND complex_no=?').run(status,total,received,job.id,'900101')
  store.db.prepare("UPDATE job_complexes SET status='error',message='fixture timeout' WHERE job_id=? AND complex_no='900102'").run(job.id)
  store.db.prepare("DELETE FROM job_complexes WHERE job_id=? AND complex_no='333'").run(job.id)
  const fields=Object.keys(rows[0]);const insert=store.db.prepare(`INSERT INTO listings(job_id,${fields.join(',')}) VALUES (?,${fields.map(()=>'?').join(',')})`)
  for(const row of fixtureRows)insert.run(job.id,...fields.map(k=>row[k]))
  return job.id
}

test('first contact date survives create, detail, list and partial updates; unknown dates stay null',async t=>{
  const {create,api}=await setup(t,{clock:'2026-11-18T03:00:00Z'})
  for(const [input,expected] of [[{first_contact_date:'2026-03-02'},'2026-03-02'],[{},null],[{first_contact_date:''},null],[{first_contact_date:null},null]]) {
    const c=await create({alias:'첫 연락 고객',next_contact_date:'2026-11-18',...input})
    assert.equal(c.first_contact_date,expected)
    assert.equal((await api('GET',`/api/customers/${c.id}`)).data.customer.first_contact_date,expected)
    assert.equal((await api('GET','/api/customers')).data.customers.find(row=>row.id===c.id).first_contact_date,expected)
    assert.equal((await api('GET','/api/customer/home')).data.due.find(row=>row.id===c.id).first_contact_date,expected)
  }
  const c=await create({alias:'날짜 수정',first_contact_date:'2026-03-02'})
  for(const [input,expected] of [[{first_contact_date:'2025-11-03'},'2025-11-03'],[{note:'날짜는 유지'},'2025-11-03'],[{first_contact_date:null},null],[{first_contact_date:'2026-11-18'},'2026-11-18'],[{first_contact_date:''},null]]) {
    const result=await api('PATCH',`/api/customers/${c.id}`,input)
    assert.equal(result.status,200);assert.equal(result.data.customer.first_contact_date,expected)
    assert.equal((await api('GET',`/api/customers/${c.id}`)).data.customer.first_contact_date,expected)
    assert.equal((await api('GET','/api/customers')).data.customers.find(row=>row.id===c.id).first_contact_date,expected)
  }
})

test('first contact date rejects future and malformed dates atomically using the Korean midnight boundary',async t=>{
  const {create,api,setTime}=await setup(t,{clock:'2026-11-18T14:59:59Z'})
  const c=await create({alias:'자정 경계',first_contact_date:'2026-11-18'})
  for(const value of ['2026-11-19','2026-02-30','20261118','2026-2-01',12,true,{}]) {
    for(const [method,url,body] of [['POST','/api/customers',{alias:'거절 대상',first_contact_date:value}],['PATCH',`/api/customers/${c.id}`,{note:'거절된 변경',first_contact_date:value}]]) {
      const result=await api(method,url,body)
      assert.equal(result.status,400,JSON.stringify(value))
      assert.match(result.data.error.message,/최초 연락일/)
      if(value==='2026-11-19')assert.equal(result.data.error.message,'최초 연락일은 미래로 남길 수 없습니다.')
    }
  }
  const unchanged=(await api('GET',`/api/customers/${c.id}`)).data.customer
  assert.equal(unchanged.first_contact_date,'2026-11-18');assert.equal(unchanged.note,'')
  assert.equal((await api('GET','/api/customers')).data.customers.length,1)
  setTime('2026-11-18T15:00:00Z')
  assert.equal((await api('GET','/api/customer/home')).data.today,'2026-11-19')
  const updated=await api('PATCH',`/api/customers/${c.id}`,{first_contact_date:'2026-11-19'})
  assert.equal(updated.status,200);assert.equal(updated.data.customer.first_contact_date,'2026-11-19')
  assert.equal((await create({alias:'한국 오늘',first_contact_date:'2026-11-19'})).first_contact_date,'2026-11-19')
  for(const [method,url,body] of [['POST','/api/customers',{alias:'내일',first_contact_date:'2026-11-20'}],['PATCH',`/api/customers/${c.id}`,{first_contact_date:'2026-11-20'}]]) {
    const result=await api(method,url,body)
    assert.equal(result.status,400);assert.equal(result.data.error.message,'최초 연락일은 미래로 남길 수 없습니다.')
  }
  assert.equal((await create({alias:'윤년',first_contact_date:'2024-02-29'})).first_contact_date,'2024-02-29')
})

test('appointment date notes persist through customer create, patch and consultation APIs',async t=>{
  const {create,api}=await setup(t)
  const first='2026-10-24 10:00 방문 약속',second='2026.10.24 10시 통화'
  const c=await create({alias:first,note:first})
  const patched=await api('PATCH',`/api/customers/${c.id}`,{alias:second,note:second})
  assert.equal(patched.status,200)
  const record=await api('POST',`/api/customers/${c.id}/consultations`,{note:first})
  assert.equal(record.status,201)
  const detail=(await api('GET',`/api/customers/${c.id}`)).data.customer
  assert.equal(detail.alias,second);assert.equal(detail.note,second);assert.equal(detail.consultations[0].note,first)
})

test('customer supply pyeong uses the listing-screen floor for area chips, matches and sent copies',async t=>{
  const {store,create,api}=await setup(t)
  const jobId=snapshot(store,{fixtureRows:[{...rows[0],supply_m2:111.6}],total:1,received:1})
  const c=await create({alias:'면적 일치',conditions:[{complex_no:'900101',trade_type:'A1'}]})
  const area=(await api('GET','/api/customer/complexes')).data.complexes.find(v=>v.complex_no==='900101').areas[0]
  assert.deepEqual(area.supply_pyeong,[33]);assert.equal(area.label,'전용 84㎡ · 공급 33평 · 112A')
  const listing=(await api('GET',`/api/customers/${c.id}/listings`)).data.listings[0]
  assert.equal(listing.supply_pyeong,33);assert.equal(listing.supply_m2,111.6)
  const sent=await api('POST',`/api/customers/${c.id}/sent`,{job_id:jobId,complex_no:'900101',group_key:'1001'})
  assert.equal(sent.status,201);assert.equal(sent.data.consultation.snapshot.supply_pyeong,33)
  assert.equal((await api('GET',`/api/customers/${c.id}`)).data.customer.consultations[0].snapshot.supply_pyeong,33)
})

test('customer Naver links use the same article URL as the listing screen',async t=>{
  const {store,create,api}=await setup(t)
  snapshot(store)
  const c=await create({alias:'광고 링크',conditions:[{complex_no:'900101',trade_type:'A1'}]})
  const listings=(await api('GET',`/api/customers/${c.id}/listings`)).data.listings
  assert.equal(listings.find(v=>v.group_key==='1001').naver_url,'https://fin.land.naver.com/articles/1001')
  assert.equal(listings.find(v=>v.group_key==='2001').naver_url,'https://fin.land.naver.com/articles/2001')
})

test('alias-only registration is persistent, trims alias, warns duplicates and defaults active',async t=>{
  const {create,api}=await setup(t)
  const customer=await create({alias:'  서초 전세  '})
  assert.equal(customer.alias,'서초 전세');assert.equal(customer.status,'active');assert.equal(customer.next_contact_date,null)
  assert.deepEqual(customer.conditions,[]);assert.deepEqual(customer.consultations,[])
  const duplicate=await api('POST','/api/customers',{alias:'서초 전세'});assert.equal(duplicate.status,201);assert.equal(duplicate.data.duplicate_alias,true)
  const detail=await api('GET',`/api/customers/${customer.id}`);assert.equal(detail.data.customer.alias,'서초 전세')
})

test('customer validation rejects phone shapes, invalid fields, dates and unsupported writes without persisting',async t=>{
  const {create,api}=await setup(t)
  for(const input of [{alias:''},{alias:'가'.repeat(41)},{alias:23},{alias:'A',kind:'unknown'},{alias:'A',status:'deleted'},{alias:'A',status:null},{alias:'A',note:'가'.repeat(201)},
    {alias:'010-1234-5678'},{alias:'A',note:'02 123 4567로 연락'},{alias:'+82 10 1234 5678'},{alias:'A',next_contact_date:'2026-02-30'},{alias:'A',next_contact_date:'2026-2-01'},{alias:'A',phone:'123'},
    {alias:'A',note:'0507-1234-5678'},{alias:'0505 123 4567'},{alias:'+82 507 1234 5678'},{alias:'050-1234-5678'},{alias:'A',note:'+82 50 1234 5678'}]) {
    const res=await api('POST','/api/customers',input);assert.equal(res.status,400,JSON.stringify(input));assert.ok(res.data.error.code)
  }
  assert.equal((await api('GET','/api/customers?status=all')).data.customers.length,0)
  const customer=await create({alias:'고객'})
  assert.equal((await api('PATCH',`/api/customers/${customer.id}`,{note:'01012345678'})).status,400)
  assert.equal((await api('DELETE',`/api/customers/${customer.id}`)).status,404)
})

test('create with optional condition is atomic; conditions validate trade fields, bounds and ten-condition limit',async t=>{
  const {create,api,store}=await setup(t)
  const bad=await api('POST','/api/customers',{alias:'롤백',conditions:[{complex_no:'missing',trade_type:'A1'}]});assert.equal(bad.status,400)
  assert.equal((await api('GET','/api/customers?status=all')).data.customers.length,0)
  const c=await create({alias:'매수',kind:'buyer',conditions:[{complex_no:'900101',trade_type:'A1',exclusive_keys:[84],price_min:285000,price_max:290000}]})
  assert.equal(c.conditions[0].price_min,285000)
  for(const condition of [{complex_no:'900101',trade_type:'A1',rent_min:0},{complex_no:'900101',trade_type:'B1',price_max:100},
    {complex_no:'900101',trade_type:'B2',price_max:1},{complex_no:'900101',trade_type:'A1',price_min:-1},{complex_no:'900101',trade_type:'A1',price_max:10000001},
    {complex_no:'900101',trade_type:'A1',price_min:2,price_max:1},{complex_no:'900101',trade_type:'A1',price_min:1.5},
    {complex_no:'900101',trade_type:'A1',exclusive_keys:[84.9]},{complex_no:'900101',trade_type:'invalid'},{complex_no:'900101'}])assert.equal((await api('POST',`/api/customers/${c.id}/conditions`,condition)).status,400,JSON.stringify(condition))
  for(let n=1;n<10;n++)assert.equal((await api('POST',`/api/customers/${c.id}/conditions`,{complex_no:'900101',trade_type:'B2',deposit_max:10000,rent_max:300})).status,201)
  assert.equal((await api('POST',`/api/customers/${c.id}/conditions`,{complex_no:'900101',trade_type:'A1'})).status,409)
  const cid=c.conditions[0].id
  assert.equal((await api('PATCH',`/api/customers/${c.id}/conditions/${cid}`,{price_min:280000})).status,200)
  assert.equal((await api('PATCH',`/api/customers/${c.id}/conditions/${cid}`,{trade_type:'B1',price_max:200000})).status,400)
  store.hideComplex('900101')
  assert.equal((await api('GET',`/api/customers/${c.id}`)).data.customer.conditions.length,10)
  assert.equal((await api('PATCH',`/api/customers/${c.id}/conditions/${cid}`,{price_min:270000})).status,200)
  await api('DELETE',`/api/customers/${c.id}/conditions/${cid}`)
  assert.equal((await api('GET',`/api/customers/${c.id}`)).data.customer.conditions.length,9)
})

test('home uses Korean midnight, overdue ordering and seven-day upcoming; inactive, unset and later contacts excluded',async t=>{
  const {create,api,setTime}=await setup(t,{clock:'2026-10-23T14:59:59Z'})
  await create({alias:'오늘',next_contact_date:'2026-10-23'})
  await create({alias:'오래',next_contact_date:'2026-10-20'})
  await create({alias:'내일',next_contact_date:'2026-10-24'})
  await create({alias:'7일',next_contact_date:'2026-10-30'})
  await create({alias:'8일',next_contact_date:'2026-10-31'})
  await create({alias:'없음'})
  await create({alias:'보류',status:'paused',next_contact_date:'2026-10-20'})
  await create({alias:'종료',status:'closed',next_contact_date:'2026-10-20'})
  let home=(await api('GET','/api/customer/home')).data
  assert.equal(home.today,'2026-10-23');assert.deepEqual(home.counts,{overdue:1,today:1,active:6,news_customers:0})
  assert.deepEqual(home.due.map(c=>c.alias),['오래','오늘']);assert.equal(home.due[0].days_overdue,3)
  assert.deepEqual(home.upcoming.map(c=>c.alias),['내일','7일'])
  setTime('2026-10-23T15:00:00Z');home=(await api('GET','/api/customer/home')).data
  assert.equal(home.today,'2026-10-24');assert.deepEqual(home.due.map(c=>c.alias),['오래','오늘','내일'])
  assert.deepEqual(home.upcoming.map(c=>c.alias),['7일','8일'])
})

test('list filters alias substrings/status, sorts unset contacts last and newest modification breaks ties',async t=>{
  const {create,api,setTime}=await setup(t)
  const a=await create({alias:'강남 A',next_contact_date:'2026-10-25'})
  const b=await create({alias:'강남 B',next_contact_date:'2026-10-25'})
  await create({alias:'연락 없음'});await create({alias:'보류',status:'paused'})
  setTime('2026-10-24T03:00:01Z');await api('PATCH',`/api/customers/${a.id}`,{note:'수정'})
  assert.deepEqual((await api('GET','/api/customers?q=강남')).data.customers.map(c=>c.id),[a.id,b.id])
  assert.equal((await api('GET','/api/customers')).data.customers.at(-1).alias,'연락 없음')
  assert.equal((await api('GET','/api/customers?status=paused')).data.customers[0].alias,'보류')
  assert.equal((await api('GET','/api/customers?status=all')).data.customers.length,4)
  assert.equal((await api('GET','/api/customers?q=%25')).data.customers.length,0)
})

test('consultations enforce date/note, update contact, default cleared contact and deletion never rolls it back',async t=>{
  const {create,api}=await setup(t)
  const c=await create({alias:'상담',next_contact_date:'2026-10-23'})
  for(const input of [{note:''},{note:'메모',date:'2026-10-25'},{note:'메모',date:'2026-02-29'},{note:'010 1234 5678'},{note:'0507.1234.5678'},{note:'가'.repeat(201)}])assert.equal((await api('POST',`/api/customers/${c.id}/consultations`,input)).status,400)
  const save=await api('POST',`/api/customers/${c.id}/consultations`,{note:'통화 완료',date:'2026-10-23',next_contact_date:'2026-11-01'})
  assert.equal(save.status,201);assert.equal(save.data.consultation.date,'2026-10-23')
  assert.equal((await api('GET',`/api/customers/${c.id}`)).data.customer.next_contact_date,'2026-11-01')
  await api('DELETE',`/api/customers/${c.id}/consultations/${save.data.consultation.id}`)
  assert.equal((await api('GET',`/api/customers/${c.id}`)).data.customer.next_contact_date,'2026-11-01')
  await api('POST',`/api/customers/${c.id}/consultations`,{note:'일정 없음'})
  const detail=(await api('GET',`/api/customers/${c.id}`)).data.customer
  assert.equal(detail.next_contact_date,null);assert.equal(detail.consultations.length,1)
  assert.equal((await api('GET','/api/customer/home')).data.due.length,0)
  await api('PATCH',`/api/customers/${c.id}`,{next_contact_date:'2026-10-24',status:'paused'})
  assert.equal((await api('GET','/api/customer/home')).data.due.length,0)
})

test('nested condition/consultation operations cannot alter another customer records',async t=>{
  const {create,api}=await setup(t)
  const a=await create({alias:'A',conditions:[{complex_no:'900101',trade_type:'A1'}]}),b=await create({alias:'B'})
  const note=await api('POST',`/api/customers/${a.id}/consultations`,{note:'기록'})
  for(const method of ['PATCH','DELETE'])assert.equal((await api(method,`/api/customers/${b.id}/conditions/${a.conditions[0].id}`,method==='PATCH'?{price_max:10}:undefined)).status,404)
  assert.equal((await api('DELETE',`/api/customers/${b.id}/consultations/${note.data.consultation.id}`)).status,404)
})

test('current listings match each row, deduplicate groups across conditions and sort by condition then lowest matching price',async t=>{
  const {store,create,api}=await setup(t);snapshot(store)
  const c=await create({alias:'매칭',conditions:[{complex_no:'900101',trade_type:'A1',exclusive_keys:[84],price_max:285000}]})
  const second=await api('POST',`/api/customers/${c.id}/conditions`,{complex_no:'900101',trade_type:'A1',price_max:300000})
  let result=(await api('GET',`/api/customers/${c.id}/listings`)).data
  assert.deepEqual(result.listings.map(l=>l.group_key),['1001','2001'])
  assert.deepEqual(result.listings[0].condition_ids,[c.conditions[0].id,second.data.condition.id])
  assert.equal(result.listings[0].registrations.length,2);assert.equal(result.listings[0].brokerage_count,2)
  const rent=await create({alias:'월세',conditions:[{complex_no:'900101',trade_type:'B2',deposit_max:10000,rent_max:300}]})
  result=(await api('GET',`/api/customers/${rent.id}/listings`)).data;assert.deepEqual(result.listings.map(l=>l.group_key),['4001'])
  await api('PATCH',`/api/customers/${rent.id}/conditions/${rent.conditions[0].id}`,{rent_max:299})
  assert.equal((await api('GET',`/api/customers/${rent.id}/listings`)).data.listings.length,0)
})

test('listings expose no conditions, uncollected, failed, partial, stale and no matches with saved timestamps',async t=>{
  const {store,create,api}=await setup(t)
  const c=await create({alias:'상태'});assert.equal((await api('GET',`/api/customers/${c.id}/listings`)).data.status,'no_conditions')
  const add=async no=>(await api('POST',`/api/customers/${c.id}/conditions`,{complex_no:no,trade_type:'A1'})).data.condition
  const first=await add('900101');assert.equal((await api('GET',`/api/customers/${c.id}/listings`)).data.conditions[0].status,'not_collected')
  const job=snapshot(store,{status:'partial',total:9,received:4})
  await add('900102');await add('333')
  let data=(await api('GET',`/api/customers/${c.id}/listings`)).data
  assert.deepEqual(data.conditions.map(c=>c.status),['partial','collection_failed','not_collected'])
  assert.equal(data.conditions[0].snapshot.total_count,9);assert.equal(data.conditions[0].snapshot.received_count,4)
  assert.equal(data.conditions[0].snapshot.finished_at,'2026-10-24T02:30:00.000Z')
  const next=store.createJob();store.ingest(next.id,next.token,{complexes:[{complex_no:'900101',status:'blocked',http_status:429,message:'fixture block'}]})
  data=(await api('GET',`/api/customers/${c.id}/listings`)).data;assert.equal(data.conditions[0].status,'stale');assert.equal(data.conditions[0].snapshot.id,job)
  store.hideComplex('900101')
  assert.equal((await api('GET',`/api/customers/${c.id}/listings`)).data.conditions[0].complex.hidden,true)
  assert.equal((await api('POST',`/api/customers/${c.id}/conditions`,{complex_no:'900101',trade_type:'A1'})).status,400)
  store.db.prepare('UPDATE complexes SET hidden_at=NULL WHERE complex_no=?').run('900101')
  snapshot(store,{fixtureRows:[],total:0,received:0})
  data=(await api('GET',`/api/customers/${c.id}/listings`)).data;assert.equal(data.conditions.find(x=>x.id===first.id).status,'no_matches')
})

test('complex choices expose only visible complexes, collection state and area chips from current saved rows',async t=>{
  const {store,api}=await setup(t);snapshot(store)
  const data=(await api('GET','/api/customer/complexes')).data
  assert.deepEqual(data.complexes.map(c=>c.status),['ready','collection_failed','not_collected'])
  const area=data.complexes[0].areas.find(a=>a.exclusive_key===84)
  assert.deepEqual(area.supply_pyeong,[33,34]);assert.deepEqual(area.naver_area_names,['112A','112B'])
  store.hideComplex('900101');assert.equal((await api('GET','/api/customer/complexes')).data.complexes.length,2)
})

test('sent rereads server rows, stores an immutable snapshot, deduplicates per day and survives prune',async t=>{
  const {store,api,create,setTime}=await setup(t);const jobId=snapshot(store)
  const c=await create({alias:'안내',next_contact_date:'2026-11-01'})
  const payload={job_id:jobId,complex_no:'900101',group_key:'1001',snapshot:{price:1,complex_name:'위조'}}
  const first=await api('POST',`/api/customers/${c.id}/sent`,payload);assert.equal(first.status,201)
  const sent=first.data.consultation;assert.equal(sent.kind,'sent');assert.equal(sent.snapshot.complex_name,'저장 단지')
  assert.deepEqual(sent.snapshot.registrations.map(l=>l.price),[285000,290000]);assert.deepEqual(sent.snapshot.article_nos,['1001','1002'])
  assert.ok(sent.note.includes('112'));assert.equal(sent.date,'2026-10-24')
  const again=await api('POST',`/api/customers/${c.id}/sent`,payload);assert.equal(again.data.consultation.id,sent.id)
  assert.equal((await api('GET',`/api/customers/${c.id}`)).data.customer.next_contact_date,'2026-11-01')
  await api('POST',`/api/customers/${c.id}/conditions`,{complex_no:'900101',trade_type:'A1'})
  assert.equal((await api('GET',`/api/customers/${c.id}/listings`)).data.listings[1].sent_at,'2026-10-24')
  setTime('2027-02-01T00:00:00Z');assert.equal(store.prune(),1)
  const detail=(await api('GET',`/api/customers/${c.id}`)).data.customer
  assert.equal(detail.conditions.length,1);assert.equal(detail.consultations.length,1);assert.deepEqual(detail.consultations[0].snapshot,sent.snapshot)
  const gone=await api('POST',`/api/customers/${c.id}/sent`,payload);assert.equal(gone.status,409);assert.equal(gone.data.error.code,'snapshot_gone')
})

test('customer records remain after file database restart and login again',async t=>{
  const dir=mkdtempSync(path.join(tmpdir(),'customers-file-'));t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const filename=path.join(dir,'customer.sqlite')
  const a=await setup(t,{filename});const c=await a.create({alias:'유지',conditions:[{complex_no:'900101',trade_type:'B1'}]})
  await a.api('POST',`/api/customers/${c.id}/consultations`,{note:'재시작 전'})
  a.store.close()
  const b=await setup(t,{filename})
  const detail=(await b.api('GET',`/api/customers/${c.id}`)).data.customer
  assert.equal(detail.alias,'유지');assert.equal(detail.conditions.length,1);assert.equal(detail.consultations[0].note,'재시작 전')
})

test('all customer APIs require sessions and every mutation rejects foreign origins',async t=>{
  const {request,api,cookie,create}=await setup(t);const c=await create({alias:'보호'})
  for(const route of ['/api/customer/home','/api/customer/complexes','/api/customers',`/api/customers/${c.id}`,`/api/customers/${c.id}/listings`])assert.equal((await request('GET',route)).status,401,route)
  for(const [method,url,body] of [['POST','/api/customers',{alias:'금지'}],['PATCH',`/api/customers/${c.id}`,{alias:'금지'}],['POST',`/api/customers/${c.id}/conditions`,{}],['DELETE',`/api/customers/${c.id}/conditions/no`],['PATCH',`/api/customers/${c.id}/conditions/no`,{}],['POST',`/api/customers/${c.id}/consultations`,{}],['DELETE',`/api/customers/${c.id}/consultations/no`],['POST',`/api/customers/${c.id}/sent`,{}]]){
    assert.equal((await request(method,url,body)).status,401,url)
    assert.equal((await request(method,url,body,cookie,{origin:'https://foreign.example'})).status,403,url)
  }
  assert.equal((await api('GET','/api/customers/no-such-customer')).status,404)
})

test('customer entry redirects with next and serves injected dist without changing existing root or listings API',async t=>{
  const {request,cookie,api,store}=await setup(t)
  for(const route of ['/customer','/customer/']){
    const anon=await request('GET',route);assert.equal(anon.status,302);assert.equal(anon.headers.get('location'),'/login?next=%2Fcustomer')
    const logged=await request('GET',route,undefined,cookie);assert.equal(logged.status,200);assert.match(logged.data,/customer fixture entry/)
  }
  assert.equal((await request('GET','/')).headers.get('location'),'/login')
  assert.match((await request('GET','/',undefined,cookie)).data,/existing fixture entry/)
  snapshot(store)
  const before=(await api('GET','/api/complexes/900101/listings')).data
  await api('POST','/api/customers',{alias:'기존 계약'})
  assert.deepEqual((await api('GET','/api/complexes/900101/listings')).data,before)
  assert.deepEqual(Object.keys(before).sort(),['changes','complex','latest_attempt','listings','removed','snapshot'])
})

test('unrelated unknown APIs retain their existing 404 response without a customer session',async t=>{
  const {request}=await setup(t)
  const res=await request('GET','/api/unknown')
  assert.equal(res.status,404);assert.equal(res.data.error.message,'Unknown API route')
})

test('sent preserves original prices after source changes and permits a new day while same-day retry returns original record',async t=>{
  const {store,create,api,setTime}=await setup(t);const jobId=snapshot(store),c=await create({alias:'사본'})
  const payload={job_id:jobId,complex_no:'900101',group_key:'1001'}
  const first=(await api('POST',`/api/customers/${c.id}/sent`,payload)).data.consultation
  store.db.prepare('UPDATE listings SET price=300000 WHERE job_id=? AND article_no=?').run(jobId,'1001')
  const retry=(await api('POST',`/api/customers/${c.id}/sent`,payload)).data.consultation
  assert.equal(retry.id,first.id);assert.equal(retry.snapshot.registrations[0].price,285000)
  setTime('2026-10-24T15:00:00Z')
  const tomorrow=(await api('POST',`/api/customers/${c.id}/sent`,payload)).data.consultation
  assert.notEqual(tomorrow.id,first.id);assert.equal(tomorrow.date,'2026-10-25');assert.equal(tomorrow.snapshot.registrations[0].price,300000)
  assert.equal((await api('GET',`/api/customers/${c.id}`)).data.customer.consultations.length,2)
})

test('changing a priced condition trade clears incompatible saved bounds and accepts only fields for the new trade',async t=>{
  const {create,api}=await setup(t)
  const c=await create({alias:'거래 변경',conditions:[{complex_no:'900101',trade_type:'A1',price_min:100000,price_max:200000}]})
  const url=`/api/customers/${c.id}/conditions/${c.conditions[0].id}`
  const changed=await api('PATCH',url,{trade_type:'B1',deposit_min:90000})
  assert.equal(changed.status,200);assert.equal(changed.data.condition.price_min,null);assert.equal(changed.data.condition.price_max,null)
  assert.equal(changed.data.condition.deposit_min,90000)
  assert.equal((await api('PATCH',url,{trade_type:'B2',price_max:null})).status,400)
  const monthly=await api('PATCH',url,{trade_type:'B2',rent_max:300})
  assert.equal(monthly.status,200);assert.equal(monthly.data.condition.deposit_min,90000);assert.equal(monthly.data.condition.rent_max,300)
})

test('an initial running collection is pending rather than a collection failure',async t=>{
  const {store,create,api}=await setup(t)
  const c=await create({alias:'수집 중',conditions:[{complex_no:'900101',trade_type:'A1'}]})
  store.createJob()
  const condition=(await api('GET',`/api/customers/${c.id}/listings`)).data.conditions[0]
  assert.equal(condition.status,'not_collected');assert.ok(condition.message.includes('수집 중'))
  assert.equal(condition.snapshot,null)
})


test('group price ordering uses the first matching condition even when a later condition adds a cheaper registration',async t=>{
  const {store,create,api}=await setup(t)
  snapshot(store,{fixtureRows:[{...rows[0],price:200000},{...rows[1],price:400000},{...rows[2],price:300000}]})
  const c=await create({alias:'정렬',conditions:[{complex_no:'900101',trade_type:'A1',price_min:300000}]})
  await api('POST',`/api/customers/${c.id}/conditions`,{complex_no:'900101',trade_type:'A1'})
  const data=(await api('GET',`/api/customers/${c.id}/listings`)).data
  assert.deepEqual(data.listings.map(l=>l.group_key),['2001','1001'])
  assert.deepEqual(data.listings[1].registrations.map(l=>l.price),[200000,400000])
})

test('listing status messages use Korean snapshot time without changing ISO fields',async t=>{
  const {store,create,api}=await setup(t);const id=snapshot(store)
  const c=await create({alias:'시각 확인',conditions:[{complex_no:'900101',trade_type:'A1'}]})
  const url=`/api/customers/${c.id}/listings`
  let data=(await api('GET',url)).data;assert.equal(data.conditions[0].message,'저장됨 · 10/24 11:30');assert.equal(data.conditions[0].snapshot.finished_at,'2026-10-24T02:30:00.000Z')
  await api('PATCH',`/api/customers/${c.id}/conditions/${c.conditions[0].id}`,{price_max:1})
  data=(await api('GET',url)).data;assert.equal(data.conditions[0].message,'조건에 맞는 매물이 없어요(10/24 11:30 저장분 기준).')
  const failed=store.createJob();store.db.prepare("UPDATE jobs SET status='error',finished_at='2026-10-24T03:30:00.000Z' WHERE id=?").run(failed.id);store.db.prepare("UPDATE job_complexes SET status='error' WHERE job_id=?").run(failed.id)
  data=(await api('GET',url)).data;assert.equal(data.conditions[0].message,'최근 갱신에 실패해 10/24 11:30 저장분을 보여 드려요.')
  assert.equal(data.conditions[0].snapshot.id,id)
  const complexes=(await api('GET','/api/customer/complexes')).data.complexes;assert.equal(complexes.find(x=>x.complex_no==='900101').message,data.conditions[0].message)
})
test('new sent notes use existing screen money for sale, jeonse and monthly and preserve saved notes on retry',async t=>{
  const {store,create,api}=await setup(t),c=await create({alias:'가격 확인'})
  for(const [i,trade,price,deposit,rent,expected] of [[0,'A1',110000,0,0,'매매 11억'],[1,'A1',116000,0,0,'매매 11억 6,000만'],[2,'B1',0,36000,0,'전세 3억 6,000만'],[3,'B2',0,36000,80,'월세 보증금 3억 6,000만 / 월세 80만']]){
    const row={...rows[0],article_no:String(9000+i),group_key:String(9000+i),trade_type:trade,price,deposit,rent},job=snapshot(store,{fixtureRows:[row]})
    const input={job_id:job,complex_no:'900101',group_key:row.group_key},first=await api('POST',`/api/customers/${c.id}/sent`,input)
    assert.equal(first.status,201);assert.ok(first.data.consultation.note.endsWith(expected+' 안내'),first.data.consultation.note)
    store.db.prepare('UPDATE consultations SET note=? WHERE id=?').run('이미 저장된 메모',first.data.consultation.id)
    const retry=await api('POST',`/api/customers/${c.id}/sent`,input);assert.equal(retry.data.consultation.note,'이미 저장된 메모')
  }
})

test('sent notes label missing dong and floor while keeping nullable snapshot values',async t=>{
 const {store,create,api}=await setup(t),c=await create({alias:'빈 표시 칸'});
 for(const [dong,floor,expected] of [[null,null,'동 미확인 층 미확인'],[null,'10/20','동 미확인 10/20층'],['101',null,'101동 층 미확인']]){
  const row={...rows[0],dong,floor},job=snapshot(store,{fixtureRows:[row]});
  const result=await api('POST',`/api/customers/${c.id}/sent`,{job_id:job,complex_no:'900101',group_key:row.group_key});
  assert.equal(result.status,201);assert.ok(result.data.consultation.note.includes(expected),result.data.consultation.note);
  assert.equal(result.data.consultation.snapshot.dong,dong);assert.equal(result.data.consultation.snapshot.floor,floor);
 }
});

test('sent retains both successful groups around a pruned snapshot and same-day reruns add no records',async t=>{
  const {store,create,api}=await setup(t)
  const customer=await create({alias:'매물 세 건 안내'})
  const jobs=rows.slice(0,3).map(row=>snapshot(store,{fixtureRows:[row],total:1,received:1}))
  const groupKeys=rows.slice(0,3).map(row=>row.group_key)
  assert.notEqual(groupKeys[0],groupKeys[2])
  store.db.prepare("UPDATE jobs SET finished_at='2026-06-01T00:00:00Z' WHERE id=?").run(jobs[1])
  assert.equal(store.prune(),1)
  const path=`/api/customers/${customer.id}`
  async function recordAll() {
    const responses=[]
    for(const [index,job_id] of jobs.entries()) {
      responses.push(await api('POST',path+'/sent',{job_id,complex_no:'900101',group_key:groupKeys[index]}))
    }
    return responses
  }
  const initial=await recordAll()
  assert.deepEqual(initial.map(response=>response.status),[201,409,201])
  assert.equal(initial[1].data.error.code,'snapshot_gone')
  const records=async()=> (await api('GET',path)).data.customer.consultations
  const saved=await records()
  assert.equal(saved.length,2)
  assert.deepEqual(saved.map(record=>record.id).sort(),[initial[0],initial[2]].map(response=>response.data.consultation.id).sort())
  assert.ok(saved.every(record=>record.kind==='sent'))
  const retry=await recordAll()
  assert.deepEqual(retry.map(response=>response.status),[200,409,200])
  assert.equal(retry[0].data.created,false)
  assert.equal(retry[2].data.created,false)
  assert.deepEqual(await records(),saved)
})
