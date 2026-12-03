import {
  financialYear, reverseLines, validateJournal, JournalError, type JournalLineInput,
} from "@tabeer/core";
import { randomToken } from "./crypto";

export type EntryKind =
  | "general" | "opening" | "receipt" | "payment" | "transfer" | "deposit" | "withdrawal"
  | "income" | "expense" | "sale" | "purchase" | "adjustment" | "reversal";
export type PaymentMethod = "cash" | "bank_transfer" | "online" | "other";

const PREFIX: Record<EntryKind, string> = {
  general: "JV", opening: "OB", receipt: "RV", payment: "PV", transfer: "TR", deposit: "DP",
  withdrawal: "WD", income: "IN", expense: "EX", sale: "SI", purchase: "PI", adjustment: "AJ", reversal: "RE",
};

/** Which control accounts each party type may use (system account codes). */
const PARTY_ACCOUNTS: Record<string, string[]> = {
  agent: ["1200", "2110"],
  customer: ["1210"],
  supplier: ["2100"],
};
const PARTY_TABLE: Record<string, string> = { agent: "agents", supplier: "suppliers", customer: "customers" };

export class PostingError extends Error {
  constructor(public status: 400 | 404 | 409, message: string) { super(message); }
}

export interface PostInput {
  date: string;
  kind: EntryKind;
  description: string;
  referenceNo?: string | null;
  paymentMethod?: PaymentMethod | null;
  notes?: string | null;
  lines: JournalLineInput[];
  idempotencyKey?: string;
}
export interface PostResult { id: number; entryNo: string; duplicate: boolean }

export function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
export const todayUTC = () => new Date().toISOString().slice(0, 10);

export async function ensureOpenPeriod(db: D1Database, date: string): Promise<{ id: number; label: string }> {
  const sel = () => db.prepare("SELECT id, label, status FROM accounting_periods WHERE ? BETWEEN start_date AND end_date")
    .bind(date).first<{ id: number; label: string; status: string }>();
  let p = await sel();
  if (!p) {
    const fy = financialYear(date);
    await db.prepare("INSERT OR IGNORE INTO accounting_periods (label,start_date,end_date) VALUES (?,?,?)").bind(fy.label, fy.start, fy.end).run();
    p = await sel();
  }
  if (!p) throw new PostingError(400, "No accounting period for that date");
  if (p.status !== "open") throw new PostingError(409, `Accounting period ${p.label} is closed`);
  return p;
}

async function checkLines(db: D1Database, lines: JournalLineInput[], opts: { checkPartyActive: boolean }) {
  try { validateJournal(lines); } catch (e) {
    if (e instanceof JournalError || (e instanceof Error && e.name !== "TypeError")) throw new PostingError(400, e instanceof Error ? e.message : "Invalid journal");
    throw e;
  }
  const ids = [...new Set(lines.map((l) => l.accountId))];
  const { results } = await db.prepare(
    `SELECT id, code, is_control, is_active FROM chart_of_accounts WHERE id IN (${ids.map(() => "?").join(",")})`,
  ).bind(...ids).all<{ id: number; code: string; is_control: number; is_active: number }>();
  const accounts = new Map(results.map((a) => [a.id, a]));
  for (const [i, l] of lines.entries()) {
    const a = accounts.get(l.accountId);
    if (!a) throw new PostingError(400, `Line ${i + 1}: account does not exist`);
    if (!a.is_active) throw new PostingError(400, `Line ${i + 1}: account ${a.code} is inactive`);
    if (a.is_control && !l.partyType) throw new PostingError(400, `Line ${i + 1}: account ${a.code} requires an agent, supplier or customer`);
    if (!a.is_control && l.partyType) throw new PostingError(400, `Line ${i + 1}: only control accounts can carry an agent, supplier or customer`);
    if (l.partyType) {
      if (!l.partyId) throw new PostingError(400, `Line ${i + 1}: party id is required`);
      if (!PARTY_ACCOUNTS[l.partyType]?.includes(a.code)) {
        throw new PostingError(400, `Line ${i + 1}: a ${l.partyType} cannot be posted to account ${a.code}`);
      }
      const p = await db.prepare(`SELECT status FROM ${PARTY_TABLE[l.partyType]} WHERE id = ?`).bind(l.partyId).first<{ status: string }>();
      if (!p) throw new PostingError(400, `Line ${i + 1}: ${l.partyType} not found`);
      if (opts.checkPartyActive && p.status !== "active") throw new PostingError(400, `Line ${i + 1}: ${l.partyType} is archived`);
    }
  }
}

interface Built { key: string; statements: D1PreparedStatement[] }

/** Lets callers add their own statements (e.g. a receipt voucher row) to the same atomic batch. */
export type ExtraStatements = (key: string) => D1PreparedStatement[];

