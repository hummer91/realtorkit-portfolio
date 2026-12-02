// Guards the page-overlap rule: when listing order shifts during a collection and earlier groups reappear, the run keeps going instead of stopping.
// 확장·서버가 같은 판정을 써야 하므로 표 규칙·판정 순서·진단 문법을 이 순수 모듈 하나에서 고정한다.
// 서버·확장 시험은 해석 결과만 보므로 무진행 연속 수 초기화·진단 엄격 읽기의 경계를 못 잡는다.
import {test} from 'node:test'
import assert from 'node:assert/strict'

const overlap=await import('../shared/page-overlap.js')
const {createOverlapState,checkPageOverlap,cursorKey,repeatDiagnostic,readRepeatDiagnostic,formatRepeatDetail,readRepeatDetail,
  REPEAT_DIAGNOSTIC_FALLBACK,LEGACY_REPEAT_DETAIL,NO_PROGRESS_PAGES,MAX_REPEAT_ARTICLES}=overlap
const g=(key,...ids)=>({key,ids:[key,...ids]})
const page=(number,groups,cursor=`c${number}`)=>({number,cursor,groups})
const run=pages=>{const state=createOverlapState();return {state,results:pages.map(p=>checkPageOverlap(state,p))}}

test('table: overlapping groups are dropped whole and counted once each',()=>{
  // 앞 쪽 묶음(대표)이 다시 나옴
  let {state,results}=run([page(1,[g('1',),g('2','21')]),page(2,[g('2','21'),g('3')])])
  assert.deepEqual(results[1],{stop:null,kept:[1],removed:['2']})
  assert.equal(state.removed_groups,1);assert.deepEqual(state.overlap_pages,[2])
  // 새 대표 묶음인데 앞 쪽 등록 하나(묶음 재구성)
  ;({state,results}=run([page(1,[g('1','11','12')]),page(2,[g('5','12','51'),g('6')])]))
  assert.deepEqual(results[1],{stop:null,kept:[1],removed:['5']})
  assert.ok(!state.articleNos.has('51'),'a dropped group contributes none of its registrations')
  // 한 쪽 안 같은 묶음·같은 등록이 두 묶음에
  ;({state,results}=run([page(1,[g('1','11'),g('1','11'),g('2','11'),g('3')])]))
  assert.deepEqual(results[0],{stop:null,kept:[0,3],removed:['1','2']})
  assert.equal(state.removed_groups,2);assert.deepEqual(state.overlap_pages,[1])
  // 한 묶음 안 같은 등록 두 번·대표가 자기 목록에 한 번 더: 첫 사본만, 겹침 아님
  ;({state,results}=run([page(1,[g('1','1','11','11'),g('2')])]))
  assert.deepEqual(results[0],{stop:null,kept:[0,1],removed:[]})
  assert.equal(state.removed_groups,0);assert.deepEqual(state.overlap_pages,[])
})

test('same cursor stops before removal, keeps state and names already received representatives',()=>{
  const {state,results}=run([page(1,[g('1'),g('2')]),page(2,[g('3')]),page(3,[g('2'),g('4')],'c1')])
  assert.deepEqual(results[2],{stop:{condition:'same_cursor',page:3,base_page:1,articles:['2']}})
  assert.ok(!state.groupKeys.has('4'));assert.equal(state.removed_groups,0)
  // 겹침이 없어도 같은 커서는 멈춤(판정 순서: 같은 커서 먼저)
  assert.deepEqual(run([page(1,[g('1')]),page(2,[g('2')],'c1')]).results[1].stop,{condition:'same_cursor',page:2,base_page:1,articles:[]})
  // 비교할 커서가 없는 쪽은 같은 커서로 보지 않음
  assert.equal(run([page(1,[g('1')],null),page(2,[g('2')],null)]).results[1].stop,null)
  assert.equal(cursorKey({lastInfo:[0,1,'9'],seed:'s'}),cursorKey({seed:'s',lastInfo:[0,1,'9']}))
  assert.notEqual(cursorKey({lastInfo:[0,1,'9'],seed:'s'}),cursorKey({lastInfo:[0,1,'8'],seed:'s'}))
  assert.equal(cursorKey({hasNextPage:false}),null)
})

