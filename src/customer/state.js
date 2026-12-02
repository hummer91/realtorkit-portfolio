import {listingKey} from './message.js'

export const createState=()=>({route:{page:'today'},home:null,customers:[],complexes:[],customer:null,listings:null,listingSelection:createListingSelection(),propertyMarkets:{},query:'',status:'active',group:'',phoneEnabled:false,polishEnabled:false,callReturnId:null,consultHidden:false,todayFilter:'all',news:null,notice:'',loading:true,error:''})
export async function loadRoute(api,route,{query='',status='active',group=''}={}) {
  const home=await api('/api/customer/home')
  const {phone_enabled,polish_enabled}=await api('/api/customer/settings')
  const settings={phoneEnabled:phone_enabled===true,polishEnabled:polish_enabled===true}
  if(route.page==='today')return {home,...settings}
  if(route.page==='customers')return {home,...settings,...await api(`/api/customers?status=${encodeURIComponent(status)}&q=${encodeURIComponent(query)}${group?'&group='+encodeURIComponent(group):''}`)}
  const {complexes}=await api('/api/customer/complexes')
  if(route.page==='new')return {home,...settings,complexes,customer:null,listings:null,propertyMarkets:{},news:null,...await api('/api/customers?status=all')}
  const {customer}=await api(`/api/customers/${encodeURIComponent(route.id)}`)
  const listings=await api(`/api/customers/${encodeURIComponent(route.id)}/listings`)
  const news=await api(`/api/customer/news?customer_id=${encodeURIComponent(route.id)}`)
  const propertyMarkets={}
  for(const property of customer.properties||[]) {
    try{propertyMarkets[property.id]=await api(`/api/customers/${encodeURIComponent(route.id)}/properties/${encodeURIComponent(property.id)}/market`)}
    catch(error){if(error.status===401)throw error;propertyMarkets[property.id]={error:error.message}}
  }
  return {home,...settings,complexes,customer,listings,news,propertyMarkets,...await api('/api/customers?status=all')}
}

export function createListingSelection() {
  return {keys:new Set(),filter:'all',limitReached:false,removed:0,draft:null}
}

export function setListingPicked(selection,key,checked) {
  const {keys}=selection
  selection.limitReached=checked&&!keys.has(key)&&keys.size>=20
  if(selection.limitReached)return
  if(checked)keys.add(key)
  else keys.delete(key)
}

export const pickedListings=(result,selection)=>(result?.listings??[]).filter(row=>selection.keys.has(listingKey(row)))

export function reconcileListingSelection(selection,result) {
  const present=new Set(pickedListings(result,selection).map(listingKey))
  const removed=selection.keys.size-present.size
  if(removed) {
    selection.keys=present
    selection.limitReached=false
  }
  selection.removed=removed
  if(selection.filter!=='all'&&!result?.conditions?.some(condition=>condition.id===selection.filter))selection.filter='all'
  return removed
}