/** Builds the statements for one entry. They must run inside a single db.batch() (atomic). */
async function buildPost(
  db: D1Database, input: PostInput, userId: number, ip: string,
  o: { reversesEntryId?: number; checkPartyActive?: boolean; key?: string; extra?: ExtraStatements } = {},
): Promise<Built> {
  if (!isRealDate(input.date)) throw new PostingError(400, "Invalid date (use YYYY-MM-DD)");
  if (!input.description.trim()) throw new PostingError(400, "Description is required");
  await checkLines(db, input.lines, { checkPartyActive: o.checkPartyActive ?? true });
  const totals = validateJournal(input.lines);
  const period = await ensureOpenPeriod(db, input.date);
  const fy = period.label.replace(/^FY/, "");
  const key = o.key ?? input.idempotencyKey ?? randomToken(16);
  const prefix = PREFIX[input.kind];
  const sel = "(SELECT id FROM journal_entries WHERE idempotency_key = ?)";
  const firstParty = input.lines.find((l) => l.partyType);

  const st: D1PreparedStatement[] = [
    db.prepare("INSERT INTO number_sequences (kind, fy, last_value) VALUES (?,?,1) ON CONFLICT(kind, fy) DO UPDATE SET last_value = last_value + 1").bind(prefix, fy),
    db.prepare(
      `INSERT INTO journal_entries (entry_no, entry_date, period_id, kind, description, reference_no, payment_method, notes, reverses_entry_id, total_amount, idempotency_key, created_by)
       VALUES ((SELECT ? || '-' || ? || '-' || printf('%05d', last_value) FROM number_sequences WHERE kind = ? AND fy = ?), ?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(prefix, fy, prefix, fy, input.date, period.id, input.kind, input.description.trim(), input.referenceNo ?? null,
      input.paymentMethod ?? null, input.notes ?? null, o.reversesEntryId ?? null, totals.debit, key, userId),
  ];
  for (const [i, l] of input.lines.entries()) {
    st.push(db.prepare(
      `INSERT INTO journal_lines (entry_id, line_no, account_id, debit, credit, party_type, party_id, memo) VALUES (${sel},?,?,?,?,?,?,?)`,
    ).bind(key, i + 1, l.accountId, l.debit, l.credit, l.partyType ?? null, l.partyId ?? null, l.memo ?? null));
  }
  st.push(db.prepare(
    `INSERT INTO transactions (journal_entry_id, type, party_type, party_id, amount, remarks) VALUES (${sel},?,?,?,?,?)`,
  ).bind(key, input.kind, firstParty?.partyType ?? null, firstParty?.partyId ?? null, totals.debit, input.notes ?? null));
  if (o.extra) st.push(...o.extra(key));
  // Database-level proof that the stored entry balances and matches its header; NULL aborts + rolls back the batch.
  st.push(db.prepare(
    `INSERT INTO balance_check (ok) SELECT CASE WHEN SUM(debit) = SUM(credit) AND SUM(debit) = (SELECT total_amount FROM journal_entries WHERE id = ${sel}) THEN 1 END
       FROM journal_lines WHERE entry_id = ${sel}`,
  ).bind(key, key));
  st.push(db.prepare("DELETE FROM balance_check"));
  st.push(db.prepare(
    `INSERT INTO audit_logs (user_id, action, entity, entity_id, details, ip) VALUES (?, ?, 'journal_entry', ${sel}, ?, ?)`,
  ).bind(userId, o.reversesEntryId ? "journal_reversal_posted" : "journal_posted", key,
    JSON.stringify({ kind: input.kind, date: input.date, total: totals.debit, reference: input.referenceNo ?? null }), ip));
  return { key, statements: st };
}

async function lookupByKey(db: D1Database, key: string) {
  return db.prepare("SELECT id, entry_no FROM journal_entries WHERE idempotency_key = ?").bind(key).first<{ id: number; entry_no: string }>();
}

function mapDbError(e: unknown): never {
  const m = e instanceof Error ? e.message : String(e);
  if (/period is closed/i.test(m)) throw new PostingError(409, "Accounting period is closed");
  if (/NOT NULL constraint failed: overdraft_check/i.test(m)) throw new PostingError(409, "Insufficient balance in the source account");
  if (/NOT NULL constraint failed: balance_check/i.test(m)) throw new PostingError(400, "Journal failed balance verification");
  if (/immutable|control account|CHECK constraint/i.test(m)) throw new PostingError(400, "Rejected by database integrity rules");
  throw e;
}

export async function postJournal(db: D1Database, input: PostInput, userId: number, ip: string, extra?: ExtraStatements): Promise<PostResult> {
  if (input.idempotencyKey) {
    const dup = await lookupByKey(db, input.idempotencyKey);
    if (dup) return { id: dup.id, entryNo: dup.entry_no, duplicate: true };
  }
  const { key, statements } = await buildPost(db, input, userId, ip, { extra });
  try { await db.batch(statements); } catch (e) {
    if (input.idempotencyKey && /UNIQUE constraint failed: journal_entries.idempotency_key/.test(String(e))) {
      const dup = await lookupByKey(db, key);
      if (dup) return { id: dup.id, entryNo: dup.entry_no, duplicate: true };
    }
    mapDbError(e);
  }
  const row = (await lookupByKey(db, key))!;
  return { id: row.id, entryNo: row.entry_no, duplicate: false };
}

/**
 * Reverses a posted entry (mirror entry with debit/credit swapped) and optionally posts a replacement,
 * all in ONE atomic batch. The original is never edited; it is only marked as reversed and linked.
 */
export async function reverseEntry(
  db: D1Database, entryId: number, reason: string, userId: number, ip: string,
  opts: { date?: string; replacement?: PostInput } = {},
): Promise<{ reversalId: number; reversalNo: string; replacementId?: number; replacementNo?: string }> {
  const orig = await db.prepare("SELECT id, entry_no, entry_date, kind, status, description, reference_no, payment_method FROM journal_entries WHERE id = ?")
    .bind(entryId).first<{ id: number; entry_no: string; entry_date: string; kind: EntryKind; status: string; description: string; reference_no: string | null; payment_method: PaymentMethod | null }>();
  if (!orig) throw new PostingError(404, "Entry not found");
  if (orig.kind === "reversal") throw new PostingError(400, "A reversal entry cannot itself be reversed; post a new entry instead");
  if (orig.status !== "posted") throw new PostingError(409, "Entry is already reversed");
  if (!reason.trim()) throw new PostingError(400, "A reason is required");

  const { results } = await db.prepare(
    "SELECT account_id, debit, credit, party_type, party_id, memo FROM journal_lines WHERE entry_id = ? ORDER BY line_no",
  ).bind(entryId).all<{ account_id: number; debit: number; credit: number; party_type: "agent" | "supplier" | "customer" | null; party_id: number | null; memo: string | null }>();
  const orgLines: JournalLineInput[] = results.map((r) => ({
    accountId: r.account_id, debit: r.debit, credit: r.credit, partyType: r.party_type, partyId: r.party_id, memo: r.memo ?? undefined,
  }));

  // Reverse on the original date when its period is still open, otherwise today.
  let date = opts.date ?? orig.entry_date;
  if (!opts.date) { try { await ensureOpenPeriod(db, date); } catch { date = todayUTC(); } }

  const revKey = randomToken(16);
  const rev = await buildPost(db, {
    date, kind: "reversal", description: `Reversal of ${orig.entry_no}: ${reason.trim()}`,
    referenceNo: orig.reference_no, paymentMethod: orig.payment_method, notes: reason.trim(),
    lines: reverseLines(orgLines),
  }, userId, ip, { reversesEntryId: entryId, checkPartyActive: false, key: revKey });

  const statements = [...rev.statements];
  let repKey: string | null = null;
  if (opts.replacement) {
    repKey = randomToken(16);
    const rep = await buildPost(db, opts.replacement, userId, ip, { key: repKey });
    statements.push(...rep.statements);
  }
  const sel = (k: string | null) => `(SELECT id FROM journal_entries WHERE idempotency_key = ${k === null ? "NULL" : "?"})`;
  const bindK = (k: string | null) => (k === null ? [] : [k]);
  statements.push(
    db.prepare(`UPDATE journal_entries SET status = 'reversed', reversed_by_entry_id = ${sel(revKey)}, replaced_by_entry_id = ${sel(repKey)} WHERE id = ? AND status = 'posted'`)
      .bind(...bindK(revKey), ...bindK(repKey), entryId),
    db.prepare("INSERT INTO balance_check (ok) SELECT CASE WHEN status = 'reversed' THEN 1 END FROM journal_entries WHERE id = ?").bind(entryId),
    db.prepare("DELETE FROM balance_check"),
    db.prepare(`INSERT INTO ledger_corrections (original_entry_id, reversal_entry_id, replacement_entry_id, reason, corrected_by) VALUES (?, ${sel(revKey)}, ${sel(repKey)}, ?, ?)`)
      .bind(entryId, ...bindK(revKey), ...bindK(repKey), reason.trim(), userId),
    db.prepare("INSERT INTO audit_logs (user_id, action, entity, entity_id, details, ip) VALUES (?, ?, 'journal_entry', ?, ?, ?)")
      .bind(userId, repKey ? "journal_corrected" : "journal_reversed", String(entryId), JSON.stringify({ reason: reason.trim(), original: orig.entry_no }), ip),
  );
  try { await db.batch(statements); } catch (e) {
    if (/UNIQUE constraint failed: journal_entries.reverses_entry_id/.test(String(e))) throw new PostingError(409, "Entry is already reversed");
    mapDbError(e);
  }
  const r = (await lookupByKey(db, revKey))!;
  const p = repKey ? await lookupByKey(db, repKey) : null;
  return { reversalId: r.id, reversalNo: r.entry_no, replacementId: p?.id, replacementNo: p?.entry_no };
}
