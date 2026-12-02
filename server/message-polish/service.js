import {createHash,randomUUID} from 'node:crypto'
import {StoreError} from '../db.js'
import {buildMessage} from '../../src/customer/message.js'
import {createGatewayTransport,gatewayModelFailures,generationGraceMs,maxGatewayTimeoutMs} from '../ai-gateway/client.js'
import {checkMessagePolish,polishListings} from './check.js'
import {polishRequest,promptVersion} from './prompt.js'
import {createMessagePolishStore} from './store.js'

const resultLifetimeMs=600000
const defaultTimeoutMs=120000
const messages={
  polish_disabled:'문장 다듬기는 관리자가 AI 연결을 설정한 뒤 쓸 수 있어요.',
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
const cancelled={state:'cancelled',message:messages.cancelled}
const interrupted={state:'interrupted',error_code:'interrupted',message:messages.interrupted}
const failure=code=>({state:'failed',error_code:code,message:messages[code]})
const gone=()=>new StoreError('polish_gone',404,messages.interrupted)
const changed=()=>new StoreError('listings_changed',409,messages.listings_changed)
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function runKey(customerId,publicId) {
  // The random poll ID lets a restarted process verify ownership without storing customer IDs.
  return createHash('sha256').update(JSON.stringify([customerId,publicId])).digest('hex')
}

const key=({job_id,complex_no,group_key})=>JSON.stringify([job_id,complex_no,group_key])
const keyFields=['job_id','complex_no','group_key']
const nonempty=value=>typeof value==='string'&&value.trim()!==''
function readSelection(input) {
  const {listings,links,template}=input??{}
  if (!Array.isArray(listings)||listings.length<1||listings.length>20
    ||listings.some(row=>!row||!keyFields.every(field=>nonempty(row[field])))
    ||typeof links!=='boolean'||typeof template!=='string'||template.length>20000) {
    throw new StoreError('invalid_request',400,'고른 매물과 보낼 글 원문을 확인해 주세요.')
  }
  const keys=new Set(listings.map(key))
  if (keys.size!==listings.length) throw new StoreError('invalid_request',400,'같은 매물을 한 번만 골라 주세요.')
  return {keys,links,template}
}

function modelError(code) {
  if (code==='timeout') return 'timeout'
  if (code==='queue_timeout') return 'gateway_busy'
  if (gatewayModelFailures.has(code)) return 'model_error'
  return 'gateway_unavailable'
}

const counter=value=>Number.isSafeInteger(value)&&value>=0?value:null
const label=(value,credential)=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:/+@-]{0,127}$/.test(value)
  &&!value.includes(credential)?value:null
const routeSources=new Set(['router','fallback','pinned','session'])
function usage(data,credential) {
  return {
    candidate:label(data?.candidate,credential),agent:label(data?.agent,credential),
    model:label(data?.model,credential),effort:label(data?.effort,credential),
    route_source:routeSources.has(data?.source)?label(data.source,credential):null,
    input_tokens:counter(data?.usage?.inputTokens),output_tokens:counter(data?.usage?.outputTokens),
    ms:counter(data?.ms),queue_ms:counter(data?.queueMs),
  }
}

export function createMessagePolish({
  db, currentListings, complexNames, now=()=>new Date(), signal,
  candidate=process.env.RTK_POLISH_CANDIDATE?.trim(), timeout=process.env.RTK_POLISH_TIMEOUT_MS,
}) {
  const gateway=createGatewayTransport()
  const parsed=Number(timeout)
  const timeoutMs=Number.isSafeInteger(parsed)&&parsed>=1&&parsed<=maxGatewayTimeoutMs?parsed:defaultTimeoutMs
  const deadlineMs=timeoutMs+generationGraceMs
  const records=createMessagePolishStore(db)
  const results=new Map()
  let active=null
  records.recover(now().toISOString())

  function settle(run,result,{metadata,checkCodes,outputChars}={}) {
    if (run.result.state!=='running') return
    const finished=now()
    try {
      records.finish(run.id,{
        finishedAt:finished.toISOString(),state:result.state,errorCode:result.error_code,metadata,checkCodes,outputChars,
      })
      run.result=result
    } catch {
      run.result=failure('gateway_unavailable')
    }
    run.expiresAt=finished.getTime()+resultLifetimeMs
    active=null
    setTimeout(()=>results.delete(run.id),resultLifetimeMs).unref()
  }

  function stop(run,result) {
    settle(run,result)
    run.controller.abort()
    return run.result
  }

  async function generate(run,request,facts) {
    try {
      const {data,error_code,status}=await gateway.request('/v1/generate',deadlineMs,{
        body:request,signal:run.controller.signal,detectNoCandidate:true,
      })
      if (run.result.state!=='running') return
      if (error_code) {
        settle(run,failure(status===404&&candidate?'no_candidate':error_code))
        return
      }
      const metadata=usage(data,gateway.credential)
      if (data?.error!==null||typeof data.text!=='string') {
        const code=data?.text===null?modelError(data.error?.code):'gateway_unavailable'
        settle(run,failure(code),{metadata})
        return
      }
      const text=gateway.redact(data.text)
      const checked=checkMessagePolish(text,facts)
      if (checked.reasons.length) {
        const reasons=checked.reasons.map(({item,kind,value})=>({
          item,kind,value:typeof value==='string'?gateway.redact(value):value,
        }))
        settle(run,{state:'rejected',reasons},{metadata,checkCodes:checked.checkCodes,outputChars:text.length})
      } else {
        settle(run,{state:'ok',text:checked.text},{metadata,outputChars:checked.text.length})
      }
    } catch {
      settle(run,failure('gateway_unavailable'))
    }
  }

  function start(customerId,input) {
    const {keys,links,template}=readSelection(input)
    if (!gateway?.configured||signal?.aborted) throw new StoreError('polish_disabled',503,messages.polish_disabled)
    const rows=currentListings(customerId).filter(row=>keys.has(key(row)))
    if (rows.length!==keys.size||buildMessage(rows,{links})!==template) throw changed()

    const listings=polishListings(rows,links)
    const facts={template,listings,complexNames:complexNames()}
    const request=polishRequest({template,listings,timeoutMs,candidate})
    const publicId=randomUUID(), id=runKey(customerId,publicId), started=now()
    if (active) stop(active,cancelled)
    const run={id,controller:new AbortController(),result:{state:'running'},expiresAt:Infinity}
    records.start({
      id,started_at:started.toISOString(),listing_count:listings.length,links:Number(links),
      prompt_version:promptVersion,candidate:label(candidate,gateway.credential),template_chars:template.length,
    })
    results.set(id,run)
    active=run
    void generate(run,request,facts)
    return {polish_id:publicId,poll_until:new Date(started.getTime()+deadlineMs+resultLifetimeMs).toISOString()}
  }

  function read(customerId,publicId,abort=false) {
    if (!uuidPattern.test(publicId)) throw gone()
    const id=runKey(customerId,publicId), timestamp=now().getTime()
    const run=results.get(id)
    if (run) {
      if (run.expiresAt<=timestamp) {
        results.delete(id)
        throw gone()
      }
      return abort&&run===active?stop(run,cancelled):run.result
    }
    const recovered=records.interrupted(id)
    if (recovered&&Date.parse(recovered.finished_at)+resultLifetimeMs>timestamp) return interrupted
    throw gone()
  }

  signal?.addEventListener('abort',()=>{if (active) stop(active,interrupted)},{once:true})
  return {enabled:gateway?.configured===true,start,read}
}
