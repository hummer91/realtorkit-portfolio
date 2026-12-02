import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createApp } from '../server/app.js'
import { hashPassword } from '../server/auth/password.js'
import { openStore } from '../server/db.js'
const authConfig={adminId:'admin',passwordHash:hashPassword('local-test-password'),sessionSecret:'local-test-secret-that-is-long-enough'}
async function setup(t, auth=authConfig, peerAddress) {
  const store=openStore({maxGroups:300,filename:':memory:'})
  const app=createApp({store,authConfig:auth})
  const server=createServer((req,res)=>{
    // A local socket fixture represents a direct non-loopback peer; no external connection.
    if(peerAddress)Object.defineProperty(req.socket,'remoteAddress',{value:peerAddress,configurable:true})
    app(req,res)
  }).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(async()=>{await new Promise(r=>server.close(r));store.close()})
  const base=`http://127.0.0.1:${server.address().port}`
  const request=(url,body,cookie,headers={})=>fetch(base+url,{method:body===undefined?'GET':'POST',redirect:'manual',headers:{'content-type':'application/json',...(cookie?{cookie}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})})
  const login=async()=>{const res=await request('/api/login',{id:'admin',password:'local-test-password'});assert.equal(res.status,200);return res.headers.get('set-cookie').split(';')[0]}
  return {store,request,login,base}
}
test('anonymous reads, job issuance and page require login; ingest keeps token authentication',async t=>{
  const {request,store}=await setup(t)
  for(const route of ['/api/session','/api/complexes','/api/complexes/900101/listings','/api/jobs/latest']) assert.equal((await request(route)).status,401)
  assert.equal((await request('/api/jobs',{})).status,401)
  const page=await request('/');assert.equal(page.status,302);assert.equal(page.headers.get('location'),'/login')
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM jobs').get().n,0)
  assert.equal((await request('/api/ingest',{})).status,401)
})
test('valid login sets protected cookie, permits reads and jobs, logout invalidates the server session',async t=>{
  const {request}=await setup(t)
  const res=await request('/api/login',{id:'admin',password:'local-test-password'})
  assert.equal(res.status,200)
  const header=res.headers.get('set-cookie')
  for(const flag of ['HttpOnly','Secure','SameSite=Strict','Path=/']) assert.ok(header.includes(flag))
  const cookie=header.split(';')[0]
  assert.equal((await request('/api/session',undefined,cookie)).status,200)
  assert.equal((await request('/api/complexes',undefined,cookie)).status,200)
  assert.equal((await request('/api/jobs',{},cookie)).status,201)
  assert.equal((await request('/api/logout',{},cookie)).status,200)
  assert.equal((await request('/api/session',undefined,cookie)).status,401)
})
test('bad credentials are generic and limited; forged cookies and cross-origin mutations fail',async t=>{
  const {request,login,store}=await setup(t)
  const cookie=await login()
  assert.equal((await request('/api/jobs',{},cookie,{origin:'https://untrusted.example'})).status,403)
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM jobs').get().n,0)
  assert.equal((await request('/api/session',undefined,cookie+'forged')).status,401)
  for(let i=0;i<5;i++) assert.equal((await request('/api/login',{id:'admin',password:'wrong'})).status,401)
  assert.equal((await request('/api/login',{id:'admin',password:'local-test-password'})).status,429)
})
test('unconfigured authentication fails closed',async t=>{
  const {request}=await setup(t,{})
  assert.equal((await request('/api/login',{id:'admin',password:'anything'})).status,503)
  assert.equal((await request('/api/jobs',{})).status,401)
})
test('expired sessions require a new login even with a correctly signed cookie',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  const {request,login}=await setup(t)
  const cookie=await login()
  t.mock.timers.tick(12*60*60*1000+1)
  assert.equal((await request('/api/session',undefined,cookie)).status,401)
})

test('loopback proxy failures lock only that visitor until 15 minutes from the first failure',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  const {request}=await setup(t)
  const attempt=(ip,password)=>request('/api/login',{id:'admin',password},undefined,{'x-forwarded-for':ip})
  assert.equal((await attempt('198.51.100.1','wrong')).status,401)
  t.mock.timers.tick(14*60*1000)
  for(let i=0;i<4;i++)assert.equal((await attempt('198.51.100.1','wrong')).status,401)
  const blocked=await attempt('198.51.100.1','local-test-password')
  assert.equal(blocked.status,429)
  assert.equal(blocked.headers.get('retry-after'),'60')
  assert.equal((await attempt('198.51.100.2','local-test-password')).status,200)
  t.mock.timers.tick(60*1000)
  assert.equal((await attempt('198.51.100.1','local-test-password')).status,200)
})

test('a non-loopback peer cannot evade its lock with forged forwarding headers',async t=>{
  const {request}=await setup(t,authConfig,'198.51.100.9')
  for(let i=0;i<5;i++)assert.equal((await request('/api/login',{id:'admin',password:'wrong'},undefined,{'x-forwarded-for':`203.0.113.${i+1}`})).status,401)
  assert.equal((await request('/api/login',{id:'admin',password:'local-test-password'},undefined,{'x-forwarded-for':'203.0.113.99'})).status,429)
})

test('a proxy header chain uses the nearest untrusted address',async t=>{
  const {request}=await setup(t)
  for(let i=0;i<5;i++)assert.equal((await request('/api/login',{id:'admin',password:'wrong'},undefined,{'x-forwarded-for':`203.0.113.${i+1}, 198.51.100.9`})).status,401)
  assert.equal((await request('/api/login',{id:'admin',password:'local-test-password'},undefined,{'x-forwarded-for':'203.0.113.99, 198.51.100.9'})).status,429)
})

