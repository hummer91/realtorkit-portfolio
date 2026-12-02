import {listingFacts,listingKey,priceText,safeLink} from './message.js'
import {renderBackupStatus} from './backup-status.js'
import {escape as e,money,trades} from '../listings.js'
import {kinds,statuses,defaultTrade,consultationNext,areaBands,bandsFor,areaLabel,priceReading,priceUnit,tradeFields} from './model.js'
const enc=value=>encodeURIComponent(value)
export const propertyStatuses={active:'내놓는 중',paused:'보류',closed:'끝남'}
const propertyTrades={A1:'매매로 내놓음',B1:'전세 놓음',B2:'월세 놓음'}
const attr=value=>e(value??'')
export const shortDate=value=>value?`${Number(value.slice(5,7))}/${Number(value.slice(8,10))}`:'연락 예정 없음'
export const timeLabel=value=>value?new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(value)):'기준 시각 없음'
const dateLabel=value=>new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'long',day:'numeric',weekday:'long'}).format(new Date(value+'T00:00:00Z'))
const title=(heading,sub='',action='')=>`<div class="heading"><div><h1 tabindex="-1">${e(heading)}</h1>${sub?`<p class="muted">${e(sub)}</p>`:''}</div>${action}</div>`
const newLink='<a class="btn primary" href="#new">고객 등록</a>'
const meta=c=>`${e(kinds[c.kind]||'구분 없음')} · <span class="tag ${attr(c.status)}">${e(statuses[c.status]||'')}</span>`
// A condition lists its complexes in saved order; older payloads only carry the first one.
export function conditionComplexes(c={}) {
  if(c.complexes?.length)return c.complexes
  const nos=c.complex_nos?.length?c.complex_nos:c.complex_no?[c.complex_no]:[]
  return nos.map((no,i)=>({complex_no:no,name:i===0?c.complex_name||c.complex?.name||null:null,hidden:i===0?Boolean(c.complex_hidden):false}))
}
function info(condition) {
  if(!condition)return '희망 조건 없음'
  const list=conditionComplexes(condition),first=list[0]?.name||condition.complex_name||condition.complex?.name||'단지'
  const chips=condition.exclusive_keys?.length?'전용 '+condition.exclusive_keys.join('·')+'㎡':''
  const range=condition.area_min!=null||condition.area_max!=null?areaLabel(condition.area_min??null,condition.area_max??null):''
  return `${list.length>1?`${first} 외 ${list.length-1}곳`:first} · ${trades[condition.trade_type]||''} · ${[chips,range].filter(Boolean).join(' · ')||'모든 면적'}`
}
export function conditionComplexList(condition) {
  const list=conditionComplexes(condition)
  if(list.length<2)return ''
  return `<details class="condition-complexes"><summary>단지 ${list.length}곳 보기</summary><ul>${list.map(c=>`<li>${e(c.name||'이름 없는 단지')}${c.hidden?' · 수집 대상에서 뺀 단지':''}</li>`).join('')}</ul></details>`
}
const slashTime=value=>{
  if(!value)return ''
  const parts=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(value))
  const part=type=>parts.find(p=>p.type===type)?.value
  return `${part('month')}/${part('day')} ${part('hour')}:${part('minute')}`
}
export function conditionSummary(condition) {
  if(!condition)return info(condition)
  return info(condition)+tradeFields(condition.trade_type).map(field=>{
    const min=condition[field+'_min'],max=condition[field+'_max'];if(min==null&&max==null)return ''
    return ` · ${field==='rent'?'월세 ':field==='deposit'&&condition.trade_type==='B2'?'보증금 ':''}${min==null?'':money(min)}${min==null?'':max==null?' 이상':' ~ '}${max==null?'':money(max)+(min==null?' 이하':'')}`
  }).join('')
}
export function phoneActions(c) {
  if(c.phone_status!=='saved'||!/^0[0-9-]+$/.test(c.phone||''))return `<button class="btn" data-action="add-phone" data-id="${attr(c.id)}">번호 추가</button>`
  return `<div class="phone-actions"><a class="btn soft" href="tel:${c.phone.replace(/\D/g,'')}" data-call="${attr(c.id)}" aria-label="${attr(c.alias)} 전화">전화</a><span class="desktop-phone">${e(c.phone)}</span><button class="btn desktop-phone" data-action="copy-phone" data-id="${attr(c.id)}" data-phone="${attr(c.phone)}" aria-label="${attr(c.alias)} 번호 복사">복사</button></div>`
}
export function propertySummary(p) {
  if(!p)return ''
  const price=p.trade_type==='B2'?`${p.deposit==null?'보증금 없음':'보증금 '+money(p.deposit)} · ${p.rent==null?'월세 없음':'월세 '+money(p.rent)}`:p[p.trade_type==='B1'?'deposit':'price']==null?'희망가 없음':`${p.trade_type==='B1'?'전세':'매매'} 희망 ${money(p[p.trade_type==='B1'?'deposit':'price'])}`
  return `${p.complex_name||'단지'}${p.dong?' '+p.dong+(/동$/.test(p.dong)?'':'동'):''} · ${p.exclusive_key?p.exclusive_key+'㎡':'면적 미정'} · ${price}`
}
const firstContactDate=(value,today)=>!value?'—':value.slice(0,4)===today?.slice(0,4)?shortDate(value):`${value.slice(0,4)}.${Number(value.slice(5,7))}.${Number(value.slice(8,10))}`
function customerCard(c,{due=false,today}={}) {
  const contactDue=due&&(c.reasons?c.reasons.contact_due:true)
  return `<article class="customer-card"><div class="row"><div class="avatar" aria-hidden="true">${e(c.alias.slice(0,1))}</div><div class="grow"><h3><a href="#customer/${enc(c.id)}">${e(c.alias)}</a></h3><p class="small muted">${meta(c)}</p></div><span class="tag ${contactDue&&c.days_overdue?'overdue':''}">${due?e(c.reason||(contactDue?(c.days_overdue?`${c.days_overdue}일 지남`:'오늘 연락'):'매물 소식')):e(shortDate(c.next_contact_date))}</span></div><p class="property-summary">${e(propertySummary(c.first_property))}${c.property_count>1?` · 외 ${c.property_count-1}채`: ''}</p><p class="condition-summary">${e(conditionSummary(c.first_condition))}${c.condition_count>1?` <span class="muted">외 ${c.condition_count-1}개</span>`:''}</p>${c.first_condition?conditionComplexList(c.first_condition):''}${c.note?`<p class="muted">${e(c.note)}</p>`:''}<div class="card-bottom"><span class="small muted">첫 연락 ${e(firstContactDate(c.first_contact_date,today))} · 마지막 기록 ${c.last_record_date?e(shortDate(c.last_record_date)):'없음'}</span><div class="actions">${phoneActions(c)}<a class="btn" href="#customer/${enc(c.id)}">고객 보기</a><button class="btn soft" data-action="consult" data-id="${attr(c.id)}">상담 기록</button></div></div></article>`
}
function scanNotices(scans=[],conditions=[]) {
  const latest=new Map()
  for(const scan of scans)if(!latest.has(scan.complex_no))latest.set(scan.complex_no,scan)
  const notices=[...latest.values()].filter(scan=>scan.status==='no_baseline'||scan.message==='부분 수집 회차')
  return [...new Set(notices.map(scan=>{
    const name=conditions.flatMap(conditionComplexes).find(c=>c.complex_no===scan.complex_no&&c.name)?.name
    return `${name?name+' · ':''}${scan.message}`
  }))].map(message=>`<p class="condition-state" role="status">${e(message)}</p>`).join('')
}
export function renderToday(home,filter='all') {
  const due=home.due.filter(c=>filter==='all'||(filter==='contact'?c.reasons?.contact_due:c.news_count>0))
  const heading=filter==='contact'?'연락할 고객':filter==='news'?'매물 소식이 있는 고객':'챙길 고객'
  const empty=filter==='news'?'새 매물 소식이 있는 고객이 없어요':filter==='contact'?'오늘 연락할 고객이 없어요':'오늘 연락할 고객이 없어요'
  return title('오늘 할 일',dateLabel(home.today),newLink)+`<div class="summary-strip">${[['지난 연락',home.counts.overdue,'overdue'],['오늘 연락',home.counts.today,''],['새 광고·인하 소식',home.counts.news_customers??0,'active'],['진행 중 고객',home.counts.active,'active']].map(([label,count,cls])=>`<div><span class="small muted">${label}</span><p class="stat ${cls}">${count}<small>명</small></p></div>`).join('')}</div>${scanNotices(home.news_scans)}<div class="filters" aria-label="오늘 할 일 필터">${[['all','전체'],['contact','연락할 고객'],['news','매물 소식']].map(([key,label])=>`<button class="chip" data-today-filter="${key}" aria-pressed="${filter===key}">${label}</button>`).join('')}</div><div class="today-layout"><section aria-label="${heading}"><h2>${heading} <span class="muted">${due.length}명</span></h2><div class="stack">${due.length?due.map(c=>customerCard(c,{due:true,today:home.today})).join(''):`<div class="empty"><h3>${home.total_customers?empty:'첫 고객을 등록해 보세요'}</h3><p class="muted">${home.total_customers?'연락일이나 새 매물 소식이 생기면 여기서 볼 수 있어요.':'별칭만 적어도 저장할 수 있어요.'}</p>${newLink}</div>`}</div></section><aside class="rail"><div class="quick-box"><h2>통화가 끝났나요?</h2><p class="muted">별칭으로 고객을 남기고 조건과 연락일은 천천히 더해 보세요.</p>${newLink}</div><section><h2>다가오는 연락</h2><p class="small muted">앞으로 7일</p>${home.upcoming.length?home.upcoming.map(c=>`<a class="upcoming" href="#customer/${enc(c.id)}"><strong>${e(shortDate(c.next_contact_date))}</strong><span>${e(c.alias)}</span></a>`).join(''):'<p class="muted">예정된 연락이 없어요.</p>'}</section></aside></div>`
}
export function renderCustomers(customers,{query='',status='active',group='',home}={}) {
  return title('고객','연락일 순으로 고객을 찾아보세요.',newLink)+`<div class="filters" aria-label="고객 구분">${[['','전체'],['seeking','구하는 고객'],['listing','내놓은 고객']].map(([key,label])=>`<button class="chip" data-customer-group="${key}" aria-pressed="${group===key}">${label}</button>`).join('')}</div><form id="search-form" class="search"><div><label for="query">별칭·번호 뒷자리 검색</label><input id="query" name="q" type="search" value="${attr(query)}" placeholder="별칭 또는 번호 뒷자리 4자리 이상"></div><div><label for="status-filter">상태</label><select id="status-filter" name="status">${Object.entries({...statuses,all:'전체'}).map(([key,label])=>`<option value="${key}" ${key===status?'selected':''}>${label}</option>`).join('')}</select></div><button class="btn" type="submit">검색</button></form><p class="small muted">${customers.length}명</p><div class="stack">${customers.length?customers.map(c=>customerCard(c,{today:home?.today})).join(''):`<div class="empty"><h2>${query?`'${e(query)}'에 맞는 고객이 없어요`:'등록된 고객이 없어요'}</h2>${newLink}</div>`}</div>`
}
const options=(items,value,empty)=>`${empty?`<option value="">${empty}</option>`:''}${Object.entries(items).map(([key,label])=>`<option value="${key}" ${key===value?'selected':''}>${label}</option>`).join('')}`
export function contactFields({value='',today,consult=false,prefix='contact'}) {
  return `<div class="field"><label for="${prefix}-next-date">다음 연락일</label><input id="${prefix}-next-date" type="date" name="next_contact_date" value="${attr(value)}"><div class="date-buttons">${(consult?[[1,'내일'],[3,'3일 뒤'],[7,'1주 뒤'],[14,'2주 뒤']]:[[0,'오늘'],[1,'내일'],[3,'3일 뒤'],[7,'1주 뒤']]).map(([days,label])=>`<button class="chip" type="button" data-days="${days}" data-today="${today}">${label}</button>`).join('')}<button class="chip" type="button" data-date-pick>직접 고르기</button><button class="chip" type="button" data-clear-date>없음</button></div>${consult?'<p class="small muted">비운 채 저장하면 연락 예정 없음이 되어 오늘 할 일에서 빠져요.</p>':''}</div>`
}
function customerFields(customer={},today,prefix='customer',phoneEnabled=false) {
  return `<div class="field"><label for="${prefix}-alias">별칭 <span class="muted">필수</span></label><input id="${prefix}-alias" name="alias" value="${attr(customer.alias)}" required maxlength="40" autocomplete="off" aria-describedby="${prefix}-alias-help duplicate-warning"><p class="small muted" id="${prefix}-alias-help">폰 연락처에 저장한 이름과 똑같이 적으면 찾기 쉬워요.</p><p id="duplicate-warning" class="warning" role="status"></p></div>
  <div class="field"><label for="${prefix}-phone">전화번호 <span class="muted">선택</span></label><input id="${prefix}-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" value="${attr(customer.phone)}" ${phoneEnabled?'':'disabled'} aria-describedby="${prefix}-phone-help ${prefix}-phone-error ${prefix}-phone-warning"><p class="small muted" id="${prefix}-phone-help">고객이 알고 있는 번호만 저장하세요${phoneEnabled?'':' · 전화번호 저장 설정이 필요해요'}</p>${customer.phone_status==='unreadable'?'<p class="warning" role="status">다시 입력이 필요해요</p>':''}<p id="${prefix}-phone-error" class="field-error" data-error="phone" role="alert"></p><p id="${prefix}-phone-warning" class="warning" data-phone-warning role="status"></p></div>
  <fieldset class="kind-chips"><legend>구분 · 선택</legend>${Object.entries({'':'미정',...kinds}).map(([key,label])=>`<label><input type="radio" name="kind" value="${key}" ${key===(customer.kind||'')?'checked':''}>${label}</label>`).join('')}</fieldset>
  <div class="field"><label for="${prefix}-status">상태</label><select id="${prefix}-status" name="status">${options(statuses,customer.status||'active')}</select></div>
  <div class="field"><label for="${prefix}-first-contact-date">최초 연락일 <span class="muted">선택</span></label><input id="${prefix}-first-contact-date" name="first_contact_date" type="date" value="${attr(prefix==='new'?today:customer.first_contact_date)}" max="${attr(today)}" aria-describedby="${prefix}-first-contact-help"><p class="small muted" id="${prefix}-first-contact-help">${prefix==='new'?'오늘로 채워 뒀어요. ':''}처음 연락한 날이에요. 모르면 비워 두세요.</p></div>
  <div class="field"><label for="${prefix}-note">한 줄 메모</label><textarea id="${prefix}-note" name="note" maxlength="200" rows="2">${e(customer.note||'')}</textarea></div>
  ${contactFields({value:customer.next_contact_date||'',today,prefix})}`
}
const fieldValue=(value,unit)=>value==null?'':String(value/(unit==='억'?10000:1))
const priceLabels={A1:{price:'매매가'},B1:{deposit:'전세금'},B2:{deposit:'보증금',rent:'월세'}}
const supplyText=area=>{
  const list=area.supply_pyeong||[]
  return list.length?`공급 ${list.length>1?`${list[0]}~${list.at(-1)}`:list[0]}평`:'공급 정보 없음'
}
export function complexChip(c) {
  return `<li class="complex-chip" data-complex-no="${attr(c.complex_no)}" data-name="${attr(c.name)}"><input type="hidden" name="complex_nos" value="${attr(c.complex_no)}">${e(c.name||'이름 없는 단지')}${c.hidden?' · 수집 대상에서 뺀 단지':''}<button type="button" class="chip-remove" data-remove-complex="${attr(c.complex_no)}" aria-label="${attr((c.name||'단지')+' 빼기')}">×</button></li>`
}
// Selected complexes in saved order; one missing from the current targets was hidden after saving.
export function selectedComplexes(complexes,condition={}) {
  const saved=conditionComplexes(condition)
  const nos=condition.complex_nos??saved.map(c=>c.complex_no)
  return nos.map(no=>{
    const current=complexes.find(c=>c.complex_no===no)
    return current?{complex_no:no,name:current.name,hidden:false}:{complex_no:no,name:saved.find(c=>c.complex_no===no)?.name||null,hidden:true}
  })
}
export function areaTypes(complexes,selected,{area_min=null,area_max=null,exclusive_keys=[]}={},names=[]) {
  if(!selected.length)return '<p class="small muted">단지를 고르면 단지별 면적형이 포함되는지 보여 드려요.</p>'
  return selected.map(no=>{
    const complex=complexes.find(c=>c.complex_no===no),name=complex?.name||names.find(c=>c.complex_no===no)?.name||'단지'
    if(!complex)return `<div class="area-type"><strong>${e(name)}</strong><p class="small muted">수집 대상에서 뺀 단지 — 면적형 정보 없음, 범위로 판정</p></div>`
    if(!complex.areas?.length)return `<div class="area-type"><strong>${e(name)}</strong><p class="small muted">수집 전 — 면적형 정보 없음, 범위로 판정</p></div>`
    return `<div class="area-type"><strong>${e(name)}</strong><ul>${complex.areas.map(area=>{
      const key=area.exclusive_key,inside=(area_min==null||key>=area_min)&&(area_max==null||key<=area_max)&&(!exclusive_keys.length||exclusive_keys.includes(key))
      return `<li class="${inside?'included':'excluded'}">전용 ${e(key)}㎡ · ${supplyText(area)} — ${inside?'포함':'빠짐'}</li>`
    }).join('')}</ul></div>`
  }).join('')
}
const previewMessages={empty:'단지를 고르면 맞는 매물 수를 보여 드려요.',invalid:'가격 칸을 고치면 다시 셉니다.',area:'면적 칸을 고치면 다시 셉니다.',too_many:'조건 하나에 단지는 20곳까지 담을 수 있어요.',error:'미리보기를 불러오지 못했어요. 저장은 할 수 있어요.',loading:'맞는 매물을 세는 중이에요…'}
export function renderPreview(state={kind:'empty'}) {
  if(state.kind!=='result')return `<p class="preview-message${state.kind==='error'?' warning':''}">${previewMessages[state.kind]||previewMessages.empty}</p>`
  const {total,complexes=[]}=state.result,times=complexes.map(c=>c.saved_at).filter(Boolean).sort()
  return `<p class="preview-total">맞는 매물 ${e(total)}개 · ${times.length?slashTime(times.at(-1))+' 저장분 기준':'저장분 없음'}</p><ul class="preview-complexes">${complexes.map(c=>`<li class="${attr(c.status)}">${e(c.name||'단지')} ${c.status==='not_collected'?'· 수집 전 · 0개로 셈':`${e(c.matched_count)}개${['partial','stale','collection_failed'].includes(c.status)?' · '+e(c.message):''}`}</li>`).join('')}</ul>`
}
export function conditionFields(complexes,condition={},prefix='condition') {
  const trade=condition.trade_type||'A1',selected=selectedComplexes(complexes,condition),chosen=new Set(selected.map(c=>c.complex_no))
  const min=condition.area_min??null,max=condition.area_max??null,pressed=bandsFor(min,max),keys=condition.exclusive_keys||[]
  const complexField=`<fieldset class="field complex-field"><legend>단지 <span class="small muted">여러 곳 선택 · 20곳까지</span></legend><ul class="complex-chips" aria-label="고른 단지">${selected.map(complexChip).join('')}</ul><label for="${prefix}-complex-search" class="small">단지 검색</label><input id="${prefix}-complex-search" type="search" data-complex-search placeholder="단지 이름으로 찾기" autocomplete="off"><ul class="complex-options">${complexes.map(c=>`<li data-name="${attr(c.name)}"><label><input type="checkbox" data-complex-option value="${attr(c.complex_no)}"${chosen.has(c.complex_no)?' checked':''}><span class="complex-name">${e(c.name)}</span><span class="small muted">${e(c.message||'')}</span></label></li>`).join('')}</ul>${complexes.length?'':'<p class="small muted">등록된 단지가 없어요. 아래 단지 추가로 먼저 등록해 주세요.</p>'}<div class="complex-actions"><button type="button" class="text-button" data-action="select-visible-complexes">보이는 단지 모두 고르기</button><button type="button" class="text-button" data-action="add-complex">원하는 단지가 없나요? 단지 추가</button></div><p id="${prefix}-error-complex_nos" class="field-error" data-error="complex_nos" role="alert"></p></fieldset>`
  const saved=keys.length?`<div class="saved-areas"><p>이전에 고른 면적: 전용 ${keys.map(e).join('·')}㎡</p>${keys.map(key=>`<input type="hidden" name="exclusive_keys" value="${attr(key)}">`).join('')}<button type="button" class="text-button" data-action="clear-saved-areas">지우기</button><p class="small muted">지우지 않으면 이 면적 안에서만 찾아요.</p></div>`:''
  const areaField=`<fieldset class="field area-field"><legend>면적 <span class="small muted">전용㎡ · 비우면 모든 면적</span></legend><div class="band-buttons" role="group" aria-label="평형대">${areaBands.map(band=>`<button type="button" class="chip" data-area-band="${band.key}" aria-pressed="${pressed.includes(band.key)}">${band.label}</button>`).join('')}</div><p class="small muted">20평대 이하 ~60㎡ · 30평대 61~85㎡ · 40평대 이상 86㎡~ (전용 기준)</p><div class="price-grid">${[['min','최소',min],['max','최대',max]].map(([end,label,value])=>`<div><label for="${prefix}-area-${end}" class="small">${label} (전용㎡)</label><input id="${prefix}-area-${end}" type="number" inputmode="numeric" name="area_${end}" min="1" max="999" step="1" value="${value??''}" placeholder="제한 없음" aria-describedby="${prefix}-error-area_${end}"><p id="${prefix}-error-area_${end}" class="field-error" data-error="area_${end}" role="alert"></p></div>`).join('')}</div>${saved}<div class="area-types" aria-live="polite">${areaTypes(complexes,selected.map(c=>c.complex_no),{area_min:min,area_max:max,exclusive_keys:keys},selected)}</div></fieldset>`
  const prices=tradeFields(trade).map(key=>{
    const unit=priceUnit(key),label=priceLabels[trade]?.[key]||key
    return `<fieldset class="field"><legend>${label} 범위 (${unit})</legend><div class="price-grid">${['min','max'].map(end=>{const value=fieldValue(condition[key+'_'+end],unit);return `<div><label for="${prefix}-${key}-${end}" class="small">${end==='min'?'최소':'최대'} (${unit})</label><input id="${prefix}-${key}-${end}" type="number" inputmode="decimal" name="${key}_${end}" min="0" max="${unit==='억'?1000:10000000}" step="${unit==='억'?'0.01':'1'}" value="${value}" placeholder="제한 없음" aria-describedby="${prefix}-reading-${key}-${end} ${prefix}-error-${key}-${end}"><p id="${prefix}-reading-${key}-${end}" class="price-reading small" data-reading="${key}_${end}">${priceReading(value,unit)}</p><p id="${prefix}-error-${key}-${end}" class="field-error" data-error="${key}_${end}" role="alert"></p></div>`}).join('')}</div></fieldset>`
  }).join('')
  return `${complexField}<div class="field"><label for="${prefix}-trade">거래 유형</label><select id="${prefix}-trade" name="trade_type">${options(trades,trade)}</select></div>${areaField}${prices}<p class="small muted">가격 양 끝은 비워도 됩니다. 매매가·전세금·보증금은 억(소수 둘째 자리까지), 월세는 만원으로 적어요.</p><div class="condition-preview" data-preview aria-live="polite">${renderPreview({kind:selected.length?'loading':'empty'})}</div>`
}
export function findHome(complexes,condition={},{folded=false}={}) {
  return `<section id="find-home" class="find-home" aria-labelledby="find-home-title"><h2 id="find-home-title">찾는 집</h2><p class="small muted">단지를 1곳 이상 고르면 희망 조건이 함께 저장돼요. 고르지 않으면 고객만 저장해요.</p>${folded?'<button type="button" class="btn" data-action="expand-find-home">찾는 집도 있으면 펼치기</button>':''}<fieldset id="new-condition-fields"${folded?' disabled hidden':''}>${conditionFields(complexes,condition,'new-condition')}</fieldset></section>`
}
export function complexDialog() {
  return `<dialog id="complex-dialog" aria-labelledby="complex-title"><form id="complex-form"><h2 id="complex-title">단지 추가</h2><p class="muted">네이버 단지 링크를 붙여 넣으세요. 추가만으로 매물을 수집하지 않아요.</p><label for="complex-link">네이버 단지 링크</label><input id="complex-link" name="link" type="url" required placeholder="https://new.land.naver.com/complexes/…"><p class="form-error" role="alert"></p><div class="actions"><button type="button" class="btn" data-close>취소</button><button type="submit" class="btn primary">단지 추가</button></div></form></dialog>`
}
export function renderNew({complexes,today,phoneEnabled=false,contactSupported=false}) {
  return title('고객 등록','별칭만 적어도 저장할 수 있어요.')+`<form id="new-form" class="panel editor">${contactSupported&&phoneEnabled?'<button type="button" class="btn contact-picker" data-action="pick-contact">연락처에서 가져오기</button>':''}${customerFields({},today,'new',phoneEnabled)}${findHome(complexes,{trade_type:defaultTrade('')})}<p class="form-error" role="alert"></p><div class="actions"><a class="btn" href="#today">취소</a><button class="btn primary" type="submit">고객 등록</button></div></form>${complexDialog()}`
}
// One heading per condition, then one line per complex so each collection state stays visible.
function conditionState(c,i) {
  if(!c.complexes?.length)return `<div class="condition-state ${attr(c.status)}"><strong>조건 ${i+1} · ${e(c.complex?.name||c.complex_name||'')}</strong><p>${e(c.message)}</p><p class="small muted">${c.snapshot?`기준 ${timeLabel(c.snapshot.finished_at||c.snapshot.created_at)}`:timeLabel(null)} · 맞는 물건 ${c.matched_count}개</p></div>`
  const where=c.complexes.length>1?`단지 ${c.complexes.length}곳`:e(c.complexes[0].name||'')
  return `<div class="condition-state ${attr(c.status)}"><strong>조건 ${i+1} · ${where} · 맞는 물건 ${e(c.matched_count)}개</strong><ul class="complex-states">${c.complexes.map(x=>`<li class="${attr(x.status)}"><strong>${e(x.name||'이름 없는 단지')}</strong> ${e(x.message)} · ${e(x.matched_count)}개</li>`).join('')}</ul></div>`
}
const listingVisible=(row,filter)=>filter==='all'||row.condition_ids.includes(filter)

