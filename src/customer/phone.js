// Client validation gives a field-level reason; the server remains authoritative.
const domestic=/^(?:010\d{8}|01[16789]\d{7,8}|02\d{7,8}|0(?:31|32|33|41|42|43|44|51|52|53|54|55|61|62|63|64)\d{7,8}|070\d{8}|050\d{7,9})$/
export function phoneDigits(value) {
  const input=String(value||'').normalize('NFKC').trim()
  if(!input)return ''
  let digits=input.replace(/\D/g,'')
  if(input.startsWith('+82'))digits='0'+digits.slice(2).replace(/^0/,'')
  if(!/^(?:\+82)?[\d\s().\-‐‑–—]+$/u.test(input)||!domestic.test(digits)) {
    const error=new Error('전화번호 형식을 확인해 주세요. 휴대폰·지역번호·070·050 번호를 입력해 주세요.')
    error.field='phone';throw error
  }
  return digits
}
export function duplicatePhones(value,customers,selfId) {
  const digits=phoneDigits(value)
  return digits?customers.filter(c=>c.id!==selfId&&c.phone_status==='saved'&&c.phone?.replace(/\D/g,'')===digits):[]
}
export const contactPickerSupported=(env=globalThis)=>Boolean(env.isSecureContext&&env.ContactsManager&&typeof env.navigator?.contacts?.select==='function')
export async function pickContact(env=globalThis) {
  if(!contactPickerSupported(env))return null
  const [contact]=await env.navigator.contacts.select(['name','tel'],{multiple:false})
  return contact?{alias:contact.name?.[0]||'',phone:contact.tel?.[0]||''}:null
}
export function createCallReturn(storage) {
  const key='rtk:customer-call'
  let pending=null
  const read=()=>{try{return JSON.parse(storage?.getItem(key)||'null')||pending}catch{return pending}}
  const write=value=>{pending=value;try{if(value)storage?.setItem(key,JSON.stringify(value));else storage?.removeItem(key)}catch{}}
  return {
    start(id){if(/^[\w-]+$/.test(id))write({id,away:false})},
    leave(){const call=read();if(call)write({...call,away:true})},
    resume(){const call=read();if(!call?.away||!/^[\w-]+$/.test(call.id))return null;write(null);return call.id}
  }
}
