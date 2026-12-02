import {loadBackupStatus,renderBackupStatus} from './backup-status.js'
import './style.css'
import '../demo-notice.js'
import {api} from '../data.js'
import {escape} from '../listings.js'
import {readRoute,addDays,defaultTrade,customerPayload,conditionPayload,conditionDraft as readConditionDraft,propertyPayload,propertyDraft as readPropertyDraft,bandFill,bandRange,bandsFor,areaBands,priceReading,priceUnit,tradeFields,filterComplexes,findHomeFolded,createConditionPreview} from './model.js'
import {createState,loadRoute,createListingSelection,setListingPicked,pickedListings,reconcileListingSelection} from './state.js'
import {buildMessage,listingKey,recordSelectedListings} from './message.js'
import {polishDisabledNotice,readPolishResult,restorePolishDraft} from './polish.js'
import {renderShell,renderToday,renderCustomers,renderNew,renderDetail,renderListings,renderListingSelection,renderMessageDialog,conditionFields,propertyFields,complexChip,areaTypes,renderPreview,findHome} from './views.js'

import {phoneDigits,duplicatePhones,contactPickerSupported,pickContact,createCallReturn} from './phone.js'

const app=document.querySelector('#app'),pageView=document.createElement('div'),state=createState()
app.append(pageView)
let callStorage;try{callStorage=sessionStorage}catch{}
const callReturn=createCallReturn(callStorage)
let loadVersion=0,pendingFocus='',conditionId=null,propertyId=null,deleteTarget=null,complexOrigin=null
let polishRun=null
const POLISH_REQUEST_TIMEOUT_MS=30000
const unauthorized=error=>{
  if(error.status!==401)return false
  location.assign('/login?next=/customer');return true
}
function render() {
  const page=state.route.page
  const content=state.loading?'<h1 tabindex="-1">고객관리</h1><p role="status">불러오는 중이에요…</p>':state.error?`<h1 tabindex="-1">불러오지 못했어요</h1><p role="alert">${escape(state.error)}</p><button class="btn" data-action="retry">다시 불러오기</button>`:page==='today'?renderToday(state.home,state.todayFilter):page==='customers'?renderCustomers(state.customers,state):page==='new'?renderNew({complexes:state.complexes,today:state.home.today,phoneEnabled:state.phoneEnabled,contactSupported:contactPickerSupported()}):renderDetail(state.customer,{today:state.home.today,listings:state.listings,news:state.news,propertyMarkets:state.propertyMarkets,phoneEnabled:state.phoneEnabled,callReturn:state.callReturnId===state.customer.id,consultHidden:state.consultHidden,listingSelection:state.listingSelection})
  pageView.innerHTML=renderShell(content,page,state.notice,state.backupStatus,removedListingNotice(state.listingSelection.removed))
  if(page==='detail'&&!state.loading&&!state.error&&!app.querySelector('#message-dialog')) {
    app.insertAdjacentHTML('beforeend',renderMessageDialog())
  }
  syncMessageDialog()
  for(const form of app.querySelectorAll('#new-form,#condition-form,#property-form'))form.dataset.trade=form.querySelector('[name=trade_type]')?.value||'A1'
}
// Backup metadata is optional; update only its header slot so customer drafts survive refresh.
let backupRequest=null
function refreshBackup() {
  if(backupRequest)return backupRequest
  backupRequest=loadBackupStatus(api).then(status=>{
    if(JSON.stringify(status)===JSON.stringify(state.backupStatus))return
    state.backupStatus=status
    const slot=app.querySelector('#backup-status-slot')
    if(!slot)return
    const expanded=slot.querySelector('details')?.open,focused=slot.contains(document.activeElement)
    slot.innerHTML=renderBackupStatus(status);slot.hidden=!status.configured
    const details=slot.querySelector('details')
    if(details&&expanded)details.open=true
    if(focused)slot.querySelector('summary')?.focus()
  }).catch(error=>{unauthorized(error)}).finally(()=>{backupRequest=null})
  return backupRequest
}
async function load(focus='h1',{background=false}={}) {
  const version=++loadVersion,route=readRoute(location.hash)
  if(route.page!==state.route.page||route.id!==state.route.id) {
    if(polishRun)clearPolishRun(polishRun)
    state.listingSelection=createListingSelection()
    app.querySelector('#message-dialog')?.remove()
  }
  state.route=route
  if(route.page!=='detail'){conditionId=null;propertyId=null;state.consultHidden=false}
  state.loading=!background;state.error=''
  if(!background)render()
  try {
    refreshBackup()
    const data=await loadRoute(api,route,state)
    if(version!==loadVersion)return
    Object.assign(state,data);state.loading=false
    if(route.page==='detail')reconcileListingSelection(state.listingSelection,data.listings)
    render()
    const target=pendingFocus||focus;pendingFocus=''
    if(!state.listingSelection.draft?.open) {
      app.querySelector(target)?.focus()
      if(target==='#consultation-note')app.querySelector('#consultation')?.scrollIntoView({block:'start'})
    }
  } catch(error) {
    if(version!==loadVersion||unauthorized(error))return
    if(background) {
      state.listingSelection.draft.feedback='매물 목록과 상담 기록을 다시 불러오지 못했어요. '+error.message
      return
    }
    state.error=error.message;state.loading=false;render()
  }
}
function notice(text) {state.notice=text;const el=app.querySelector('#notice');if(el)el.textContent=text}
function formError(form,error) {
  if(unauthorized(error))return
  if(error.field){const input=error.field==='complex_nos'?form.querySelector('[data-complex-search]'):form.querySelector(`[name="${error.field}"]`),message=form.querySelector(`[data-error="${error.field}"]`);if(message){message.textContent=error.message;input?.setAttribute('aria-invalid','true');input?.focus();message.scrollIntoView?.({block:'nearest'});return}}
  const el=form.querySelector('.form-error')||app.querySelector('#action-error');el.textContent=error.message;el.tabIndex=-1;el.focus()
}
async function saving(form,action) {
  const submit=form.querySelector('[type=submit],button[value=confirm]');if(submit?.disabled)return
  const error=form.querySelector('.form-error');if(error)error.textContent=''
  form.querySelectorAll('.field-error').forEach(el=>el.textContent='');form.querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'))
  if(submit)submit.disabled=true
  form.setAttribute('aria-busy','true')
  try{await action()}catch(error){formError(form,error)}finally{if(submit?.isConnected)submit.disabled=false;form.removeAttribute('aria-busy')}
}
const customerPath=()=>`/api/customers/${encodeURIComponent(state.route.id)}`
function renderCurrentListings() {
  const selection=state.listingSelection
  app.querySelector('#listing-content').innerHTML=renderListings(state.listings,selection.filter,selection)
  announceListingSelection()
}
function announceListingSelection() {
  const bar=app.querySelector('.listing-selection')
  const announcement=app.querySelector('#listing-selection-announcement')
  announcement.textContent=bar?[...bar.querySelectorAll('p')].map(p=>p.textContent).filter(Boolean).join(' '):'고른 매물이 없어요.'
}

