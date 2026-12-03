import { Hono } from "hono";
import { z } from "zod";
import { formatPKR } from "@tabeer/core";
import type { AppEnv } from "../env";
import { requireAuth, requirePerm } from "../auth";
import { audit } from "../audit";
import { PostingError, isRealDate, postJournal, todayUTC, type EntryKind } from "../posting";
import { accountBalance, accountIdByCode, getCashBank, nextCode } from "../util";

export const cashBankRoutes = new Hono<AppEnv>();
cashBankRoutes.use("*", requireAuth);

cashBankRoutes.get("/", requirePerm("cashbank.view"), async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT a.id AS accountId, a.code, a.name, a.subtype, a.is_active AS isActive,
            COALESCE(SUM(jl.debit),0) - COALESCE(SUM(jl.credit),0) AS balance,
            b.bank_name AS bankName, b.account_number AS accountNumber, COALESCE(b.kind, a.subtype) AS kind
       FROM chart_of_accounts a
       LEFT JOIN journal_lines jl ON jl.account_id = a.id
       LEFT JOIN bank_accounts b ON b.account_id = a.id
      WHERE a.subtype IN ('cash','bank') GROUP BY a.id ORDER BY a.code`,
  ).all();
  return c.json({ accounts: results });
});

const createSchema = z.object({
  kind: z.enum(["cash", "bank", "wallet"]),
  name: z.string().trim().min(2).max(80),
  bankName: z.string().trim().max(80).nullish(),
  accountNumber: z.string().trim().max(60).nullish(),
  openingBalance: z.number().int().min(0).max(1e13).default(0),
  openingDate: z.string().refine(isRealDate, "Invalid opening date").optional(),
});

cashBankRoutes.post("/", requirePerm("cashbank.manage"), async (c) => {
  const b = createSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: b.error.issues[0]?.message ?? "Invalid request" }, 400);
  const d = b.data; const db = c.env.DB; const user = c.get("user");
  const dup = await db.prepare("SELECT 1 FROM cash_accounts WHERE name = ? COLLATE NOCASE UNION SELECT 1 FROM bank_accounts WHERE name = ? COLLATE NOCASE").bind(d.name, d.name).first();
  if (dup) return c.json({ error: "An account with that name already exists" }, 409);
  const isCash = d.kind === "cash";
  const code = isCash ? await nextCode(db, 1030, 1099) : await nextCode(db, 1120, 1199);
  if (!code) return c.json({ error: "No more account codes available in this range" }, 400);
  const subtype = isCash ? "cash" : "bank";
  try {
    await db.batch([
      db.prepare("INSERT INTO chart_of_accounts (code,name,type,subtype) VALUES (?,?,'asset',?)").bind(code, d.name, subtype),
      isCash
        ? db.prepare("INSERT INTO cash_accounts (name, account_id) VALUES (?, (SELECT id FROM chart_of_accounts WHERE code = ?))").bind(d.name, code)
        : db.prepare("INSERT INTO bank_accounts (name, bank_name, account_number, kind, account_id) VALUES (?,?,?,?,(SELECT id FROM chart_of_accounts WHERE code = ?))")
            .bind(d.name, d.bankName ?? null, d.accountNumber ?? null, d.kind === "wallet" ? "wallet" : "bank", code),
    ]);
  } catch (e) {
    if (/UNIQUE/i.test(String(e))) return c.json({ error: "Another account was created at the same time. Please try again." }, 409);
    throw e;
  }
  const id = await accountIdByCode(db, code);
  if (d.openingBalance > 0) {
    try {
      await postJournal(db, {
        date: d.openingDate ?? todayUTC(), kind: "opening", description: `Opening balance - ${d.name}`, referenceNo: code,
        lines: [{ accountId: id, debit: d.openingBalance, credit: 0 }, { accountId: await accountIdByCode(db, "3900"), debit: 0, credit: d.openingBalance }],
      }, user.id, c.get("ip"));
    } catch (e) {
      await db.batch([
        db.prepare("DELETE FROM cash_accounts WHERE account_id = ?").bind(id), db.prepare("DELETE FROM bank_accounts WHERE account_id = ?").bind(id),
        db.prepare("DELETE FROM chart_of_accounts WHERE id = ?").bind(id),
      ]);
      if (e instanceof PostingError) return c.json({ error: e.message }, e.status);
      throw e;
    }
  }
  await audit(db, user.id, "cashbank_account_created", "account", id, { code, name: d.name, kind: d.kind, opening: d.openingBalance }, c.get("ip"));
  return c.json({ ok: true, accountId: id, code }, 201);
});

cashBankRoutes.patch("/:id", requirePerm("cashbank.manage"), async (c) => {
  const id = Number(c.req.param("id"));
  const b = z.object({ name: z.string().trim().min(2).max(80).optional(), isActive: z.boolean().optional() }).safeParse(await c.req.json().catch(() => null));
  if (!Number.isInteger(id) || !b.success) return c.json({ error: "Invalid request" }, 400);
  const acc = await getCashBank(c.env.DB, id);
  if (!acc) return c.json({ error: "Not found" }, 404);
  const db = c.env.DB; const st: D1PreparedStatement[] = [];
  if (b.data.isActive === false) {
    if ((await accountBalance(db, id)) !== 0) return c.json({ error: "Account has a balance. Transfer it out before deactivating." }, 400);
    st.push(db.prepare("UPDATE chart_of_accounts SET is_active = 0, updated_at = datetime('now') WHERE id = ?").bind(id));
    st.push(db.prepare("UPDATE cash_accounts SET status = 'archived' WHERE account_id = ?").bind(id), db.prepare("UPDATE bank_accounts SET status = 'archived' WHERE account_id = ?").bind(id));
  }
  if (b.data.isActive === true) {
    st.push(db.prepare("UPDATE chart_of_accounts SET is_active = 1, updated_at = datetime('now') WHERE id = ?").bind(id));
    st.push(db.prepare("UPDATE cash_accounts SET status = 'active' WHERE account_id = ?").bind(id), db.prepare("UPDATE bank_accounts SET status = 'active' WHERE account_id = ?").bind(id));
  }
  if (b.data.name) {
    const dup = await db.prepare("SELECT 1 FROM chart_of_accounts WHERE name = ? COLLATE NOCASE AND id <> ?").bind(b.data.name, id).first();
    if (dup) return c.json({ error: "An account with that name already exists" }, 409);
    st.push(db.prepare("UPDATE chart_of_accounts SET name = ?, updated_at = datetime('now') WHERE id = ?").bind(b.data.name, id));
    st.push(db.prepare("UPDATE cash_accounts SET name = ? WHERE account_id = ?").bind(b.data.name, id), db.prepare("UPDATE bank_accounts SET name = ? WHERE account_id = ?").bind(b.data.name, id));
  }
  if (!st.length) return c.json({ error: "Nothing to update" }, 400);
  await db.batch(st);
  await audit(db, c.get("user").id, "cashbank_account_updated", "account", id, b.data, c.get("ip"));
  return c.json({ ok: true });
});

// ----- transfers, deposits, withdrawals: one balanced entry; money moves, none is created -----
const transferSchema = z.object({
  fromAccountId: z.number().int().positive(), toAccountId: z.number().int().positive(),
  amount: z.number().int().positive().max(1e13), date: z.string().refine(isRealDate, "Invalid date (use YYYY-MM-DD)"),
  description: z.string().max(300).optional(), referenceNo: z.string().max(60).nullish(), notes: z.string().max(1000).nullish(),
  idempotencyKey: z.string().min(16).max(100).optional(),
});

cashBankRoutes.post("/transfer", requirePerm("cashbank.manage"), async (c) => {
  const b = transferSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: b.error.issues[0]?.message ?? "Invalid request" }, 400);
  const d = b.data; const db = c.env.DB;
  if (d.fromAccountId === d.toAccountId) return c.json({ error: "Choose two different accounts" }, 400);
  const from = await getCashBank(db, d.fromAccountId); const to = await getCashBank(db, d.toAccountId);
  if (!from || !to || !from.is_active || !to.is_active) return c.json({ error: "Choose active cash or bank accounts" }, 400);
  const avail = await accountBalance(db, from.id);
  if (avail < d.amount) return c.json({ error: `Insufficient balance in ${from.name} (available ${formatPKR(Math.max(avail, 0))})` }, 409);
  const kind: EntryKind = from.subtype === "cash" && to.subtype === "bank" ? "deposit" : from.subtype === "bank" && to.subtype === "cash" ? "withdrawal" : "transfer";
  try {
    const r = await postJournal(db, {
      date: d.date, kind, description: d.description?.trim() || `${kind === "deposit" ? "Cash deposit" : kind === "withdrawal" ? "Cash withdrawal" : "Transfer"}: ${from.name} to ${to.name}`,
      referenceNo: d.referenceNo ?? null, paymentMethod: from.subtype === "cash" && to.subtype === "cash" ? "cash" : "bank_transfer", notes: d.notes ?? null,
      lines: [{ accountId: to.id, debit: d.amount, credit: 0 }, { accountId: from.id, debit: 0, credit: d.amount }],
      idempotencyKey: d.idempotencyKey,
    }, c.get("user").id, c.get("ip"), () => [
      // Race-safe: the source account must still cover this after all lines are written, else the whole batch rolls back.
      db.prepare("INSERT INTO overdraft_check (ok) SELECT CASE WHEN COALESCE(SUM(debit),0) - COALESCE(SUM(credit),0) >= 0 THEN 1 END FROM journal_lines WHERE account_id = ?").bind(from.id),
      db.prepare("DELETE FROM overdraft_check"),
    ]);
    return c.json({ ...r, kind }, r.duplicate ? 200 : 201);
  } catch (e) {
    if (e instanceof PostingError) return c.json({ error: e.message }, e.status);
    throw e;
  }
});

cashBankRoutes.get("/transfers", requirePerm("cashbank.view"), async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT je.id, je.entry_no AS entryNo, je.entry_date AS date, je.kind, je.description, je.total_amount AS amount, je.status,
            (SELECT a.name FROM journal_lines l JOIN chart_of_accounts a ON a.id = l.account_id WHERE l.entry_id = je.id AND l.credit > 0 LIMIT 1) AS fromName,
            (SELECT a.name FROM journal_lines l JOIN chart_of_accounts a ON a.id = l.account_id WHERE l.entry_id = je.id AND l.debit > 0 LIMIT 1) AS toName
       FROM journal_entries je WHERE je.kind IN ('transfer','deposit','withdrawal') ORDER BY je.entry_date DESC, je.id DESC LIMIT 100`,
  ).all();
  return c.json({ transfers: results });
});

