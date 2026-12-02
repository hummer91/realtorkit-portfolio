const customerTable=name=>`CREATE TABLE ${name} (
      id TEXT PRIMARY KEY,
      alias TEXT NOT NULL,
      kind TEXT CHECK(kind IS NULL OR kind IN ('buyer','jeonse','monthly','seller','landlord')),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','closed')),
      note TEXT NOT NULL DEFAULT '',
      next_contact_date TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      phone_ciphertext TEXT,
      phone_hmac TEXT
    )`
const relatedSchema=`
    CREATE TABLE IF NOT EXISTS customer_conditions (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      complex_no TEXT NOT NULL REFERENCES complexes(complex_no),
      trade_type TEXT NOT NULL CHECK(trade_type IN ('A1','B1','B2')),
      exclusive_keys TEXT NOT NULL DEFAULT '[]',
      price_min INTEGER, price_max INTEGER,
      deposit_min INTEGER, deposit_max INTEGER,
      rent_min INTEGER, rent_max INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS consultations (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('consultation','sent')),
      date TEXT NOT NULL,
      note TEXT NOT NULL,
      snapshot TEXT,
      job_id TEXT, complex_no TEXT, group_key TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS customer_contacts ON customers(status,next_contact_date);
    CREATE INDEX IF NOT EXISTS customer_condition_owner ON customer_conditions(customer_id);
    CREATE INDEX IF NOT EXISTS consultation_owner ON consultations(customer_id,date DESC,created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS customer_sent_once ON consultations(customer_id,date,job_id,complex_no,group_key) WHERE kind='sent';
    CREATE TABLE IF NOT EXISTS match_scans (
      job_id TEXT NOT NULL, complex_no TEXT NOT NULL,
      baseline_job_id TEXT,
      status TEXT NOT NULL CHECK(status IN ('compared','no_baseline','skipped')),
      message TEXT NOT NULL, finished_at TEXT NOT NULL, scanned_at TEXT NOT NULL,
      PRIMARY KEY(job_id,complex_no)
    );
    CREATE TABLE IF NOT EXISTS match_events (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      job_id TEXT NOT NULL, complex_no TEXT NOT NULL, group_key TEXT NOT NULL,
      baseline_job_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('new_ad','price_drop')),
      status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','seen','sent')),
      condition_ids TEXT NOT NULL, article_nos TEXT NOT NULL, changes TEXT NOT NULL,
      partial INTEGER NOT NULL, existing_ads INTEGER NOT NULL,
      message TEXT NOT NULL, snapshot TEXT NOT NULL,
      created_at TEXT NOT NULL, handled_at TEXT, consultation_id TEXT,
      UNIQUE(customer_id,job_id,complex_no,group_key,kind)
    );
    CREATE INDEX IF NOT EXISTS customer_news ON match_events(customer_id,status,created_at DESC);
    CREATE INDEX IF NOT EXISTS customer_phone_lookup ON customers(phone_hmac) WHERE phone_hmac IS NOT NULL;
    CREATE TABLE IF NOT EXISTS customer_properties (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      complex_no TEXT NOT NULL REFERENCES complexes(complex_no),
      trade_type TEXT NOT NULL CHECK(trade_type IN ('A1','B1','B2')),
      dong TEXT NOT NULL DEFAULT '', floor TEXT NOT NULL DEFAULT '', ho TEXT NOT NULL DEFAULT '',
      exclusive_key INTEGER, price INTEGER, deposit INTEGER, rent INTEGER,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','closed')),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS customer_property_owner ON customer_properties(customer_id);
  `
const oldColumns=['id','alias','kind','status','note','next_contact_date','created_at','updated_at']
const protectedTables=['customers','customer_conditions','consultations','match_events','match_scans']

