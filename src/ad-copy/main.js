import './style.css'
import '../demo-notice.js'
import detailConfig from '../../config/ad-copy-detail.json'
import {api} from '../data.js'
import {escape,listingTrades,price} from '../listings.js'
import {adCopyFields,adCopyTextLength,buildTemplate,floorFromUnit,normalizeDong} from './template.js'
import {areaKey,resolveAutofill,unitLine} from './autofill.js'
import {copyFieldStatus,copyText,isLegacyCandidate,renderCandidateContent} from './render.js'

const $=selector=>document.querySelector(selector)
const form=$('#property')
const control=name=>form.elements.namedItem(name)
const value=name=>control(name).value.trim()
const generateButton=form.querySelector('[type=submit]')
const manual='manual'
const requiredLabels={
  complex_no:'단지',complex_name:'단지 이름',dong:'동',unit:'호수',floor:'층',total_floors:'총 층수',
  area:'면적',exclusive_m2:'전용면적',trade_type:'거래 유형',price:'매매가',deposit:'보증금',rent:'월세',move_in_date:'입주 날짜',
  balance_date:'잔금 날짜',
}
const numberFields=['floor','total_floors','exclusive_m2','price','deposit','rent']
let options={areas:[],dongs:[]}, selectedDong='',totalEdited=false, generating=false
let optionsRequest,optionsLoading=false,similarRequest,similarTimer,similarKey,similarResult,complexListLoaded=false
let draft,copying=false,manualCopy
let chosenId,candidates=[],candidateWatch,historyRequest=0
const autofillEdits={}
let autofill,offerFields=[],deletingMemory=false
let importPreview,importActivity
const candidateCards=new Map()
const references=new Set()
const savedRequestId=()=>/^#request=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(location.hash)?.[1]
const {storageMaxChars:detailStorageLimit}=adCopyFields.find(({id})=>id==='detail')

$('#headline-options').replaceChildren(...detailConfig.headlineSuggestions.map(entry=>new Option(entry)))
$('#property-options').innerHTML=detailConfig.options.map(({id,label,countLabel})=>`
  <div class="property-option">
    <label class="check"><input type="checkbox" name="option_${escape(id)}"> ${escape(label)}</label>
    ${countLabel?`<label data-option-count hidden>${escape(countLabel)}
      <input type="number" name="count_${escape(id)}" min="1" max="20" step="1" value="1"
        aria-label="${escape(label)} ${escape(countLabel)}" disabled required>
    </label>`:''}
  </div>`).join('')
const optionControls=detailConfig.options.map(({id,label,countLabel})=>({
  id,checked:control('option_'+id),count:countLabel?control('count_'+id):null,label:[label,countLabel].filter(Boolean).join(' '),
}))

function handleError(error,target) {
  if (error.name==='AbortError')return
  if (error.status===401) {
    location.assign('/login?next='+encodeURIComponent('/ad-copy'+(savedRequestId()?location.hash:'')))
    return
  }
  target.textContent=error.message
}

function showInputs() {
  const trade=value('trade_type')
  const visible={
    'manual-complex':value('complex_no')===manual,'manual-area':value('area')===manual,
    sale:trade==='A1',lease:trade==='B1'||trade==='B2',monthly:trade==='B2',date:value('move_in')==='date',
    'balance-date':['until','after'].includes(value('balance')),
  }
  for (const label of form.querySelectorAll('[data-when]')) {
    const input=label.querySelector('input')
    label.hidden=!visible[label.dataset.when]
    input.disabled=label.hidden
    input.required=!label.hidden&&input.name!=='area_name'
  }
  for (const {checked,count} of optionControls) {
    if (!count)continue
    count.disabled=!checked.checked
    count.closest('[data-option-count]').hidden=count.disabled
  }
}

function checkForm() {
  const missing=[],invalid=[]
  for (const [name,label] of Object.entries(requiredLabels)) {
    const input=control(name)
    if (input.disabled)continue
    const entry=value(name)
    if (!entry)missing.push(label)
    else if (!input.validity.valid||name==='dong'&&!normalizeDong(entry)||numberFields.includes(name)&&!validNumber(name))invalid.push(label)
  }
  if (value('floor')&&value('total_floors')&&Number(value('floor'))>Number(value('total_floors'))) {
    invalid.push('층이 총 층수를 넘어요')
  }
  if (adCopyTextLength(value('type'))>control('type').maxLength)invalid.push('타입은 12자까지 입력할 수 있어요')
  for (const {checked,count,label} of optionControls) {
    if (checked.checked&&count&&!count.validity.valid)invalid.push(`${label} (1~20)`)
  }
  const complex=value('complex_no')
  const waitingForMemory=shouldRemember(complex,value('unit'),readArea()?.exclusive_m2)&&
    (optionsLoading||options.complex?.complex_no!==complex||deletingMemory||importActivity==='apply')
  $('#form-status').textContent=[
    missing.length&&`필수 입력 · ${missing.join(', ')}`,
    invalid.length&&`확인할 값 · ${invalid.join(', ')}`,
    waitingForMemory&&'라인 기억을 불러오면 문구를 만들 수 있어요.',
  ].filter(Boolean).join(' / ')
  generateButton.disabled=generating||waitingForMemory||Boolean(missing.length||invalid.length)
}

function validNumber(name) {
  const amount=Number(value(name))
  if (name==='exclusive_m2')return amount>0&&amount<=Number.MAX_SAFE_INTEGER
  const min=name==='deposit'&&value('trade_type')==='B2'?0:1
  return Number.isSafeInteger(amount)&&amount>=min
}

function readArea() {
  return value('area')===manual?{exclusive_m2:value('exclusive_m2'),area_name:value('area_name'),manual:true}:options.areas[value('area')]??null
}

