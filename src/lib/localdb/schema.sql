-- Offline schema, ported from the online Supabase/Postgres schema
-- (src/integrations/supabase/types.ts in the online repo) and simplified:
-- single local user per install, so all auth/role/RLS/per-officer-scoping
-- concepts are dropped entirely. customers.loan_no is a natural primary
-- key again (the online app used id+composite(assigned_officer_id,loan_no)
-- specifically to support multiple officers sharing one cloud database).

CREATE TABLE IF NOT EXISTS customers (
  loan_no TEXT PRIMARY KEY,
  borrower_name TEXT,
  branch TEXT,
  loan_amount REAL,
  total_outstanding REAL,
  product TEXT,
  phone_no TEXT,
  phone_no_original TEXT,
  phone_no_overridden INTEGER NOT NULL DEFAULT 0,
  phone_no_invalid INTEGER NOT NULL DEFAULT 0,
  nb_loans INTEGER,
  total_past_due REAL,
  pdays INTEGER,
  payment_mode TEXT,
  loan_status TEXT,
  last_event_date TEXT,
  last_event_note TEXT,
  collection_status TEXT NOT NULL DEFAULT 'pending',
  last_outcome TEXT,
  priority TEXT NOT NULL DEFAULT 'medium',
  last_contact_at TEXT,
  next_followup_at TEXT,
  agreed_payment_date TEXT,
  first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  upload_id TEXT,
  source_file_name TEXT,
  imported_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  removed_from_latest_upload INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,
  deleted_by TEXT,
  raw_data TEXT
);
CREATE INDEX IF NOT EXISTS idx_customers_active ON customers(is_active, is_deleted);
CREATE INDEX IF NOT EXISTS idx_customers_pastdue ON customers(total_past_due);

CREATE VIEW IF NOT EXISTS active_customers AS
  SELECT * FROM customers WHERE is_deleted = 0;

CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY,
  loan_no TEXT NOT NULL,
  activity_type TEXT NOT NULL,
  outcome TEXT,
  channel TEXT,
  notes TEXT,
  amount REAL,
  template_id TEXT,
  template_name TEXT,
  template_type TEXT,
  message_body TEXT,
  status TEXT,
  generated_note_text TEXT,
  final_note_text TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  contact_id TEXT,
  contacted_phone_number TEXT,
  contacted_person TEXT,
  promised_amount REAL,
  paid_amount REAL,
  remaining_amount REAL,
  next_follow_up_date TEXT,
  agreed_payment_date TEXT,
  payment_date TEXT,
  visit_date TEXT,
  escalation_date TEXT,
  proposed_date TEXT,
  assigned_officer TEXT,
  legal_notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_activities_loan ON activities(loan_no, created_at);
CREATE INDEX IF NOT EXISTS idx_activities_created ON activities(created_at);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  loan_no TEXT,
  title TEXT NOT NULL,
  description TEXT,
  due_date TEXT,
  priority TEXT NOT NULL DEFAULT 'medium',
  status TEXT NOT NULL DEFAULT 'open',
  task_type TEXT,
  assignee TEXT,
  activity_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS customer_contacts (
  id TEXT PRIMARY KEY,
  loan_no TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  relationship_type TEXT NOT NULL,
  phone_number TEXT NOT NULL,
  normalized_phone_number TEXT,
  notes TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0,
  is_valid INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_contacts_loan ON customer_contacts(loan_no);

-- owner_user_id/owner_username dropped: templates are global to this install
CREATE TABLE IF NOT EXISTS message_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'custom',
  language TEXT NOT NULL DEFAULT 'en',
  body TEXT NOT NULL,
  default_deadline_days INTEGER NOT NULL DEFAULT 3,
  is_active INTEGER NOT NULL DEFAULT 1,
  template_type TEXT NOT NULL DEFAULT 'whatsapp',
  outcome TEXT,
  created_by TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS upload_snapshots (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
  row_count INTEGER NOT NULL DEFAULT 0,
  total_past_due REAL NOT NULL DEFAULT 0,
  total_outstanding REAL NOT NULL DEFAULT 0,
  comparison TEXT,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,
  deleted_by TEXT
);

CREATE TABLE IF NOT EXISTS snapshot_rows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_id TEXT NOT NULL REFERENCES upload_snapshots(id),
  loan_no TEXT NOT NULL,
  total_past_due REAL,
  total_outstanding REAL,
  pdays INTEGER,
  loan_status TEXT
);
CREATE INDEX IF NOT EXISTS idx_snapshot_rows_snap ON snapshot_rows(snapshot_id);

-- officer_id scoping dropped: "activity in last 30 days" applies to any
-- activity, since there's only one user of this install.
CREATE TABLE IF NOT EXISTS recovery_tracking (
  id TEXT PRIMARY KEY,
  loan_number TEXT NOT NULL,
  customer_name TEXT,
  branch TEXT,
  previous_past_due REAL,
  current_past_due REAL,
  previous_outstanding REAL,
  recovered_amount REAL,
  pdays_before INTEGER,
  pdays_after INTEGER,
  recovery_type TEXT NOT NULL,
  recovery_status TEXT NOT NULL DEFAULT 'Not Recovered',
  reason TEXT,
  last_activity_date TEXT,
  activity_age_days INTEGER,
  has_recent_activity INTEGER,
  has_payment_event INTEGER NOT NULL DEFAULT 0,
  payment_mode TEXT,
  recovery_date TEXT NOT NULL DEFAULT (datetime('now')),
  upload_id TEXT,
  exit_reason TEXT,
  review_note TEXT,
  reviewed INTEGER DEFAULT 0,
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_recovery_loan ON recovery_tracking(loan_number, recovery_date);
CREATE INDEX IF NOT EXISTS idx_recovery_status ON recovery_tracking(recovery_status);

CREATE TABLE IF NOT EXISTS event_icbs_flags (
  event_id TEXT PRIMARY KEY,
  loan_no TEXT NOT NULL,
  marked_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- New tables (didn't exist online): replace Supabase Storage + auth-derived
-- identity so the whole app's state lives in one exportable .sqlite file.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS local_files (
  path TEXT PRIMARY KEY,
  content_type TEXT NOT NULL,
  data BLOB NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
