// 보호: 서버 안내를 화면이 임의 숫자로 읽거나 옛 영어를 부분 매칭하는 고장을 막는다.
// 파서·DB 검사는 생성된 정상 문구만 다뤄 비정상 상세의 엄격 읽기와 옛 문자열을 못 검증한다.
import {test} from 'node:test'
import assert from 'node:assert/strict'

test('collection notes strictly read canonical drift details and never infer numbers from arbitrary text',async()=>{
  const {formatTotalDriftDetail,readTotalDriftDetail,formatCollectionFailure,translateLegacyCollectionDetail}=await import('../src/collection-notes.js')
  const short='수집 중 전체 매물 수 바뀜: 처음 824개 → 마지막 825개 · 바뀐 쪽 3쪽'
  assert.equal(formatTotalDriftDetail({first_total_count:824,last_total_count:825,changed_pages:[3]}),short)
  assert.deepEqual(readTotalDriftDetail(short),{first_total_count:824,last_total_count:825,changed_pages:[3],omitted_page_count:0})
  const pages=Array.from({length:12},(_,i)=>i+2)
  const long='수집 중 전체 매물 수 바뀜: 처음 824개 → 마지막 824개 · 바뀐 쪽 2쪽, 3쪽, 4쪽, 5쪽, 6쪽, 7쪽, 8쪽, 9쪽, 10쪽, 11쪽 … 외 2쪽'
  assert.equal(formatTotalDriftDetail({first_total_count:824,last_total_count:824,changed_pages:pages}),long)
  assert.deepEqual(readTotalDriftDetail(long),{first_total_count:824,last_total_count:824,changed_pages:pages.slice(0,10),omitted_page_count:2})
  for(const invalid of [null,{},short+'\n',short+'<script>',short.replace('824개','0824개'),short.replace('825개','9007199254740992개'),short.replace('3쪽','1쪽'),short.replace('3쪽','3쪽, 3쪽'),short.replace('3쪽','4쪽, 3쪽'),short+' … 외 1쪽',long.replace('외 2쪽','외 0쪽')])assert.equal(readTotalDriftDetail(invalid),null,JSON.stringify(invalid))
  assert.equal(formatCollectionFailure('duplicate group',3),'3쪽: 앞에서 받은 매물 묶음이 다시 나옴')
  for(const [field,korean] of [
    ['duplicate group','앞에서 받은 매물 묶음이 다시 나옴'],
    ['registration in multiple groups','같은 중개 등록이 여러 묶음에 나옴'],
    ['duplicate articleInfoList registration','한 묶음 안에 같은 중개 등록이 두 번 나옴'],
    ['empty page with hasNextPage','다음 쪽이 있다는데 매물 목록이 비어 있음'],
    ['pages','받은 쪽이 없음'],['complexNumber','단지 번호가 올바르지 않음'],
    ['inconsistent totalCount','쪽 사이 전체 매물 수가 달라 그 쪽부터 저장하지 않음'],
  ])assert.equal(translateLegacyCollectionDetail(`Invalid or missing ${field}`),korean)
  for(const text of ['Invalid or missing direction','Invalid or missing duplicate group\n','<img src=x onerror=alert(1)>'])assert.equal(translateLegacyCollectionDetail(text),text)
})

test('order drift details round-trip only the canonical grammar',async()=>{
  const {formatOrderDriftDetail,readOrderDriftDetail}=await import('../src/collection-notes.js')
  const meta={removed_groups:2,overlap_pages:[3,17],first_total_count:833,last_total_count:833,changed_pages:[]}
  const short='수집 중 매물 순서 바뀜: 겹친 묶음 2개 뺌 · 겹친 쪽 3쪽, 17쪽'
  assert.equal(formatOrderDriftDetail(meta),short)
  assert.deepEqual(readOrderDriftDetail(short),{removed_groups:2,overlap_pages:[3,17],omitted_page_count:0,first_total_count:null,last_total_count:null})
  const changed='수집 중 매물 순서 바뀜: 겹친 묶음 2개 뺌 · 겹친 쪽 3쪽, 17쪽 · 전체 매물 수 처음 833개 → 마지막 834개'
  assert.equal(formatOrderDriftDetail({...meta,last_total_count:834,changed_pages:[3]}),changed)
  assert.deepEqual(readOrderDriftDetail(changed),{removed_groups:2,overlap_pages:[3,17],omitted_page_count:0,first_total_count:833,last_total_count:834})
  const pages=Array.from({length:12},(_,i)=>i+1)
  const long='수집 중 매물 순서 바뀜: 겹친 묶음 14개 뺌 · 겹친 쪽 1쪽, 2쪽, 3쪽, 4쪽, 5쪽, 6쪽, 7쪽, 8쪽, 9쪽, 10쪽 … 외 2쪽'
  assert.equal(formatOrderDriftDetail({...meta,removed_groups:14,overlap_pages:pages}),long)
  assert.deepEqual(readOrderDriftDetail(long).overlap_pages,pages.slice(0,10));assert.equal(readOrderDriftDetail(long).omitted_page_count,2)
  for(const bad of [{...meta,removed_groups:0},{...meta,overlap_pages:[]},{...meta,overlap_pages:[3,3]},{...meta,overlap_pages:[17,3]},{...meta,overlap_pages:[0]},{...meta,removed_groups:1}])
    assert.throws(()=>formatOrderDriftDetail(bad),TypeError,JSON.stringify(bad))
  for(const invalid of [null,{},short+'\n','<b>'+short,short.replace('2개','02개'),short.replace('3쪽, 17쪽','17쪽, 3쪽'),short.replace('2개','1개'),short+' … 외 1쪽',
    long.replace('외 2쪽','외 0쪽'),changed.replace('834개','0834개'),'수집 중 전체 매물 수 바뀜: 처음 824개 → 마지막 825개 · 바뀐 쪽 3쪽'])
    assert.equal(readOrderDriftDetail(invalid),null,JSON.stringify(invalid))
})