const removedListingNotice=count=>count?`목록에서 빠진 매물 ${count}개는 선택에서 뺐어요.`:''

function syncMessageDialog() {
  const {keys,draft,removed}=state.listingSelection,dialog=app.querySelector('#message-dialog')
  if(!dialog||!draft?.open)return
  const run=polishRun
  const changed=keys.size!==draft.keys.size||[...keys].some(key=>!draft.keys.has(key))
  const status=(selector,text)=>{
    const element=dialog.querySelector(selector)
    if(element.textContent!==text)element.textContent=text
  }
  status('#message-count',`매물 ${draft.keys.size}개 · 단지 ${draft.complexCount}곳`)
  status('#message-selection-change',changed?"글을 만든 뒤 고른 매물이 바뀌었어요. '글 다시 만들기'로 새로 만들 수 있어요.":'')
  status('#message-removed',removedListingNotice(removed))
  status('#message-feedback',draft.feedback)
  status('#message-record-status',draft.recordStatus)
  const links=dialog.querySelector('#message-links')
  links.checked=draft.links
  links.disabled=draft.busy||!!run||!keys.size
  for(const button of dialog.querySelectorAll('button'))button.disabled=draft.busy
  const record=dialog.querySelector('[data-action="record-message"]')
  status('[data-action="record-message"]',`선택한 매물 ${keys.size}개 모두 보냈음`)
  record.disabled=draft.busy||!keys.size
  dialog.querySelector('[data-action="rebuild-message"]').disabled=draft.busy||!!run||!keys.size
  const editor=dialog.querySelector('#message-text')
  if(editor.value!==draft.text) {
    editor.value=draft.text
    editor.setSelectionRange(0,0)
    editor.scrollTop=0
  }
  editor.readOnly=!!run
  const start=dialog.querySelector('[data-action="start-polish"]')
  const restore=dialog.querySelector('[data-action="restore-polish"]')
  const cancel=dialog.querySelector('[data-action="cancel-polish"]')
  start.hidden=!!run||!!draft.restorePolish
  start.disabled=draft.busy||!state.polishEnabled
  restore.hidden=!!run||!draft.restorePolish
  cancel.hidden=!run
  cancel.disabled=!!run?.cancelling
  const feedback=draft.polishFeedback
  const rejected=feedback?.state==='rejected'
  const progress=run&&Math.max(0,Math.floor((Date.now()-run.startedAt)/1000))
  const elapsed=run?` ${Math.floor(progress/60)}:${String(progress%60).padStart(2,'0')}`:''
  const copy=run?'다듬는 중…':feedback?.notice??(state.polishEnabled?'':polishDisabledNotice)
  const polishStatus=dialog.querySelector('#message-polish-status')
  polishStatus.hidden=!copy
  polishStatus.classList.toggle('warning',!run&&!!feedback&&feedback.state!=='ok')
  status('#message-polish-copy',copy)
  status('#message-polish-elapsed',elapsed)
  status('#message-polish-estimate',run?' · 보통 20초~3분':'')
  const details=dialog.querySelector('#message-polish-details')
  const reasons=dialog.querySelector('#message-polish-reasons')
  details.hidden=!rejected
  const items=feedback?.reasons??[]
  if(reasons.children.length!==items.length||items.some((text,i)=>text!==reasons.children[i].textContent)) {
    reasons.replaceChildren(...items.map(text=>{
      const li=document.createElement('li')
      li.textContent=text
      return li
    }))
  }
}
function showMessageDialog() {
  const dialog=app.querySelector('#message-dialog'),text=dialog.querySelector('#message-text')
  text.value=state.listingSelection.draft.text
  syncMessageDialog()
  dialog.showModal()
  text.focus()
}
function closeMessageDialog() {
  const {draft,filter}=state.listingSelection
  draft.open=false
  app.querySelector('#message-dialog').close()
  const trigger=app.querySelector('[data-action="open-message"]')||app.querySelector(`[data-filter="${CSS.escape(filter)}"]`)||app.querySelector('h1')
  trigger?.focus({preventScroll:true})
}
function rebuildMessage(links) {
  const selection=state.listingSelection,rows=pickedListings(state.listings,selection),draft=selection.draft
  if(polishRun||!rows.length)return
  if(draft&&draft.text!==draft.generated&&!window.confirm('고친 글을 새로 만든 글로 바꿀까요?')) {
    syncMessageDialog()
    return
  }
  const text=buildMessage(rows,{links})
  selection.draft={
    busy:false,recordStatus:'',open:false,...draft,
    keys:new Set(rows.map(listingKey)),complexCount:new Set(rows.map(row=>row.complex_no)).size,
    listings:rows.map(({job_id,complex_no,group_key})=>({job_id,complex_no,group_key})),
    links,generated:text,text,feedback:'',polishFeedback:null,restorePolish:null,
  }
  if(draft?.open) {
    app.querySelector('#message-text').value=text
    syncMessageDialog()
  }
}

