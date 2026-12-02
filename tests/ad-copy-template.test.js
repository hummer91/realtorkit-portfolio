// 보호: 초안의 글자 수·층 공개·조각 순서 계약은 수집과 고객관리 시험에서 검사하지 않는다.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {adCopyFields,buildTemplate,floorBand,floorFromUnit} from '../src/ad-copy/template.js'

const now=new Date('2026-11-22T01:00:00Z')
const input={
  type:'59A',trade_type:'B1',deposit:55000,dong:'110동',unit:'1203',floor:12,total_floors:14,
  headline:'꿀매물',exact_floor:true,exclusive_m2:59.89,memo:'조합원 물건',
  balance:'until',balance_date:'2026-12-29',
  options:[
    {id:'system_aircon',count:4},{id:'entrance_partition'},{id:'induction'},
    {id:'dishwasher'},{id:'bidet',count:2},{id:'built_in_wardrobe',count:2},
  ],
}

test('the default title and detail match the supplied sample with the three approved edits',()=>{
  const fixture=readFileSync(new URL('./fixtures/ad-copy/template-example.txt',import.meta.url),'utf8').trimEnd()
  const draft=buildTemplate(input,now)
  assert.equal(draft.version,'ad-template-v2')
  assert.deepEqual(draft,buildTemplate(input,now))
  assert.equal(draft.fields.title+'\n'+draft.fields.detail,fixture)
  assert.equal(draft.lines[0].text,'59A타입 전세 5억 5천 | 110동 12층')
  assert.equal(draft.lines[0].section,'intro')
  assert.equal(new Set(draft.lines.map(line=>line.id)).size,draft.lines.length)
  const original=draft.fields.detail.replace('조합원 물건','조합원 물건으로 풍부한 옵션 구성')
    .replace('인덕션 설치\n👉 식기세척기 설치','인덕션 및 식기세척기 설치')
    .replace('방 2곳 붙박이장 설치','방 2곳 모두 붙박이장 설치')
  const unchanged=original.split('\n').filter(line=>line&&draft.fields.detail.split('\n').includes(line))
  assert.equal(original.split('\n').filter(Boolean).length,21)
  assert.equal(unchanged.length,18)
  assert.deepEqual(adCopyFields.map(({id,kind,maxChars})=>[id,kind,maxChars]),[
    ['title','line',40],['detail','multiline',null],
  ])
})

test('missing inputs omit their lines and area supplies the missing type',()=>{
  const {fields}=buildTemplate({
    exclusive_m2:59.89,dong:'110',floor:10,total_floors:15,trade_type:'B1',memo:'앞, , 뒤',
  })
  assert.equal(fields.title,'59타입 전세 | 110동 중층')
  assert.match(fields.detail,/👉 앞\n👉 뒤/)
  assert.doesNotMatch(fields.detail,/남향|🏠|잔금|보증금|undefined/)
  assert.equal(buildTemplate({}).fields.title,'')
  for (const type of ['59A타입','25평','59㎡','59형']) {
    assert.equal(buildTemplate({type}).fields.title,type)
  }
})

test('the title omits the second high-floor label and honors the exact floor toggle',()=>{
  assert.equal(buildTemplate({...input,exact_floor:false}).fields.title,'고층 꿀매물 | 59A타입 전세 5억 5천 | 110동')
  assert.match(buildTemplate({...input,exact_floor:false}).fields.detail,/🏡 .*110동 고층\n.*\n✨ [^\n]+\n👉 110동 선호도 높은 고층부\(총 14층\)/)
  assert.match(buildTemplate({...input,floor:10,total_floors:15,exact_floor:false}).fields.title,/110동 중층$/)
  assert.match(buildTemplate({...input,floor:5,total_floors:15,exact_floor:false}).fields.title,/110동 저층$/)
  assert.deepEqual([5,6,10,11].map(floor=>floorBand(floor,15)),['저','중','중','고'])
  assert.deepEqual(['302','101','3e2'].map(floorFromUnit),[3,1,null])
})

