export function initializeMessagePolish(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS message_polish_runs (
      id TEXT PRIMARY KEY,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      outcome TEXT NOT NULL CHECK(outcome IN ('running','ok','rejected','failed','cancelled','interrupted')),
      error_code TEXT,
      check_codes TEXT NOT NULL DEFAULT '[]',
      listing_count INTEGER NOT NULL,
      links INTEGER NOT NULL CHECK(links IN (0,1)),
      prompt_version TEXT NOT NULL,
      candidate TEXT,
      agent TEXT,
      model TEXT,
      effort TEXT,
      route_source TEXT,
      input_tokens INTEGER,
      output_tokens INTEGER,
      ms INTEGER,
      queue_ms INTEGER,
      template_chars INTEGER NOT NULL,
      output_chars INTEGER
    );
  `)
}

export function createMessagePolishStore(db) {
  const recover=db.prepare(`
    UPDATE message_polish_runs SET outcome='interrupted', error_code='interrupted', finished_at=?
    WHERE outcome='running'
  `)
  const start=db.prepare(`
    INSERT INTO message_polish_runs(id,started_at,outcome,listing_count,links,prompt_version,candidate,template_chars)
    VALUES (@id,@started_at,'running',@listing_count,@links,@prompt_version,@candidate,@template_chars)
  `)
  const finish=db.prepare(`
    UPDATE message_polish_runs SET finished_at=@finished_at, outcome=@outcome, error_code=@error_code,
      check_codes=@check_codes, candidate=COALESCE(@candidate,candidate), agent=@agent, model=@model, effort=@effort,
      route_source=@route_source, input_tokens=@input_tokens, output_tokens=@output_tokens, ms=@ms, queue_ms=@queue_ms,
      output_chars=@output_chars WHERE id=@id AND outcome='running'
  `)
  const interrupted=db.prepare("SELECT finished_at FROM message_polish_runs WHERE id=? AND outcome='interrupted'")
  return {
    recover:timestamp=>recover.run(timestamp),
    start:run=>start.run(run),
    finish(id,{finishedAt,state,errorCode=null,checkCodes=[],metadata={},outputChars=null}) {
      const {
        candidate=null,agent=null,model=null,effort=null,route_source=null,
        input_tokens=null,output_tokens=null,ms=null,queue_ms=null,
      }=metadata
      finish.run({
        id,finished_at:finishedAt,outcome:state,error_code:errorCode,check_codes:JSON.stringify(checkCodes),
        candidate,agent,model,effort,route_source,input_tokens,output_tokens,ms,queue_ms,output_chars:outputChars,
      })
    },
    interrupted:id=>interrupted.get(id),
  }
}
