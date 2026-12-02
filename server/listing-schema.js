// Additive redevelopment metadata. Legacy prices remain in ten-thousand won.
export const redevelopmentColumns={
  land_m2:'REAL',floor_m2:'REAL',brokerage_count:'INTEGER',
  real_estate_type:'TEXT',building_type:'TEXT',business_step:'TEXT',
}
const nullable=['exclusive_key','naver_area_name','exclusive_m2','supply_m2','price','deposit','rent',
  'dong','floor','direction','confirmed_at','verification_type','description']
const quote=name=>'"'+name.replaceAll('"','""')+'"'
export const listingTradeTypeCheck="length(trade_type) BETWEEN 2 AND 20 AND trade_type GLOB '[A-Z]*' AND trade_type NOT GLOB '*[^A-Z0-9_]*'"
const oldTradeTypeCheck=/CHECK\s*\(\s*trade_type\s+IN\s*\(\s*'A1'\s*,\s*'B1'\s*,\s*'B2'\s*\)\s*\)/i

export function migrateListings(db) {
  db.transaction(()=>{
    const fields=db.pragma('table_info(listings)')
    const schema=db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='listings'").get().sql
    if(!oldTradeTypeCheck.test(schema) && nullable.every(name=>fields.find(f=>f.name===name)?.notnull===0) && Object.keys(redevelopmentColumns).every(name=>fields.some(f=>f.name===name)))return
    const dependents=db.prepare("SELECT sql FROM sqlite_schema WHERE tbl_name='listings' AND type IN ('index','trigger') AND sql IS NOT NULL ORDER BY type,name").all()
    let definition=schema.slice(schema.indexOf('(')).replace(oldTradeTypeCheck,`CHECK(${listingTradeTypeCheck})`)
    for(const name of nullable)definition=definition.replace(new RegExp(`\\b(${name})\\s+(INTEGER|REAL|TEXT)\\s+NOT NULL\\b`,'gi'),'$1 $2')
    db.exec(`CREATE TABLE listings_rtk54 ${definition}`)
    for(const [name,type] of Object.entries(redevelopmentColumns)) {
      if(!fields.some(f=>f.name===name))db.exec(`ALTER TABLE listings_rtk54 ADD COLUMN ${quote(name)} ${type}`)
    }
    const names=fields.map(f=>quote(f.name)).join(',')
    const before=db.prepare('SELECT COUNT(*) AS n FROM listings').get().n
    db.exec(`INSERT INTO listings_rtk54(rowid,${names}) SELECT rowid,${names} FROM listings ORDER BY rowid`)
    const after=db.prepare('SELECT COUNT(*) AS n FROM listings_rtk54').get().n
    if(before!==after)throw new Error('listings migration row count mismatch')
    db.exec('DROP TABLE listings')
    db.exec('ALTER TABLE listings_rtk54 RENAME TO listings')
    for(const {sql} of dependents)db.exec(sql)
    if(db.pragma('foreign_key_check').length)throw new Error('listings migration foreign key check failed')
  }).immediate()
}
