// 보호: 잘못된 AI 줄과 사유가 복사 글에 섞이는 고장은 템플릿·게이트웨이 연결 시험만으로 잡히지 않는다.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {buildTemplate} from '../src/ad-copy/template.js'

const input={
  type:'59A',trade_type:'B1',deposit:55000,dong:'110',floor:12,total_floors:14,
  exact_floor:true,direction:'남향',memo:'조합원 물건',options:[{id:'system_aircon',count:4}],
}
const fixture=name=>readFileSync(new URL(`./fixtures/ad-copy/llm-lines-${name}.json`,import.meta.url),'utf8')

test('AI lines are kept, changed, added, omitted or excluded without copying reasons',async()=>{
  const {annotateCandidate}=await import('../server/ad-copy/annotate.js')
  const template=buildTemplate(input)
  const result=annotateCandidate(fixture('mixed'),template,input)
  const {fields,lines,invalid_count}=result
  assert.equal(fields.title,template.fields.title)
  assert.equal(fields.detail.split('\n')[0],template.fields.detail.split('\n')[0])
  assert.equal(invalid_count,4)
  assert.deepEqual(lines.filter(line=>line.status==='kept').map(line=>line.text),['남향 세대'])
  const changed=lines.find(line=>line.status==='changed')
  assert.equal(changed.original,'조합원 물건')
  assert.deepEqual(changed.sources,['special','options'])
  assert.equal(changed.reason,'특이사항과 옵션을 한 줄에 묶음')
  assert.equal(lines.find(line=>line.status==='added').reason,'사유 없음')
  assert.deepEqual(lines.filter(line=>line.status==='excluded').map(line=>line.flags),[
    ['new_number'],['evaluation'],['phone'],
  ])
  assert.ok(lines.some(line=>line.status==='omitted'&&line.text==='전세보증금 5억 5,000만 원'))
  assert.match(fields.detail,/👉 남향 세대\n👉 조합원 물건으로 풍부한 옵션 구성\n\n🏠 [^\n]+\n👉 시스템에어컨 4대 구비$/)
  assert.doesNotMatch(fields.detail,/5대|급매|010|사유 없음|한 줄에 묶음|전세보증금/)
})

test('malformed responses and responses with no copyable lines fail the candidate',async()=>{
  const {annotateCandidate}=await import('../server/ad-copy/annotate.js')
  const template=buildTemplate(input)
  for(const name of ['invalid','missing','excluded'])assert.equal(annotateCandidate(fixture(name),template,input),null)
  for(const raw of ['null','{"lines":{}}','{"lines":[]}','{"lines":[null]}']){
    assert.equal(annotateCandidate(raw,template,input),null)
  }
})

test('number and evaluation checks use whole terms and support quantities provided in the input',async()=>{
  const {annotateCandidate}=await import('../server/ad-copy/annotate.js')
  const facts={...input,headline:'급매',other_options:'수납장 15개'}
  const template=buildTemplate(facts)
  const response=JSON.stringify({lines:[
    {section:'options',text:'수납장 5개 추가',from:null,sources:[],reason:''},
    {section:'options',text:'수납장 15개 구비',from:null,sources:[],reason:''},
    {section:'contact',text:'초급매 매물입니다.',from:null,sources:[],reason:''},
    {section:'contact',text:'급매 매물입니다.',from:null,sources:[],reason:''},
  ]})
  const {lines}=annotateCandidate(response,template,facts)
  assert.deepEqual(lines.slice(0,4).map(line=>line.status),['excluded','added','excluded','added'])
})


test('privacy and numeric filtering survive raw input and punctuation, and emoji prefixes are removed',async()=>{
  const {annotateCandidate}=await import('../server/ad-copy/annotate.js')
  const facts={...input,unit:'1203',memo:'1203호 도어락 설치'}
  const response=JSON.stringify({lines:[
    {section:'highlights',text:'1203호 도어락 설치'},
    {section:'options',text:'가전포함,5대 설치'},
    {section:'highlights',text:'🇰🇷 1️⃣ 👉 남향 세대',from:'direction'},
    {section:'contact',text:'(02) 1234-5678 문의'},
    {section:'contact',text:'010 - 1234 - 5678 문의'},
    {section:'contact',text:'0507-1234-5678 문의'},
  ]})
  const {fields,lines}=annotateCandidate(response,buildTemplate(facts),facts)
  assert.deepEqual(lines.slice(0,6).map(line=>line.status),[
    'excluded','excluded','kept','excluded','excluded','excluded',
  ])
  assert.doesNotMatch(fields.detail,/1203|5대|🇰🇷|1️⃣/)
})

test('matching duplicate text honors supplied IDs and changes keep their original across sections',async()=>{
  const {annotateCandidate}=await import('../server/ad-copy/annotate.js')
  const facts={...input,memo:'조용한 단지, 조용한 단지'}
  const response=JSON.stringify({lines:[
    {section:'highlights',text:'조용한 단지',from:'special-1'},
    {section:'highlights',text:'조용한 단지',from:'special-2'},
    {section:'contact',text:'남향 매물입니다.',from:'direction'},
  ]})
  const {lines}=annotateCandidate(response,buildTemplate(facts),facts)
  assert.deepEqual(lines.slice(0,3).map(line=>[line.status,line.from]),[
    ['kept','special-1'],['kept','special-2'],['changed','direction'],
  ])
  assert.equal(lines[2].original,'남향 세대')
})
