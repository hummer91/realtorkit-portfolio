// 보호: 고객 안내 글의 가격·면적과 기록 순서가 틀어지면 실제 안내와 상담 기록이 달라진다.
// 카드 렌더 및 API 단건 시험은 단지 묶음, 요청 직렬화와 부분 실패 복구를 확인할 수 없다.
import {test} from 'node:test'
import assert from 'node:assert/strict'

import {listingFacts,buildMessage,recordSelectedListings} from '../src/customer/message.js'

const first={complex_no:'10',complex_name:'래미안',group_key:'a',job_id:'one',dong:'104',floor:'3/15',trade_type:'B1',
  exclusive_m2:84.97,exclusive_key:85,supply_pyeong:33,naver_url:'https://fin.land.naver.com/articles/123?a=1&b=2',
  registrations:[{trade_type:'B1',deposit:65000},{trade_type:'B1',deposit:68000},{trade_type:'B1',deposit:65000}]}
const second={complex_no:'20',complex_name:'롯데캐슬',group_key:'b',job_id:'two',dong:null,floor:'중/15',
  trade_type:'A1',price:89000,exclusive_key:60,naver_url:'https://fin.land.naver.com.example.test/articles/234'}
const third={...first,group_key:'c',job_id:'three',dong:'108동',floor:null,trade_type:'B2',
  registrations:undefined,deposit:10000,rent:150,exclusive_m2:null,exclusive_key:null,supply_pyeong:null,naver_url:null}

test('listing facts preserve card prices and give each missing field its own label',()=>{
  assert.deepEqual(listingFacts(first),{
    complex:'래미안',dong:'104동',floor:'3/15층',trade:'전세',price:'6억 5,000만 / 6억 8,000만',
    area:'전용 84.97㎡ · 공급 33평',link:first.naver_url,
  })
  assert.deepEqual(listingFacts(second),{
    complex:'롯데캐슬',dong:'동 정보 없음',floor:'중/15층',trade:'매매',price:'8억 9,000만',
    area:'전용 60㎡ · 공급 정보 없음',link:null,
  })
  assert.deepEqual(listingFacts(third),{
    complex:'래미안',dong:'108동',floor:'층 정보 없음',trade:'월세',price:'보증금 1억 · 월세 150만',
    area:'전용 정보 없음 · 공급 정보 없음',link:null,
  })
  assert.equal(listingFacts({...first,naver_url:'http://fin.land.naver.com/articles/123'}).link,null)
})

test('message groups the current list by first complex and uses continuous numbering',()=>{
  const rows=[{...first,alias:'고객 별칭',phone:'010-1234-5678'},second,third]
  const expected=[
    '안녕하세요. 찾으시는 조건에 맞는 매물 3개 보내 드려요.','',
    '[래미안]',
    '1. 104동 · 3/15층 · 전세 6억 5,000만 / 6억 8,000만 · 전용 84.97㎡ · 공급 33평',
    '2. 108동 · 층 정보 없음 · 월세 보증금 1억 · 월세 150만 · 전용 정보 없음 · 공급 정보 없음','',
    '[롯데캐슬]',
    '3. 동 정보 없음 · 중/15층 · 매매 8억 9,000만 · 전용 60㎡ · 공급 정보 없음','',
    '보고 싶은 매물 번호를 알려 주시면 방문 일정을 잡아 드릴게요.',
  ]
  assert.equal(buildMessage(rows),expected.join('\n'))
  assert.equal(buildMessage(rows),buildMessage(rows))
  assert.doesNotMatch(buildMessage(rows),/고객 별칭|010-1234-5678/)
  expected.splice(4,0,'   '+first.naver_url)
  assert.equal(buildMessage(rows,{links:true}),expected.join('\n'))
  assert.equal(buildMessage([first,third]).split('\n').filter(line=>line.startsWith('[')).length,1)
  assert.match(buildMessage([second,first,third]),/\[롯데캐슬\]\n1\./)
})

const recordingRows=[first,second,{...third,complex_no:'30',complex_name:'힐스테이트'}]

test('recording waits for each request and keeps successes around a server failure',async()=>{
  const calls=[],releases=[],progress=[]
  const task=recordSelectedListings(recordingRows,body=>{
    calls.push(body)
    return new Promise((resolve,reject)=>releases.push({resolve,reject}))
  },step=>progress.push(step))
  assert.equal(calls.length,1)
  releases[0].resolve({created:true})
  await Promise.resolve()
  assert.equal(calls.length,2)
  releases[1].reject(Object.assign(new Error('저장분이 정리됐어요. 다시 불러와 주세요.'),{status:409}))
  await Promise.resolve()
  assert.equal(calls.length,3)
  releases[2].resolve({created:true})
  const {results,unauthorized}=await task
  assert.deepEqual(calls,recordingRows.map(({job_id,complex_no,group_key})=>({job_id,complex_no,group_key})))
  assert.deepEqual(progress,[1,2,3])
  assert.deepEqual(results.map(({ok,text})=>[ok,text]),[
    [true,'기록함'],[false,'저장분이 정리됐어요. 다시 불러와 주세요.'],[true,'기록함'],
  ])
  assert.equal(unauthorized,null)
})

test('same-day repeats count as successful and a disconnected request does not stop the batch',async()=>{
  let count=0
  const {results}=await recordSelectedListings(recordingRows,async()=>{
    if(++count===2)throw new TypeError('Failed to fetch')
    return {created:false}
  })
  assert.deepEqual(results.map(({ok,text})=>[ok,text]),[
    [true,'오늘 이미 기록돼 있어요'],[false,'연결이 끊겨 기록하지 못했어요.'],[true,'오늘 이미 기록돼 있어요'],
  ])
})

test('authentication failure stops before the next listing',async()=>{
  const calls=[],expired=Object.assign(new Error('로그인해 주세요.'),{status:401})
  const {results,unauthorized}=await recordSelectedListings(recordingRows,async body=>{
    calls.push(body.group_key)
    if(body.group_key===second.group_key)throw expired
    return {created:true}
  })
  assert.deepEqual(calls,['a','b'])
  assert.equal(results.length,1)
  assert.equal(unauthorized,expired)
})
