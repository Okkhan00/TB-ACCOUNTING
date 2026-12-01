-- TABEER ACCOUNTING: initial schema. All money columns are INTEGER paisa.
PRAGMA foreign_keys = ON;

-- ===== Auth & access =====
CREATE TABLE roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE CHECK (code IN ('SUPER_ADMIN','ADMIN','ACCOUNTANT','STAFF')),
  name TEXT NOT NULL
);
CREATE TABLE permissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  description TEXT
);
CREATE TABLE role_permissions (
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role_id INTEGER NOT NULL REFERENCES roles(id),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip TEXT, user_agent TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE TABLE password_resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE login_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  success INTEGER NOT NULL CHECK (success IN (0,1)),
  reason TEXT, ip TEXT, user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_login_history_email ON login_history(email, created_at);

-- ===== Chart of accounts =====
CREATE TABLE chart_of_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('asset','liability','equity','revenue','expense')),
  subtype TEXT NOT NULL CHECK (subtype IN (
    'cash','bank','receivable','other_asset','payable','other_liability',
    'capital','retained_earnings','revenue','expense')),
  parent_id INTEGER REFERENCES chart_of_accounts(id),
  is_control INTEGER NOT NULL DEFAULT 0,
  is_system INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== Parties (each has its own ledger via journal_lines.party_*) =====
CREATE TABLE agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  business_name TEXT, phone TEXT, whatsapp TEXT, email TEXT, address TEXT,
  opening_balance INTEGER NOT NULL DEFAULT 0,
  credit_limit INTEGER NOT NULL DEFAULT 0 CHECK (credit_limit >= 0),
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN (
    'airline','hotel','ticket','visa','transport','umrah','other')),
  contact_person TEXT, phone TEXT, whatsapp TEXT, email TEXT, address TEXT,
  opening_balance INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Customers = our own walk-in customers. One shared "Walk-in Customers" row is seeded.
CREATE TABLE customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  is_walkin_pool INTEGER NOT NULL DEFAULT 0,
  phone TEXT, email TEXT, address TEXT,
  opening_balance INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== Cash & bank =====
CREATE TABLE cash_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  account_id INTEGER NOT NULL UNIQUE REFERENCES chart_of_accounts(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE bank_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  bank_name TEXT, account_number TEXT, kind TEXT NOT NULL DEFAULT 'bank' CHECK (kind IN ('bank','wallet')),
  account_id INTEGER NOT NULL UNIQUE REFERENCES chart_of_accounts(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== Periods & numbering =====
CREATE TABLE accounting_periods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL UNIQUE,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  closed_by INTEGER REFERENCES users(id),
  closed_at TEXT,
  CHECK (start_date <= end_date)
);
CREATE TABLE number_sequences (
  kind TEXT NOT NULL,           -- JV, RV, PV, SI, PI, AG, SU, CU
  fy TEXT NOT NULL,             -- e.g. 2026-27 ('' for non-yearly codes)
  last_value INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, fy)
);

-- ===== Journal (single source of financial truth) =====
CREATE TABLE journal_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_no TEXT NOT NULL UNIQUE,
  entry_date TEXT NOT NULL,
  period_id INTEGER NOT NULL REFERENCES accounting_periods(id),
  kind TEXT NOT NULL CHECK (kind IN (
    'general','opening','receipt','payment','transfer','deposit','withdrawal',
    'income','expense','sale','purchase','adjustment','reversal')),
  description TEXT NOT NULL,
  reference_no TEXT,
  payment_method TEXT CHECK (payment_method IN ('cash','bank_transfer','online','other') OR payment_method IS NULL),
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','reversed')),
  reverses_entry_id INTEGER REFERENCES journal_entries(id),
  reversed_by_entry_id INTEGER REFERENCES journal_entries(id),
  replaced_by_entry_id INTEGER REFERENCES journal_entries(id),
  total_amount INTEGER NOT NULL CHECK (total_amount > 0),
  idempotency_key TEXT UNIQUE,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_je_date ON journal_entries(entry_date);
CREATE INDEX idx_je_period ON journal_entries(period_id);
CREATE INDEX idx_je_kind ON journal_entries(kind);

CREATE TABLE journal_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL REFERENCES journal_entries(id),
  line_no INTEGER NOT NULL,
  account_id INTEGER NOT NULL REFERENCES chart_of_accounts(id),
  debit INTEGER NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit INTEGER NOT NULL DEFAULT 0 CHECK (credit >= 0),
  party_type TEXT CHECK (party_type IN ('agent','supplier','customer') OR party_type IS NULL),
  party_id INTEGER,
  memo TEXT,
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0)),
  CHECK ((party_type IS NULL) = (party_id IS NULL)),
  UNIQUE (entry_id, line_no)
);
CREATE INDEX idx_jl_account ON journal_lines(account_id);
CREATE INDEX idx_jl_party ON journal_lines(party_type, party_id);
CREATE INDEX idx_jl_entry ON journal_lines(entry_id);

