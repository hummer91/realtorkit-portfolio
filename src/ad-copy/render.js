import {escape} from '../listings.js'
import {adCopyTextLength} from './template.js'

const statuses={changed:'바꾼 줄',added:'더한 줄',excluded:'빼 둔 줄',omitted:'AI가 뺀 줄'}
const sourceLabels={
  type:'타입',trade:'거래·가격',dong_floor:'동·층',direction:'향',options:'옵션',
  other_options:'기타 옵션',repair:'수리',move_in:'입주',balance:'잔금',special:'특이사항',
  headline:'꾸밈말',references:'유사 매물 문구',
}
const exclusionLabels={new_number:'입력에 없는 숫자',evaluation:'입력에 없는 평가 표현',phone:'전화번호 형태'}
const knownLabels=(keys,labels)=>(keys??[]).filter(key=>Object.hasOwn(labels,key)).map(key=>labels[key]).join(' · ')

export function copyText(fields,id) {
  if (id!==undefined)return fields[id]??''
  return [fields.title,fields.detail].filter(value=>value?.trim()).join('\n\n')
}

export function isLegacyCandidate(candidate) {
  return Boolean(candidate?.fields&&Object.hasOwn(candidate.fields,'feature')&&!Object.hasOwn(candidate.fields,'title'))
}

function renderLine(line) {
  const {status,text,original,sources,reason,flags}=line
  const hasReason=status==='changed'||status==='added'
  const source=hasReason?knownLabels(sources,sourceLabels):''
  const why=reason?.trim()||'사유 없음'
  return `<li data-status="${status}">
    <p><strong>${statuses[status]}</strong> · ${escape(text)}</p>
    ${original?`<p class="line-note">원래: ${escape(original)}</p>`:''}
    ${source?`<p class="line-note">근거: ${escape(source)}</p>`:''}
    ${hasReason?`<p class="line-note">${why==='사유 없음'?why:'사유: '+escape(why)}</p>`:''}
    ${status==='excluded'?`<p class="line-note">제외 이유: ${knownLabels(flags,exclusionLabels)||'사유 없음'}</p>`:''}
  </li>`
}

export function renderCandidateContent({fields,lines,invalid_count}) {
  if (!fields||typeof fields.title!=='string'||typeof fields.detail!=='string')return ''
  const counts={changed:0,added:0,excluded:0,omitted:0}
  const annotations=[]
  for (const line of lines??[]) {
    if (!Object.hasOwn(counts,line.status))continue
    counts[line.status]++
    annotations.push(renderLine(line))
  }
  const summary=Object.entries(counts).map(([status,count])=>`${statuses[status]} ${count}`).join(' · ')
  return `<p class="candidate-title">${escape(fields.title||'제목 없음')}</p>
    <p class="candidate-summary">${summary}</p>
    ${invalid_count>0?`<p class="candidate-summary">형식이 틀린 줄 ${escape(invalid_count)}개</p>`:''}
    ${annotations.length?`<ul class="candidate-lines">${annotations.join('')}</ul>`:''}
    <details><summary>전체 글 보기</summary><pre>${escape(copyText(fields))}</pre></details>`
}

export function copyFieldStatus(value,{kind,maxChars}) {
  const length=adCopyTextLength(value)
  return {
    length,
    overLimit:maxChars!==null&&length>maxChars,
    hasLineBreak:kind==='line'&&/[\r\n\u2028\u2029]/.test(value),
  }
}