// ----- reconciliation -----
cashBankRoutes.get("/:id/reconciliation", requirePerm("cashbank.view"), async (c) => {
  const id = Number(c.req.param("id")); const db = c.env.DB;
  const acc = Number.isInteger(id) ? await getCashBank(db, id) : null;
  if (!acc) return c.json({ error: "Not found" }, 404);
  const q = c.req.query("asOf"); const asOf = q && isRealDate(q) ? q : todayUTC();
  const rec = await db.prepare(
    `SELECT COALESCE(SUM(jl.debit),0) - COALESCE(SUM(jl.credit),0) AS n FROM reconciled_lines rl JOIN journal_lines jl ON jl.id = rl.journal_line_id WHERE jl.account_id = ?`,
  ).bind(id).first<{ n: number }>();
  const { results: lines } = await db.prepare(
    `SELECT jl.id AS lineId, je.entry_date AS date, je.entry_no AS entryNo, je.description, je.status, jl.debit, jl.credit
       FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
      WHERE jl.account_id = ? AND je.entry_date <= ? AND jl.id NOT IN (SELECT journal_line_id FROM reconciled_lines)
      ORDER BY je.entry_date, je.id, jl.line_no`,
  ).bind(id, asOf).all();
  const { results: history } = await db.prepare(
    `SELECT r.id, r.statement_date AS statementDate, r.statement_balance AS statementBalance, r.created_at AS createdAt, u.full_name AS by,
            (SELECT COUNT(*) FROM reconciled_lines WHERE reconciliation_id = r.id) AS lineCount,
            (SELECT MAX(id) FROM bank_reconciliations WHERE account_id = r.account_id) = r.id AS isLatest
       FROM bank_reconciliations r JOIN users u ON u.id = r.created_by WHERE r.account_id = ? ORDER BY r.id DESC LIMIT 50`,
  ).bind(id).all();
  return c.json({ account: acc, asOf, reconciledBalance: rec!.n, unreconciled: lines, history });
});

