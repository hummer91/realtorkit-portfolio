import {knownNumber,compareNullable,areaValue,areaLabel,redevelopmentAreas,isRedevelopment,complexLabel,redevelopmentCollectionNotice} from './listing-values.js'
import {readNextPageVisibility} from '../shared/protocol.js'
import {readFormatDetail,ARTICLE_FIELD_LABELS,FORMAT_RULE_LABELS} from '../shared/article-fields.js'
import {readTotalDriftDetail,readOrderDriftDetail,translateLegacyCollectionDetail} from './collection-notes.js'
import {readRepeatDetail,LEGACY_REPEAT_DETAIL,NO_PROGRESS_PAGES} from '../shared/page-overlap.js'
export const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export function renderUnknownDirections(groups=[]) {
  const items=groups.map(group=>{
    const articles=group.articles.filter(a=>typeof a.article_no==='string'&&/^\d+$/.test(a.article_no))
    if(!articles.length)return ''
    const links=articles.slice(0,5).map(a=>`<li><a href="https://fin.land.naver.com/articles/${a.article_no}" target="_blank" rel="noopener noreferrer">${escape(group.value)} · ${escape(a.complex_name??a.complex_no)} · 매물 ${escape(a.article_no)} ↗</a></li>`).join('')
    return `<ul>${links}${articles.length>5?`<li class="muted">외 ${articles.length-5}건</li>`:''}</ul>`
  }).join('')
  return items?`<div class="unknown-directions">${items}<p class="muted">네이버에서 실제 향을 확인한 뒤 개발자에게 알려 주세요</p></div>`:''
}
export function money(value){
  if(!knownNumber(value))return '정보 없음'
  const amount=Math.trunc(value), large=Math.floor(amount/10000), small=amount%10000
  return large?`${large}억${small?' '+small.toLocaleString('ko-KR')+'만':''}`:`${small.toLocaleString('ko-KR')}만`
}
export const trades={A1:'매매',B1:'전세',B2:'월세'}
export const listingTrades={...trades,other:'기타'}
const tradeBucket=code=>['A1','B1','B2'].includes(code)?code:'other'
const tradeCodes=rows=>[...new Set(rows.map(row=>row.trade_type))].join(' · ')
const otherPriceFields=[['price','매매가'],['deposit','보증금'],['rent','월세']]
export const price=l=>{
  if(tradeBucket(l.trade_type)==='other'){
    const parts=otherPriceFields.filter(([field])=>knownNumber(l[field])&&l[field]>0).map(([field,label])=>`${label} ${money(l[field])}`)
    return parts.join(' / ')||(hasPrice(l)?'0만':'가격 정보 없음')
  }
  return l.trade_type==='B2'?`보증금 ${money(l.deposit)} / 월세 ${money(l.rent)}`:money(l.trade_type==='B1'?l.deposit:l.price)
}
const range=values=>{const low=Math.min(...values),high=Math.max(...values);return low===high?money(low):`${money(low)} ~ ${money(high)}`}
const propertyKey=row=>JSON.stringify([row.complex_no,row.group_key])
const brokerLink=([name,no])=>/^\d+$/.test(no)?`<a class="broker" href="https://fin.land.naver.com/articles/${no}" target="_blank" rel="noopener noreferrer">${escape(name)} ↗</a>`:`<span class="broker">${escape(name)}</span>`
// 3곳 이상이면 칸에는 앞의 2곳(수집 순서)과 '외 N곳'만 두고, 이 물건의 중개사 전체는 팝오버로 연다.
function brokerCell(rows,offices,removed,prices){
  const all=[...offices]
  if(all.length<3)return `<div class="brokers">${all.map(brokerLink).join(' ')}</div>`
  const first=rows[0],id=`brokers-${removed?'gone':'live'}-${escape(first.complex_no)}-${escape(first.group_key)}`,dong=first.dong==null?(isRedevelopment(first)?'—':'동 미확인'):/동$/.test(first.dong)?first.dong:`${first.dong}동`
  return `<div class="brokers">${all.slice(0,2).map(brokerLink).join(' ')} <button type="button" class="broker-more" popovertarget="${id}" aria-expanded="false">외 ${all.length-2}곳</button></div>`
    +`<div class="broker-popover" id="${id}" popover role="dialog" aria-labelledby="${id}-title"><div class="broker-popover-head"><p><strong id="${id}-title">${escape(dong)} ${first.floor==null?(isRedevelopment(first)?'—':'층 미확인'):`${escape(first.floor)}층`} · ${escape(tradeBucket(first.trade_type)==='other'?`기타(${tradeCodes(rows)})`:trades[first.trade_type])} ${escape(prices)}</strong><span>${isRedevelopment(first)&&first.brokerage_count===null?'묶음 정보 없음':`중개사 ${first.brokerage_count??all.length}곳`} · 등록 ${rows.length}건</span></p><button type="button" class="broker-popover-close" popovertarget="${id}" popovertargetaction="hide">닫기</button></div><div class="broker-popover-list">${all.map(brokerLink).join(' ')}</div></div>`
}
// 팝오버를 버튼 아래(아래가 모자라고 위가 넉넉하면 위)에, 화면 양쪽 16px 안에 둔다. 스크롤을 더한 문서 좌표다.
export function brokerPopoverPosition(button,size,view){
  const below=view.height-button.bottom>=size.height+8||button.top<size.height+8
  return {left:Math.max(16,Math.min(button.left,view.width-size.width-16))+view.scrollX,top:(below?button.bottom+6:button.top-size.height-6)+view.scrollY}
}
const properties=rows=>{const map=new Map();for(const row of rows){const key=propertyKey(row);if(!map.has(key))map.set(key,[]);map.get(key).push(row)}return [...map.values()]}
const hasPrice=row=>tradeBucket(row.trade_type)==='other'?otherPriceFields.some(([field])=>knownNumber(row[field])):row.trade_type==='B2'?knownNumber(row.deposit)&&knownNumber(row.rent):knownNumber(row.trade_type==='B1'?row.deposit:row.price)
function priceRange(rows,trade){
  if(!rows.length)return '현재 물건 없음'
  const known=rows.filter(hasPrice)
  if(!known.length)return '가격 정보 없음'
  if(trade==='other'){
    const parts=otherPriceFields.flatMap(([field,label])=>{
      const values=known.map(l=>l[field]).filter(knownNumber)
      return values.some(value=>value>0)?[`${label} ${range(values)}`]:[]
    })
    return parts.join(' / ')||'0만'
  }
  return trade==='B2'?`보증금 ${range(known.map(l=>l.deposit))} / 월세 ${range(known.map(l=>l.rent))}`:range(known.map(l=>l.trade_type==='B1'?l.deposit:l.price))
}
const comparePrice=(a,b)=>Number(!hasPrice(a))-Number(!hasPrice(b))||(tradeBucket(a.trade_type)==='other'?compareNullable(a.price,b.price)||compareNullable(a.deposit,b.deposit)||compareNullable(a.rent,b.rent):a.trade_type==='B2'?compareNullable(a.deposit,b.deposit)||compareNullable(a.rent,b.rent):compareNullable(a.trade_type==='B1'?a.deposit:a.price,a.trade_type==='B1'?b.deposit:b.price))
const latestExposure=rows=>rows.reduce((latest,row)=>row.exposure_start_date>latest?row.exposure_start_date:latest,'')
// One property comparator for both area groups and trade tables; stable sort keeps collection order on a full tie.
export function compareProperties(a,b,sort='price',mode='exclusive'){
  const lowest=rows=>rows.reduce((chosen,row)=>comparePrice(row,chosen)<0?row:chosen)
  return (sort==='recent'?latestExposure(b).localeCompare(latestExposure(a)):0)
    ||comparePrice(lowest(a),lowest(b))||compareNullable(areaValue(a[0],mode),areaValue(b[0],mode))
    ||compareNullable(a[0].dong,b[0].dong)
}
export function priceListings(listings,removed=[],{sort='price',mode='exclusive'}={}){
  const active=new Set(listings.map(propertyKey)),compare=(a,b)=>compareProperties(a,b,sort,mode)
  return Object.keys(listingTrades).map(trade=>{
    const rows=listings.filter(row=>tradeBucket(row.trade_type)===trade),gone=removed.filter(row=>tradeBucket(row.trade_type)===trade&&!active.has(propertyKey(row)))
    return {trade,properties:properties(rows).sort(compare),removedProperties:properties(gone).sort(compare),registrationCount:rows.length}
  }).filter(section=>section.properties.length||section.removedProperties.length)
}
export function groupListings(listings,removed=[],mode='exclusive',{sort}={}){
  const groups=new Map(),active=new Set(listings.map(propertyKey))
  function add(row,disappeared){
    if(disappeared && active.has(propertyKey(row)))return
    const area=areaValue(row,mode),trade=tradeBucket(row.trade_type),key=JSON.stringify([mode,area,trade])
    if(!groups.has(key))groups.set(key,{area,mode,trade,rows:[],gone:[]})
    groups.get(key)[disappeared?'gone':'rows'].push(row)
  }
  listings.forEach(l=>add(l,false));removed.forEach(l=>add(l,true))
  const ordered=rows=>{const items=properties(rows);return ['price','recent'].includes(sort)?items.sort((a,b)=>compareProperties(a,b,sort,mode)):items}
  return [...groups.values()].map(g=>({...g,properties:ordered(g.rows),removedProperties:ordered(g.gone),registrationCount:g.rows.length})).sort((a,b)=>compareNullable(a.area,b.area)||Object.keys(listingTrades).indexOf(a.trade)-Object.keys(listingTrades).indexOf(b.trade))
}
export function filterTradeGroups(groups,tradeTypes=Object.keys(listingTrades)){
  return groups.filter(group=>tradeTypes.includes(group.trade))
}
function propertyRows(rows,changes,removed,showComplex,{mode,sort='price'}={}){
  const first=rows[0],offices=new Map()
  rows.forEach(l=>{if(!offices.has(l.brokerage_name))offices.set(l.brokerage_name,l.article_no)})
  const badge=text=>`<span class="badge">${text}</span>`
  const exclusive=first.is_exclusive===true||(!Object.hasOwn(first,'is_exclusive')&&!isRedevelopment(first)&&offices.size===1)
  const badges=[removed?badge('사라짐'):'',!removed&&exclusive?badge('단독'):'',!removed&&rows.some(l=>changes.added?.includes(l.article_no))?badge('신규'):'',!removed&&rows.some(l=>changes.price_changed?.some(c=>c.article_no===l.article_no))?badge('가격 변경'):''].join('')
  const priceRows=[...rows].sort(comparePrice)
  const prices=[...new Set(priceRows.map(price))].join(' · ')
  const display=value=>value===null||value===undefined||value===''?'—':escape(value)
  const displayField=value=>value==null&&!isRedevelopment(first)?'미확인':display(value)
  const count=isRedevelopment(first)&&first.brokerage_count===null?'<p class="muted">묶음 정보 없음</p>':knownNumber(first.brokerage_count)?`<p class="muted">중개사 ${first.brokerage_count}곳</p>`:''
  const cells=[['동',displayField(first.dong)+`<div class="badges">${badges}</div>`],['층',displayField(first.floor)],['호가',escape(prices)+(tradeBucket(first.trade_type)==='other'?`<small class="trade-code">네이버 거래 유형 코드 ${escape(tradeCodes(rows))}</small>`:'')],['향',displayField(first.direction)],['확인일',displayField(first.confirmed_at)],['특징',display(first.description)],['중개사',brokerCell(rows,offices,removed,prices)+count]]
  if(sort==='recent')cells.splice(4,0,['등록일',escape(latestExposure(rows)||'—')])
  if(mode)cells.unshift(['면적',escape(isRedevelopment(first)?redevelopmentAreas(first,mode):areaLabel(first,mode))])
  if(showComplex)cells.unshift(['단지',escape(first.complex_name)])
  return `<tr${removed?' class="removed"':''}>${cells.map(([label,text])=>`<td data-label="${label}">${text}</td>`).join('')}</tr>`
}
function missingValueNotice(rows,{sort}={}){
  const prices=rows.filter(row=>!hasPrice(row)).length,dates=rows.filter(row=>!row.exposure_start_date).length
  const unconfirmed=rows.filter(row=>!isRedevelopment(row)&&['dong','floor','direction','confirmed_at'].some(field=>row[field]===null)).length
  return (prices?`<p class="value-warning" role="status">가격 정보가 없는 등록 ${prices}건은 가격 범위 계산에서 제외했습니다. 호가 정렬에서는 뒤에 표시합니다.</p>`:'')
    +(sort==='recent'&&dates?`<p class="value-warning" role="status">등록일 정보가 없는 등록 ${dates}건이 있습니다. 날짜가 없는 물건은 최신순의 끝에 표시합니다.</p>`:'')
    +(unconfirmed?`<p class="value-warning" role="status">네이버가 비워 보낸 동·층·향·확인일은 ‘미확인’으로 표시했습니다(등록 ${unconfirmed}건)</p>`:'')
}
export function renderGroups(groups,changes={}, {showComplex=false,tradeTypes=Object.keys(listingTrades),sort='price'}={}){
  if(!tradeTypes.length)return '<p class="empty">표시할 거래유형을 선택하세요.</p>'
  if(!groups.length)return '<p class="empty">저장된 매물이 없습니다.</p>'
  const visible=filterTradeGroups(groups,tradeTypes)
  if(!visible.length)return '<p class="empty">선택한 거래유형의 매물이 없습니다.</p>'
  return visible.map(g=>{
    const rows=g.rows.length?g.rows:g.gone
    const exclusive=[...new Set(rows.map(l=>areaValue(l,'exclusive')))].map(v=>v??'정보 없음').join('·'),naver=[...new Set(rows.map(l=>areaValue(l,'naver')))].map(v=>v??'정보 없음').join('·'),pyeong=[...new Set(rows.map(l=>knownNumber(l.supply_m2)&&l.supply_m2>0?Math.floor(l.supply_m2/3.305785):'정보 없음'))].join('·')
    const legacy=['exclusive','naver'].includes(g.mode)&&rows.every(l=>!isRedevelopment(l))&&g.area!==null
    const title=legacy?(g.mode==='naver'?`네이버 ${naver} (전용 ${exclusive}㎡ · 공급 ${pyeong}평)`:`전용 ${exclusive}㎡ (네이버 ${naver} · 공급 ${pyeong}평)`):areaLabel(rows[0],g.mode)
    const showArea=rows.some(isRedevelopment)||!legacy
    const prices=priceRange(g.rows,g.trade)
    return `<details class="area-group" open><summary><span class="area-title">${escape(title)} <span class="trade">${listingTrades[g.trade]}</span></span><span class="group-count">${g.properties.length}개 · 등록 ${g.registrationCount}건</span><strong class="range">${escape(prices)}</strong></summary>${missingValueNotice(g.rows,{sort})}<div class="listing-table"><table class="${showArea?'price-table ':''}${sort==='recent'?'recent-table':''}${showComplex?' with-complex':''}"><thead><tr>${[...(showComplex?['단지']:[]),...(showArea?['면적']:[]),'동','층',sort==='price'?'호가 ▲':'호가','향',...(sort==='recent'?['등록일 ▼']:[]),'확인일','특징','중개사'].map(s=>`<th scope="col">${s}</th>`).join('')}</tr></thead><tbody>${g.properties.map(p=>propertyRows(p,changes,false,showComplex,{sort,mode:showArea?g.mode:undefined})).join('')}${g.removedProperties.map(p=>propertyRows(p,changes,true,showComplex,{sort,mode:showArea?g.mode:undefined})).join('')}</tbody></table></div></details>`
  }).join('')
}

