import { escape } from './listings.js'
import {isRedevelopment,redevelopmentCollectionNotice} from './listing-values.js'

// Keep input and expansion through main-page renders (selection, area and refresh polling).
export function createComplexManager({api,reload,render,onUnauthorized,getMaxGroups=()=>undefined}){
  const state={open:false,link:'',busy:false,error:'',notice:'',deleting:null}
  const nextRefresh='다음 "지금 갱신" 때 매물과 단지 이름이 채워집니다'
  function html(complexes){
    return `<details id="complex-manager"${state.open?' open':''}><summary>단지 관리 (${complexes.length}/20)</summary><div class="complex-manager-body"><form id="complex-add-form"><label for="complex-link">네이버 부동산 단지·재개발 구역 링크</label><div class="complex-add-row"><input id="complex-link" name="link" type="text" value="${escape(state.link)}" required maxlength="2000" aria-describedby="complex-help complex-error" ${state.busy?'disabled':''}><button type="submit" class="primary" ${state.busy?'disabled':''}>추가</button></div><p id="complex-help" class="muted">네이버 부동산에서 단지나 재개발 구역을 열고 주소창 링크를 붙여 넣으세요</p><p id="complex-error" role="alert">${escape(state.error)}</p><p id="complex-notice" role="status" aria-live="polite">${escape(state.notice)}</p></form>${complexes.some(isRedevelopment)?`<p class="collection-state" role="status">${redevelopmentCollectionNotice(getMaxGroups())}</p>`:''}<ul class="complex-list">${complexes.map(c=>`<li><div><strong>${escape(c.name)}</strong><span class="muted">${isRedevelopment(c)?`재개발 · 구역 번호 ${escape(c.source_no)}`:`번호 ${escape(c.complex_no)}`}</span>${isRedevelopment(c)&&c.name===`재개발 구역 ${c.source_no}`?'<p class="muted">다음 갱신 뒤 이름·매물이 채워짐</p>':c.name===`단지 ${c.complex_no}`?'<p class="muted">다음 갱신 때 이름이 채워집니다</p>':''}</div><button type="button" data-delete-complex="${escape(c.complex_no)}" data-complex-name="${escape(c.name)}" aria-label="${escape(c.name)} 삭제" ${state.busy?'disabled':''}>삭제</button></li>`).join('')}</ul>${complexes.length?'':'<p class="empty">등록된 단지가 없습니다. 위에 단지 링크를 넣어 추가해 주세요.</p>'}</div></details><dialog id="complex-delete-dialog" aria-labelledby="complex-delete-title"><form method="dialog"><h2 id="complex-delete-title">단지를 삭제할까요?</h2><p id="complex-delete-name"></p><p>목록에서 숨깁니다. 저장된 매물 기록은 남고, 같은 링크를 다시 넣으면 되살아납니다.</p><div class="dialog-actions"><button value="cancel" autofocus>취소</button><button value="confirm" class="primary">삭제</button></div></form></dialog>`
  }
  function bind(root){
    const input=root.querySelector('#complex-link'),dialog=root.querySelector('#complex-delete-dialog')
    root.querySelector('#complex-manager').ontoggle=event=>{state.open=event.target.open}
    input.oninput=event=>{state.link=event.target.value}
    async function mutate(path,options){
      if(state.busy)return
      state.busy=true;state.open=true;state.error='';state.notice='';render()
      let expired=false
      try{
        const result=await api(path,options)
        await reload(result.complex?.complex_no)
        state.link=''
        state.notice=options.method==='POST'?`${result.restored?'단지를 되살렸습니다. ':''}${isRedevelopment(result.complex)?`재개발 구역을 등록했습니다. 다음 갱신 뒤 이름·매물이 채워짐. ${redevelopmentCollectionNotice(getMaxGroups())}`:nextRefresh}`:'목록에서 숨겼습니다. 같은 링크로 다시 추가하면 되살아납니다.'
      }catch(error){
        if(error.status===401){expired=true;onUnauthorized()}
        else state.error=error.message
      }finally{
        state.busy=false
        if(!expired){render();root.querySelector('#complex-link').focus()}
      }
    }
    root.querySelector('#complex-add-form').onsubmit=event=>{
      event.preventDefault()
      const link=input.value
      return mutate('/api/complexes',{method:'POST',body:{link}})
    }
    const showDelete=()=>{root.querySelector('#complex-delete-name').textContent=state.deleting.name;dialog.returnValue='cancel';dialog.showModal()}
    root.querySelectorAll('[data-delete-complex]').forEach(button=>button.onclick=()=>{
      if(state.busy)return
      state.deleting={no:button.dataset.deleteComplex,name:button.dataset.complexName}
      showDelete()
    })
    dialog.onclose=()=>{
      if(root.querySelector('#complex-delete-dialog')!==dialog)return
      const target=state.deleting;state.deleting=null
      if(dialog.returnValue==='confirm'&&target)return mutate(`/api/complexes/${encodeURIComponent(target.no)}`,{method:'DELETE'})
    }
    if(state.deleting)showDelete()
  }
  return {html,bind}
}
