// Pure server/UI contract. Keep outside extension/ so the installed ZIP stays unchanged.
const failures=new Map([
  ['duplicate group','앞에서 받은 매물 묶음이 다시 나옴'],
  ['registration in multiple groups','같은 중개 등록이 여러 묶음에 나옴'],
  ['duplicate articleInfoList registration','한 묶음 안에 같은 중개 등록이 두 번 나옴'],
  ['empty page with hasNextPage','다음 쪽이 있다는데 매물 목록이 비어 있음'],
  ['pages','받은 쪽이 없음'],
  ['complexNumber','단지 번호가 올바르지 않음'],
  ['inconsistent totalCount','쪽 사이 전체 매물 수가 달라 그 쪽부터 저장하지 않음'],
])
const count=value=>Number.isSafeInteger(value)&&value>=0
const validPages=pages=>Array.isArray(pages)&&pages.length>0&&pages.every((page,i)=>
  Number.isSafeInteger(page)&&page>=2&&(i===0||page>pages[i-1]))

export function formatCollectionFailure(field,page=null) {
  const message=failures.get(field)
  if(!message)throw new TypeError('Unknown collection failure')
  return `${Number.isSafeInteger(page)&&page>0?`${page}쪽: `:''}${message}`
}

// Exact legacy strings only. The UI must still escape the returned plain text.
export function translateLegacyCollectionDetail(detail) {
  for(const [field,message] of failures)if(detail===`Invalid or missing ${field}`)return message
  return detail
}

export function formatTotalDriftDetail({first_total_count,last_total_count,changed_pages}) {
  if(!count(first_total_count)||!count(last_total_count)||!validPages(changed_pages))throw new TypeError('Invalid total drift metadata')
  const pages=changed_pages.slice(0,10).map(page=>`${page}쪽`).join(', ')
  const omitted=changed_pages.length>10?` … 외 ${changed_pages.length-10}쪽`:''
  return `수집 중 전체 매물 수 바뀜: 처음 ${first_total_count}개 → 마지막 ${last_total_count}개 · 바뀐 쪽 ${pages}${omitted}`
}

// Return null unless the entire detail follows the server's canonical grammar.
// changed_pages holds the displayed (at most ten) pages; omitted_page_count is separate.
export function readTotalDriftDetail(detail) {
  if(typeof detail!=='string'||detail.length>500)return null
  const match=/^수집 중 전체 매물 수 바뀜: 처음 (0|[1-9][0-9]*)개 → 마지막 (0|[1-9][0-9]*)개 · 바뀐 쪽 ([0-9]+쪽(?:, [0-9]+쪽){0,9})(?: … 외 ([1-9][0-9]*)쪽)?$/.exec(detail)
  if(!match||match[0]!==detail)return null
  const first=Number(match[1]),last=Number(match[2]),pages=match[3].split(', ').map(p=>Number(p.slice(0,-1))),omitted=match[4]?Number(match[4]):0
  if(!count(first)||!count(last)||!validPages(pages)||!count(omitted)||(omitted>0&&pages.length!==10))return null
  if(pages.map(p=>`${p}쪽`).join(', ')!==match[3])return null
  return {first_total_count:first,last_total_count:last,changed_pages:pages,omitted_page_count:omitted}
}

// Groups repeated across or within pages were dropped (first copy kept).
// overlap_pages may start at page 1 (a page can repeat its own group).
const validOverlapPages=pages=>Array.isArray(pages)&&pages.length>0&&pages.every((page,i)=>
  Number.isSafeInteger(page)&&page>=1&&(i===0||page>pages[i-1]))
export function formatOrderDriftDetail({removed_groups,overlap_pages,first_total_count,last_total_count,changed_pages=[]}) {
  if(!Number.isSafeInteger(removed_groups)||removed_groups<1||!validOverlapPages(overlap_pages)||removed_groups<overlap_pages.length||
    !Array.isArray(changed_pages)||(changed_pages.length&&(!count(first_total_count)||!count(last_total_count))))
    throw new TypeError('Invalid order drift metadata')
  const pages=overlap_pages.slice(0,10).map(page=>`${page}쪽`).join(', ')
  const omitted=overlap_pages.length>10?` … 외 ${overlap_pages.length-10}쪽`:''
  const totals=changed_pages.length?` · 전체 매물 수 처음 ${first_total_count}개 → 마지막 ${last_total_count}개`:''
  return `수집 중 매물 순서 바뀜: 겹친 묶음 ${removed_groups}개 뺌 · 겹친 쪽 ${pages}${omitted}${totals}`
}

// Null unless the whole detail is canonical; first/last totals are null when unchanged.
export function readOrderDriftDetail(detail) {
  if(typeof detail!=='string'||detail.length>500)return null
  const match=/^수집 중 매물 순서 바뀜: 겹친 묶음 ([1-9][0-9]*)개 뺌 · 겹친 쪽 ([0-9]+쪽(?:, [0-9]+쪽){0,9})(?: … 외 ([1-9][0-9]*)쪽)?(?: · 전체 매물 수 처음 (0|[1-9][0-9]*)개 → 마지막 (0|[1-9][0-9]*)개)?$/.exec(detail)
  if(!match)return null
  const removed=Number(match[1]),pages=match[2].split(', ').map(p=>Number(p.slice(0,-1))),omitted=match[3]?Number(match[3]):0
  const totals=match[4]!==undefined
  const first=totals?Number(match[4]):null,last=totals?Number(match[5]):null
  if(!Number.isSafeInteger(removed)||!validOverlapPages(pages)||!count(omitted)||(omitted>0&&pages.length!==10)||
    removed<pages.length+omitted||(totals&&(!count(first)||!count(last))))return null
  if(pages.map(p=>`${p}쪽`).join(', ')!==match[2])return null
  return {removed_groups:removed,overlap_pages:pages,omitted_page_count:omitted,first_total_count:first,last_total_count:last}
}
