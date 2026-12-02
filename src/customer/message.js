import {money,trades} from '../listings.js'

export function priceText(row) {
  return row.trade_type==='B2'? `보증금 ${money(row.deposit)} · 월세 ${money(row.rent)}` : money(row.trade_type==='B1'?row.deposit:row.price)
}

export function safeLink(url) {
  try {
    const parsed=new URL(url)
    return parsed.protocol==='https:'&&['new.land.naver.com','fin.land.naver.com'].includes(parsed.hostname)?parsed.href:null
  } catch {
    return null
  }
}

export const listingKey=row=>JSON.stringify([row.complex_no,row.group_key])

export function listingFacts(row) {
  const dong=String(row.dong??'').trim(),floor=String(row.floor??'').trim()
  const exclusive=row.exclusive_m2||row.exclusive_key
  const supply=row.supply_pyeong
  return {
    complex:row.complex_name,
    dong:dong?dong+(dong.endsWith('동')?'':'동'):'동 정보 없음',
    floor:floor?floor+'층':'층 정보 없음',
    trade:trades[row.trade_type]||'',
    price:[...new Set((row.registrations??[row]).map(priceText))].join(' / '),
    area:`${exclusive?`전용 ${exclusive}㎡`:'전용 정보 없음'} · ${supply==null||supply===''?'공급 정보 없음':`공급 ${supply}평`}`,
    link:safeLink(row.naver_url),
  }
}

function groupListings(rows) {
  const complexes=new Map()
  for(const row of rows) {
    const key=row.complex_no??row.complex_name
    if(!complexes.has(key))complexes.set(key,[])
    complexes.get(key).push(row)
  }
  return [...complexes.values()]
}

export function buildMessage(rows,{links=false}={}) {
  let number=0
  const groups=groupListings(rows).map(group=>{
    const lines=[`[${group[0].complex_name}]`]
    for(const row of group) {
      const {dong,floor,trade,price,area,link}=listingFacts(row)
      lines.push(`${++number}. ${dong} · ${floor} · ${trade} ${price} · ${area}`)
      if(links&&link)lines.push('   '+link)
    }
    return lines.join('\n')
  })
  return [
    `안녕하세요. 찾으시는 조건에 맞는 매물 ${rows.length}개 보내 드려요.`,
    ...groups,
    '보고 싶은 매물 번호를 알려 주시면 방문 일정을 잡아 드릴게요.',
  ].join('\n\n')
}

export async function recordSelectedListings(rows,request,onProgress=()=>{}) {
  const results=[]
  for(const row of groupListings(rows).flat()) {
    onProgress(results.length+1)
    const {job_id,complex_no,group_key}=row
    const {complex,dong,floor}=listingFacts(row)
    const label=`${complex} ${dong} · ${floor}`
    try {
      const {created}=await request({job_id,complex_no,group_key})
      results.push({label,ok:true,text:created===false?'오늘 이미 기록돼 있어요':'기록함'})
    } catch(error) {
      if(error.status===401)return {results,unauthorized:error}
      const text=error.status?error.message:'연결이 끊겨 기록하지 못했어요.'
      results.push({label,ok:false,text})
    }
  }
  return {results,unauthorized:null}
}
