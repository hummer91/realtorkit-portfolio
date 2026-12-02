// 보호: 광고 문구 옵션의 묶음, 순위와 읽기 전용 회차 선택은 단지 매물 표 시험으로 잡히지 않는다.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {openStore} from '../server/db.js'
import {complexListings} from '../server/read-model.js'
import {adCopyOptions, similarListings} from '../server/ad-copy/similar.js'

const now=()=>new Date('2026-11-22T00:00:00Z')

function setup(t) {
  const store=openStore({filename:':memory:',complexes:[{complex_no:'1',name:'가람'},{complex_no:'2',name:'아직 없음'}]})
  t.after(()=>store.close())
  store.addComplex({kind:'redevelopment',no:'3',name:'정비구역'})
  const {db}=store
  const save=(id,status,rows,date='2026-11-20')=>{
    db.prepare('INSERT INTO jobs(id,created_at,finished_at,status) VALUES (?, ?, ?, ?)').run(id,date,date,status)
    db.prepare('INSERT INTO job_complexes(job_id,complex_no,status,received_count) VALUES (?, ?, ?, ?)').run(id,'1',status,rows.length)
    const insert=db.prepare(`INSERT INTO listings(job_id,complex_no,article_no,group_key,exclusive_key,naver_area_name,exclusive_m2,supply_m2,trade_type,
      price,deposit,rent,dong,floor,direction,confirmed_at,verification_type,brokerage_name,cp_id,description)
      VALUES (?, '1', ?, ?, 84, ?, ?, 112, ?, ?, 0, 0, ?, ?, ?, ?, '', '', '', ?)`)
    rows.forEach((row,index)=>insert.run(id,row.article??String(index),row.group,row.name??'84A',row.area??84,row.trade??'A1',row.price??95000,
      row.dong??'104',row.floor??'고/15',row.direction??'SS',row.date??'2026-11-19',row.description??'올수리'))
  }
  return {store,save}
}

test('similar rows blend numeric and band floors, group registrations and rank by floor, trade, date',t=>{
  const {store,save}=setup(t)
  save('good','ok',[{group:'old'}])
  save('partial','partial',[
    {group:'a',dong:'104동',floor:'11/15',area:85},
    {group:'a',price:96000,description:'채광'},
    {group:'a',price:96000,description:'채광'},
    {group:'a',description:'즉시입주'},
    {group:'a',description:'추가 문구'},
    {group:'b',floor:'고/15',trade:'B1',date:'2026-11-20'},
    {group:'mid',floor:'10/15',date:'2026-11-20'},
    {group:'other',dong:'105',floor:'고/25'},
    {group:'other',dong:'',area:85.03,price:97500,description:'동 정보가 빠진 추가 등록'},
    {group:'unknown-building',dong:'',floor:'고/15'},
    {group:'too-big',area:85.01,floor:'고/28'},
  ])
  save('empty-partial','partial',[])
  save('failed','error',[{group:'failed'}])
  const criteria={complex_no:'1',dong:'104동',floor:11,total_floors:15,exclusive_m2:84,trade_type:'A1'}
  const result=similarListings(store,criteria)
  assert.equal(result.snapshot.id,complexListings(store,'1').snapshot.id)
  assert.equal(result.snapshot.id,'partial')
  assert.deepEqual(result.same_dong.map(row=>[row.group_key,row.floor_match]),[['a',true],['b',true],['mid',false]])
  assert.deepEqual(result.other_dong.map(row=>row.group_key),['other'])
  assert.deepEqual(result.other_dong[0].prices.map(p=>p.price),[95000,97500])
  assert.deepEqual(result.same_dong[0].prices.map(p=>p.price),[95000,96000])
  assert.equal(result.same_dong[0].descriptions.length,3)
  assert.equal(result.same_dong[0].direction,'남향')
  assert.ok(similarListings(store,{...criteria,total_floors:null}).same_dong.every(row=>row.floor_match===null))
  assert.equal(similarListings(store,{...criteria,dong:'999'}).state,'no_matches')

  const options=adCopyOptions(store,'1',now)
  assert.deepEqual(options.dongs,[{dong:'104',total_floors:28},{dong:'105',total_floors:25}])
  assert.deepEqual(options.areas.map(a=>a.exclusive_m2),[84,85,85.01,85.03])
  assert.equal(options.snapshot.id,'partial')
})

