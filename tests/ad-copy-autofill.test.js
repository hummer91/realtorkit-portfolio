// 보호: 광고 문구에 다른 층의 평형·향이 들어가거나 중개사가 고친 값이 덮이는 고장을 막는다.
// 서버의 집계·저장 테스트는 브라우저가 받은 자료로 어떤 값을 채울지 검증하지 않는다.
import test from 'node:test'
import assert from 'node:assert/strict'
import {areaKey,resolveAutofill,unitLine} from '../src/ad-copy/autofill.js'

const areaA={exclusive_m2:59.9,area_name:'80AA',supply_pyeong:24,listing_count:12}
const areaC={exclusive_m2:59.94,area_name:'80CC',supply_pyeong:24,listing_count:6}
const area74={exclusive_m2:74.5,area_name:'74B2',supply_pyeong:29,listing_count:5}
const dong_areas={
  '102':[{...areaC,direction_counts:{'남향':4,'남동향':1}}],
  '103':[{...areaA,direction_counts:{'동향':3,'남향':3}},{...area74,direction_counts:{}}],
}
const options={areas:[areaA,areaC,area74],dong_areas,line_memory:[]}
const row={dong:'102',line:'03',floor_from:0,floor_to:0,exclusive_m2:59.92,type_name:'59C',direction:'동향',source:'table'}
const resolve=(args={},memories=[])=>resolveAutofill({
  options:{...options,line_memory:memories},dong:'102동',unit:'1203',...args,
})

test('3~4자리 호수만 층과 두 자리 라인으로 읽는다',()=>{
  assert.deepEqual(unitLine('1203'),{floor:12,line:'03'})
  assert.deepEqual(unitLine('805'),{floor:8,line:'05'})
  assert.equal(unitLine('12'),null)
  assert.equal(unitLine('103호'),null)
})

test('표와 확정의 평형·향은 같은 동의 자동·추정보다 우선한다',()=>{
  assert.equal(resolve().area.source,'automatic')
  assert.equal(resolve().direction.source,'estimate')
  for (const source of ['table','confirmed']) {
    const memory={...row,source}
    const picked=resolve({},[memory])
    assert.equal(picked.area.source,source)
    assert.equal(picked.direction.source,source)
    assert.equal(picked.direction.value,'동향')
    assert.equal(picked.memory,memory)
  }
})

test('층범위 줄이 0·0 확정 줄보다 먼저이며 맞는 층범위가 없으면 0·0 줄을 쓴다',()=>{
  const general={...row,source:'confirmed'}
  const higher={...row,floor_from:4,floor_to:13,exclusive_m2:74.5,direction:'서향'}
  const lower={...row,floor_from:1,floor_to:3,direction:'남동향'}
  const rows=[general,higher,lower]
  assert.equal(resolve({unit:'303'},rows).memory,lower)
  assert.equal(resolve({unit:'403'},rows).memory,higher)
  assert.equal(resolve({unit:'1303'},rows).memory,higher)
  assert.equal(resolve({unit:'1403'},rows).memory,general)
  assert.equal(resolve({unit:'1403'},[higher,lower]).memory,null)
})

test('면적 허용차 경계에서 일치하고 타입 이름을 먼저, 매물 수를 다음으로 비교한다',()=>{
  assert.equal(resolve({},[{...row,exclusive_m2:59.95}]).area.value,areaC)
  assert.equal(resolve({},[{...row,exclusive_m2:59.95,type_name:'59X'}]).area.value,areaA)
  const custom=resolve({},[{...row,exclusive_m2:59.991}]).area
  assert.deepEqual(custom.value,{exclusive_m2:59.991,area_name:'59C'})
  assert.equal(custom.source,'table')
  assert.equal(resolve({},[{...row,exclusive_m2:null}]).area.source,'automatic')
})

