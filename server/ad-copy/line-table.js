import {createHash} from 'node:crypto'
import {StoreError} from '../db.js'
import {adCopyOptions} from './similar.js'
import {
  isExclusiveArea,isFloorRange,isLine,isLineDirection,lineKey,listLineMemory,memoryKey,normalizeLineDong,sameMemory,writeLineMemory,
} from './line-memory.js'

const columns=['단지번호','단지','동','라인','타입','전용㎡','향','층범위','출처URL','메모']
const detailLimit=50
const reasons={
  invalid_columns:'열 개수가 머리줄과 다릅니다.',
  uncollected_complex:'수집하지 않는 단지',
  invalid_dong:'동 값 오류',
  invalid_line:'두 자리 라인 형식 오류',
  invalid_type:'타입 20자 초과',
  invalid_area:'전용㎡ 범위 오류',
  invalid_direction:'8방위 향 값 오류',
  invalid_floor_range:'층범위 형식 오류',
  invalid_url:'출처 URL 형식 또는 길이 오류',
  invalid_memo:'메모 500자 초과',
  missing_values:'값 없음',
  duplicate:'중복',
  overlapping_floor_range:'층범위 겹침',
}

const invalid=message=>{throw new StoreError('invalid_line_table',400,message)}
const stale=()=>new StoreError('line_memory_changed',409,'그 사이 기억이 바뀌었어요. 다시 미리 보기를 눌러 주세요.')

function parseCsv(csv) {
  if (typeof csv!=='string'||!csv.trim())invalid('CSV 파일이 비어 있습니다.')
  if (Buffer.byteLength(csv,'utf8')>1024*1024)invalid('CSV는 1MB까지 가져올 수 있습니다.')
  const input=csv.replace(/^\uFEFF/,'')
  const rows=[]
  let cells=[],field='',quoted=false,closed=false,line=1,start=1
  const finishField=()=>{
    cells.push(field)
    field=''
    closed=false
  }
  const finishRow=()=>{
    finishField()
    rows.push({cells,line_number:start})
    if (rows.length>5001)invalid('CSV는 머리줄을 빼고 5,000줄까지 가져올 수 있습니다.')
    cells=[]
  }
  for (let i=0;i<input.length;i++) {
    const char=input[i]
    if (char==='\r'||char==='\n') {
      if (char==='\r'&&input[i+1]==='\n')i++
      if (quoted)field+='\n'
      else finishRow()
      line++
      if (!quoted)start=line
    } else if (quoted) {
      if (char!=='"')field+=char
      else if (input[i+1]==='"') {
        field+='"'
        i++
      } else {
        quoted=false
        closed=true
      }
    } else if (char===',')finishField()
    else if (char==='"'&&!field&&!closed)quoted=true
    else if (closed||char==='"')invalid(`CSV ${line}줄의 따옴표를 확인해 주세요.`)
    else field+=char
  }
  if (quoted)invalid(`CSV ${start}줄의 따옴표를 확인해 주세요.`)
  if (field||closed||cells.length)finishRow()

  const header=rows.shift()?.cells.map(value=>value.trim())
  if (header?.length!==columns.length||!columns.every(column=>header.includes(column))) {
    invalid('CSV 머리줄의 10개 열 이름을 확인해 주세요.')
  }
  const data=rows.filter(({cells})=>cells.length!==1||cells[0].trim())
  if (!data.length)invalid('CSV에 가져올 줄이 없습니다.')
  const order=columns.map(column=>header.indexOf(column))
  return data.map(row=>({...row,cells:row.cells.length===columns.length?order.map(i=>row.cells[i].trim()):null}))
}

function parseFloors(value) {
  if (!value)return [0,0]
  const match=/^(\d{1,2})(?:-(\d{1,2}))?$/.exec(value)
  if (!match)return [NaN,NaN]
  const from=Number(match[1])
  const to=Number(match[2]??match[1])
  return from>0?[from,to]:[NaN,NaN]
}

function isSourceUrl(value) {
  return value.length<=500&&(!value||value.split(' | ').every(part=>{
    if (!/^https?:\/\/[^\s|\\]+$/i.test(part))return false
    return URL.canParse(part)
  }))
}

function validate(row,complexes) {
  if (!row.cells)return {...row,reason:'invalid_columns'}
  const [complex_no,,rawDong,line,type_name,rawArea,direction,rawFloors,source_url,memo]=row.cells
  const dong=normalizeLineDong(rawDong)
  const exclusive_m2=rawArea&&/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(rawArea)?Number(rawArea):null
  const [floor_from,floor_to]=parseFloors(rawFloors)
  const checks=[
    [complexes.has(complex_no),'uncollected_complex'],
    [Boolean(dong),'invalid_dong'],
    [isLine(line),'invalid_line'],
    [type_name.length<=20,'invalid_type'],
    [!rawArea||isExclusiveArea(exclusive_m2),'invalid_area'],
    [isLineDirection(direction),'invalid_direction'],
    [isFloorRange(floor_from,floor_to),'invalid_floor_range'],
    [isSourceUrl(source_url),'invalid_url'],
    [memo.length<=500,'invalid_memo'],
    [Boolean(type_name||exclusive_m2||direction),'missing_values'],
  ]
  const failure=checks.find(([valid])=>!valid)
  if (failure)return {line_number:row.line_number,reason:failure[1]}
  return {line_number:row.line_number,next:{complex_no,dong,line,type_name,exclusive_m2,direction,
    floor_from,floor_to,source_url,memo,source:'table',area_name:'',supply_pyeong:null}}
}

