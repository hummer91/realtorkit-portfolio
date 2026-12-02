export const polishDisabledNotice='문장 다듬기는 관리자가 AI 연결을 설정한 뒤 쓸 수 있어요.'

const notices={
  polish_disabled:polishDisabledNotice,
  gateway_unavailable:'AI 연결이 안 돼요. 잠시 뒤 다시 눌러 주세요.',
  gateway_auth:'AI 연결 인증에 실패했어요. 관리자에게 알려 주세요.',
  gateway_busy:'AI가 바빠요. 잠시 뒤 다시 눌러 주세요.',
  no_candidate:'쓸 수 있는 AI 모델이 없어요. 관리자에게 알려 주세요.',
  timeout:'시간 안에 답이 오지 않았어요.',
  model_error:'AI가 글을 만들지 못했어요.',
  listings_changed:"매물 정보가 바뀌었어요. '글 다시 만들기' 뒤 다시 눌러 주세요.",
  cancelled:'다듬기를 그만뒀어요.',
  interrupted:'서버가 다시 시작돼 다듬기가 멈췄어요. 다시 눌러 주세요.',
}
const successNotice='다듬은 글이에요. 가격·면적·동·층은 원래 글과 같은지 확인했어요. 보내기 전에 한 번 읽어 주세요.'
const rejectedNotice='다듬은 글에서 매물 정보가 달라져 쓰지 않았어요.'

function factName(value) {
  if(/[㎡평]$/.test(value))return '면적'
  if(value.endsWith('동'))return '동'
  if(value.endsWith('층'))return '층'
  if(['매매','전세','월세'].includes(value))return '거래 유형'
  return '가격'
}

function reasonText({item,kind,value:rawValue}={}) {
  const listing=Number.isInteger(item)&&item>0?`${item}번 매물`:'매물'
  const value=typeof rawValue==='string'?rawValue:''
  switch(kind) {
    case 'missing':return value?`${listing}의 ${factName(value)} '${value}'이 빠졌거나 바뀌었어요.`:`${listing}의 정보가 빠졌거나 바뀌었어요.`
    case 'structure':return item?`${listing}이 빠졌거나 위치가 바뀌었어요.`:'단지 이름이나 매물 번호의 순서가 바뀌었어요.'
    case 'extra':return value?`원문에 없는 '${value}' 표기가 있어요.`:'원문에 없는 숫자 표기가 있어요.'
    case 'complex':return `${listing}에 다른 단지 이름이 있어요.`
    case 'trade':return value?`${listing}에 다른 거래 '${value}'가 있어요.`:`${listing}에 다른 거래 유형이 있어요.`
    case 'link':return item?`${listing}의 링크가 바뀌었어요.`:'원문에 없는 링크가 있어요.'
    case 'phone':return '전화번호처럼 보이는 숫자가 있어요.'
    case 'length':return '글이 비어 있거나 너무 길어요.'
    default:return '매물 정보를 확인하지 못했어요.'
  }
}

export function readPolishResult(result,{discardSuccess=false}={}) {
  const {state,error_code,text,reasons}=result??{}
  if(state==='running')return {state}
  if(state==='ok'&&discardSuccess)return {state:'cancelled',notice:'다듬은 글은 적용하지 않았어요. 원래 글은 그대로예요.'}
  if(state==='ok'&&typeof text==='string'&&text.trim())return {state,text,notice:successNotice}
  if(state==='rejected')return {
    state,notice:rejectedNotice,
    reasons:Array.isArray(reasons)?reasons.slice(0,3).map(reason=>reasonText(reason??{})):[],
  }
  const code=state==='cancelled'||state==='interrupted'?state:error_code==='polish_gone'?'interrupted':error_code
  const known=Object.hasOwn(notices,code)?code:'gateway_unavailable'
  return {state:state==='cancelled'||state==='interrupted'?state:'failed',code:known,notice:notices[known]+' 원래 글은 그대로예요.'}
}

export function restorePolishDraft(text,restore,confirmed=false) {
  if(!restore)return null
  if(text!==restore.polishedText&&!confirmed)return {state:'confirm'}
  return {state:'restored',text:restore.text}
}
