import {test} from 'node:test'
import assert from 'node:assert/strict'
const model=await import('../src/customer/model.js').catch(()=>({}))
const views=await import('../src/customer/views.js').catch(()=>({}))
const login=await import('../src/login-next.js').catch(()=>({}))

test('first contact date field defaults to server today only on registration and stays optional on detail',()=>{
  const today='2026-11-19',html=views.renderNew({complexes:[],today})
  const input=html.match(/<input[^>]*name="first_contact_date"[^>]*>/)?.[0]
  assert.ok(input,'registration needs a first contact date control')
  assert.match(input,/type="date"/);assert.match(input,/value="2026-11-19"/);assert.match(input,/max="2026-11-19"/);assert.doesNotMatch(input,/required/)
  assert.match(html,/<label for="new-first-contact-date">최초 연락일/)
  assert.ok(html.indexOf('name="status"')<html.indexOf('name="first_contact_date"'))
  assert.ok(html.indexOf('name="first_contact_date"')<html.indexOf('name="note"'))
  assert.match(html,/오늘로 채워 뒀어요\. 처음 연락한 날이에요\. 모르면 비워 두세요\./)
  const c={id:'first',alias:'연락일',status:'active',conditions:[],consultations:[]}
  for(const date of ['2025-11-03',null]) {
    const detail=views.renderDetail({...c,first_contact_date:date},{today})
    const field=detail.match(/<input[^>]*name="first_contact_date"[^>]*>/)?.[0]
    assert.match(field,new RegExp(`value="${date??''}"`));assert.match(field,/max="2026-11-19"/)
    assert.doesNotMatch(detail,/오늘로 채워 뒀어요/)
    assert.match(detail,/<p class="form-error" role="alert"><\/p>/)
  }
})

test('first contact payload sends saved date and explicit null for cleared or absent fields',()=>{
  const form=new FormData();form.set('alias','연락일')
  assert.equal(model.customerPayload(form).first_contact_date,null)
  form.set('first_contact_date','2026-03-02')
  assert.equal(model.customerPayload(form).first_contact_date,'2026-03-02')
  form.set('first_contact_date','')
  assert.equal(model.customerPayload(form).first_contact_date,null)
})

test('first contact cards use the server year on today and customer lists including the New Year boundary',()=>{
  const today='2026-12-31',customers=['2026-03-02','2025-11-03',null].map((date,i)=>({id:'c'+i,alias:'카드'+i,status:'active',condition_count:0,first_contact_date:date,last_record_date:'2026-11-10'}))
  const home={today,total_customers:3,counts:{overdue:0,today:3,active:3},due:customers,upcoming:[]}
  for(const html of [views.renderToday(home),views.renderCustomers(customers,{home})]) {
    for(const date of ['3/2','2025.11.3','—'])assert.ok(html.includes(`첫 연락 ${date} · 마지막 기록 11/10`))
  }
  const nextYear={...home,today:'2027-01-01'}
  for(const html of [views.renderToday(nextYear),views.renderCustomers(customers,{home:nextYear})]) {
    assert.ok(html.includes('첫 연락 2026.3.2 · 마지막 기록 11/10'))
  }
})

