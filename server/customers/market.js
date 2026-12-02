import {StoreError} from '../db.js'
import {matchesCondition,compareListingPrices} from './matching.js'
import {createCustomerListings} from './listings.js'

const priceFields=trade=>trade==='A1'?['price']:trade==='B1'?['deposit']:['deposit','rent']

export function createCustomerMarket(customers,listings=createCustomerListings(customers)) {
  function current(id,pid) {
    customers.getCustomer(id)
    const property=customers.getProperties(id).find(p=>p.id===pid)
    if(!property)throw new StoreError('not_found',404,'고객 또는 내놓은 집을 찾을 수 없습니다.')
    const condition={id:property.id,complex_no:property.complex_no,trade_type:property.trade_type,
      exclusive_keys:property.exclusive_key===null?[]:[property.exclusive_key]}
    const view=listings.forConditions([condition]),state=view.conditions[0],fields=priceFields(property.trade_type)
    const asking_price_missing=fields.some(field=>property[field]===null)
    const prices=row=>row?Object.fromEntries(fields.map(field=>[field,row[field]])):null
    const matching_customers=[]
    for(const customer of customers.list({status:'active'})) {
      if(customer.id===id)continue
      const matched_conditions=customers.getConditions(customer.id).filter(condition=>{
        // A missing component is unknown, rather than a zero price. Keep the
        // remaining price bounds and the existing complex/trade/area matcher.
        const comparable={...condition}
        for(const field of fields)if(property[field]===null) {
          comparable[`${field}_min`]=null;comparable[`${field}_max`]=null
        }
        return matchesCondition(property,comparable)
      })
      if(matched_conditions.length)matching_customers.push({id:customer.id,alias:customer.alias,kind:customer.kind,status:customer.status,
        next_contact_date:customer.next_contact_date,phone:customer.phone,phone_status:customer.phone_status,matched_conditions})
    }
    return {property,status:state.status,message:state.message,complex:state.complex,snapshot:state.snapshot,latest_attempt:state.latest_attempt,
      saved_at:state.snapshot?.finished_at??state.snapshot?.created_at??null,
      area_scope:property.exclusive_key===null?'all_areas':'selected_area',listings:view.listings,
      summary:{count:view.listings.length,min:prices(view.listings[0]),max:prices(view.listings.at(-1)),
        // The article number breaks display-order ties, but must not make an
        // equal price count as cheaper than the owner's asking price.
        asking_rank:asking_price_missing||!view.listings.length?null:1+view.listings.filter(row=>compareListingPrices(row,{...property,article_no:row.article_no})<0).length},
      asking_price_missing,asking_price_message:asking_price_missing?'희망가 없음':null,matching_customers}
  }
  return {current}
}