function shouldRemember(complex,unit,exclusiveM2) {
  const area=Number(exclusiveM2)
  return control('remember_line').checked&&Boolean(complex&&complex!==manual&&unitLine(unit))&&area>0&&area<=500
}

function readInput() {
  const {exclusive_m2,area_name,supply_pyeong}=readArea()??{}
  return {
    exclusive_m2,area_name,supply_pyeong,complex_no:value('complex_no')===manual?null:value('complex_no'),complex_name:value('complex_name'),
    dong:value('dong'),unit:value('unit'),floor:Number(value('floor')),total_floors:Number(value('total_floors')),
    trade_type:value('trade_type'),price:value('price'),deposit:value('deposit'),rent:value('rent'),
    direction:value('direction'),repair:value('repair'),move_in:value('move_in'),move_in_date:value('move_in_date'),
    type:value('type'),headline:value('headline'),other_options:value('other_options'),
    options:optionControls.filter(({checked})=>checked.checked)
      .map(({id,count})=>count?{id,count:count.valueAsNumber}:{id}),
    balance:value('balance'),balance_date:control('balance_date').disabled?'':value('balance_date'),
    memo:value('memo'),exact_floor:control('exact_floor').checked,
  }
}

function fillTotalFloors() {
  if (!totalEdited)control('total_floors').value=options.dongs.find(row=>row.dong===selectedDong)?.total_floors??''
}

function areaLabel(row) {
  return [`전용 ${row.exclusive_m2}㎡`,row.area_name,row.supply_pyeong&&`공급 ${row.supply_pyeong}평`].filter(Boolean).join(' · ')
}

function areaOptions(dongAreas) {
  const counts=new Map(dongAreas.map(row=>[areaKey(row),row.listing_count]))
  const collected=document.createElement('optgroup')
  collected.label='이 동 수집 평형'
  const others=document.createElement('optgroup')
  others.label='단지의 다른 평형'
  options.areas.forEach((row,index)=>{
    const count=counts.get(areaKey(row))
    const label=areaLabel(row)
    const group=count===undefined?others:collected
    group.append(new Option(count===undefined?label:`${label} (매물 ${count}건)`,String(index)))
  })
  control('area').replaceChildren(new Option('면적 선택',''),
    ...[collected,others].filter(group=>group.children.length),new Option('전용면적 직접 입력',manual))
}

function writeArea(area) {
  const index=area&&!area.manual?options.areas.findIndex(candidate=>areaKey(candidate)===areaKey(area)):-1
  const useManual=index<0&&(area||value('complex_no')===manual)
  control('area').value=index>=0?String(index):useManual?manual:''
  if (useManual) {
    const amount=area?.exclusive_m2??''
    control('exclusive_m2').value=typeof amount==='number'&&String(amount).includes('e')
      ?new Intl.NumberFormat('en-US',{useGrouping:false,maximumSignificantDigits:21}).format(amount):amount
    control('area_name').value=area?.area_name??''
  } else {
    control('exclusive_m2').value=''
    control('area_name').value=''
  }
}

const fillLabels={confirmed:'확정',table:'표',automatic:'자동',estimate:'추정'}
const memoryReasons={multiple:'이 동에서 수집한 평형이 여러 개예요. 평형을 골라 주세요.',
  'no-data':'이 동에서 수집한 평형이 없어요. 단지 평형을 고르거나 직접 입력해 주세요.'}
const directionReasons={tie:'매물에서 가장 많이 나온 향이 둘 이상이에요. 향을 직접 골라 주세요.',
  'no-data':'이 동·평형에 향을 추정할 자료가 없어요.'}
const memorySource=source=>source==='table'||source==='confirmed'
const floorRange=({floor_from, floor_to})=>floor_from===0?'모든 층':floor_from===floor_to?`${floor_from}층`:`${floor_from}~${floor_to}층`
const memoryLine=row=>`${row.dong}동 ${row.line}라인 · ${floorRange(row)}`

function sourceLink(url) {
  const first=(url??'').split(' | ')[0].trim()
  try {
    const parsed=new URL(first)
    if (parsed.protocol==='http:'||parsed.protocol==='https:') {
      return `<a href="${escape(parsed.href)}" target="_blank" rel="noopener noreferrer">출처</a>`
    }
  } catch {}
  return ''
}

function showFill(field,{source,reason,listingCount,votes},memory) {
  const badge=$('#'+field+'-badge')
  const note=$('#'+field+'-note')
  const remove=$('#delete-'+field+'-memory')
  badge.textContent=fillLabels[source]??''
  badge.dataset.source=source??''
  badge.hidden=!source
  const fromMemory=memorySource(source)
  const parts=[]
  if (fromMemory) {
    parts.push(escape(memoryLine(memory)),fillLabels[memory.source],escape(memory.type_name))
    if (source==='confirmed')parts.push(escape(dateTime(memory.updated_at)))
    parts.push(sourceLink(memory.source_url))
  } else if (field==='area') {
    const reasonText=memoryReasons[reason]
    if (source==='automatic')parts.push(`${escape(selectedDong)}동 수집 평형 1개 · 매물 ${autofill.dongAreas[0].listing_count}건`)
    else if (reasonText&&options.complex)parts.push(reasonText)
    if (memory?.type_name&&!memory.exclusive_m2) {
      parts.push(escape(memoryLine(memory)),fillLabels[memory.source],escape(memory.type_name),sourceLink(memory.source_url))
    }
  } else if (field==='type') {
    if (reason==='long-memory-type') {
      parts.push(`${fillLabels[memory.source]}의 타입 ‘${escape(memory.type_name)}’은 12자를 넘어요. 타입을 고칠 수 있어요.`)
    }
  } else {
    if (source==='estimate')parts.push(`추정 · 매물 ${listingCount}건 중 ${votes}건`)
    else if (reason&&options.complex)parts.push(directionReasons[reason])
  }
  const evidence=parts.filter(Boolean).join(' · ')
  if (note.innerHTML!==evidence)note.innerHTML=evidence
  if (remove) {
    remove.hidden=!fromMemory&&!(field==='area'&&memory?.type_name&&!memory.exclusive_m2)
    remove.disabled=deletingMemory
  }
}

