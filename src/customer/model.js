import {phoneDigits} from './phone.js'
export const kinds={buyer:'매수',jeonse:'전세 구함',monthly:'월세 구함',seller:'매도',landlord:'임대'}
export const statuses={active:'진행 중',paused:'보류',closed:'종료'}
export const defaultTrade=kind=>({buyer:'A1',jeonse:'B1',monthly:'B2'}[kind]||'A1')
export function readRoute(hash='') {
  if(hash==='#customers')return {page:'customers'}
  if(hash==='#new')return {page:'new'}
  const match=/^#customer\/([\w-]+)$/.exec(hash)
  return match?{page:'detail',id:match[1]}:{page:'today'}
}
export function addDays(today,days) {
  const date=new Date(today+'T00:00:00Z');date.setUTCDate(date.getUTCDate()+days)
  return date.toISOString().slice(0,10)
}
export const consultationNext=(next,today)=>next&&next>today?next:''
function invalidPrice(field,message) {const error=new Error(message);error.field=field;throw error}
// D4: lump sums (매매가·전세금·보증금) are written in 억, monthly rent in 만원. Saved values stay 만원 integers.
export const priceUnit=field=>String(field).startsWith('rent')?'만원':'억'
export const tradeFields=trade=>trade==='A1'?['price']:trade==='B1'?['deposit']:['deposit','rent']
function priceAmount(value,unit) {
  if(!/^\d+(?:\.\d{1,2})?$/.test(value)||(unit==='만원'&&!/^\d+$/.test(value)))return null
  const [whole,fraction='']=value.split('.')
  return unit==='억'?Number(whole)*10000+Number(fraction.padEnd(2,'0'))*100:Number(whole)
}
// Reads a typed price back in words, e.g. '6.9' 억 → '= 6억 9,000만원'. Unreadable input reads as ''.
export function priceReading(value,unit) {
  const amount=priceAmount(String(value??'').trim(),unit)
  if(amount===null||amount>10000000)return ''
  const large=Math.floor(amount/10000),small=amount%10000
  return `= ${large?`${large}억${small?' '+small.toLocaleString('ko-KR')+'만':''}`:`${small.toLocaleString('ko-KR')}만`}원`
}
function priceBounds(form,trade) {
  const result={}
  for(const field of tradeFields(trade)) {
    const unit=priceUnit(field)
    for(const end of ['min','max']) {
      const key=field+'_'+end,value=String(form.get(key)||'').trim()
      if(value===''){result[key]=null;continue}
      const amount=priceAmount(value,unit)
      if(amount===null)invalidPrice(key,unit==='억'?'가격은 0 이상의 숫자로 소수 둘째 자리까지 적어 주세요.':'만원 가격은 0 이상의 정수로 적어 주세요.')
      if(!Number.isSafeInteger(amount)||amount>10000000)invalidPrice(key,'가격은 1,000억(10,000,000만원) 이하여야 해요.')
      result[key]=amount
    }
    if(result[field+'_min']!==null&&result[field+'_max']!==null&&result[field+'_min']>result[field+'_max'])invalidPrice(field+'_max','가격 최소값은 최대값 이하여야 해요.')
  }
  return result
}
// D1: 평형대 buttons fill exclusive-area bounds; pressed buttons always form one joined range.
export const areaBands=[{key:'small',label:'20평대 이하',min:null,max:60},{key:'mid',label:'30평대',min:61,max:85},{key:'large',label:'40평대 이상',min:86,max:null}]
export function bandFill(keys) {
  const indexes=areaBands.map((band,i)=>keys.includes(band.key)?i:-1).filter(i=>i>=0)
  if(!indexes.length)return []
  return areaBands.slice(Math.min(...indexes),Math.max(...indexes)+1).map(band=>band.key)
}
export function bandRange(keys) {
  const bands=areaBands.filter(band=>bandFill(keys).includes(band.key))
  return bands.length?{area_min:bands[0].min,area_max:bands.at(-1).max}:{area_min:null,area_max:null}
}
export function bandsFor(min,max) {
  if(min==null&&max==null)return []
  for(let from=0;from<areaBands.length;from++)for(let to=from;to<areaBands.length;to++) {
    if(areaBands[from].min===(min??null)&&areaBands[to].max===(max??null))return areaBands.slice(from,to+1).map(band=>band.key)
  }
  return []
}
export function areaLabel(min,max) {
  if(min==null&&max==null)return '모든 면적'
  const range=`전용 ${min??''}${min!=null&&max!=null?'~':min!=null?'㎡~':'~'}${max!=null?max+'㎡':''}`
  const bands=bandsFor(min,max).map(key=>areaBands.find(band=>band.key===key))
  if(!bands.length)return range
  const name=bands.length===1?bands[0].label:min==null?bands.at(-1).label.replace(/ 이하$/,'')+' 이하':bands[0].label.replace(/ 이상$/,'')+' 이상'
  return `${name}(${range})`
}
function areaBound(form,key) {
  const value=String(form.get(key)??'').trim()
  if(value==='')return null
  if(!/^\d+$/.test(value)||Number(value)<1||Number(value)>999)invalidPrice(key,'전용 면적은 1~999㎡ 정수로 적어 주세요.')
  return Number(value)
}
export function conditionPayload(form) {
  const complex_nos=[...new Set(form.getAll('complex_nos').map(String).filter(Boolean))]
  if(!complex_nos.length)invalidPrice('complex_nos','단지를 1곳 이상 골라 주세요.')
  if(complex_nos.length>20)invalidPrice('complex_nos','조건 하나에 단지는 20곳까지 담을 수 있어요.')
  const trade=form.get('trade_type'),area_min=areaBound(form,'area_min'),area_max=areaBound(form,'area_max')
  if(area_min!==null&&area_max!==null&&area_min>area_max)invalidPrice('area_max','면적 최소값은 최대값 이하여야 해요.')
  return {complex_nos,trade_type:trade,exclusive_keys:form.getAll('exclusive_keys').map(Number),area_min,area_max,...priceBounds(form,trade)}
}
export const filterComplexes=(complexes,query='')=>{
  const words=String(query).trim().toLowerCase().split(/\s+/).filter(Boolean)
  return complexes.filter(complex=>words.every(word=>String(complex.name||'').toLowerCase().includes(word)))
}
export const findHomeFolded=kind=>['seller','landlord'].includes(kind)
// Debounced preview: each input restarts the 0.3초 wait and only the newest request may answer.
export function createConditionPreview({request,show,delay=300,onError=()=>{}}) {
  let timer=null,sequence=0
  return {update(read) {
    clearTimeout(timer);const id=++sequence
    let body
    try{body=read()}catch(error){
      if(error.field==='complex_nos'){show(error.message.includes('20곳')?{kind:'too_many'}:{kind:'empty'});return}
      show({kind:String(error.field||'').startsWith('area')?'area':'invalid'});return
    }
    if(!body?.complex_nos?.length){show({kind:'empty'});return}
    show({kind:'loading'})
    timer=setTimeout(async()=>{
      try{const result=await request(body);if(id===sequence)show({kind:'result',result})}
      catch(error){if(id===sequence){show({kind:'error'});onError(error)}}
    },delay)
  }}
}
export function customerPayload(form) {
  const result={alias:String(form.get('alias')||'').trim(),kind:form.get('kind')||null,status:form.get('status')||'active',note:form.get('note')||'',next_contact_date:form.get('next_contact_date')||null,first_contact_date:form.get('first_contact_date')||null}
  if(form.has('phone')){phoneDigits(form.get('phone'));result.phone=form.get('phone')}
  return result
}
// Re-render a condition without restoring cleared bounds from the saved record.
export function conditionDraft(form,existing={},_previousTrade='A1') {
  const draft={...existing,complex_nos:form.getAll('complex_nos').map(String),trade_type:form.get('trade_type'),exclusive_keys:form.getAll('exclusive_keys').map(Number)}
  delete draft.complex_no
  for(const key of ['area_min','area_max']) {
    const value=String(form.get(key)??'').trim();draft[key]=/^\d+$/.test(value)?Number(value):null
  }
  for(const key of ['price','deposit','rent'])for(const end of ['min','max']) {
    const value=String(form.get(key+'_'+end)??'').trim()
    draft[key+'_'+end]=value===''?null:priceAmount(value,priceUnit(key))??Number(value)*(priceUnit(key)==='억'?10000:1)
  }
  return draft
}

