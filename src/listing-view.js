import {areaModes} from './listing-values.js'
const key='realtorkit.listing-view'
const defaults=()=>({tradeTypes:['A1','B1','B2','other'],sort:'price',groupByArea:true,areaMode:'exclusive',allView:'complex'})
export function readListingView(storage){
  const fallback=defaults()
  try{
    const value=JSON.parse(storage.getItem(key))
    if(!value||Array.isArray(value)||typeof value!=='object'||![1,2].includes(value.v))return fallback
    const allowed=value.v===1?fallback.tradeTypes.slice(0,3):fallback.tradeTypes
    const tradeTypes=Array.isArray(value.tradeTypes)&&value.tradeTypes.every(t=>allowed.includes(t))?[...new Set(value.tradeTypes)]:[...fallback.tradeTypes]
    if(value.v===1&&allowed.every(t=>tradeTypes.includes(t))&&!tradeTypes.includes('other'))tradeTypes.push('other')
    return {
      tradeTypes,
      sort:['price','recent'].includes(value.sort)?value.sort:fallback.sort,
      groupByArea:typeof value.groupByArea==='boolean'?value.groupByArea:fallback.groupByArea,
      areaMode:Object.hasOwn(areaModes,value.areaMode)?value.areaMode:fallback.areaMode,
      allView:['complex','merged'].includes(value.allView)?value.allView:fallback.allView
    }
  }catch{return fallback}
}
export function saveListingView(storage,{tradeTypes,sort,groupByArea,areaMode,allView}){
  try{storage.setItem(key,JSON.stringify({v:2,tradeTypes,sort,groupByArea,areaMode,allView}))}catch{}
}
