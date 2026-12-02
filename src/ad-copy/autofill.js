import {adCopyTextLength,floorFromUnit,normalizeDong} from './template.js'

export function unitLine(unit) {
  const floor=floorFromUnit(unit)
  return floor===null?null:{floor,line:unit.slice(-2)}
}

export const areaKey=area=>area?JSON.stringify([Number(area.exclusive_m2),area.area_name??'']):''

function findMemory(rows,dong,identity) {
  if (!dong||!identity)return null
  const {line,floor}=identity
  const candidates=rows.filter(row=>row.dong===dong&&row.line===line)
  return candidates.find(row=>row.floor_from>0&&floor>=row.floor_from&&floor<=row.floor_to)
    ??candidates.find(row=>row.floor_from===0&&row.floor_to===0)??null
}

function sharedCharacters(type,name) {
  const letters=(name??'').toUpperCase().match(/[\p{L}\p{N}]/gu)??[]
  let score=0
  for (const character of type.toUpperCase()) {
    const index=letters.indexOf(character)
    if (index===-1)continue
    letters.splice(index,1)
    score++
  }
  return score
}

function matchArea(memory,areas) {
  if (memory.source==='confirmed') {
    const exact=areas.find(area=>areaKey(area)===areaKey(memory))
    if (exact)return exact
  }
  const type=memory.type_name||memory.area_name||''
  const matches=areas.filter(area=>Math.abs(area.exclusive_m2-memory.exclusive_m2)<=0.05+1e-9)
    .map(area=>({area,score:sharedCharacters(type,area.area_name)}))
  matches.sort((a,b)=>b.score-a.score||(b.area.listing_count??0)-(a.area.listing_count??0))
  return matches[0]?.area
    ??{exclusive_m2:memory.exclusive_m2,area_name:memory.area_name||memory.type_name||''}
}

function suggestArea(memory,areas,dongAreas,dong) {
  if (memory?.exclusive_m2>0)return {value:matchArea(memory,areas),source:memory.source}
  if (dongAreas.length===1)return {value:dongAreas[0],source:'automatic'}
  return {value:null,reason:dongAreas.length?'multiple':dong?'no-data':null}
}

function suggestDirection(memory,area,dongAreas,dong) {
  if (memory?.direction)return {value:memory.direction,source:memory.source}
  if (!dong||!area?.exclusive_m2)return {value:''}
  const match=dongAreas.find(candidate=>areaKey(candidate)===areaKey(area))
  const ranked=Object.entries(match?.direction_counts??{}).filter(([,votes])=>votes>0).sort((a,b)=>b[1]-a[1])
  if (!ranked.length)return {value:'',reason:'no-data'}
  const [[value,votes],second]=ranked
  if (second?.[1]===votes)return {value:'',reason:'tie'}
  return {value,source:'estimate',listingCount:match.listing_count,votes}
}

export function resolveAutofill({options,dong,unit,edits={},dongChanged=false,offerFields=[]}) {
  const normalizedDong=normalizeDong(dong.replace(/\s+/g,' '))
  const dongAreas=Object.hasOwn(options.dong_areas??{},normalizedDong)?options.dong_areas[normalizedDong]:[]
  const memory=findMemory(options.line_memory??[],normalizedDong,unitLine(unit))
  const suggestedArea=suggestArea(memory,options.areas,dongAreas,normalizedDong)
  const overrides=dongChanged?{}:edits
  const area=Object.hasOwn(overrides,'area')?{value:overrides.area}:suggestedArea
  const suggestedDirection=suggestDirection(memory,area.value,dongAreas,normalizedDong)
  const direction=Object.hasOwn(overrides,'direction')?{value:overrides.direction}:suggestedDirection
  const size=Number(area.value?.exclusive_m2)
  const longMemoryType=adCopyTextLength(memory?.type_name??'')>12
  const suggestedType=memory?.type_name&&!longMemoryType
    ?{value:memory.type_name,source:memory.source}
    :{
      value:Number.isFinite(size)&&size>0?String(Math.trunc(size)):'',
      ...(longMemoryType?{reason:'long-memory-type'}:{}),
    }
  const type=Object.hasOwn(overrides,'type')?{value:overrides.type}:suggestedType

  const offer={}
  if (!dongChanged&&memory) {
    if (offerFields.includes('area')&&memory.exclusive_m2>0&&areaKey(area.value)!==areaKey(suggestedArea.value))offer.area=suggestedArea.value
    if (offerFields.includes('direction')&&memory.direction&&direction.value!==memory.direction)offer.direction=memory.direction
    if (offerFields.includes('type')&&suggestedType.source&&type.value!==suggestedType.value)offer.type=suggestedType.value
  }
  return {area,direction,type,memory,offer:Object.keys(offer).length?offer:null,dongAreas}
}
