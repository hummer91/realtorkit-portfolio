import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as model from '../src/customer/model.js'
import * as views from '../src/customer/views.js'
import {loadRoute} from '../src/customer/state.js'
const phone=await import('../src/customer/phone.js').catch(()=>({}))
const customer={id:'a',alias:'매도 손님',kind:'seller',status:'active',phone:'010-1234-5678',phone_status:'saved',conditions:[],consultations:[],properties:[],property_count:0}
const home={today:'2026-10-25',counts:{active:1,today:1,overdue:0},due:[customer],upcoming:[],total_customers:1}

test('stage1: phone payload accepts separators and identifies invalid input beside phone',()=>{
  const f=new FormData();f.set('alias','손님');f.set('phone','+82 10-1234-5678')
  assert.equal(model.customerPayload(f).phone,'+82 10-1234-5678')
  f.set('phone','123');assert.throws(()=>model.customerPayload(f),e=>e.field==='phone'&&/형식/.test(e.message))
  f.delete('phone');assert.equal(Object.hasOwn(model.customerPayload(f),'phone'),false,'disabled input must not overwrite phone')
})
test('stage1: normalized phone finds duplicates but excludes self and unreadable records',()=>{
  assert.equal(typeof phone.duplicatePhones,'function')
  const other={...customer,id:'b',alias:'<기존>'}
  assert.deepEqual(phone.duplicatePhones('+82 (10) 1234 5678',[customer,other,{...other,id:'c',phone_status:'unreadable'}],'a'),[other])
})
test('stage1: rendering offers phone fields, five kinds, locked and unreadable states',()=>{
  const html=views.renderNew({complexes:[],today:home.today,phoneEnabled:true,contactSupported:true})
  assert.match(html,/name="phone"/);assert.match(html,/고객이 알고 있는 번호만 저장하세요/);assert.match(html,/data-error="phone"/)
  assert.match(html,/value="seller"/);assert.match(html,/value="landlord"/);assert.match(html,/연락처에서 가져오기/)
  assert.doesNotMatch(views.renderNew({complexes:[],today:home.today,phoneEnabled:true,contactSupported:false}),/연락처에서 가져오기/)
  const locked=views.renderNew({complexes:[],today:home.today,phoneEnabled:false})
  assert.match(locked,/name="phone"[^>]*disabled/);assert.match(locked,/전화번호 저장 설정이 필요해요/)
  assert.match(views.renderDetail({...customer,phone:null,phone_status:'unreadable'},{today:home.today,phoneEnabled:true}),/다시 입력이 필요해요/)
})
test('stage1: today, list, detail have tel links; missing phones offer add; HTML is escaped',()=>{
  for(const html of [views.renderToday(home),views.renderCustomers([customer]),views.renderDetail(customer,{today:home.today,phoneEnabled:true})]){
    assert.match(html,/href="tel:01012345678"/);assert.match(html,/010-1234-5678/);assert.match(html,/복사/)
  }
  const absent=views.renderCustomers([{...customer,phone:null,phone_status:'none'}])
  assert.match(absent,/번호 추가/);assert.doesNotMatch(absent,/href="tel:/)
  assert.doesNotMatch(views.renderCustomers([{...customer,phone:'"><img>',phone_status:'unreadable'}]),/<img>/)
})
test('stage1: contact picker detects actual support, reads selected first values and never saves',async()=>{
  assert.equal(typeof phone.contactPickerSupported,'function')
  assert.equal(phone.contactPickerSupported({navigator:{}}),false)
  assert.equal(phone.contactPickerSupported({isSecureContext:true,navigator:{contacts:{select(){}}}}),false)
  const calls=[],env={isSecureContext:true,ContactsManager:function(){},navigator:{contacts:{select:async(...args)=>{calls.push(args);return [{name:['선택 손님','다른 이름'],tel:['010-0000-0000','010-1234-5678']}]}}}}
  assert.equal(phone.contactPickerSupported(env),true)
  assert.deepEqual(await phone.pickContact(env),{alias:'선택 손님',phone:'010-0000-0000'})
  assert.deepEqual(calls,[[['name','tel'],{multiple:false}]])
})
test('stage1: call return consumes only a recorded click after away and never assumes a conversation',()=>{
  assert.equal(typeof phone.createCallReturn,'function')
  const data=new Map(),storage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}
  const flow=phone.createCallReturn(storage);assert.equal(flow.resume(),null)
  flow.start('a');assert.equal(flow.resume(),null,'render or focus before leaving is not a return')
  flow.leave();assert.equal(flow.resume(),'a');assert.equal(flow.resume(),null,'consume exactly once')
  flow.start('b');flow.leave();assert.equal(phone.createCallReturn(storage).resume(),'b','reload preserves return')
})
test('stage1: listed property renders before conditions, summary counts homes, prices use API units',()=>{
  const property={id:'p',complex_no:'900101',complex_name:'검증 단지',trade_type:'A1',dong:'3305',exclusive_key:84,price:110000,status:'paused',note:'<메모>'}
  const c={...customer,properties:[property],first_property:property,property_count:2}
  const detail=views.renderDetail(c,{today:home.today,phoneEnabled:true})
  assert.ok(detail.indexOf('내놓은 집')<detail.indexOf('희망 조건'))
  assert.match(detail,/11억/);assert.match(detail,/&lt;메모&gt;/);assert.match(detail,/data-action="edit-property"/)
  const list=views.renderCustomers([c],{group:'listing'})
  assert.match(list,/외 1채/);assert.match(list,/data-customer-group="listing" aria-pressed="true"/)
  assert.match(list,/번호 뒷자리/)
})
test('stage1: property payload converts prices exactly, singular area and relevant fields only',()=>{
  assert.equal(typeof model.propertyPayload,'function')
  const f=new FormData();for(const [k,v]of Object.entries({complex_no:'900101',trade_type:'A1',exclusive_key:'84',price:'11.25',status:'active',dong:'3305',floor:'중/15',ho:'101',note:'방문 협의'}))f.set(k,v)
  assert.deepEqual(model.propertyPayload(f),{complex_no:'900101',trade_type:'A1',exclusive_key:84,price:112500,status:'active',dong:'3305',floor:'중/15',ho:'101',note:'방문 협의'})
  f.set('trade_type','B2');f.set('deposit','0.5');f.set('rent','120')
  const r=model.propertyPayload(f);assert.equal(r.deposit,5000);assert.equal(r.rent,120);assert.equal(Object.hasOwn(r,'price'),false)
  f.set('rent','1.5');assert.throws(()=>model.propertyPayload(f),e=>e.field==='rent')
})
test('stage1: property fields keep hidden saved area and permit clearing requested price',()=>{
  assert.equal(typeof views.propertyFields,'function')
  const html=views.propertyFields([],{complex_no:'900101',complex_hidden:true,complex_name:'숨긴 단지',exclusive_key:59,trade_type:'B2',deposit:0,rent:null})
  assert.match(html,/name="exclusive_key"[^>]*value="59"[^>]*checked/)
  assert.match(html,/name="deposit"[^>]*value="0"/);assert.match(html,/name="rent"[^>]*value=""/)
  assert.match(html,/보증금 \(억\)/);assert.match(html,/월세 \(만원\)/)
})
test('stage1: route data loads settings and sends server group, status and suffix query',async()=>{
  const calls=[],api=async url=>{calls.push(url);return url==='/api/customer/settings'?{phone_enabled:false}:url==='/api/customer/home'?home:{customers:[]}}
  const data=await loadRoute(api,{page:'customers'},{status:'all',query:'5678',group:'listing'})
  assert.equal(data.phoneEnabled,false);assert.ok(calls.includes('/api/customers?status=all&q=5678&group=listing'))
})
test('stage1: switching jeonse to monthly keeps a decimal deposit in 억 and reads it back',()=>{
  const f=new FormData();for(const [k,v]of Object.entries({complex_no:'900101',trade_type:'B2',deposit:'11.29',dong:'유지 동',status:'paused'}))f.set(k,v)
  const draft=model.propertyDraft(f,{},'B1')
  assert.equal(draft.deposit,112900)
  const html=views.propertyFields([],draft)
  assert.match(html,/name="deposit"[^>]*value="11.29"/);assert.match(html,/data-reading="deposit"[^>]*>= 11억 2,900만원</)
  const monthly=new FormData();for(const [key,value]of Object.entries({...draft,deposit:'11.29',rent:'95'}))monthly.set(key,value??'')
  assert.equal(model.propertyPayload(monthly).deposit,112900);assert.equal(model.propertyPayload(monthly).rent,95)
  const back=model.propertyDraft(monthly,{},'B2');assert.equal(back.deposit,112900);assert.equal(back.rent,95)
})
