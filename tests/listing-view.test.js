import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as view from '../src/listing-view.js'
const defaults={tradeTypes:['A1','B1','B2','other'],sort:'price',groupByArea:true,areaMode:'exclusive',allView:'complex'}
const chosen={tradeTypes:[],sort:'recent',groupByArea:false,areaMode:'naver',allView:'merged'}
const storage=(raw=null)=>({getItem:()=>raw,setItem:(key,value)=>{assert.equal(key,'realtorkit.listing-view');raw=value}})
test('선택 기억: 다섯 선택 저장·복원, 단지 선택 제외, 빈 거래유형도 복원',()=>{
 const s=storage();view.saveListingView(s,{...chosen,selected:'all'});assert.deepEqual(view.readListingView(s),chosen)
 assert.equal(JSON.parse(s.getItem()).selected,undefined)
 assert.deepEqual(view.readListingView(storage()),defaults)
})
test('접근 오류·JSON 오류·다른 형식은 모두 기본값, 쓰기 오류 무시',()=>{
 for(const raw of ['broken','null','[]','1','"text"','{}',JSON.stringify({v:3,...chosen})])assert.deepEqual(view.readListingView(storage(raw)),defaults)
 assert.deepEqual(view.readListingView({getItem(){throw Error('blocked')}}),defaults)
 assert.deepEqual(view.readListingView(null),defaults)
 assert.doesNotThrow(()=>view.saveListingView({setItem(){throw Error('quota')}},chosen))
 assert.doesNotThrow(()=>view.saveListingView(null,chosen))
})
test('한 항목만 잘못되면 그 항목만 기본값, 원본 불변·기본값 독립',()=>{
 for(const [key,bad] of Object.entries({tradeTypes:['A1','unknown'],sort:'price-desc',groupByArea:'false',areaMode:0,allView:'all'})){
  const s=storage();view.saveListingView(s,chosen);const value=JSON.parse(s.getItem());value[key]=bad
  assert.deepEqual(view.readListingView(storage(JSON.stringify(value))),{...chosen,[key]:defaults[key]})
 }
 const a=view.readListingView(null);a.tradeTypes.pop();assert.deepEqual(view.readListingView(null),defaults)
})
test('재개발 대지·연면적 기준을 저장하고 다른 보기 선택과 함께 복원한다',()=>{
 for(const areaMode of ['land','floor']){
  const s=storage();view.saveListingView(s,{...chosen,areaMode})
  assert.deepEqual(view.readListingView(s),{...chosen,areaMode})
 }
})

// Old complete selections gain other; narrower or empty selections stay narrow.
test('v1 migrates the other filter only when all three old trades were selected; writes v2',()=>{
 for(const [old,want] of [
  [['A1','B1','B2'],['A1','B1','B2','other']],
  [['B2','A1','B1','A1'],['B2','A1','B1','other']],
  [['A1','B2'],['A1','B2']],[[],[]],
 ]){
  const s=storage(JSON.stringify({v:1,...chosen,tradeTypes:old}))
  const restored=view.readListingView(s)
  assert.deepEqual(restored.tradeTypes,want)
  view.saveListingView(s,restored)
  assert.equal(JSON.parse(s.getItem()).v,2)
  assert.deepEqual(view.readListingView(s),restored)
 }
 for(const tradeTypes of [['other'],['A1','B1','B2'],[],['A1','B1','B2','other']]){
  const s=storage();view.saveListingView(s,{...chosen,tradeTypes})
  assert.deepEqual(view.readListingView(s).tradeTypes,tradeTypes)
 }
 assert.deepEqual(view.readListingView(storage(JSON.stringify({v:1,...chosen,tradeTypes:['other']}))).tradeTypes,defaults.tradeTypes)
})
