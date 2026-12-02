import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {spawn} from 'node:child_process'
import Database from '../server/sqlite.js'
import {openStore} from '../server/db.js'
import {createApp} from '../server/app.js'
import {createCustomerStore} from '../server/customers/store.js'
import {initializeCustomers} from '../server/customers/schema.js'
import {hashPassword} from '../server/auth/password.js'

const dataKey='11'.repeat(32),otherKey='22'.repeat(32)
const authConfig={adminId:'stage1',passwordHash:hashPassword('fixture-password'),sessionSecret:'stage1-fixture-session-secret-long-enough'}
const complexes=[{complex_no:'900101',name:'저장 단지'},{complex_no:'333',name:'수집 전 단지'}]
const now=()=>new Date('2026-10-25T03:00:00Z')
const fixtureRows=JSON.parse(readFileSync(new URL('./fixtures/customers/listings.json',import.meta.url)))

function temporary(t){const dir=mkdtempSync(path.join(tmpdir(),'customer-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir}
async function setup(t,{key=dataKey,filename=':memory:'}={}){
  const store=openStore({maxGroups:300,filename,complexes,now})
  const server=createApp({store,authConfig,now,dataKey:key}).listen(0,'127.0.0.1');await once(server,'listening')
  t.after(async()=>{await new Promise(r=>server.close(r));if(store.db.open)store.close()})
  const base=`http://127.0.0.1:${server.address().port}`
  async function request(method,url,body,cookie,headers={}){
    const response=await fetch(base+url,{method,headers:{'content-type':'application/json',...(cookie?{cookie}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})})
    return {status:response.status,data:await response.json()}
  }
  const login=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:'stage1',password:'fixture-password'})})
  assert.equal(login.status,200)
  const cookie=login.headers.get('set-cookie').split(';')[0]
  const api=(method,url,body,headers)=>request(method,url,body,cookie,headers)
  async function create(body){const res=await api('POST','/api/customers',body);assert.equal(res.status,201,JSON.stringify(res.data));return res.data.customer}
  return {store,api,request,create}
}

function savedAreas(store){
  const job=store.createJob()
  store.db.prepare("UPDATE jobs SET status='ok',finished_at=? WHERE id=?").run(now().toISOString(),job.id)
  store.db.prepare("UPDATE job_complexes SET status='ok',received_count=4 WHERE job_id=?").run(job.id)
  const fields=Object.keys(fixtureRows[0])
  for(const row of fixtureRows)store.db.prepare(`INSERT INTO listings(job_id,${fields.join(',')}) VALUES (?,${fields.map(()=>'?').join(',')})`).run(job.id,...fields.map(f=>row[f]))
}

test('phone inputs normalize supported Korean prefixes and display separators',async t=>{
  const {create}=await setup(t)
  for(const [input,display] of [
    ['010 1234 5678','010-1234-5678'],
    ['(02) 123 4567','02-123-4567'],['0212345678','02-1234-5678'],['031.123.4567','031-123-4567'],
    ['0641234567','064-123-4567'],['07012345678','070-1234-5678'],['050712345678','0507-1234-5678'],
    ['05012345678','050-1234-5678'],['+82 10-1234-5678','010-1234-5678'],['０１０－１２３４－５６７８','010-1234-5678']]){
    const c=await create({alias:'형식 확인',phone:input});assert.equal(c.phone,display);assert.equal(c.phone_status,'saved')
  }
})

test('invalid phones are rejected without echoing numbers and writes are atomic',async t=>{
  const {api,create}=await setup(t),c=await create({alias:'기존'})
  for(const phone of ['12345678','010123456','02123456','0351234567','0701234567','08012345678','050123','010123456789','01012345678 내선 1',12345678,{},['01012345678']]){
    const res=await api('POST','/api/customers',{alias:'잘못된 번호',phone});assert.equal(res.status,400);assert.doesNotMatch(JSON.stringify(res.data),/010123|021234|035123|070123|080123|050123/)
  }
  const res=await api('PATCH',`/api/customers/${c.id}`,{alias:'바꾸면 안 됨',phone:'010123456'})
  assert.equal(res.status,400);assert.equal((await api('GET',`/api/customers/${c.id}`)).data.customer.alias,'기존')
  assert.equal((await api('GET','/api/customers')).data.customers.length,1)
})

