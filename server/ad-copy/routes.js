import {Router} from 'express'
import {StoreError} from '../db.js'
import {adCopyFields,adCopyTextLength,buildTemplate,repairLabels} from '../../src/ad-copy/template.js'
import detailConfig from '../../config/ad-copy-detail.json' with {type:'json'}
import {adCopyOptions,similarListings} from './similar.js'
import {createAdCopyStore} from './store.js'
import {createAdCopyGeneration} from './generation.js'
import {deleteLineMemory,isExclusiveArea,isFloorRange,isLine,isLineDirection,normalizeLineDong} from './line-memory.js'
import {importLineTable} from './line-table.js'

const invalid=message=>{throw new StoreError('invalid_request',400,message)}
const tradeTypes=new Set(['A1','B1','B2'])
const balanceTypes=new Set(['none','until','after','negotiable'])
const optionDefinitions=new Map(detailConfig.options.map(option=>[option.id,option]))
const text=(value,max,label,{required=false}={})=>{
  if (value==null&&!required)return ''
  if (typeof value!=='string'||adCopyTextLength(value)>max)invalid(`${label} 값을 확인해 주세요.`)
  const cleaned=value.trim().replace(/\s+/g,' ')
  if (required&&!cleaned)invalid(`${label} 값을 입력해 주세요.`)
  return cleaned
}
function number(value,label,{optional=false,decimal=false,min=1,max=Number.MAX_SAFE_INTEGER}={}) {
  if (optional&&(value==null||value===''))return null
  const pattern=decimal?/^\d+(?:\.\d+)?$/:/^\d+$/
  if (!['string','number'].includes(typeof value)||!pattern.test(String(value)))invalid(`${label}에 숫자를 입력해 주세요.`)
  const parsed=Number(value)
  if (parsed<min||parsed>max||(!decimal&&!Number.isSafeInteger(parsed)))invalid(`${label} 값을 확인해 주세요.`)
  return parsed
}

function readDate(value,label) {
  const date=text(value,10,label,{required:true})
  const time=Date.parse(date)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(time)||new Date(time).toISOString().slice(0,10)!==date) {
    invalid(`${label}를 확인해 주세요.`)
  }
  return date
}

function readOptions(value) {
  if (value==null)return []
  if (!Array.isArray(value)||value.length>optionDefinitions.size)invalid('옵션 목록을 확인해 주세요.')
  const ids=new Set()
  return value.map(option=>{
    const definition=optionDefinitions.get(option?.id)
    if (!definition||ids.has(definition.id))invalid('옵션 목록을 확인해 주세요.')
    const {id,label,countLabel}=definition
    ids.add(id)
    if (countLabel)return {id,count:number(option.count,`${label} ${countLabel}`,{max:20})}
    if (option.count!=null)invalid(`${label} 옵션 값을 확인해 주세요.`)
    return {id}
  })
}