export function renderPriceOrder(sections,changes={}, {showComplex=false,mode='exclusive',tradeTypes=Object.keys(listingTrades),sort='price'}={}){
  if(!tradeTypes.length)return '<p class="empty">표시할 거래유형을 선택하세요.</p>'
  if(!sections.length)return '<p class="empty">저장된 매물이 없습니다.</p>'
  const visible=filterTradeGroups(sections,tradeTypes)
  if(!visible.length)return '<p class="empty">선택한 거래유형의 매물이 없습니다.</p>'
  return visible.map(s=>{
    const title=sort==='recent'?'최신 등록순':'호가 낮은 순'
    const columns=[...(showComplex?['단지']:[]),'면적','동','층',sort==='price'?'호가 ▲':'호가','향',...(sort==='recent'?['등록일 ▼']:[]),'확인일','특징','중개사']
    return `<details class="area-group price-group" data-trade="${s.trade}" open><summary><span class="area-title">${listingTrades[s.trade]} <span class="trade">${title}</span></span><span class="group-count">${s.properties.length}개 · 등록 ${s.registrationCount}건</span><strong class="range">${escape(priceRange(s.properties.flat(),s.trade))}</strong></summary>${missingValueNotice(s.properties.flat(),{sort})}<div class="listing-table"><table class="price-table${sort==='recent'?' recent-table':''}${showComplex?' with-complex':''}"><thead><tr>${columns.map(label=>`<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${s.properties.map(p=>propertyRows(p,changes,false,showComplex,{mode,sort})).join('')}${s.removedProperties.map(p=>propertyRows(p,changes,true,showComplex,{mode,sort})).join('')}</tbody></table></div></details>`
  }).join('')
}
function renderListings(listings,removed,changes,{mode,sort,group,showComplex=false,tradeTypes}){
  if(group)return renderGroups(groupListings(listings,removed,mode,{sort}),changes,{showComplex,tradeTypes,sort})
  return renderPriceOrder(priceListings(listings,removed,{sort,mode}),changes,{mode,sort,showComplex,tradeTypes})
}

export function jobScopeLabel(job){
  return job?.scope==='complex'?`${job.complexes?.[0]?.name||job.complexes?.[0]?.complex_no||'선택 단지'}만`:`전체 ${job?.complexes?.length??0}곳`
}
export function renderJobScope(job){
  if(!job)return ''
  return `<span class="job-scope">${escape(jobScopeLabel(job))}</span>${job.scope==='complex'?'<span class="scope-note">다른 단지는 각 단지의 마지막 저장본을 표시합니다.</span>':''}`
}
const incompleteOutcome=outcome=>outcome&&['partial','error','blocked','parse_error'].includes(outcome.status)
const reasonCode=outcome=>outcome.stop_reason==='repeat'&&outcome.stop_detail==='페이지 안전 상한에 도달했습니다'?'page_limit':outcome.stop_reason||({blocked:'blocked',parse_error:'format',partial:'incomplete'}[outcome.status])
const knownCount=value=>Number.isSafeInteger(value)&&value>=0
const countText=value=>value.toLocaleString('ko-KR')
function limitCounts(outcome){
  const received=outcome.received_count,total=outcome.total_count
  if(!knownCount(received))return ''
  // A per-complex limit has an exact received cap; today's policy never belongs to an older table.
  const redevelopment=outcome.redevelopment||isRedevelopment(outcome)||outcome.trades?.length
  const cap=knownCount(outcome.max_groups)?outcome.max_groups:received
  const saved=redevelopment?`${countText(received)}묶음을 받았습니다.`:`최대 ${countText(cap)}묶음 중 ${countText(received)}묶음까지 받았습니다.`
  return `${saved} ${knownCount(total)&&total>=received?`전체 ${countText(total)}묶음 중 ${countText(total-received)}묶음은 받지 못했습니다.`:'전체 묶음 수와 남은 묶음 수는 확인하지 못했습니다.'}`
}
function capacityLabel(outcome){
  // Exact verified producer strings only; arbitrary detail can contain raw payload or secrets.
  if(outcome.stop_detail==='수집 결과가 안전한 처리 용량을 초과했습니다')return '안전한 처리 용량'
  if(outcome.stop_detail==='수집 결과가 세션 저장 한도를 초과했습니다')return '임시 보관 용량'
  return '용량 한도'
}
function nextPageGuidance(outcome,{partial=outcome.status==='partial'&&!outcome.previous&&(outcome.received_count??0)>0}={}){
  if(reasonCode(outcome)!=='timeout')return null
  const visibility=readNextPageVisibility(outcome.stop_detail)
  if(!visibility)return null
  return visibility==='hidden'?[
    '다음 페이지를 받지 못했습니다.','수집 페이지가 표시되지 않은 상태였습니다.','Chrome 창을 띄워 둔 채 갱신하세요.',
  ]:[partial?'다음 페이지 응답이 오지 않아 일부만 저장했습니다.':'이번 갱신에서 다음 페이지 응답을 받지 못했습니다.',
    '창이 가려졌는지는 확인하지 못했습니다.','다음 갱신에서는 Chrome 창이 보이는지 확인해 주세요.']
}
// Only the shared strict reader's grammar names a condition; extension 1.6.2 text gets update guidance.
const repeatConditionLabels={same_cursor:'같은 다음 쪽 위치가 다시 나옴',no_progress:`연속 ${NO_PROGRESS_PAGES}쪽 새 매물 묶음 없음`}
const legacyRepeatGuidance='이전 확장 기록이라 어느 조건인지 남아 있지 않습니다. 확장 1.6.3으로 업데이트하면 겹친 매물은 빼고 계속 받습니다.'
// article renders one listing number (digits only, guaranteed by readRepeatDetail) as text or a link.
function repeatContext(repeat,article){
  const pages=repeat.condition==='same_cursor'?`${repeat.page}쪽(${repeat.base_page}쪽과 같음)`:`${repeat.page-NO_PROGRESS_PAGES+1}~${repeat.page}쪽`
  const numbers=repeat.article_nos.map(article).join(', ')
  const overlap=numbers||repeat.omitted?` · 겹친 매물${numbers?` ${numbers}`:''}${repeat.omitted?` 외 ${repeat.omitted}건`:''}`:''
  return ` · ${pages}${overlap} · ${repeat.source==='extension'?'확장':'서버'} 검사`
}
const articleLink=no=>`<a href="https://fin.land.naver.com/articles/${no}" target="_blank" rel="noopener noreferrer">${no} ↗</a>`
function stopLabel(outcome,{jobStatus,includeDetail=true}={}){
  const code=reasonCode(outcome),http=outcome.http_status
  const guidance=nextPageGuidance(outcome)
  if(guidance)return guidance.join(' ')
  if(code==='size')return `${capacityLabel(outcome)}${capacityLabel(outcome)==='용량 한도'?'로':' 한도로'} ${outcome.status==='partial'?'일부만 받음':'받지 못함'}`
  jobStatus=outcome.job_status??jobStatus
  const labels={limit:'수집 한도까지 저장',page_limit:'페이지 안전 상한에 도달해 중단',timeout:'다음 페이지 응답 대기 시간 초과',http_error:`다음 페이지 응답 실패${http?`(HTTP ${http})`:''}`,format:'응답 형식이 바뀌었거나 해석하지 못함',repeat:'같은 페이지가 반복됨',size:'수집 결과가 확장 저장 한도를 넘음',tab_closed:'수집 중 단지 탭이 닫힘',list_missing:'다음 페이지를 불러올 목록 영역을 찾지 못함',recovery:'확장 재시작 후 다음 페이지 대기 복구 실패',blocked:`네이버 차단 응답${http?`(${http})`:''}·로그인·캡차로 중단`,job_time:'갱신 전체 시간 한도에 가까워 중단',total_changed:'수집 중 전체 개수가 바뀜',count_mismatch:'전체 개수와 받은 개수가 다름',incomplete:'다음 페이지를 받지 못함(확장 버전 확인 필요)',next_page_unsupported:'다음 페이지 미지원 — 첫 페이지만 저장',not_attempted:jobStatus==='blocked'?'앞 단지에서 차단이 감지되어 멈춤':'이번 갱신에서 수집하지 못함'}
  const redevelopment=outcome.redevelopment||isRedevelopment(outcome)
  if(code==='total_changed'&&!redevelopment)labels.total_changed='수집 중 전체 개수가 바뀌어 그 쪽부터 저장하지 않음(이전 기록)'
  if(code==='repeat'){
    const repeat=readRepeatDetail(outcome.stop_detail)
    if(repeat)return `반복으로 멈춤 — ${repeatConditionLabels[repeat.condition]}${includeDetail?repeatContext(repeat,escape):''}`
    if(outcome.stop_detail===LEGACY_REPEAT_DETAIL)return `${labels.repeat}${includeDetail?` · ${legacyRepeatGuidance}`:''}`
  }
  const detail=redevelopment?outcome.stop_detail:translateLegacyCollectionDetail(outcome.stop_detail)
  return `${labels[code]||'수집 실패'}${includeDetail&&detail?` · 상세: ${detail}`:''}`
}
const totalDrift=outcome=>outcome?.status==='ok'&&outcome.stop_reason==='total_drift'&&!outcome.redevelopment&&!isRedevelopment(outcome)
function currentTotalDrift(current){
  return !isRedevelopment(current.complex)&&current.snapshot&&current.latest_attempt?.job_id===current.snapshot.id&&totalDrift(current.snapshot)?current.snapshot:null
}
function driftSummary(outcome){
  const detail=readTotalDriftDetail(outcome.stop_detail)
  return `끝까지 받음 · 수집 중 전체 매물 수 바뀜${detail?`(${detail.first_total_count}→${detail.last_total_count})`:''} · 사라짐 판정 안 함`
}
function renderTotalDriftNote(outcome,listings){
  const detail=readTotalDriftDetail(outcome.stop_detail)
  const received=outcome.received_count??new Set(listings.map(l=>l.group_key)).size,registrations=outcome.registration_count??listings.length
  const pages=detail?detail.changed_pages.map(page=>`${page}쪽`).join(', ')+(detail.omitted_page_count?` … 외 ${detail.omitted_page_count}쪽`:''):''
  const counts=detail?`<p>${escape(`처음 ${detail.first_total_count}개 → 마지막 ${detail.last_total_count}개 · ${pages}에서 바뀜 · 저장 ${received}개(중개사 등록 ${registrations}건)`)}</p>`:''
  return `<div class="collection-note" role="status"><p>끝까지 받았습니다. 수집하는 동안 네이버 전체 매물 수가 바뀌었습니다.</p>${counts}<p>이번 회차는 사라짐을 판정하지 않았습니다. 새 매물·가격 변동은 그대로 표시합니다.</p></div>`
}
// Overlapping groups were dropped and the run reached the end (ok · order_drift).
const orderDrift=outcome=>outcome?.status==='ok'&&outcome.stop_reason==='order_drift'
const latestSnapshot=current=>current.snapshot&&current.latest_attempt?.job_id===current.snapshot.id?current.snapshot:null
function currentOrderDrift(current){
  const snapshot=latestSnapshot(current)
  return snapshot&&orderDrift(snapshot)?snapshot:null
}
// A redevelopment target keeps an empty detail; its trades carry the canonical details.
function removedGroups(outcome){
  if(!(outcome.redevelopment||isRedevelopment(outcome)))return readOrderDriftDetail(outcome.stop_detail)?.removed_groups??null
  const details=(outcome.trades??[]).filter(t=>t.stop_reason==='order_drift').map(t=>readOrderDriftDetail(t.stop_detail))
  return details.length&&details.every(Boolean)?details.reduce((sum,detail)=>sum+detail.removed_groups,0):null
}
function orderDriftSummary(outcome){
  const removed=removedGroups(outcome)
  return `끝까지 받음 · 수집 중 순서 바뀜${removed===null?'':`(겹친 묶음 ${removed}개 뺌)`} · 사라짐 판정 안 함`
}
function renderOrderDriftNote(outcome,listings){
  const detail=readOrderDriftDetail(outcome.stop_detail)
  const received=outcome.received_count??new Set(listings.map(l=>l.group_key)).size,registrations=outcome.registration_count??listings.length
  const pages=detail?detail.overlap_pages.map(page=>`${page}쪽`).join(', ')+(detail.omitted_page_count?` … 외 ${detail.omitted_page_count}쪽`:''):''
  const total=knownCount(outcome.total_count)?` · 전체 ${outcome.total_count}개`:''
  const totals=detail?.first_total_count!==null&&detail?.first_total_count!==undefined?` · 전체 매물 수 ${detail.first_total_count}→${detail.last_total_count}`:''
  const headline=`끝까지 받았습니다. 수집하는 동안 네이버 매물 순서가 바뀌어, 두 번 나온 매물 묶음${detail?` ${detail.removed_groups}개는`:'은'} 한 번만 저장했습니다.`
  const counts=detail?`<p>${escape(`겹친 쪽 ${pages} · 저장 ${received}개(중개사 등록 ${registrations}건)${total}${totals}`)}</p>`:''
  return `<div class="collection-note" role="status"><p>${escape(headline)}</p>${counts}<p>순서가 바뀌는 동안 건너뛴 매물이 있을 수 있어 이번 회차는 사라짐을 판정하지 않았습니다. 새 매물·가격 변동은 그대로 표시합니다.</p></div>`
}
// Canonical repeat diagnostics link their listing numbers like format stops; anything else stays text.
function renderRepeatStop(outcome){
  if(reasonCode(outcome)!=='repeat'||outcome.redevelopment||isRedevelopment(outcome))return null
  const repeat=readRepeatDetail(outcome.stop_detail)
  return repeat?`반복으로 멈춤 — ${repeatConditionLabels[repeat.condition]}${repeatContext(repeat,articleLink)}`:null
}
const diagnosticStop=outcome=>renderFormatStop(outcome)??renderRepeatStop(outcome)
// Only the shared reader's canonical grammar can produce a link; legacy detail stays text.
function renderFormatStop(outcome){
  if(reasonCode(outcome)!=='format'||outcome.redevelopment||isRedevelopment(outcome))return null
  const detail=readFormatDetail(outcome.stop_detail)
  if(!detail){
    const legacy=outcome.stop_detail==='매물 응답 형식 변경 또는 JSON 해석 실패'
    return legacy?escape(stopLabel(outcome))+' · 이전 확장 기록이라 원인 칸이 없습니다. 확장 1.6.1로 업데이트하면 표시 칸이 비어도 계속 받습니다.':null
  }
  return `형식 검사에서 멈춤 — ${escape(ARTICLE_FIELD_LABELS[detail.field])} ${escape(FORMAT_RULE_LABELS[detail.rule])}`
    +(detail.page?` · ${detail.page}쪽`:'')
    +(detail.article_no?` · <a href="https://fin.land.naver.com/articles/${detail.article_no}" target="_blank" rel="noopener noreferrer">매물 ${detail.article_no} ↗</a>`:'')
    +` · ${detail.source==='extension'?'확장':'서버'} 검사`
    +(detail.source==='extension'&&detail.field==='tradeType'&&detail.rule==='value'?' · 확장 1.6.2로 업데이트하면 이 매물을 ‘기타’로 받습니다.':'')
}
// A newer failed/omitted attempt describes this refresh; its saved table can be older.
function entryOutcome({snapshot,latest_attempt:attempt}){
  if(attempt&&attempt.job_id!==snapshot?.id&&incompleteOutcome(attempt))return attempt
  return snapshot?{...(attempt?.job_id===snapshot.id?attempt:{}),...snapshot}:null
}
export function renderIncompleteSummary(outcomes,{jobStatus,maxGroups}={}){
  const completedNote=outcome=>totalDrift(outcome)||orderDrift(outcome)
  const relevant=outcomes.filter(outcome=>completedNote(outcome)||incompleteOutcome(outcome)||['pending','not_collected','empty'].includes(outcome.status))
  const lines=relevant.map(outcome=>{
    if(totalDrift(outcome))return `<p class="collection-note" role="status">${escape(outcome.name)}: ${escape(driftSummary(outcome))}</p>`
    if(orderDrift(outcome))return `<p class="collection-note" role="status">${escape(outcome.name)}: ${escape(orderDriftSummary(outcome))}</p>`
    const redevelopment=outcome.redevelopment||isRedevelopment(outcome)
    const includeDetail=!redevelopment&&['format','repeat','total_changed','count_mismatch'].includes(reasonCode(outcome))
    const state=outcome.status==='not_collected'?'아직 수집 안 함 · PC 크롬에서 지금 갱신을 시작하세요.':outcome.status==='empty'?'빈 결과 · 수집 성공, 0건':outcome.status==='pending'?"아직 저장 전 · 다음 '지금 갱신'에서 수집합니다":`${redevelopment?({partial:'일부 수집 · ',parse_error:'응답 해석 실패 · '}[outcome.status]||''):''}${stopLabel(outcome,{jobStatus,includeDetail})}${reasonCode(outcome)==='limit'?` · ${limitCounts({...outcome,max_groups:outcome.max_groups??maxGroups})}`:''}${outcome.previous?' · 이전 저장본 표시':''}`
    const format=diagnosticStop(outcome)
    return `<p class="incomplete-line">${escape(outcome.name)}: ${format===null?escape(state):format+(outcome.previous?' · 이전 저장본 표시':'')}</p>`
  }).join('')
  return lines?`<div class="all-status${relevant.some(completedNote)?' has-collection-note':''}" role="status">${lines}</div>`:''
}
function renderCollectionWarning(current,{date,jobStatus}){
  if(!current)return ''
  const drift=currentTotalDrift(current)
  if(drift)return renderTotalDriftNote(drift,current.listings)
  const order=!isRedevelopment(current.complex)&&currentOrderDrift(current)
  if(order)return renderOrderDriftNote(order,current.listings)
  const outcome=entryOutcome(current)
  if(!incompleteOutcome(outcome))return ''
  const reason=reasonCode(outcome),cause=`${isRedevelopment(current.complex)?({partial:'일부 수집 · ',parse_error:'응답 해석 실패 · '}[outcome.status]||''):''}${stopLabel({...outcome,redevelopment:isRedevelopment(current.complex)},{jobStatus})}`,snapshot=current.snapshot
  const previous=outcome.job_id&&outcome.job_id!==snapshot?.id
  const format=diagnosticStop({...outcome,redevelopment:isRedevelopment(current.complex)})
  if(format!==null){
    const received=outcome.received_count??new Set(current.listings.map(l=>l.group_key)).size,total=outcome.total_count
    const saved=(previous||!snapshot)&&snapshot?`<p>${escape(`이전에 저장한 매물(${date(snapshot.finished_at)})을 표시합니다.`)}</p>`:''
    const counts=!previous&&snapshot?`<p>${escape(`저장 ${received}개(중개사 등록 ${outcome.registration_count??current.listings.length}건) · ${knownCount(total)?`전체 ${total}개 · 가져오지 못한 매물 ${Math.max(0,total-received)}개`:'전체 개수를 알 수 없음'}`)}</p>`:''
    return `<div class="partial-warning" role="status"><p>${format}</p>${counts}${saved}<p>이번 회차는 끝까지 받지 못해 사라짐을 판정하지 않았습니다.</p></div>`
  }
  const guidance=nextPageGuidance(outcome,{partial:outcome.status==='partial'&&!previous&&Boolean(snapshot)})
  if(guidance){
    const received=outcome.received_count??0,total=outcome.total_count
    const counts=outcome.status==='partial'&&!previous&&snapshot?`저장 ${received}개(중개사 등록 ${outcome.registration_count??current.listings.length}건) · ${Number.isFinite(total)?`전체 ${total}개 · 가져오지 못한 매물 ${Math.max(0,total-received)}개`:'전체 개수를 알 수 없음'}`:''
    const saved=(previous||!snapshot)&&snapshot?`이전에 저장한 매물(${date(snapshot.finished_at)})을 표시합니다.`:''
    return `<div class="partial-warning" role="status">${[...guidance,counts,saved,'이번 회차는 끝까지 받지 못해 사라짐을 판정하지 않았습니다.'].filter(Boolean).map(text=>`<p>${escape(text)}</p>`).join('')}</div>`
  }
  if(reason==='size'){
    const known=value=>Number.isFinite(value)&&value>=0
    const received=outcome.received_count??new Set(current.listings.map(l=>l.group_key)).size,total=outcome.total_count
    const partial=outcome.status==='partial'&&!previous&&snapshot
    const headline=partial?(known(total)?`전체 ${total}개 중 ${received}개를 저장했습니다. ${capacityLabel(outcome)}에 닿아 나머지 ${Math.max(0,total-received)}개는 받지 못했습니다.`:`${received}개를 저장했습니다. ${capacityLabel(outcome)}에 닿아 나머지는 받지 못했습니다.`):'용량 한도에 닿아 이번 갱신에서 이 단지를 받지 못했습니다.'
    const saved=!partial&&snapshot?`<p>${escape(`이전에 저장한 매물(${date(snapshot.finished_at)})을 표시합니다.`)}</p>`:''
    return `<div class="partial-warning" role="status"><p>${escape(headline)}</p>${saved}${outcome.stop_detail?`<p>${escape(cause)}</p>`:''}${outcome.job_scope==='all'?'<p>이 단지만 선택해 갱신하면 용량 한도를 이 단지 혼자 씁니다.</p>':''}<p>이번 회차는 끝까지 받지 못해 사라짐을 판정하지 않았습니다.</p></div>`
  }
  if(previous||!snapshot){
    const saved=snapshot?`이전에 저장한 매물(${date(snapshot.finished_at)})을 표시합니다. `:''
    return `<div class="partial-warning" role="status"><p>${escape(`최근 갱신에서 이 단지를 수집하지 못했습니다. 원인: ${cause}. ${saved}개발자에게 검토를 요청하세요.`)}</p></div>`
  }
  const known=value=>Number.isFinite(value)&&value>=0
  const received=outcome.received_count??new Set(current.listings.map(l=>l.group_key)).size
  const total=outcome.total_count,registrations=outcome.registration_count??current.listings.length
  const remaining=known(total)&&reason!=='total_changed'?Math.max(0,total-received):null
  const limit=reason==='limit'
  const headline=reason==='next_page_unsupported'?'다음 페이지 미지원 — 첫 페이지만 저장':limit?`수집 한도까지 저장. ${limitCounts({...outcome,received_count:received,redevelopment:isRedevelopment(current.complex)})}`:'수집 중 오류가 발생해 완료하지 못했습니다. 개발자에게 검토를 요청하세요.'
  const counts=`저장 ${received}개(중개사 등록 ${registrations}건) · ${known(total)?`전체 ${total}개`:'전체 개수를 알 수 없음'} · ${reason==='next_page_unsupported'?'추가 매물 개수는 확인하지 못했습니다':reason==='total_changed'?'수집 중 전체 개수가 바뀜':remaining!==null?`가져오지 못한 매물 ${remaining}개`:'남은 개수를 알 수 없음'} · 원인: ${cause}`
  return `<div class="partial-warning" role="status"><p>${escape(headline)}</p>${!limit?`<p>${escape(counts)}</p>`:outcome.stop_detail||isRedevelopment(current.complex)?`<p>${escape(cause)}</p>`:''}<p>이번 회차는 끝까지 받지 못해 사라짐을 판정하지 않았습니다.</p></div>`
}

export function renderComplexSection(current,{mode='exclusive',date,section=true,tradeTypes,jobStatus,sort='price',group=true,maxGroups}={}){
  const areaMode=mode,headingId=`complex-heading-${current?.complex.complex_no||'none'}`
  const redevelopment=isRedevelopment(current?.complex)
  const tradeStates=(current?.latest_attempt?.trades??current?.snapshot?.trades??[]).map(t=>`${trades[t.trade_type]||t.trade_type} ${t.stop_reason==='size'?stopLabel({...t,redevelopment},{includeDetail:false}):t.status==='ok'?`완료(${t.received_count}묶음${t.stop_reason==='order_drift'?` · 순서 바뀜${readOrderDriftDetail(t.stop_detail)?`, 겹친 ${readOrderDriftDetail(t.stop_detail).removed_groups}개 뺌`:''}`:''})`:t.status==='partial'?
    (t.stop_reason==='limit'?`수집 한도까지 저장 · ${limitCounts({...t,max_groups:current.snapshot?.max_groups??current.latest_attempt?.max_groups})}`:`일부 수집${t.stop_reason?`(${stopLabel({...t,redevelopment},{includeDetail:false})})`:''}`):
    ({empty:'빈 결과',not_attempted:'미시도',blocked:'차단',error:'실패',parse_error:'해석 실패'}[t.status]||'확인 중')}`).join(' · ')
  const drifted=redevelopment&&current&&currentOrderDrift(current)
  const state=redevelopment?`<p class="collection-state" role="status">${drifted?'순서 바뀜 · 사라짐 판정 안 함 · ':''}${!current.snapshot&&!current.latest_attempt?'아직 수집 안 함 · ':current.snapshot?.status==='ok'&&!current.listings.length?'빈 결과 · 수집 성공, 0건 · ':''}${redevelopmentCollectionNotice(maxGroups)}</p>${tradeStates?`<p class="collection-state" role="status">${escape(tradeStates)}</p>`:''}`:''
  const decorate=rows=>rows.map(row=>({...row,kind:current.complex.kind}))
  const body=`<div class="list-heading"><h2 id="${escape(headingId)}">${escape(current?complexLabel(current.complex):'단지 없음')}</h2><span class="muted">표 저장 ${escape(date(current?.snapshot?.finished_at))}</span></div>${state}${renderCollectionWarning(current,{date,jobStatus})}<div${section?'':' id="groups"'}>${current?.snapshot?renderListings(decorate(current.listings),decorate(current.removed),current.changes,{mode:areaMode,sort,group,tradeTypes}):current?`<p class="empty">${redevelopment?'저장된 재개발 매물이 없습니다.':'아직 저장된 매물이 없습니다. PC 크롬에서 갱신하면 여기에 표시됩니다.'}</p>`:'<p class="empty">등록된 단지가 없습니다. 단지 관리에서 링크를 추가해 주세요.</p>'}</div>`
  return section?`<section class="complex-section" aria-labelledby="${escape(headingId)}">${body}</section>`:body
}

export function mergeEntries(entries,{jobStatus}={}){
  const merged={listings:[],removed:[],changes:{added:[],price_changed:[]},outcomes:[],snapshots:[],jobStatus}
  for(const entry of entries){
    const {complex,snapshot}=entry
    if(snapshot)merged.snapshots.push({job_id:snapshot.id,name:complexLabel(complex),finished_at:snapshot.finished_at})
    const named=rows=>rows.map(row=>({...row,complex_no:complex.complex_no,complex_name:complexLabel(complex),kind:complex.kind}))
    merged.listings.push(...named(entry.listings))
    merged.removed.push(...named(entry.removed))
    merged.changes.added.push(...(entry.changes?.added||[]))
    merged.changes.price_changed.push(...(entry.changes?.price_changed||[]))
    const outcome=entryOutcome(entry)
    if(currentTotalDrift(entry))merged.outcomes.push({...outcome,name:complexLabel(complex)})
    else if(currentOrderDrift(entry))merged.outcomes.push({...outcome,name:complexLabel(complex),redevelopment:isRedevelopment(complex)})
    else if(incompleteOutcome(outcome))merged.outcomes.push({...outcome,name:complexLabel(complex),redevelopment:isRedevelopment(complex),previous:Boolean(snapshot&&outcome.job_id&&outcome.job_id!==snapshot.id)})
    else if(!snapshot&&!entry.latest_attempt)merged.outcomes.push({status:isRedevelopment(complex)?'not_collected':'pending',name:complexLabel(complex)})
    else if(snapshot?.status==='ok'&&!entry.listings.length&&isRedevelopment(complex))merged.outcomes.push({status:'empty',name:complexLabel(complex)})
    else if(!snapshot)merged.outcomes.push({status:'partial',stop_reason:'not_attempted',name:complex.name})
  }
  return merged
}

export function renderMergedListings(merged,mode='exclusive',{tradeTypes,sort='price',group=true,date=value=>value?new Date(value).toLocaleString('ko-KR'):'아직 없음'}={}){
  const times=new Set(merged.snapshots?.map(s=>s.job_id)).size>1?`<details class="snapshot-times"><summary>단지마다 저장 시각이 다릅니다</summary><ul>${merged.snapshots.map(s=>`<li><span>${escape(s.name)}</span> <span>표 저장 ${escape(date(s.finished_at))}</span></li>`).join('')}</ul></details>`:''
  return `${times}${renderIncompleteSummary(merged.outcomes,{jobStatus:merged.jobStatus})}<div id="groups">${renderListings(merged.listings,merged.removed,merged.changes,{mode,sort,group,showComplex:true,tradeTypes})}</div>`
}
