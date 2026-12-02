import {randomUUID} from 'node:crypto'
import {confirmLineMemory,initializeLineMemory} from './line-memory.js'

export function initializeAdCopy(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ad_copy_requests (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      complex_no TEXT,
      complex_name TEXT NOT NULL,
      input_json TEXT NOT NULL,
      references_json TEXT NOT NULL,
      template_version TEXT NOT NULL,
      prompt_version TEXT,
      chosen_candidate_id TEXT REFERENCES ad_copy_candidates(id),
      final_json TEXT,
      copied_at TEXT
    );
    CREATE TABLE IF NOT EXISTS ad_copy_candidates (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL REFERENCES ad_copy_requests(id),
      source TEXT NOT NULL CHECK(source IN ('template','llm')),
      candidate_key TEXT NOT NULL,
      model TEXT,
      effort TEXT,
      status TEXT NOT NULL CHECK(status IN ('pending','ok','failed')),
      fields_json TEXT,
      lines_json TEXT,
      raw_text TEXT,
      ms INTEGER,
      error_code TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      finished_at TEXT
    );
  `)
  db.transaction(()=>{
    if (!db.pragma('table_info(ad_copy_candidates)').some(column=>column.name==='lines_json')) {
      db.exec('ALTER TABLE ad_copy_candidates ADD COLUMN lines_json TEXT')
    }
  }).immediate()
  initializeLineMemory(db)
}

export function createAdCopyStore(db, now=()=>new Date()) {
  const create=db.transaction((input,references,template,identity,requestDate=now())=>{
    const requestId=randomUUID(), candidateId=randomUUID(), timestamp=requestDate.toISOString()
    db.prepare(`INSERT INTO ad_copy_requests (id,created_at,complex_no,complex_name,input_json,references_json,template_version)
      VALUES (?,?,?,?,?,?,?)`).run(requestId,timestamp,input.complex_no,input.complex_name,
      JSON.stringify(input),JSON.stringify(references),template.version)
    db.prepare(`INSERT INTO ad_copy_candidates (id,request_id,source,candidate_key,status,fields_json,lines_json,ms,created_at,finished_at)
      VALUES (?,?,'template',?,'ok',?,?,0,?,?)`).run(candidateId,requestId,template.version,
      JSON.stringify(template.fields),JSON.stringify({lines:template.lines,invalid_count:0}),timestamp,timestamp)
    const line_memory=confirmLineMemory(db,input,identity,requestId,timestamp)
    return {request_id:requestId,template:{id:candidateId,...template},line_memory}
  })
  function recordCopy(requestId,candidateId,fields) {
    const timestamp=now().toISOString()
    const {changes}=db.prepare(`UPDATE ad_copy_requests SET chosen_candidate_id=?,final_json=?,copied_at=?
      WHERE id=? AND EXISTS (SELECT 1 FROM ad_copy_candidates WHERE id=? AND request_id=? AND status='ok')`)
      .run(candidateId,JSON.stringify(fields),timestamp,requestId,candidateId,requestId)
    return changes?timestamp:null
  }
  const addCandidates=db.transaction((requestId,promptVersion,candidates)=>{
    db.prepare('UPDATE ad_copy_requests SET prompt_version=? WHERE id=?').run(promptVersion,requestId)
    const timestamp=now().toISOString()
    const insert=db.prepare(`INSERT INTO ad_copy_candidates
      (id,request_id,source,candidate_key,model,effort,status,created_at)
      VALUES (?,?,'llm',?,?,?,'pending',?)`)
    return candidates.map(candidate=>{
      const id=randomUUID()
      insert.run(id,requestId,candidate.id,candidate.model,candidate.effort,timestamp)
      return {id,source:'llm',candidate_key:candidate.id,model:candidate.model,effort:candidate.effort,status:'pending'}
    })
  })
  function interruptPending(message) {
    db.prepare(`UPDATE ad_copy_candidates
      SET status='failed', error_code='interrupted', error_message=?, finished_at=?
      WHERE status='pending'`).run(message,now().toISOString())
  }
  function finish(id,{status,fields,lines,invalid_count,raw_text=null,ms,error_code=null,error_message=null}) {
    db.prepare(`UPDATE ad_copy_candidates
      SET status=?, fields_json=?, lines_json=?, raw_text=?, ms=?, error_code=?, error_message=?, finished_at=?
      WHERE id=? AND status='pending'`).run(status,fields?JSON.stringify(fields):null,
      lines?JSON.stringify({lines,invalid_count}):null,raw_text,ms,
      error_code,error_message,now().toISOString(),id)
  }
  function candidates(requestId) {
    if (!db.prepare('SELECT 1 FROM ad_copy_requests WHERE id=?').get(requestId))return null
    const rows=db.prepare(`SELECT id,source,candidate_key,model,effort,status,fields_json,lines_json,raw_text,ms,error_code,
      error_message, created_at,finished_at FROM ad_copy_candidates WHERE request_id=? ORDER BY rowid`).all(requestId)
    return rows.map(({fields_json,lines_json,...row})=>({
      ...row,fields:JSON.parse(fields_json),...(JSON.parse(lines_json)??{lines:null,invalid_count:0}),
    }))
  }
  function stats(days) {
    const cutoff=new Date(now().getTime()-days*86400000).toISOString()
    const rows=db.prepare(`SELECT c.source,c.candidate_key,MAX(c.model) AS model,MAX(c.effort) AS effort,
      SUM(c.status='ok') AS success,SUM(c.status='failed') AS failed,
      COUNT(CASE WHEN r.chosen_candidate_id=c.id THEN 1 END) AS chosen,AVG(c.ms) AS average_ms
      FROM ad_copy_requests r JOIN ad_copy_candidates c ON c.request_id=r.id
      WHERE r.created_at>=? GROUP BY c.source,c.candidate_key
      ORDER BY c.source='template' DESC,c.candidate_key`).all(cutoff)
    const {count}=db.prepare(`SELECT COUNT(*) AS count FROM ad_copy_requests
      WHERE created_at>=? AND copied_at IS NULL`).get(cutoff)
    return {days,uncopied_requests:count,
      candidates:rows.map(row=>({...row,selection_rate:row.success?row.chosen/row.success:null}))}
  }
  return {create,recordCopy,addCandidates,interruptPending,finish,candidates,stats}
}
