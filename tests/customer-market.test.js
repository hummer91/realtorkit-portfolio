import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {readFileSync} from 'node:fs'
import {createApp} from '../server/app.js'
import {openStore} from '../server/db.js'
import {hashPassword} from '../server/auth/password.js'

const rows=JSON.parse(readFileSync(new URL('./fixtures/customers/listings.json',import.meta.url)))
const authConfig={adminId:'market-test',passwordHash:hashPassword('fixture-password'),sessionSecret:'market-test-session-secret-long-enough'}
async function setup(t,{dataKey='a'.repeat(64)}={}) {
  const store=openStore({maxGroups:300,filename:':memory:',complexes:[{complex_no:'900101',name:'저장 단지'},{complex_no:'900102',name:'다른 단지'},{complex_no:'333',name:'수집 전 단지'}]})
  const server=createApp({store,authConfig,dataKey,now:()=>new Date('2026-10-25T03:00:00Z')}).listen(0,'127.0.0.1')
  await once(server,'listening');t.after(async()=>{await new Promise(r=>server.close(r));store.close()})
  const base=`http://127.0.0.1:${server.address().port}`
  const request=async(method,url,body,cookie,headers={})=>{
    const response=await fetch(base+url,{method,headers:{'content-type':'application/json',...(cookie?{cookie}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})})
    return {status:response.status,data:await response.json(),headers:response.headers}
  }
  const login=await request('POST','/api/login',{id:'market-test',password:'fixture-password'})
  const cookie=login.headers.get('set-cookie').split(';')[0],api=(method,url,body)=>request(method,url,body,cookie)
  const create=async input=>{const res=await api('POST','/api/customers',input);assert.equal(res.status,201,JSON.stringify(res.data));return res.data.customer}
  const property=async(id,input={})=>{const res=await api('POST',`/api/customers/${id}/properties`,{complex_no:'900101',trade_type:'A1',...input});assert.equal(res.status,201,JSON.stringify(res.data));return res.data.property}
  const market=async(id,pid)=>{const res=await api('GET',`/api/customers/${id}/properties/${pid}/market`);assert.equal(res.status,200,JSON.stringify(res.data));return res.data}
  return {store,request,cookie,api,create,property,market}
}
function snapshot(store,{status='ok',fixtureRows=rows,total=fixtureRows.length,received=fixtureRows.length}={}) {
  const job=store.createJob()
  store.db.prepare('UPDATE jobs SET status=?,finished_at=?,token_hash=NULL WHERE id=?').run(status,'2026-10-25T02:30:00.000Z',job.id)
  store.db.prepare('UPDATE job_complexes SET status=?,total_count=?,received_count=? WHERE job_id=? AND complex_no=?').run(status,total,received,job.id,'900101')
  store.db.prepare("UPDATE job_complexes SET status='error',message='fixture timeout' WHERE job_id=? AND complex_no='900102'").run(job.id)
  store.db.prepare("DELETE FROM job_complexes WHERE job_id=? AND complex_no='333'").run(job.id)
  const fields=Object.keys(rows[0]),insert=store.db.prepare(`INSERT INTO listings(job_id,${fields.join(',')}) VALUES (?,${fields.map(()=>'?').join(',')})`)
  for(const row of fixtureRows)insert.run(job.id,...fields.map(k=>row[k]))
  return job.id
}

