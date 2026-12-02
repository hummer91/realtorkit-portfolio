// 보호: 요청 원장과 층별 라인 기억이 함께 쓰이는지, 실제 API에서 지울 수 있는지는 문구 생성 시험으로 잡히지 않는다.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createApp} from '../server/app.js'
import {hashPassword} from '../server/auth/password.js'
import {openStore} from '../server/db.js'

const authConfig={
  adminId:'admin',passwordHash:hashPassword('line-memory-test'),sessionSecret:'line-memory-test-session-secret-long-enough',
}
const input={complex_no:'1',dong:'104동',unit:'1203',floor:12,total_floors:15,
  exclusive_m2:84,area_name:'84A',trade_type:'A1',price:95000,direction:'남향'}
const floorKey={complex_no:'1',dong:'104동',line:'03',floor_from:10,floor_to:15}
const header='단지번호,단지,동,라인,타입,전용㎡,향,층범위,출처URL,메모'

async function setup(t) {
  const store=openStore({filename:':memory:',complexes:[{complex_no:'1',name:'가람'}]})
  const server=createApp({store,authConfig}).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(resolve=>server.close(()=>{store.close();resolve()})))
  const base='http://127.0.0.1:'+server.address().port
  const login=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({id:'admin',password:'line-memory-test'})})
  assert.equal(login.status,200)
  const cookie=login.headers.get('set-cookie').split(';')[0]
  const api=(path,method='GET',body,origin=base)=>fetch(base+'/api/ad-copy'+path,{
    method,headers:{cookie,origin,'content-type':'application/json'},body:JSON.stringify(body),
  })
  return {api,db:store.db}
}
async function request(api,overrides={},remember_line=true) {
  const res=await api('/requests','POST',{input:{...input,...overrides},remember_line})
  assert.equal(res.status,201)
  return res.json()
}

test('confirming upgrades only the matching floor range and preserves type, source and memo',async t=>{
  const {api}=await setup(t)
  const csv=header+'\n1,가람,104,03,84B,84,서향,10-15,https://example.test/plan,구조 확인'
  const preview=await api('/line-memory/import','POST',{csv,dry_run:true})
  assert.equal(preview.status,200)
  const {preview_hash}=await preview.json()
  const apply=await api('/line-memory/import','POST',{csv,dry_run:false,preview_hash})
  assert.equal(apply.status,200)
  const saved=await request(api)
  assert.equal(saved.line_memory.status,'updated')
  assert.equal(saved.line_memory.previous.source,'table')
  assert.equal(saved.line_memory.previous.direction,'서향')
  const {line_memory:[row]}=await (await api('/options?complex_no=1')).json()
  assert.deepEqual(row,{...floorKey,dong:'104',exclusive_m2:84,area_name:'84A',supply_pyeong:null,
    direction:'남향',source:'confirmed',type_name:'84B',source_url:'https://example.test/plan',
    memo:'구조 확인',created_at:row.created_at,updated_at:row.updated_at,last_request_id:saved.request_id})
  assert.equal((await request(api)).line_memory.status,'unchanged')
  assert.equal((await request(api,{unit:'903',floor:9})).line_memory.status,'saved')
  assert.equal((await api('/line-memory','DELETE',floorKey,'https://other.test')).status,403)
  assert.equal((await api('/line-memory','DELETE',floorKey)).status,204)
  assert.equal((await api('/line-memory','DELETE',floorKey)).status,404)
  const remaining=(await (await api('/options?complex_no=1')).json()).line_memory
  assert.deepEqual(remaining.map(({floor_from,floor_to})=>[floor_from,floor_to]),[[0,0]])
})

test('opt-out, manual complexes and units without a line skip memory while invalid keys return 400',async t=>{
  const {api,db}=await setup(t)
  assert.equal((await request(api,{},false)).line_memory.status,'skipped')
  assert.equal((await request(api,{complex_no:null,complex_name:'직접 입력'})).line_memory.status,'skipped')
  assert.equal((await request(api,{unit:'12'})).line_memory.status,'skipped')
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ad_copy_line_memory').get().n,0)
  for (const invalid of [{line:'3'},{dong:'동'},{complex_no:'999'},{floor_from:0},{floor_from:20},{floor_to:100}]) {
    assert.equal((await api('/line-memory','DELETE',{...floorKey,...invalid})).status,400)
  }
  for (const row of [{remember_line:'true'},{remember_line:true,input:{...input,exclusive_m2:501}}]) {
    const response=await api('/requests','POST',{input,...row})
    assert.equal(response.status,400)
  }
})

test('a failed line write rolls back the request and template candidate',async t=>{
  const {api,db}=await setup(t)
  assert.equal((await request(api)).line_memory?.status,'saved')
  db.exec("CREATE TRIGGER reject_line BEFORE UPDATE ON ad_copy_line_memory BEGIN SELECT RAISE(ABORT,'fixture write failure'); END")
  const response=await api('/requests','POST',{input:{...input,direction:'동향'},remember_line:true})
  assert.equal(response.status,500)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ad_copy_requests').get().n,1)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ad_copy_candidates').get().n,1)
  assert.equal(db.prepare('SELECT direction FROM ad_copy_line_memory').get().direction,'남향')
})
