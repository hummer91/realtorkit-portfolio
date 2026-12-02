import { test } from 'node:test'
import assert from 'node:assert/strict'

// Small DOM port: the real browser behaviour was checked in the production project.
async function harness(options={}){
  const {createComplexManager}=await import('../src/complex-manager.js')
  const nodes=new Map(),calls=[],reloads=[],renders=[],unauthorized=[]
  for(const id of ['#complex-manager','#complex-add-form','#complex-link','#complex-delete-dialog','#complex-delete-name'])nodes.set(id,{value:'',open:false,returnValue:'',focus(){this.focused=true},showModal(){this.open=true}})
  const remove={dataset:{deleteComplex:'12345',complexName:'새 단지'}}
  const root={querySelector:s=>nodes.get(s),querySelectorAll:()=>[remove]}
  const manager=createComplexManager({api:async(...args)=>{calls.push(args);if(options.error)throw options.error;return args[1].method==='DELETE'?{ok:true}:{complex:options.complex||{complex_no:'12345'},restored:Boolean(options.restored)}},reload:async no=>{reloads.push(no);if(options.reloadError)throw options.reloadError},render:()=>renders.push(manager.html([])),onUnauthorized:()=>unauthorized.push(true)})
  manager.bind(root)
  const submit=async(value='https://fin.land.naver.com/complexes/12345')=>{nodes.get('#complex-link').value=value;nodes.get('#complex-link').oninput({target:{value}});await nodes.get('#complex-add-form').onsubmit({preventDefault(){}})}
  return {manager,nodes,remove,calls,reloads,renders,unauthorized,submit}
}
test('manager renders accessible collapsible count, placeholder hint, escaped names, confirmation and empty state',async()=>{
  const {manager}=await harness()
  const html=manager.html([{complex_no:'12345',name:'단지 12345'},{complex_no:'99',name:'<img src=x>'}])
  assert.match(html,/단지 관리 \(2\/20\)/);assert.match(html,/<details[^>]*id="complex-manager"/)
  assert.match(html,/<label for="complex-link">/);assert.match(html,/다음 갱신 때 이름이 채워집니다/)
  assert.match(html,/&lt;img src=x&gt;/);assert.equal(html.includes('<img'),false)
  assert.match(html,/<dialog[^>]*aria-labelledby="complex-delete-title"/)
  assert.match(html,/목록에서 숨깁니다. 저장된 매물 기록은 남고, 같은 링크를 다시 넣으면 되살아납니다./)
  assert.match(manager.html([]),/등록된 단지가 없습니다/)
})
test('submit saves link once, reloads/selects added complex, announces manual next refresh without creating a job',async()=>{
  const h=await harness();await h.submit()
  assert.deepEqual(h.calls,[['/api/complexes',{method:'POST',body:{link:'https://fin.land.naver.com/complexes/12345'}}]])
  assert.deepEqual(h.reloads,['12345']);assert.match(h.manager.html([]),/다음 &quot;지금 갱신&quot; 때 매물과 단지 이름이 채워집니다/)
  assert.match(h.manager.html([]),/id="complex-manager" open/);assert.match(h.manager.html([]),/id="complex-link"[^>]*value=""/)
  assert.match(h.renders[0],/disabled/)
})
test('delete requires confirmation; cancel does not mutate; confirm hides and reloads list',async()=>{
  const h=await harness(),dialog=h.nodes.get('#complex-delete-dialog')
  h.remove.onclick();assert.equal(dialog.open,true);assert.equal(h.nodes.get('#complex-delete-name').textContent,'새 단지')
  dialog.returnValue='cancel';await dialog.onclose();assert.deepEqual(h.calls,[])
  h.remove.onclick();dialog.returnValue='confirm';await dialog.onclose()
  assert.deepEqual(h.calls,[['/api/complexes/12345',{method:'DELETE'}]]);assert.deepEqual(h.reloads,[undefined])
  assert.match(h.manager.html([]),/목록에서 숨겼습니다/)
})
test('restore preserves selected complex and shows restored notice',async()=>{
  const h=await harness({restored:true});await h.submit('12345');assert.deepEqual(h.reloads,['12345']);assert.match(h.manager.html([]),/되살렸습니다/)
})
for(const [code,status,message] of [['invalid_link',400,'단축 링크는 열어 봐야 단지를 알 수 있습니다.'],['duplicate',409,'이미 등록된 단지입니다'],['limit_reached',409,'단지는 20개까지 등록할 수 있습니다']])test(`${code}: shows escaped API guidance, retains input and allows retry`,async()=>{
  const h=await harness({error:Object.assign(new Error(message+' <tag>'),{code,status})});await h.submit('bad-link')
  const html=h.manager.html([]);assert.match(html,/role="alert"/);assert.ok(html.includes(message+' &lt;tag&gt;'));assert.match(html,/value="bad-link"/);assert.deepEqual(h.reloads,[]);assert.equal(html.includes(' disabled'),false)
})
test('401 from add or list reload returns to login',async()=>{
  for(const options of [{error:Object.assign(new Error('로그인'),{status:401})},{reloadError:Object.assign(new Error('로그인'),{status:401})}]){const h=await harness(options);await h.submit();assert.equal(h.unauthorized.length,1)}
})
test('in-flight mutation blocks duplicate submits and dialog opens',async()=>{
  const {createComplexManager}=await import('../src/complex-manager.js');let resolve,calls=0
  const manager=createComplexManager({api:()=>{calls++;return new Promise(r=>{resolve=r})},reload:async()=>{},render:()=>{},onUnauthorized:()=>{}})
  const nodes=new Map(['#complex-manager','#complex-add-form','#complex-link','#complex-delete-dialog','#complex-delete-name'].map(s=>[s,{value:'12345',focus(){},showModal(){throw Error('must stay closed')}}]))
  const button={dataset:{deleteComplex:'12345'}};manager.bind({querySelector:s=>nodes.get(s),querySelectorAll:()=>[button]})
  const event={preventDefault(){}};const pending=nodes.get('#complex-add-form').onsubmit(event);await nodes.get('#complex-add-form').onsubmit(event);button.onclick();assert.equal(calls,1)
  resolve({complex:{complex_no:'12345'},restored:false});await pending
})
test('a completed refresh rerender preserves pending deletion confirmation and cancel remains safe',async()=>{
  const h=await harness();h.remove.onclick()
  // Main replaces its DOM when refresh polling finishes, then binds the manager again.
  const nextDialog={open:false,returnValue:'',showModal(){this.open=true}},nextName={textContent:''}
  h.nodes.set('#complex-delete-dialog',nextDialog);h.nodes.set('#complex-delete-name',nextName)
  h.manager.bind({querySelector:s=>h.nodes.get(s),querySelectorAll:()=>[h.remove]})
  assert.equal(nextDialog.open,true);assert.equal(nextName.textContent,'새 단지')
  nextDialog.returnValue='cancel';await nextDialog.onclose();assert.deepEqual(h.calls,[])
})
test('관리 목록은 재개발 유형·원본 번호·임시 이름과 거래별 한도 수집을 안내한다',async()=>{
 const {manager}=await harness()
 const html=manager.html([{complex_no:'redevelopment:900201',kind:'redevelopment',source_no:'900201',name:'재개발 구역 900201'}])
 assert.match(html,/재개발/);assert.match(html,/구역 번호 900201/)
 assert.match(html,/다음 갱신 뒤 이름·매물이 채워짐/);assert.match(html,/재개발은 거래유형별로.*한도/);assert.doesNotMatch(html,/첫 페이지만/)
 assert.doesNotMatch(html,/갱신 대상에서 제외/)
 assert.doesNotMatch(html,/>번호 redevelopment:/)
})
test('구역 추가는 다음 갱신을 알리고 인코딩한 내부 키로만 삭제한다',async()=>{
 const complex={complex_no:'redevelopment:900201',kind:'redevelopment',source_no:'900201',name:'재개발 구역 900201'}
 const h=await harness({complex});await h.submit('redevelopment-link')
 assert.deepEqual(h.reloads,[complex.complex_no])
 assert.match(h.manager.html([complex]),/role="status" aria-live="polite">[^<]*재개발[^<]*다음 갱신/)
 assert.doesNotMatch(h.manager.html([complex]),/갱신 대상에서 제외/)
 assert.equal(h.nodes.get('#complex-link').focused,true)
 h.remove.dataset.deleteComplex=complex.complex_no;h.remove.dataset.complexName=complex.name
 h.remove.onclick();h.nodes.get('#complex-delete-dialog').returnValue='confirm';await h.nodes.get('#complex-delete-dialog').onclose()
 assert.equal(h.calls[1][0],'/api/complexes/redevelopment%3A900201')
})