test('property market groups the same complex/area/trade, sorts group minima and ranks ties without writes',async t=>{
  const {store,create,property,market}=await setup(t)
  const extra=[{...rows[0],article_no:'5001',group_key:'5001',price:300000},{...rows[0],article_no:'6001',group_key:'6001',price:285000},
    {...rows[0],complex_no:'900102',article_no:'7001',group_key:'7001',price:1}]
  const job=snapshot(store,{fixtureRows:[...rows,...extra]})
  const c=await create({alias:'집주인',kind:'seller'}),p=await property(c.id,{exclusive_key:84,price:290000})
  const before=store.db.prepare('SELECT * FROM customers').all(),newsBefore=store.db.prepare('SELECT * FROM match_events').all()
  let data=await market(c.id,p.id)
  assert.equal(data.property.id,p.id);assert.equal(data.status,'ready');assert.equal(data.saved_at,'2026-10-25T02:30:00.000Z');assert.equal(data.snapshot.id,job)
  assert.equal(data.area_scope,'selected_area')
  assert.deepEqual(data.listings.map(l=>l.group_key),['1001','6001','5001'])
  assert.deepEqual(data.listings[0].article_nos,['1001','1002']);assert.equal(data.listings[0].brokerage_count,2)
  assert.equal(data.listings[0].naver_url,'https://fin.land.naver.com/articles/1001')
  assert.deepEqual(data.summary,{count:3,min:{price:285000},max:{price:300000},asking_rank:3})
  assert.deepEqual(store.db.prepare('SELECT * FROM customers').all(),before)
  assert.deepEqual(store.db.prepare('SELECT * FROM match_events').all(),newsBefore)
  store.db.prepare('UPDATE customer_properties SET price=285000 WHERE id=?').run(p.id)
  data=await market(c.id,p.id);assert.equal(data.summary.asking_rank,1)
  store.db.prepare('UPDATE customer_properties SET price=0 WHERE id=?').run(p.id)
  data=await market(c.id,p.id);assert.equal(data.summary.asking_rank,1);assert.equal(data.asking_price_missing,false)
})

test('missing area compares the entire complex/trade and excludes area-specific seekers',async t=>{
  const {store,create,property,market}=await setup(t);snapshot(store)
  const owner=await create({alias:'면적 없는 집주인'}),p=await property(owner.id,{price:285000})
  const any=await create({alias:'면적 무관',conditions:[{complex_no:'900101',trade_type:'A1'}]})
  await create({alias:'면적 제한',conditions:[{complex_no:'900101',trade_type:'A1',exclusive_keys:[84]}]})
  const data=await market(owner.id,p.id)
  assert.equal(data.area_scope,'all_areas');assert.deepEqual(data.listings.map(l=>l.group_key),['2001','1001'])
  assert.deepEqual(data.summary,{count:2,min:{price:190000},max:{price:285000},asking_rank:2})
  assert.deepEqual(data.matching_customers.map(c=>c.id),[any.id])
})

test('market reuses all six saved-data states, hidden fallback, running attempts and reference times',async t=>{
  const {store,create,property,market}=await setup(t)
  const c=await create({alias:'상태 확인'}),p=await property(c.id)
  let data=await market(c.id,p.id)
  assert.equal(data.status,'not_collected');assert.equal(data.saved_at,null);assert.deepEqual(data.summary,{count:0,min:null,max:null,asking_rank:null})
  const first=store.createJob()
  data=await market(c.id,p.id);assert.equal(data.status,'not_collected');assert.match(data.message,/수집 중/)
  store.ingest(first.id,first.token,{complexes:[{complex_no:'900101',status:'error',message:'fixture failure'}]})
  data=await market(c.id,p.id);assert.equal(data.status,'collection_failed');assert.match(data.message,/fixture failure/)
  const partial=snapshot(store,{status:'partial',total:20})
  data=await market(c.id,p.id);assert.equal(data.status,'partial');assert.equal(data.snapshot.total_count,20);assert.match(data.message,/빠진 매물/)
  const running=store.createJob();data=await market(c.id,p.id);assert.equal(data.status,'partial');assert.equal(data.snapshot.id,partial)
  store.ingest(running.id,running.token,{complexes:[{complex_no:'900101',status:'blocked',http_status:429,message:'fixture block'}]})
  data=await market(c.id,p.id);assert.equal(data.status,'stale');assert.equal(data.snapshot.id,partial);assert.equal(data.latest_attempt.http_status,429)
  snapshot(store);data=await market(c.id,p.id);assert.equal(data.status,'ready')
  store.hideComplex('900101');data=await market(c.id,p.id);assert.equal(data.status,'stale');assert.equal(data.complex.hidden,true);assert.match(data.message,/수집 대상에서 뺀/)
  store.db.prepare('UPDATE complexes SET hidden_at=NULL WHERE complex_no=?').run('900101')
  snapshot(store,{fixtureRows:[],total:0,received:0});data=await market(c.id,p.id)
  assert.equal(data.status,'no_matches');assert.match(data.message,/조건에 맞는 매물이 없/);assert.equal(data.saved_at,'2026-10-25T02:30:00.000Z')
})

