import defaultFields from '../../config/ad-copy-fields.json' with {type:'json'}
import detailConfig from '../../config/ad-copy-detail.json' with {type:'json'}
import {money, trades} from '../listings.js'

export const templateVersion='ad-template-v2'
export const adCopyFields=defaultFields
export const repairLabels={basic:'기본',partial:'일부 수리',full:'올수리'}

const {sections,bullet,options:optionDefinitions,text}=detailConfig
const {maxChars:titleLimit}=adCopyFields.find(field=>field.id==='title')
const koreanYear=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric'})

export const normalizeDong=value=>String(value??'').trim().replace(/\s*동$/,'')
export const adCopyTextLength=value=>[...value].length
export const adCopyPhonePattern=/(?<!\d)(?:\+82[\s.-]*(?:\(0?\d{1,3}\)|0?\d{1,3})|\(0\d{1,3}\)|0\d{1,3})[\s.-]*\d{3,4}[\s.-]*\d{4}(?!\d)/gu
const emoji=/(?:[#*0-9]\uFE0F?\u20E3)|[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji_Modifier}\uFE0F\u200D]/gu
const withoutEmoji=value=>value.replace(emoji,'').trim()

export function redactAdCopyPrivateText(value,unit) {
  const cleaned=(value??'').replace(adCopyPhonePattern,'').replace(/(?<!\d)\d{1,4}\s*호(?!\d|재|선)/gu,'')
  if (!/^\d{1,4}$/.test(unit))return cleaned.trim()
  const bareUnit=new RegExp(`(?<![\\d.])(?<!\\d,)${unit}(?![\\d.A-Za-z]|,\\d|\\s*(?:동|층|평|㎡|만|억|년|월|일|대|곳|개|타입|형))`,'gu')
  return cleaned.replace(bareUnit,'').trim()
}

const fill=(pattern,values)=>pattern.replace(/\{(\w+)\}/g,(_,key)=>values[key])
const words=(...parts)=>parts.filter(Boolean).join(' ')
const fragments=(value='')=>value.split(',').map(part=>part.trim().replace(/\s+/g,' ')).filter(Boolean)
function numericInput(value) {
  if (typeof value==='string'&&value.trim())value=Number(value)
  return Number.isFinite(value)?value:null
}

export function floorFromUnit(unit) {
  return /^\d{3,4}$/.test(unit)?Math.floor(Number(unit)/100)||null:null
}

export function floorBand(floor,totalFloors) {
  if (!Number.isInteger(floor)||!Number.isInteger(totalFloors)||floor<1||floor>totalFloors)return null
  if (floor*3<=totalFloors)return '저'
  return floor*3>totalFloors*2?'고':'중'
}

export function typeLabel(type,area) {
  const size=numericInput(area)
  const label=withoutEmoji(type??'')||(size!=null?String(Math.trunc(size)):'')
  return label&&!/(?:타입|평|㎡|형)$/.test(label)?label+'타입':label
}

export function optionLabels(selected=[]) {
  const byId=new Map(selected.map(option=>[option.id,option]))
  return optionDefinitions.filter(definition=>byId.has(definition.id)).map(({id,summary,text})=>{
    const {count}=byId.get(id)
    return {id,summary:fill(summary,{count}),text:fill(text,{count})}
  })
}

function shortMoney(value) {
  const large=Math.floor(value/10000), small=value%10000
  const remainder=small&&small%1000===0?`${small/1000}천`:small.toLocaleString('ko-KR')
  return large?words(`${large}억`,small&&remainder):remainder
}

function shortPrice({trade_type,price,deposit,rent}) {
  if (trade_type==='B2') {
    return [deposit,rent].filter(value=>value!=null).map(shortMoney).join('/')
  }
  const value=trade_type==='A1'?price:deposit
  return value==null?'':shortMoney(value)
}

function fullPrice({trade_type,price,deposit,rent}) {
  const line=(kind,value)=>value==null?'':fill(text.price[kind],{value:money(value)})
  if (trade_type==='B2')return [line('deposit',deposit),line('rent',rent)].filter(Boolean).join(' · ')
  if (trade_type==='A1'||trade_type==='B1')return line(trade_type,trade_type==='A1'?price:deposit)
  return ''
}

function dateLabel(date,requestDate) {
  if (!date)return ''
  const [year,month,day]=date.split('-').map(Number)
  const sameYear=requestDate&&koreanYear.formatToParts(requestDate).some(part=>part.type==='year'&&Number(part.value)===year)
  return words(!sameYear&&`${year}년`,`${month}월 ${day}일`)
}

function buildTitle({listing,dong,floor,high,headline,exactFloor}) {
  const compose=(showHigh,decoration)=>[
    words(showHigh&&'고층',decoration),listing,words(dong,(!showHigh||exactFloor)&&floor),
  ].filter(Boolean).join(' | ')
  const original=compose(high,headline)
  const tooLong=value=>adCopyTextLength(value)>titleLimit
  if (!tooLong(original))return {title:original,warnings:{}}
  let title=compose(high,'')
  if (tooLong(title))title=compose(false,'')
  const warning=tooLong(title)?'제목이 40자를 넘습니다. 제목을 줄여 주세요.':'제목을 40자에 맞추려고 머리말을 줄였습니다.'
  return {title,warnings:{title:warning}}
}

export function renderDetail(lines) {
  return Object.entries(sections).map(([section,{icon,title}])=>{
    const group=lines.filter(line=>line.section===section)
    if (!group.length)return ''
    if (section==='intro')return words(icon,group[0].text)
    return [words(icon,title),...group.map(line=>words(bullet,line.text))].join('\n')
  }).filter(Boolean).join('\n\n')
}

export function buildTemplate(input,requestDate) {
  const type=typeLabel(redactAdCopyPrivateText(input.type),input.exclusive_m2)
  const trade=Object.hasOwn(trades,input.trade_type)?trades[input.trade_type]:''
  const pricing={
    trade_type:input.trade_type,price:numericInput(input.price),deposit:numericInput(input.deposit),rent:numericInput(input.rent),
  }
  const listing=words(type,trade,trade&&shortPrice(pricing))
  const dongNumber=normalizeDong(withoutEmoji(redactAdCopyPrivateText(input.dong)))
  const dong=dongNumber&&`${dongNumber}동`
  const band=floorBand(input.floor,input.total_floors)
  const high=band==='고'
  const exactFloor=input.exact_floor&&Number.isInteger(input.floor)&&input.floor>0
  const floor=exactFloor?`${input.floor}층`:band&&`${band}층`
  const headline=withoutEmoji(redactAdCopyPrivateText(input.headline,input.unit))
  const {title,warnings}=buildTitle({listing,dong,floor,high,headline,exactFloor})
  let floorDetail=''
  if (exactFloor) {
    floorDetail=input.total_floors?fill(text.exactFloor,{total:input.total_floors,floor:input.floor}):floor
    if (high)floorDetail+=', '+text.preferredFloor
  } else if (band) {
    floorDetail=fill(text.floorBandTotal,{floor:high?text.preferredFloor:floor,total:input.total_floors})
  }
  const options=optionLabels(input.options)
  const other=fragments(redactAdCopyPrivateText(input.other_options,input.unit))
  const special=fragments(redactAdCopyPrivateText(input.memo,input.unit))
  const optionCount=options.length+other.length
  const firstOption=options[0]?.summary??other[0]
  const moveIn=dateLabel(input.move_in_date,requestDate)
  const balanceDate=dateLabel(input.balance_date,requestDate)
  const lines=[]
  const add=(id,section,value)=>{
    if (value)lines.push({id,section,text:value})
  }
  add('intro','intro',[listing,words(dong,floor)].filter(Boolean).join(' | '))
  add('floor','highlights',floorDetail&&words(dong,floorDetail))
  add('direction','highlights',input.direction&&fill(text.direction,{value:input.direction}))
  special.forEach((value,index)=>add(`special-${index+1}`,'highlights',value))
  add('option-highlights','highlights',optionCount>=2&&fill(text.optionHighlights,{first:firstOption}))
  add('repair','highlights',Object.hasOwn(text.repair,input.repair)&&text.repair[input.repair])
  add('price','highlights',fullPrice(pricing))
  options.forEach(option=>add(option.id,'options',option.text))
  other.forEach((value,index)=>add(`other-option-${index+1}`,'options',value))
  add('option-value','options',optionCount>=3&&text.optionValue)
  const moveInText=input.move_in==='date'?(moveIn&&fill(text.moveIn.date,{date:moveIn})):
    Object.hasOwn(text.moveIn,input.move_in)&&text.moveIn[input.move_in]
  add('move-in','contract',moveInText)
  add('balance','contract',input.balance==='negotiable'?text.balance.negotiable:
    balanceDate&&(input.balance==='until'||input.balance==='after')&&fill(text.balance[input.balance],{date:balanceDate}))
  add('balance-advice','contract',input.balance==='until'&&balanceDate&&text.balanceAdvice)
  add('consultation','contract',text.consultation)
  const description=words(type,trade)
  add('contact-listing','contact',description&&fill(text.listing,{listing:words(optionCount>=3&&text.manyOptions,description)}))
  add('inquiries','contact',text.inquiries)
  add('guidance','contact',text.guidance)
  return {version:templateVersion,fields:{title,detail:renderDetail(lines)},lines,warnings}
}
