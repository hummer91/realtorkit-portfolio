import { supportsLargeCollection } from '../shared/protocol.js'

export const LARGE_UPDATE_NOTICE='확장을 업데이트해야 3,000묶음 수집을 시작할 수 있습니다'
export function collectionRangeNotice(maxGroups){
  return `최대 ${Number(maxGroups).toLocaleString('ko-KR')}묶음, 큰 결과도 용량·기한에 따라 일부만 저장될 수 있습니다`
}
export const needsLargeCollectionUpdate=(ping,maxGroups)=>maxGroups>1000&&!supportsLargeCollection(ping)
const messageTimeouts={'rtk.ping':5000,'rtk.start':30000,'rtk.status':5000}
function extensionError(kind,message=kind==='timeout'?'확장 응답 지연':'확장 없음'){
  return Object.assign(new Error(message),{kind})
}
export function createExtensionBridge({extensionId,runtime=globalThis.chrome?.runtime,timeoutMs}={}){
  return {send(message,options={}){return new Promise((resolve,reject)=>{
    if(!extensionId||!runtime?.sendMessage)return reject(extensionError('unavailable'))
    let settled=false
    const finish=(error,response)=>{
      if(settled)return
      settled=true;clearTimeout(timer)
      if(error)reject(error);else resolve(response)
    }
    const timer=setTimeout(()=>finish(extensionError('timeout')),options.timeoutMs??timeoutMs??messageTimeouts[message.type]??5000)
    try{runtime.sendMessage(extensionId,message,response=>{
      const lastError=runtime.lastError
      if(settled)return
      finish(lastError||!response?extensionError('unavailable'):null,response)
    })}catch{finish(extensionError('unavailable'))}
  })}}
}
export function createStatusWatch({now=Date.now,limitMs=30000}={}){
  let firstMiss=null
  return {
    reset(){firstMiss=null},
    observe(result){
      if(result?.ok&&result.state==='error'){
        firstMiss=null
        return {state:'failed',message:result.message||'확장 수집이 중단됐습니다. 웹앱의 최종 작업 상태를 확인하세요.'}
      }
      if(result?.ok){firstMiss=null;return {state:'ok'}}
      const current=now()
      firstMiss??=current
      const elapsedMs=current-firstMiss,elapsedSeconds=Math.floor(elapsedMs/1000)
      if(elapsedMs<limitMs)return {state:'waiting',elapsedSeconds,message:`확장 응답 대기 중 · ${elapsedSeconds}초`}
      return {state:'failed',elapsedSeconds,message:result?.kind==='timeout'?'확장 응답 지연 · 30초 동안 진행 상태를 받지 못했습니다':'확장 없음 · 확장 연결이 끊겼습니다'}
    }
  }
}
export async function finishFailedRefresh({api,job,message}){
  return api('/api/ingest',{method:'POST',headers:{Authorization:`Bearer ${job.token}`},body:{job_id:job.id,complexes:job.complexes.map(c=>({complex_no:c.complex_no,...(c.kind?{kind:c.kind,source_no:c.source_no}:{}),status:'error',message}))}})
}
export async function beginRefresh({bridge,api,origin,complexNo,maxGroups}){
  const ping=await bridge.send({type:'rtk.ping'})
  if(!ping.ok)throw extensionError('unavailable')
  if(needsLargeCollectionUpdate(ping,maxGroups))throw Object.assign(extensionError('update_required',LARGE_UPDATE_NOTICE),{updatePing:ping})
  let job
  try{job=await api('/api/jobs',{method:'POST',body:{extension:ping,...(complexNo===undefined?{}:{complex_no:complexNo})}})}
  catch(error){
    if(error.status===409&&error.code==='extension_update_required'){error.kind='update_required';error.updatePing=ping}
    throw error
  }
  try{
    const result=await bridge.send({type:'rtk.start',server:origin,job:{id:job.id,token:job.token,max_groups:job.max_groups,expires_at:job.expires_at,complexes:job.complexes,...(job.protocol_version===undefined?{}:{protocol_version:job.protocol_version}),...(job.profile===undefined?{}:{profile:job.profile})}})
    if(!result.ok)throw new Error(result.error||'확장 시작 실패')
    return job
  }catch(error){
    if(error.kind==='timeout')error=extensionError('timeout','확장 응답 지연 · 30초 안에 작업 시작을 확인하지 못했습니다')
    error.pendingJob=job
    throw error
  }
}

// A timeout never proves that the extension did not start or send.
export function createFailureCleanup({api,origin}){
  const attempted=new Set()
  return async function cleanup({job,progress,message}){
    if(!job?.token||!progress?.ok||progress.job_id!==job.id||progress.server!==origin||
      progress.phase!=='finished'||!['error','blocked'].includes(progress.state)||progress.attempt_state!=='not_attempted'||attempted.has(job.id))return false
    attempted.add(job.id) // Even a lost reply must not trigger another cleanup POST.
    try{await finishFailedRefresh({api,job,message})}
    catch(error){if(error.status!==401||error.code!=='invalid_token')throw error}
    return true
  }
}