test('matching customers require active conditions, area and inclusive prices; deduplicate and expose safe phone/contact fields',async t=>{
  const {store,create,property,market,api}=await setup(t);snapshot(store)
  const owner=await create({alias:'집주인'}),p=await property(owner.id,{exclusive_key:84,price:285000})
  const condition={complex_no:'900101',trade_type:'A1',exclusive_keys:[84],price_min:285000,price_max:285000}
  const match=await create({alias:'갈아타기',kind:'seller',phone:'01012345678',next_contact_date:'2026-10-26',conditions:[condition]})
  const second=await api('POST',`/api/customers/${match.id}/conditions`,{complex_no:'900101',trade_type:'A1'})
  await create({alias:'보류',status:'paused',conditions:[condition]});await create({alias:'종료',status:'closed',conditions:[condition]})
  await create({alias:'다른 단지',conditions:[{...condition,complex_no:'900102'}]})
  await create({alias:'다른 거래',conditions:[{complex_no:'900101',trade_type:'B1'}]})
  await create({alias:'다른 면적',conditions:[{...condition,exclusive_keys:[59]}]})
  await create({alias:'너무 비쌈',conditions:[{...condition,price_min:0,price_max:284999}]})
  await create({alias:'너무 저렴',conditions:[{...condition,price_min:285001,price_max:300000}]})
  const data=await market(owner.id,p.id)
  assert.equal(data.matching_customers.length,1)
  const customer=data.matching_customers[0]
  assert.equal(customer.id,match.id);assert.equal(customer.phone,'010-1234-5678');assert.equal(customer.phone_status,'saved');assert.equal(customer.next_contact_date,'2026-10-26')
  assert.deepEqual(customer.matched_conditions.map(c=>c.id),[match.conditions[0].id,second.data.condition.id])
  for(const forbidden of ['phone_ciphertext','phone_hmac'])assert.equal(JSON.stringify(data).includes(forbidden),false)
})

test('집주인이 자기 집과 맞는 희망 조건을 가져도 맞는 고객에서는 제외한다',async t=>{
  for(const [trade_type,asking,bounds] of [
    ['A1',{price:285000},{price_min:285000,price_max:285000}],
    ['B1',{deposit:120000},{deposit_min:120000,deposit_max:120000}],
    ['B2',{deposit:10000,rent:300},{deposit_min:10000,deposit_max:10000,rent_min:300,rent_max:300}]
  ])await t.test(trade_type,async t=>{
    const {store,create,property,market}=await setup(t);snapshot(store)
    const condition={complex_no:'900101',trade_type,exclusive_keys:[84],...bounds}
    const owner=await create({alias:'갈아타기 집주인',kind:trade_type==='A1'?'seller':'landlord',conditions:[condition]})
    const p=await property(owner.id,{trade_type,exclusive_key:84,...asking})
    const data=await market(owner.id,p.id)
    assert.deepEqual(data.matching_customers,[])
  })
})

test('같은 희망 조건을 가진 다른 매도·임대 고객은 맞는 고객에 유지한다',async t=>{
  const {store,create,property,market}=await setup(t);snapshot(store)
  const condition={complex_no:'900101',trade_type:'A1',exclusive_keys:[84],price_min:285000,price_max:285000}
  const owner=await create({alias:'소유 고객',kind:'seller',conditions:[condition]})
  const p=await property(owner.id,{exclusive_key:84,price:285000})
  const seller=await create({alias:'다른 매도 고객',kind:'seller',conditions:[condition]})
  const landlord=await create({alias:'다른 임대 고객',kind:'landlord',conditions:[condition]})
  await property(seller.id,{exclusive_key:84,price:285000})
  await property(landlord.id,{trade_type:'B1',exclusive_key:84,deposit:120000})
  const data=await market(owner.id,p.id)
  assert.deepEqual(new Set(data.matching_customers.map(c=>c.id)),new Set([seller.id,landlord.id]))
  for(const customer of data.matching_customers)assert.equal(customer.matched_conditions.length,1)
})

test('missing asking price skips price bounds, still checks area/trade and does not depend on collected listings',async t=>{
  const {store,create,property,market}=await setup(t)
  const owner=await create({alias:'희망가 미정'}),p=await property(owner.id)
  const seeker=await create({alias:'한도 있음',conditions:[{complex_no:'900101',trade_type:'A1',price_min:1,price_max:2}]})
  await create({alias:'다른 거래',conditions:[{complex_no:'900101',trade_type:'B1'}]})
  let data=await market(owner.id,p.id)
  assert.equal(data.status,'not_collected');assert.deepEqual(data.matching_customers.map(c=>c.id),[seeker.id]);assert.equal(data.asking_price_missing,true);assert.equal(data.asking_price_message,'희망가 없음');assert.equal(data.summary.asking_rank,null)
  snapshot(store);data=await market(owner.id,p.id);assert.equal(data.matching_customers.length,1)
})

