import {createGatewayTransport,gatewayModelFailures,generationGraceMs,maxGatewayTimeoutMs} from '../ai-gateway/client.js'

const listTimeoutMs = 5000
const task = {
  kind:'realtorkit-ad-copy',
  description:'네이버 매물 광고 상세설명 줄 다듬기와 줄별 사유',
  output:'json',
}

export const gatewayErrors = {
  timeout:'시간 초과',
  queue_timeout:'대기 시간 초과',
  model_error:'모델 오류',
  format_error:'형식 오류',
  candidate_disabled:'후보가 꺼짐',
  gateway_unavailable:'게이트웨이 연결 안 됨',
  gateway_auth:'게이트웨이 인증 실패',
  gateway_busy:'게이트웨이 요청이 많음',
  interrupted:'중단됨',
}

const unavailableReasons = new Set(['executable-unavailable','login-file-missing','executor-unverified'])

const nonempty = value => typeof value==='string'&&value.trim().length>0
const isCandidate = candidate => candidate
  && nonempty(candidate.id) && nonempty(candidate.model) && nonempty(candidate.agent)
  && (candidate.effort===null || typeof candidate.effort==='string')
  && typeof candidate.timeoutMs==='number'
  && (candidate.available===true && candidate.reason===null
    || candidate.available===false && unavailableReasons.has(candidate.reason))

export function createGatewayClient({url=process.env.RTK_AI_GATEWAY_URL,token=process.env.RTK_AI_GATEWAY_TOKEN,shutdown}={}) {
  const gateway=createGatewayTransport({url,token})
  if (!gateway)return null
  const {credential,redact,request}=gateway

  return {
    redact,
    async list() {
      const result=await request('/v1/candidates',listTimeoutMs,{signal:shutdown})
      if (result.error_code)return result
      const {data}=result
      if (data?.version!==1||!nonempty(data.revision)||!Array.isArray(data.candidates)
        ||!data.candidates.every(isCandidate)
        ||new Set(data.candidates.map(candidate=>candidate.id)).size!==data.candidates.length
        ||data.candidates.some(candidate=>[candidate.id,candidate.model,candidate.effort].some(value=>value?.includes(credential)))) {
        return {error_code:'gateway_unavailable',invalid_response:true}
      }
      const candidates=data.candidates.filter(candidate=>candidate.available
        &&Number.isSafeInteger(candidate.timeoutMs)&&candidate.timeoutMs>=1&&candidate.timeoutMs<=maxGatewayTimeoutMs)
      const unavailable_reasons={}
      if (data.candidates.every(candidate=>!candidate.available)) {
        for (const {reason} of data.candidates)unavailable_reasons[reason]=(unavailable_reasons[reason]??0)+1
      }
      return {candidates,unavailable_reasons}
    },
    async generate(candidate,prompt) {
      const body={task,prompt,candidate:candidate.id,timeoutMs:candidate.timeoutMs,maxOutputChars:6000}
      const {data,error_code,status}=await request('/v1/generate',candidate.timeoutMs+generationGraceMs,{body,signal:shutdown})
      if (error_code)return {error_code:status===404?'candidate_disabled':error_code,ms:null}
      if (data?.candidate!==candidate.id||!Number.isSafeInteger(data.ms)||data.ms<0) {
        return {error_code:'gateway_unavailable',ms:null}
      }
      const {ms,error,text}=data
      if (error===null&&typeof text==='string')return {raw_text:redact(text),ms}
      if (text===null&&error) {
        if (error.code==='timeout'||error.code==='queue_timeout')return {error_code:error.code,ms}
        if (gatewayModelFailures.has(error.code))return {error_code:'model_error',error_message:redact(error.code),ms}
      }
      return {error_code:'gateway_unavailable',ms:null}
    },
  }
}