test('phone ciphertext and HMAC persist without plaintext in SQLite files or API fields',async t=>{
  const dir=temporary(t),filename=path.join(dir,'phone.sqlite'),{store,api,create}=await setup(t,{filename})
  const a=await create({alias:'암호화',phone:'010-1234-5678'}),b=await create({alias:'중복',phone:'01012345678'})
  const rows=store.db.prepare('SELECT * FROM customers').all()
  assert.notEqual(rows[0].phone_ciphertext,rows[1].phone_ciphertext);assert.equal(rows[0].phone_hmac,rows[1].phone_hmac)
  assert.match(rows[0].phone_hmac,/^[a-f0-9]{64}$/)
  assert.doesNotMatch(JSON.stringify(rows),/01012345678|010-1234-5678/)
  for(const url of ['/api/customers',`/api/customers/${a.id}`,'/api/customer/home']){
    const res=await api('GET',url);assert.equal(res.status,200);assert.doesNotMatch(JSON.stringify(res.data),/phone_ciphertext|phone_hmac/)
  }
  store.db.pragma('wal_checkpoint(TRUNCATE)')
  for(const file of [filename,filename+'-wal'])assert.equal(readFileSync(file).includes(Buffer.from('01012345678')),false)
  assert.equal((await api('GET',`/api/customers/${b.id}`)).data.customer.phone,'010-1234-5678')
})

test('missing or malformed keys disable only phone writes and allow clearing saved phones',async t=>{
  for(const key of ['',undefined,'bad','1'.repeat(63),'g'.repeat(64)])await t.test(String(key),async t=>{
    // Empty key is explicit so tests never depend on a workstation key.
    const {api,create,store}=await setup(t,{key:key??''})
    assert.equal((await api('GET','/api/customer/settings')).data.phone_enabled,false)
    const c=await create({alias:'키 없음',kind:'seller'});assert.equal(c.phone,null);assert.equal(c.phone_status,'disabled')
    const rejected=await api('PATCH',`/api/customers/${c.id}`,{phone:'01012345678'});assert.equal(rejected.status,400);assert.equal(rejected.data.error.code,'phone_disabled')
    const reader=createCustomerStore(store,{now,dataKey})
    reader.patch(c.id,{phone:'01012345678'})
    assert.equal((await api('PATCH',`/api/customers/${c.id}`,{note:'번호 외 수정 가능'})).status,200)
    const cleared=await api('PATCH',`/api/customers/${c.id}`,{phone:''});assert.equal(cleared.status,200)
    assert.equal(store.db.prepare('SELECT phone_ciphertext FROM customers WHERE id=?').get(c.id).phone_ciphertext,null)
  })
})

test('wrong keys and damaged ciphertext affect only each unreadable phone',async t=>{
  const {store,api,create}=await setup(t)
  const c=await create({alias:'기존 기록',phone:'01012345678',note:'남겨야 할 메모',conditions:[{complex_no:'900101',trade_type:'A1'}]})
  const wrong=createCustomerStore(store,{now,dataKey:otherKey})
  let read=wrong.detail(c.id);assert.equal(read.phone_status,'unreadable');assert.equal(read.phone,null);assert.equal(read.note,c.note);assert.deepEqual(read.conditions,c.conditions)
  wrong.patch(c.id,{note:'키와 무관한 수정'})
  assert.equal((await api('GET',`/api/customers/${c.id}`)).data.customer.phone_status,'saved')
  store.db.prepare("UPDATE customers SET phone_ciphertext='damaged' WHERE id=?").run(c.id)
  read=(await api('GET',`/api/customers/${c.id}`)).data.customer;assert.equal(read.phone_status,'unreadable');assert.equal(read.note,'키와 무관한 수정')
  const repaired=await api('PATCH',`/api/customers/${c.id}`,{phone:'01000000000'});assert.equal(repaired.data.customer.phone,'010-0000-0000')
})

