import { RESTORE_ORDER } from "../../../scripts/restore-lib.mjs";

/** Every business table, parents first. A test checks this equals the real schema, so a new table can't be forgotten. */
export const BACKUP_TABLES: string[] = RESTORE_ORDER;
/** Deliberately not backed up: temporary or derived data. */
export const EXCLUDED_TABLES = ["sessions", "password_resets", "idempotency_keys", "backups", "balance_check", "overdraft_check"];

const PAGE = 1000;
export async function sha256Bytes(b: ArrayBuffer | Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", b as BufferSource);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export interface BackupFile {
  format: "tabeer-backup"; version: 1; createdAt: string; app: string;
  migrations: string[]; rowCounts: Record<string, number>;
  attachments: { key: string; size: number }[];
  tables: Record<string, { columns: string[]; rows: (string | number | null)[][] }>;
}
type Cell = string | number | null;

/** Schema tables that are neither backed up nor explicitly excluded: caught here, loudly. */
export async function unknownTables(db: D1Database): Promise<string[]> {
  const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>();
  return results.map((r) => r.name).filter((n) => !BACKUP_TABLES.includes(n) && !EXCLUDED_TABLES.includes(n));
}

export async function buildBackup(db: D1Database): Promise<BackupFile> {
  const missing = await unknownTables(db);
  if (missing.length) throw new Error(`Backup is not safe: table(s) not covered by backup: ${missing.join(", ")}`);
  const tables: BackupFile["tables"] = {}; const rowCounts: Record<string, number> = {};
  for (const t of BACKUP_TABLES) {
    const rows: Cell[][] = []; let columns: string[] = []; let last = 0;
    for (;;) {
      const { results } = await db.prepare(`SELECT rowid AS _rid, * FROM ${t} WHERE rowid > ? ORDER BY rowid LIMIT ${PAGE}`).bind(last).all<Record<string, Cell>>();
      if (!results.length) break;
      if (!columns.length) columns = Object.keys(results[0]).filter((k) => k !== "_rid");
      for (const r of results) rows.push(columns.map((c) => r[c]));
      last = results[results.length - 1]._rid as number;
      if (results.length < PAGE) break;
    }
    if (!columns.length) {
      const info = await db.prepare(`SELECT name FROM pragma_table_info('${t}')`).all<{ name: string }>();
      columns = info.results.map((c) => c.name);
    }
    tables[t] = { columns, rows }; rowCounts[t] = rows.length;
  }
  const mig = await db.prepare("SELECT name FROM d1_migrations ORDER BY id").all<{ name: string }>().catch(() => ({ results: [] as { name: string }[] }));
  const ai = tables.attachments.columns; const ki = ai.indexOf("r2_key"); const si = ai.indexOf("size_bytes");
  return {
    format: "tabeer-backup", version: 1, createdAt: new Date().toISOString(), app: "TABEER ACCOUNTING",
    migrations: mig.results.map((m) => m.name), rowCounts,
    attachments: tables.attachments.rows.map((r) => ({ key: String(r[ki]), size: Number(r[si]) })), tables,
  };
}

export interface Check { label: string; ok: boolean; detail?: string }
/** Re-reads the stored file and proves it is intact and restorable. Never trusts the database's own claim. */
export async function verifyBackup(r2: R2Bucket, key: string, expectedSha: string): Promise<Check[]> {
  const checks: Check[] = [];
  const obj = await r2.get(key);
  if (!obj) return [{ label: "Backup file exists in R2", ok: false, detail: "Not found" }];
  const bytes = new Uint8Array(await obj.arrayBuffer());
  checks.push({ label: "Backup file exists in R2", ok: true, detail: `${bytes.length} bytes` });
  const sha = await sha256Bytes(bytes);
  checks.push({ label: "Checksum (SHA-256) matches the recorded value", ok: sha === expectedSha, detail: sha === expectedSha ? undefined : `expected ${expectedSha}, got ${sha}` });
  let b: BackupFile;
  try { b = JSON.parse(new TextDecoder().decode(bytes)) as BackupFile; } catch { return [...checks, { label: "File is valid JSON", ok: false }]; }
  checks.push({ label: "File is valid JSON in TABEER backup format", ok: b.format === "tabeer-backup" && b.version === 1 });
  const every = BACKUP_TABLES.every((t) => b.tables?.[t] && b.tables[t].rows.length === b.rowCounts?.[t]);
  checks.push({ label: "All tables present and row counts match", ok: every });
  const jl = b.tables?.journal_lines; let dr = 0, cr = 0; const per = new Map<number, number>();
  if (jl) { const e = jl.columns.indexOf("entry_id"), d = jl.columns.indexOf("debit"), c = jl.columns.indexOf("credit");
    for (const r of jl.rows) { dr += r[d] as number; cr += r[c] as number; per.set(r[e] as number, (per.get(r[e] as number) ?? 0) + (r[d] as number) - (r[c] as number)); } }
  checks.push({ label: "Total debits equal total credits", ok: dr === cr, detail: `${dr} / ${cr}` });
  const bad = [...per.values()].filter((v) => v !== 0).length;
  checks.push({ label: "Every journal entry balances", ok: bad === 0, detail: bad ? `${bad} unbalanced entries` : undefined });
  let missing = 0; for (const a of b.attachments ?? []) { if (!(await r2.head(a.key))) missing++; }
  checks.push({ label: "Every attachment file still exists in R2", ok: missing === 0, detail: `${(b.attachments ?? []).length} checked${missing ? `, ${missing} missing` : ""}` });
  return checks;
}
