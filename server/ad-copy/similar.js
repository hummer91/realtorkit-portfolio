import {latestUsableSnapshot} from '../read-model.js'
import {directionLabel,directions} from '../parse/directions.js'
import {floorBand,normalizeDong} from '../../src/ad-copy/template.js'
import {listLineMemory} from './line-memory.js'

const limit=30
const histories=new WeakMap()
const directionChoices=new Set(directions.values())
const notices={
  uncollected:'수집하지 않는 단지라 비슷한 매물을 보여 줄 수 없습니다. 단지 관리에서 추가하면 다음 갱신부터 보입니다.',
  no_snapshot:'아직 수집한 매물이 없습니다.',
  no_matches:'같은 동·같은 평형 매물이 없습니다.',
}

function readTarget(store,complex,read) {
  if (!complex)return read(null,[])
  return store.db.transaction(()=>{
    const snapshot=latestUsableSnapshot(store,complex.complex_no)??null
    const rows=snapshot?store.db.prepare(`SELECT group_key,dong,floor,direction,exclusive_m2,naver_area_name,supply_m2,
      trade_type,price,deposit,rent,description,confirmed_at FROM listings WHERE job_id=? AND complex_no=? ORDER BY rowid`)
      .all(snapshot.id,complex.complex_no):[]
    return read(snapshot,rows)
  })()
}

const apartmentComplexes=store=>store.getComplexes().filter(complex=>complex.kind==='complex')
const supplyPyeong=row=>row.supply_m2>0?Math.floor(row.supply_m2/3.305785)||null:null

function floorInfo(value) {
  const match=/^\s*(\d+|저|중|고)\s*\/\s*(\d+)\s*$/.exec(value??'')
  if (!match)return {band:null,total:null}
  const [,floor,rawTotal]=match
  const total=Number(rawTotal)||null
  return {band:['저','중','고'].includes(floor)?floor:floorBand(Number(floor),total),total}
}

const areaKey=row=>JSON.stringify([row.exclusive_m2,row.naver_area_name||''])
const compareAreas=(a,b)=>a.exclusive_m2-b.exclusive_m2||a.area_name.localeCompare(b.area_name,'ko')

function root(article) {
  while (article.parent!==article) {
    article.parent=article.parent.parent
    article=article.parent
  }
  return article
}

function link(first,second) {
  const a=root(first),b=root(second)
  if (a===b)return
  if (a.size<b.size) {
    a.parent=b
    b.size+=a.size
  } else {
    b.parent=a
    a.size+=b.size
  }
}

function majority(votes) {
  const ordered=[...votes].sort((a,b)=>b[1]-a[1])
  return ordered.length&&ordered[0][1]!==ordered[1]?.[1]?ordered[0][0]:null
}

const addCount=(counts,key)=>counts.set(key,(counts.get(key)??0)+1)

function countHomes(articles,areas) {
  const homes=new Map()
  for (const article of articles.values()) {
    const key=root(article)
    if (!homes.has(key))homes.set(key,{candidate:null,votes:new Map()})
    const home=homes.get(key)
    const candidate=article.candidate
    if (candidate&&(!home.candidate||(candidate.dong&&!home.candidate.dong)||
      (Boolean(candidate.dong)===Boolean(home.candidate.dong)&&candidate.order<home.candidate.order)))home.candidate=candidate
    if (article.direction)addCount(home.votes,article.direction)
  }

  const byDong=new Map()
  for (const {candidate,votes} of homes.values()) {
    if (!candidate)continue
    const {dong,key}=candidate
    areas.get(key).listing_count++
    if (!dong)continue
    if (!byDong.has(dong))byDong.set(dong,new Map())
    const options=byDong.get(dong)
    if (!options.has(key))options.set(key,{listing_count:0,direction_counts:{}})
    const option=options.get(key)
    option.listing_count++
    const direction=majority(votes)
    if (direction)option.direction_counts[direction]=(option.direction_counts[direction]??0)+1
  }
  return Object.fromEntries([...byDong].map(([dong,options])=>[dong,[...options].map(([key,counts])=>{
    const {exclusive_m2,area_name,supply_pyeong}=areas.get(key)
    return {exclusive_m2,area_name,supply_pyeong,...counts}
  }).sort((a,b)=>b.listing_count-a.listing_count||compareAreas(a,b))]))
}