function applyAutofill({rebuild=false,dongChanged=false}={}) {
  autofill=resolveAutofill({options,dong:value('dong'),unit:value('unit'),edits:autofillEdits,dongChanged,offerFields})
  if (dongChanged) {
    delete autofillEdits.area
    delete autofillEdits.direction
    delete autofillEdits.type
  }
  if (rebuild)areaOptions(autofill.dongAreas)
  if (rebuild||!Object.hasOwn(autofillEdits,'area'))writeArea(autofill.area.value)
  control('direction').value=autofill.direction.value
  if (dongChanged||!Object.hasOwn(autofillEdits,'type'))control('type').value=autofill.type.value
  showFill('area',autofill.area,autofill.memory)
  showFill('direction',autofill.direction,autofill.memory)
  showFill('type',autofill.type,autofill.memory)
  const offer=autofill.offer
  $('#memory-offer').hidden=!offer
  $('#memory-offer-note').textContent=offer
    ?`기억된 값 ${[offer.area&&areaLabel(offer.area),offer.direction,offer.type].filter(Boolean).join(' · ')}`:''
}

async function loadOptions({initial=false}={}) {
  optionsRequest?.abort()
  const request=new AbortController()
  optionsRequest=request
  optionsLoading=true
  checkForm()
  const status=$('#options-status'),retry=$('#retry-options')
  retry.hidden=true
  status.textContent=initial?'단지 목록을 불러오고 있어요.':'동과 면적 목록을 불러오고 있어요.'
  try {
    const complex=value('complex_no')
    const query=complex&&complex!==manual?`?complex_no=${encodeURIComponent(complex)}`:''
    const result=await api('/api/ad-copy/options'+query,{signal:request.signal})
    if (request.signal.aborted)return
    options=result
    if (initial) {
      complexListLoaded=true
      control('complex_no').replaceChildren(new Option('단지 선택',''),...result.complexes.map(row=>new Option(row.name,row.complex_no)),
        new Option('목록에 없는 단지 (직접 입력)',manual))
      control('complex_no').value=complex
    }
    $('#dong-options').replaceChildren(...options.dongs.map(row=>new Option(`${row.dong}동`,`${row.dong}동`)))
    applyAutofill({rebuild:true})
    renderMemoryList()
    fillTotalFloors()
    status.textContent=''
    refresh()
  } catch (error) {
    if (request.signal.aborted)return
    handleError(error,status)
    retry.hidden=false
    retry.onclick=()=>loadOptions({initial})
  } finally {
    if (optionsRequest===request) {
      optionsLoading=false
      checkForm()
    }
  }
}

function resetComplex() {
  optionsRequest?.abort()
  optionsLoading=false
  options={dongs:[],areas:[]}
  offerFields=[]
  applyAutofill({rebuild:true,dongChanged:true})
  $('#dong-options').replaceChildren()
  $('#memory-list-status').textContent=''
  renderMemoryList()
  totalEdited=false
  fillTotalFloors()
  $('#options-status').textContent=''
  $('#retry-options').hidden=true
  if (!complexListLoaded||value('complex_no')&&value('complex_no')!==manual)loadOptions({initial:!complexListLoaded})
}

