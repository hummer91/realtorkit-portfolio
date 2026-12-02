// Keep the selected area meaning even when that value was not supplied.
export const areaModes={exclusive:'전용',naver:'네이버 표시',land:'대지',floor:'연면적'}
export const isRedevelopment=value=>value?.kind==='redevelopment'||String(value?.complex_no||'').startsWith('redevelopment:')
export const complexLabel=complex=>`${complex.name}${isRedevelopment(complex)?' · 재개발':''}`
export const knownNumber=value=>typeof value==='number'&&Number.isFinite(value)
export function compareNullable(a,b){
  const missingA=a===null||a===undefined||a==='',missingB=b===null||b===undefined||b===''
  if(missingA||missingB)return Number(missingA)-Number(missingB)
  return typeof a==='number'&&typeof b==='number'?a-b:String(a).localeCompare(String(b),'ko',{numeric:true})
}
export function areaValue(row,mode='exclusive'){
  if(mode==='naver')return row.naver_area_name||null
  const value=row[{exclusive:'exclusive_key',land:'land_m2',floor:'floor_m2'}[mode]]
  return knownNumber(value)&&value>0?value:null
}
export function areaLabel(row,mode='exclusive'){
  const value=areaValue(row,mode),label=mode==='naver'?'네이버':areaModes[mode]
  return `${label} ${value===null?'정보 없음':`${typeof value==='number'?value.toLocaleString('ko-KR',{maximumFractionDigits:10}):value}${mode==='naver'?'':'㎡'}`}`
}
export function redevelopmentAreas(row,mode='exclusive'){
  const value=(key,label)=>knownNumber(row[key])&&row[key]>0?`${label} ${row[key].toLocaleString('ko-KR',{maximumFractionDigits:10})}㎡`:`${label} 정보 없음`
  return [...new Set([areaLabel(row,mode),value('land_m2','대지'),value('floor_m2','연면적'),value('exclusive_m2','전용'),value('supply_m2','공급')])].join(' · ')
}

export const redevelopmentCollectionNotice=maxGroups=>`재개발은 거래유형별로 ${Number.isSafeInteger(maxGroups)&&maxGroups>0?`최대 ${maxGroups}묶음까지`:'설정된 한도까지'} 수집합니다.`
