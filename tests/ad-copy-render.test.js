// 보호: 판정 사유가 광고에 섞이거나 제외된 줄의 원문을 카드에서 잃으면 중개사가 확인·복구할 수 없다.
// 서버의 줄 판정·저장 테스트는 화면의 표시, 실제 복사 문자열, 이전 기록 안내를 검증하지 않는다.
import test from 'node:test'
import assert from 'node:assert/strict'
import {copyFieldStatus,copyText,isLegacyCandidate,renderCandidateContent} from '../src/ad-copy/render.js'

const candidate={
  fields:{title:'59A타입 전세',detail:'🏡 매물 안내\n👉 옵션 설치'},
  lines:[
    {status:'kept',text:'그대로인 줄'},
    {status:'changed',text:'새 문장',original:'원래 문장',sources:['special','options'],reason:'입력을 함께 반영'},
    {status:'added',text:'추가 문장',sources:['unknown']},
    {status:'excluded',text:'검사에 걸린 줄',original:'되살릴 원문',flags:['new_number','evaluation','phone']},
    {status:'omitted',text:'AI가 생략한 문장'},
  ],
  invalid_count:2,
}

test('바뀐 줄과 더한 줄의 입력 근거, 사유, 원래 줄을 표시한다',()=>{
  const html=renderCandidateContent(candidate).replace(/<[^>]+>/g,'')
  assert.match(html,/바꾼 줄 1 · 더한 줄 1 · 빼 둔 줄 1 · AI가 뺀 줄 1/)
  assert.match(html,/바꾼 줄 · 새 문장/)
  assert.match(html,/원래: 원래 문장/)
  assert.match(html,/근거: 특이사항 · 옵션/)
  assert.match(html,/사유: 입력을 함께 반영/)
  assert.match(html,/더한 줄 · 추가 문장/)
  assert.match(html,/사유 없음/)
  assert.doesNotMatch(html,/그대로인 줄|unknown/)
})

test('제외 이유와 원래 줄, AI가 뺀 줄, 형식 오류 개수를 표시한다',()=>{
  const html=renderCandidateContent(candidate).replace(/<[^>]+>/g,'')
  assert.match(html,/빼 둔 줄 · 검사에 걸린 줄/)
  assert.match(html,/원래: 되살릴 원문/)
  assert.match(html,/입력에 없는 숫자 · 입력에 없는 평가 표현 · 전화번호 형태/)
  assert.match(html,/AI가 뺀 줄 · AI가 생략한 문장/)
  assert.match(html,/형식이 틀린 줄 2개/)
})

test('전체 글 보기와 복사는 제목과 상세설명만 사용한다',()=>{
  const html=renderCandidateContent(candidate)
  const expected='59A타입 전세\n\n🏡 매물 안내\n👉 옵션 설치'
  assert.ok(html.includes('<summary>전체 글 보기</summary><pre>'+expected+'</pre>'))
  assert.equal(copyText(candidate.fields),expected)
  assert.equal(copyText(candidate.fields,'title'),'59A타입 전세')
  assert.equal(copyText(candidate.fields,'detail'),'🏡 매물 안내\n👉 옵션 설치')
})

test('생성된 글과 사유는 HTML로 해석되지 않는다',()=>{
  const html=renderCandidateContent({
    fields:{title:'<b>제목</b>',detail:'<script>본문</script>'},
    lines:[{status:'added',text:'<em>줄</em>',reason:'<i>이유</i>'}],
  })
  assert.match(html,/&lt;em&gt;줄&lt;\/em&gt;/)
  assert.match(html,/&lt;i&gt;이유&lt;\/i&gt;/)
  assert.doesNotMatch(html,/<(?:b>제목|script>|em>|i>)/)
})

test('feature 칸의 기록만 이전 형식으로 구별한다',()=>{
  assert.equal(isLegacyCandidate({fields:{feature:'이전 문구'},lines:null}),true)
  assert.equal(isLegacyCandidate({fields:{feature:''},lines:null}),true)
  assert.equal(isLegacyCandidate({fields:candidate.fields,lines:null}),false)
  assert.equal(isLegacyCandidate({fields:null,lines:null}),false)
})

test('한 줄 제목은 줄바꿈을 거부하고 40자를 문자 단위로 셈한다',()=>{
  const title={kind:'line',maxChars:40}
  assert.deepEqual(copyFieldStatus('집'.repeat(39)+'🏡',title),{length:40,overLimit:false,hasLineBreak:false})
  assert.equal(copyFieldStatus('제목\u2028다음 줄',title).hasLineBreak,true)
  assert.equal(copyFieldStatus('제목\u2029다음 줄',title).hasLineBreak,true)
  assert.equal(copyFieldStatus('집'.repeat(41),title).overLimit,true)
})

test('한도 없는 상세설명은 이모지와 줄바꿈을 세고 복사 한도를 적용하지 않는다',()=>{
  assert.deepEqual(copyFieldStatus('🏡\n'+('집'.repeat(4500)),{kind:'multiline',maxChars:null}),{
    length:4502,overLimit:false,hasLineBreak:false,
  })
})
