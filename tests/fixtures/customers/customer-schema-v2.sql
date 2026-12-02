-- Frozen customer schema v2 (user_version=2). Test fixture only; apply then PRAGMA user_version=2.

CREATE TABLE complexes (complex_no TEXT PRIMARY KEY, name TEXT NOT NULL, hidden_at TEXT, kind TEXT NOT NULL DEFAULT 'complex' CHECK(kind IN ('complex','redevelopment')), source_no TEXT NOT NULL DEFAULT '');
CREATE TABLE customers (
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
    , first_contact_date TEXT
        CHECK(first_contact_date IS NULL OR (length(first_contact_date)=10 AND first_contact_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')));
CREATE TABLE customer_conditions (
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
CREATE TABLE consultations (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('consultation','sent')),
      date TEXT NOT NULL,
      note TEXT NOT NULL,
      snapshot TEXT,
      job_id TEXT, complex_no TEXT, group_key TEXT,
      created_at TEXT NOT NULL
    );
CREATE INDEX customer_contacts ON customers(status,next_contact_date);
CREATE INDEX customer_condition_owner ON customer_conditions(customer_id);
CREATE INDEX consultation_owner ON consultations(customer_id,date DESC,created_at DESC);
CREATE UNIQUE INDEX customer_sent_once ON consultations(customer_id,date,job_id,complex_no,group_key) WHERE kind='sent';
CREATE TABLE match_scans (
      job_id TEXT NOT NULL, complex_no TEXT NOT NULL,
      baseline_job_id TEXT,
      status TEXT NOT NULL CHECK(status IN ('compared','no_baseline','skipped')),
      message TEXT NOT NULL, finished_at TEXT NOT NULL, scanned_at TEXT NOT NULL,
      PRIMARY KEY(job_id,complex_no)
    );
CREATE TABLE match_events (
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
CREATE INDEX customer_news ON match_events(customer_id,status,created_at DESC);
CREATE INDEX customer_phone_lookup ON customers(phone_hmac) WHERE phone_hmac IS NOT NULL;
CREATE TABLE customer_properties (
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
CREATE INDEX customer_property_owner ON customer_properties(customer_id);
CREATE UNIQUE INDEX complex_target_identity ON complexes(kind,source_no);
