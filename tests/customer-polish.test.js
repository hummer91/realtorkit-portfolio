// 보호: 화면에서 서버 상태를 잘못 읽어 원문을 잃거나 오류 이유를 놓치는 회귀를 잡는다. 서버와 창 렌더 시험은 편집 전후의 글 보존을 검증하지 않는다.
import {test} from 'node:test'
import assert from 'node:assert/strict'

const polish=await import('../src/customer/polish.js').catch(error=>{
  if(error.code!=='ERR_MODULE_NOT_FOUND')throw error
  return {}
})

test('only a valid success supplies replacement text',()=>{
  assert.equal(typeof polish.readPolishResult,'function')
  const {readPolishResult}=polish
  assert.deepEqual(readPolishResult({state:'running'}),{state:'running'})
  assert.equal(readPolishResult({state:'ok',text:'다듬은 글'}).text,'다듬은 글')
  assert.equal(readPolishResult({state:'ok',text:'  '}).state,'failed')
  assert.equal(readPolishResult({state:'failed',text:'검증되지 않은 글'}).text,undefined)
})

test('rejected results give up to three reasons and keep unverified text out',()=>{
  assert.equal(typeof polish.readPolishResult,'function')
  const reasons=[
    {item:2,kind:'missing',value:'6억 8,000만'},
    {item:3,kind:'structure',value:null},
    {item:null,kind:'phone',value:null},
    {item:4,kind:'extra',value:'100평'},
  ]
  const result=polish.readPolishResult({state:'rejected',text:'검증되지 않은 글',reasons})
  assert.equal(result.state,'rejected')
  assert.equal(result.text,undefined)
  assert.deepEqual(result.reasons,[
    "2번 매물의 가격 '6억 8,000만'이 빠졌거나 바뀌었어요.",
    '3번 매물이 빠졌거나 위치가 바뀌었어요.',
    '전화번호처럼 보이는 숫자가 있어요.',
  ])
  assert.deepEqual(polish.readPolishResult({state:'rejected',reasons:[{kind:'missing',value:123}]}).reasons,[
    '매물의 정보가 빠졌거나 바뀌었어요.',
  ])
})

test('an already completed response to cancel does not replace the draft',()=>{
  const result=polish.readPolishResult({state:'ok',text:'늦게 도착한 글'},{discardSuccess:true})
  assert.equal(result.state,'cancelled')
  assert.equal(result.text,undefined)
  assert.equal(result.notice,'다듬은 글은 적용하지 않았어요. 원래 글은 그대로예요.')
})

test('error copy comes from known codes and retains the original',()=>{
  assert.equal(typeof polish.readPolishResult,'function')
  const {readPolishResult}=polish
  const cases=[
    [{state:'failed',error_code:'gateway_auth'},'AI 연결 인증에 실패했어요. 관리자에게 알려 주세요.'],
    [{state:'failed',error_code:'gateway_busy'},'AI가 바빠요. 잠시 뒤 다시 눌러 주세요.'],
    [{state:'failed',error_code:'no_candidate'},'쓸 수 있는 AI 모델이 없어요. 관리자에게 알려 주세요.'],
    [{state:'failed',error_code:'timeout'},'시간 안에 답이 오지 않았어요.'],
    [{state:'failed',error_code:'model_error'},'AI가 글을 만들지 못했어요.'],
    [{state:'failed',error_code:'listings_changed'},"매물 정보가 바뀌었어요. '글 다시 만들기' 뒤 다시 눌러 주세요."],
    [{state:'cancelled'},'다듬기를 그만뒀어요.'],
    [{state:'interrupted'},'서버가 다시 시작돼 다듬기가 멈췄어요. 다시 눌러 주세요.'],
    [{state:'failed',error_code:'polish_gone'},'서버가 다시 시작돼 다듬기가 멈췄어요. 다시 눌러 주세요.'],
    [{state:'failed',error_code:'polish_disabled'},'문장 다듬기는 관리자가 AI 연결을 설정한 뒤 쓸 수 있어요.'],
    [{state:'failed',message:'internal model XYZ'},'AI 연결이 안 돼요. 잠시 뒤 다시 눌러 주세요.'],
  ]
  for(const [response,notice] of cases)assert.equal(readPolishResult(response).notice,notice+' 원래 글은 그대로예요.')
})

test('undo restores the exact pre-polish edit and confirms post-polish changes',()=>{
  assert.equal(typeof polish.restorePolishDraft,'function')
  const restore={text:'  다듬기 전 직접 고친 글\n',polishedText:'다듬은 글'}
  assert.equal(polish.restorePolishDraft('원문',null),null)
  assert.deepEqual(polish.restorePolishDraft('다듬은 글',restore),{state:'restored',text:restore.text})
  assert.deepEqual(polish.restorePolishDraft('다듬고 다시 고친 글',restore),{state:'confirm'})
  assert.deepEqual(polish.restorePolishDraft('다듬고 다시 고친 글',restore,true),{state:'restored',text:restore.text})
})