export function propertyPayload(form) {
  const trade=form.get('trade_type'),fields=tradeFields(trade)
  const bounds=new FormData()
  for(const field of fields)bounds.set(field+'_min',form.get(field)||'')
  let parsed
  try{parsed=priceBounds(bounds,trade)}catch(error){error.field=error.field?.replace(/_min$/,'');throw error}
  const result={complex_no:form.get('complex_no'),trade_type:trade,exclusive_key:form.get('exclusive_key')?Number(form.get('exclusive_key')):null}
  for(const field of fields)result[field]=parsed[field+'_min']
  for(const field of ['status','dong','floor','ho','note'])result[field]=form.get(field)|| (field==='status'?'active':'')
  return result
}
export function propertyDraft(form,existing={},_previousTrade='A1') {
  const draft={...existing,complex_no:form.get('complex_no'),trade_type:form.get('trade_type'),exclusive_key:form.get('exclusive_key')?Number(form.get('exclusive_key')):null}
  for(const key of ['status','dong','floor','ho','note'])draft[key]=form.get(key)||''
  for(const key of ['price','deposit','rent']) {
    const value=String(form.get(key)||'').trim(),unit=priceUnit(key)
    draft[key]=!value?null:priceAmount(value,unit)??Number(value)*(unit==='억'?10000:1)
  }
  return draft
}
