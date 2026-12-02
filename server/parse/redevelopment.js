// Pure parser for saved redevelopment captures. The caller owns request provenance.
import {ParseError} from './articles.js'
import {directions} from './directions.js'
import {createOverlapState,checkPageOverlap,cursorKey,repeatDiagnostic,formatRepeatDetail} from '../../shared/page-overlap.js'

const fail=(field,reason='format')=>{throw new ParseError(`Invalid or missing ${field}`,reason)}
const object=(v,field)=>v && typeof v==='object' && !Array.isArray(v)?v:fail(field)
const text=(v,field)=>typeof v==='string' && v.trim()?v:fail(field)
const optionalText=(v,field)=>v===undefined || v===null || v===''?null:text(v,field)
const integer=(v,field)=>Number.isSafeInteger(v) && v>=0?v:fail(field)
const id=(v,field)=>((typeof v==='string' && /^[1-9]\d*$/.test(v)) || (Number.isSafeInteger(v) && v>0)) && Number.isSafeInteger(Number(v))?String(v):fail(field)
const area=(v,field)=>v===undefined || v===null || v===0?null:typeof v==='number' && Number.isFinite(v) && v>0 && v<=Number.MAX_SAFE_INTEGER?v:fail(field)
function date(v,field) {
  if(v===undefined || v===null || v==='')return null
  if(typeof v!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString().slice(0,10)!==v)fail(field)
  return v
}
function money(v,field) {
  integer(v,field)
  if(v%10000!==0)fail('가격 단위 미확인')
  return v/10000
}
function article(input,target,trade,groupKey,warnings) {
  const a=object(input,'article'),articleNo=id(a.articleNumber,'articleNumber')
  if(a.complexNumber!==undefined)fail('complexNumber on redevelopment')
  if(a.redevelopmentAreaNumber!==undefined && id(a.redevelopmentAreaNumber,'article redevelopmentAreaNumber')!==target.source_no)fail('article redevelopmentAreaNumber mismatch')
  if(a.tradeType!==trade)fail('tradeType mismatch')
  if(a.realEstateType!=='F01')fail('realEstateType')
  const space=object(a.spaceInfo,'spaceInfo'),prices=object(a.priceInfo,'priceInfo')
  const detail=object(a.articleDetail,'articleDetail'),broker=object(a.brokerInfo,'brokerInfo')
  const verification=a.verificationInfo===undefined?{}:object(a.verificationInfo,'verificationInfo')
  const deal=money(prices.dealPrice,'dealPrice'),deposit=money(prices.warrantyPrice,'warrantyPrice'),rent=money(prices.rentPrice,'rentPrice')
  if((trade==='A1' && (deal<=0 || deposit!==0 || rent!==0)) ||
     (trade==='B1' && (deal!==0 || deposit<=0 || rent!==0)) ||
     (trade==='B2' && (deal!==0 || rent<=0)))fail('trade price mismatch')
  const exclusive=area(space.exclusiveSpace,'exclusiveSpace'),supply=area(space.supplySpace,'supplySpace')
  const direction=optionalText(detail.direction,'direction')
  if(direction && !directions.has(direction))warnings.push({code:'unknown_direction',article_no:articleNo,value:direction})
  const supplyName=optionalText(space.supplySpaceName,'supplySpaceName')
  return {
    article_no:articleNo,group_key:groupKey,complex_no:target.complex_no,trade_type:trade,
    exclusive_key:exclusive===null?null:Math.floor(exclusive),exclusive_m2:exclusive,supply_m2:supply,
    naver_area_name:supply===null || supplyName===null?null:supplyName+(optionalText(space.nameType,'nameType')??''),
    land_m2:area(space.landSpace,'landSpace'),floor_m2:area(space.floorSpace,'floorSpace'),
    price:trade==='A1'?deal:null,deposit:trade==='A1'?null:deposit,rent:trade==='B2'?rent:null,
    dong:optionalText(a.dongName,'dongName'),floor:optionalText(detail.floorInfo,'floorInfo'),
    direction:direction===null?null:directions.get(direction)??direction,
    confirmed_at:date(verification.articleConfirmDate,'articleConfirmDate'),
    exposure_start_date:date(verification.exposureStartDate,'exposureStartDate'),
    verification_type:optionalText(verification.verificationType,'verificationType'),
    brokerage_name:text(broker.brokerageName,'brokerageName'),cp_id:text(broker.cpId,'cpId'),
    description:optionalText(detail.articleFeatureDescription,'articleFeatureDescription'),
    real_estate_type:a.realEstateType,building_type:optionalText(a.buildingType,'buildingType'),
    business_step:optionalText(detail.businessStep,'businessStep'),
  }
}