function clearPolishRun(run) {
  clearTimeout(run.pollTimer)
  clearInterval(run.clock)
  run.controller.abort()
  if(polishRun===run)polishRun=null
}

function isCurrentPolish(run) {
  const route=readRoute(location.hash)
  return polishRun===run&&state.listingSelection.draft===run.draft&&route.page==='detail'&&route.id===run.customerId
}

function finishPolish(run,result) {
  const current=isCurrentPolish(run)
  clearPolishRun(run)
  if(!current)return
  const {draft}=run
  const cancelFocused=document.activeElement?.dataset.action==='cancel-polish'
  if(result.state==='ok') {
    draft.restorePolish={text:run.before,polishedText:result.text}
    draft.text=result.text
  }
  if(result.code==='polish_disabled')state.polishEnabled=false
  draft.polishFeedback=result
  syncMessageDialog()
  if(cancelFocused) {
    const action=result.state==='ok'?'restore-polish':'start-polish'
    const button=app.querySelector(`[data-action="${action}"]`)
    const target=button.disabled?app.querySelector('#message-text'):button
    target.focus()
  }
}

function failPolish(run,error) {
  if(isCurrentPolish(run)&&unauthorized(error)) {
    clearPolishRun(run)
    return
  }
  finishPolish(run,readPolishResult({
    error_code:error.name==='TimeoutError'&&run.deadline<=Date.now()?'timeout':error.code,
  }))
}

async function startPolish() {
  const {draft}=state.listingSelection
  if(polishRun||!state.polishEnabled||draft.busy||draft.restorePolish)return
  if(draft.text!==draft.generated&&!window.confirm('고친 내용은 다듬기에 쓰이지 않아요. 템플릿 원문을 다듬은 글로 바꿀까요?'))return
  const run={draft,customerId:state.route.id,before:draft.text,startedAt:Date.now(),controller:new AbortController()}
  polishRun=run
  run.clock=setInterval(syncMessageDialog,1000)
  draft.polishFeedback=null
  syncMessageDialog()
  app.querySelector('[data-action="cancel-polish"]').focus()
  try {
    const path=customerPath()+'/message-polish'
    const {polish_id,poll_until}=await api(path,{
      method:'POST',body:{listings:draft.listings,links:draft.links,template:draft.generated},
      signal:polishSignal(run),
    })
    if(!isCurrentPolish(run))return
    const deadline=Date.parse(poll_until)
    if(typeof polish_id!=='string'||!polish_id||!Number.isFinite(deadline))throw new Error('Invalid polish response')
    run.path=path+'/'+encodeURIComponent(polish_id)
    run.deadline=deadline
  } catch(error) {
    failPolish(run,error)
    return
  }
  if(run.cancelling)void cancelPolish(run)
  else schedulePolishPoll(run)
}

function schedulePolishPoll(run) {
  run.pollTimer=setTimeout(()=>pollPolish(run),Math.max(0,Math.min(2000,run.deadline-Date.now())))
}

function polishSignal(run) {
  const remaining=run.deadline===undefined?POLISH_REQUEST_TIMEOUT_MS:run.deadline-Date.now()
  if(remaining<=0)throw new DOMException('Polish deadline elapsed','TimeoutError')
  return AbortSignal.any([run.controller.signal,AbortSignal.timeout(Math.min(POLISH_REQUEST_TIMEOUT_MS,remaining))])
}

function polishRequest(run,method) {
  return api(run.path,{method,signal:polishSignal(run)})
}

async function pollPolish(run=polishRun) {
  if(!run?.path||run.cancelling||run.polling||!isCurrentPolish(run))return
  clearTimeout(run.pollTimer)
  run.polling=true
  try {
    const result=readPolishResult(await polishRequest(run,'GET'))
    if(!isCurrentPolish(run)||run.cancelling)return
    if(result.state==='running')schedulePolishPoll(run)
    else finishPolish(run,result)
  } catch(error) {
    if(!run.cancelling)failPolish(run,error)
  } finally {
    run.polling=false
  }
}

