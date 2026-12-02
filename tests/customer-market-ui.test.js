import {test} from 'node:test'
import assert from 'node:assert/strict'
import {renderDetail} from '../src/customer/views.js'
import {loadRoute} from '../src/customer/state.js'
const p={id:'house',complex_no:'900101',complex_name:'검증 단지',trade_type:'A1',exclusive_key:84,price:110000,status:'active'}
const c={id:'owner',alias:'집주인',status:'active',properties:[p],conditions:[],consultations:[]}
const rows=[100000,115000].map((price,i)=>({article_no:String(i),trade_type:'A1',price,dong:String(101+i),floor:'중/20',exclusive_key:84,brokerage_count:2,naver_url:'https://fin.land.naver.com/articles/'+i,registrations:[{trade_type:'A1',price}]}))
const result={property:p,status:'ready',message:'저장한 매물을 보여 드려요.',saved_at:'2026-10-25T02:30:00Z',area_scope:'selected_area',summary:{count:2,min:{price:100000},max:{price:115000},asking_rank:2},listings:rows,matching_customers:[{id:'buyer',alias:'찾는 손님',phone:'010-1234-5678',phone_status:'saved',next_contact_date:'2026-10-26',matched_conditions:[{complex_name:'검증 단지',trade_type:'A1',exclusive_keys:[84],price_min:100000,price_max:120000}]}]}
const draw=(market=result,property=p)=>renderDetail({...c,properties:[property]},{today:'2026-10-25',listings:{status:'no_conditions'},propertyMarkets:{[property.id]:market}})

test('each house shows server price summary, ranked asking price, ascending comparable listings and reference time',()=>{
 const html=draw()
 assert.match(html,/현재 2개 · 최저 10억 · 최고 11억 5,000만 · 희망가 11억은 낮은 쪽에서 2번째/)
 assert.ok(html.indexOf('101동')<html.indexOf('102동'))
 assert.match(html,/기준 10\. 25\. 11:30/)
 assert.match(html,/가격 낮은 순/)
 assert.match(html,/전용 84㎡/)
 assert.doesNotMatch(html,/data-action="sent"/)
})
test('all six saved data states retain their own messages and missing reference time',()=>{
 for(const status of ['ready','not_collected','collection_failed','stale','partial','no_matches']){
  const html=draw({...result,status,message:'안내 '+status,saved_at:null})
  assert.ok(html.includes('안내 '+status));assert.match(html,/role="status"/);assert.match(html,/기준 시각 없음/)
  assert.match(html,/찾는 손님/)
 }
})
test('all areas and missing asking prices stay explicit while matching customers show conditions and phone controls',()=>{
 const html=draw({...result,area_scope:'all_areas',asking_price_missing:true,asking_price_message:'희망가 없음',summary:{...result.summary,asking_rank:null},matching_customers:[...result.matching_customers,{id:'no-phone',alias:'번호 없는 손님',phone_status:'none',matched_conditions:[]}]},{...p,exclusive_key:null,price:null})
 assert.match(html,/단지·거래 전체/);assert.match(html,/희망가 없음/)
 assert.match(html,/맞는 고객 2명/);assert.match(html,/맞은 조건/);assert.match(html,/다음 연락일 10\/26/)
 assert.match(html,/href="#customer\/buyer"/);assert.match(html,/href="tel:01012345678"/);assert.match(html,/data-call="buyer"/)
 assert.match(html,/data-action="copy-phone"/);assert.match(html,/data-action="add-phone" data-id="no-phone"/)
 assert.match(html,/연락 예정 없음/)
})
test('monthly summary keeps paired deposit/rent, zero asking price is present, and empty data shows clear states',()=>{
 const monthly={...p,trade_type:'B2',price:null,deposit:0,rent:0}
 const html=draw({...result,property:monthly,listings:[],matching_customers:[],summary:{count:1,min:{deposit:0,rent:0},max:{deposit:10000,rent:200},asking_rank:1}},monthly)
 assert.match(html,/최저 보증금 0만 · 월세 0만/);assert.match(html,/최고 보증금 1억 · 월세 200만/)
 assert.match(html,/희망가 보증금 0만 · 월세 0만은 낮은 쪽에서 1번째/)
 assert.match(html,/표시할 매물이 없어요/);assert.match(html,/맞는 고객이 없어요/)
 assert.doesNotMatch(html,/희망가 없음/)
 const empty=draw({...result,listings:[],summary:{count:0,min:null,max:null,asking_rank:null}})
 assert.match(empty,/현재 0개/);assert.doesNotMatch(empty,/최저 null|최고 null|0번째/)
})
test('market escapes external content and rejects unsafe links; house failures preserve customer details',()=>{
 const html=draw({...result,message:'<img onerror=x>',listings:[{...rows[0],dong:'<script>',naver_url:'javascript:alert(1)'}],matching_customers:[{...result.matching_customers[0],alias:'<img>'}]})
 assert.match(html,/&lt;img/);assert.doesNotMatch(html,/<img|<script>|href="javascript:/)
 const failed=draw({error:'시세 연결 오류'})
 assert.match(failed,/role="alert"/);assert.match(failed,/시세 연결 오류/);assert.match(failed,/고객 정보/);assert.match(failed,/다시 불러오기/)
})
test('detail reads each property market and isolates errors, but propagates expired authentication',async()=>{
 const calls=[]
 const api=async url=>{calls.push(url);if(url==='/api/customer/home')return {today:'2026-10-25'};if(url==='/api/customer/settings')return {phone_enabled:true};if(url==='/api/customer/complexes')return {complexes:[]};if(url==='/api/customers/owner')return {customer:{...c,properties:[p,{...p,id:'other'}]}};if(url.endsWith('/house/market'))return result;if(url.endsWith('/other/market'))throw new Error('집별 조회 실패');if(url.endsWith('/listings'))return {status:'no_conditions'};if(url.startsWith('/api/customer/news?'))return {news:[],scans:[]};return {customers:[]}}
 const data=await loadRoute(api,{page:'detail',id:'owner'})
 assert.deepEqual(data.propertyMarkets?.house,result)
 assert.equal(data.propertyMarkets.other.error,'집별 조회 실패')
 assert.ok(calls.includes('/api/customers/owner/properties/house/market'))
 await assert.rejects(loadRoute(async url=>{if(url.endsWith('/market'))throw Object.assign(new Error('로그인 필요'),{status:401});return api(url)},{page:'detail',id:'owner'}),{status:401})
})

test('matching customers summarize multi-complex area-range conditions like condition cards',()=>{
 const matched={complex_no:'900101',complex_name:'검증 단지',complex_nos:['900101','2'],complexes:[{complex_no:'900101',name:'검증 단지'},{complex_no:'2',name:'둘째 단지'}],trade_type:'A1',exclusive_keys:[],area_min:61,area_max:85,price_min:100000,price_max:120000}
 const html=draw({...result,matching_customers:[{...result.matching_customers[0],matched_conditions:[matched]}]})
 assert.match(html,/검증 단지 외 1곳 · 매매 · 30평대\(전용 61~85㎡\) · 10억 ~ 12억/)
})
