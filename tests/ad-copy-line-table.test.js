// 보호: CSV의 행별 검사와 미리 보기 해시가 실제 쓰기에도 적용되는지는 라인 확정 및 삭제 시험이 잡지 못한다.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {readFileSync} from 'node:fs'
import {createApp} from '../server/app.js'
import {hashPassword} from '../server/auth/password.js'
import {openStore} from '../server/db.js'

const authConfig={
  adminId:'admin',passwordHash:hashPassword('line-table-test'),sessionSecret:'line-table-test-session-secret-long-enough',
}
const fixture=readFileSync(new URL('./fixtures/ad-copy/line-table-sample.csv',import.meta.url),'utf8')
const header='단지번호,단지,동,라인,타입,전용㎡,향,층범위,출처URL,메모'
const build=(...rows)=>[header,...rows].join('\n')
const now=()=>new Date('2026-11-22T00:00:00Z')

async function setup(t) {
  const store=openStore({filename:':memory:',complexes:[{complex_no:'1',name:'가람'},{complex_no:'2',name:'나래'}]})
  const server=createApp({store,authConfig,now}).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(resolve=>server.close(()=>{store.close();resolve()})))
  const base='http://127.0.0.1:'+server.address().port
  const login=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({id:'admin',password:'line-table-test'})})
  assert.equal(login.status,200)
  const cookie=login.headers.get('set-cookie').split(';')[0]
  const api=(path,body,origin=base,method='POST')=>fetch(base+'/api/ad-copy'+path,{
    method,headers:{cookie,origin,'content-type':'application/json'},body:JSON.stringify(body),
  })
  const raw=(body,origin)=>api('/line-memory/import',body,origin)
  const preview=async csv=>{
    const response=await raw({csv,dry_run:true})
    assert.equal(response.status,200)
    return response.json()
  }
  const apply=async csv=>{
    const {preview_hash}=await preview(csv)
    const response=await raw({csv,dry_run:false,preview_hash})
    assert.equal(response.status,200)
    return response.json()
  }
  return {raw,preview,apply,api,db:store.db}
}
const savedRows=db=>db.prepare('SELECT * FROM ad_copy_line_memory ORDER BY complex_no,dong,line,floor_from').all()

test('CSV preview reads BOM and quoted data, then applies the same counts and matches complex areas',async t=>{
  const {preview,apply,db}=await setup(t)
  db.exec(`INSERT INTO jobs(id,created_at,finished_at,status) VALUES ('good','2026-11-20','2026-11-20','ok');
    INSERT INTO job_complexes(job_id,complex_no,status,received_count) VALUES ('good','1','ok',7);`)
  const listing=db.prepare(`INSERT INTO listings(job_id,complex_no,article_no,group_key,exclusive_key,naver_area_name,
    exclusive_m2,supply_m2,trade_type,price,deposit,rent,dong,floor,direction,confirmed_at,verification_type,brokerage_name,cp_id,description)
    VALUES ('good','1',?,?,59,?,?,?,'A1',95000,0,0,'104','고/15','SS','2026-11-20','','','','')`)
  listing.run('11','11','80AA',59.9,80)
  listing.run('12','12','81BB',60,81)
  listing.run('13','13','81BB',60,81)
  listing.run('14','14','81BB',60,81)
  listing.run('21','21','84가',84,109)
  listing.run('22','22','84나',84,112)
  listing.run('23','23','84나',84,112)
  const csv=fixture+'1,1,105,01,합성 가람,,,77,북향,\n'
  const result=await preview(csv)
  assert.deepEqual(result.counts,{inserted:4,updated:0,unchanged:0,confirmed_kept:0,skipped:0})
  assert.deepEqual(savedRows(db),[])
  assert.deepEqual((await apply(csv)).counts,result.counts)
  const [first,second,unmatched,typeOnly]=savedRows(db)
  assert.deepEqual([first.area_name,first.exclusive_m2,first.supply_pyeong,first.memo,first.source_url],
    ['81BB',59.95,24,'배치도, 동쪽','https://example.test/a | http://example.test/b'])
  assert.deepEqual([second.area_name,second.direction,second.floor_from,second.floor_to],['80AA','',6,15])
  assert.deepEqual([unmatched.area_name,unmatched.exclusive_m2,unmatched.supply_pyeong],['',77,null])
  assert.deepEqual([typeOnly.exclusive_m2,typeOnly.type_name,typeOnly.memo],[null,'자료','줄 하나\n"인용"'])
  assert.equal((await preview(csv)).counts.unchanged,4)
  assert.equal((await preview(build('1,가람,108,01,59C,59.95,,,,'))).changes[0].next.area_name,'81BB')
  assert.equal((await preview(build('1,가람,108,01,84가,84,,,,'))).changes[0].next.area_name,'84가')
})

