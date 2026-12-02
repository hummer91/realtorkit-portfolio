// Pure fixture-backed parser using the same field contract as the extension. No I/O.
import { directions } from './directions.js'
import {validateArticlePage,optionalArticleText,validArticleDate,formatFailureDetail} from '../../shared/article-fields.js'
import {formatCollectionFailure} from '../../src/collection-notes.js'
import {createOverlapState,checkPageOverlap,cursorKey,repeatDiagnostic,formatRepeatDetail} from '../../shared/page-overlap.js'

export class ParseError extends Error {
  constructor(message, reason='format', diagnostic=null) { super(message); this.name = 'ParseError'; this.code = 'parse_error'; this.reason=reason; if(diagnostic)this.diagnostic=diagnostic }
}
const fail = (field, reason, page) => {
  const error=new ParseError(formatCollectionFailure(field,page),reason)
  error.collectionField=field
  throw error
}
const id = (value, field) => /^\d+$/.test(String(value)) && (typeof value === 'string' || Number.isSafeInteger(value)) ? String(value) : fail(field)
const tenThousands=value=>value==null?null:Math.floor(value/10000)

function article(input, complexNo, groupKey, warnings) {
  // The page has already passed the shared contract; normalize only here.
  const a=input,articleNo=String(a.articleNumber)
  const space=a.spaceInfo,prices=a.priceInfo??{},detail=a.articleDetail??{},broker=a.brokerInfo,verification=a.verificationInfo??{}
  const exclusive=space.exclusiveSpace,supply=space.supplySpace
  const direction=optionalArticleText(detail.direction)
  const date=optionalArticleText(verification.articleConfirmDate)
  const exposureStartDate=validArticleDate(verification.exposureStartDate)?verification.exposureStartDate:null
  if(direction!==null&&!directions.has(direction))warnings.push({code:'unknown_direction',article_no:articleNo,value:direction})
  const areaName=optionalArticleText(space.supplySpaceName)
  return {
    article_no: articleNo, group_key: groupKey, complex_no: complexNo, trade_type: a.tradeType,
    exclusive_key: Math.floor(exclusive),
    naver_area_name: areaName===null?null:areaName+(optionalArticleText(space.nameType)??''),
    exclusive_m2: exclusive, supply_m2: supply,
    price: tenThousands(prices.dealPrice),
    deposit: tenThousands(prices.warrantyPrice),
    rent: tenThousands(prices.rentPrice),
    dong: optionalArticleText(a.dongName), floor: optionalArticleText(detail.floorInfo),
    direction: direction===null?null:directions.get(direction)||direction, confirmed_at: date,
    exposure_start_date: exposureStartDate,
    verification_type: optionalArticleText(verification.verificationType),
    brokerage_name: broker.brokerageName, cp_id: broker.cpId,
    description: optionalArticleText(detail.articleFeatureDescription)??'',
  }
}

// Parse one page validated by the shared contract. Inside one group the first copy of
// a registration wins; a representative may repeat itself in its own list.
function parsePage(page, complexNo, pageNumber) {
  const diagnostic=validateArticlePage(page,complexNo)
  if(diagnostic)throw new ParseError(formatFailureDetail({...diagnostic,page:pageNumber},{source:'server'}),'format',diagnostic)
  const result=page.result
  const groups=result.list.map(group=>{
    const representative=group.representativeArticleInfo,key=String(representative.articleNumber),warnings=[]
    const seen=new Set([key]),members=[article(representative,complexNo,key,warnings)]
    for(const input of group.duplicatedArticleInfo?.articleInfoList??[]) {
      const no=String(input.articleNumber)
      if(seen.has(no))continue
      seen.add(no);members.push(article(input,complexNo,key,warnings))
    }
    const exclusive=new Set(members.map(a=>a.brokerage_name)).size===1
    const name=typeof representative.complexName==='string'?representative.complexName.trim():''
    return {key,ids:[...seen],rows:members.map(member=>({...member,is_exclusive:exclusive})),warnings,
      complexName:name.length>=1&&name.length<=100?name:null}
  })
  return {total_count:result.totalCount,has_next_page:result.hasNextPage,cursor:cursorKey(result),groups}
}

// Shared by whole-capture parsing and ingest. Overlapping groups are dropped whole
// (first copy kept); a same cursor or three pages without a new group stop at that
// page with a server diagnostic. Earlier pages are never rewritten.
function parseSequence(pages, complexNumber, maxGroups, strict) {
  const complexNo = id(complexNumber, 'complexNumber')
  if (!Array.isArray(pages) || !pages.length) fail('pages')
  const result={total_count:null,first_total_count:null,last_total_count:null,changed_pages:[],page_total_counts:[],received_count:0,
    has_next_page:false,complex_name:null,listings:[],warnings:[],removed_groups:0,overlap_pages:[],stop_reason:null,stop_detail:''}
  const state=createOverlapState()
  for (const [pageIndex,page] of pages.entries()) {
    const pageNumber=pageIndex+1
    let parsed,check
    try {
      parsed=parsePage(page,complexNo,pageNumber)
      check=checkPageOverlap(state,{number:pageNumber,cursor:parsed.cursor,has_next_page:parsed.has_next_page,groups:parsed.groups})
      if(check.stop)throw new ParseError(formatRepeatDetail(repeatDiagnostic(check.stop),{source:'server'}),'repeat')
    } catch(e) {
      if (!(e instanceof ParseError) || strict || pageIndex===0) throw e
      result.stop_reason=e.reason;result.stop_detail=e.message
      break
    }
    if(result.page_total_counts.length&&parsed.total_count!==result.total_count)result.changed_pages.push(pageNumber)
    result.page_total_counts.push(parsed.total_count)
    result.first_total_count=result.page_total_counts[0]
    result.last_total_count=result.total_count=parsed.total_count
    result.removed_groups=state.removed_groups;result.overlap_pages=[...state.overlap_pages]
    const kept=check.kept.map(index=>parsed.groups[index])
    const accepted=kept.slice(0,Math.max(0,maxGroups-result.received_count))
    for (const group of accepted) {
      if(result.complex_name===null&&result.received_count===0)result.complex_name=group.complexName
      result.listings.push(...group.rows)
      result.warnings.push(...group.warnings)
      result.received_count++
    }
    result.has_next_page=parsed.has_next_page || accepted.length<kept.length
    if (result.received_count>=maxGroups) break
  }
  result.warnings=[...new Map(result.warnings.map(w=>[`${w.article_no}:${w.value}`, w])).values()]
  return result
}

export function parseArticlePages(pages, complexNumber) {
  const {stop_reason,stop_detail,...result}=parseSequence(pages,complexNumber,Infinity,true)
  return result
}

// Ingest accepts only whole pages validated by the shared contract, then trims
// complete groups (including all registrations). A failure after page 1 keeps the prefix.
export function parseArticlePrefix(pages, complexNumber, maxGroups) {
  return parseSequence(pages,complexNumber,maxGroups,false)
}
