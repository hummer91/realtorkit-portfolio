import {StoreError} from '../db.js'
import {containsPhoneNumber,normalizePhone} from './phone.js'
import {parseComplexLink} from '../parse/complex-link.js'

export const kinds=['buyer','jeonse','monthly','seller','landlord']
export const customerStatuses=['active','paused','closed']
export const priceFields=['price_min','price_max','deposit_min','deposit_max','rent_min','rent_max']
const phoneMessage='전화번호는 전화번호 칸에 적어 주세요'
export const invalid=message=>{throw new StoreError('invalid_request',400,message)}

export function rejectRedevelopment(value) {
  let redevelopment=typeof value==='string' && /^redevelopment:[1-9]\d*$/.test(value)
  if (!redevelopment) {
    try { redevelopment=parseComplexLink(value)?.kind==='redevelopment' }
    catch { /* Other invalid references keep the existing validation error. */ }
  }
  if (redevelopment) throw new StoreError('redevelopment_customer_unsupported',400,'재개발 구역은 단지 매물 화면에서 등록·조회해 주세요. 고객 연결 미지원 대상입니다.')
}

export function objectInput(input,allowed) {
  if(!input || typeof input!=='object' || Array.isArray(input))invalid('입력은 객체여야 합니다.')
  if(Object.keys(input).some(key=>!allowed.includes(key)))invalid('지원하지 않는 입력 항목입니다.')
  return input
}
export function text(value,name,limit,required=false) {
  if(value===undefined || value===null)value=''
  if(typeof value!=='string')invalid(`${name}은 글자로 입력해 주세요.`)
  value=value.trim()
  if((required&&!value) || [...value].length>limit)invalid(`${name}은 ${required?'1~':''}${limit}자${required?'':' 이하'}로 적어 주세요.`)
  // Keep digit boundaries: stripping separators makes dates resemble phone numbers.
  if(containsPhoneNumber(value))invalid(phoneMessage)
  return value
}
export function dateValue(value,name='날짜') {
  if(value===undefined || value===null || value==='')return null
  if(typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))invalid(`${name}을 YYYY-MM-DD로 입력해 주세요.`)
  const parsed=new Date(`${value}T00:00:00.000Z`)
  if(!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10)!==value)invalid(`${name}이 올바르지 않습니다.`)
  return value
}
export function koreanDate(now=new Date()) {
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now)
  const get=type=>parts.find(part=>part.type===type).value
  return `${get('year')}-${get('month')}-${get('day')}`
}
export function addDays(date,days) {
  const value=new Date(`${date}T00:00:00.000Z`);value.setUTCDate(value.getUTCDate()+days)
  return value.toISOString().slice(0,10)
}
export function eokToManwon(value) {
  const input=String(value).trim()
  if(!/^\d+(?:\.\d{1,2})?$/.test(input))invalid('억은 소수 둘째 자리까지 입력해 주세요.')
  const [whole,decimal='']=input.split('.')
  const result=Number(whole)*10000+Number(decimal.padEnd(2,'0'))*100
  if(!Number.isSafeInteger(result) || result>10000000)invalid('가격은 0 이상 1,000억 이하로 입력해 주세요.')
  return result
}
export function validateCustomer(input,{patch=false,today}={}) {
  objectInput(input,['alias','kind','status','note','next_contact_date','first_contact_date','phone',...(patch?[]:['conditions'])])
  const result={}
  if(!patch || Object.hasOwn(input,'alias'))result.alias=text(input.alias,'별칭',40,true)
  if(!patch || Object.hasOwn(input,'kind')) {
    result.kind=input.kind??null
    if(result.kind!==null && !kinds.includes(result.kind))invalid('고객 구분이 올바르지 않습니다.')
  }
  if(!patch || Object.hasOwn(input,'status')) {
    result.status=input.status===undefined?'active':input.status
    if(!customerStatuses.includes(result.status))invalid('고객 상태가 올바르지 않습니다.')
  }
  if(!patch || Object.hasOwn(input,'note'))result.note=text(input.note,'메모',200)
  if(!patch || Object.hasOwn(input,'next_contact_date'))result.next_contact_date=dateValue(input.next_contact_date,'다음 연락일')
  if(!patch || Object.hasOwn(input,'first_contact_date')) {
    result.first_contact_date=dateValue(input.first_contact_date,'최초 연락일')
    if(result.first_contact_date>today)invalid('최초 연락일은 미래로 남길 수 없습니다.')
  }
  if(!patch || Object.hasOwn(input,'phone'))result.phone=normalizePhone(input.phone)
  return result
}
export const conditionFields=['complex_no','complex_nos','trade_type','exclusive_keys','area_min','area_max',...priceFields]
const complexNumber=value=>{
  rejectRedevelopment(value)
  if(typeof value!=='string' || !/^\d+$/.test(value))invalid('단지를 골라 주세요.')
  return value
}
function conditionComplexes(input) {
  // complex_nos is the list form; complex_no is the single-complex form older screens send.
  if(input.complex_no!==undefined&&input.complex_nos!==undefined)invalid('단지는 complex_nos와 complex_no 중 하나로만 보내 주세요.')
  if(input.complex_no!==undefined)return [complexNumber(input.complex_no)]
  if(input.complex_nos===undefined)invalid('단지를 1곳 이상 골라 주세요.')
  if(!Array.isArray(input.complex_nos))invalid('단지를 골라 주세요.')
  const list=[...new Set(input.complex_nos.map(complexNumber))]
  if(!list.length)invalid('단지를 1곳 이상 골라 주세요.')
  if(list.length>20)invalid('조건 하나에 단지는 20곳까지 담을 수 있어요.')
  return list
}
function areaBound(value) {
  if(value===undefined || value===null)return null
  if(!Number.isSafeInteger(value) || value<1 || value>999)invalid('전용 면적은 1~999㎡ 정수로 적어 주세요.')
  return value
}
export function validateCondition(input) {
  objectInput(input,conditionFields)
  const complex_nos=conditionComplexes(input)
  if(!['A1','B1','B2'].includes(input.trade_type))invalid('거래 유형을 골라 주세요.')
  const areas=input.exclusive_keys??[]
  if(!Array.isArray(areas) || areas.some(key=>!Number.isSafeInteger(key)||key<=0))invalid('전용 면적은 양의 정수 배열이어야 합니다.')
  const area_min=areaBound(input.area_min),area_max=areaBound(input.area_max)
  if(area_min!==null && area_max!==null && area_min>area_max)invalid('면적 최소값은 최대값 이하여야 해요.')
  const result={complex_no:complex_nos[0],complex_nos,trade_type:input.trade_type,exclusive_keys:[...new Set(areas)],area_min,area_max}
  const allowed=input.trade_type==='A1'?['price']:input.trade_type==='B1'?['deposit']:['deposit','rent']
  for(const field of priceFields) {
    if(Object.hasOwn(input,field) && !allowed.includes(field.split('_')[0]))invalid('거래 유형에 없는 가격 칸입니다.')
    const value=input[field]??null
    if(value!==null && (!Number.isSafeInteger(value)||value<0||value>10000000))invalid('가격은 0 이상 1,000억 이하의 만원 정수여야 합니다.')
    result[field]=value
  }
  for(const prefix of allowed)if(result[`${prefix}_min`]!==null && result[`${prefix}_max`]!==null && result[`${prefix}_min`]>result[`${prefix}_max`])invalid('최소 가격은 최대 가격보다 클 수 없습니다.')
  return result
}
export function validateConsultation(input,today) {
  objectInput(input,['date','note','next_contact_date'])
  const date=dateValue(input.date)??today
  if(date>today)invalid('상담 날짜는 미래로 남길 수 없습니다.')
  return {date,note:text(input.note,'상담 메모',200,true),next_contact_date:dateValue(input.next_contact_date,'다음 연락일')}
}
