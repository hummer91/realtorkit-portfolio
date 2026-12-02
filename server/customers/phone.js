import {createCipheriv,createDecipheriv,createHmac,randomBytes} from 'node:crypto'
import {StoreError} from '../db.js'

const invalidPhone=()=>{throw new StoreError('invalid_request',400,'전화번호 형식을 확인해 주세요. 휴대폰·지역번호·070·050 번호를 입력해 주세요.')}
const domestic=/^(?:010\d{8}|01[16789]\d{7,8}|02\d{7,8}|0(?:31|32|33|41|42|43|44|51|52|53|54|55|61|62|63|64)\d{7,8}|070\d{8}|050\d{7,9})$/

const phoneSeparator=String.raw`[\s().\-‐‑–—]*`
const phoneDigit=String.raw`${phoneSeparator}\d`
const regularPhone=String.raw`(?:1${phoneSeparator}[016789]|2|[3-6]${phoneSeparator}[1-5]|[78]${phoneSeparator}0)(?:${phoneDigit}){7,8}`
const personalPhone=String.raw`5${phoneSeparator}0(?:${phoneDigit}){7,9}`
const phoneShape=new RegExp(String.raw`(?<!\d)(?:0${phoneSeparator}(?:${regularPhone}|${personalPhone})|\+?8${phoneSeparator}2${phoneSeparator}(?:0${phoneSeparator})?(?:${regularPhone}|${personalPhone}))(?!\d)`,'u')

export const containsPhoneNumber=value=>phoneShape.test(value.normalize('NFKC'))

export function normalizePhone(value) {
  if(value===undefined || value===null)return null
  if(typeof value!=='string')invalidPhone()
  const input=value.normalize('NFKC').trim()
  if(!input)return null
  if(!/^(?:\+82)?[\d\s().\-‐‑–—]+$/u.test(input))invalidPhone()
  let digits=input.replace(/\D/g,'')
  if(input.startsWith('+82'))digits='0'+digits.slice(2).replace(/^0/,'')
  if(!domestic.test(digits))invalidPhone()
  return digits
}

export function formatPhone(digits) {
  if(!digits)return null
  const prefix=digits.startsWith('02')?2:digits.length===12?4:3
  return `${digits.slice(0,prefix)}-${digits.slice(prefix,-4)}-${digits.slice(-4)}`
}

export function createPhoneCodec(dataKey) {
  const key=typeof dataKey==='string'&&/^[a-f0-9]{64}$/i.test(dataKey.trim())?Buffer.from(dataKey.trim(),'hex'):null
  const hmacKey=key?createHmac('sha256',key).update('realtorkit:phone:hmac-key:v1').digest():null
  const aad=id=>Buffer.from(`realtorkit:phone:v1:${id}`)
  function encode(digits,id) {
    if(!digits)return {phone_ciphertext:null,phone_hmac:null}
    if(!key)throw new StoreError('phone_disabled',400,'전화번호 저장 설정이 필요해요')
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv)
    cipher.setAAD(aad(id))
    const encrypted=Buffer.concat([cipher.update(digits,'utf8'),cipher.final()])
    return {phone_ciphertext:['v1',iv.toString('base64url'),cipher.getAuthTag().toString('base64url'),encrypted.toString('base64url')].join('.'),
      phone_hmac:createHmac('sha256',hmacKey).update(digits).digest('hex')}
  }
  function decode(row) {
    if(!key)return {phone:null,phone_status:'disabled'}
    if(row.phone_ciphertext===null)return {phone:null,phone_status:'none'}
    try {
      const [version,iv,tag,encrypted,...extra]=row.phone_ciphertext.split('.')
      if(version!=='v1'||!iv||!tag||!encrypted||extra.length)throw new Error('invalid envelope')
      const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'base64url'))
      decipher.setAAD(aad(row.id));decipher.setAuthTag(Buffer.from(tag,'base64url'))
      const digits=Buffer.concat([decipher.update(Buffer.from(encrypted,'base64url')),decipher.final()]).toString('utf8')
      if(!domestic.test(digits))throw new Error('invalid phone')
      return {phone:formatPhone(digits),phone_status:'saved'}
    } catch {return {phone:null,phone_status:'unreadable'}}
  }
  return {enabled:Boolean(key),encode,decode}
}