test('duplicate warnings list other customers without blocking, including patch and clearing',async t=>{
  const {api,create}=await setup(t),a=await create({alias:'먼저',phone:'01012345678'})
  const b=await api('POST','/api/customers',{alias:'같은 번호',phone:'010 1234 5678'})
  assert.equal(b.status,201);assert.deepEqual(b.data.duplicate_phone,[{id:a.id,alias:'먼저'}]);assert.equal(b.data.duplicate_alias,false)
  const patch=await api('PATCH',`/api/customers/${a.id}`,{phone:'01012345678'})
  assert.deepEqual(patch.data.duplicate_phone,[{id:b.data.customer.id,alias:'같은 번호'}])
  assert.deepEqual((await api('PATCH',`/api/customers/${a.id}`,{phone:null})).data.duplicate_phone,[])
})

test('suffix search needs at least four digits and combines with status and representative group',async t=>{
  const {api,create}=await setup(t)
  const seller=await create({alias:'매도 고객',kind:'seller',phone:'01012345678',next_contact_date:'2026-10-24'})
  const landlord=await create({alias:'임대 고객',kind:'landlord',phone:'0212345678',status:'paused'})
  const buyer=await create({alias:'매수 고객',kind:'buyer',phone:'07000005678',next_contact_date:'2026-10-25'})
  for(const kind of ['jeonse','monthly'])await create({alias:kind,kind})
  const unknown=await create({alias:'구분 없음'})
  const ids=async query=>(await api('GET','/api/customers?'+query)).data.customers.map(c=>c.id).sort()
  assert.deepEqual(await ids('q=5678'),[seller.id,buyer.id].sort())
  assert.deepEqual(await ids('q=45678&group=listing'),[seller.id])
  assert.deepEqual(await ids('q=5678&status=all&group=listing'),[seller.id,landlord.id].sort())
  assert.deepEqual(await ids('q=678'),[]);assert.deepEqual(await ids('q=매수'),[buyer.id])
  assert.equal((await ids('group=seeking')).length,3);assert.equal((await ids('status=all')).includes(unknown.id),true)
  assert.equal((await api('GET','/api/customers?group=invalid')).status,400)
  assert.equal((await api('GET','/api/customers?group=listing&group=seeking')).status,400)
  const home=(await api('GET','/api/customer/home')).data
  assert.deepEqual(home.due.map(c=>c.id),[seller.id,buyer.id]);assert.equal(home.counts.overdue,1);assert.equal(home.counts.today,1)
})

test('phone-shaped text is refused with the exact message in all writable notes',async t=>{
  const {api,create}=await setup(t),c=await create({alias:'메모 보호'})
  for(const phone of ['01012345678','+82 (0)10-1234-5678','0 1 0-1234-5678'])for(const [method,url,body] of [
    ['POST','/api/customers',{alias:phone}],['PATCH',`/api/customers/${c.id}`,{note:phone}],
    ['POST',`/api/customers/${c.id}/consultations`,{note:phone}],
    ['POST',`/api/customers/${c.id}/properties`,{complex_no:'900101',trade_type:'A1',note:phone}]]){
    const r=await api(method,url,body);assert.equal(r.status,400);assert.equal(r.data.error.message,'전화번호는 전화번호 칸에 적어 주세요')
  }
})

test('suffix normalization keeps exact alias searches with compatibility characters working',async t=>{
  const {api,create}=await setup(t)
  for(const alias of ['ＡBC 고객','㈜ 고객','① 고객']) {
    const customer=await create({alias})
    const response=await api('GET','/api/customers?q='+encodeURIComponent(alias))
    assert.deepEqual(response.data.customers.map(c=>c.id),[customer.id])
  }
  const customer=await create({alias:'번호 검색',phone:'01012345678'})
  const response=await api('GET','/api/customers?q='+encodeURIComponent('５６７８'))
  assert.deepEqual(response.data.customers.map(c=>c.id),[customer.id])
})

