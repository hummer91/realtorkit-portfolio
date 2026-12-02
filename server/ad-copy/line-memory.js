import {directions} from '../parse/directions.js'
import {normalizeDong} from '../../src/ad-copy/template.js'

const directionChoices=new Set(directions.values())
const fields=['exclusive_m2','area_name','supply_pyeong','type_name','direction','source','source_url','memo']

export const normalizeLineDong=value=>typeof value==='string'?normalizeDong(value.replace(/\s+/g,' ')):''
export const isLine=value=>typeof value==='string'&&/^\d{2}$/.test(value)
export const isFloorRange=(from,to)=>Number.isInteger(from)&&Number.isInteger(to)&&
  ((from===0&&to===0)||(from>=1&&from<=to&&to<=99))
export const isExclusiveArea=value=>Number.isFinite(value)&&value>0&&value<=500
export const isLineDirection=value=>value===''||directionChoices.has(value)
export const lineKey=row=>JSON.stringify([row.complex_no,row.dong,row.line])
export const memoryKey=row=>JSON.stringify([row.complex_no,row.dong,row.line,row.floor_from,row.floor_to])
export const sameMemory=(before,after)=>fields.every(field=>before[field]===after[field])

export function initializeLineMemory(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ad_copy_line_memory (
      complex_no TEXT NOT NULL,
      dong TEXT NOT NULL,
      line TEXT NOT NULL,
      floor_from INTEGER NOT NULL,
      floor_to INTEGER NOT NULL,
      exclusive_m2 REAL,
      area_name TEXT NOT NULL,
      supply_pyeong INTEGER,
      type_name TEXT NOT NULL,
      direction TEXT NOT NULL,
      source TEXT NOT NULL CHECK(source IN ('table','confirmed')),
      source_url TEXT NOT NULL,
      memo TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_request_id TEXT REFERENCES ad_copy_requests(id),
      PRIMARY KEY (complex_no,dong,line,floor_from,floor_to)
    );
  `)
}

export function listLineMemory(db,complexNo) {
  return db.prepare(`SELECT * FROM ad_copy_line_memory WHERE complex_no=?
    ORDER BY dong,line,floor_from,floor_to`).all(complexNo)
}

export function deleteLineMemory(db,key) {
  // Prefer the exact key returned by options, then accept the user's dong spelling.
  return db.prepare(`DELETE FROM ad_copy_line_memory WHERE rowid=(
    SELECT rowid FROM ad_copy_line_memory
    WHERE complex_no=@complex_no AND dong IN (@dong,@normalized_dong) AND line=@line
      AND floor_from=@floor_from AND floor_to=@floor_to
    ORDER BY (dong=@dong) DESC LIMIT 1
  )`).run({...key,normalized_dong:normalizeLineDong(key.dong)}).changes>0
}

export function writeLineMemory(db,row) {
  db.prepare(`INSERT INTO ad_copy_line_memory (
      complex_no,dong,line,floor_from,floor_to,exclusive_m2,area_name,supply_pyeong,type_name,direction,source,source_url,memo,
      created_at,updated_at,last_request_id
    ) VALUES (
      @complex_no,@dong,@line,@floor_from,@floor_to,@exclusive_m2,@area_name,@supply_pyeong,@type_name,@direction,@source,@source_url,@memo,
      @created_at,@updated_at,@last_request_id
    ) ON CONFLICT(complex_no,dong,line,floor_from,floor_to) DO UPDATE SET
      exclusive_m2=excluded.exclusive_m2,area_name=excluded.area_name,supply_pyeong=excluded.supply_pyeong,type_name=excluded.type_name,
      direction=excluded.direction,source=excluded.source,source_url=excluded.source_url,memo=excluded.memo,
      updated_at=excluded.updated_at,last_request_id=excluded.last_request_id`).run(row)
}

export function confirmLineMemory(db,input,identity,requestId,timestamp) {
  if (!identity)return {status:'skipped',previous:null}
  const {complex_no,dong,exclusive_m2,area_name,supply_pyeong,direction}=input
  const {line,floor}=identity
  const previous=db.prepare(`SELECT * FROM ad_copy_line_memory
    WHERE complex_no=? AND dong=? AND line=?
    AND (floor_from=0 OR ? BETWEEN floor_from AND floor_to)
    ORDER BY floor_from DESC LIMIT 1`).get(complex_no,dong,line,floor)??null
  const next={
    complex_no,dong,line,floor_from:previous?.floor_from??0,floor_to:previous?.floor_to??0,
    exclusive_m2,area_name,supply_pyeong,direction,source:'confirmed',
    type_name:previous?.type_name??'',source_url:previous?.source_url??'',memo:previous?.memo??'',
    created_at:previous?.created_at??timestamp,updated_at:timestamp,last_request_id:requestId,
  }
  if (previous&&sameMemory(previous,next))return {status:'unchanged',previous}
  writeLineMemory(db,next)
  return {status:previous?'updated':'saved',previous}
}