export function renderListingSelection(result,filter,selection) {
  if(!selection?.keys.size)return ''
  const count=selection.keys.size
  const outside=result.listings.filter(row=>selection.keys.has(listingKey(row))&&!listingVisible(row,filter)).length
  return `<div class="listing-selection"><p><strong>${count}개 고름</strong>${outside?` <span>(다른 조건 필터 ${outside}개 포함)</span>`:''}</p><div class="actions"><button type="button" class="btn" data-action="clear-listings">전체 해제</button><button type="button" class="btn primary" data-action="open-message">보낼 글 만들기</button></div><p class="small warning">${selection.limitReached?'한 번에 20개까지 고를 수 있어요.':''}</p></div>`
}

export function renderListings(result,filter='all',selection) {
  if(!result||result.status==='no_conditions')return '<div class="empty">희망 조건을 추가하면 맞는 매물을 보여 드려요.</div>'
  const rows=result.listings.filter(row=>listingVisible(row,filter))
  const cards=rows.map(row=>{
    const {complex,dong,floor,trade,price,area,link}=listingFacts(row)
    const key=listingKey(row),checked=selection?.keys.has(key)
    const conditions=row.condition_ids.map(id=>result.conditions.findIndex(c=>c.id===id)+1).join('·')
    return `<article class="listing-card${checked?' picked':''}">
      <label class="listing-pick"><input type="checkbox" data-pick-listing value="${attr(key)}" aria-label="${attr(`${complex} ${dong} · ${floor} 고르기`)}"${checked?' checked':''}>고르기</label>
      <p class="small muted">${e(complex)} · <span class="tag">조건 ${conditions}</span></p>
      <h3>${e(dong)} · ${e(floor)}</h3><p class="price">${e(trade)} ${e(price)}</p><p>${e(area)}</p>
      <p class="small muted">중개사 ${row.brokerage_count||0}곳 · 확인 ${e(row.confirmed_at||'확인일 없음')}</p><p>${e(row.description||'')}</p>
      <div class="card-bottom">${link?`<a href="${e(link)}" target="_blank" rel="noopener noreferrer">네이버 매물 <span class="small">새 탭</span></a>`:'<span></span>'}<button class="btn soft" data-action="sent" data-group="${attr(row.group_key)}" data-job="${attr(row.job_id)}" data-complex="${attr(row.complex_no)}">보냈음</button></div>
      ${row.sent_at?`<p class="sent-mark">보냄 ${e(shortDate(row.sent_at))}</p>`:''}</article>`
  })
  return `<div class="condition-states">${result.conditions.map(conditionState).join('')}</div><div class="filters" aria-label="현재 매물 조건 필터"><button class="chip" data-filter="all" aria-pressed="${filter==='all'}">전체</button>${result.conditions.map((c,i)=>`<button class="chip" data-filter="${attr(c.id)}" aria-pressed="${filter===c.id}">조건 ${i+1}</button>`).join('')}</div><p class="small muted">${rows.length}개 물건 · 조건에 맞은 등록의 가격</p><div class="listing-grid">${cards.join('')}</div>${rows.length?'':'<p class="empty">표시할 매물이 없어요. 위 조건별 수집 상태를 확인해 주세요.</p>'}<p class="small muted">보냈음은 매물 안내 기록만 남깁니다. 외부 메시지는 보내지 않아요.</p><div id="listing-selection-slot">${renderListingSelection(result,filter,selection)}</div>`
}

