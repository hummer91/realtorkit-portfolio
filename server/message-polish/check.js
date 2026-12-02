import {listingFacts} from '../../src/customer/message.js'
import {trades} from '../../src/listings.js'
import {containsPhoneNumber} from '../customers/phone.js'

export function polishListings(rows,links) {
  // Match the template's grouping and numbering, including interleaved complexes.
  const groups=new Map()
  for (const row of rows) {
    const key=row.complex_no??row.complex_name
    if (!groups.has(key)) groups.set(key,[])
    groups.get(key).push(row)
  }
  return [...groups.values()].flatMap(group=>group.map(row=>({
    ...listingFacts(row),complex:group[0].complex_name,startsComplex:row===group[0],
  }))).map(({complex,startsComplex,dong,floor,trade,price,area,link},index)=>{
    const facts=[
      {field:'dong',value:dong},{field:'floor',value:floor},{field:'trade',value:trade},
      ...price.split(/ \/ | · /).map(value=>({field:'price',value})),
      ...area.split(' · ').map(value=>({field:value.startsWith('전용 ')?'exclusive_area':'supply_area',value:value.replace(/^(전용|공급) /,'')})),
    ].filter(({value})=>value&&!value.endsWith('정보 없음'))
    return {number:index+1,complex,startsComplex,trade,link:links?link:null,facts}
  })
}

const headingPattern=/^\s*\[(.*)\]\s*$/
const numberPattern=/^\s*(\d+)\./
const number=String.raw`\p{Nd}+(?:[,.]\p{Nd}+)*`
const signedNumber=String.raw`[+−-]?${number}`
const range=String.raw`(?:${signedNumber}|[중저고])\s*\/\s*${signedNumber}층`
const price=String.raw`${signedNumber}억(?:\s*${number}(?:천|백|십)?만)?|${signedNumber}(?:천|백|십)?만`
const metricPattern=new RegExp(String.raw`${range}|${price}|${signedNumber}\s*(?:㎡|평|동|층)`,'gu')
const urlPattern=/(?:\b[a-z][a-z\d+.-]*:\/\/|\b(?:mailto|tel):|(?<![:\w])\/\/)[^\s<>"'`\[\]]+|\b(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,63}(?::\d+)?(?:[/?#][^\s<>"'`\[\]]*)?/gi

function clean(output) {
  const text=output.replace(/\r\n?/g,'\n').trim()
  return (/^```[\w-]*[ \t]*\n([\s\S]*?)\n```$/.exec(text)?.[1]??text).trim()
}

function sections(text) {
  const headings=[],entries=[],outside=[]
  let block=null,heading=null
  for (const line of text.split('\n')) {
    const header=headingPattern.exec(line)
    const numbered=numberPattern.exec(line)
    if (header) {
      headings.push(header[1])
      heading=headings.length-1
      block=null
    } else if (numbered) {
      block={number:numbered[1],heading,lines:[line.slice(numbered[0].length)]}
      entries.push(block)
    } else if (!line.trim()) {
      block=null
      outside.push('')
    } else {
      (block?block.lines:outside).push(line)
    }
  }
  return {headings,entries,outside}
}

const escapeRegex=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
function matchesFact(text,value) {
  return new RegExp(`(?<![\\p{Nd},./])${escapeRegex(value)}(?!\\p{Nd})`,'u').test(text)
}

function locationField(value) {
  if (value.endsWith('동')) return 'dong'
  if (value.endsWith('층')) return 'floor'
  if (value.endsWith('㎡')) return 'exclusive_area'
  if (value.endsWith('평')) return 'supply_area'
  return 'price'
}

export function checkMessagePolish(output,{template,listings,complexNames=[]}) {
  const text=clean(output), reasons=[], checkCodes=[]
  const add=(item,kind,value,field)=>{
    const safeValue=typeof value==='string'&&containsPhoneNumber(value)?null:value
    if (reasons.some(reason=>reason.item===item&&reason.kind===kind&&reason.value===safeValue)) return
    reasons.push({item,kind,value:safeValue})
    checkCodes.push(`${kind}:${item??'-'}:${field}`)
  }
  const rejected=()=>({reasons,checkCodes:[...new Set(checkCodes)]})
  if (!text||text.length>template.length*2) {
    add(null,'length',null,'text')
    return rejected()
  }

  const {headings,entries,outside}=sections(text)
  const expectedHeadings=listings.filter(listing=>listing.startsComplex).map(listing=>listing.complex)
  const orderedNames=[...new Set([...complexNames,...expectedHeadings])].filter(Boolean).sort((a,b)=>b.length-a.length)
  const complexPattern=new RegExp(orderedNames.map(escapeRegex).join('|'),'g')
  if (headings.length!==expectedHeadings.length||headings.some((heading,i)=>heading!==expectedHeadings[i])) {
    add(null,'structure',null,'heading')
  }

  function checkParagraph(lines,listing) {
    const item=listing?.number??null
    const paragraph=lines.join('\n')
    const urls=[]
    const prose=paragraph.replace(urlPattern,match=>{
      urls.push(match)
      return ' '
    })
    const expectedLink=listing?.link??null
    if (expectedLink?urls.length!==1||urls[0]!==expectedLink:urls.length) add(item,'link',expectedLink,'url')

    const masked=prose.replace(complexPattern,name=>{
      if (listing&&listing.complex!==name) add(item,'complex',name,'complex')
      return ' '
    })
    for (const {field,value} of listing?.facts??[]) {
      if (!matchesFact(masked,value)) add(item,'missing',value,field)
    }
    for (const trade of Object.values(trades)) {
      if (listing&&trade!==listing.trade&&masked.includes(trade)) add(item,'trade',trade,'trade')
    }
    const allowedMetrics=new Set((listing?.facts??[]).flatMap(({value})=>value.match(metricPattern)??[]))
    for (const value of masked.match(metricPattern)??[]) {
      if (!allowedMetrics.has(value)) add(item,'extra',value,locationField(value))
    }
    if (containsPhoneNumber(prose)||urls.some(url=>url!==expectedLink&&containsPhoneNumber(url))) add(item,'phone',null,'phone')
  }

  let heading=-1
  for (const [index,listing] of listings.entries()) {
    if (listing.startsComplex) heading++
    const entry=entries[index]
    if (entry?.number!==String(listing.number)||entry.heading!==heading) {
      add(listing.number,'structure',null,'listing')
      continue
    }
    checkParagraph(entry.lines,listing)
  }
  if (entries.length>listings.length) add(null,'structure',null,'listing')
  if (headings.some(containsPhoneNumber)) add(null,'phone',null,'phone')
  checkParagraph(outside)
  return reasons.length?rejected():{text,reasons}
}
