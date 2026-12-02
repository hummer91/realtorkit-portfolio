export const generationGraceMs = 130000
export const maxGatewayTimeoutMs = 600000
export const gatewayModelFailures = new Set([
  'cli_failed','empty_output','too_long','input_too_large','executor-unverified',
])

function baseUrl(value) {
  try {
    const url=new URL(value.trim())
    if (['http:','https:'].includes(url.protocol)&&!url.username&&!url.password&&!url.search&&!url.hash) return url
  } catch {}
  return null
}

function statusCode(status) {
  if (status===401||status===403) return 'gateway_auth'
  if (status===429) return 'gateway_busy'
  return 'gateway_unavailable'
}

export function createGatewayTransport({
  url=process.env.RTK_AI_GATEWAY_URL, token=process.env.RTK_AI_GATEWAY_TOKEN,
}={}) {
  if (!url?.trim()||!token?.trim()) return null
  const credential=token.trim()
  const base=baseUrl(url)
  const redact=value=>value.replaceAll(credential,'[가림]')
  const configured=Boolean(base)&&!(/[^\x21-\x7e]|,/.test(credential))

  async function request(path,timeoutMs,{body,signal,detectNoCandidate=false}={}) {
    if (!base) return {error_code:'gateway_unavailable'}
    const deadline=AbortSignal.timeout(timeoutMs)
    const requestSignal=signal?AbortSignal.any([signal,deadline]):deadline
    try {
      const endpoint=new URL(base)
      endpoint.pathname=base.pathname.replace(/\/$/,'')+path
      const response=await fetch(endpoint,{
        method:body?'POST':'GET',signal:requestSignal,redirect:'error',
        headers:{authorization:'Bearer '+credential,...(body&&{'content-type':'application/json'})},
        body:body?JSON.stringify(body):undefined,
      })
      if (!response.ok) {
        if (detectNoCandidate&&response.status===503) {
          const data=await response.json().catch(error=>{
            if (error instanceof SyntaxError) return null
            throw error
          })
          if (data?.error?.code==='no-executable-candidate') {
            return {status:503,error_code:'no_candidate'}
          }
        } else {
          await response.body?.cancel()
        }
        return {status:response.status,error_code:statusCode(response.status)}
      }
      return {data:await response.json()}
    } catch (error) {
      if (body&&deadline.aborted) return {error_code:'timeout'}
      return {
        error_code:'gateway_unavailable',
        ...(error instanceof SyntaxError&&{invalid_response:true}),
      }
    }
  }
  return {configured,credential,redact,request}
}
