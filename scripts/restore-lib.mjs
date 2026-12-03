// Turns a TABEER backup file (JSON) into SQL statements that rebuild the data in a FRESH database
// (one where all migrations have been applied but no business data exists yet).
// Used by scripts/restore.mjs (command line) and by the automated tests, so what is tested is what you run.

/** Parent tables first. Must match BACKUP_TABLES in apps/api/src/backup.ts (a test enforces this). */
export const RESTORE_ORDER = [
  "roles", "permissions", "role_permissions", "users", "login_history", "chart_of_accounts", "agents", "suppliers", "customers",
  "cash_accounts", "bank_accounts", "accounting_periods", "number_sequences", "journal_entries", "journal_lines", "transactions",
  "invoices", "invoice_items", "receipts", "payments", "income", "expenses", "attachments", "custom_ledger_columns",
  "custom_ledger_values", "ledger_corrections", "audit_logs", "settings", "bank_reconciliations", "reconciled_lines",
];
// Tables whose migration seeds already contain rows. Their rows are replaced by the backup's rows.
const SEEDED = new Set(["roles", "permissions", "role_permissions", "chart_of_accounts", "cash_accounts", "bank_accounts", "customers", "number_sequences", "settings"]);

const q = (v) => {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") { if (!Number.isFinite(v)) throw new Error("Bad number in backup"); return String(v); }
  if (typeof v === "string") return `'${v.replace(/'/g, "''")}'`;
  throw new Error(`Unsupported value type in backup: ${typeof v}`);
};
const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`Unsafe name in backup: ${s}`); return s; };

export function validateBackup(b) {
  if (!b || b.format !== "tabeer-backup" || b.version !== 1 || typeof b.tables !== "object") throw new Error("This is not a TABEER backup file (version 1).");
  for (const t of RESTORE_ORDER) {
    const d = b.tables[t];
    if (!d || !Array.isArray(d.columns) || !Array.isArray(d.rows)) throw new Error(`Backup is missing table: ${t}`);
    for (const r of d.rows) if (r.length !== d.columns.length) throw new Error(`Corrupt row in ${t}`);
  }
  let dr = 0, cr = 0;
  const { columns, rows } = b.tables.journal_lines; const di = columns.indexOf("debit"), ci = columns.indexOf("credit");
  for (const r of rows) { dr += r[di]; cr += r[ci]; }
  if (dr !== cr) throw new Error(`Backup journal does not balance (debit ${dr}, credit ${cr}). Refusing to restore.`);
}

/** @returns {string[]} statements, to be executed in ONE transaction (db.batch / wrangler d1 execute --file) */
export function restoreStatements(backup, rowsPerInsert = 20) {
  validateBackup(backup);
  const out = ["PRAGMA defer_foreign_keys = true"];
  for (const t of [...RESTORE_ORDER].reverse()) if (SEEDED.has(t)) out.push(`DELETE FROM ${t}`);
  for (const t of RESTORE_ORDER) {
    const { columns, rows } = backup.tables[t]; ident(t); columns.forEach(ident);
    for (let i = 0; i < rows.length; i += rowsPerInsert) {
      const chunk = rows.slice(i, i + rowsPerInsert);
      let rowsSql = chunk.map((r) => `(${r.map(q).join(",")})`);
      let cols = columns;
      // Periods are inserted open so their (closed-period) guard does not block restoring old entries; re-closed below.
      if (t === "accounting_periods") {
        const si = columns.indexOf("status");
        rowsSql = chunk.map((r) => `(${r.map((v, k) => (k === si ? "'open'" : q(v))).join(",")})`);
      }
      out.push(`INSERT INTO ${t} (${cols.join(",")}) VALUES ${rowsSql.join(",")}`);
    }
  }
  const p = backup.tables.accounting_periods; const si = p.columns.indexOf("status"), ii = p.columns.indexOf("id");
  for (const r of p.rows) if (r[si] === "closed") out.push(`UPDATE accounting_periods SET status = 'closed' WHERE id = ${q(r[ii])}`);
  // keep AUTOINCREMENT counters ahead of restored ids
  for (const t of RESTORE_ORDER) {
    const { columns, rows } = backup.tables[t]; const idx = columns.indexOf("id");
    if (idx >= 0 && rows.length && typeof rows[0][idx] === "number") {
      const max = Math.max(...rows.map((r) => r[idx]));
      out.push(`INSERT INTO sqlite_sequence (name, seq) SELECT '${t}', ${max} WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = '${t}')`);
      out.push(`UPDATE sqlite_sequence SET seq = ${max} WHERE name = '${t}' AND seq < ${max}`);
    }
  }
  return out;
}
