import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { verifyPassword } from './password.js'

const lifetime=12*60*60*1000
const cookieName='rtk_session'
const fail=(res,status,code,message)=>res.status(status).json({error:{code,message}})
export function createSessionAuth(config={adminId:process.env.RTK_ADMIN_ID,passwordHash:process.env.RTK_ADMIN_PASSWORD_HASH,sessionSecret:process.env.RTK_SESSION_SECRET}) {
  const sessions=new Map(), attempts=new Map()
  const configured=Boolean(config.adminId && /^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/.test(config.passwordHash||'') && config.sessionSecret?.length>=32)
  const sign=id=>createHmac('sha256',config.sessionSecret).update(id).digest('base64url')
  const clean=()=>{const now=Date.now();for(const [key,expires] of sessions)if(expires<=now)sessions.delete(key);for(const [key,a] of attempts)if(a.until<=now)attempts.delete(key)}
  function read(req) {
    clean()
    if(!configured)return null
    const value=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='))?.slice(cookieName.length+1)
    const match=/^([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(value||'')
    if(!match || !sessions.has(match[1]))return null
    return timingSafeEqual(Buffer.from(match[2]),Buffer.from(sign(match[1])))?match[1]:null
  }
  const requireSession=(req,res,next)=>read(req)?next():fail(res,401,'login_required','로그인이 필요합니다')
  function sameOrigin(req,res,next) {
    const origin=req.get('origin')
    if(req.get('sec-fetch-site')==='cross-site')return fail(res,403,'invalid_origin','다른 사이트의 요청은 허용하지 않습니다')
    if(origin){try{if(new URL(origin).host!==req.get('host'))return fail(res,403,'invalid_origin','다른 사이트의 요청은 허용하지 않습니다')}catch{return fail(res,403,'invalid_origin','잘못된 요청 주소입니다')}}
    next()
  }
  function login(req,res) {
    clean()
    if(!configured)return fail(res,503,'auth_unavailable','로그인 설정이 필요합니다')
    const key=req.ip, now=Date.now(), previous=attempts.get(key)
    if(previous?.count>=5){res.set('Retry-After',String(Math.ceil((previous.until-now)/1000)));return fail(res,429,'login_limited','로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요')}
    const {id,password}=req.body||{}
    const valid=typeof id==='string' && typeof password==='string' && password.length<=1024 && verifyPassword(password,config.passwordHash)
    if(!valid || id!==config.adminId){attempts.set(key,{count:(previous?.count||0)+1,until:previous?.until||now+15*60*1000});return fail(res,401,'invalid_credentials','아이디 또는 비밀번호를 확인해 주세요')}
    attempts.delete(key)
    const old=read(req);if(old)sessions.delete(old)
    const token=randomBytes(32).toString('base64url');sessions.set(token,now+lifetime)
    res.set('Set-Cookie',`${cookieName}=${token}.${sign(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${lifetime/1000}`)
    res.json({ok:true})
  }
  function logout(req,res){const id=read(req);if(id)sessions.delete(id);res.set('Set-Cookie',`${cookieName}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);res.json({ok:true})}
  return {requireSession,sameOrigin,login,logout,read}
}