function memoryTable(headings,rows,label) {
  return `<div class="table-wrap"><table role="table" aria-label="${label}">
    <thead role="rowgroup"><tr role="row">${headings.map(heading=>`<th scope="col" role="columnheader">${heading}</th>`).join('')}</tr></thead>
    <tbody role="rowgroup">${rows.map(row=>`<tr role="row">${row.map((cell,index)=>
      `<td role="cell" data-label="${headings[index]}">${cell||'—'}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`
}

function renderMemoryList() {
  const rows=options.line_memory??[]
  $('#memory-list').innerHTML=rows.length?memoryTable(['동','라인','층범위','타입','평형','향','구분','출처','저장일','관리'],
    rows.map((row,index)=>[
      escape(row.dong)+'동',escape(row.line),escape(floorRange(row)),escape(row.type_name),
      row.exclusive_m2?escape(areaLabel(row)):'',escape(row.direction),fillLabels[row.source],sourceLink(row.source_url),
      escape(dateTime(row.updated_at)),`<button type="button" class="button secondary" data-delete-memory="${index}"
        aria-label="${escape(memoryLine(row))} 기억 지우기"${deletingMemory?' disabled':''}>지우기</button>`,
    ]),'기억한 라인'):'<p class="inline-status">아직 기억한 라인이 없어요</p>'
}

async function removeMemory(row,status) {
  if (!row||deletingMemory||!window.confirm(`${memoryLine(row)}의 ${fillLabels[row.source]} 값을 지울까요?`))return
  deletingMemory=true
  checkForm()
  const {complex_no,dong,line,floor_from,floor_to}=row
  status.textContent=''
  for (const button of document.querySelectorAll('[data-delete-memory], #delete-area-memory, #delete-direction-memory'))button.disabled=true
  try {
    // The successful delete response has no JSON body.
    const response=await fetch('/api/ad-copy/line-memory',{method:'DELETE',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({complex_no,dong,line,floor_from,floor_to})})
    if (!response.ok) {
      const result=await response.json()
      const error=new Error(result.error?.message??'라인 기억을 지우지 못했어요.')
      error.status=response.status
      throw error
    }
    if (value('complex_no')===complex_no) {
      status.textContent='라인 기억을 지웠어요.'
      await loadOptions()
    }
  } catch (error) {
    handleError(error,status)
    if (error.status===404&&value('complex_no')===complex_no)await loadOptions()
  } finally {
    deletingMemory=false
    checkForm()
    for (const button of document.querySelectorAll('[data-delete-memory], #delete-area-memory, #delete-direction-memory'))button.disabled=false
  }
}

$('#memory-list').addEventListener('click',event=>{
  const index=event.target.closest('[data-delete-memory]')?.dataset.deleteMemory
  if (index!==undefined)removeMemory(options.line_memory[index],$('#memory-list-status'))
})
for (const field of ['area','direction']) {
  $('#delete-'+field+'-memory').onclick=()=>removeMemory(autofill?.memory,$('#remember-result'))
}

const importLabels={inserted:'새로 넣음',updated:'바뀜',unchanged:'같음',confirmed_kept:'확정값 유지',skipped:'건너뜀'}
const skipLabels={
  invalid_columns:'열 개수가 머리줄과 다릅니다.',uncollected_complex:'수집하지 않는 단지',invalid_dong:'동 값 오류',
  invalid_line:'두 자리 라인 형식 오류',invalid_type:'타입 20자 초과',invalid_area:'전용㎡ 범위 오류',
  invalid_direction:'8방위 향 값 오류',invalid_floor_range:'층범위 형식 오류',invalid_url:'출처 URL 형식 또는 길이 오류',
  invalid_memo:'메모 500자 초과',missing_values:'값 없음',duplicate:'중복',overlapping_floor_range:'층범위 겹침',
}
const csvInput=$('#line-csv'),csvFile=$('#line-csv-file'),importStatus=$('#line-import-status')
const csvMaxBytes=1024*1024
const importSummary=(counts,keys)=>keys.map(key=>`${importLabels[key]} ${counts[key]}`).join(' · ')
const memoryValues=row=>row?[row.type_name,row.exclusive_m2&&areaLabel(row),row.direction,row.source_url,row.memo]
  .filter(Boolean).join(' · '):''

function renderImportPreview({counts,skipped_by_reason,changes,skipped_rows}) {
  const reasonCounts=Object.entries(skipped_by_reason).map(([reason,count])=>`${escape(skipLabels[reason]??reason)} ${count}줄`)
  const changesTable=changes.length?memoryTable(['CSV 줄','단지번호','동·라인·층','처리','이전 값','새 값'],
    changes.map(({line_number,status,previous,next})=>[
      line_number,escape(next.complex_no),escape(memoryLine(next)),importLabels[status],
      escape(memoryValues(previous)),escape(memoryValues(next)),
    ]),'바뀌는 줄'):''
  const skippedTable=skipped_rows.length?memoryTable(['CSV 줄','이유'],
    skipped_rows.map(({line_number,message})=>[line_number,escape(message)]),'건너뛴 줄'):''
  $('#line-import-preview').innerHTML=[
    changesTable&&`<h4>바뀌는 줄${counts.inserted+counts.updated>changes.length?' · 처음 50줄':''}</h4>${changesTable}`,
    skippedTable&&`<h4>건너뛴 줄${counts.skipped>skipped_rows.length?' · 처음 50줄':''}</h4>
      <p class="help">${reasonCounts.join(' · ')}</p>${skippedTable}`,
  ].filter(Boolean).join('')
}

function updateImportControls() {
  const busy=Boolean(importActivity)
  csvInput.disabled=busy
  csvFile.disabled=busy
  $('#preview-line-csv').disabled=busy||!csvInput.value.trim()
  $('#apply-line-csv').disabled=busy||!importPreview
}

function clearImportPreview() {
  importPreview=null
  importStatus.textContent=''
  $('#line-import-preview').replaceChildren()
  updateImportControls()
}

csvInput.addEventListener('input',()=>{
  csvFile.value=''
  clearImportPreview()
})
csvFile.addEventListener('change',async()=>{
  const file=csvFile.files[0]
  if (!file)return
  csvInput.value=''
  clearImportPreview()
  importActivity='file'
  updateImportControls()
  try {
    if (file.size>csvMaxBytes)throw new Error('CSV는 1MB까지 가져올 수 있습니다.')
    csvInput.value=await file.text()
    if (!csvInput.value.trim())importStatus.textContent='CSV 파일이 비어 있습니다.'
  } catch (error) {
    importStatus.textContent=error.message||'CSV 파일을 읽지 못했어요.'
  } finally {
    importActivity=null
    updateImportControls()
  }
})

async function submitImport(dryRun) {
  if (importActivity||(!dryRun&&!importPreview))return
  const csv=csvInput.value
  const previewHash=importPreview?.preview_hash
  clearImportPreview()
  importActivity=dryRun?'preview':'apply'
  updateImportControls()
  checkForm()
  importStatus.textContent=dryRun?'표를 확인하고 있어요.':'표를 가져오고 있어요.'
  try {
    if (new TextEncoder().encode(csv).length>csvMaxBytes)throw new Error('CSV는 1MB까지 가져올 수 있습니다.')
    const result=await api('/api/ad-copy/line-memory/import',{method:'POST',body:{
      csv,dry_run:dryRun,preview_hash:dryRun?undefined:previewHash,
    }})
    if (dryRun) {
      importPreview=result
      importStatus.textContent=importSummary(result.counts,Object.keys(importLabels))
      renderImportPreview(result)
    } else {
      importStatus.textContent=importSummary(result.counts,['inserted','updated','confirmed_kept','skipped'])
      await loadOptions({initial:!complexListLoaded})
    }
  } catch (error) {
    if (error.status===409)importStatus.textContent='그 사이 기억이 바뀌었어요. 다시 미리 보기를 눌러 주세요.'
    else handleError(error,importStatus)
  } finally {
    importActivity=null
    updateImportControls()
    checkForm()
  }
}

$('#preview-line-csv').onclick=()=>submitImport(true)
$('#apply-line-csv').onclick=()=>submitImport(false)

const columns=['일치','동','층','향','전용면적','거래·가격','특징 문구','확인일']
const list=items=>items.length?`<ul>${items.map(item=>`<li>${item}</li>`).join('')}</ul>`:'—'

function renderTable(rows,label) {
  if (!rows.length)return ''
  const cells=row=>{
    const facts=[row.same_dong&&'동',row.floor_match===true&&'층대','평형'].filter(Boolean)
    const dong=row.dong?`${row.dong}동`:'—'
    const description=list(row.descriptions.map(escape))
    return [
      `<div class="facts">${facts.map(fact=>`<span class="fact">${fact}</span>`).join('')}</div>`,escape(dong),escape(row.floor||'—'),
      `${escape(row.direction||'—')}${row.can_use_direction?`<br><button type="button" class="button secondary" data-direction="${escape(row.direction)}" aria-label="${escape(dong)} ${escape(row.floor??'')} ${escape(row.direction)} 쓰기">이 향 쓰기</button>`:''}`,
      `${escape(row.exclusive_m2)}㎡${row.area_name?`<br>${escape(row.area_name)}`:''}`,
      list(row.prices.map(item=>escape(`${listingTrades[item.trade_type]??item.trade_type} ${price(item)}`))),
      `${description}${row.descriptions.length?`<label class="check"><input type="checkbox" data-reference="${escape(row.group_key)}" aria-label="${escape(dong)} ${escape(row.floor??'')} 문구 참고"> 문구 참고</label>`:''}`,
      escape(row.confirmed_at||'—'),
    ].map((cell,index)=>`<td role="cell" data-label="${columns[index]}"${index===6?' data-wide':''}>${cell}</td>`).join('')
  }
  return `<div class="table-wrap"><table role="table" aria-label="${label}"><thead role="rowgroup"><tr role="row">${columns.map(col=>`<th role="columnheader" scope="col">${col}</th>`).join('')}</tr></thead>
    <tbody role="rowgroup">${rows.map(row=>`<tr role="row">${cells(row)}</tr>`).join('')}</tbody></table></div>`
}

function renderSimilar(status,result) {
  similarResult=result
  const other=$('#other-listings')
  $('#similar-status').textContent=status
  $('#same-listings').innerHTML=renderTable(result?.same_dong??[],'같은 동·같은 평형')
  other.hidden=!result||!['ok','no_matches'].includes(result.state)
  other.open=false
  other.querySelector('summary').textContent=`다른 동 같은 평형 ${result?.other_dong_count??0}개`
  $('#other-table').innerHTML=renderTable(result?.other_dong??[],'다른 동·같은 평형')||
    '<p class="inline-status">다른 동에도 같은 평형 매물이 없어요.</p>'
  renderReferences()
}

function renderReferences() {
  const checks=document.querySelectorAll('[data-reference]')
  for (const check of checks) {
    check.checked=references.has(check.dataset.reference)
    check.disabled=!check.checked&&references.size>=5
  }
  $('#references-status').hidden=checks.length===0
  $('#references-status').textContent=`참고 문구 ${references.size}/5개`
}

function dateTime(value) {
  const date=new Date(value)
  return Number.isFinite(date.getTime())?date.toLocaleString('ko-KR'):''
}

function updateSimilar({retry=false}={}) {
  const {complex_no,dong,floor,total_floors,exclusive_m2,trade_type}=readInput()
  const criteria={complex_no,dong:normalizeDong(dong),floor,total_floors,exclusive_m2,trade_type}
  const key=JSON.stringify(criteria)
  if (!retry&&key===similarKey)return
  similarKey=key
  clearTimeout(similarTimer)
  similarRequest?.abort()
  $('#retry-similar').hidden=true
  references.clear()
  if (value('complex_no')===manual) {
    renderSimilar('수집하지 않는 단지라 비슷한 매물을 보여 줄 수 없습니다. 단지 관리에서 추가하면 다음 갱신부터 보입니다.')
    return
  }
  if (!complex_no||!criteria.dong||!exclusive_m2||!/^\d+(\.\d+)?$/.test(String(exclusive_m2))||Number(exclusive_m2)<=0) {
    renderSimilar('단지, 동, 면적을 입력하면 비슷한 매물이 보여요.')
    return
  }
  renderSimilar('유사 매물을 찾고 있어요.')
  similarTimer=setTimeout(async()=>{
    const request=new AbortController()
    similarRequest=request
    const query=new URLSearchParams(Object.entries(criteria).filter(([,entry])=>entry))
    try {
      const result=await api('/api/ad-copy/similar?'+query,{signal:request.signal})
      if (request.signal.aborted)return
      const counts=result.same_dong_count>30?`같은 동 ${result.same_dong_count}개 중 30개`:`같은 동 ${result.same_dong_count}개`
      const saved=result.snapshot&&dateTime(result.snapshot.finished_at??result.snapshot.created_at)
      const status=[result.notice||counts,saved&&`수집 ${saved}`].filter(Boolean).join(' · ')
      renderSimilar(status,result)
    } catch (error) {
      if (request.signal.aborted)return
      handleError(error,$('#similar-status'))
      $('#retry-similar').hidden=false
    }
  },180)
}

function refresh() {
  showInputs()
  checkForm()
  updateSimilar()
}

form.addEventListener('input',event=>{
  const name=event.target.name
  if (name==='complex_no')resetComplex()
  if (name==='unit') {
    control('floor').value=floorFromUnit(value('unit'))??''
    offerFields=Object.keys(autofillEdits)
    applyAutofill()
  }
  if (name==='dong'&&selectedDong!==normalizeDong(value('dong'))) {
    selectedDong=normalizeDong(value('dong'))
    totalEdited=false
    offerFields=[]
    fillTotalFloors()
    applyAutofill({rebuild:true,dongChanged:true})
  }
  if (['area','exclusive_m2','area_name'].includes(name)) {
    autofillEdits.area=readArea()
    offerFields=offerFields.filter(field=>field!=='area')
    applyAutofill()
  }
  if (name==='direction'||name==='type') {
    autofillEdits[name]=value(name)
    offerFields=offerFields.filter(field=>field!==name)
    applyAutofill()
  }
  if (name==='total_floors')totalEdited=true
  $('#generate-error').textContent=''
  refresh()
})
$('#use-memory').onclick=()=>{
  const {offer}=autofill
  if (!offer)return
  const fields=Object.keys(offer)
  for (const field of fields)delete autofillEdits[field]
  offerFields=[]
  applyAutofill()
  refresh()
  control(fields[0]).focus()
}
$('#retry-similar').onclick=()=>updateSimilar({retry:true})
$('.results').addEventListener('click',event=>{
  const direction=event.target.closest('button[data-direction]')?.dataset.direction
  if (direction) {
    autofillEdits.direction=direction
    offerFields=offerFields.filter(field=>field!=='direction')
    applyAutofill()
    refresh()
  }
})
$('.results').addEventListener('change',event=>{
  const key=event.target.dataset.reference
  if (key===undefined||!similarResult)return
  if (event.target.checked&&references.size<5)references.add(key)
  if (!event.target.checked)references.delete(key)
  renderReferences()
})

function rememberResult(memory,input) {
  if (!memory)return ''
  const {status,previous}=memory
  const values=row=>row?[row.exclusive_m2&&areaLabel(row),row.direction].filter(Boolean).join(' · '):''
  const before=values(previous)
  const after=values(input)
  if (status==='updated')return before===after?`라인 값을 확정했어요. ${after}`:`라인 기억을 바꿨어요. ${before||'—'} → ${after}`
  if (status==='saved')return `라인을 기억했어요. ${after}`
  if (status==='unchanged')return '이미 같은 값으로 기억하고 있어요.'
  return '라인을 기억하지 않았어요.'
}

form.addEventListener('submit',async event=>{
  event.preventDefault()
  checkForm()
  if (generateButton.disabled)return
  generating=true
  checkForm()
  updateCopyButtons()
  $('#generate-error').textContent=''
  $('#remember-result').textContent=''
  try {
    const input=readInput()
    const includeLlm=control('llm').checked
    const remember=shouldRemember(input.complex_no,input.unit,input.exclusive_m2)
    if (!draft) {
      const preview=buildTemplate(input)
      renderDraft(preview.fields,preview.warnings)
      $('#copy-status').textContent='초안을 기록하고 있어요.'
    }
    const result=await api('/api/ad-copy/requests',{method:'POST',body:{
      input,references:[...references],reference_snapshot_id:similarResult?.snapshot?.id,llm:includeLlm,remember_line:remember,
    }})
    $('#remember-result').textContent=rememberResult(result.line_memory,input)
    showGeneration(result,includeLlm)
    $('#draft-title').focus()
    if (result.line_memory&&['saved','updated'].includes(result.line_memory.status)&&value('complex_no')===input.complex_no)loadOptions()
  } catch (error) {
    if (!draft)$('#copy-status').textContent='초안을 기록하지 못했어요. 문구 만들기를 다시 눌러 주세요.'
    if (error.code==='references_changed')$('#retry-similar').hidden=false
    handleError(error,$('#generate-error'))
  } finally {
    generating=false
    checkForm()
    updateCopyButtons()
  }
})

const duration=ms=>`${Math.floor(ms/1000)}초`
const llmMessages={
  busy:'앞 요청의 LLM 후보를 만들고 있어요. 끝난 뒤 다시 눌러 주세요.',
  unavailable:'AI 게이트웨이에 연결할 수 없어 템플릿 초안만 보입니다.',
  'none-selected':'AI 게이트웨이에 설정된 LLM 후보가 없어 템플릿 초안만 보입니다.',
  restored:'저장된 문구 후보를 불러왔어요.',
}
const gatewayMessages={
  gateway_auth:'AI 게이트웨이 인증에 실패해 템플릿 초안만 보입니다.',
  gateway_busy:'AI 게이트웨이 요청이 많아 템플릿 초안만 보입니다.',
}

const unavailableReasons={
  'executable-unavailable':'실행기 없음',
  'login-file-missing':'로그인 파일 없음',
  'executor-unverified':'실행기 미검증',
}

function llmMessage({state,error_code,invalid_response,unavailable_reasons},includeLlm) {
  if (state==='disabled'&&includeLlm)return 'AI 게이트웨이 설정이 없어 템플릿 초안만 보입니다.'
  if (invalid_response)return 'AI 게이트웨이 응답 형식 오류로 템플릿 초안만 보입니다.'
  if (unavailable_reasons) {
    const reasons=Object.entries(unavailableReasons)
      .filter(([reason])=>unavailable_reasons[reason])
      .map(([reason,label])=>`${label} ${unavailable_reasons[reason]}개`)
    return `실행 가능한 LLM 후보가 없어 템플릿 초안만 보입니다. (${reasons.join(' · ')})`
  }
  return gatewayMessages[error_code]??llmMessages[state]??''
}

function candidateName(row) {
  return row.source==='template'?'템플릿 초안':[row.model,row.effort].filter(Boolean).join(' · ')
}

function showGeneration(result,includeLlm) {
  draft=result
  history.replaceState(history.state,'','#request='+result.request_id)
  candidateWatch?.abort()
  candidateCards.clear()
  $('#candidates').replaceChildren()
  $('#candidates').hidden=false
  candidates=[{...result.template,source:'template',status:'ok'},...result.llm.candidates]
  chooseCandidate(candidates[0])
  renderCandidates()
  $('#llm-status').textContent=llmMessage(result.llm,includeLlm)
  if (result.llm.state==='started')watchCandidates(result.request_id,result.llm.poll_until)
  else if ($('#candidate-history').open)loadHistory()
}

async function restoreGeneration() {
  const requestId=savedRequestId()
  if (!requestId)return
  try {
    const result=await api(`/api/ad-copy/requests/${requestId}`)
    if (draft||generating)return
    const template=result.candidates.find(row=>row.source==='template')
    if (!template)return
    if (isLegacyCandidate(template)) {
      $('#draft-empty').hidden=true
      $('#llm-status').textContent='이전 형식 기록이에요. 문구 만들기를 다시 눌러 주세요.'
      return
    }
    const llm=result.candidates.filter(row=>row.source==='llm')
    showGeneration({request_id:requestId,template:{...template,warnings:{}},llm:{
      state:llm.some(row=>row.status==='pending')?'started':'restored',candidates:llm,poll_until:result.poll_until,
    }},false)
  } catch (error) {
    if (!draft)handleError(error,$('#llm-status'))
  }
}

function chooseCandidate(candidate) {
  chosenId=candidate.id
  renderDraft(candidate.fields,candidate.source==='template'?draft.template.warnings:{})
  for (const [id,{node}] of candidateCards) {
    node.querySelector('[data-choose]')?.setAttribute('aria-pressed',String(id===chosenId))
  }
}

function renderCandidates() {
  for (const row of candidates) {
    if (candidateCards.get(row.id)?.row===row)continue
    const node=candidateCards.get(row.id)?.node??document.createElement('article')
    if (!node.isConnected)$('#candidates').append(node)
    node.className='candidate'
    const status=row.status==='ok'?(row.source==='template'?'완료':`완료 ${duration(row.ms)}`):
      row.status==='failed'?`실패 · ${row.error_code==='model_error'?'모델 오류':row.error_message}`:'대기'
    node.innerHTML=`<h3>${escape(candidateName(row))}</h3>
      <p class="candidate-status${row.status==='failed'?' error':''}">${escape(status)}</p>
      ${renderCandidateContent(row)}
      ${row.error_code==='format_error'?'<details><summary>원문 보기</summary><pre>'+escape(row.raw_text||'빈 응답')+'</pre></details>':''}
      ${row.status==='ok'?`<button type="button" class="button secondary" data-choose="${escape(row.id)}"
        aria-label="${escape(candidateName(row))} 후보로 고치기" aria-pressed="${row.id===chosenId}">이 후보로 고치기</button>`:''}`
    candidateCards.set(row.id,{node,row})
  }
  updateClocks()
}

function updateClocks() {
  for (const {node,row} of candidateCards.values()) {
    if (row.status==='pending'&&row.started_at) {
      node.querySelector('.candidate-status').textContent=`생성 중 ${duration(Math.max(0,Date.now()-Date.parse(row.started_at)))}`
    }
  }
}

function watchCandidates(requestId,pollUntil) {
  const controller=new AbortController()
  candidateWatch=controller
  const limit=AbortSignal.timeout(Math.max(0,Date.parse(pollUntil)-Date.now()))
  const signal=AbortSignal.any([controller.signal,limit])
  const clock=setInterval(updateClocks,1000)
  let timer
  signal.addEventListener('abort',()=>{
    clearInterval(clock)
    clearTimeout(timer)
    if (limit.aborted&&!controller.signal.aborted) {
      $('#llm-status').textContent='대기 시간이 지나 후보 상태 확인을 마쳤어요.'
    }
  },{once:true})
  const summarize=()=>{
    const llm=candidates.slice(1)
    const pending=llm.filter(candidate=>candidate.status==='pending').length
    $('#llm-status').textContent=pending
      ?`LLM 후보 ${llm.length-pending}/${llm.length}개 확인 · 기다리는 동안 초안을 고칠 수 있어요.`
      :`LLM 후보 ${llm.length}개 확인을 마쳤어요.`
    return pending
  }
  const poll=async()=>{
    try {
      const result=await api(`/api/ad-copy/requests/${requestId}`,{signal})
      if (signal.aborted)return
      const existing=new Map(candidates.map(row=>[row.id,row]))
      candidates=result.candidates.map(row=>{
        const previous=existing.get(row.id)
        // Finished candidates do not change, so expanded raw text and keyboard focus stay in place.
        return previous&&(previous.status!=='pending'||row.status==='pending'&&row.started_at===previous.started_at)?previous:row
      })
      renderCandidates()
      if (!summarize()) {
        controller.abort()
        if ($('#candidate-history').open)loadHistory()
        return
      }
    } catch (error) {
      if (signal.aborted)return
      if (error.status===401) {
        controller.abort()
        handleError(error,$('#llm-status'))
        return
      }
      $('#llm-status').textContent='후보 상태를 가져오지 못했어요. 잠시 뒤 다시 확인합니다.'
    }
    if (!signal.aborted)timer=setTimeout(poll,2000)
  }
  summarize()
  timer=setTimeout(poll,2000)
}

$('#candidates').addEventListener('click',event=>{
  const button=event.target.closest('[data-choose]')
  if (!button||generating||copying)return
  const candidate=candidates.find(row=>row.id===button.dataset.choose&&row.status==='ok')
  if (!candidate)return
  chooseCandidate(candidate)
  $('#editor-title').focus()
})

async function loadHistory() {
  const sequence=++historyRequest
  const status=$('#history-status')
  try {
    const stats=await api('/api/ad-copy/stats?days=90')
    if (sequence!==historyRequest)return
    status.textContent=`복사 안 한 요청 ${stats.uncopied_requests}건`
    const headings=['후보','성공','실패','고름','선택률','평균 시간']
    const rows=stats.candidates.map(row=>[
      candidateName(row),row.success,row.failed,row.chosen,
      row.selection_rate===null?'—':`${(row.selection_rate*100).toLocaleString('ko-KR',{maximumFractionDigits:1})}%`,
      row.average_ms===null?'—':`${(row.average_ms/1000).toLocaleString('ko-KR',{maximumFractionDigits:1})}초`,
    ])
    $('#history-table').innerHTML=rows.length?`<div class="table-wrap"><table aria-label="후보별 기록">
      <thead><tr>${headings.map(heading=>`<th scope="col">${heading}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(row=>`<tr>${row.map((value,index)=>`<td data-label="${headings[index]}">${escape(value)}</td>`).join('')}</tr>`).join('')}</tbody>
      </table></div>`:'<p class="help">아직 후보 기록이 없어요.</p>'
  } catch (error) {
    if (sequence===historyRequest)handleError(error,status)
  }
}

$('#candidate-history').addEventListener('toggle',event=>{
  if (event.currentTarget.open)loadHistory()
})

function renderDraft(fields,warnings) {
  clearManualCopy()
  $('#draft-empty').hidden=true
  $('#draft').hidden=false
  $('#copy-status').textContent=''
  $('#editors').innerHTML=adCopyFields.map(({id,label,kind,maxChars},index)=>{
    const editor=`id="copy-field-${index}" data-field="${escape(id)}" aria-describedby="copy-count-${index}"${draft?'':' readonly'}`
    const content=escape(fields[id])
    return `<div class="editor"><label for="copy-field-${index}">${escape(label)}</label>
      ${kind==='multiline'?`<textarea rows="10" ${editor}>
${content}</textarea>`:`<input ${editor} value="${content}">`}
      ${warnings[id]?`<p class="help">${escape(warnings[id])}</p>`:''}
      <div class="editor-footer"><span class="count" id="copy-count-${index}"></span>
      <button type="button" class="button secondary" data-copy="${escape(id)}" aria-label="${escape(label)} 복사">${escape(label)} 복사</button></div></div>`
  }).join('')
  updateCopyButtons()
}

const editorNodes=()=>[...document.querySelectorAll('[data-field]')]
const editedFields=()=>Object.fromEntries(editorNodes().map(editor=>[editor.dataset.field,editor.value]))

function updateCopyButtons() {
  const nodes=editorNodes()
  const checks=nodes.map((node,index)=>copyFieldStatus(node.value,adCopyFields[index]))
  const locked=!draft||generating||copying||checks.some(({overLimit,hasLineBreak})=>overLimit||hasLineBreak)
  const buttons=$('#editors').querySelectorAll('[data-copy]')
  for (const [index,node] of nodes.entries()) {
    const max=adCopyFields[index].maxChars
    const count=$('#copy-count-'+index)
    const {length,overLimit,hasLineBreak}=checks[index]
    const size=max===null?`${length}자`:`${length}/${max}자`
    const note=hasLineBreak?'제목은 한 줄로 입력해 주세요.':overLimit?`${length-max}자 줄여야 복사할 수 있어요`:''
    count.textContent=[size,note].filter(Boolean).join(' · ')
    count.toggleAttribute('data-over',overLimit||hasLineBreak)
    node.setAttribute('aria-invalid',String(overLimit||hasLineBreak))
    buttons[index].disabled=locked||!node.value.trim()
  }
  $('#copy-all').disabled=locked||!nodes.some(node=>node.value.trim())
}

function clearManualCopy() {
  manualCopy=null
  $('#manual-copy').hidden=true
}

async function recordCopy(record) {
  const status=$('#copy-status')
  if (detailStorageLimit!=null&&adCopyTextLength(record.fields.detail)>detailStorageLimit) {
    status.textContent=`문구를 복사했어요. 상세설명이 ${detailStorageLimit.toLocaleString('ko-KR')}자를 넘어 복사 기록은 저장되지 않았어요.`
    return
  }
  try {
    await api(`/api/ad-copy/requests/${record.requestId}/copy`,{method:'POST',
      body:{candidate_id:record.candidateId,fields:record.fields}})
    if (draft.request_id===record.requestId)status.textContent='문구를 복사했어요.'
    if ($('#candidate-history').open)loadHistory()
  } catch (error) {
    if (draft.request_id!==record.requestId)return
    handleError(error,status)
    if (error.status!==401)status.textContent='문구는 복사했지만 기록을 저장하지 못했어요. 다시 복사해 주세요.'
  }
}

async function copy(id) {
  clearManualCopy()
  const fields=editedFields()
  const text=copyText(fields,id)
  const record={requestId:draft.request_id,candidateId:chosenId,fields}
  const status=$('#copy-status')
  copying=true
  updateCopyButtons()
  try {
    try { await navigator.clipboard.writeText(text) }
    catch {
      if (draft.request_id!==record.requestId)return
      const field=id===undefined?$('#manual-copy'):editorNodes().find(node=>node.dataset.field===id)
      if (field.id==='manual-copy') {
        field.value=text
        field.hidden=false
      }
      if (field.value===text) {
        manualCopy={field,record}
        field.focus()
        field.select()
        status.textContent='자동 복사를 사용할 수 없어요. 선택된 문구를 직접 복사해 주세요.'
      }
      return
    }
    await recordCopy(record)
  } finally {
    copying=false
    updateCopyButtons()
  }
}

$('#draft').addEventListener('input',()=>{
  clearManualCopy()
  $('#copy-status').textContent=''
  updateCopyButtons()
})
$('#draft').addEventListener('click',event=>{
  const button=event.target.closest('button')
  if (button&&!button.disabled)copy(button.dataset.copy)
})
$('#draft').addEventListener('copy',async event=>{
  const fallback=manualCopy
  if (copying||fallback?.field!==event.target||event.target.selectionStart!==0||event.target.selectionEnd!==event.target.value.length)return
  manualCopy=null
  copying=true
  updateCopyButtons()
  try { await recordCopy(fallback.record) }
  finally {
    clearManualCopy()
    copying=false
    updateCopyButtons()
  }
})

refresh()
renderMemoryList()
loadOptions({initial:true})
restoreGeneration()