function readInput(store,raw) {
  if (!raw||typeof raw!=='object'||Array.isArray(raw))invalid('매물 정보를 입력해 주세요.')
  const complexNo=text(raw.complex_no,40,'단지')
  const complex=complexNo&&store.getComplexes().find(item=>item.kind==='complex'&&item.complex_no===complexNo)
  if (complexNo&&!complex)invalid('수집 중인 아파트를 선택하거나 단지 이름을 직접 입력해 주세요.')
  const dong=normalizeLineDong(text(raw.dong,30,'동',{required:true}))
  const unit=text(raw.unit,4,'호수',{required:true})
  if (!dong||!/^\d{1,4}$/.test(unit))invalid('동과 1~4자리 숫자 호수를 입력해 주세요.')
  const floor=number(raw.floor,'층')
  const totalFloors=number(raw.total_floors,'총 층수')
  if (floor>totalFloors)invalid('층은 총 층수 이하여야 합니다.')
  if (!tradeTypes.has(raw.trade_type))invalid('거래 유형을 선택해 주세요.')
  const direction=text(raw.direction,12,'향')
  if (!isLineDirection(direction))invalid('향을 선택해 주세요.')
  const repair=text(raw.repair,12,'수리 상태')
  if (repair&&!Object.hasOwn(repairLabels,repair))invalid('수리 상태를 선택해 주세요.')
  const moveIn=text(raw.move_in,12,'입주 가능 시기')
  if (moveIn&&!['now','negotiable','date'].includes(moveIn))invalid('입주 가능 시기를 선택해 주세요.')
  const date=moveIn==='date'?readDate(raw.move_in_date,'입주 날짜'):''
  const balance=text(raw.balance,10,'잔금 조건')||'none'
  if (!balanceTypes.has(balance))invalid('잔금 조건을 선택해 주세요.')
  const balanceDate=balance==='until'||balance==='after'?readDate(raw.balance_date,'잔금 날짜'):''
  if (!balanceDate&&raw.balance_date!=null&&raw.balance_date!=='')invalid('잔금 조건과 날짜를 확인해 주세요.')
  const trade=raw.trade_type
  return {
    complex_no:complex?complex.complex_no:null,complex_name:complex?complex.name:text(raw.complex_name,100,'단지 이름',{required:true}),
    dong,unit,floor,total_floors:totalFloors,exclusive_m2:number(raw.exclusive_m2,'전용면적',{decimal:true,min:Number.MIN_VALUE}),
    area_name:text(raw.area_name,40,'평형 이름'),supply_pyeong:number(raw.supply_pyeong,'공급 평수',{optional:true}),trade_type:trade,
    price:trade==='A1'?number(raw.price,'매매가'):null,
    deposit:trade!=='A1'?number(raw.deposit,'보증금',{min:trade==='B2'?0:1}):null,
    rent:trade==='B2'?number(raw.rent,'월세'):null,
    direction,repair,move_in:moveIn,move_in_date:date,exact_floor:raw.exact_floor===true,
    type:text(raw.type,12,'타입'),headline:text(raw.headline,10,'꾸밈말'),options:readOptions(raw.options),
    other_options:text(raw.other_options,60,'기타 옵션'),balance,balance_date:balanceDate,memo:text(raw.memo,100,'특이사항'),
  }
}

function readLineIdentity(input,remember) {
  if (remember!==undefined&&typeof remember!=='boolean')invalid('라인 기억 선택을 확인해 주세요.')
  if (!remember||!input.complex_no||input.unit.length<3)return null
  const floor=Number(input.unit.slice(0,-2))
  if (!isFloorRange(floor,floor)||!isExclusiveArea(input.exclusive_m2))invalid('라인의 층과 전용면적을 확인해 주세요.')
  return {line:input.unit.slice(-2),floor}
}

function readLineKey(store,raw) {
  const complex_no=text(raw?.complex_no,40,'단지',{required:true})
  const dong=typeof raw?.dong==='string'?raw.dong.trim().replace(/\s+/g,' '):''
  const {line,floor_from,floor_to}=raw
  if (!store.getComplexes().some(complex=>complex.kind==='complex'&&complex.complex_no===complex_no)) {
    invalid('수집 중인 아파트를 선택해 주세요.')
  }
  if (!normalizeLineDong(dong)||!isLine(line)||!isFloorRange(floor_from,floor_to))invalid('동, 라인과 층범위를 확인해 주세요.')
  return {complex_no,dong,line,floor_from,floor_to}
}

function readReferences(store,input,keys,snapshotId) {
  if (keys===undefined)return []
  if (!Array.isArray(keys)||keys.length>5||keys.some(key=>typeof key!=='string'||!key||key.length>256)||new Set(keys).size!==keys.length) {
    invalid('참고 매물은 서로 다른 5개까지 선택할 수 있습니다.')
  }
  if (!keys.length)return []
  const {same_dong,other_dong,snapshot}=similarListings(store,input)
  const changed=()=>new StoreError('references_changed',409,'참고 매물이 바뀌었습니다. 유사 매물을 다시 불러와 주세요.')
  if (!snapshot||snapshot.id!==snapshotId)throw changed()
  const rows=new Map([...same_dong,...other_dong].map(row=>[row.group_key,row]))
  return keys.map(key=>{
    const row=rows.get(key)
    if (!row?.descriptions.length)throw changed()
    return {snapshot_id:snapshot.id,group_key:key,descriptions:row.descriptions}
  })
}

