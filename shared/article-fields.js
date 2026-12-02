// Pure general-complex field contract. No browser APIs, I/O or source values in diagnostics.
export const ARTICLE_FIELD_LABELS=Object.freeze({
  response:'응답',isSuccess:'응답 성공 여부',result:'응답 결과',
  'result.totalCount':'전체 매물 수','result.hasNextPage':'다음 쪽 여부','result.list':'매물 목록',
  'result.lastInfo':'다음 쪽 위치','result.seed':'다음 쪽 식별 정보',
  group:'매물 묶음',representativeArticleInfo:'대표 매물',duplicatedArticleInfo:'중복 매물 묶음',
  'duplicatedArticleInfo.articleInfoList':'중복 매물 목록',article:'매물',
  complexNumber:'단지 번호',articleNumber:'매물 번호',tradeType:'거래 유형',dongName:'동',
  spaceInfo:'면적 정보','spaceInfo.exclusiveSpace':'전용면적','spaceInfo.supplySpace':'공급면적',
  'spaceInfo.supplySpaceName':'면적명','spaceInfo.nameType':'면적명 접미',
  priceInfo:'가격 정보','priceInfo.dealPrice':'매매가','priceInfo.warrantyPrice':'보증금','priceInfo.rentPrice':'월세',
  articleDetail:'매물 상세','articleDetail.direction':'향','articleDetail.floorInfo':'층',
  'articleDetail.articleFeatureDescription':'특징 문구',brokerInfo:'중개사 정보',
  'brokerInfo.brokerageName':'중개사명','brokerInfo.cpId':'정보 제공처 ID',
  verificationInfo:'확인 정보','verificationInfo.articleConfirmDate':'확인일',
  'verificationInfo.verificationType':'확인 방식',
})
export const FORMAT_RULE_LABELS=Object.freeze({missing:'필수 값 없음',type:'값 종류 오류',value:'허용 값 아님',range:'허용 범위 벗어남',format:'형식 오류',mismatch:'단지 불일치'})
export const FORMAT_DIAGNOSTIC_FALLBACK='확장 형식 검사 원인 정보를 확인하지 못함'
export const MAX_FORMAT_ARTICLE_NO_LENGTH=64
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const digits=v=>typeof v==='string'&&/^[0-9]+$/.test(v)&&v.trim()===v
const diagnosticId=v=>digits(v)&&v.length<=MAX_FORMAT_ARTICLE_NO_LENGTH
const identifier=v=>digits(v)||(Number.isSafeInteger(v)&&v>=0)
export const optionalArticleText=v=>v===undefined||v===null||(typeof v==='string'&&!v.trim())?null:v
const missing=v=>v===undefined||v===null
const objectRule=v=>missing(v)?'missing':record(v)?null:'type'
const textRule=v=>missing(v)?'missing':typeof v!=='string'?'type':v.trim()?null:'missing'
const optionalTextRule=v=>missing(v)||typeof v==='string'?null:'type'
const numberRule=(v,positive=false)=>missing(v)?'missing':typeof v!=='number'?'type':
  !Number.isFinite(v)||(positive?v<=0||!Number.isSafeInteger(Math.floor(v)):v<0||!Number.isSafeInteger(v))?'range':null
const idRule=v=>missing(v)||v===''?'missing':typeof v!=='string'&&typeof v!=='number'?'type':identifier(v)?null:'format'
const failure=(rule,field,articleNo)=>({rule,field,...(diagnosticId(articleNo)?{article_no:articleNo}:{})})
export const validArticleDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&
  Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v

