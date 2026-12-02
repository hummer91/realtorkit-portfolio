import {ParseError} from './articles.js'
import {parseRedevelopmentPages} from './redevelopment.js'
import {isRedevelopmentRequest,TRADE_TYPES} from '../../shared/protocol.js'
import {formatOrderDriftDetail} from '../../src/collection-notes.js'

const failures=['error','blocked','parse_error']
const cursorOf=capture=>({lastInfo:capture.response.result.lastInfo,seed:capture.response.result.seed})
// Success is established by parsing captures. Declared outcomes only establish failures.
export function redevelopmentAttempts(item) {
  return TRADE_TYPES.map(trade=>{
    const attempt=item?.trades?.find(t=>t.trade_type===trade)
    return {trade_type:trade,status:failures.includes(attempt?.status)?attempt.status:
      item?.pages?.some(c=>c?.request?.tradeTypes?.[0]===trade)?'parse_error':'not_attempted'}
  })
}

// Validate before writing rows. A broken request chain or changed response shape
// invalidates this target; repeat/count changes retain only whole validated pages.
export function parseRedevelopmentIngest(item,target,limit) {
  if(item.stop?.reason==='format' || item.trades?.some(t=>t.status==='parse_error' && t.stop_reason!=='repeat'))
    throw new ParseError(item.stop?.message || '재개발 응답 형식 변경')
  const grouped=new Map(TRADE_TYPES.map(t=>[t,[]]))
  let lastTrade=-1
  for(const capture of item.pages) {
    const trade=capture?.request?.tradeTypes?.[0],index=TRADE_TYPES.indexOf(trade)
    if(index<lastTrade || index<0)throw new ParseError('재개발 거래유형 순서 불일치')
    grouped.get(trade).push(capture);lastTrade=index
  }
  const observed=new Map(),listings=[],warnings=[],ids=new Set(),trades=[]
  let total=0,received=0
  for(const trade of TRADE_TYPES) {
    const captures=grouped.get(trade),accepted=[]
    let parsed,stop=null
    for(const capture of captures) {
      const previous=accepted.at(-1)
      if(!isRedevelopmentRequest(capture?.request,target,trade,previous?cursorOf(previous):null) ||
         (previous && !previous.response.result.hasNextPage))
        throw new ParseError('재개발 요청 커서 또는 필터 불일치')
      try {
        const candidate=parseRedevelopmentPages([...accepted,capture],target)
        const result=capture.response.result
        if(result.hasNextPage && (!Array.isArray(result.lastInfo) || !result.lastInfo.length || typeof result.seed!=='string' || !result.seed))
          throw new ParseError('재개발 다음 페이지 커서 형식 변경')
        parsed=candidate;accepted.push(capture)
      } catch(e) {
        if(!(e instanceof ParseError) || !['repeat','total_changed'].includes(e.reason))throw e
        stop={reason:e.reason,message:e.message};break
      }
    }
    const declared=item.trades?.find(t=>t.trade_type===trade)
    if(!parsed) {
      trades.push({trade_type:trade,status:failures.includes(declared?.status)?declared.status:stop?'parse_error':'not_attempted',
        ...(stop?{stop_reason:stop.reason,stop_detail:stop.message}:{})})
      continue
    }
    observed.set(trade,parsed);total+=parsed.total_count
    if(!Number.isSafeInteger(total))throw new ParseError('Invalid totalCount sum')
    warnings.push(...parsed.warnings)
    const keys=[...new Set(parsed.listings.map(row=>row.group_key))],savedKeys=new Set(keys.slice(0,limit))
    const count=savedKeys.size;received+=count
    const limited=keys.length>limit || (count>=limit && parsed.has_next_page)
    if(limited)stop={reason:'limit',message:'수집 묶음 한도에 도달했습니다'}
    // Overlapping groups were dropped. Reaching the end judges completion with
    // the dropped groups as the allowance; an unfinished trade keeps its original reason.
    const overlap=!stop && parsed.removed_groups>0 && !parsed.has_next_page
    const drift=overlap && parsed.outcome!=='partial' && !failures.includes(declared?.status)
    if(overlap && !drift && !failures.includes(declared?.status))stop={reason:'count_mismatch',message:formatOrderDriftDetail(parsed)}
    if(!stop && parsed.outcome==='partial') {
      const reason=declared?.stop_reason || item.stop?.reason
      stop={reason:reason && !['limit','next_page_unsupported','not_attempted'].includes(reason)?reason:'incomplete',
        message:declared?.stop_detail || item.stop?.message || '다음 페이지를 받지 못했습니다'}
    }
    // Failure declarations may never make captured data look successful.
    if(failures.includes(declared?.status))stop={reason:declared.status==='blocked'?'blocked':'http_error',message:declared.stop_detail || '거래유형 응답 실패'}
    for(const row of parsed.listings) {
      if(ids.has(row.article_no))throw new ParseError('거래유형 간 중복 광고')
      ids.add(row.article_no)
      if(savedKeys.has(row.group_key))listings.push(row)
    }
    trades.push({trade_type:trade,status:declared?.status==='blocked'?'blocked':stop?'partial':parsed.outcome==='complete'?'ok':parsed.outcome,
      total_count:parsed.total_count,received_count:count,...(stop?{stop_reason:stop.reason,stop_detail:stop.message.slice(0,500)}:
        drift?{stop_reason:'order_drift',stop_detail:formatOrderDriftDetail(parsed)}:{})})
  }
  const external=item.stop && !['next_page_unsupported','not_attempted','limit'].includes(item.stop.reason)?item.stop:null
  const failure=trades.find(t=>t.status==='blocked') || trades.find(t=>t.stop_reason && t.stop_reason!=='order_drift') || trades.find(t=>t.status==='error')
  const reason=external?.reason || failure?.stop_reason || (failure?.status==='blocked'?'blocked':failure?.status==='error'?'http_error':
    trades.some(t=>t.status==='not_attempted')?'not_attempted':null)
  const detail=external?.message || failure?.stop_detail || (reason==='not_attempted'?'페이지가 요청하지 않은 거래유형은 미시도입니다':'')
  // Every trade finished; one or more only dropped overlaps. Removals are skipped.
  const drifted=!reason && trades.some(t=>t.stop_reason==='order_drift')
  const tradeNames={A1:'매매',B1:'전세',B2:'월세'}
  const missing=trades.filter(t=>t.status==='not_attempted').map(t=>`${tradeNames[t.trade_type]} 미시도`).join(' · ')
  const message=warnings.length?JSON.stringify(missing?{warnings,message:missing}:warnings):missing
  return {listings,trades,total_count:observed.size===TRADE_TYPES.length?total:null,received_count:received,stop_reason:reason || (drifted?'order_drift':null),
    stop_detail:detail.slice(0,500),message,
    status:reason?(received>0 || (reason==='not_attempted' && observed.size>0)?'partial':reason==='blocked'?'blocked':['repeat','total_changed'].includes(reason)?'parse_error':'error'):'ok',
    complex_name:[...observed.values()].find(p=>p.complex_name)?.complex_name}
}