export function parseRedevelopmentPages(captures,target) {
  object(target,'target')
  if(target.kind!=='redevelopment')fail('target kind')
  const sourceNo=id(target.source_no,'target source_no')
  if(target.source_no!==sourceNo || target.complex_no!==`redevelopment:${sourceNo}`)fail('target identity')
  if(!Array.isArray(captures) || !captures.length)fail('captures')
  const listings=[],warnings=[],state=createOverlapState()
  let total,hasNextPage,trade,complexName=null,received=0
  for(const [index,capture] of captures.entries()) {
    object(capture,'capture')
    const request=object(capture.request,'request')
    if(id(request.redevelopmentAreaNumber,'redevelopmentAreaNumber')!==sourceNo)fail('redevelopmentAreaNumber mismatch')
    if(request.complexNumber!==undefined)fail('request complexNumber on redevelopment')
    if(!Array.isArray(request.tradeTypes) || request.tradeTypes.length!==1 || !['A1','B1','B2'].includes(request.tradeTypes[0]))fail('request tradeTypes')
    if(trade!==undefined && trade!==request.tradeTypes[0])fail('request tradeTypes mismatch')
    trade=request.tradeTypes[0]
    const envelope=object(capture.response,'response')
    if(envelope.isSuccess!==true)fail('isSuccess')
    const result=object(envelope.result,'result'),count=integer(result.totalCount,'totalCount')
    if(total!==undefined && total!==count)fail('inconsistent totalCount','total_changed')
    total=count
    if(!Array.isArray(result.list) || typeof result.hasNextPage!=='boolean')fail('result list/hasNextPage')
    hasNextPage=result.hasNextPage
    // Parse every group first: a changed shape stays a format failure even in a dropped copy.
    const groups=result.list.map(group=>{
      object(group,'group')
      const representative=object(group.representativeArticleInfo,'representativeArticleInfo')
      const key=id(representative.articleNumber,'representative articleNumber')
      const members=new Map(),inputs=[representative],groupWarnings=[]
      let brokerageCount=null
      if(group.duplicatedArticleInfo!==undefined) {
        const duplicates=object(group.duplicatedArticleInfo,'duplicatedArticleInfo')
        if(!Array.isArray(duplicates.articleInfoList) || !duplicates.articleInfoList.length)fail('articleInfoList')
        inputs.push(...duplicates.articleInfoList)
        if(duplicates.realtorCount!==undefined)brokerageCount=integer(duplicates.realtorCount,'realtorCount')
      }
      // The first copy of a registration wins, even when a later copy differs.
      for(const input of inputs) {
        const parsed=article(input,target,trade,key,groupWarnings)
        if(!members.has(parsed.article_no))members.set(parsed.article_no,parsed)
      }
      return {key,ids:[...members.keys()],warnings:groupWarnings,representative,
        rows:[...members.values()].map(row=>({...row,brokerage_count:brokerageCount,is_exclusive:brokerageCount===null?null:brokerageCount===1}))}
    })
    const check=checkPageOverlap(state,{number:index+1,cursor:cursorKey(result),has_next_page:hasNextPage,groups})
    if(check.stop)throw new ParseError(formatRepeatDetail(repeatDiagnostic(check.stop),{source:'server'}),'repeat')
    for(const group of check.kept.map(i=>groups[i])) {
      listings.push(...group.rows);warnings.push(...group.warnings);received++
      if(complexName===null) {
        const name=optionalText(group.representative.articleName,'articleName')?.trim()
        if(name && name.length<=100)complexName=name
      }
    }
    if(received>total)fail('totalCount smaller than received groups')
  }
  const reachedEnd=!hasNextPage,overlap=state.removed_groups>0
  // Redevelopment already stops on any total change, so the allowance is the dropped groups only.
  const complete=reachedEnd && (overlap?Math.abs(received-total)<=state.removed_groups:received===total)
  return {total_count:total,received_count:received,has_next_page:hasNextPage,complex_name:complexName,
    outcome:complete?(total===0?'empty':'complete'):'partial',removed_groups:state.removed_groups,overlap_pages:[...state.overlap_pages],
    listings,warnings:[...new Map(warnings.map(w=>[`${w.article_no}:${w.value}`,w])).values()]}
}