test('ad copy routes require a session, protect writes and preserve the latest edited copy',async t=>{
  const {request,login,store,base}=await setup(t)
  for(const path of ['/options','/similar'])assert.equal((await request('/api/ad-copy'+path)).status,401)
  const page=await request('/ad-copy')
  assert.equal(page.status,302)
  assert.equal(page.headers.get('location'),'/login?next=%2Fad-copy')
  const cookie=await login()
  const url='/api/ad-copy/requests'
  const body={input:{complex_name:'직접 입력 단지',dong:'104동',unit:'1203',floor:12,total_floors:15,
    exclusive_m2:84,area_name:'84A',trade_type:'B2',deposit:10000,rent:150,direction:'남향'},references:[],llm:false}
  assert.equal((await request(url,body)).status,401)
  assert.equal((await request(url,body,cookie,{origin:'https://untrusted.example'})).status,403)
  assert.equal((await request(url,{...body,input:{...body.input,unit:'3e2'}},cookie)).status,400)
  const created=await request(url,body,cookie,{origin:base})
  assert.equal(created.status,201)
  const {request_id,template,llm}=await created.json()
  assert.deepEqual(llm,{state:'disabled',candidates:[]})
  // The approved ad format stores title and detail in the former feature field's place.
  assert.equal(template.fields.title,'고층 | 84타입 월세 1억/150 | 104동')
  assert.match(template.fields.detail,/👉 남향 세대/)
  const requestRow=store.db.prepare('SELECT * FROM ad_copy_requests WHERE id=?').get(request_id)
  assert.equal(requestRow.template_version,'ad-template-v2')
  assert.equal(JSON.parse(requestRow.input_json).unit,'1203')
  assert.deepEqual(JSON.parse(requestRow.references_json),[])
  const candidate=store.db.prepare('SELECT * FROM ad_copy_candidates WHERE request_id=?').get(request_id)
  assert.equal(candidate.id,template.id)
  assert.equal(candidate.source,'template')
  assert.equal(candidate.status,'ok')
  assert.deepEqual(JSON.parse(candidate.fields_json),template.fields)
  const copy=url+'/'+request_id+'/copy'
  assert.equal((await request(copy,{candidate_id:candidate.id,fields:{title:'편집',detail:''}},cookie,{origin:'https://untrusted.example'})).status,403)
  const second=await (await request(url,body,cookie)).json()
  assert.equal((await request(copy,{candidate_id:second.template.id,fields:{title:'편집',detail:''}},cookie)).status,404)
  assert.equal((await request(copy,{candidate_id:candidate.id,fields:{title:'가'.repeat(41),detail:''}},cookie)).status,400)
  for(const title of ['편집','다시 편집']){
    const fields={title,detail:'첫 줄\n둘째 줄'}
    assert.equal((await request(copy,{candidate_id:candidate.id,fields},cookie)).status,200)
    const saved=store.db.prepare('SELECT * FROM ad_copy_requests WHERE id=?').get(request_id)
    assert.equal(saved.chosen_candidate_id,candidate.id)
    assert.deepEqual(JSON.parse(saved.final_json),fields)
    assert.ok(saved.copied_at)
  }
})

test('a selected reference cannot silently switch to a newer collection snapshot',async t=>{
  const {request,login,store}=await setup(t)
  const complexNo=store.getComplexes().find(c=>c.kind==='complex').complex_no
  function save(id,description) {
    const {db}=store
    db.prepare("INSERT INTO jobs(id,created_at,status) VALUES (?,'2026-11-20','ok')").run(id)
    db.prepare("INSERT INTO job_complexes(job_id,complex_no,status,received_count) VALUES (?,?,'ok',1)").run(id,complexNo)
    db.prepare(`INSERT INTO listings(job_id,complex_no,article_no,group_key,trade_type,exclusive_m2,dong,floor,
      brokerage_name,cp_id,description) VALUES (?,?,'a','group','A1',84,'104','고/15','','',?)`).run(id,complexNo,description)
  }
  const cookie=await login()
  const path='/api/ad-copy'
  const input={complex_no:complexNo,dong:'104',unit:'1203',floor:12,total_floors:15,exclusive_m2:84,trade_type:'A1',price:95000}
  save('shown','화면에서 고른 문구')
  const shown=await (await request(path+`/similar?complex_no=${complexNo}&dong=104&exclusive_m2=84`,undefined,cookie)).json()
  assert.equal(shown.snapshot.id,'shown')
  assert.deepEqual(shown.same_dong[0].descriptions,['화면에서 고른 문구'])
  save('new','새 문구')
  const body={input,references:['group'],reference_snapshot_id:shown.snapshot.id}
  const stale=await request(path+'/requests',body,cookie)
  assert.equal(stale.status,409)
  assert.equal((await stale.json()).error.code,'references_changed')
  const saved=await request(path+'/requests',{...body,reference_snapshot_id:'new'},cookie)
  assert.equal(saved.status,201)
  const {request_id}=await saved.json()
  const row=store.db.prepare('SELECT references_json FROM ad_copy_requests WHERE id=?').get(request_id)
  assert.deepEqual(JSON.parse(row.references_json),[{snapshot_id:'new',group_key:'group',descriptions:['새 문구']}])
})