test('jeonse and monthly use their own inclusive price bounds, deposit/rent sorting and missing-component handling',async t=>{
  const {store,create,property,market}=await setup(t)
  snapshot(store,{fixtureRows:[...rows,{...rows[4],article_no:'4003',group_key:'4003',rent:200}]})
  const owner=await create({alias:'임대인'}),jeonse=await property(owner.id,{trade_type:'B1',exclusive_key:84,deposit:120000}),monthly=await property(owner.id,{trade_type:'B2',exclusive_key:84,deposit:10000,rent:300})
  const j=await create({alias:'전세',conditions:[{complex_no:'900101',trade_type:'B1',deposit_min:120000,deposit_max:120000}]})
  const m=await create({alias:'월세',conditions:[{complex_no:'900101',trade_type:'B2',deposit_min:10000,deposit_max:10000,rent_min:300,rent_max:300}]})
  await create({alias:'월세 초과',conditions:[{complex_no:'900101',trade_type:'B2',deposit_max:10000,rent_max:299}]})
  let data=await market(owner.id,jeonse.id);assert.deepEqual(data.summary,{count:1,min:{deposit:120000},max:{deposit:120000},asking_rank:1});assert.deepEqual(data.matching_customers.map(c=>c.id),[j.id])
  data=await market(owner.id,monthly.id);assert.deepEqual(data.listings.map(l=>l.group_key),['4003','4001','4002'])
  assert.deepEqual(data.summary,{count:3,min:{deposit:10000,rent:200},max:{deposit:20000,rent:200},asking_rank:2});assert.deepEqual(data.matching_customers.map(c=>c.id),[m.id])
  store.db.prepare('UPDATE customer_properties SET rent=NULL WHERE id=?').run(monthly.id)
  data=await market(owner.id,monthly.id);assert.equal(data.asking_price_missing,true);assert.equal(data.summary.asking_rank,null)
  assert.deepEqual(new Set(data.matching_customers.map(c=>c.alias)),new Set(['월세','월세 초과']))
  store.db.prepare('UPDATE customer_properties SET deposit=10001 WHERE id=?').run(monthly.id)
  data=await market(owner.id,monthly.id);assert.equal(data.matching_customers.length,0)
})

test('phone unavailable states remain safe in matching customers',async t=>{
  for(const mode of ['disabled','none','unreadable'])await t.test(mode,async t=>{
    const {store,create,property,market}=await setup(t,{dataKey:mode==='disabled'?null:'a'.repeat(64)})
    const owner=await create({alias:'집주인'}),p=await property(owner.id)
    const c=await create({alias:'번호 상태',conditions:[{complex_no:'900101',trade_type:'A1'}]})
    if(mode==='unreadable')store.db.prepare('UPDATE customers SET phone_ciphertext=? WHERE id=?').run('broken',c.id)
    const data=await market(owner.id,p.id),candidate=data.matching_customers[0]
    assert.equal(candidate.phone,null);assert.equal(candidate.phone_status,mode)
  })
})

test('market route enforces authentication and nested ownership while preserving cross-origin write rejection',async t=>{
  const {create,property,market,api,request,cookie}=await setup(t)
  const a=await create({alias:'소유자'}),b=await create({alias:'다른 고객'}),p=await property(a.id)
  const url=`/api/customers/${a.id}/properties/${p.id}/market`
  assert.equal((await request('GET',url)).status,401)
  for(const path of [`/api/customers/missing/properties/${p.id}/market`,`/api/customers/${a.id}/properties/missing/market`,`/api/customers/${b.id}/properties/${p.id}/market`]) {
    const res=await api('GET',path);assert.equal(res.status,404);assert.equal(res.data.error.code,'not_found')
  }
  assert.equal((await request('POST',url,{},cookie,{origin:'https://other.invalid'})).status,403)
  assert.equal((await request('PATCH',`/api/customers/${a.id}/properties/${p.id}`,{price:1},cookie,{'sec-fetch-site':'cross-site'})).status,403)
  assert.equal((await market(a.id,p.id)).property.price,null)
})
