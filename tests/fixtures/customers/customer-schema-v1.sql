-- Frozen customer schema v1 (before the multi-complex condition migration). Test fixture only.

    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      alias TEXT NOT NULL,
      kind TEXT CHECK(kind IS NULL OR kind IN ('buyer','jeonse','monthly')),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','closed')),
      note TEXT NOT NULL DEFAULT '',
      next_contact_date TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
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
  
