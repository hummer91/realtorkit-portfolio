import detailConfig from '../../config/ad-copy-detail.json' with {type:'json'}
import {adCopyPhonePattern,adCopyTextLength,redactAdCopyPrivateText,renderDetail} from '../../src/ad-copy/template.js'

export const sourceKeys=[
  'type','trade','dong_floor','direction','options','other_options','repair','move_in',
  'balance','special','headline','references',
]

const numberPattern=/(?<!\d)\d+(?:,\d{3})*(?:\.\d+)?\s*(?:[A-Z0-9]*타입|세대|대|곳|개|층|동|억|천|만|원|월|일|년|㎡|평|호(?![재선]))/gu
const evaluationPattern=new RegExp(detailConfig.evaluationWords.join('|'),'gu')
const decoration=/^(?:[#*0-9]\uFE0F?\u20E3|[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji_Modifier}\uFE0F\u200D■\s-])+/u
const lineBreak=/[\r\n\u2028\u2029]/
const sections=new Set(Object.keys(detailConfig.sections).filter(section=>section!=='intro'))
const sources=new Set(sourceKeys)

const evaluateWords=value=>value.match(evaluationPattern)??[]
const numericTerms=value=>value.match(numberPattern)?.map(term=>term.replace(/\s+/g,''))??[]

export function annotateCandidate(raw,template,input,redact=value=>value) {
  let data
  try { data=JSON.parse(raw) }
  catch { return null }
  if (!Array.isArray(data?.lines))return null

  const base=template.lines.filter(line=>sections.has(line.section))
  const byId=new Map(base.map(line=>[line.id,line]))
  const templateTexts=template.lines.map(line=>line.text)
  const clean=value=>redactAdCopyPrivateText(value,input.unit)
  const evaluationInputs=[...templateTexts,clean(input.headline),clean(input.memo)]
  const allowedEvaluation=new Set(evaluationInputs.flatMap(evaluateWords))
  const numberInputs=[...evaluationInputs,template.fields.title,clean(input.type),clean(input.other_options)]
  const allowedNumbers=new Set(numberInputs.flatMap(numericTerms))
  const referenced=new Set()
  const lines=[]
  const copyLines=template.lines.filter(line=>line.section==='intro')
  let invalid_count=0
  let accepted=0

  for(const [index,row] of data.lines.entries()){
    if (!sections.has(row?.section)||typeof row.text!=='string'||lineBreak.test(row.text)){
      invalid_count++
      continue
    }
    const {section}=row
    const text=redact(row.text).replace(decoration,'').trim()
    if (!text||adCopyTextLength(text)>80){
      invalid_count++
      continue
    }
    const from=byId.get(row.from)
    const sameText=line=>line.section===section&&line.text===text
    const same=from&&sameText(from)?from:
      base.find(line=>sameText(line)&&!referenced.has(line.id))??base.find(sameText)
    const original=same??from
    if (original)referenced.add(original.id)
    const status=same?'kept':original&&original.text!==text?'changed':'added'
    const line={id:`ai-${index+1}`,section,text,status,from:original?.id??null}
    if (status==='changed')line.original=original.text
    if (status!=='kept'){
      line.sources=Array.isArray(row.sources)?[...new Set(row.sources.filter(key=>sources.has(key)))]:[]
      const reason=typeof row.reason==='string'?redact(row.reason).trim().replace(/\s+/g,' '):''
      line.reason=[...reason].slice(0,60).join('')||'사유 없음'
    }
    const flags=[]
    if (numericTerms(text).some(term=>!allowedNumbers.has(term)))flags.push('new_number')
    if (evaluateWords(text).some(word=>!allowedEvaluation.has(word)))flags.push('evaluation')
    if (text.match(adCopyPhonePattern))flags.push('phone')
    if (flags.length){
      line.status='excluded'
      line.flags=flags
    } else {
      copyLines.push(line)
      accepted++
    }
    lines.push(line)
  }
  if (!accepted)return null
  for(const line of base){
    if (!referenced.has(line.id))lines.push({...line,status:'omitted'})
  }
  return {fields:{title:template.fields.title,detail:renderDetail(copyLines)},lines,invalid_count}
}