test('표에 향이 비면 표로 고른 평형의 향만 추정한다',()=>{
  const state=resolve({},[{...row,direction:''}])
  assert.equal(state.area.source,'table')
  assert.deepEqual(state.direction,{value:'남향',source:'estimate',listingCount:6,votes:4})
})

test('여러 평형일 때 선택을 기다리고 자료 없음과 향 동률을 구별한다',()=>{
  assert.equal(resolve({dong:'103'}).area.reason,'multiple')
  assert.equal(resolve({dong:'104'}).area.reason,'no-data')
  assert.equal(resolve({dong:'103',edits:{area:areaA}}).direction.reason,'tie')
  assert.equal(resolve({dong:'103',edits:{area:area74}}).direction.reason,'no-data')
})

test('수정한 두 칸과 직접 비운 향을 보존하고 호수 변경에서는 다른 기억값을 제안한다',()=>{
  const memory=resolve({edits:{area:area74,direction:''},offerFields:['area','direction']},[row])
  assert.equal(memory.area.value,area74)
  assert.equal(memory.direction.value,'')
  assert.deepEqual(memory.offer,{area:areaC,direction:'동향'})
  assert.equal(resolve({edits:{area:areaC,direction:'동향'},offerFields:['area','direction']},[row]).offer,null)
  assert.equal(resolve({edits:{direction:'서향'}},[row]).offer,null)
})

test('동 변경은 수정 표시를 지우고 새 동의 자료로 다시 채운다',()=>{
  const state=resolve({dong:'103',edits:{area:areaC,direction:'서향'},dongChanged:true,offerFields:['area','direction']},[row])
  assert.equal(state.area.value,null)
  assert.equal(state.direction.value,'')
  assert.equal(state.offer,null)
  assert.equal(areaKey({exclusive_m2:'59.94',area_name:'80CC'}),areaKey(areaC))
  assert.notEqual(areaKey(areaA),areaKey(areaC))
})

test('확정한 평형 이름을 쓸 수 있으면 표에 남은 타입 이름이 덮지 않는다',()=>{
  const confirmed={...row,source:'confirmed',exclusive_m2:59.9,area_name:'80AA'}
  assert.equal(resolve({},[confirmed]).area.value,areaA)
})

test('타입은 층범위의 표·확정 기억에서 가져오며 전용면적이 없는 기억도 쓴다',()=>{
  const general={...row,source:'table',type_name:'59C'}
  const higher={...row,source:'confirmed',floor_from:10,floor_to:15,exclusive_m2:null,type_name:'59A1'}
  assert.deepEqual(resolve({},[general,higher]).type,{value:'59A1',source:'confirmed'})
  assert.deepEqual(resolve({unit:'903'},[general,higher]).type,{value:'59C',source:'table'})
})

test('기억에 타입이 없으면 선택한 전용면적의 정수를 쓰고 사람이 고치거나 비운 타입을 보존한다',()=>{
  assert.equal(resolve({},[{...row,type_name:''}]).type.value,'59')
  assert.equal(resolve({edits:{area:area74}}).type.value,'74')
  assert.equal(resolve({dong:'104'}).type.value,'')
  assert.deepEqual(resolve({edits:{type:'74B'}},[row]).type,{value:'74B'})
  assert.deepEqual(resolve({edits:{type:''}},[row]).type,{value:''})
  assert.deepEqual(resolve({edits:{type:'74B'},offerFields:['type']},[row]).offer,{type:'59C'})
  assert.equal(resolve({dongChanged:true,edits:{type:'74B'}},[row]).type.value,'59C')
})

test('입력 한도를 넘는 타입 기억은 출처를 남기고 전용면적 정수로 채운다',()=>{
  const memory={...row,type_name:'타입'.repeat(7)}
  const state=resolve({},[memory])
  assert.equal(state.type.value,'59')
  assert.equal(state.type.reason,'long-memory-type')
  assert.equal(state.memory.type_name,memory.type_name)
  assert.equal(resolve({edits:{type:'59C'},offerFields:['type']},[memory]).offer,null)
})
