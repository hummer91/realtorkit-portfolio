// 보호: 전송 전 매물별 사실이 달라지는 문제는 템플릿 생성이나 게이트웨이 API 연결 시험으로 잡히지 않는다.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {buildMessage} from '../src/customer/message.js'

const fixture=name=>readFileSync(new URL(`./fixtures/message-polish/${name}.txt`,import.meta.url),'utf8')
const row=(article,fields)=>({
  complex_no:'23',complex_name:'햇살 3억 아파트',dong:'104',floor:'중/15',
  trade_type:'A1',exclusive_m2:84.97,supply_pyeong:33,price:65000,
  naver_url:`https://fin.land.naver.com/articles/${article}`,...fields,
})
const rows=[
  row('1234',{}),
  row('2345',{dong:'108',floor:'12/15',price:69000}),
  row('3456',{complex_no:'44',complex_name:'푸른마을 2단지',dong:'201',floor:'',
    exclusive_m2:59.91,supply_pyeong:null,trade_type:'B2',deposit:10000,rent:150}),
]

async function check(text,links=true) {
  const {checkMessagePolish,polishListings}=await import('../server/message-polish/check.js')
  return checkMessagePolish(text,{template:buildMessage(rows,{links}),listings:polishListings(rows,links),links})
}

test('allows unchanged prices with 원, missing data omitted, two rent amounts, floor range, complex digits and exact links',async()=>{
  const input=fixture('valid').trim()
  assert.deepEqual(await check('  ```text\r\n'+input.replaceAll('\n','\r\n')+'\r\n``` '),{text:input,reasons:[]})
  assert.deepEqual(await check(buildMessage(rows,{links:false}),false),{text:buildMessage(rows,{links:false}),reasons:[]})
})

for (const [name,item,kind,value,links] of [
  ['changed-price',1,'missing','6억 5,000만'],
  ['missing-listing',2,'structure',null],
  ['out-of-order',1,'structure',null],
  ['swapped-prices',2,'missing','6억 9,000만'],
  ['wrong-complex',1,'complex','푸른마을 2단지'],
  ['unexpected-heading',null,'structure',null],
  ['wrong-trade',1,'trade','전세'],
  ['extra-number',null,'extra','8억'],
  ['changed-link',1,'link','https://fin.land.naver.com/articles/1234'],
  ['valid',1,'link',null,false],
  ['unexpected-link',null,'link',null],
  ['phone',null,'phone',null],
  ['empty',null,'length',null],
  ['too-long',null,'length',null],
  ['changed-rent',3,'missing','월세 150만'],
  ['changed-floor',1,'missing','중/15층'],
  ['partial-number',1,'missing','6억 5,000만'],
  ['extra-number-in-listing',1,'extra','60㎡'],
]) test(`rejects ${name} (links=${links??true})`,async()=>{
  const result=await check(fixture(name),links)
  assert.equal(result.text,undefined)
  assert.ok(result.reasons.some(reason=>reason.item===item&&reason.kind===kind&&reason.value===value),JSON.stringify(result.reasons))
  for(const reason of result.reasons)assert.deepEqual(Object.keys(reason).sort(),['item','kind','value'])
})

test('detects Korean phone shapes with Unicode separators and private relay prefixes',async()=>{
  const input=fixture('valid').trim()
  for (const phone of ['+82 10–1234–5678','0507-1234-5678','０１０‑１２３４‑５６７８']) {
    const checked=await check(input+' '+phone)
    assert.ok(checked.reasons.some(reason=>reason.kind==='phone'&&reason.value===null),phone)
  }
})

test('rejects a query delimiter added to an otherwise identical URL',async()=>{
  const result=await check(fixture('valid').replace('/1234\n','/1234?\n'))
  assert.ok(result.reasons.some(reason=>reason.item===1&&reason.kind==='link'))
})

test('rejects signed prices and areas if the original numbers are unsigned',async()=>{
  for (const [original,changed] of [['6억 5,000만','-6억 5,000만'],['84.97㎡','−84.97㎡']]) {
    const result=await check(fixture('valid').replace(original,changed))
    assert.ok(result.reasons.some(reason=>reason.item===1&&reason.kind==='extra'&&reason.value===changed))
  }
})

test('does not echo a phone-shaped value in an extra metric reason',async()=>{
  const phone='01012345678'
  const result=await check(fixture('valid').replace('매매예요.','매매예요. '+phone+'동.'))
  assert.ok(result.reasons.some(reason=>reason.kind==='phone'))
  assert.ok(!JSON.stringify(result.reasons).includes(phone))
})