function markDuplicates(rows) {
  const keys=new Map()
  for (const row of rows) {
    if (row.reason)continue
    const key=memoryKey(row.next)
    const other=keys.get(key)
    if (other)row.reason=other.reason='duplicate'
    else keys.set(key,row)
  }
}

function markOverlaps(rows,existing) {
  const rangesByLine=new Map()
  for (const row of rows) {
    if (row.reason||!row.next.floor_from)continue
    const key=lineKey(row.next)
    if (!rangesByLine.has(key))rangesByLine.set(key,[])
    rangesByLine.get(key).push(row)
  }
  const savedByLine=new Map()
  for (const row of existing.values()) {
    if (!row.floor_from)continue
    const key=lineKey(row)
    if (!savedByLine.has(key))savedByLine.set(key,[])
    savedByLine.get(key).push(row)
  }
  for (const [key,ranges] of rangesByLine) {
    ranges.sort((a,b)=>a.next.floor_from-b.next.floor_from)
    let furthest=null
    for (const row of ranges) {
      const {floor_from,floor_to}=row.next
      if (furthest&&floor_from<=furthest.next.floor_to)row.reason=furthest.reason='overlapping_floor_range'
      if (!furthest||floor_to>furthest.next.floor_to)furthest=row
      if (savedByLine.get(key)?.some(saved=>floor_from<=saved.floor_to&&saved.floor_from<=floor_to&&
          (floor_from!==saved.floor_from||floor_to!==saved.floor_to)))row.reason='overlapping_floor_range'
    }
  }
}

function sharedCharacters(type,name) {
  const letters=name.toUpperCase().match(/[\p{L}\p{N}]/gu)??[]
  let score=0
  for (const char of type.toUpperCase()) {
    const index=letters.indexOf(char)
    if (index!==-1) {
      letters.splice(index,1)
      score++
    }
  }
  return score
}

function matchArea(row,areas) {
  if (row.exclusive_m2===null)return
  const candidates=areas.filter(area=>Math.abs(area.exclusive_m2-row.exclusive_m2)<=0.05+1e-9)
  const [match]=candidates.map(area=>({area,score:sharedCharacters(row.type_name,area.area_name)}))
    .sort((a,b)=>b.score-a.score||b.area.listing_count-a.area.listing_count)
  if (match) {
    row.area_name=match.area.area_name
    row.supply_pyeong=match.area.supply_pyeong
  }
}

function compareRows(store,parsed,now) {
  const complexes=new Set(store.getComplexes().filter(complex=>complex.kind==='complex').map(complex=>complex.complex_no))
  const rows=parsed.map(row=>validate(row,complexes))
  const touched=new Set(rows.filter(row=>!row.reason).map(row=>row.next.complex_no))
  const existing=new Map()
  for (const complexNo of [...touched].sort()) {
    for (const row of listLineMemory(store.db,complexNo))existing.set(memoryKey(row),row)
  }

  markDuplicates(rows)
  markOverlaps(rows,existing)

  const areas=new Map()
  const counts={inserted:0,updated:0,unchanged:0,confirmed_kept:0,skipped:0}
  const skipped_by_reason={}
  const changes=[],skipped_rows=[]
  for (const row of rows) {
    if (row.reason) {
      counts.skipped++
      skipped_by_reason[row.reason]=(skipped_by_reason[row.reason]??0)+1
      skipped_rows.push({line_number:row.line_number,reason:row.reason,message:reasons[row.reason]})
      continue
    }
    const {next,line_number}=row
    const previous=existing.get(memoryKey(next))??null
    if (previous?.source==='confirmed') {
      counts.confirmed_kept++
      continue
    }
    const {complex_no}=next
    if (next.exclusive_m2!==null) {
      if (!areas.has(complex_no))areas.set(complex_no,adCopyOptions(store,complex_no,now).areas)
      matchArea(next,areas.get(complex_no))
    }
    if (previous&&sameMemory(previous,next))counts.unchanged++
    else {
      const status=previous?'updated':'inserted'
      counts[status]++
      changes.push({line_number,status,previous,next})
    }
  }
  return {counts,skipped_by_reason,changes,skipped_rows,existing:[...existing.values()]}
}

export function importLineTable(store,{csv,dry_run,preview_hash}={},now=()=>new Date()) {
  if (typeof dry_run!=='boolean')invalid('미리 보기 또는 가져오기를 선택해 주세요.')
  const rows=parseCsv(csv)
  if (!dry_run&&(typeof preview_hash!=='string'||!/^[a-f0-9]{64}$/.test(preview_hash)))throw stale()

  const time=now()
  const compare=()=>{
    const {counts,skipped_by_reason,changes,skipped_rows,existing}=compareRows(store,rows,()=>time)
    const hash=createHash('sha256').update(JSON.stringify([csv,existing,counts,changes,skipped_rows])).digest('hex')
    if (!dry_run&&preview_hash!==hash)throw stale()
    return {hash,counts,skipped_by_reason,changes,skipped_rows}
  }
  // Warm history before taking a write lock. Compare again inside the write transaction.
  const preview=store.db.transaction(compare)()
  const result=dry_run?preview:store.db.transaction(()=>{
    const plan=compare()
    const timestamp=now().toISOString()
    for (const {previous,next} of plan.changes)writeLineMemory(store.db,{...next,
      created_at:previous?.created_at??timestamp,updated_at:timestamp,last_request_id:null})
    return plan
  }).immediate()
  const {hash,counts,skipped_by_reason,changes,skipped_rows}=result
  return {preview_hash:hash,counts,skipped_by_reason,changes:changes.slice(0,detailLimit),skipped_rows:skipped_rows.slice(0,detailLimit)}
}
