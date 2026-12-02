import {randomUUID} from 'node:crypto'
import {StoreError} from '../db.js'
import {complexListings} from '../read-model.js'
import {invalid,objectInput,text,rejectRedevelopment} from './validation.js'

const priceFields=['price','deposit','rent']
const inputFields=['complex_no','trade_type','dong','floor','ho','exclusive_key',...priceFields,'note','status']
const missing=()=>{throw new StoreError('not_found',404,'고객 또는 내놓은 집을 찾을 수 없습니다.')}

export function createCustomerProperties({store,getCustomer,touch,timestamp}) {
  const {db}=store
  function list(id) {
    return db.prepare(`SELECT p.*,c.name AS complex_name,c.hidden_at FROM customer_properties p
      JOIN complexes c ON c.complex_no=p.complex_no WHERE p.customer_id=? ORDER BY p.rowid`).all(id).map(({hidden_at,...p})=>({...p,complex_hidden:hidden_at!==null}))
  }
  function validate(input,old=null) {
    objectInput(input,inputFields)
    const data={}
    for(const field of inputFields)if(old)data[field]=old[field]
    // A trade change keeps only old prices meaningful for the new trade.
    const trade=input.trade_type??old?.trade_type
    const allowed=trade==='A1'?['price']:trade==='B1'?['deposit']:['deposit','rent']
    for(const field of priceFields)if(!allowed.includes(field))delete data[field]
    Object.assign(data,input)
    rejectRedevelopment(data.complex_no)
    if(typeof data.complex_no!=='string'||!/^\d+$/.test(data.complex_no))invalid('단지를 골라 주세요.')
    if(!['A1','B1','B2'].includes(data.trade_type))invalid('거래 유형을 골라 주세요.')
    const complex=db.prepare('SELECT hidden_at FROM complexes WHERE complex_no=?').get(data.complex_no)
    if(!complex || (complex.hidden_at!==null&&data.complex_no!==old?.complex_no))invalid('현재 수집 대상으로 등록된 단지를 골라 주세요.')
    for(const field of ['dong','floor','ho'])data[field]=text(data[field],field==='dong'?'동':field==='floor'?'층':'호수',20)
    data.note=text(data.note,'집 메모',200)
    data.status=data.status===undefined?'active':data.status
    if(!['active','paused','closed'].includes(data.status))invalid('내놓은 집 상태가 올바르지 않습니다.')
    const area=data.exclusive_key??null
    if(area!==null&&(!Number.isSafeInteger(area)||area<=0))invalid('저장된 전용 면적을 골라 주세요.')
    if(area!==null&&!(old?.complex_no===data.complex_no&&old.exclusive_key===area)) {
      const saved=complexListings(store,data.complex_no,{includeHidden:true}).listings
      if(!saved.some(row=>row.exclusive_key===area))invalid('그 단지에 저장된 전용 면적을 골라 주세요.')
    }
    data.exclusive_key=area
    for(const field of priceFields) {
      if(Object.hasOwn(input,field)&&!allowed.includes(field))invalid('거래 유형에 없는 가격 칸입니다.')
      const value=data[field]??null
      if(value!==null&&(!Number.isSafeInteger(value)||value<0||value>10000000))invalid('가격은 0 이상 1,000억 이하의 만원 정수여야 합니다.')
      data[field]=value
    }
    return data
  }
  function add(id,input) {
    return db.transaction(()=>{
      getCustomer(id)
      const data=validate(input)
      if(db.prepare('SELECT count(*) n FROM customer_properties WHERE customer_id=?').get(id).n>=10)throw new StoreError('property_limit',409,'내놓은 집은 10채까지 등록할 수 있습니다.')
      const row={id:randomUUID(),customer_id:id,...data,created_at:timestamp(),updated_at:timestamp()},fields=Object.keys(row)
      db.prepare(`INSERT INTO customer_properties(${fields.join(',')}) VALUES (${fields.map(f=>'@'+f).join(',')})`).run(row)
      touch(id);return list(id).find(p=>p.id===row.id)
    }).immediate()
  }
  function patch(id,pid,input) {
    return db.transaction(()=>{
      getCustomer(id)
      const old=db.prepare('SELECT * FROM customer_properties WHERE id=? AND customer_id=?').get(pid,id)
      if(!old)missing()
      const data=validate(input,old),fields=Object.keys(data)
      db.prepare(`UPDATE customer_properties SET ${fields.map(f=>`${f}=@${f}`).join(',')},updated_at=@updated_at WHERE id=@id AND customer_id=@customer_id`)
        .run({...data,updated_at:timestamp(),id:pid,customer_id:id})
      touch(id);return list(id).find(p=>p.id===pid)
    }).immediate()
  }
  function remove(id,pid) {
    return db.transaction(()=>{
      getCustomer(id)
      if(!db.prepare('DELETE FROM customer_properties WHERE id=? AND customer_id=?').run(pid,id).changes)missing()
      touch(id);return {ok:true}
    }).immediate()
  }
  return {list,add,patch,remove}
}
