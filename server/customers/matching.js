export const isCustomerTrade=tradeType=>['A1','B1','B2'].includes(tradeType)

// A condition's complexes: the saved list, or the single complex_no for shapes
// without one (a property used as a condition, rows written before v3).
export const conditionComplexNos=condition=>Array.isArray(condition.complex_nos)&&condition.complex_nos.length?condition.complex_nos:[condition.complex_no]

export function decodeCondition(row) {
  const list=JSON.parse(row.complex_nos??'[]')
  // Code from before v3 writes only complex_no (default '[]') and edits only
  // complex_no, so after a rollback its single complex is the truth.
  return {...row,exclusive_keys:JSON.parse(row.exclusive_keys),complex_nos:list.length&&list[0]===row.complex_no?list:[row.complex_no]}
}

export function matchesCondition(row,condition) {
  if(!conditionComplexNos(condition).includes(row.complex_no) || row.trade_type!==condition.trade_type)return false
  if(condition.exclusive_keys?.length && !condition.exclusive_keys.includes(row.exclusive_key))return false
  // An area range leaves out rows of unknown area, like the area chips do.
  const area=row.exclusive_key,min=condition.area_min??null,max=condition.area_max??null
  if((min!==null||max!==null) && !Number.isFinite(area))return false
  if((min!==null&&area<min) || (max!==null&&area>max))return false
  const fields=row.trade_type==='A1'?['price']:row.trade_type==='B1'?['deposit']:['deposit','rent']
  return fields.every(field=>(condition[`${field}_min`]==null || row[field]>=condition[`${field}_min`]) &&
    (condition[`${field}_max`]==null || row[field]<=condition[`${field}_max`]))
}
export function compareListingPrices(a,b) {
  const fields=a.trade_type==='A1'?['price']:a.trade_type==='B1'?['deposit']:['deposit','rent']
  for(const field of fields)if(a[field]!==b[field])return a[field]-b[field]
  return String(a.article_no).localeCompare(String(b.article_no))
}