test('CSV skips invalid rows, every duplicate and explicit overlaps while allowing all-floor defaults',async t=>{
  const {apply,db}=await setup(t)
  const result=await apply(build(
    '999,,100,01,A,,,,,',
    '1,,동,01,A,,,,,',
    '1,,100,1,A,,,,,',
    '1,,100,01,'+'가'.repeat(21)+',,,,,',
    '1,,100,01,A,501,,,,',
    '1,,100,01,A,,SS,,,',
    '1,,100,01,A,,,6-2,,',
    '1,,100,01,A,,,,ftp://example.test,',
    '1,,100,01,A,,,,,'+'가'.repeat(501),
    '1,,100,01,,,,,,',
    '1,,100,02,A,,,,,',
    '1,,100동,02,B,,,,,',
    '1,,100,03,A,,,1-4,,',
    '1,,100,03,B,,,4-6,,',
    '1,,100,03,기본,,,,,',
    '1,,100,03,A,,,7,,',
    '1,,100,04',
  ))
  assert.deepEqual(result.counts,{inserted:2,updated:0,unchanged:0,confirmed_kept:0,skipped:15})
  assert.deepEqual(result.skipped_by_reason,{
    uncollected_complex:1,invalid_dong:1,invalid_line:1,invalid_type:1,invalid_area:1,invalid_direction:1,
    invalid_floor_range:1,invalid_url:1,invalid_memo:1,missing_values:1,duplicate:2,overlapping_floor_range:2,invalid_columns:1,
  })
  assert.deepEqual(result.skipped_rows.map(r=>r.line_number),[2,3,4,5,6,7,8,9,10,11,12,13,14,15,18])
  assert.deepEqual(savedRows(db).map(r=>[r.floor_from,r.floor_to]),[[0,0],[7,7]])
  assert.equal((await apply(build('1,,100,03,A,,,7-9,,','1,,100,03,B,,,8-9,,','1,,100,03,C,,,9-11,,'))).counts.skipped,3)
})

test('apply rejects stale previews and protects confirmed rows and omitted table rows',async t=>{
  const {preview,raw,apply,api,db}=await setup(t)
  await apply(build('1,,104,01,A,84,남향,,,','1,,104,02,B,85,,,,','1,,104,04,A,84,,,,'))
  const csv=build('1,,104,01,C,86,동향,,,','1,,104,02,C,86,동향,,,','1,,104,03,D,87,,,,')
  const initial=await preview(csv)
  assert.equal(initial.counts.updated,2)
  assert.equal(initial.changes[0].previous.type_name,'A')
  assert.equal(initial.changes[0].next.type_name,'C')
  const input={complex_no:'1',dong:'104',unit:'1201',floor:12,total_floors:15,
    exclusive_m2:84,trade_type:'A1',price:95000,direction:'북향'}
  assert.equal((await api('/requests',{input,remember_line:true})).status,201)
  assert.equal((await raw({csv,dry_run:false,preview_hash:initial.preview_hash})).status,409)
  assert.equal((await raw({csv:csv+'\n',dry_run:false,preview_hash:(await preview(csv)).preview_hash})).status,409)
  const updated=await apply(csv)
  assert.deepEqual(updated.counts,{inserted:1,updated:1,unchanged:0,confirmed_kept:1,skipped:0})
  assert.deepEqual(savedRows(db).map(r=>[r.line,r.source,r.type_name,r.direction]),
    [['01','confirmed','A','북향'],['02','table','C','동향'],['03','table','D',''],['04','table','A','']])
})

test('CSV requests enforce file limits, structure, same origin and preview detail caps',async t=>{
  const {raw,preview}=await setup(t)
  for (const csv of ['',header,header.replace('향','방향'),header.replace('단지,','동,'),header+'\n"unterminated',
    build('가'.repeat(350000)),build(...Array(5001).fill('1,,100,01,A,,,,,'))]) {
    assert.equal((await raw({csv,dry_run:true})).status,400)
  }
  assert.equal((await raw({csv:fixture,dry_run:true},'https://other.test')).status,403)
  assert.equal((await raw({csv:fixture,dry_run:false})).status,409)
  const limit=await preview(build(...Array(5000).fill('999,,100,01,A,,,,,')))
  assert.equal(limit.counts.skipped,5000)
  assert.equal(limit.skipped_rows.length,50)
  const many=await preview(build(...Array.from({length:51},(_,i)=>`1,,${i+100},01,A,,,,,`)))
  assert.equal(many.counts.inserted,51)
  assert.equal(many.changes.length,50)
})

test('a failed import write rolls back every row in the batch',async t=>{
  const {raw,preview,db}=await setup(t)
  const csv=build('1,,104,01,A,,,,,','1,,104,02,B,,,,,')
  const {preview_hash}=await preview(csv)
  db.exec(`CREATE TRIGGER reject_line BEFORE INSERT ON ad_copy_line_memory WHEN NEW.line='02'
    BEGIN SELECT RAISE(ABORT,'fixture write failure'); END`)
  assert.equal((await raw({csv,dry_run:false,preview_hash})).status,500)
  assert.deepEqual(savedRows(db),[])
})


test('imported dong keys round-trip through confirmation and deletion',async t=>{
  const {apply,api,db}=await setup(t)
  const longDong='가'.repeat(31)
  await apply(build('1,,101  1동,01,A,84,,,,',`1,,${longDong},01,A,84,,,,`,'1,,102동동,01,A,84,,,,'))
  const input={complex_no:'1',dong:'101  1동',unit:'1201',floor:12,total_floors:15,exclusive_m2:84,trade_type:'A1',price:95000}
  const confirmation=await api('/requests',{input,remember_line:true})
  assert.equal(confirmation.status,201)
  assert.equal((await confirmation.json()).line_memory.status,'updated')
  for (const {complex_no,dong,line,floor_from,floor_to} of savedRows(db)) {
    assert.equal((await api('/line-memory',{complex_no,dong,line,floor_from,floor_to},undefined,'DELETE')).status,204)
  }
  assert.deepEqual(savedRows(db),[])
})