test('no progress stops on the third consecutive page and any new group resets the count',()=>{
  assert.equal(NO_PROGRESS_PAGES,3)
  const base=[page(1,[g('1'),g('2')])]
  // 연속 2쪽 무진행 뒤 새 묶음이면 계속
  let {results}=run([...base,page(2,[g('1')]),page(3,[]),page(4,[g('2'),g('5')]),page(5,[g('1')]),page(6,[g('2')])])
  assert.ok(results.every(r=>r.stop===null))
  // 빈 쪽 포함 연속 3쪽이면 멈춤, 매물은 그 3쪽의 겹친 대표
  ;({results}=run([...base,page(2,[g('1')]),page(3,[]),page(4,[g('2'),g('1')])]))
  assert.deepEqual(results[3],{stop:{condition:'no_progress',page:4,base_page:null,articles:['1','2','1']}})
  ;({results}=run([page(1,[]),page(2,[]),page(3,[])]))
  assert.deepEqual(results[2].stop,{condition:'no_progress',page:3,base_page:null,articles:[]})
  // 끝 쪽(다음 쪽 없음)은 더 요청하지 않으므로 무진행으로 멈추지 않고 수 판정에 맡긴다
  ;({results}=run([...base,page(2,[g('1')]),page(3,[g('2')]),{...page(4,[g('1')]),has_next_page:false}]))
  assert.equal(results[3].stop,null)
  ;({results}=run([...base,page(2,[g('1')]),page(3,[g('2')]),{...page(4,[g('1')]),has_next_page:true}]))
  assert.equal(results[3].stop.condition,'no_progress')
})

test('diagnostics bound numbers to five, omit long numbers whole and round-trip the grammar',()=>{
  assert.equal(MAX_REPEAT_ARTICLES,5)
  const long='9'.repeat(65),max='8'.repeat(64)
  const d=repeatDiagnostic({condition:'no_progress',page:7,articles:['1','2',long,'1','3','4','5','6',max]})
  assert.deepEqual(d,{condition:'no_progress',page:7,base_page:null,article_nos:['1','2','3','4','5'],omitted:3})
  const text=formatRepeatDetail(d)
  assert.equal(text,'확장 반복 검사: 조건=no_progress 쪽=7 기준쪽=- 매물=1,2,3,4,5 외=3')
  assert.deepEqual(readRepeatDetail(text),{source:'extension',...d})
  const cursor=repeatDiagnostic({condition:'same_cursor',page:5,base_page:3,articles:['2660572285','2660572286']})
  assert.equal(formatRepeatDetail(cursor,{source:'server'}),'서버 반복 검사: 조건=same_cursor 쪽=5 기준쪽=3 매물=2660572285,2660572286 외=0')
  const empty=formatRepeatDetail(repeatDiagnostic({condition:'no_progress',page:3}),{source:'server'})
  assert.equal(empty,'서버 반복 검사: 조건=no_progress 쪽=3 기준쪽=- 매물=- 외=0')
  assert.deepEqual(readRepeatDetail(empty).article_nos,[])
  const widest=repeatDiagnostic({condition:'same_cursor',page:102,base_page:101,articles:Array.from({length:6},(_,i)=>String(i).repeat(64))})
  assert.ok(formatRepeatDetail(widest).length<=500);assert.deepEqual(readRepeatDetail(formatRepeatDetail(widest)).article_nos,widest.article_nos)
})

test('strict diagnostic reading rejects anything outside the allowlist',()=>{
  const ok={condition:'same_cursor',page:5,base_page:3,article_nos:['1'],omitted:0}
  assert.deepEqual(readRepeatDiagnostic(ok),ok)
  for(const bad of [null,[],'x',{...ok,extra:1},{...ok,condition:'repeat'},{...ok,page:1},{...ok,page:103},{...ok,base_page:5},
    {...ok,base_page:null},{condition:'no_progress',page:2,base_page:null,article_nos:[],omitted:0},{...ok,condition:'no_progress'},
    {...ok,article_nos:['1','1']},{...ok,article_nos:[1]},{...ok,article_nos:['9'.repeat(65)]},{...ok,article_nos:['1','2','3','4','5','6']},
    {...ok,omitted:-1},{...ok,omitted:1.5},{...ok,article_nos:' 1'}]) {
    assert.equal(readRepeatDiagnostic(bad),null,JSON.stringify(bad))
    assert.equal(formatRepeatDetail(bad),REPEAT_DIAGNOSTIC_FALLBACK)
  }
  assert.equal(formatRepeatDetail(ok,{source:'other'}),REPEAT_DIAGNOSTIC_FALLBACK)
  assert.equal(REPEAT_DIAGNOSTIC_FALLBACK,'확장 반복 검사 원인 정보를 확인하지 못함')
  const text='확장 반복 검사: 조건=same_cursor 쪽=5 기준쪽=3 매물=1 외=0'
  for(const bad of [text+'\n',text+' ','<b>'+text,text.replace('외=0','외=00'),text.replace('쪽=5','쪽=05'),text.replace('매물=1','매물=1,1'),
    text.replace('매물=1','매물=1,'),text.replace('확장','클라'),LEGACY_REPEAT_DETAIL,'3쪽: 앞에서 받은 매물 묶음이 다시 나옴',null,'x'.repeat(501)])
    assert.equal(readRepeatDetail(bad),null,String(bad))
  assert.equal(LEGACY_REPEAT_DETAIL,'반복 커서·매물 또는 다음 페이지가 남은 빈 목록을 감지했습니다')
})