const reconSchema = z.object({
  statementDate: z.string().refine(isRealDate, "Invalid statement date"),
  statementBalance: z.number().int().min(-1e13).max(1e13),
  lineIds: z.array(z.number().int().positive()).min(1).max(5000),
});

cashBankRoutes.post("/:id/reconcile", requirePerm("cashbank.manage"), async (c) => {
  const id = Number(c.req.param("id")); const db = c.env.DB;
  const b = reconSchema.safeParse(await c.req.json().catch(() => null));
  const acc = Number.isInteger(id) ? await getCashBank(db, id) : null;
  if (!acc) return c.json({ error: "Not found" }, 404);
  if (!b.success) return c.json({ error: b.error.issues[0]?.message ?? "Select at least one line" }, 400);
  const ids = [...new Set(b.data.lineIds)];
  const { results } = await db.prepare(
    `SELECT jl.id, jl.debit - jl.credit AS net, je.entry_date AS date, (SELECT 1 FROM reconciled_lines rl WHERE rl.journal_line_id = jl.id) AS done
       FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE jl.account_id = ? AND jl.id IN (${ids.map(() => "?").join(",")})`,
  ).bind(id, ...ids).all<{ id: number; net: number; date: string; done: number | null }>();
  if (results.length !== ids.length) return c.json({ error: "A selected line does not belong to this account" }, 400);
  if (results.some((r) => r.done)) return c.json({ error: "A selected line is already reconciled" }, 409);
  if (results.some((r) => r.date > b.data.statementDate)) return c.json({ error: "A selected line is dated after the statement date" }, 400);
  const prior = (await db.prepare(
    `SELECT COALESCE(SUM(jl.debit),0) - COALESCE(SUM(jl.credit),0) AS n FROM reconciled_lines rl JOIN journal_lines jl ON jl.id = rl.journal_line_id WHERE jl.account_id = ?`,
  ).bind(id).first<{ n: number }>())!.n;
  const book = prior + results.reduce((s, r) => s + r.net, 0);
  const diff = b.data.statementBalance - book;
  if (diff !== 0) return c.json({ error: `Not balanced: difference of ${formatPKR(Math.abs(diff))}. Tick the items that appear on the statement.`, difference: diff, bookBalance: book }, 400);
  try {
    await db.batch([
      db.prepare("INSERT INTO bank_reconciliations (account_id, statement_date, statement_balance, book_balance, created_by) VALUES (?,?,?,?,?)")
        .bind(id, b.data.statementDate, b.data.statementBalance, book, c.get("user").id),
      ...ids.map((lid) => db.prepare("INSERT INTO reconciled_lines (journal_line_id, reconciliation_id) VALUES (?, (SELECT MAX(id) FROM bank_reconciliations WHERE account_id = ?))").bind(lid, id)),
    ]);
  } catch (e) {
    if (/UNIQUE|PRIMARY/i.test(String(e))) return c.json({ error: "A selected line was reconciled by someone else" }, 409);
    throw e;
  }
  await audit(db, c.get("user").id, "reconciliation_saved", "account", id, { statementDate: b.data.statementDate, lines: ids.length }, c.get("ip"));
  return c.json({ ok: true, bookBalance: book }, 201);
});

cashBankRoutes.delete("/reconciliations/:rid", requirePerm("cashbank.manage"), async (c) => {
  const rid = Number(c.req.param("rid")); const db = c.env.DB;
  if (!Number.isInteger(rid)) return c.json({ error: "Invalid id" }, 400);
  const r = await db.prepare("SELECT id, account_id FROM bank_reconciliations WHERE id = ?").bind(rid).first<{ id: number; account_id: number }>();
  if (!r) return c.json({ error: "Not found" }, 404);
  const later = await db.prepare("SELECT 1 FROM bank_reconciliations WHERE account_id = ? AND id > ?").bind(r.account_id, rid).first();
  if (later) return c.json({ error: "Only the most recent reconciliation can be undone" }, 409);
  await db.batch([db.prepare("DELETE FROM reconciled_lines WHERE reconciliation_id = ?").bind(rid), db.prepare("DELETE FROM bank_reconciliations WHERE id = ?").bind(rid)]);
  await audit(db, c.get("user").id, "reconciliation_undone", "account", r.account_id, { reconciliationId: rid }, c.get("ip"));
  return c.json({ ok: true });
});