test('39 and 40 characters fit; 41 drops the decoration first, then high-floor if needed',()=>{
  const facts={...input,type:'59A',headline:'장식'}
  const draft=buildTemplate(facts)
  const length=[...draft.fields.title].length
  for (const expected of [39,40,41]){
    const result=buildTemplate({...facts,type:'59A'+'가'.repeat(expected-length)})
    assert.equal([...result.fields.title].length,expected===41?38:expected)
    assert.match(result.fields.title,expected===41?/^고층 \| /:/^고층 장식 \| /)
    assert.equal(Boolean(result.warnings.title),expected===41)
  }
  const noHigh=buildTemplate({...facts,type:'가'.repeat(11),dong:'1'.repeat(10)})
  assert.doesNotMatch(noHigh.fields.title,/^고층|장식/)
  assert.ok(noHigh.warnings.title)
  const tooLong=buildTemplate({...facts,dong:'1'.repeat(30)})
  assert.ok(tooLong.fields.title.length>40)
  assert.ok(tooLong.warnings.title)
})

test('short prices in headlines and full prices in detail cover the three trades',()=>{
  for (const [facts,short,full] of [
    [{trade_type:'A1',price:80000},'매매 8억','매매가 8억 원'],
    [{trade_type:'A1',price:85000},'매매 8억 5천','매매가 8억 5,000만 원'],
    [{trade_type:'B1',deposit:55500},'전세 5억 5,500','전세보증금 5억 5,500만 원'],
    [{trade_type:'B1',deposit:9000},'전세 9천','전세보증금 9,000만 원'],
    [{trade_type:'B1',deposit:3500},'전세 3,500','전세보증금 3,500만 원'],
    [{trade_type:'B2',deposit:10000,rent:150},'월세 1억/150','보증금 1억 원 · 월세 150만 원'],
    [{trade_type:'B2',deposit:0,rent:50},'월세 0/50','보증금 0만 원 · 월세 50만 원'],
  ]) {
    const {fields}=buildTemplate(facts)
    assert.equal(fields.title,short)
    assert.ok(fields.detail.includes('🏡 '+short),fields.detail)
    assert.ok(fields.detail.includes('👉 '+full),fields.detail)
  }
})

test('option counts, other options and the 0–3 option boundaries follow the template',()=>{
  for (let count=0;count<=3;count++){
    const {fields}=buildTemplate({...input,options:input.options.slice(0,count),other_options:'  '})
    assert.equal(fields.detail.includes('🏠'),count>0)
    assert.equal(fields.detail.includes('시스템에어컨 4대 등 생활 편의 옵션 완비'),count>=2)
    assert.equal(fields.detail.includes('다양한 옵션을 갖춘'),count>=3)
    assert.equal(fields.detail.includes('실속 있는 집'),count>=3)
  }
  const {fields}=buildTemplate({...input,options:[input.options[5]],other_options:'선반, , 커튼'})
  assert.match(fields.detail,/방 2곳 붙박이장 등 생활 편의 옵션 완비/)
  assert.match(fields.detail,/👉 방 2곳 붙박이장 설치\n👉 선반\n👉 커튼/)
})

test('dates compare the request year and balance and move-in modes select the right lines',()=>{
  const dates=buildTemplate({...input,move_in:'date',move_in_date:'2027-01-15',balance:'after'},now).fields.detail
  assert.match(dates,/2027년 1월 15일 입주 가능\n👉 12월 29일 이후 잔금 가능/)
  assert.match(buildTemplate({...input,move_in:'now',balance:'negotiable'},now).fields.detail,
    /즉시 입주 가능\n👉 잔금 일정 협의 가능/)
  assert.match(buildTemplate({...input,move_in:'negotiable',balance:'none'},now).fields.detail,
    /입주 일정 협의 가능\n👉 상세 조건 및 방문 일정 개별 상담 가능/)
})


test('the title omits emoji and the template free text omits unit and phone details',()=>{
  const {fields}=buildTemplate({
    ...input,type:'🇰🇷59A',dong:'🏡110동',headline:'1️⃣ 꿀매물',
    memo:'1203호 도어락 설치, 010-1234-5678',other_options:'1203 연락',
  })
  assert.equal(fields.title,'고층 꿀매물 | 59A타입 전세 5억 5천 | 110동 12층')
  assert.match(fields.detail,/도어락 설치/)
  assert.doesNotMatch(fields.detail,/1203|010-1234-5678/)
})

test('form amounts and manual area strings produce the same preview as normalized server input',()=>{
  const facts={exclusive_m2:'59.89',trade_type:'B2',deposit:'10000',rent:'150'}
  const {fields}=buildTemplate(facts)
  assert.equal(fields.title,'59타입 월세 1억/150')
  assert.match(fields.detail,/보증금 1억 원 · 월세 150만 원/)
  assert.doesNotMatch(buildTemplate({...facts,deposit:'',rent:''}).fields.detail,/보증금|월세 0/)
})