test('login return permits only local listing/customer destinations, including hashes',()=>{
  assert.equal(typeof login.loginDestination,'function')
  for(const value of ['/','/#view','/customer','/customer#customer/abc'])assert.equal(login.loginDestination('?next='+encodeURIComponent(value)),value)
  for(const value of ['https://evil.example','//evil.example','/customer/other','/customer?next=//evil','/customer\\evil','/customer\n#x','javascript:alert(1)','/customer\n','/\n','/customer#x\n'])assert.equal(login.loginDestination('?next='+encodeURIComponent(value)),'/')
  assert.equal(login.loginDestination(''),'/')
})
test('customer navigation and dates preserve hash routes and server Korean calendar',()=>{
  assert.equal(typeof model.readRoute,'function')
  assert.deepEqual(model.readRoute('#customer/abc'),{page:'detail',id:'abc'})
  assert.deepEqual(model.readRoute('#new'),{page:'new'})
  assert.deepEqual(model.readRoute('#bad'),{page:'today'})
  assert.equal(model.addDays('2026-12-31',1),'2027-01-01')
  assert.equal(model.consultationNext('2026-10-24','2026-10-24'),'')
  assert.equal(model.consultationNext('2026-10-23','2026-10-24'),'')
  assert.equal(model.consultationNext('2026-10-25','2026-10-24'),'2026-10-25')
})
test('price conversion is exact, bounded and sends only the chosen trade fields',()=>{
  assert.equal(typeof model.conditionPayload,'function')
  const form=new FormData();form.append('complex_nos','900101');form.set('trade_type','A1');form.append('exclusive_keys','84');form.set('price_min','28.5');form.set('price_max','30.01')
  assert.deepEqual(model.conditionPayload(form),{complex_nos:['900101'],trade_type:'A1',exclusive_keys:[84],area_min:null,area_max:null,price_min:285000,price_max:300100})
  form.set('price_min','30.001');assert.throws(()=>model.conditionPayload(form),/소수/)
  form.set('price_min','31');assert.throws(()=>model.conditionPayload(form),/최소/)
  // D4: the monthly deposit is a lump sum in 억 like sale and jeonse prices; rent stays 만원.
  form.set('trade_type','B2');form.set('deposit_min','0.5');form.set('rent_max','120')
  assert.deepEqual(model.conditionPayload(form),{complex_nos:['900101'],trade_type:'B2',exclusive_keys:[84],area_min:null,area_max:null,deposit_min:5000,deposit_max:null,rent_min:null,rent_max:120})
  form.set('rent_max','1.5');assert.throws(()=>model.conditionPayload(form),error=>error.field==='rent_max')
})
test('today distinguishes first customer, no due contacts and due reasons without trusting aliases',()=>{
  assert.equal(typeof views.renderToday,'function')
  const empty={today:'2026-10-24',total_customers:0,counts:{overdue:0,today:0,active:0},due:[],upcoming:[]}
  assert.match(views.renderToday(empty),/첫 고객을 등록해 보세요/)
  assert.match(views.renderToday({...empty,total_customers:1}),/오늘 연락할 고객이 없어요/)
  const html=views.renderToday({...empty,total_customers:1,due:[{id:'abc',alias:'<img>',status:'active',days_overdue:3,condition_count:0}]})
  assert.match(html,/3일 지남/);assert.match(html,/&lt;img&gt;/);assert.doesNotMatch(html,/<img>/);assert.match(html,/#customer\/abc/)
})
test('current listings show every condition status, tags and recorded sending date',()=>{
  assert.equal(typeof views.renderListings,'function')
  assert.match(views.renderListings({status:'no_conditions',conditions:[],listings:[]}),/희망 조건을 추가/)
  const conditions=['not_collected','collection_failed','partial','stale','no_matches'].map((status,i)=>({id:'c'+i,status,message:'상태 '+status,complex:{name:'단지'},snapshot:{finished_at:'2026-10-24T00:30:00Z'},matched_count:0}))
  const html=views.renderListings({status:'ready',conditions,listings:[{job_id:'job',complex_no:'900101',group_key:'g',complex_name:'단지',condition_ids:['c0','c1'],trade_type:'A1',price:280000,registrations:[{price:280000,trade_type:'A1'}],sent_at:'2026-10-24',naver_url:'javascript:alert(1)'}]})
  for(const {status} of conditions)assert.match(html,new RegExp('상태 '+status))
  assert.match(html,/조건 1·2/);assert.match(html,/보냄 10\/24/);assert.doesNotMatch(html,/href="javascript:/)
})
test('new and detail views expose optional-only registration, labelled fields and consultation rules',()=>{
  assert.equal(typeof views.renderNew,'function');assert.equal(typeof views.renderDetail,'function')
  const html=views.renderNew({complexes:[],today:'2026-10-24'})
  assert.match(html,/name="alias"[^>]*required/);assert.match(html,/고객이 알고 있는 번호만 저장하세요/)
  assert.doesNotMatch(html,/name="kind"[^>]*required/)
  const detail=views.renderDetail({id:'a',alias:'손님',status:'active',conditions:[],consultations:[],next_contact_date:'2026-10-23'},{today:'2026-10-24',listings:{status:'no_conditions',conditions:[],listings:[]}})
  assert.match(detail,/name="next_contact_date"[^>]*value=""/)
  assert.match(detail,/연락 예정 없음/);assert.match(detail,/다음 연락일은 되돌리지/)
})

test('mobile shell exposes all three destinations and hidden condition areas remain selected',()=>{
  const shell=views.renderShell('본문','new')
  assert.match(shell,/<nav class="mobile-nav"/)
  const condition=views.conditionFields([],{complex_no:'900101',complex_name:'숨긴 단지',complex_hidden:true,trade_type:'A1',exclusive_keys:[84]})
  assert.match(condition,/<input type="hidden" name="exclusive_keys" value="84">/)
  assert.match(condition,/<input type="hidden" name="complex_nos" value="900101">/)
  assert.match(condition,/data-error="price_max"/)
})
test('invalid condition prices identify the input to explain alongside it',()=>{
  const form=new FormData();form.append('complex_nos','900101');form.set('trade_type','A1');form.set('price_min','31');form.set('price_max','30')
  assert.throws(()=>model.conditionPayload(form),error=>error.field==='price_max')
})
test('news-only home customer uses API reason rather than claiming a contact is due',()=>{
  const home={today:'2026-10-24',total_customers:1,counts:{overdue:0,today:0,active:1},due:[{id:'news',alias:'소식 손님',status:'active',condition_count:0,days_overdue:null,reasons:{contact_due:false,new_ad:1,price_drop:0},reason:'새 광고 1',news_count:1}],upcoming:[]}
  const html=views.renderToday(home)
  assert.match(html,/새 광고 1/)
  assert.doesNotMatch(html,/<span class="tag [^"]*">오늘 연락<\/span>/)
})
test('detail labels identify unique consultation and next contact inputs',()=>{
  const html=views.renderDetail({id:'a',alias:'손님',status:'active',conditions:[],consultations:[]},{today:'2026-10-24',listings:{status:'no_conditions',conditions:[],listings:[]}})
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(match=>match[1])
  assert.equal(new Set(ids).size,ids.length,'each labelled control needs a unique id')
})
test('editing preserves blank bounds and saved areas absent from current listings',()=>{
  assert.equal(typeof model.conditionDraft,'function')
  const form=new FormData();form.append('complex_nos','900101');form.set('trade_type','A1');form.append('exclusive_keys','59');form.set('price_min','');form.set('price_max','11')
  const draft=model.conditionDraft(form,{price_min:100000,price_max:120000},'A1')
  assert.equal(draft.price_min,null);assert.equal(draft.price_max,110000);assert.deepEqual(draft.complex_nos,['900101'])
  const html=views.conditionFields([{complex_no:'900101',name:'단지',message:'저장됨',areas:[{exclusive_key:84,label:'전용 84㎡'}]}],{complex_no:'900101',trade_type:'A1',exclusive_keys:[59]})
  assert.match(html,/<input type="hidden" name="exclusive_keys" value="59">/)
})
test('new route data clears prior detail state and supplies aliases',async()=>{
  const {createState,loadRoute}=await import('../src/customer/state.js')
  const state={...createState(),customer:{id:'old'},listings:{old:true}}
  const api=async url=>url==='/api/customer/home'?{today:'2026-10-24'}:url==='/api/customer/complexes'?{complexes:[]}:{customers:[{id:'old',alias:'기존 손님'}]}
  Object.assign(state,await loadRoute(api,{page:'new'}))
  assert.equal(state.customer,null);assert.equal(state.listings,null);assert.equal(state.customers[0].alias,'기존 손님')
})
test('login preserves a customer fragment inherited across the authentication redirect',()=>{
  assert.equal(login.loginDestination('?next=%2Fcustomer','#new'),'/customer#new')
  assert.equal(login.loginDestination('?next=%2Fcustomer%23customers','#new'),'/customer#customers')
  assert.equal(login.loginDestination('?next=%2F%2Fevil.example','#new'),'/')
})

test('today combines API reasons once per customer and filters contact and news independently',()=>{
  const base={status:'active',condition_count:0},combined={...base,id:'both',alias:'함께 손님',days_overdue:1,reasons:{contact_due:true,new_ad:1,price_drop:1},reason:'연락일 1일 지남 · 새 광고 1 · 가격 인하 1',news_count:2}
  const home={today:'2026-10-24',total_customers:3,counts:{overdue:1,today:1,active:3,news_customers:2},upcoming:[],due:[combined,{...base,id:'news',alias:'소식만 손님',reasons:{contact_due:false},reason:'새 광고 1',news_count:1},{...base,id:'contact',alias:'연락만 손님',reasons:{contact_due:true},reason:'오늘 연락',news_count:0}]}
  const all=views.renderToday(home)
  assert.match(all,/연락일 1일 지남 · 새 광고 1 · 가격 인하 1/)
  assert.equal((all.match(/class="customer-card"/g)||[]).length,3)
  assert.match(all,/새 광고·인하 소식/);assert.match(all,/data-today-filter="all" aria-pressed="true"/)
  const contacts=views.renderToday(home,'contact');assert.match(contacts,/함께 손님/);assert.match(contacts,/연락만 손님/);assert.doesNotMatch(contacts,/소식만 손님/)
  const news=views.renderToday(home,'news');assert.match(news,/함께 손님/);assert.match(news,/소식만 손님/);assert.doesNotMatch(news,/연락만 손님/)
  home.due=[];assert.match(views.renderToday(home,'news'),/새 매물 소식이 있는 고객이 없어요/)
})
test('detail displays source news before listings and handled history after listings with no actions',()=>{
  const c={id:'a',alias:'손님',status:'paused',conditions:[{id:'c',complex_no:'900101',trade_type:'A1'}],consultations:[]}
  const warning='새 광고 1건 · 새로 보인 광고 — 기존 광고가 다시 올라온 것일 수 있어요 · 부분 수집 회차'
  const event={id:'n',kind:'new_ad',status:'new',message:warning,condition_ids:['c'],snapshot:{complex_name:'<img onerror=x>',dong:'105',floor:'중/15',trade_type:'A1',price:110000,article_no:'123',saved_at:'2026-10-24T03:30:00Z'}}
  const drop={...event,id:'d',kind:'price_drop',message:'가격 인하 1건',changes:[{before:{trade_type:'A1',price:116000},after:{trade_type:'A1',price:110000}}]}
  const handled={...event,id:'s',status:'sent',handled_at:'2026-10-24T03:30:00Z'}
  const html=views.renderDetail(c,{today:'2026-10-24',listings:{status:'no_conditions',conditions:[],listings:[]},news:{news:[event,drop,handled],scans:[]}})
  assert.ok(html.indexOf('id="new-news"')<html.indexOf('id="current-listings"'));assert.ok(html.indexOf('id="past-news"')>html.indexOf('id="current-listings"'))
  assert.match(html,new RegExp(warning));assert.match(html,/확인함/);assert.match(html,/data-action="news-sent"/)
  assert.match(html,/11억 6,000만 → 11억/);assert.doesNotMatch(html,/<img onerror/)
  const history=html.slice(html.indexOf('id="past-news"'),html.indexOf('<aside'))
  assert.match(history,/보냈음/);assert.doesNotMatch(history,/data-action="news-/)
})
test('latest scan notice supersedes old baseline notices and missing listing time has one prefix',()=>{
  const home={today:'2026-10-24',total_customers:1,counts:{overdue:0,today:0,active:1,news_customers:0},due:[],upcoming:[],news_scans:[{complex_no:'900101',status:'no_baseline',message:'비교 기준 회차 없음 — 다음 완료 수집부터 비교해요'}]}
  assert.match(views.renderToday(home),/비교 기준 회차 없음 — 다음 완료 수집부터 비교해요/)
  home.news_scans.unshift({complex_no:'900101',status:'compared',message:'비교 완료'});assert.doesNotMatch(views.renderToday(home),/비교 기준 회차 없음/)
  const html=views.renderListings({conditions:[{id:'c',message:'수집 전',matched_count:0}],listings:[]})
  assert.match(html,/기준 시각 없음/);assert.doesNotMatch(html,/기준 기준 시각 없음/)
})
test('detail route loads customer scoped news including history and propagates a failed news read',async()=>{
  const {loadRoute}=await import('../src/customer/state.js'),calls=[]
  const api=async url=>{calls.push(url);if(url==='/api/customer/home')return {today:'2026-10-24'};if(url==='/api/customer/complexes')return {complexes:[]};if(url.endsWith('/listings'))return {listings:[]};if(url.startsWith('/api/customer/news?'))return {news:[{status:'seen'}],scans:[]};if(url==='/api/customers/a')return {customer:{id:'a'}};return {customers:[]}}
  const data=await loadRoute(api,{page:'detail',id:'a'});assert.deepEqual(data.news,{news:[{status:'seen'}],scans:[]});assert.ok(calls.includes('/api/customer/news?customer_id=a'))
  await assert.rejects(loadRoute(async url=>{if(url.startsWith('/api/customer/news?'))throw new Error('소식 연결 오류');return api(url)},{page:'detail',id:'a'}),/소식 연결 오류/)
})
test('uncollected condition says missing reference time only once',()=>{
  const html=views.renderListings({conditions:[{id:'c',message:'수집 전',matched_count:0}],listings:[]})
  assert.match(html,/기준 시각 없음/);assert.doesNotMatch(html,/기준 기준 시각 없음/)
})


// One condition holds several complexes, an area range from 평형대 buttons and a live preview.
const complexes=[
  {complex_no:'1',name:'샘플숲 1단지',message:'저장됨 · 11/19 14:30',areas:[{exclusive_key:59,supply_pyeong:[24]},{exclusive_key:84,supply_pyeong:[33,34]},{exclusive_key:114,supply_pyeong:[]}]},
  {complex_no:'2',name:'샘플숲 2단지',message:'저장됨 · 11/19 14:30',areas:[{exclusive_key:84,supply_pyeong:[34]}]},
  {complex_no:'3',name:'<새 단지>',message:"단지를 추가만 했어요. PC에서 '지금 갱신'하면 채워집니다.",areas:[]},
]
test('평형대 buttons fill the joining range, and only exactly matching fields light buttons',()=>{
  assert.deepEqual(model.areaBands.map(b=>[b.key,b.label,b.min,b.max]),[['small','20평대 이하',null,60],['mid','30평대',61,85],['large','40평대 이상',86,null]])
  assert.deepEqual(model.bandFill(['small','large']),['small','mid','large'],'pressing both ends lights the middle')
  assert.deepEqual(model.bandRange(['mid','large']),{area_min:61,area_max:null})
  assert.deepEqual(model.bandRange(['small']),{area_min:null,area_max:60})
  assert.deepEqual(model.bandRange(['small','mid']),{area_min:null,area_max:85})
  assert.deepEqual(model.bandRange([]),{area_min:null,area_max:null})
  assert.deepEqual(model.bandsFor(61,null),['mid','large'])
  assert.deepEqual(model.bandsFor(61,85),['mid'])
  assert.deepEqual(model.bandsFor(70,null),[],'a hand-edited bound turns every button off')
  assert.deepEqual(model.bandsFor(null,null),[])
  for(const [min,max,label] of [[61,null,'30평대 이상(전용 61㎡~)'],[61,85,'30평대(전용 61~85㎡)'],[null,60,'20평대 이하(전용 ~60㎡)'],[86,null,'40평대 이상(전용 86㎡~)'],[null,85,'30평대 이하(전용 ~85㎡)'],[70,90,'전용 70~90㎡'],[70,null,'전용 70㎡~'],[null,90,'전용 ~90㎡'],[null,null,'모든 면적']])
    assert.equal(model.areaLabel(min,max),label)
})
test('condition payload sends every chosen complex in chosen order, an integer area range and validates it beside the field',()=>{
  const form=new FormData();for(const no of ['2','1'])form.append('complex_nos',no);form.set('trade_type','B1');form.set('area_min','61');form.set('area_max','');form.set('deposit_max','6.9')
  assert.deepEqual(model.conditionPayload(form),{complex_nos:['2','1'],trade_type:'B1',exclusive_keys:[],area_min:61,area_max:null,deposit_min:null,deposit_max:69000})
  form.set('area_min','60.5');assert.throws(()=>model.conditionPayload(form),e=>e.field==='area_min'&&e.message==='전용 면적은 1~999㎡ 정수로 적어 주세요.')
  form.set('area_min','0');assert.throws(()=>model.conditionPayload(form),e=>e.field==='area_min')
  form.set('area_min','90');form.set('area_max','85');assert.throws(()=>model.conditionPayload(form),e=>e.field==='area_max'&&e.message==='면적 최소값은 최대값 이하여야 해요.')
  form.set('area_max','');form.delete('complex_nos');assert.throws(()=>model.conditionPayload(form),e=>e.field==='complex_nos'&&e.message==='단지를 1곳 이상 골라 주세요.')
  for(let i=0;i<21;i++)form.append('complex_nos',String(i+1))
  assert.throws(()=>model.conditionPayload(form),e=>e.message==='조건 하나에 단지는 20곳까지 담을 수 있어요.')
})
test('price inputs read back the amount in words, deposits in 억 and rent in 만원',()=>{
  assert.equal(model.priceReading('6.9','억'),'= 6억 9,000만원')
  assert.equal(model.priceReading('10','억'),'= 10억원')
  assert.equal(model.priceReading('0.05','억'),'= 500만원')
  assert.equal(model.priceReading('120','만원'),'= 120만원')
  for(const bad of ['','abc','1.234','-1'])assert.equal(model.priceReading(bad,'억'),'')
  assert.equal(model.priceReading('1.5','만원'),'')
  const html=views.conditionFields(complexes,{complex_nos:['1'],trade_type:'B2',deposit_max:69000,rent_max:120})
  assert.match(html,/보증금 범위 \(억\)/);assert.match(html,/name="deposit_max"[^>]*value="6.9"/);assert.match(html,/name="rent_max"[^>]*value="120"/)
  assert.match(html,/data-reading="deposit_max"[^>]*>= 6억 9,000만원</);assert.match(html,/data-reading="rent_max"[^>]*>= 120만원</)
})
test('complex picker searches names, lists collection status, shows chosen chips and keeps a saved hidden complex',()=>{
  assert.deepEqual(model.filterComplexes(complexes,' 1단지 ').map(c=>c.complex_no),['1'])
  assert.deepEqual(model.filterComplexes(complexes,'').map(c=>c.complex_no),['1','2','3'])
  const condition={complex_nos:['9','2'],complexes:[{complex_no:'9',name:'뺀 단지',hidden:true},{complex_no:'2',name:'샘플숲 2단지',hidden:false}],trade_type:'B1'}
  const html=views.conditionFields(complexes,condition,'edit-condition')
  assert.match(html,/type="search"[^>]*data-complex-search/)
  assert.match(html,/data-complex-option value="2" checked/);assert.doesNotMatch(html,/data-complex-option value="1" checked/)
  assert.match(html,/샘플숲 1단지<\/span><span class="small muted">저장됨 · 11\/19 14:30/)
  assert.match(html,/&lt;새 단지&gt;/);assert.doesNotMatch(html,/<새 단지>/)
  const chips=html.slice(html.indexOf('class="complex-chips"'),html.indexOf('</ul>',html.indexOf('class="complex-chips"')))
  assert.ok(chips.indexOf('value="9"')<chips.indexOf('value="2"'),'chips keep the saved order; the first is the summary complex')
  assert.match(chips,/뺀 단지 · 수집 대상에서 뺀 단지/);assert.match(chips,/data-remove-complex="9" aria-label="뺀 단지 빼기"/)
  assert.doesNotMatch(html,/data-complex-option value="9"/,'a hidden complex cannot be chosen again')
  assert.match(html,/data-action="select-visible-complexes"[^>]*>보이는 단지 모두 고르기/)
  assert.match(html,/data-action="add-complex">원하는 단지가 없나요\? 단지 추가/)
  assert.match(views.complexChip({complex_no:'5',name:'<x>'}),/<input type="hidden" name="complex_nos" value="5">&lt;x&gt;/)
  const legacy=views.conditionFields(complexes,{complex_no:'1',complex_name:'샘플숲 1단지',trade_type:'A1'})
  assert.match(legacy,/data-complex-option value="1" checked/);assert.match(legacy,/<input type="hidden" name="complex_nos" value="1">/)
})
test('area section offers bands, bounds and per-complex included area types; old chips can be cleared',()=>{
  const html=views.conditionFields(complexes,{complex_nos:['1','3'],trade_type:'B1',area_min:61,area_max:null})
  assert.match(html,/data-area-band="small" aria-pressed="false">20평대 이하/);assert.match(html,/data-area-band="mid" aria-pressed="true">30평대/);assert.match(html,/data-area-band="large" aria-pressed="true">40평대 이상/)
  assert.match(html,/name="area_min"[^>]*value="61"/);assert.match(html,/name="area_max"[^>]*value=""/)
  assert.match(html,/data-error="area_min"/);assert.match(html,/data-error="area_max"/)
  assert.doesNotMatch(html,/이전에 고른 면적/,'a new style condition has no chips')
  assert.match(html,/전용 59㎡ · 공급 24평 — 빠짐/);assert.match(html,/전용 84㎡ · 공급 33~34평 — 포함/);assert.match(html,/전용 114㎡ · 공급 정보 없음 — 포함/)
  assert.match(html,/&lt;새 단지&gt;[^]*수집 전 — 면적형 정보 없음, 범위로 판정/)
  const types=views.areaTypes(complexes,['1'],{area_min:null,area_max:null,exclusive_keys:[84]})
  assert.match(types,/전용 59㎡ · 공급 24평 — 빠짐/);assert.match(types,/전용 84㎡ · 공급 33~34평 — 포함/)
  const old=views.conditionFields(complexes,{complex_nos:['1'],trade_type:'A1',exclusive_keys:[84,114]})
  assert.match(old,/이전에 고른 면적: 전용 84·114㎡/);assert.match(old,/data-action="clear-saved-areas">지우기/)
  assert.equal((old.match(/<input type="hidden" name="exclusive_keys"/g)||[]).length,2)
})
test('preview sits below prices and waits 0.3 seconds, showing only the latest answer and the three planned messages',async t=>{
  const html=views.conditionFields(complexes,{trade_type:'A1'})
  assert.ok(html.lastIndexOf('name="price_max"')<html.indexOf('data-preview'),'preview follows the price fields')
  assert.match(html,/단지를 고르면 맞는 매물 수를 보여 드려요\./)
  t.mock.timers.enable({apis:['setTimeout']})
  const shown=[],requests=[],answers=[]
  const preview=model.createConditionPreview({request:body=>{requests.push(body);return new Promise((resolve,reject)=>answers.push({resolve,reject}))},show:state=>shown.push(state)})
  const valid=()=>({complex_nos:['1'],trade_type:'A1'})
  preview.update(()=>({complex_nos:[],trade_type:'A1'}));assert.equal(shown.at(-1).kind,'empty')
  preview.update(valid);t.mock.timers.tick(299);assert.equal(requests.length,0)
  preview.update(valid);t.mock.timers.tick(299);assert.equal(requests.length,0,'each input restarts the wait')
  t.mock.timers.tick(1);assert.equal(requests.length,1)
  preview.update(valid);t.mock.timers.tick(300);assert.equal(requests.length,2)
  answers[1].resolve({total:2,complexes:[]});await Promise.resolve();await Promise.resolve()
  answers[0].resolve({total:9,complexes:[]});await Promise.resolve();await Promise.resolve()
  assert.equal(shown.filter(s=>s.kind==='result').length,1);assert.equal(shown.at(-1).result.total,2,'an older answer never replaces the newer one')
  preview.update(()=>{throw Object.assign(new Error('가격'),{field:'price_max'})});assert.equal(shown.at(-1).kind,'invalid')
  preview.update(valid);t.mock.timers.tick(300);answers[2].reject(new Error('down'));await Promise.resolve();await Promise.resolve()
  assert.equal(shown.at(-1).kind,'error')
  assert.match(views.renderPreview({kind:'empty'}),/단지를 고르면 맞는 매물 수를 보여 드려요\./)
  assert.match(views.renderPreview({kind:'invalid'}),/가격 칸을 고치면 다시 셉니다\./)
  assert.match(views.renderPreview({kind:'error'}),/미리보기를 불러오지 못했어요\. 저장은 할 수 있어요\./)
})
test('preview result shows the total, saved time and each complex including uncollected ones counted as zero',()=>{
  const html=views.renderPreview({kind:'result',result:{total:12,complexes:[
    {complex_no:'1',name:'샘플숲 1단지',status:'ready',message:'저장됨',matched_count:3,saved_at:'2026-11-19T05:30:00Z'},
    {complex_no:'2',name:'<예시>',status:'partial',message:'전체 10개 중 8개만 저장된 회차예요.',matched_count:9,saved_at:'2026-11-19T05:00:00Z'},
    {complex_no:'3',name:'새 단지',status:'not_collected',message:'단지를 추가만 했어요.',matched_count:0,saved_at:null}]}})
  assert.match(html,/맞는 매물 12개 · 11\/19 14:30 저장분 기준/)
  assert.match(html,/샘플숲 1단지 3개/);assert.match(html,/&lt;예시&gt; 9개 · 전체 10개 중 8개만 저장된 회차예요\./);assert.match(html,/새 단지 · 수집 전 · 0개로 셈/)
  assert.match(views.renderPreview({kind:'result',result:{total:0,complexes:[{name:'새 단지',status:'not_collected',matched_count:0,saved_at:null}]}}),/맞는 매물 0개 · 저장분 없음/)
})
test('registration shows the find-home area open with no checkbox, and folds it for sellers and landlords',()=>{
  const html=views.renderNew({complexes,today:'2026-11-19'})
  assert.doesNotMatch(html,/include_condition/);assert.doesNotMatch(html,/<details id="optional-condition"/)
  assert.match(html,/<section id="find-home"[^>]*>[^]*<h2[^>]*>찾는 집<\/h2>/)
  assert.match(html,/단지를 1곳 이상 고르면 희망 조건이 함께 저장돼요/)
  assert.match(html,/<fieldset id="new-condition-fields">/)
  assert.ok(html.indexOf('name="note"')<html.indexOf('id="find-home"'),'find-home follows the customer information')
  assert.equal(model.findHomeFolded('seller'),true);assert.equal(model.findHomeFolded('landlord'),true);assert.equal(model.findHomeFolded('jeonse'),false);assert.equal(model.findHomeFolded(''),false)
  const folded=views.findHome(complexes,{trade_type:'A1'},{folded:true})
  assert.match(folded,/<fieldset id="new-condition-fields" disabled hidden>/);assert.match(folded,/data-action="expand-find-home">찾는 집도 있으면 펼치기/)
})
test('condition and customer cards summarize several complexes, bands and prices, and list every complex when opened',()=>{
  const condition={id:'c',complex_no:'1',complex_name:'샘플숲 1단지',complex_nos:['1','2','3','4','5'],complexes:['샘플숲 1단지','샘플숲 2단지','데모리버 파크','예시힐 1차','<힐>'].map((name,i)=>({complex_no:String(i+1),name,hidden:i===3})),trade_type:'B1',area_min:61,area_max:null,deposit_min:null,deposit_max:69000,exclusive_keys:[]}
  assert.equal(views.conditionSummary(condition),'샘플숲 1단지 외 4곳 · 전세 · 30평대 이상(전용 61㎡~) · 6억 9,000만 이하')
  assert.equal(views.conditionSummary({complex_name:'단지',complex_nos:['1'],trade_type:'A1',exclusive_keys:[84,114],price_min:100000}),'단지 · 매매 · 전용 84·114㎡ · 10억 이상')
  assert.equal(views.conditionSummary({complex_name:'단지',trade_type:'B2',exclusive_keys:[],deposit_max:5000,rent_max:120}),'단지 · 월세 · 모든 면적 · 보증금 5,000만 이하 · 월세 120만 이하')
  const detail=views.renderDetail({id:'a',alias:'손님',status:'active',conditions:[condition],consultations:[]},{today:'2026-11-19',listings:{status:'no_conditions'}})
  const card=detail.slice(detail.indexOf('class="condition-card"'),detail.indexOf('</article>',detail.indexOf('class="condition-card"')))
  assert.match(card,/<details class="condition-complexes"><summary>단지 5곳 보기<\/summary>/)
  for(const name of ['샘플숲 2단지','데모리버 파크','&lt;힐&gt;'])assert.ok(card.includes(name))
  assert.match(card,/예시힐 1차 · 수집 대상에서 뺀 단지/)
  const list=views.renderCustomers([{id:'a',alias:'손님',status:'active',first_condition:condition,condition_count:1}])
  assert.match(list,/샘플숲 1단지 외 4곳 · 전세/);assert.match(list,/<details class="condition-complexes"><summary>단지 5곳 보기/)
  const single=views.renderDetail({id:'a',alias:'손님',status:'active',conditions:[{...condition,complex_nos:['1'],complexes:[condition.complexes[0]]}],consultations:[]},{today:'2026-11-19',listings:{status:'no_conditions'}})
  assert.doesNotMatch(single,/condition-complexes/)
})
test('current listings state each condition with complex count and matched total, then one line per complex',()=>{
  const states=[{complex_no:'1',name:'샘플숲 1단지',status:'ready',message:'저장됨 · 11/19 14:30',matched_count:3,snapshot:{finished_at:'2026-11-19T05:30:00Z'}},{complex_no:'2',name:'<예시>',status:'not_collected',message:'단지를 추가만 했어요.',matched_count:0,snapshot:null},{complex_no:'3',name:'뺀 단지',hidden:true,status:'stale',message:'수집 대상에서 뺀 단지예요. 11/18 10:00 저장분을 보여 드려요.',matched_count:9,snapshot:{finished_at:'2026-11-18T01:00:00Z'}}]
  const result={status:'ready',conditions:[{id:'c1',status:'ready',message:'단지 3곳 · 맞는 물건 12개',matched_count:12,complexes:states},{id:'c2',status:'ready',message:'저장됨',matched_count:1,complexes:[states[0]]}],listings:[]}
  const html=views.renderListings(result)
  assert.match(html,/조건 1 · 단지 3곳 · 맞는 물건 12개/);assert.match(html,/조건 2 · 샘플숲 1단지 · 맞는 물건 1개/)
  assert.match(html,/샘플숲 1단지<\/strong> 저장됨 · 11\/19 14:30 · 3개/);assert.match(html,/&lt;예시&gt;<\/strong> 단지를 추가만 했어요\. · 0개/)
  assert.match(html,/수집 대상에서 뺀 단지예요\. 11\/18 10:00 저장분을 보여 드려요\. · 9개/)
})
test('scan notices find complex names inside multi-complex conditions',()=>{
  const conditions=[{id:'c',complex_no:'1',complex_name:'첫 단지',complex_nos:['1','2'],complexes:[{complex_no:'1',name:'첫 단지'},{complex_no:'2',name:'둘째 단지'}],trade_type:'A1'}]
  const html=views.renderNews({news:[],scans:[{complex_no:'2',status:'no_baseline',message:'비교 기준 회차 없음 — 다음 완료 수집부터 비교해요'}]},conditions)
  assert.match(html,/둘째 단지 · 비교 기준 회차 없음/)
})

const {createListingSelection,setListingPicked,pickedListings,reconcileListingSelection}=await import('../src/customer/state.js')
const pickingResult={
  conditions:[{id:'c1',complexes:[]},{id:'c2',complexes:[]}],
  listings:Array.from({length:21},(_,i)=>({
    complex_no:'9',complex_name:'래미안',group_key:String(i),job_id:'old',condition_ids:[i?'c2':'c1'],
    dong:i?'':104,floor:i?'':'3/15',trade_type:'A1',price:65000,exclusive_m2:i?null:84.97,supply_pyeong:i?null:33,
    sent_at:i?null:'2026-11-20',
  })),
}

test('current cards offer accessible picking and share message facts while preserving sent controls',()=>{
  const html=views.renderListings(pickingResult)
  assert.match(html,/<input type="checkbox"[^>]*aria-label="래미안 104동 · 3\/15층 고르기"/)
  assert.match(html,/<h3>104동 · 3\/15층<\/h3>.*?매매 6억 5,000만.*?전용 84\.97㎡ · 공급 33평/s)
  assert.match(html,/동 정보 없음 · 층 정보 없음<\/h3>/)
  assert.match(html,/전용 정보 없음 · 공급 정보 없음/)
  assert.doesNotMatch(html,/층 정보 없음층|공급 평/)
  assert.match(html,/data-action="sent"[^>]*>보냈음/)
  assert.match(html,/보냄 11\/20/)
  assert.doesNotMatch(html,/보낼 글 만들기/)
})

test('listing selection persists across filter renders, respects the limit, and uses fresh rows in list order',()=>{
  const selection=createListingSelection()
  const keys=pickingResult.listings.map(row=>JSON.stringify([row.complex_no,row.group_key]))
  for(const key of keys.slice(0,20).reverse())setListingPicked(selection,key,true)
  setListingPicked(selection,keys[20],true)
  assert.equal(selection.keys.size,20)
  const first=views.renderListings(pickingResult,'c1',selection)
  assert.match(first,/20개 고름/)
  assert.match(first,/다른 조건 필터 19개 포함/)
  assert.match(first,/한 번에 20개까지 고를 수 있어요\./)
  assert.match(first,/<input[^>]*aria-label="래미안 104동 · 3\/15층 고르기"[^>]* checked/)
  const second=views.renderListings(pickingResult,'c2',selection)
  assert.match(second,/다른 조건 필터 1개 포함/)
  assert.equal([...second.matchAll(/<input[^>]+ checked/g)].length,19)
  const next={...pickingResult,listings:pickingResult.listings.slice(1).map(row=>({...row,job_id:'new'}))}
  assert.equal(reconcileListingSelection(selection,next),1)
  assert.deepEqual(pickedListings(next,selection),next.listings.slice(0,19))
})

test('message dialog renders accessible editing and action controls',()=>{
  const html=views.renderMessageDialog()
  assert.match(html,/<dialog id="message-dialog" aria-labelledby="message-title">/)
  assert.match(html,/<textarea id="message-text"[^>]*autofocus/)
  assert.match(html,/네이버 매물 링크 넣기/)
  assert.match(html,/글 다시 만들기/)
  assert.match(html,/복사와 보냈음 기록은 따로예요\./)
})

test('message polish controls sit directly below the editor with an accessible status',()=>{
  const html=views.renderMessageDialog()
  assert.match(html,/<\/textarea><\/div>\s*<div class="message-polish">/)
  assert.match(html,/<button[^>]+data-action="start-polish"[^>]*>문장 다듬기<\/button>/)
  assert.match(html,/<button[^>]+data-action="restore-polish"[^>]*>원문으로 되돌리기<\/button>/)
  assert.match(html,/<button[^>]+data-action="cancel-polish"[^>]*>그만두기<\/button>/)
  assert.match(html,/<p[^>]+id="message-polish-status"[^>]+role="status"/)
  assert.match(html,/<span[^>]+id="message-polish-elapsed"[^>]+aria-hidden="true"/)
  const actions=['copy-message','rebuild-message','record-message','close-message'].map(action=>html.indexOf(`data-action="${action}"`))
  assert.ok(actions.every((index,i)=>index>html.indexOf('id="message-polish-status"')&&(i===0||index>actions[i-1])))
})