test('properties validate persisted areas, trade prices and fields, and preserve existing API fields',async t=>{
  const {api,create,store}=await setup(t);savedAreas(store)
  const c=await create({alias:'갈아타기',kind:'seller',phone:'01012345678',next_contact_date:'2026-10-25',conditions:[{complex_no:'900101',trade_type:'A1'}]})
  const base=`/api/customers/${c.id}/properties`
  const res=await api('POST',base,{complex_no:'900101',trade_type:'A1',dong:'3305',floor:'중/15',ho:'101',exclusive_key:84,price:110000,note:'방문 협의'})
  assert.equal(res.status,201);const p=res.data.property
  assert.equal(p.status,'active');assert.equal(p.price,110000);assert.equal(p.exclusive_key,84);assert.equal(p.complex_name,'저장 단지');assert.equal(p.complex_hidden,false)
  const detail=(await api('GET',`/api/customers/${c.id}`)).data.customer
  for(const field of ['id','alias','kind','status','note','next_contact_date','created_at','updated_at','conditions','consultations'])assert.deepEqual(detail[field],c[field])
  assert.deepEqual(detail.properties,[p])
  for(const list of [(await api('GET','/api/customers')).data.customers,(await api('GET','/api/customer/home')).data.due]){
    assert.equal(list[0].property_count,1);assert.deepEqual(list[0].first_property,p);assert.equal(list[0].condition_count,1);assert.ok(list[0].first_condition);assert.equal(list[0].last_record_date,null)
  }
  for(const patch of [{price:-1},{price:1.1},{price:10000001},{deposit:0},{trade_type:'sale'},{status:'done'},
    {exclusive_key:999},{exclusive_key:0},{exclusive_key:'84'},{complex_no:'999'}, {dong:'가'.repeat(21)},{floor:8},{ho:{}},{note:'가'.repeat(201)},{extra:true}]){
    const r=await api('PATCH',`${base}/${p.id}`,patch);assert.equal(r.status,400,JSON.stringify(patch))
  }
  const jeonse=await api('PATCH',`${base}/${p.id}`,{trade_type:'B1',deposit:35000,status:'paused'})
  assert.equal(jeonse.status,200);assert.equal(jeonse.data.property.price,null);assert.equal(jeonse.data.property.deposit,35000)
  const monthly=await api('PATCH',`${base}/${p.id}`,{trade_type:'B2',rent:80,status:'closed'})
  assert.equal(monthly.data.property.deposit,35000);assert.equal(monthly.data.property.rent,80)
  assert.equal((await api('POST',base,{complex_no:'333',trade_type:'B2',exclusive_key:84})).status,400)
  const empty=await api('POST',base,{complex_no:'333',trade_type:'B2',deposit:0,rent:0})
  assert.equal(empty.status,201);assert.equal(empty.data.property.exclusive_key,null)
  assert.equal((await api('DELETE',`${base}/${p.id}`)).status,200)
  assert.equal((await api('GET',`/api/customers/${c.id}`)).data.customer.properties.length,1)
})

test('properties cap at ten and keep hidden-complex records editable with ownership checks',async t=>{
  const {api,create,store}=await setup(t),a=await create({alias:'집 열 채'}),b=await create({alias:'다른 고객'})
  const url=`/api/customers/${a.id}/properties`,input={complex_no:'900101',trade_type:'A1'}
  let first
  for(let i=0;i<10;i++){const r=await api('POST',url,input);assert.equal(r.status,201);first??=r.data.property}
  assert.equal((await api('POST',url,input)).status,409)
  store.hideComplex('900101')
  const detail=(await api('GET',`/api/customers/${a.id}`)).data.customer
  assert.equal(detail.properties.length,10);assert.ok(detail.properties.every(p=>p.complex_hidden))
  assert.equal((await api('PATCH',`${url}/${first.id}`,{note:'숨긴 집 메모 수정'})).status,200)
  assert.equal((await api('POST',`/api/customers/${b.id}/properties`,input)).status,400)
  for(const method of ['PATCH','DELETE'])assert.equal((await api(method,`/api/customers/${b.id}/properties/${first.id}`,method==='PATCH'?{note:'다른 사람'}:undefined)).status,404)
  assert.equal((await api('DELETE',`${url}/${first.id}`)).status,200)
})

test('new customer APIs require a session and same-origin writes',async t=>{
  const {api,request,create}=await setup(t),c=await create({alias:'인증'}),url=`/api/customers/${c.id}/properties`
  for(const [method,route,body] of [['GET','/api/customer/settings'],['POST',url,{complex_no:'900101',trade_type:'A1'}],['PATCH',url+'/missing',{}],['DELETE',url+'/missing']]){
    assert.equal((await request(method,route,body)).status,401)
    if(method!=='GET')assert.equal((await api(method,route,body,{origin:'https://other.invalid'})).status,403)
  }
  assert.equal((await api('GET','/api/customer/settings')).data.phone_enabled,true)
})