// null = valid; otherwise the first failure only. Article numbers are included
// only when the source value itself is a decimal string, never coerced values.
export function validateArticle(a,complexNo) {
  let rule=objectRule(a)
  if(rule)return failure(rule,'article')
  const check=(rule,field)=>rule?failure(rule,field,a.articleNumber):null
  for(const [field,rule] of [
    ['complexNumber',idRule(a.complexNumber)],
    ['complexNumber',identifier(a.complexNumber)&&String(a.complexNumber)!==String(complexNo)?'mismatch':null],
    ['articleNumber',idRule(a.articleNumber)],
    ['tradeType',missing(a.tradeType)||a.tradeType===''?'missing':typeof a.tradeType!=='string'?'type':/^[A-Z][A-Z0-9_]{1,19}$/.test(a.tradeType)&&a.tradeType.trim()===a.tradeType?null:'value'],
    ['dongName',optionalTextRule(a.dongName)],
  ])if(rule)return check(rule,field)
  const otherTrade=!['A1','B1','B2'].includes(a.tradeType)
  for(const field of ['spaceInfo','priceInfo','brokerInfo']) {
    if(field==='priceInfo'&&otherTrade&&missing(a[field]))continue
    rule=objectRule(a[field]);if(rule)return check(rule,field)
  }
  for(const field of ['articleDetail','verificationInfo'])if(!missing(a[field])&&!record(a[field]))return check('type',field)
  const space=a.spaceInfo,price=a.priceInfo??{},detail=a.articleDetail??{},verification=a.verificationInfo??{}
  for(const [field,rule] of [
    ['spaceInfo.exclusiveSpace',numberRule(space.exclusiveSpace,true)],
    ['spaceInfo.supplySpace',numberRule(space.supplySpace,true)],
    ['spaceInfo.supplySpaceName',optionalTextRule(space.supplySpaceName)],
    ['spaceInfo.nameType',optionalTextRule(space.nameType)],
    ...['dealPrice','warrantyPrice','rentPrice'].map(key=>[`priceInfo.${key}`,otherTrade&&missing(price[key])?null:numberRule(price[key])]),
    ...['direction','floorInfo','articleFeatureDescription'].map(key=>[`articleDetail.${key}`,optionalTextRule(detail[key])]),
    ...['brokerageName','cpId'].map(key=>[`brokerInfo.${key}`,textRule(a.brokerInfo[key])]),
    ['verificationInfo.verificationType',optionalTextRule(verification.verificationType)],
    ['verificationInfo.articleConfirmDate',optionalTextRule(verification.articleConfirmDate)],
  ])if(rule)return check(rule,field)
  const date=optionalArticleText(verification.articleConfirmDate)
  if(date!==null&&!validArticleDate(date))return check('format','verificationInfo.articleConfirmDate')
  return null
}
export function validateArticleGroup(group,complexNo) {
  const rule=objectRule(group)
  if(rule)return failure(rule,'group')
  if(!record(group.representativeArticleInfo))return failure(objectRule(group.representativeArticleInfo),'representativeArticleInfo')
  const representative=group.representativeArticleInfo
  let diagnostic=validateArticle(representative,complexNo)
  if(diagnostic)return diagnostic
  if(group.duplicatedArticleInfo!==undefined) {
    const d=group.duplicatedArticleInfo
    const rule=objectRule(d)
    if(rule)return failure(rule,'duplicatedArticleInfo',representative.articleNumber)
    const list=d.articleInfoList
    if(!Array.isArray(list))return failure(missing(list)?'missing':'type','duplicatedArticleInfo.articleInfoList',representative.articleNumber)
    if(!list.length)return failure('range','duplicatedArticleInfo.articleInfoList',representative.articleNumber)
    for(const a of list){diagnostic=validateArticle(a,complexNo);if(diagnostic)return diagnostic}
  }
  return null
}
export function validateArticlePage(page,complexNo) {
  let rule=objectRule(page)
  if(rule)return failure(rule,'response')
  if(page.isSuccess!==true)return failure(missing(page.isSuccess)?'missing':typeof page.isSuccess!=='boolean'?'type':'value','isSuccess')
  rule=objectRule(page.result);if(rule)return failure(rule,'result')
  const r=page.result
  rule=numberRule(r.totalCount);if(rule)return failure(rule,'result.totalCount')
  if(typeof r.hasNextPage!=='boolean')return failure(missing(r.hasNextPage)?'missing':'type','result.hasNextPage')
  if(!Array.isArray(r.list))return failure(missing(r.list)?'missing':'type','result.list')
  for(const group of r.list){const d=validateArticleGroup(group,complexNo);if(d)return d}
  if(r.hasNextPage) {
    if(!Array.isArray(r.lastInfo))return failure(missing(r.lastInfo)?'missing':'type','result.lastInfo')
    if(!r.lastInfo.length)return failure('range','result.lastInfo')
    // Keep the existing opaque seed contract: its value/type is not interpreted.
    if(missing(r.seed))return failure('missing','result.seed')
  }
  return null
}

export function readFormatDiagnostic(value,{withPage=true}={}) {
  if(!record(value))return null
  const keys=['rule','field',...(withPage?['page']:[]),...(Object.hasOwn(value,'article_no')?['article_no']:[])]
  if(Object.keys(value).length!==keys.length||!keys.every(k=>Object.hasOwn(value,k))||
    typeof value.rule!=='string'||!Object.hasOwn(FORMAT_RULE_LABELS,value.rule)||
    typeof value.field!=='string'||!Object.hasOwn(ARTICLE_FIELD_LABELS,value.field)||
    (withPage&&(!Number.isInteger(value.page)||value.page<1||value.page>102))||
    (Object.hasOwn(value,'article_no')&&!diagnosticId(value.article_no)))return null
  return Object.fromEntries(keys.map(k=>[k,value[k]]))
}
export function formatFailureDetail(value,{source='extension'}={}) {
  // Optional identifiers are omitted whole, never cut into a different listing.
  if(digits(value?.article_no)&&value.article_no.length>MAX_FORMAT_ARTICLE_NO_LENGTH) {
    value={...value};delete value.article_no
  }
  const d=readFormatDiagnostic(value,{withPage:Object.hasOwn(value??{},'page')})
  if(!d||!['extension','server'].includes(source))return FORMAT_DIAGNOSTIC_FALLBACK
  const prefix=`${source==='extension'?'확장':'서버'} 형식 검사: 항목=${d.field} 규칙=${d.rule} 쪽=${d.page??'-'} 매물=`
  // Never truncate a number into a link to a different registration.
  const articleNo=d.article_no??'-'
  return prefix+(prefix.length+articleNo.length<=500?articleNo:'-')
}
export function readFormatDetail(detail) {
  if(typeof detail!=='string'||detail.length>500)return null
  const m=/^(확장|서버) 형식 검사: 항목=([A-Za-z.]+) 규칙=([a-z]+) 쪽=(-|[0-9]+) 매물=(-|[0-9]+)$/.exec(detail)
  if(!m||m[0]!==detail)return null
  const value={rule:m[3],field:m[2],...(m[4]==='-'?{}:{page:Number(m[4])}),...(m[5]==='-'?{}:{article_no:m[5]})}
  const diagnostic=readFormatDiagnostic(value,{withPage:m[4]!=='-'})
  if(!diagnostic)return null
  const source=m[1]==='확장'?'extension':'server'
  return formatFailureDetail(diagnostic,{source})===detail?{source,...diagnostic}:null
}