function protectedContent(db) {
  return protectedTables.filter(name=>db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name)).map(name=>{
    const columns=db.pragma(`table_info(${name})`).map(c=>c.name)
    const select=`SELECT rowid,${columns.map(c=>'"'+c.replaceAll('"','""')+'"').join(',')} FROM ${name} ORDER BY rowid`
    return {name,select,rows:JSON.stringify(db.prepare(select).all())}
  })
}
function verifyContent(db,before) {
  if(db.pragma('foreign_key_check').length)throw new Error('외래키 대조 불일치')
  for(const table of before)if(JSON.stringify(db.prepare(table.select).all())!==table.rows)throw new Error(`${table.name} 행·내용 대조 불일치`)
}
function migrationFailure(error) {
  // Reasons contain table/constraint metadata only, never customer values.
  const reason=/^(?:외래키 대조 불일치|first_contact_date NULL 대조 불일치|customer_conditions 새 열 기대값 대조 불일치|(?:customers|customer_conditions|consultations|match_events|match_scans) 행·내용 대조 불일치)$/.test(error.message)
    ? error.message : (error.code??'스키마 처리 오류')
  console.error(`고객 기록 이전 실패: ${reason}`)
  throw new Error(`고객 기록 이전 실패: ${reason}`)
}

function initializeCustomersV1(db) {
  if(db.pragma('user_version',{simple:true})>=1)return
  if(db.inTransaction)throw new Error('고객 기록 이전 실패: 기존 트랜잭션이 열려 있습니다.')
  const foreignKeys=db.pragma('foreign_keys',{simple:true})
  db.pragma('foreign_keys=OFF')
  try {
    db.transaction(()=>{
      const exists=name=>Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name))
      const before=protectedContent(db)
      if(exists('customers')) {
        db.exec(customerTable('customers_next'))
        // Preserve rowid as well: existing list/condition ordering uses it.
        db.exec(`INSERT INTO customers_next(rowid,${oldColumns.join(',')}) SELECT rowid,${oldColumns.join(',')} FROM customers ORDER BY rowid`)
        db.exec('DROP TABLE customers')
        db.exec('ALTER TABLE customers_next RENAME TO customers')
      } else db.exec(customerTable('customers'))
      db.exec(relatedSchema)
      verifyContent(db,before)
      db.pragma('user_version=1')
    }).immediate()
  } catch(error) {
    migrationFailure(error)
  } finally {db.pragma(`foreign_keys=${foreignKeys?'ON':'OFF'}`)}
}

function initializeCustomersV2(db) {
  if(db.pragma('user_version',{simple:true})>=2)return
  initializeCustomersV1(db)
  try {
    db.transaction(()=>{
      const before=protectedContent(db)
      db.exec(`ALTER TABLE customers ADD COLUMN first_contact_date TEXT
        CHECK(first_contact_date IS NULL OR (length(first_contact_date)=10 AND first_contact_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'))`)
      verifyContent(db,before)
      if(db.prepare('SELECT 1 FROM customers WHERE first_contact_date IS NOT NULL LIMIT 1').get())throw new Error('first_contact_date NULL 대조 불일치')
      db.pragma('user_version=2')
    }).immediate()
  } catch(error) {migrationFailure(error)}
}

const areaCheck=column=>`CHECK(${column} IS NULL OR (typeof(${column})='integer' AND ${column} BETWEEN 1 AND 999))`

// v3: one condition holds 1~20 complexes and an exclusive-area range.
// complex_no stays the first complex so code from before v3 keeps working on rollback.
export function initializeCustomers(db) {
  if(db.pragma('user_version',{simple:true})>=3)return
  if(db.inTransaction)throw new Error('고객 기록 이전 실패: 기존 트랜잭션이 열려 있습니다.')
  initializeCustomersV2(db)
  try {
    db.transaction(()=>{
      const before=protectedContent(db)
      db.exec(`ALTER TABLE customer_conditions ADD COLUMN complex_nos TEXT NOT NULL DEFAULT '[]'
        CHECK(json_valid(complex_nos) AND json_type(complex_nos)='array')`)
      db.exec(`ALTER TABLE customer_conditions ADD COLUMN area_min INTEGER ${areaCheck('area_min')}`)
      db.exec(`ALTER TABLE customer_conditions ADD COLUMN area_max INTEGER ${areaCheck('area_max')}`)
      db.exec('UPDATE customer_conditions SET complex_nos=json_array(complex_no)')
      verifyContent(db,before)
      if(db.prepare(`SELECT 1 FROM customer_conditions WHERE complex_nos IS NOT json_array(complex_no)
        OR area_min IS NOT NULL OR area_max IS NOT NULL LIMIT 1`).get())throw new Error('customer_conditions 새 열 기대값 대조 불일치')
      db.pragma('user_version=3')
    }).immediate()
  } catch(error) {migrationFailure(error)}
}