const legacyTables=['customers','customer_conditions','consultations','match_events','match_scans']
function legacy(t,{brokenFK=false}={}){
  const filename=path.join(temporary(t),'legacy.sqlite'),db=new Database(filename)
  db.pragma('foreign_keys=OFF')
  db.exec('CREATE TABLE complexes(complex_no TEXT PRIMARY KEY,name TEXT NOT NULL,hidden_at TEXT)')
  db.prepare('INSERT INTO complexes VALUES (?,?,NULL)').run('900101','기존 단지')
  db.exec(readFileSync(new URL('./fixtures/customers/customer-schema-v1.sql',import.meta.url),'utf8'))
  db.exec(`INSERT INTO customers VALUES ('legacy','기존 고객','buyer','active','기존 메모','2026-10-25','created','updated');
    INSERT INTO customers VALUES ('second','다음 고객',NULL,'paused','','2026-10-26','created2','updated2');
    INSERT INTO customer_conditions VALUES ('condition','legacy','900101','A1','[84]',100000,200000,NULL,NULL,NULL,NULL,'cc','cu');
    INSERT INTO consultations VALUES ('consult','legacy','consultation','2026-10-24','방문 약속',NULL,NULL,NULL,NULL,'r1');
    INSERT INTO consultations VALUES ('sent','legacy','sent','2026-10-25','매물 안내','{"price":110000,"article_nos":["ad"]}','job','900101','group','r2');
    INSERT INTO match_scans VALUES ('job','900101','old','compared','기존 소식 비교','j1','s1');
    INSERT INTO match_events VALUES ('event','legacy','job','900101','group','old','new_ad','sent','["condition"]','["ad"]','[]',0,0,'기존 소식','{"price":110000}','e1','e2','sent');`)
  if(brokenFK)db.prepare("UPDATE customer_conditions SET customer_id='missing'").run()
  db.pragma('foreign_keys=ON')
  return {db,filename}
}
function content(db){return Object.fromEntries(legacyTables.map(name=>[name,db.prepare(`SELECT rowid,* FROM ${name} ORDER BY rowid`).all()]))}
function originalContent(db,before){return Object.fromEntries(legacyTables.map(name=>[name,db.prepare(`SELECT ${Object.keys(before[name][0]).join(',')} FROM ${name} ORDER BY rowid`).all()]))}

function legacyV1(t,options) {
  const saved=legacy(t,options)
  saved.db.exec('ALTER TABLE customers ADD COLUMN phone_ciphertext TEXT; ALTER TABLE customers ADD COLUMN phone_hmac TEXT; PRAGMA user_version=1')
  // Non-contiguous rowids and encrypted payloads must survive ALTER and restart.
  saved.db.exec('UPDATE customers SET rowid=rowid+40')
  saved.db.prepare('UPDATE customers SET phone_ciphertext=?,phone_hmac=? WHERE id=?').run('opaque ciphertext','opaque hash','legacy')
  return saved
}

test('first contact v1 migration preserves five tables and rowids, leaves dates null and is idle on restart',t=>{
  const {db}=legacyV1(t),before=content(db)
  t.after(()=>db.close())
  initializeCustomers(db)
  assert.equal(db.pragma('user_version',{simple:true}),3)
  assert.deepEqual(originalContent(db,before),before)
  assert.deepEqual(db.prepare('SELECT first_contact_date FROM customers ORDER BY rowid').all(),[{first_contact_date:null},{first_contact_date:null}])
  assert.deepEqual(db.pragma('foreign_key_check'),[])
  assert.equal(db.pragma('foreign_keys',{simple:true}),1)
  const schema=db.prepare('SELECT * FROM sqlite_schema ORDER BY name').all(),after=content(db),changes=db.prepare('SELECT total_changes() n').get().n
  initializeCustomers(db)
  assert.equal(db.prepare('SELECT total_changes() n').get().n,changes)
  assert.deepEqual(content(db),after);assert.deepEqual(db.prepare('SELECT * FROM sqlite_schema ORDER BY name').all(),schema)
})

