// Pure page-overlap contract shared by the extension, the server parsers and the UI.
// It sees only listing numbers and opaque cursor keys, never source text or values.
export const NO_PROGRESS_PAGES=3
export const MAX_REPEAT_ARTICLES=5
export const MAX_REPEAT_ARTICLE_NO_LENGTH=64
export const MAX_REPEAT_PAGE=102
export const REPEAT_CONDITIONS=Object.freeze(['same_cursor','no_progress'])
export const REPEAT_DIAGNOSTIC_FALLBACK='확장 반복 검사 원인 정보를 확인하지 못함'
// Extension 1.6.2 sent only this text. It stays readable and is stored unchanged.
export const LEGACY_REPEAT_DETAIL='반복 커서·매물 또는 다음 페이지가 남은 빈 목록을 감지했습니다'

const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const digits=v=>typeof v==='string'&&/^[0-9]+$/.test(v)
const articleNo=v=>digits(v)&&v.length<=MAX_REPEAT_ARTICLE_NO_LENGTH
const count=v=>Number.isSafeInteger(v)&&v>=0
const pageNo=(v,min)=>Number.isSafeInteger(v)&&v>=min&&v<=MAX_REPEAT_PAGE

// Opaque next-page position. A page without a lastInfo array has no comparable cursor.
export function cursorKey(result) {
  if(!record(result)||!Array.isArray(result.lastInfo))return null
  return JSON.stringify([result.lastInfo,result.seed===undefined?null:result.seed])
}

export function createOverlapState() {
  return {cursors:new Map(),groupKeys:new Set(),articleNos:new Set(),idle:[],removed_groups:0,overlap_pages:[]}
}

// page = {number, cursor: cursorKey()|null, has_next_page, groups: [{key, ids}]}; ids
// include the representative and every listed registration in source order.
// Order: same cursor -> drop overlapping groups -> no progress. Page limits stay with
// the caller. A stop leaves state unchanged, so the caller keeps only earlier pages.
// A terminal page (has_next_page === false) never stops for no progress: it asks for
// no further page, so the collection simply ends and counts decide completion.
export function checkPageOverlap(state,page) {
  const groups=page.groups.map(group=>({key:String(group.key),ids:[...new Set([String(group.key),...group.ids.map(String)])]}))
  const seenKeys=new Set(state.groupKeys),seenIds=new Set(state.articleNos)
  const kept=[],overlapping=[]
  for(const [index,group] of groups.entries()) {
    if(seenKeys.has(group.key)||group.ids.some(id=>seenIds.has(id)))overlapping.push(group.key)
    else {
      kept.push(index);seenKeys.add(group.key)
      for(const id of group.ids)seenIds.add(id)
    }
  }
  if(page.cursor!==null&&page.cursor!==undefined&&state.cursors.has(page.cursor))
    return {stop:{condition:'same_cursor',page:page.number,base_page:state.cursors.get(page.cursor),articles:overlapping}}
  const idle=kept.length?[]:[...state.idle,{number:page.number,articles:overlapping}]
  if(idle.length>=NO_PROGRESS_PAGES&&page.has_next_page!==false)
    return {stop:{condition:'no_progress',page:page.number,base_page:null,articles:idle.flatMap(p=>p.articles)}}
  if(page.cursor!==null&&page.cursor!==undefined)state.cursors.set(page.cursor,page.number)
  state.groupKeys=seenKeys;state.articleNos=seenIds;state.idle=idle
  if(overlapping.length) {
    state.removed_groups+=overlapping.length
    state.overlap_pages.push(page.number)
  }
  return {stop:null,kept,removed:overlapping}
}

// Bound a raw stop into the allowlisted diagnostic shape. Numbers longer than the
// limit are omitted whole (never cut into another listing) and counted in omitted.
export function repeatDiagnostic({condition,page,base_page=null,articles=[]}) {
  const unique=[...new Set(articles.map(String))]
  const article_nos=unique.filter(articleNo).slice(0,MAX_REPEAT_ARTICLES)
  return {condition,page,base_page,article_nos,omitted:unique.length-article_nos.length}
}

export function readRepeatDiagnostic(value) {
  const keys=['condition','page','base_page','article_nos','omitted']
  if(!record(value)||Object.keys(value).length!==keys.length||!keys.every(k=>Object.hasOwn(value,k)))return null
  const {condition,page,base_page,article_nos,omitted}=value
  if(!REPEAT_CONDITIONS.includes(condition)||!count(omitted)||!Array.isArray(article_nos)||
    article_nos.length>MAX_REPEAT_ARTICLES||!article_nos.every(articleNo)||new Set(article_nos).size!==article_nos.length)return null
  if(condition==='same_cursor'&&!(pageNo(page,2)&&pageNo(base_page,1)&&base_page<page))return null
  if(condition==='no_progress'&&!(pageNo(page,NO_PROGRESS_PAGES)&&base_page===null))return null
  return {condition,page,base_page,article_nos:[...article_nos],omitted}
}

export function formatRepeatDetail(value,{source='extension'}={}) {
  const d=readRepeatDiagnostic(value)
  if(!d||!['extension','server'].includes(source))return REPEAT_DIAGNOSTIC_FALLBACK
  const detail=`${source==='extension'?'확장':'서버'} 반복 검사: 조건=${d.condition} 쪽=${d.page} 기준쪽=${d.base_page??'-'} `+
    `매물=${d.article_nos.length?d.article_nos.join(','):'-'} 외=${d.omitted}`
  return detail.length<=500?detail:REPEAT_DIAGNOSTIC_FALLBACK
}

// Null unless the whole string is a canonical detail. The UI escapes everything else.
export function readRepeatDetail(detail) {
  if(typeof detail!=='string'||detail.length>500)return null
  const m=/^(확장|서버) 반복 검사: 조건=([a-z_]+) 쪽=([0-9]+) 기준쪽=(-|[0-9]+) 매물=(-|[0-9]+(?:,[0-9]+)*) 외=([0-9]+)$/.exec(detail)
  if(!m)return null
  const value={condition:m[2],page:Number(m[3]),base_page:m[4]==='-'?null:Number(m[4]),
    article_nos:m[5]==='-'?[]:m[5].split(','),omitted:Number(m[6])}
  const diagnostic=readRepeatDiagnostic(value)
  if(!diagnostic)return null
  const source=m[1]==='확장'?'extension':'server'
  return formatRepeatDetail(diagnostic,{source})===detail?{source,...diagnostic}:null
}