async function cancelPolish(run) {
  run.cancelling=true
  clearTimeout(run.pollTimer)
  syncMessageDialog()
  if(!run.path)return
  try {
    const result=readPolishResult(await polishRequest(run,'DELETE'),{discardSuccess:true})
    if(result.state==='running')throw new Error('Invalid cancel response')
    finishPolish(run,result)
  } catch(error) {
    failPolish(run,error)
  }
}

function restoreMessage() {
  const {draft}=state.listingSelection
  let result=restorePolishDraft(draft.text,draft.restorePolish)
  if(result?.state==='confirm'&&window.confirm('다듬은 뒤에 고친 내용을 지우고 다듬기 전 글로 돌아갈까요?')) {
    result=restorePolishDraft(draft.text,draft.restorePolish,true)
  }
  if(result?.state!=='restored')return
  draft.text=result.text
  draft.restorePolish=null
  draft.polishFeedback=null
  syncMessageDialog()
  app.querySelector('#message-text').focus()
}
async function copyMessage() {
  const {draft}=state.listingSelection,text=app.querySelector('#message-text')
  try {
    await navigator.clipboard.writeText(text.value)
    draft.feedback='글을 복사했어요. 카톡에 붙여 넣어 보내 주세요.'
  } catch {
    draft.feedback='자동 복사가 안 돼요. 글이 선택돼 있으니 길게 눌러(PC는 Ctrl+C) 직접 복사해 주세요.'
    if(text.isConnected&&draft.open){text.focus();text.select()}
  }
  if(state.listingSelection.draft===draft)syncMessageDialog()
}
async function recordMessage() {
  const selection=state.listingSelection,{draft}=selection,rows=pickedListings(state.listings,selection)
  if(draft.busy||!rows.length)return
  const path=customerPath()+'/sent',id=state.route.id
  draft.busy=true
  draft.feedback=''
  const resultList=app.querySelector('#message-results')
  resultList.replaceChildren()
  const {results,unauthorized:expired}=await recordSelectedListings(rows,body=>api(path,{method:'POST',body}),step=>{
    draft.recordStatus=`기록하는 중… ${step}/${rows.length}`
    if(state.listingSelection===selection)syncMessageDialog()
  })
  if(expired){unauthorized(expired);return}
  if(state.listingSelection!==selection||readRoute(location.hash).id!==id)return
  resultList.innerHTML=results.map(({label,ok,text})=>
    `<li${ok?'':' class="warning"'}>${escape(label)} — ${escape(text)}</li>`).join('')
  const success=results.filter(result=>result.ok).length,failed=results.length-success
  const summary=failed?`${results.length}개 중 ${success}개 기록했어요. ${failed}개는 기록하지 못했어요.`:`${success}개 모두 기록했어요.`
  draft.recordStatus=summary
  syncMessageDialog()
  await load('h1',{background:true})
  draft.busy=false
  if(state.listingSelection===selection)syncMessageDialog()
}
function conditionDraft(form) {
  return readConditionDraft(new FormData(form),state.customer?.conditions.find(c=>c.id===conditionId),form.dataset.trade)
}
function updateCondition(form,draft) {
  const container=form.id==='new-form'?app.querySelector('#new-condition-fields'):app.querySelector('#condition-fields')
  container.innerHTML=conditionFields(state.complexes,draft,form.id==='new-form'?'new-condition':'edit-condition')
  form.dataset.trade=draft.trade_type||'A1'
  refreshPreview(form)
}
// Condition editor (등록 화면·조건 창 공통): chips are the chosen list, in chosen order.
const conditionForm=form=>form&&['new-form','condition-form'].includes(form.id)?form:null
const previews=new WeakMap()
function refreshPreview(form) {
  const fields=form.id==='new-form'?form.querySelector('#new-condition-fields'):form.querySelector('#condition-fields')
  if(!fields||fields.disabled)return
  if(!previews.has(form))previews.set(form,createConditionPreview({
    request:body=>api('/api/customer/condition-preview',{method:'POST',body}),
    show:preview=>{const slot=form.querySelector('[data-preview]');if(slot)slot.innerHTML=renderPreview(preview)},
    onError:unauthorized}))
  previews.get(form).update(()=>conditionPayload(new FormData(form)))
}
const areaNumber=value=>/^\d+$/.test(String(value??'').trim())?Number(value):null
function refreshAreaTypes(form) {
  const slot=form.querySelector('.area-types');if(!slot)return
  const data=new FormData(form),names=[...form.querySelectorAll('.complex-chip')].map(chip=>({complex_no:chip.dataset.complexNo,name:chip.dataset.name}))
  slot.innerHTML=areaTypes(state.complexes,data.getAll('complex_nos'),{area_min:areaNumber(data.get('area_min')),area_max:areaNumber(data.get('area_max')),exclusive_keys:data.getAll('exclusive_keys').map(Number)},names)
}
function conditionChanged(form) {refreshAreaTypes(form);refreshPreview(form)}
function chooseComplex(form,complexNo,chosen) {
  const chips=form.querySelector('.complex-chips'),existing=chips.querySelector(`[data-complex-no="${CSS.escape(complexNo)}"]`)
  const option=form.querySelector(`[data-complex-option][value="${CSS.escape(complexNo)}"]`)
  if(option)option.checked=chosen
  if(chosen&&!existing){const complex=state.complexes.find(c=>c.complex_no===complexNo);if(complex)chips.insertAdjacentHTML('beforeend',complexChip({complex_no:complex.complex_no,name:complex.name}))}
  if(!chosen)existing?.remove()
  const error=form.querySelector('[data-error="complex_nos"]');if(error)error.textContent=''
}
function syncBands(form) {
  const data=new FormData(form),pressed=bandsFor(areaNumber(data.get('area_min')),areaNumber(data.get('area_max')))
  for(const button of form.querySelectorAll('[data-area-band]'))button.setAttribute('aria-pressed',String(pressed.includes(button.dataset.areaBand)))
}
function dropOtherTradePrices(draft) {
  for(const key of ['price_min','price_max','deposit_min','deposit_max','rent_min','rent_max'])if(!tradeFields(draft.trade_type).includes(key.split('_')[0]))delete draft[key]
  return draft
}
// Seeking kinds set the default trade; 매도·임대 keep whatever the condition already has.
function setFindHome(form,folded) {
  const draft=conditionDraft(form),kind=form.querySelector('[name=kind]:checked')?.value||''
  if(['','buyer','jeonse','monthly'].includes(kind))draft.trade_type=defaultTrade(kind)
  dropOtherTradePrices(draft)
  const keepOpen=draft.complex_nos?.length>0
  form.querySelector('#find-home').outerHTML=findHome(state.complexes,draft,{folded:folded&&!keepOpen})
  form.dataset.trade=draft.trade_type;refreshPreview(form)
}
function openCondition(condition) {
  conditionId=condition?.id||null
  const form=app.querySelector('#condition-form'),draft=condition||{trade_type:defaultTrade(state.customer.kind)}
  updateCondition(form,draft);form.querySelector('.form-error').textContent='';app.querySelector('#condition-title').textContent=condition?'희망 조건 수정':'희망 조건 추가'
  app.querySelector('#condition-dialog').showModal()
}
function propertyDraft(form) {
  return readPropertyDraft(new FormData(form),state.customer?.properties.find(p=>p.id===propertyId),form.dataset.trade)
}
function updateProperty(form,draft) {
  form.querySelector('#property-fields').innerHTML=propertyFields(state.complexes,draft)
  form.dataset.trade=draft.trade_type||'A1'
}
function openProperty(property) {
  propertyId=property?.id||null
  const form=app.querySelector('#property-form')
  updateProperty(form,property||{trade_type:'A1'})
  form.querySelector('.form-error').textContent=''
  app.querySelector('#property-title').textContent=property?'내놓은 집 수정':'내놓은 집 추가'
  app.querySelector('#property-dialog').showModal()
}
function warnDuplicatePhone(form,customers=state.customers,selfId=state.route.page==='detail'?state.customer?.id:null) {
  const warning=form.querySelector('[data-phone-warning]'),input=form.querySelector('[name=phone]')
  if(!warning||!input)return []
  let duplicates=[]
  try{duplicates=duplicatePhones(input.value,customers,selfId)}catch{}
  warning.textContent=duplicates.length?'같은 번호의 고객: '+duplicates.map(c=>c.alias).join(', '):''
  return duplicates
}
async function checkPhoneBeforeSave(form,body,selfId=null) {
  if(!Object.hasOwn(body,'phone')||!phoneDigits(body.phone))return true
  const warning=form.querySelector('[data-phone-warning]'),previous=warning.textContent
  const {customers}=await api('/api/customers?status=all&q='+encodeURIComponent(phoneDigits(body.phone)))
  warnDuplicatePhone(form,customers,selfId)
  // A newly discovered duplicate stays visible for review; a second submit is allowed.
  if(warning.textContent&&warning.textContent!==previous){notice('같은 번호의 고객을 확인한 뒤 그대로 저장할 수 있어요.');warning.scrollIntoView({block:'nearest'});return false}
  return true
}
async function resumeCall() {
  if(document.visibilityState==='hidden')return
  const id=callReturn.resume();if(!id)return
  state.callReturnId=id;state.consultHidden=false;pendingFocus='#consultation-note'
  const hash='#customer/'+encodeURIComponent(id)
  if(location.hash===hash)await load();else location.hash=hash
}
function confirmDelete(target) {
  deleteTarget=target
  app.querySelector('#confirm-title').textContent=target.kind==='record'?'기록을 삭제할까요?':target.kind==='property'?'내놓은 집을 삭제할까요?':'희망 조건을 삭제할까요?'
  app.querySelector('#confirm-message').textContent=target.kind==='record'?'기록을 지워도 고객의 다음 연락일은 되돌리지 않아요.':target.kind==='property'?'집을 지워도 고객 정보와 상담 기록은 남아요.':'조건을 지워도 기존 상담 기록과 보낸 매물 기록은 남아요.'
  app.querySelector('#confirm-dialog .form-error').textContent='';app.querySelector('#confirm-dialog').showModal()
}
app.addEventListener('input',event=>{
  const target=event.target,editor=conditionForm(target.form)
  if(target.id==='message-text'){state.listingSelection.draft.text=target.value;return}
  if(editor&&target.matches('[data-complex-search]')) {
    const visible=new Set(filterComplexes(state.complexes,target.value).map(c=>c.complex_no))
    for(const item of editor.querySelectorAll('.complex-options li'))item.hidden=!visible.has(item.querySelector('[data-complex-option]').value)
    return
  }
  if(editor&&['area_min','area_max'].includes(target.name)){syncBands(editor);conditionChanged(editor);return}
  if(target.form&&target.dataset&&/^(price|deposit|rent)(_min|_max)?$/.test(target.name)) {
    const reading=target.form.querySelector(`[data-reading="${target.name}"]`);if(reading)reading.textContent=priceReading(target.value,priceUnit(target.name))
    if(editor)refreshPreview(editor)
    return
  }
  if(event.target.name==='phone'){event.target.dataset.dirty='true';warnDuplicatePhone(event.target.form);return}
  if(event.target.name!=='alias')return
  const form=event.target.form,alias=event.target.value.trim()
  const duplicates=state.customers.some(c=>c.alias===alias&&c.id!==(state.route.page==='detail'?state.customer?.id:null))
  const warning=form.querySelector('#duplicate-warning');if(warning)warning.textContent=duplicates?'같은 별칭의 고객이 있어요. 구분할 메모를 남겨도 좋아요.':''
})
app.addEventListener('change',async event=>{
  const input=event.target,form=input.form,selection=state.listingSelection
  if(input.matches('[data-pick-listing]')) {
    setListingPicked(selection,input.value,input.checked)
    input.checked=selection.keys.has(input.value)
    input.closest('.listing-card').classList.toggle('picked',input.checked)
    app.querySelector('#listing-selection-slot').innerHTML=renderListingSelection(state.listings,selection.filter,selection)
    announceListingSelection()
    return
  }
  if(input.id==='message-links'){rebuildMessage(input.checked);return}
  if(['kind','status'].includes(input.name)&&form?.id==='customer-form'){const key=input.name;try{await api(customerPath(),{method:'PATCH',body:{[key]:input.value||null}});state.customer[key]=input.value||null;notice('고객 정보를 저장했어요.')}catch(error){input.value=state.customer[key]||'';formError(form,error)}return}
  if(input.matches('[data-complex-option]')&&conditionForm(form)) {chooseComplex(form,input.value,input.checked);conditionChanged(form);return}
  if(input.name==='kind'&&form?.id==='new-form') {setFindHome(form,findHomeFolded(input.value));return}
  if(['complex_no','trade_type'].includes(input.name)&&form?.id==='property-form') {
    const draft=propertyDraft(form)
    if(input.name==='complex_no'){draft.exclusive_key=null;draft.complex_hidden=false}
    if(input.name==='trade_type')for(const key of ['price','deposit','rent']){if(draft.trade_type==='A1'?!key.startsWith('price'):draft.trade_type==='B1'?!key.startsWith('deposit'):key.startsWith('price'))draft[key]=null}
    const name=input.name;updateProperty(form,draft);form.querySelector(`[name="${name}"]`).focus();return
  }
  if(input.name==='trade_type'&&conditionForm(form)) {
    const draft=dropOtherTradePrices(conditionDraft(form))
    const name=input.name;updateCondition(form,draft);form.querySelector(`[name="${name}"]`).focus()
  }
  if(input.name==='status'&&form?.id==='search-form')form.requestSubmit()
})
app.addEventListener('click',async event=>{
  const call=event.target.closest('[data-call]');if(call){callReturn.start(call.dataset.call);return}
  if(event.target.closest('.skip-link')){event.preventDefault();app.querySelector('#content').focus();return}
  const button=event.target.closest('button');if(!button||button.disabled)return
  const form=button.form
  if(button.hasAttribute('data-days')||button.hasAttribute('data-clear-date')||button.hasAttribute('data-date-pick')) {
    const date=form.querySelector('[name=next_contact_date]')
    if(button.hasAttribute('data-date-pick')){date.focus();try{date.showPicker()}catch{}return}
    date.value=button.hasAttribute('data-clear-date')?'':addDays(state.home.today,Number(button.dataset.days));return
  }
  if(button.hasAttribute('data-close')){button.closest('dialog').close();return}
  const editor=conditionForm(form)
  if(editor&&button.dataset.removeComplex) {
    const chip=button.closest('.complex-chip'),next=chip.nextElementSibling?.querySelector('button')||chip.previousElementSibling?.querySelector('button')
    chooseComplex(editor,button.dataset.removeComplex,false);conditionChanged(editor)
    ;(next||editor.querySelector('[data-complex-search]'))?.focus();return
  }
  if(editor&&button.dataset.areaBand) {
    const pressed=[...editor.querySelectorAll('[data-area-band][aria-pressed="true"]')].map(b=>b.dataset.areaBand)
    const keys=bandFill(pressed.includes(button.dataset.areaBand)?pressed.filter(key=>key!==button.dataset.areaBand):[...pressed,button.dataset.areaBand])
    const range=bandRange(keys)
    editor.querySelector('[name=area_min]').value=range.area_min??'';editor.querySelector('[name=area_max]').value=range.area_max??''
    for(const band of areaBands)editor.querySelector(`[data-area-band="${band.key}"]`).setAttribute('aria-pressed',String(keys.includes(band.key)))
    for(const key of ['area_min','area_max']){const error=editor.querySelector(`[data-error="${key}"]`);if(error)error.textContent=''}
    conditionChanged(editor);return
  }
  if(button.hasAttribute('data-customer-group')){state.group=button.dataset.customerGroup;await load(`[data-customer-group="${state.group}"]`);return}
  if(button.dataset.todayFilter) {state.todayFilter=button.dataset.todayFilter;render();app.querySelector(`[data-today-filter="${state.todayFilter}"]`).focus();return}
  const selection=state.listingSelection
  if(button.dataset.filter) {
    selection.filter=button.dataset.filter
    renderCurrentListings()
    app.querySelector(`[data-filter="${CSS.escape(selection.filter)}"]`).focus()
    return
  }
  const action=button.dataset.action
  if(action==='clear-listings') {
    selection.keys.clear();selection.limitReached=false
    renderCurrentListings()
    app.querySelector(`[data-filter="${CSS.escape(selection.filter)}"]`).focus()
    return
  }
  if(action==='open-message') {
    if(!selection.draft)rebuildMessage(false)
    selection.draft.open=true
    showMessageDialog()
    return
  }
  if(action==='close-message'){closeMessageDialog();return}
  if(action==='start-polish'){await startPolish();return}
  if(action==='cancel-polish'&&polishRun){await cancelPolish(polishRun);return}
  if(action==='restore-polish'){restoreMessage();return}
  if(action==='rebuild-message'){rebuildMessage(selection.draft.links);return}
  if(action==='copy-message'){await copyMessage();return}
  if(action==='record-message'){await recordMessage();return}
  if(action==='copy-phone'){try{await navigator.clipboard.writeText(button.dataset.phone);notice('번호를 복사했어요.')}catch{notice('번호를 복사하지 못했어요. 표시된 번호를 직접 복사해 주세요.')}return}
  if(action==='add-phone'){if(state.route.page==='detail'&&state.route.id===button.dataset.id){const input=app.querySelector('#customer-phone');input.focus();input.scrollIntoView({block:'center'})}else{pendingFocus='#customer-phone';location.hash='#customer/'+encodeURIComponent(button.dataset.id)}return}
  if(action==='consult-later'){state.callReturnId=null;state.consultHidden=true;app.querySelector('#consultation').hidden=true;app.querySelector('h1').focus();return}
  if(action==='pick-contact'){button.disabled=true;try{const contact=await pickContact();if(contact){const target=app.querySelector('#new-form');target.querySelector('[name=alias]').value=contact.alias;const input=target.querySelector('[name=phone]');input.value=contact.phone;input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();notice('선택한 연락처를 채웠어요. 고객 등록을 눌러 저장하세요.')}}catch(error){if(error.name!=='AbortError')notice('연락처를 가져오지 못했어요. 이름과 번호를 직접 적어 주세요.')}finally{button.disabled=false}return}
  if(action==='select-visible-complexes'&&editor) {
    const options=[...editor.querySelectorAll('.complex-options li:not([hidden]) [data-complex-option]:not(:checked)')]
    const room=20-editor.querySelectorAll('.complex-chip').length
    for(const option of options.slice(0,Math.max(room,0)))chooseComplex(editor,option.value,true)
    if(options.length>room)editor.querySelector('[data-error="complex_nos"]').textContent='조건 하나에 단지는 20곳까지 담을 수 있어요.'
    conditionChanged(editor);return
  }
  if(action==='clear-saved-areas'&&editor){editor.querySelector('.saved-areas')?.remove();conditionChanged(editor);editor.querySelector('[name=area_min]').focus();return}
  if(action==='expand-find-home'){setFindHome(form,false);form.querySelector('[data-complex-search]')?.focus();return}
  if(action==='add-property'){openProperty();return}
  if(action==='edit-property'){openProperty(state.customer.properties.find(p=>p.id===button.dataset.id));return}
  if(action==='delete-property'){confirmDelete({kind:'property',id:button.dataset.id});return}
  if(action==='retry'){await load();return}
  if(action==='consult') {pendingFocus='#consultation-note';location.hash='#customer/'+encodeURIComponent(button.dataset.id);return}
  if(action==='add-condition'){openCondition();return}
  if(action==='edit-condition'){openCondition(state.customer.conditions.find(c=>c.id===button.dataset.id));return}
  if(action==='delete-condition'){confirmDelete({kind:'condition',id:button.dataset.id});return}
  if(action==='delete-record'){confirmDelete({kind:'record',id:button.dataset.id});return}
  if(action==='add-complex') {complexOrigin=form;app.querySelector('#complex-form').reset();app.querySelector('#complex-form .form-error').textContent='';app.querySelector('#complex-dialog').showModal();return}
  if(action==='logout') {
    button.disabled=true
    try{await api('/api/logout',{method:'POST',body:{}});location.assign('/login')}catch(error){formError(app,error);button.disabled=false}
  }
  if(action==='news-seen'||action==='news-sent') {
    const controls=[...app.querySelectorAll('[data-action="news-seen"],[data-action="news-sent"]')]
    controls.forEach(control=>control.disabled=true)
    try {
      const requested=action==='news-seen'?'seen':'sent'
      const {news}=await api('/api/customer/news/'+encodeURIComponent(button.dataset.id),{method:'POST',body:{status:requested}})
      notice(news.status!==requested?`이미 ${news.status==='seen'?'확인함':'보냈음'}으로 처리된 소식이에요.`:news.status==='seen'?'소식을 확인했어요.':'소식을 보냈음으로 처리하고 매물 안내 기록을 남겼어요.')
      await load('#new-news h2')
    } catch(error){formError(app,error)}
    finally{controls.forEach(control=>{if(control.isConnected)control.disabled=false})}
    return
  }
  if(action==='sent') {
    button.disabled=true
    try{await api(customerPath()+'/sent',{method:'POST',body:{job_id:button.dataset.job,complex_no:button.dataset.complex,group_key:button.dataset.group}});notice('매물 안내 기록을 남겼어요.');await load('[data-action="sent"]')}
    catch(error){formError(app,error);if(button.isConnected)button.disabled=false}
  }
})
app.addEventListener('cancel',event=>{
  if(event.target.id!=='message-dialog')return
  event.preventDefault()
  if(!state.listingSelection.draft.busy)closeMessageDialog()
},true)
app.addEventListener('submit',event=>{
  const form=event.target,id=form.id
  if(form.closest('#confirm-dialog')) {
    if(event.submitter?.value!=='confirm')return
    event.preventDefault()
    saving(form,async()=>{await api(customerPath()+(deleteTarget.kind==='record'?'/consultations/':deleteTarget.kind==='property'?'/properties/':'/conditions/')+encodeURIComponent(deleteTarget.id),{method:'DELETE'});app.querySelector('#confirm-dialog').close();notice(deleteTarget.kind==='record'?'기록을 삭제했어요. 다음 연락일은 그대로예요.':deleteTarget.kind==='property'?'내놓은 집을 삭제했어요.':'희망 조건을 삭제했어요.');await load()});return
  }
  event.preventDefault()
  if(id==='search-form') {const data=new FormData(form);state.query=data.get('q').trim();state.status=data.get('status');load('#query');return}
  saving(form,async()=>{
    const data=new FormData(form)
    if(id==='new-form') {
      const body=customerPayload(data);if(!await checkPhoneBeforeSave(form,body))return;const fields=form.querySelector('#new-condition-fields');if(fields&&!fields.disabled&&data.getAll('complex_nos').length)body.conditions=[conditionPayload(data)]
      const {customer}=await api('/api/customers',{method:'POST',body});notice('고객을 등록했어요.');location.hash='#customer/'+encodeURIComponent(customer.id)
    } else if(id==='customer-form') {
      const body=customerPayload(data),path=customerPath(),selfId=state.route.id;if(!form.querySelector('[name=phone]')?.dataset.dirty)delete body.phone
      if(!await checkPhoneBeforeSave(form,body,selfId))return
      await api(path,{method:'PATCH',body});notice('고객 정보를 저장했어요.');await load('#customer-alias')
    } else if(id==='property-form') {
      await api(customerPath()+'/properties'+(propertyId?'/'+encodeURIComponent(propertyId):''),{method:propertyId?'PATCH':'POST',body:propertyPayload(data)});app.querySelector('#property-dialog').close();notice('내놓은 집을 저장했어요.');await load('[data-action="add-property"]')
    } else if(id==='condition-form') {
      await api(customerPath()+'/conditions'+(conditionId?'/'+encodeURIComponent(conditionId):''),{method:conditionId?'PATCH':'POST',body:conditionPayload(data)});app.querySelector('#condition-dialog').close();notice('희망 조건을 저장했어요.');await load('[data-action="add-condition"]')
    } else if(id==='consultation-form') {
      await api(customerPath()+'/consultations',{method:'POST',body:{date:data.get('date'),note:data.get('note'),next_contact_date:data.get('next_contact_date')||null}});state.callReturnId=null;notice('상담 기록과 다음 연락일을 저장했어요.');await load('#consultation-note')
    } else if(id==='complex-form') {
      const result=await api('/api/complexes',{method:'POST',body:{link:data.get('link')}})
      const {complexes}=await api('/api/customer/complexes');state.complexes=complexes
      const isProperty=complexOrigin.id==='property-form',added=result.complex.complex_no
      app.querySelector('#complex-dialog').close();notice("단지를 추가만 했어요. PC에서 '지금 갱신' 때 채워집니다.")
      if(isProperty){const draft=propertyDraft(complexOrigin);draft.complex_no=added;draft.exclusive_key=null;draft.complex_hidden=false;updateProperty(complexOrigin,draft);complexOrigin.querySelector('[name=complex_no]').focus()}
      else {
        // The added complex is chosen at once; areas and prices stay as typed.
        const draft=conditionDraft(complexOrigin);if(!draft.complex_nos.includes(added))draft.complex_nos.push(added)
        updateCondition(complexOrigin,draft);complexOrigin.querySelector(`[data-remove-complex="${CSS.escape(added)}"]`)?.focus()
      }
    }
  })
})
window.addEventListener('hashchange',()=>{state.notice='';state.consultHidden=false;load()})
window.addEventListener('blur',()=>callReturn.leave())
window.addEventListener('pagehide',()=>callReturn.leave())
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')callReturn.leave();else{refreshBackup();resumeCall();void pollPolish()}})
setInterval(()=>{if(document.visibilityState!=='hidden')refreshBackup()},60_000)
window.addEventListener('focus',resumeCall)
window.addEventListener('pageshow',resumeCall)
const returned=callReturn.resume()
if(returned){state.callReturnId=returned;pendingFocus='#consultation-note';history.replaceState(null,'','#customer/'+encodeURIComponent(returned))}
load()