test('first contact schema starts new databases at the latest version and SQL CHECK rejects non-date shapes',t=>{
  const store=openStore({filename:':memory:',complexes,now});t.after(()=>store.close())
  const {db}=store
  assert.equal(db.pragma('user_version',{simple:true}),3)
  assert.equal(db.pragma('table_info(customers)').find(c=>c.name==='first_contact_date')?.type,'TEXT')
  const {customer}=createCustomerStore(store,{now}).create({alias:'형식 검사'})
  for(const value of ['20261118','2026-1-01','abcd-ef-gh','2026-11-180','']) {
    assert.throws(()=>db.prepare('UPDATE customers SET first_contact_date=? WHERE id=?').run(value,customer.id),/CHECK constraint failed/)
  }
  for(const value of [null,'2026-11-18']) {
    db.prepare('UPDATE customers SET first_contact_date=? WHERE id=?').run(value,customer.id)
    assert.equal(db.prepare('SELECT first_contact_date FROM customers WHERE id=?').get(customer.id).first_contact_date,value)
  }
})

test('first contact v1 migration rolls back ALTER, all content and version on protected-row or null mismatch',async t=>{
  for(const corruption of ["UPDATE consultations SET note='훼손' WHERE id='consult'","UPDATE customers SET first_contact_date='2026-11-18'"])await t.test(corruption.split(' ')[1],t=>{
    const {db}=legacyV1(t),before=content(db),schema=db.prepare('SELECT * FROM sqlite_schema ORDER BY name').all()
    t.after(()=>db.close())
    const exec=db.exec.bind(db),logs=[]
    t.mock.method(console,'error',message=>logs.push(message))
    db.exec=function(sql){const result=exec(sql);if(/ADD COLUMN first_contact_date/i.test(sql))exec(corruption);return result}
    assert.throws(()=>initializeCustomers(db),error=>{assert.match(error.message,/이전 실패/);assert.doesNotMatch(error.message,/기존 고객|기존 메모|훼손|opaque/);return true})
    assert.deepEqual(content(db),before);assert.deepEqual(db.prepare('SELECT * FROM sqlite_schema ORDER BY name').all(),schema)
    assert.equal(db.pragma('user_version',{simple:true}),1);assert.equal(db.pragma('foreign_keys',{simple:true}),1)
    assert.doesNotMatch(logs.join('\n'),/기존 고객|기존 메모|훼손|opaque/)
  })
})



test('v1 file migration preserves every row, reference, sent copy and order; restart changes nothing',t=>{
  const {db,filename}=legacy(t),before=content(db)
  initializeCustomers(db)
  assert.deepEqual(originalContent(db,before),before);assert.deepEqual(db.pragma('foreign_key_check'),[]);assert.equal(db.pragma('foreign_keys',{simple:true}),1)
  assert.ok(db.pragma('table_info(customers)').some(c=>c.name==='phone_ciphertext'))
  assert.equal(db.pragma('user_version',{simple:true}),3)
  const changes=db.prepare('SELECT total_changes() n').get().n,schema=db.prepare("SELECT * FROM sqlite_schema ORDER BY name").all()
  initializeCustomers(db)
  assert.equal(db.prepare('SELECT total_changes() n').get().n,changes);assert.deepEqual(db.prepare("SELECT * FROM sqlite_schema ORDER BY name").all(),schema)
  db.close()
  const reopened=openStore({maxGroups:300,filename,now});t.after(()=>reopened.close())
  assert.deepEqual(originalContent(reopened.db,before),before);assert.deepEqual(reopened.db.pragma('foreign_key_check'),[])
  for(const kind of ['buyer','jeonse','monthly','seller','landlord'])reopened.db.prepare('UPDATE customers SET kind=? WHERE id=?').run(kind,'legacy')
})

test('migration rolls back the complete table replacement on a post-copy mismatch',t=>{
  const {db}=legacy(t),before=content(db),schema=db.prepare("SELECT * FROM sqlite_schema ORDER BY name").all()
  t.after(()=>db.close())
  const originalExec=db.exec.bind(db)
  db.exec=function(sql){const result=originalExec(sql);if(/RENAME TO customers/i.test(sql))originalExec("UPDATE customers SET alias='훼손' WHERE id='legacy'");return result}
  assert.throws(()=>initializeCustomers(db),/이전/)
  assert.deepEqual(content(db),before);assert.deepEqual(db.prepare("SELECT * FROM sqlite_schema ORDER BY name").all(),schema)
  assert.equal(db.pragma('user_version',{simple:true}),0);assert.equal(db.pragma('foreign_keys',{simple:true}),1)
})