-- Posted journals are immutable: block UPDATE/DELETE on financial columns.
CREATE TRIGGER trg_jl_no_update BEFORE UPDATE ON journal_lines
BEGIN SELECT RAISE(ABORT, 'journal_lines are immutable; use a reversal entry'); END;
CREATE TRIGGER trg_jl_no_delete BEFORE DELETE ON journal_lines
BEGIN SELECT RAISE(ABORT, 'journal_lines are immutable; use a reversal entry'); END;
CREATE TRIGGER trg_je_no_delete BEFORE DELETE ON journal_entries
BEGIN SELECT RAISE(ABORT, 'journal_entries cannot be deleted; use a reversal entry'); END;
CREATE TRIGGER trg_je_limited_update BEFORE UPDATE ON journal_entries
WHEN OLD.entry_date != NEW.entry_date OR OLD.total_amount != NEW.total_amount
  OR OLD.entry_no != NEW.entry_no OR OLD.kind != NEW.kind OR OLD.period_id != NEW.period_id
BEGIN SELECT RAISE(ABORT, 'posted journal entry financial fields are immutable'); END;
-- Block posting into closed periods at the database level.
CREATE TRIGGER trg_je_closed_period BEFORE INSERT ON journal_entries
WHEN (SELECT status FROM accounting_periods WHERE id = NEW.period_id) != 'open'
BEGIN SELECT RAISE(ABORT, 'accounting period is closed'); END;

-- ===== Business documents =====
CREATE TABLE transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  journal_entry_id INTEGER NOT NULL UNIQUE REFERENCES journal_entries(id),
  type TEXT NOT NULL,
  party_type TEXT CHECK (party_type IN ('agent','supplier','customer') OR party_type IS NULL),
  party_id INTEGER,
  amount INTEGER NOT NULL CHECK (amount > 0),
  remarks TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_tx_party ON transactions(party_type, party_id);

CREATE TABLE invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_no TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('sales','purchase')),
  invoice_date TEXT NOT NULL,
  due_date TEXT,
  party_type TEXT NOT NULL CHECK (party_type IN ('agent','supplier','customer')),
  party_id INTEGER NOT NULL,
  total INTEGER NOT NULL CHECK (total >= 0),
  paid INTEGER NOT NULL DEFAULT 0 CHECK (paid >= 0),
  journal_entry_id INTEGER REFERENCES journal_entries(id),
  status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','void')),
  notes TEXT,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_inv_party ON invoices(party_type, party_id);
CREATE TABLE invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  revenue_account_id INTEGER REFERENCES chart_of_accounts(id)
);
CREATE TABLE receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_no TEXT NOT NULL UNIQUE,
  journal_entry_id INTEGER NOT NULL UNIQUE REFERENCES journal_entries(id),
  party_type TEXT CHECK (party_type IN ('agent','supplier','customer') OR party_type IS NULL),
  party_id INTEGER,
  amount INTEGER NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL,
  invoice_id INTEGER REFERENCES invoices(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_no TEXT NOT NULL UNIQUE,
  journal_entry_id INTEGER NOT NULL UNIQUE REFERENCES journal_entries(id),
  party_type TEXT CHECK (party_type IN ('agent','supplier','customer') OR party_type IS NULL),
  party_id INTEGER,
  amount INTEGER NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL,
  invoice_id INTEGER REFERENCES invoices(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE income (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  journal_entry_id INTEGER NOT NULL UNIQUE REFERENCES journal_entries(id),
  category_account_id INTEGER NOT NULL REFERENCES chart_of_accounts(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  journal_entry_id INTEGER NOT NULL UNIQUE REFERENCES journal_entries(id),
  category_account_id INTEGER NOT NULL REFERENCES chart_of_accounts(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  journal_entry_id INTEGER REFERENCES journal_entries(id),
  r2_key TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  uploaded_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== Ledger customization (non-financial only) =====
CREATE TABLE custom_ledger_columns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ledger_type TEXT NOT NULL,     -- agent|supplier|customer|account
  ledger_id INTEGER,             -- NULL = applies to all of that type
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  width INTEGER, position INTEGER NOT NULL DEFAULT 0,
  is_hidden INTEGER NOT NULL DEFAULT 0,
  is_custom INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (ledger_type, ledger_id, key)
);
CREATE TABLE custom_ledger_values (
  column_id INTEGER NOT NULL REFERENCES custom_ledger_columns(id) ON DELETE CASCADE,
  journal_line_id INTEGER NOT NULL REFERENCES journal_lines(id),
  value TEXT,
  PRIMARY KEY (column_id, journal_line_id)
);

-- ===== Corrections, audit, settings, backups, idempotency =====
CREATE TABLE ledger_corrections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  original_entry_id INTEGER NOT NULL REFERENCES journal_entries(id),
  reversal_entry_id INTEGER NOT NULL REFERENCES journal_entries(id),
  replacement_entry_id INTEGER REFERENCES journal_entries(id),
  reason TEXT NOT NULL,
  corrected_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  details TEXT,                  -- JSON
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_audit_entity ON audit_logs(entity, entity_id);
CREATE INDEX idx_audit_user ON audit_logs(user_id, created_at);
CREATE TRIGGER trg_audit_no_update BEFORE UPDATE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'audit_logs are append-only'); END;
CREATE TRIGGER trg_audit_no_delete BEFORE DELETE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'audit_logs are append-only'); END;

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE idempotency_keys (
  key TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  response_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  r2_key TEXT NOT NULL UNIQUE,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  row_counts TEXT,               -- JSON
  verified_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
