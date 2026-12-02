import {test} from 'node:test'
import assert from 'node:assert/strict'
import {validateCustomer,validateConsultation} from '../server/customers/validation.js'

test('phone validation accepts appointment dates, prices and area notes in every free-text field',async t=>{
  const allowed=['2026-10-24 10:00 방문 약속','2026.10.24 10시 통화','10/24 14시 재통화',
    '보증금 1500 2000 사이','1800 2500 정도','보증금 1500-2000','1588-1234',
    '보증금 2억 3000 월세 100','15억 8000 이하','3305동 1/15','84㎡ 10억~11억',
    '901012345678','010123456789','915881234','158812345','9821012345678','8210123456789']
  for(const value of allowed)await t.test(value,()=>{
    assert.equal(validateCustomer({alias:value}).alias,value)
    assert.equal(validateCustomer({alias:'고객',note:value}).note,value)
    assert.equal(validateConsultation({note:value},'2026-10-24').note,value)
  })
})

test('phone validation rejects standalone phone tokens in every free-text field',async t=>{
  const phones=['010-1234-5678','010 1234 5678','01012345678','02-123-4567','031-123-4567',
    '+82 10-1234-5678','+82-10-1234-5678','0507-1234-5678','0505 123 4567',
    '+82 507 1234 5678','050-1234-5678','+82 50 1234 5678','(02) 123 4567','０１０－１２３４－５６７８']
  for(const phone of phones)await t.test(phone,()=>{
    for(const value of [phone,`연락 ${phone} 부탁`]) {
      const isPhoneError=error=>error.code==='invalid_request'&&error.message==='전화번호는 전화번호 칸에 적어 주세요'
      assert.throws(()=>validateCustomer({alias:value}),isPhoneError)
      assert.throws(()=>validateCustomer({alias:'고객',note:value}),isPhoneError)
      assert.throws(()=>validateConsultation({note:value},'2026-10-24'),isPhoneError)
    }
  })
})

test('Korean day boundary and decimal eok conversion never use the device timezone or floating point rounding',async()=>{
  const {koreanDate,eokToManwon}=await import('../server/customers/validation.js')
  assert.equal(koreanDate(new Date('2026-10-23T14:59:59.999Z')),'2026-10-23')
  assert.equal(koreanDate(new Date('2026-10-23T15:00:00.000Z')),'2026-10-24')
  for(const [input,want] of [['28.5',285000],['0.01',100],['28.05',280500],['1000',10000000],['0',0]])assert.equal(eokToManwon(input),want)
  for(const input of ['1.001','-1','1000.01','Infinity','1e2','1,000'])assert.throws(()=>eokToManwon(input))
})

test('pure matching handles all trades, both inclusive price ends, all areas and complex identity',async()=>{
  const {matchesCondition}=await import('../server/customers/matching.js')
  const row={complex_no:'900101',trade_type:'B2',exclusive_key:84,price:0,deposit:10000,rent:300}
  const condition={complex_no:'900101',trade_type:'B2',exclusive_keys:[],deposit_min:10000,deposit_max:10000,rent_min:300,rent_max:300}
  assert.equal(matchesCondition(row,condition),true)
  for(const patch of [{complex_no:'1'},{trade_type:'A1'},{exclusive_keys:[59]},{rent_max:299},{deposit_min:10001}])assert.equal(matchesCondition(row,{...condition,...patch}),false)
  assert.equal(matchesCondition({...row,trade_type:'B1',deposit:120000},{complex_no:'900101',trade_type:'B1',exclusive_keys:[84],deposit_max:120000}),true)
  assert.equal(matchesCondition({...row,trade_type:'A1',price:285000},{complex_no:'900101',trade_type:'A1',price_min:285000,price_max:285000}),true)
})