function readFields(fields) {
  if (!fields||typeof fields!=='object'||Array.isArray(fields)||Object.keys(fields).length!==adCopyFields.length)invalid('복사할 칸을 확인해 주세요.')
  return Object.fromEntries(adCopyFields.map(({id,label,maxChars,storageMaxChars,kind})=>{
    const value=fields[id]
    const limit=maxChars??storageMaxChars
    if (typeof value!=='string'||adCopyTextLength(value)>limit||(kind==='line'&&/[\r\n\u2028\u2029]/.test(value))) {
      invalid(`${label}은 ${limit}자까지 입력할 수 있습니다.`)
    }
    return [id,value]
  }))
}

export function adCopyRoutes({store,auth,requireStore,now=()=>new Date(),signal}) {
  const router=Router()
  const records=store?createAdCopyStore(store.db,now):null
  const generation=records?createAdCopyGeneration(records,{now,signal}):null
  router.use(auth.requireSession,requireStore)
  router.get('/options',(req,res)=>res.json(adCopyOptions(store,text(req.query.complex_no,40,'단지'),now)))
  router.get('/similar',(req,res)=>{
    const {complex_no,dong,floor,total_floors,exclusive_m2,trade_type}=req.query
    res.json(similarListings(store,{
      complex_no:text(complex_no,40,'단지'),dong:text(dong,30,'동'),
      floor:number(floor,'층',{optional:true}),total_floors:number(total_floors,'총 층수',{optional:true}),
      exclusive_m2:number(exclusive_m2,'전용면적',{optional:true,decimal:true,min:Number.MIN_VALUE}),
      trade_type:text(trade_type,2,'거래 유형'),
    }))
  })
  router.post('/requests',auth.sameOrigin,async(req,res)=>{
    const input=readInput(store,req.body?.input)
    const references=readReferences(store,input,req.body.references,req.body.reference_snapshot_id)
    const identity=readLineIdentity(input,req.body.remember_line)
    const requestDate=now()
    const template=buildTemplate(input,requestDate)
    const result=records.create(input,references,template,identity,requestDate)
    const llm=await generation.start(result.request_id,input,template,references,req.body.llm===true)
    res.status(201).json({...result,llm})
  })
  router.delete('/line-memory',auth.sameOrigin,(req,res)=>{
    const key=readLineKey(store,req.body)
    if (!deleteLineMemory(store.db,key))throw new StoreError('not_found',404,'기억한 라인을 찾지 못했습니다.')
    res.sendStatus(204)
  })
  router.post('/line-memory/import',auth.sameOrigin,(req,res)=>{
    res.json(importLineTable(store,req.body??{},now))
  })
  router.get('/requests/:id',(req,res)=>{
    const request=generation.request(req.params.id)
    if (!request)throw new StoreError('not_found',404,'문구 요청을 찾지 못했습니다.')
    res.json(request)
  })
  router.post('/requests/:id/copy',auth.sameOrigin,(req,res)=>{
    const candidateId=text(req.body?.candidate_id,64,'후보',{required:true})
    const copiedAt=records.recordCopy(req.params.id,candidateId,readFields(req.body?.fields))
    if (!copiedAt)throw new StoreError('not_found',404,'복사할 후보를 찾지 못했습니다.')
    res.json({copied_at:copiedAt})
  })
  router.get('/stats',(req,res)=>{
    const days=number(req.query.days,'조회 기간',{optional:true})??90
    if (days>36500)invalid('조회 기간은 36500일 이하여야 합니다.')
    res.json(records.stats(days))
  })
  return router
}
