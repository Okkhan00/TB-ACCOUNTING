-- Cash / bank statement reconciliation. A reconciliation is only saved when the difference is zero.
CREATE TABLE bank_reconciliations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES chart_of_accounts(id),
  statement_date TEXT NOT NULL,
  statement_balance INTEGER NOT NULL,
  book_balance INTEGER NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_recon_account ON bank_reconciliations(account_id, statement_date);
CREATE TABLE reconciled_lines (
  journal_line_id INTEGER PRIMARY KEY REFERENCES journal_lines(id),
  reconciliation_id INTEGER NOT NULL REFERENCES bank_reconciliations(id)
);
CREATE INDEX idx_reconlines_rec ON reconciled_lines(reconciliation_id);

-- DB-level guard for transfers: inserting NULL aborts the whole batch (source account would go negative).
CREATE TABLE overdraft_check (ok INTEGER NOT NULL);