function readHistory(store,complexNo,now) {
  const cutoff=new Date(now().getTime()-90*86400000).toISOString()
  const snapshots=store.db.prepare(`SELECT j.id,j.created_at,j.finished_at,c.status
    FROM job_complexes c JOIN jobs j ON j.id=c.job_id
    WHERE c.complex_no=? AND (c.status='ok' OR (c.status='partial' AND c.received_count>0))
      AND julianday(coalesce(j.finished_at,j.created_at))>=julianday(?)
    ORDER BY j.rowid DESC`).all(complexNo,cutoff)
  // Usable rounds are committed together with their listings. Cache the historical
  // aggregate until a round appears or leaves the range. Read memory independently.
  const version=JSON.stringify(snapshots)
  if (!histories.has(store.db))histories.set(store.db,new Map())
  const cache=histories.get(store.db)
  const cached=cache.get(complexNo)
  if (cached?.version===version)return cached.data
  const listings=store.db.prepare(`SELECT article_no,group_key,dong,floor,exclusive_m2,naver_area_name,supply_m2,direction
    FROM listings WHERE job_id=? AND complex_no=? ORDER BY rowid`)
  const dongs=new Map(),areas=new Map(),articles=new Map()
  let order=0
  for (const snapshot of snapshots) {
    const groups=new Map()
    for (const row of listings.iterate(snapshot.id,complexNo)) {
      order++
      const dong=normalizeDong(row.dong)
      const {total}=floorInfo(row.floor)
      if (dong)dongs.set(dong,Math.max(dongs.get(dong)??0,total??0))
      // Each article keeps its newest direction, regardless of how many rounds carried it.
      if (!articles.has(row.article_no)) {
        const label=directionLabel(row.direction)
        const article={parent:null,size:1,candidate:null,direction:directionChoices.has(label)?label:null}
        article.parent=article
        articles.set(row.article_no,article)
      }
      const article=articles.get(row.article_no)
      if (row.group_key) {
        if (groups.has(row.group_key))link(article,groups.get(row.group_key))
        else groups.set(row.group_key,article)
      }
      if (!(row.exclusive_m2>0))continue
      const key=areaKey(row)
      const supply=supplyPyeong(row)
      if (!areas.has(key))areas.set(key,{exclusive_m2:row.exclusive_m2,area_name:row.naver_area_name||'',
        supply_pyeong:supply,listing_count:0})
      else if (!areas.get(key).supply_pyeong)areas.get(key).supply_pyeong=supply
      if (!article.candidate||(!article.candidate.dong&&dong))article.candidate={dong,key,order}
    }
  }
  const dong_areas=countHomes(articles,areas)
  const data={snapshot:snapshots[0]??null,
    dongs:[...dongs].map(([dong,total])=>({dong,total_floors:total||null})).sort((a,b)=>a.dong.localeCompare(b.dong,'ko',{numeric:true})),
    areas:[...areas.values()].sort(compareAreas),dong_areas}
  cache.set(complexNo,{version,data})
  return data
}

export function adCopyOptions(store,complexNo,now=()=>new Date()) {
  return store.db.transaction(()=>{
    const complexes=apartmentComplexes(store)
    const complex=complexes.find(item=>item.complex_no===complexNo)??null
    const data=complex?readHistory(store,complexNo,now):{snapshot:null,dongs:[],areas:[],dong_areas:{}}
    const line_memory=complex?listLineMemory(store.db,complexNo):[]
    return {complexes,complex,...data,line_memory}
  })()
}

const recent=(a,b)=>(b.confirmed_at??'').localeCompare(a.confirmed_at??'')
const relevantPrice=row=>{
  const {trade_type,price,deposit,rent}=row
  if (trade_type==='A1')return {trade_type,price}
  if (trade_type==='B1')return {trade_type,deposit}
  if (trade_type==='B2')return {trade_type,deposit,rent}
  return {trade_type,price,deposit,rent}
}

function groupRow(registrations,inputBand,dong,trade,area) {
  const matching=row=>floorInfo(row.floor).band===inputBand
  const ordered=registrations.toSorted(recent)
  const [row]=ordered.filter(item=>normalizeDong(item.dong)&&item.exclusive_m2>0&&Math.abs(item.exclusive_m2-area)<=1+1e-9)
    .sort((a,b)=>Number(normalizeDong(b.dong)===dong)-Number(normalizeDong(a.dong)===dong)||
      Number(Boolean(inputBand)&&matching(b))-Number(Boolean(inputBand)&&matching(a)))
  if (!row)return null
  const savedDirection=row.direction?directionLabel(row.direction):null
  const band=floorInfo(row.floor).band
  return {
    group_key:row.group_key,dong:normalizeDong(row.dong),floor:row.floor,direction:savedDirection,
    can_use_direction:directionChoices.has(savedDirection),exclusive_m2:row.exclusive_m2,area_name:row.naver_area_name,
    same_dong:normalizeDong(row.dong)===dong,floor_match:inputBand&&band?band===inputBand:null,
    trade_match:ordered.some(item=>item.trade_type===trade),
    prices:[...new Map(ordered.map(item=>{const price=relevantPrice(item);return [JSON.stringify(price),price]})).values()],
    descriptions:[...new Set(ordered.map(item=>item.description?.trim()).filter(Boolean))].slice(0,3),
    confirmed_at:ordered[0].confirmed_at,
  }
}

export function similarListings(store,{complex_no,dong,floor,total_floors,exclusive_m2,trade_type}={}) {
  const complex=apartmentComplexes(store).find(item=>item.complex_no===complex_no)
  const inputBand=floorBand(Number(floor),Number(total_floors))
  const normalizedDong=normalizeDong(dong)
  return readTarget(store,complex,(snapshot,rows)=>{
    const grouped=new Map()
    for (const row of rows) {
      if (!grouped.has(row.group_key))grouped.set(row.group_key,[])
      grouped.get(row.group_key).push(row)
    }
    const sorted=exclusive_m2>0&&normalizedDong?[...grouped.values()].map(items=>groupRow(items,inputBand,normalizedDong,trade_type,exclusive_m2))
      .filter(Boolean).sort((a,b)=>Number(b.floor_match===true)-Number(a.floor_match===true)||Number(b.trade_match)-Number(a.trade_match)||recent(a,b)):[]
    const same=sorted.filter(row=>row.same_dong),other=sorted.filter(row=>!row.same_dong)
    const state=!complex?'uncollected':!snapshot?'no_snapshot':same.length?'ok':'no_matches'
    return {snapshot,state,notice:notices[state]??'',same_dong:same.slice(0,limit),other_dong:other.slice(0,limit),
      same_dong_count:same.length,other_dong_count:other.length}
  })
}