export function renderMessageDialog() {
  return `<dialog id="message-dialog" aria-labelledby="message-title">
    <h2 id="message-title">보낼 글</h2>
    <p id="message-count" class="small muted"></p>
    <p id="message-selection-change" class="small warning" role="status"></p>
    <p id="message-removed" class="small warning" role="status"></p>
    <div class="field"><label for="message-text">고객에게 보낼 글</label><textarea id="message-text" rows="10" autofocus></textarea></div>
    <div class="message-polish">
      <div class="message-polish-controls">
        <button type="button" class="btn" data-action="start-polish" aria-describedby="message-polish-status" disabled>문장 다듬기</button>
        <button type="button" class="btn" data-action="restore-polish" hidden>원문으로 되돌리기</button>
        <p id="message-polish-status" class="small" role="status" hidden><span id="message-polish-copy"></span><span id="message-polish-elapsed" aria-hidden="true"></span><span id="message-polish-estimate"></span></p>
        <button type="button" class="btn" data-action="cancel-polish" hidden>그만두기</button>
      </div>
      <div id="message-polish-details" class="warning" hidden>
        <ul id="message-polish-reasons"></ul>
        <p>다시 눌러 볼 수 있어요.</p>
      </div>
    </div>
    <label class="listing-pick"><input type="checkbox" id="message-links">네이버 매물 링크 넣기</label>
    <p class="small muted">복사와 보냈음 기록은 따로예요. 보냈음은 상담 기록에 매물 안내를 남길 뿐 메시지를 보내지 않아요.</p>
    <div class="actions">
      <button type="button" class="btn primary" data-action="copy-message">복사</button>
      <button type="button" class="btn" data-action="rebuild-message">글 다시 만들기</button>
      <button type="button" class="btn soft" data-action="record-message">선택한 매물 모두 보냈음</button>
      <button type="button" class="btn" data-action="close-message">닫기</button>
    </div>
    <p id="message-feedback" role="status"></p>
    <p id="message-record-status" role="status"></p>
    <ul id="message-results" aria-label="매물별 기록 결과"></ul>
  </dialog>`
}
export function renderNews(result={news:[],scans:[]},conditions=[],past=false) {
  const events=result.news.filter(event=>past?event.status!=='new':event.status==='new')
  return `<section class="panel" id="${past?'past-news':'new-news'}"><h2 tabindex="-1">${past?'지난 소식':'새 소식'} <span class="small muted">${events.length}건</span></h2>${past?'':scanNotices(result.scans,conditions)}<div class="stack">${events.map(event=>{
    const row=event.snapshot,kind=event.kind==='new_ad'?'새 광고':'가격 인하'
    const url=safeLink(`https://fin.land.naver.com/articles/${enc(row.article_no)}`)
    return `<article class="news-card" aria-label="${kind} · ${attr(row.complex_name)}"><div class="row"><h3 class="grow">${kind}</h3><span class="small muted">${e(timeLabel(row.saved_at))}</span></div><p class="small muted">${e(row.complex_name)} · ${e(row.dong)}동 · ${e(row.floor)}층 · ${e(trades[row.trade_type])}</p><p class="price">${e(priceText(row))}</p>${event.kind==='price_drop'?(event.changes||[]).map(change=>`<p class="price-change">${e(priceText({...row,...change.before}))} → ${e(priceText({...row,...change.after}))}</p>`).join(''):''}<p>${e(event.message)}</p><p class="small muted">${event.condition_ids.map(id=>conditions.findIndex(c=>c.id===id)+1).filter(n=>n>0).map(n=>'조건 '+n).join(' · ')||'이전 희망 조건에 맞은 소식'}</p><div class="card-bottom"><a href="${e(url)}" target="_blank" rel="noopener noreferrer">네이버 매물 <span class="small">새 탭</span></a>${past?`<span class="sent-mark">${event.status==='sent'?'보냈음':'확인함'} · ${e(timeLabel(event.handled_at))}</span>`:`<div class="actions"><button class="btn" data-action="news-seen" data-id="${attr(event.id)}">확인함</button><button class="btn soft" data-action="news-sent" data-id="${attr(event.id)}">보냈음</button></div>`}</div></article>`
  }).join('')||`<p class="muted">${past?'아직 처리한 소식이 없어요.':'새 소식이 없어요.'}</p>`}</div>${past?'':'<p class="small muted">보냈음은 매물 안내 기록만 남깁니다. 외부 메시지는 보내지 않아요. 다음 연락일은 그대로예요.</p>'}</section>`
}
export function renderDetail(customer,{today,listings,news={news:[],scans:[]},propertyMarkets={},phoneEnabled=false,callReturn=false,consultHidden=false,listingSelection}) {
  const c=customer
  return title(c.alias,'전화와 상담 기록을 이어 보세요.',`<div class="actions">${phoneActions(c)}<a class="btn" href="#customers">고객 목록</a></div>`)+`<div class="detail-layout"><div class="stack"><section class="panel"><h2>고객 정보</h2><form id="customer-form">${customerFields(c,today,'customer',phoneEnabled)}<p class="form-error" role="alert"></p><button class="btn primary" type="submit">고객 정보 저장</button></form></section>${renderProperties(c,propertyMarkets)}<section class="panel"><div class="row"><h2 class="grow">희망 조건 <span class="small muted">${c.conditions.length}/10</span></h2><button class="btn" data-action="add-condition" ${c.conditions.length>=10?'disabled':''}>조건 추가</button></div><div class="stack">${c.conditions.map((condition,i)=>`<article class="condition-card"><h3>조건 ${i+1}</h3><p>${e(conditionSummary(condition))}</p>${conditionComplexList(condition)}${conditionComplexes(condition).length<2&&condition.complex_hidden?'<p class="warning">수집 대상에서 뺀 단지</p>':''}<div class="actions"><button class="btn" data-action="edit-condition" data-id="${attr(condition.id)}">조건 ${i+1} 수정</button><button class="btn" data-action="delete-condition" data-id="${attr(condition.id)}">조건 ${i+1} 삭제</button></div></article>`).join('')||'<p class="muted">찾는 집 조건을 더해 보세요.</p>'}</div></section>${renderNews(news,c.conditions)}<section class="panel" id="current-listings"><h2>현재 매물</h2><p id="listing-selection-announcement" role="status"></p><div id="listing-content">${renderListings(listings,listingSelection?.filter,listingSelection)}</div></section>${renderNews(news,c.conditions,true)}</div><aside class="stack"><section class="panel" id="consultation" ${consultHidden?'hidden':''}><h2>상담 기록 남기기</h2>${callReturn?'<p class="small muted" role="status">전화 뒤 돌아왔어요. 통화 여부와 상담 내용은 직접 남겨 주세요.</p><button type="button" class="btn" data-action="consult-later">나중에</button>':''}<form id="consultation-form"><div class="field"><label for="consultation-date">상담 날짜</label><input id="consultation-date" name="date" type="date" value="${today}" max="${today}" required></div><div class="field"><label for="consultation-note">상담 한 줄 메모 <span class="muted">필수</span></label><textarea id="consultation-note" name="note" required maxlength="200" rows="3"></textarea></div>${contactFields({value:callReturn?'':consultationNext(c.next_contact_date,today),today,consult:true,prefix:'consultation'})}<p class="form-error" role="alert"></p><button class="btn primary" type="submit">상담 기록 저장</button></form></section><section class="panel"><h2>상담 기록 <span class="small muted">${c.consultations.length}건</span></h2><div class="stack">${c.consultations.map(r=>`<article class="record"><div class="row"><strong class="grow">${e(r.date)} · ${r.kind==='sent'?'매물 안내':'상담'}</strong><button class="text-button" data-action="delete-record" data-id="${attr(r.id)}" aria-label="${attr(r.date)} 기록 삭제">삭제</button></div><p>${e(r.note)}</p>${r.kind==='sent'&&r.snapshot?`<details><summary>보낸 당시 매물</summary><p>${e(r.snapshot.complex_name)} · ${e(r.snapshot.dong)}동 · ${e(r.snapshot.floor)}층</p><p>${e((r.snapshot.prices||[]).map(priceText).join(' / '))}</p><p class="small muted">${e((r.snapshot.brokerage_names||[]).join(' · '))} · 저장 ${timeLabel(r.snapshot.saved_at)}</p></details>`:''}</article>`).join('')||'<p class="muted">아직 상담 기록이 없어요.</p>'}</div></section></aside></div><dialog id="condition-dialog" aria-labelledby="condition-title"><form id="condition-form"><h2 id="condition-title">희망 조건</h2><div id="condition-fields"></div><p class="form-error" role="alert"></p><div class="actions"><button type="button" class="btn" data-close>취소</button><button type="submit" class="btn primary">조건 저장</button></div></form></dialog>${propertyDialog()}${complexDialog()}<dialog id="confirm-dialog" aria-labelledby="confirm-title"><form method="dialog"><h2 id="confirm-title">기록을 삭제할까요?</h2><p id="confirm-message">기록을 지워도 고객의 다음 연락일은 되돌리지 않아요.</p><p class="form-error" role="alert"></p><div class="actions"><button class="btn" value="cancel">취소</button><button class="btn danger" id="confirm-delete" value="confirm">삭제</button></div></form></dialog>`
}
export function renderShell(content,active='today',notice='',backupStatus=null,listingRemoved='') {
  return `<a href="#content" class="skip-link">본문으로 이동</a><div class="shell"><aside class="sidebar"><a class="brand" href="#today">RealtorKit<span>고객관리</span></a><nav aria-label="고객관리"><a href="#today" ${active==='today'?'aria-current="page"':''}>오늘 할 일</a><a href="#customers" ${['customers','detail'].includes(active)?'aria-current="page"':''}>고객</a><a href="#new" ${active==='new'?'aria-current="page"':''}>고객 등록</a></nav><p class="sidebar-note">별칭으로 기억하고<br>기록으로 이어 가세요.</p></aside><nav class="mobile-nav" aria-label="모바일 메뉴"><a href="#today" ${active==='today'?'aria-current="page"':''}>오늘 할 일</a><a href="#customers" ${['customers','detail'].includes(active)?'aria-current="page"':''}>고객</a><a href="#new" ${active==='new'?'aria-current="page"':''}>고객 등록</a></nav><div class="workspace"><header class="topbar"><span>고객관리</span><div class="actions"><div id="backup-status-slot"${backupStatus?.configured?'':' hidden'} aria-live="polite">${renderBackupStatus(backupStatus)}</div><a href="/">단지 매물</a><a href="/ad-copy">광고 문구</a><button class="text-button" data-action="logout">로그아웃</button></div></header><main id="content" tabindex="-1"><p id="notice" role="status" aria-live="polite">${e(notice)}</p><p id="listing-removed" role="status">${e(listingRemoved)}</p><div id="page-content">${content}</div><p id="action-error" role="alert"></p></main></div></div>`
}

export function propertyFields(complexes,property={},prefix='property') {
  const selected=complexes.find(c=>c.complex_no===property.complex_no),trade=property.trade_type||'A1',areas=[...(selected?.areas||[])]
  if(property.exclusive_key&&!areas.some(a=>a.exclusive_key===property.exclusive_key))areas.push({exclusive_key:property.exclusive_key,label:`전용 ${property.exclusive_key}㎡ · 저장한 면적`})
  const hidden=property.complex_hidden&&!selected?`<option value="${attr(property.complex_no)}" selected>${e(property.complex_name)} · 수집 대상에서 뺀 단지</option>`:''
  const fields=trade==='A1'?[['price','매매 희망가','억']]:trade==='B1'?[['deposit','전세금','억']]:[['deposit','보증금','억'],['rent','월세','만원']]
  return `<div class="field"><label for="${prefix}-complex">단지</label><select id="${prefix}-complex" name="complex_no" required><option value="">단지 선택</option>${hidden}${complexes.map(c=>`<option value="${attr(c.complex_no)}" ${c.complex_no===property.complex_no?'selected':''}>${e(c.name)}</option>`).join('')}</select><p class="small muted">${selected?e(selected.message):hidden?'수집 대상에서 뺀 단지예요. 저장한 집은 유지됩니다.':'현재 수집 대상에서 고르세요.'}</p><button class="text-button" type="button" data-action="add-complex">원하는 단지가 없나요? 단지 추가</button></div><div class="field"><label for="${prefix}-trade">거래</label><select id="${prefix}-trade" name="trade_type">${options(propertyTrades,trade)}</select></div><div class="form-grid">${[['dong','동'],['floor','층'],['ho','호수']].map(([key,label])=>`<div class="field"><label for="${prefix}-${key}">${label} · 선택</label><input id="${prefix}-${key}" name="${key}" value="${attr(property[key])}" maxlength="20"></div>`).join('')}</div><fieldset class="field"><legend>전용 면적 · 하나 선택</legend><div class="area-chips"><label class="area-chip"><input type="radio" name="exclusive_key" value="" ${property.exclusive_key?'':'checked'}>면적 미정</label>${areas.map(a=>`<label class="area-chip"><input type="radio" name="exclusive_key" value="${a.exclusive_key}" ${a.exclusive_key===property.exclusive_key?'checked':''}><span>${e(a.label)}</span></label>`).join('')}</div>${areas.length?'':'<p class="small muted">아직 수집 전이라 면적을 고를 수 없어요. 수집 뒤 고칠 수 있어요.</p>'}</fieldset>${fields.map(([key,label,unit])=>{const value=fieldValue(property[key],unit);return `<div class="field"><label for="${prefix}-${key}">${label} (${unit})</label><input id="${prefix}-${key}" type="number" inputmode="decimal" name="${key}" min="0" max="${unit==='억'?1000:10000000}" step="${unit==='억'?'0.01':'1'}" value="${value}" placeholder="희망가 없음" aria-describedby="${prefix}-reading-${key} ${prefix}-error-${key}"><p id="${prefix}-reading-${key}" class="price-reading small" data-reading="${key}">${priceReading(value,unit)}</p><p id="${prefix}-error-${key}" class="field-error" data-error="${key}" role="alert"></p></div>`}).join('')}<div class="field"><label for="${prefix}-note">집 한 줄 메모</label><textarea id="${prefix}-note" name="note" maxlength="200" rows="2">${e(property.note||'')}</textarea></div><div class="field"><label for="${prefix}-status">집 상태</label><select id="${prefix}-status" name="status">${options(propertyStatuses,property.status||'active')}</select></div>`
}
function renderProperties(c,propertyMarkets) {
  const houses=c.properties||[]
  return `<section class="panel" id="properties"><div class="row"><h2 class="grow">내놓은 집 <span class="small muted">${houses.length}/10</span></h2><button class="btn" data-action="add-property" ${houses.length>=10?'disabled':''}>집 추가</button></div><div class="stack">${houses.map(p=>`<article class="property-card"><h3>${e(propertySummary(p))}</h3><p>${e(propertyStatuses[p.status]||'')} ${p.floor?' · '+e(p.floor)+'층':''}${p.ho?' · '+e(p.ho)+'호':''}</p>${p.note?`<p>${e(p.note)}</p>`:''}${p.complex_hidden?'<p class="warning">수집 대상에서 뺀 단지</p>':''}<div class="actions"><button class="btn" data-action="edit-property" data-id="${attr(p.id)}">집 수정</button><button class="btn" data-action="delete-property" data-id="${attr(p.id)}">집 삭제</button></div>${renderPropertyMarket(p,propertyMarkets[p.id])}</article>`).join('')||'<p class="muted">고객이 내놓은 집을 추가해 보세요.</p>'}</div></section>`
}
function propertyDialog() {
  return '<dialog id="property-dialog" aria-labelledby="property-title"><form id="property-form"><h2 id="property-title">내놓은 집</h2><div id="property-fields"></div><p class="form-error" role="alert"></p><div class="actions"><button type="button" class="btn" data-close>취소</button><button type="submit" class="btn primary">집 저장</button></div></form></dialog>'
}

function renderPropertyMarket(property,result) {
  if(!result)return '<div class="property-market"><p role="status">시세와 맞는 고객을 불러오는 중이에요…</p></div>'
  if(result.error)return `<div class="property-market"><h4>시세와 맞는 고객</h4><p role="alert">${e(result.error)}</p><button class="btn" data-action="retry">다시 불러오기</button></div>`
  const {summary,listings,matching_customers:customers}=result
  const price=value=>priceText({...value,trade_type:property.trade_type})
  const summaryText=[`현재 ${summary.count}개`,...(summary.min?[`최저 ${price(summary.min)}`,`최고 ${price(summary.max)}`]:[]),...(summary.asking_rank!=null?[`희망가 ${price(property)}은 낮은 쪽에서 ${summary.asking_rank}번째`]:[])].join(' · ')
  return `<div class="property-market"><section aria-label="현재 호가"><h4>시세</h4><p class="small muted">${result.area_scope==='all_areas'?'면적을 고르지 않아 단지·거래 전체로 비교해요.':`같은 단지 · 전용 ${e(property.exclusive_key)}㎡ · 같은 거래`}</p><div class="condition-state ${attr(result.status)}" role="status"><p>${e(result.message)}</p><p class="small muted">${result.saved_at?'기준 '+timeLabel(result.saved_at):timeLabel(null)}</p></div><p class="market-summary">${e(summaryText)}</p><p class="small muted">가격 낮은 순 · 동일매물은 한 번씩</p><ol class="market-listings">${listings.map(row=>{
    const url=safeLink(row.naver_url)
    return `<li data-article="${attr(row.article_no)}"><div class="row"><strong class="grow">${e(price(row))}</strong>${url?`<a href="${e(url)}" target="_blank" rel="noopener noreferrer">네이버 매물 <span class="small">새 탭</span></a>`:''}</div><p>${e(row.dong||'동 정보 없음')}${row.dong&&!String(row.dong).endsWith('동')?'동':''} · ${e(row.floor||'층 정보 없음')}층 · 전용 ${e(row.exclusive_m2||row.exclusive_key||'미정')}㎡</p><p class="small muted">중개사 ${e(row.brokerage_count??0)}곳 · 확인 ${e(row.confirmed_at||'확인일 없음')}</p></li>`
  }).join('')}</ol>${listings.length?'':'<p class="muted">표시할 매물이 없어요. 위 수집 상태를 확인해 주세요.</p>'}</section><section aria-label="맞는 고객"><h4>맞는 고객 ${customers.length}명</h4>${result.asking_price_missing?'<p class="warning" role="status">희망가 없음</p>':''}<div class="stack">${customers.map(customer=>`<article class="matching-customer"><div class="row"><a class="grow" href="#customer/${enc(customer.id)}"><strong>${e(customer.alias)}</strong></a><span class="small muted">다음 연락일 ${e(shortDate(customer.next_contact_date))}</span></div><p class="small muted">맞은 조건</p><ul>${customer.matched_conditions.map(condition=>`<li>${e(conditionSummary(condition))}</li>`).join('')}</ul><div class="actions">${phoneActions(customer)}</div></article>`).join('')||'<p class="muted">맞는 고객이 없어요.</p>'}</div></section><p class="small muted">집과 광고를 연결하거나 자동 알림을 보내지 않아요.</p></div>`
}
