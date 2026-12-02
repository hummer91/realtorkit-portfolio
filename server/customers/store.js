import {randomUUID} from 'node:crypto'
import {StoreError} from '../db.js'
import {validateCustomer,validateCondition,validateConsultation,priceFields,conditionFields,customerStatuses,invalid,koreanDate,addDays,objectInput} from './validation.js'
import {decodeCondition} from './matching.js'
import {createPhoneCodec} from './phone.js'
import {createCustomerProperties} from './properties.js'

const missing=()=>{throw new StoreError('not_found',404,'고객 또는 기록을 찾을 수 없습니다.')}
const conditionRow=row=>row?decodeCondition(row):null
const consultationRow=row=>({...row,snapshot:row.snapshot?JSON.parse(row.snapshot):null})
export function createCustomerStore(store,{now=()=>new Date(),dataKey=process.env.RTK_DATA_KEY}={}) {
  const {db}=store,timestamp=()=>now().toISOString(),today=()=>koreanDate(now())
  const phone=createPhoneCodec(dataKey)
  const properties=createCustomerProperties({store,getCustomer,touch,timestamp})
  function customerRow(row) {
    const {phone_ciphertext,phone_hmac,...customer}=row
    return {...customer,...phone.decode(row)}
  }
  function duplicatePhones(id) {
    const row=getCustomer(id)
    return phone.enabled&&row.phone_hmac?db.prepare('SELECT id,alias FROM customers WHERE phone_hmac=? AND id<>? ORDER BY rowid').all(row.phone_hmac,id):[]
  }
  function getCustomer(id) {
    const row=db.prepare('SELECT * FROM customers WHERE id=?').get(id)
    if(!row)missing()
    return row
  }
  function getConditions(id) {
    const rows=db.prepare(`SELECT cc.*,c.name AS complex_name,c.hidden_at FROM customer_conditions cc
      JOIN complexes c ON c.complex_no=cc.complex_no WHERE customer_id=? ORDER BY cc.rowid`).all(id)
    if(!rows.length)return []
    const names=new Map(db.prepare('SELECT complex_no,name,hidden_at FROM complexes').all().map(c=>[c.complex_no,c]))
    return rows.map(row=>{
      const {hidden_at,...condition}=conditionRow(row)
      // complex_no·complex_name·complex_hidden describe the first complex for older screens.
      const complexes=condition.complex_nos.map(no=>({complex_no:no,name:names.get(no)?.name??null,hidden:(names.get(no)?.hidden_at??null)!==null}))
      return {...condition,complex_hidden:hidden_at!==null,complexes}
    })
  }
  function getConsultations(id) {
    return db.prepare('SELECT * FROM consultations WHERE customer_id=? ORDER BY date DESC,created_at DESC,rowid DESC').all(id).map(consultationRow)
  }
  function detail(id) {return {...customerRow(getCustomer(id)),conditions:getConditions(id),consultations:getConsultations(id),properties:properties.list(id)}}
  function touch(id) {db.prepare('UPDATE customers SET updated_at=? WHERE id=?').run(timestamp(),id)}
  // Hidden complexes stay allowed when already saved (edit) or only read (preview).
  function checkComplexes(list,{existing=[],hidden=false}={}) {
    for(const no of list) {
      const complex=db.prepare('SELECT complex_no,hidden_at FROM complexes WHERE complex_no=?').get(no)
      if(!complex || (complex.hidden_at!==null&&!hidden&&!existing.includes(no)))invalid('현재 수집 대상으로 등록된 단지를 골라 주세요.')
    }
  }
  function previewCondition(input) {
    const data=validateCondition(input);checkComplexes(data.complex_nos,{hidden:true})
    return data
  }
  const conditionValues=data=>({...data,exclusive_keys:JSON.stringify(data.exclusive_keys),complex_nos:JSON.stringify(data.complex_nos)})
  function addCondition(id,input) {
    return db.transaction(()=>{
      getCustomer(id)
      const data=validateCondition(input);checkComplexes(data.complex_nos)
      if(db.prepare('SELECT COUNT(*) n FROM customer_conditions WHERE customer_id=?').get(id).n>=10)throw new StoreError('condition_limit',409,'희망 조건은 10개까지 등록할 수 있습니다.')
      const row={id:randomUUID(),customer_id:id,...conditionValues(data),created_at:timestamp(),updated_at:timestamp()}
      const fields=Object.keys(row)
      db.prepare(`INSERT INTO customer_conditions(${fields.join(',')}) VALUES (${fields.map(f=>'@'+f).join(',')})`).run(row)
      touch(id);return getConditions(id).find(c=>c.id===row.id)
    }).immediate()
  }
  function patchCondition(id,cid,input) {
    return db.transaction(()=>{
      getCustomer(id)
      const old=conditionRow(db.prepare('SELECT * FROM customer_conditions WHERE id=? AND customer_id=?').get(cid,id))
      if(!old)missing()
      objectInput(input,conditionFields)
      const trade=input.trade_type??old.trade_type
      const prefixes=trade==='A1'?['price']:trade==='B1'?['deposit']:['deposit','rent']
      // Retain only saved prices that belong to the resulting trade. Submitted keys
      // still pass strict validation, including explicitly submitted nulls.
      const current={trade_type:old.trade_type,exclusive_keys:old.exclusive_keys,area_min:old.area_min,area_max:old.area_max}
      // Either complex input replaces the saved list; sending both is refused by validation.
      if(input.complex_no===undefined&&input.complex_nos===undefined)current.complex_nos=old.complex_nos
      for(const field of priceFields)if(old[field]!==null&&prefixes.includes(field.split('_')[0]))current[field]=old[field]
      const data=validateCondition({...current,...input})
      checkComplexes(data.complex_nos,{existing:old.complex_nos})
      db.prepare(`UPDATE customer_conditions SET complex_no=@complex_no,complex_nos=@complex_nos,trade_type=@trade_type,exclusive_keys=@exclusive_keys,
        area_min=@area_min,area_max=@area_max,${priceFields.map(f=>`${f}=@${f}`).join(',')},updated_at=@updated_at WHERE id=@id AND customer_id=@customer_id`)
        .run({...conditionValues(data),updated_at:timestamp(),id:cid,customer_id:id})
      touch(id);return getConditions(id).find(c=>c.id===cid)
    }).immediate()
  }
  function deleteCondition(id,cid) {
    return db.transaction(()=>{
      getCustomer(id)
      if(!db.prepare('DELETE FROM customer_conditions WHERE id=? AND customer_id=?').run(cid,id).changes)missing()
      touch(id);return {ok:true}
    }).immediate()
  }
  function create(input) {
    const {phone:digits,...data}=validateCustomer(input,{today:today()})
    const conditions=input.conditions??[]
    if(!Array.isArray(conditions) || conditions.length>1)invalid('등록할 때 희망 조건은 0~1개만 함께 저장할 수 있습니다.')
    return db.transaction(()=>{
      const duplicate_alias=Boolean(db.prepare('SELECT 1 FROM customers WHERE alias=? LIMIT 1').get(data.alias))
      const id=randomUUID()
      const customer={id,...data,...phone.encode(digits,id),created_at:timestamp(),updated_at:timestamp()}
      const fields=Object.keys(customer)
      db.prepare(`INSERT INTO customers(${fields.join(',')}) VALUES (${fields.map(f=>'@'+f).join(',')})`).run(customer)
      for(const condition of conditions)addCondition(customer.id,condition)
      return {customer:detail(customer.id),duplicate_alias,duplicate_phone:duplicatePhones(customer.id)}
    }).immediate()
  }
  function patch(id,input) {
    return db.transaction(()=>{
      getCustomer(id)
      const data=validateCustomer(input,{patch:true,today:today()})
      if(Object.hasOwn(data,'phone')) {
        const encoded=phone.encode(data.phone,id)
        delete data.phone;Object.assign(data,encoded)
      }
      if(Object.keys(data).length)db.prepare(`UPDATE customers SET ${Object.keys(data).map(k=>`${k}=@${k}`).join(',')},updated_at=@updated_at WHERE id=@id`).run({...data,id,updated_at:timestamp()})
      return detail(id)
    }).immediate()
  }
  function summary(row) {
    const conditions=getConditions(row.id)
    const houses=properties.list(row.id)
    const last=db.prepare('SELECT MAX(date) date FROM consultations WHERE customer_id=?').get(row.id)
    return {...customerRow(row),first_condition:conditions[0]??null,condition_count:conditions.length,last_record_date:last.date,
      first_property:houses[0]??null,property_count:houses.length}
  }
  function list({status='active',q='',group}={}) {
    if(![...customerStatuses,'all'].includes(status) || typeof q!=='string'||(group!==undefined&&!['seeking','listing'].includes(group)))invalid('고객 검색 조건이 올바르지 않습니다.')
    const query=q.normalize('NFKC'),digits=/^[\d\s().\-]+$/.test(query)?query.replace(/\D/g,''):''
    const groupKinds=group==='seeking'?['buyer','jeonse','monthly']:group==='listing'?['seller','landlord']:null
    return db.prepare(`SELECT * FROM customers WHERE (?='all' OR status=?)
      ORDER BY next_contact_date IS NULL,next_contact_date,updated_at DESC,rowid DESC`).all(status,status)
      .filter(row=>!groupKinds||groupKinds.includes(row.kind))
      .filter(row=>row.alias.toLowerCase().includes(q.toLowerCase())||(digits.length>=4&&phone.decode(row).phone?.replace(/\D/g,'').endsWith(digits)))
      .map(summary)
  }
  function home() {
    const day=today(),customers=list({status:'active'}),due=customers.filter(c=>c.next_contact_date&&c.next_contact_date<=day)
    due.sort((a,b)=>a.next_contact_date.localeCompare(b.next_contact_date)||a.alias.localeCompare(b.alias,'ko'))
    return {today:day,total_customers:db.prepare('SELECT count(*) n FROM customers').get().n,
      counts:{overdue:due.filter(c=>c.next_contact_date<day).length,today:due.filter(c=>c.next_contact_date===day).length,active:customers.length},
      due:due.map(c=>({...c,days_overdue:Math.round((Date.parse(day)-Date.parse(c.next_contact_date))/86400000)})),
      upcoming:customers.filter(c=>c.next_contact_date>day&&c.next_contact_date<=addDays(day,7))}
  }
  function addConsultation(id,input) {
    return db.transaction(()=>{
      getCustomer(id)
      const {next_contact_date,...data}=validateConsultation(input,today())
      const row={id:randomUUID(),customer_id:id,kind:'consultation',...data,created_at:timestamp()}
      db.prepare('INSERT INTO consultations(id,customer_id,kind,date,note,created_at) VALUES (@id,@customer_id,@kind,@date,@note,@created_at)').run(row)
      db.prepare('UPDATE customers SET next_contact_date=?,updated_at=? WHERE id=?').run(next_contact_date,timestamp(),id)
      return getConsultations(id).find(c=>c.id===row.id)
    }).immediate()
  }
  function deleteConsultation(id,rid) {
    return db.transaction(()=>{
      getCustomer(id)
      if(!db.prepare('DELETE FROM consultations WHERE id=? AND customer_id=?').run(rid,id).changes)missing()
      touch(id);return {ok:true}
    }).immediate()
  }
  return {store,db,now,timestamp,today,getCustomer,getConditions,getConsultations,detail,create,patch,list,home,addCondition,patchCondition,deleteCondition,previewCondition,addConsultation,deleteConsultation,
    settings:()=>({phone_enabled:phone.enabled}),duplicatePhones,getProperties:properties.list,addProperty:properties.add,patchProperty:properties.patch,deleteProperty:properties.remove}
}