test('missing complexes and snapshots stay empty and a read does not expire a collection job',t=>{
  const {store,save}=setup(t)
  const criteria={dong:'104',floor:5,total_floors:15,exclusive_m2:84}
  assert.equal(similarListings(store,criteria).state,'uncollected')
  assert.equal(similarListings(store,{...criteria,complex_no:'999'}).state,'uncollected')
  assert.equal(similarListings(store,{...criteria,complex_no:'2'}).state,'no_snapshot')
  assert.deepEqual(adCopyOptions(store).complexes.map(c=>c.complex_no),['1','2'])
  save('empty','ok',[])
  store.db.prepare("INSERT INTO jobs(id,created_at,status) VALUES ('stale','2020-01-01','running')").run()
  assert.equal(similarListings(store,{...criteria,complex_no:'1'}).state,'no_matches')
  assert.equal(store.getJob('stale').status,'running')
})

test('each table is capped at 30 grouped listings and preserves the full count',t=>{
  const {store,save}=setup(t)
  save('many','ok',Array.from({length:64},(_,i)=>({group:String(i),dong:i<32?'104':'105'})))
  const result=similarListings(store,{complex_no:'1',dong:'104',exclusive_m2:84})
  assert.equal(result.same_dong.length,30)
  assert.equal(result.other_dong.length,30)
  assert.equal(result.same_dong_count,32)
  assert.equal(result.other_dong_count,32)
})

test('options count homes across retained rounds and give each registration one direction vote',t=>{
  const {store,save}=setup(t)
  save('expired','ok',[{article:'a',group:'bridge',dong:'998'},{article:'x',group:'bridge'}],'2026-08-23')
  save('first','ok',[
    {article:'a',group:'old',direction:'EE'},
    {article:'b',group:'old',direction:'SS'},
    {article:'only-old',group:'same-name',dong:'103동',area:59,name:'59A'},
  ],'2026-08-24')
  save('second','ok',[
    {article:'b',group:'new',direction:'SS'},
    {article:'c',group:'new',direction:'EE'},
    {article:'tie-a',group:'tie',direction:'NN'},
    {article:'tie-b',group:'tie',direction:'WW'},
    {article:'unknown',group:'same-name',direction:'??'},
    {article:'x',group:'other-area',name:'84B',direction:'남동향'},
  ])
  save('latest','partial',[
    {article:'c',group:'newest',direction:'EE'},
    {article:'d',group:'newest',direction:'북향'},
  ])
  save('failed','error',[{article:'bad',group:'bad',dong:'999'}])
  save('empty','partial',[])
  const options=adCopyOptions(store,'1',now)
  assert.deepEqual(options.dongs.map(row=>row.dong),['103','104'])
  assert.deepEqual(options.areas.map(row=>[row.exclusive_m2,row.area_name]),[[59,'59A'],[84,'84A'],[84,'84B']])
  assert.deepEqual(options.dong_areas['104'].map(row=>[row.area_name,row.listing_count,row.direction_counts]),[
    ['84A',3,{'동향':1}],['84B',1,{'남동향':1}],
  ])
  assert.equal(options.dong_areas['103'].length,1)
  assert.equal(options.snapshot.id,'latest')
  assert.equal(similarListings(store,{complex_no:'1',dong:'104',exclusive_m2:84}).same_dong_count,1)
  for (const complex of ['2','999',undefined]) {
    const {dongs,areas,dong_areas,line_memory}=adCopyOptions(store,complex,now)
    assert.deepEqual({dongs,areas,dong_areas,line_memory},{dongs:[],areas:[],dong_areas:{},line_memory:[]})
  }
  save('new-ok','ok',[{article:'new',group:'new',dong:'106'}],'2026-11-21')
  assert.deepEqual(adCopyOptions(store,'1',now).dongs.map(row=>row.dong),['103','104','106'])
  const tomorrow=()=>new Date('2026-11-23T00:00:00Z')
  assert.deepEqual(adCopyOptions(store,'1',tomorrow).dongs.map(row=>row.dong),['104','106'])
})
