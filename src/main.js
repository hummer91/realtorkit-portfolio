import './style.css'
import './demo-notice.js'
import { createDemoBridge } from './demo-bridge.js'
import { loginDestination } from './login-next.js'
import { createComplexManager } from './complex-manager.js'
import { escape, listingTrades as trades, renderGroups, renderComplexSection, mergeEntries, renderMergedListings, renderIncompleteSummary, brokerPopoverPosition, renderUnknownDirections, jobScopeLabel, renderJobScope } from './listings.js'
import { readListingView, saveListingView } from './listing-view.js'
import { areaModes, complexLabel, isRedevelopment, redevelopmentCollectionNotice } from './listing-values.js'
import { api, loadListings } from './data.js'
import { beginRefresh, createFailureCleanup, createStatusWatch, needsLargeCollectionUpdate, LARGE_UPDATE_NOTICE, collectionRangeNotice } from './extension.js'
import { supportsRedevelopment } from '../shared/protocol.js'
import { CONFIG } from '../shared/config.js'

const app=document.querySelector('#app')
// Public copy: the demo collector answers in place of the Chrome extension, and the
// extension download panel is left out.
const extensionDownload={html:()=>'',bind(){},load:async()=>{},requireUpdate(){}}
const bridge=createDemoBridge()
const statusWatch=createStatusWatch()
const failureCleanup=createFailureCleanup({api,origin:location.origin})
let confirmedRefresh=null,serverUpdate=null
let watchedJobId=null,extensionState='확장 없음',progressText=''
const labels={running:'갱신 중',ok:'갱신 완료',partial:'미완료 단지 있음',blocked:'차단으로 중단',parse_error:'응답 해석 실패',error:'갱신 실패'}
let maxGroups,complexes=[],data=[],latest=null,selected='',{areaMode,sort,groupByArea,allView,tradeTypes}=restoreView(),activeJob=null,pollTimer=null,extensionAvailable=false,extensionInfo=null,pendingFailure=''
function restoreView(){
  try{return readListingView(window.localStorage)}catch{return readListingView(null)}
}
function saveView(){
  try{saveListingView(window.localStorage,{tradeTypes,sort,groupByArea,areaMode,allView})}catch{}
}
const complexManager=createComplexManager({api,getMaxGroups:()=>maxGroups,reload:async no=>{await fetchData();if(no&&complexes.some(c=>c.complex_no===no))selected=no},render,onUnauthorized:()=>{history.replaceState(null,'','/login');loginScreen()}})
const desktop=()=>!matchMedia('(max-width: 767px), (pointer: coarse)').matches&&!/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)
const refreshTargets=()=>selected==='all'?complexes:complexes.filter(c=>c.complex_no===selected)
const refreshKey=(targets=refreshTargets())=>targets.map(c=>c.complex_no).sort().join(',')
const pingKey=ping=>JSON.stringify([ping?.protocol_version,Array.isArray(ping?.capabilities)?[...ping.capabilities].sort():[]])
const serverUpdateNotice=()=>serverUpdate?.targetKey===refreshKey()?serverUpdate.message:''
const extensionNeedsUpdate=(targets=refreshTargets())=>Boolean(serverUpdateNotice())||extensionAvailable&&(needsLargeCollectionUpdate(extensionInfo,maxGroups)||targets.some(isRedevelopment)&&!supportsRedevelopment(extensionInfo))
const extensionUpdateNotice=()=>serverUpdateNotice()||(extensionAvailable&&needsLargeCollectionUpdate(extensionInfo,maxGroups)?LARGE_UPDATE_NOTICE:extensionNeedsUpdate()?'재개발 수집을 지원하는 최신 확장으로 업데이트한 뒤 다시 갱신하세요.':'')
const redevelopmentNotice=()=>extensionAvailable&&!supportsRedevelopment(extensionInfo)?'재개발 수집을 지원하는 최신 확장으로 업데이트한 뒤 다시 갱신하세요.':redevelopmentCollectionNotice(maxGroups)
const date=value=>value?new Date(value).toLocaleString('ko-KR'):'아직 없음'
function message(text){const el=document.querySelector('#notice');if(el)el.textContent=text}
// 중개사 팝오버: 열고 닫기 직전에 버튼 펼침 상태를 맞추고, PC에서는 위치를 잡을 때까지 숨겼다가(toggle은 비동기) 버튼 옆에 붙인다.
// 모바일(767px 이하)은 CSS 아래 시트다.
const brokerSheet=()=>matchMedia('(max-width: 767px)').matches
const brokerButton=popover=>document.querySelector(`.broker-more[popovertarget="${popover.id}"]`)
document.addEventListener('beforetoggle',event=>{
  const popover=event.target
  if(!popover.classList?.contains('broker-popover'))return
  brokerButton(popover)?.setAttribute('aria-expanded',String(event.newState==='open'))
  if(event.newState==='open')popover.style.visibility=brokerSheet()?'':'hidden'
},true)
document.addEventListener('toggle',event=>{
  const popover=event.target
  if(!popover.classList?.contains('broker-popover')||event.newState!=='open')return
  const button=brokerButton(popover)
  if(brokerSheet()||!button){popover.style.left=popover.style.top=popover.style.visibility='';return}
  const {left,top}=brokerPopoverPosition(button.getBoundingClientRect(),{width:popover.offsetWidth,height:popover.offsetHeight},{width:innerWidth,height:innerHeight,scrollX,scrollY})
  Object.assign(popover.style,{left:`${left}px`,top:`${top}px`,visibility:''})
},true)
function loginScreen(){
  clearTimeout(pollTimer);activeJob=null;pendingFailure='';statusWatch.reset();watchedJobId=null;progressText='';({tradeTypes,sort,groupByArea,areaMode,allView}=restoreView())
  app.innerHTML=`<section class="login"><p class="eyebrow">REALTORKIT</p><h1>우리 단지 매물,<br>한눈에 비교하세요</h1><p class="muted">로그인하면 최근 저장된 매물을 볼 수 있습니다.</p><p class="muted">데모 계정: 아이디 <strong>demo</strong> · 비밀번호 <strong>demo</strong></p>${loginDestination(location.search,location.hash).startsWith('/customer')?'<p class="muted">다시 로그인하면 고객관리로 돌아갑니다. 입력 중이던 내용은 사라질 수 있어요.</p>':''}<form id="login-form"><label for="admin-id">아이디</label><input id="admin-id" name="id" autocomplete="username" required maxlength="200" value="demo"><label for="admin-password">비밀번호</label><input id="admin-password" name="password" type="password" autocomplete="current-password" required maxlength="1024" value="demo"><p id="login-error" role="alert"></p><button type="submit" class="primary">로그인</button></form></section>`
  document.querySelector('#login-form').addEventListener('submit',async event=>{
    event.preventDefault();const form=event.currentTarget,button=form.querySelector('button');button.disabled=true
    document.querySelector('#login-error').textContent=''
    try{await api('/api/login',{method:'POST',body:Object.fromEntries(new FormData(form))});const next=loginDestination(location.search,location.hash);if(next.startsWith('/customer')||next.startsWith('/ad-copy')){location.assign(next);return}history.replaceState(null,'',next);await load()}
    catch(error){document.querySelector('#login-error').textContent=error.message}
    finally{button.disabled=false}
  })
}
async function fetchData(){
  ({complexes,maxGroups,latest,data}=await loadListings())
  if(!complexes.length||selected!=='all'&&!complexes.some(c=>c.complex_no===selected))selected=complexes[0]?.complex_no||''
}
function currentSelectionMessage(){
  const entry=data.find(d=>d.complex.complex_no===selected)
  if(!entry)return '전체 단지 매물을 표시합니다.'
  const state=document.querySelector('[aria-label="단지 매물 목록"] .collection-state')?.textContent
  return `${complexLabel(entry.complex)} 선택. ${state||'저장된 매물을 표시합니다.'}`
}
function render(){
  const current=data.find(d=>d.complex.complex_no===selected),targets=refreshTargets()
  const listings=complexes.length&&!tradeTypes.length?renderGroups([],{}, {tradeTypes}):selected==='all'?allView==='complex'?data.map(entry=>renderComplexSection(entry,{mode:areaMode,labels,date,section:true,tradeTypes,sort,group:groupByArea,jobStatus:latest?.status,maxGroups})).join(''):renderMergedListings(mergeEntries(data,{jobStatus:latest?.status,maxGroups}),areaMode,{tradeTypes,sort,group:groupByArea,date}):renderComplexSection(current,{mode:areaMode,labels,date,section:false,tradeTypes,sort,group:groupByArea,jobStatus:latest?.status,maxGroups})
  extensionDownload.requireUpdate?.(extensionUpdateNotice())
  app.innerHTML=`<header class="app-header"><div><p class="eyebrow">REALTORKIT</p><h1>단지 매물</h1></div><div><a href="/customer">고객관리</a> <a href="/ad-copy">광고 문구</a> <button id="logout" class="quiet">로그아웃</button></div></header><section class="refresh-panel" aria-label="갱신 상태"><div><p class="status-label">마지막 갱신 <span class="status ${escape(latest?.status||'')}">${escape(labels[latest?.status]||'기록 없음')}</span>${renderJobScope(latest)}</p><p class="muted">${escape(date(latest?.finished_at||latest?.created_at))}</p>${renderIncompleteSummary(latest?.complexes||[],{jobStatus:latest?.status,maxGroups:latest?.max_groups})}${latest?.message&&!latest.complexes?.some(c=>c.stop_reason==='size'||c.trades?.some(t=>t.stop_reason==='size'))?`<p class="job-message">${escape(latest.message)}</p>`:''}${renderUnknownDirections(latest?.unknown_directions)}</div><div class="refresh-controls"><span id="extension-state" class="muted">${extensionNeedsUpdate()?'확장 업데이트 필요':escape(extensionState)}</span><button class="primary" id="refresh" ${!extensionAvailable||extensionNeedsUpdate()||activeJob||latest?.status==='running'||!targets.length?'disabled':''}>${selected==='all'?'전체 단지 갱신':'이 단지만 갱신'}</button><span class="refresh-scope muted">범위: ${escape(selected==='all'?`전체 ${targets.length}곳`:(targets[0]?complexLabel(targets[0]):'단지 없음'))}</span></div>${targets.some(isRedevelopment)?`<p id="redevelopment-support" class="collection-state" role="status">${redevelopmentNotice()}</p>`:''}${Number.isFinite(maxGroups)?`<p class="collection-range">${collectionRangeNotice(maxGroups)}</p>`:''}<p id="extension-update" class="extension-update-notice" role="status" ${extensionUpdateNotice()?'':'hidden'}><span>${escape(extensionUpdateNotice())}</span> <a href="#extension-download">확장 ZIP 받기 · 업데이트 방법</a></p><p id="progress" role="status" aria-live="polite">${escape(progressText)}</p></section>${extensionDownload.html()}<p id="notice" role="status" aria-live="polite"></p>${complexManager.html(complexes)}<section class="toolbar"><div><label for="complex">단지</label><select id="complex" ${complexes.length?'':'disabled'}>${complexes.length?`<option value="all" ${selected==='all'?'selected':''}>전체 단지</option>`:''}${complexes.map(c=>`<option value="${escape(c.complex_no)}" ${c.complex_no===selected?'selected':''}>${escape(complexLabel(c))}</option>`).join('')}</select></div><fieldset><legend>거래유형</legend>${Object.entries(trades).map(([value,label])=>`<label><input type="checkbox" name="trade" value="${value}" ${tradeTypes.includes(value)?'checked':''}> ${label}</label>`).join('')}</fieldset><fieldset><legend>정렬</legend>${[['price','호가 낮은 순'],['recent','최신 등록순']].map(([value,label])=>`<label><input type="radio" name="sort" value="${value}" ${sort===value?'checked':''}> ${label}</label>`).join('')}</fieldset><fieldset><legend>묶기</legend><label><input type="checkbox" name="group-by-area" ${groupByArea?'checked':''}> 면적별로 묶기</label></fieldset><fieldset><legend>면적 기준</legend>${Object.entries(areaModes).map(([value,label])=>`<label><input type="radio" name="area" value="${value}" ${areaMode===value?'checked':''}> ${label}</label>`).join('')}</fieldset>${selected==='all'?`<fieldset><legend>전체 보기</legend><label><input type="radio" name="all-view" value="complex" ${allView==='complex'?'checked':''}> 단지별</label><label><input type="radio" name="all-view" value="merged" ${allView==='merged'?'checked':''}> 단지 구분 없이</label></fieldset>`:''}</section><section aria-label="단지 매물 목록">${listings}</section><footer>물건 수는 확인된 동일매물 묶음을 기준으로 셉니다. 묶음 정보가 없으면 광고 단위이며, 단독 여부를 추정하지 않습니다. 중개사 배지를 누르면 네이버 매물 페이지가 새 탭으로 열립니다.</footer><dialog id="refresh-dialog" aria-labelledby="dialog-title"><form method="dialog"><h2 id="dialog-title">${escape(selected==='all'?`전체 단지 ${targets.length}곳을 갱신할까요?`:`${(targets[0]?complexLabel(targets[0]):'단지 없음')}만 갱신할까요?`)}</h2>${selected!=='all'?'<p>다른 단지는 마지막 저장본을 그대로 표시합니다.</p>':''}${Number.isFinite(maxGroups)?`<p class="collection-range">${collectionRangeNotice(maxGroups)}</p>`:''}<p>${targets.length}개 대상, 약 ${Math.max(1,targets.length+targets.filter(isRedevelopment).length*(2+Math.ceil(3*Math.max(0,Math.ceil((maxGroups||0)/30)-1)*(CONFIG.gapMaxMs+CONFIG.jitterMs)/60000)))}분</p>${targets.some(isRedevelopment)?`<p class="collection-state">${redevelopmentCollectionNotice(maxGroups)}</p>`:''}<p class="muted">페이지 수에 따라 더 걸릴 수 있습니다. 차단이 감지되면 수집을 멈춥니다.</p><p class="muted">매물이 30묶음을 넘는 단지·재개발 구역은 다음 페이지를 받는 동안 네이버 탭이 잠깐 앞에 보였다가 돌아옵니다.</p><div class="dialog-actions"><button value="cancel">취소</button><button value="confirm" class="primary">갱신 시작</button></div></form></dialog>`
  complexManager.bind(app)
  extensionDownload.bind(app)
  document.querySelector('#logout').onclick=async()=>{try{await api('/api/logout',{method:'POST',body:{}});history.replaceState(null,'','/login');loginScreen()}catch(error){message(error.message)}}
  document.querySelector('#complex').onchange=event=>{selected=event.target.value;render();document.querySelector('#complex').focus();message(currentSelectionMessage())}
  document.querySelectorAll('[name="trade"]').forEach(input=>input.onchange=event=>{const value=event.target.value;tradeTypes=[...document.querySelectorAll('[name="trade"]:checked')].map(input=>input.value);saveView();render();document.querySelector(`[name="trade"][value="${value}"]`).focus()})
  document.querySelectorAll('[name="sort"]').forEach(input=>input.onchange=event=>{sort=event.target.value;saveView();render();document.querySelector(`[name="sort"][value="${sort}"]`).focus()})
  document.querySelector('[name="group-by-area"]').onchange=event=>{groupByArea=event.target.checked;saveView();render();document.querySelector('[name="group-by-area"]').focus()}
  document.querySelectorAll('[name="area"]').forEach(input=>input.onchange=event=>{areaMode=event.target.value;saveView();render();document.querySelector(`[name="area"][value="${areaMode}"]`).focus()})
  document.querySelectorAll('[name="all-view"]').forEach(input=>input.onchange=event=>{allView=event.target.value;saveView();render();document.querySelector(`[name="all-view"][value="${allView}"]`).focus()})
  document.querySelector('#refresh').onclick=()=>{confirmedRefresh={targets:[...refreshTargets()],complexNo:selected==='all'?undefined:selected};document.querySelector('#refresh-dialog').showModal()}
  document.querySelector('#refresh-dialog').onclose=event=>{const scope=confirmedRefresh;confirmedRefresh=null;if(event.target.returnValue==='confirm'&&desktop()&&scope)return startRefresh(scope)}
  if(!desktop())document.querySelector('.refresh-controls').hidden=true
}
async function load(){
  try{await fetchData();if(activeJob&&latest?.id===activeJob.id&&latest.status!=='running'){activeJob=null;pendingFailure=''}render();void extensionDownload.load();if(desktop())detectExtension();if(latest?.status==='running')schedulePoll()}
  catch(error){if(error.status===401){history.replaceState(null,'','/login');loginScreen()}else{app.innerHTML=`<section class="login"><h1>매물을 불러오지 못했습니다</h1><p role="alert">${escape(error.message)}</p><button id="retry">다시 불러오기</button></section>`;document.querySelector('#retry').onclick=load}}
}
async function detectExtension(){
  try{extensionInfo=await bridge.send({type:'rtk.ping'});extensionAvailable=Boolean(extensionInfo.ok);extensionState=extensionAvailable?'데모 수집기 연결됨':'확장 없음'}catch(error){extensionInfo=null;extensionAvailable=false;extensionState=error.kind==='timeout'?'확장 응답 지연':'확장 없음'}
  if(extensionAvailable&&serverUpdate&&serverUpdate.pingKey!==pingKey(extensionInfo))serverUpdate=null
  const state=document.querySelector('#extension-state'),button=document.querySelector('#refresh')
  if(state)state.textContent=extensionNeedsUpdate()?'확장 업데이트 필요':extensionState
  const update=document.querySelector('#extension-update')
  if(update){update.hidden=!extensionUpdateNotice();update.querySelector('span').textContent=extensionUpdateNotice()}
  extensionDownload.requireUpdate?.(extensionUpdateNotice())
  const redevelopmentState=document.querySelector('#redevelopment-support')
  if(redevelopmentState)redevelopmentState.textContent=redevelopmentNotice()
  if(button)button.disabled=!extensionAvailable||extensionNeedsUpdate()||Boolean(activeJob)||latest?.status==='running'||!refreshTargets().length
}
async function startRefresh({targets,complexNo}){
  if(!targets.length)return
  if(extensionNeedsUpdate(targets)||serverUpdateNotice()){message(extensionUpdateNotice());return}
  const button=document.querySelector('#refresh');button.disabled=true;statusWatch.reset();watchedJobId=null;progressText=''
  try{activeJob=await beginRefresh({bridge,api,origin:location.origin,complexNo,maxGroups});latest={...activeJob};render();message('갱신을 시작했습니다.');schedulePoll()}
  catch(error){if(error.kind==='update_required')serverUpdate={message:error.message,targetKey:refreshKey(targets),pingKey:pingKey(error.updatePing||extensionInfo)};activeJob=error.pendingJob||null;pendingFailure=activeJob?error.message:'';await load();message(error.message)}
}
function schedulePoll(){clearTimeout(pollTimer);pollTimer=setTimeout(poll,1500)}
async function reconcileFailure(final,progress){
  if(!activeJob?.token||activeJob.id!==final.id||!pendingFailure)return
  if(await failureCleanup({job:activeJob,progress,message:pendingFailure})){activeJob=null;pendingFailure=''}
}
async function poll(){
  try{
    const final=(await api('/api/jobs/latest')).job
    if(final?.status!=='running'){
      latest=final;activeJob=null;pendingFailure='';statusWatch.reset();watchedJobId=null;progressText='';await fetchData();render();message(final?`${jobScopeLabel(final).replace(/만$/,'')} ${labels[final.status]||'갱신 상태를 확인했습니다.'}`:'갱신 상태를 확인했습니다.');return
    }
    if(watchedJobId!==final.id){statusWatch.reset();watchedJobId=final.id;progressText=''}
    if(desktop()){
      let progress
      try{progress=await bridge.send({type:'rtk.status',job_id:final.id})}catch(error){progress=error}
      const observation=statusWatch.observe(progress)
      progressText=observation.state==='failed'&&!progress?.ok?`${observation.message} · 서버의 최종 결과를 확인하고 있습니다.`:progress?.ok?`${progress.done??0}/${progress.total??final.complexes?.length??activeJob?.complexes?.length??0}개 단지 · ${progress.message||({running:'수집 중',done:'서버 저장 확인 중',blocked:'차단 결과 저장 확인 중',error:'실패 결과 저장 확인 중',idle:'확장 작업 확인 중'}[progress.state]||'진행 확인 중')}`:`확장 응답 대기 중 · ${observation.elapsedSeconds}초`
      const el=document.querySelector('#progress')
      if(el)el.textContent=progressText
      if(observation.state==='failed'&&activeJob?.token&&activeJob.id===final.id){
        pendingFailure=observation.message
        await reconcileFailure(final,progress)
      }
    }
    schedulePoll()
  }catch(error){
    if(error.status===401&&error.code==='login_required'){loginScreen();return}
    message(error.message);schedulePoll()
  }
}
if(location.pathname==='/login')loginScreen()
else api('/api/session').then(load).catch(error=>{if(error.status===401)loginScreen();else{app.textContent=error.message}})
