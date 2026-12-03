import { Hono } from "hono";
import { z } from "zod";
import { financialYear } from "@tabeer/core";
import type { AppEnv } from "../env";
import { requireAuth, requirePerm } from "../auth";
import { audit } from "../audit";
import { PostingError, isRealDate, postJournal } from "../posting";
import { fyOf, nextCode } from "../util";

export const incomeExpenseRoutes = new Hono<AppEnv>();
incomeExpenseRoutes.use("*", requireAuth);

const entrySchema = z.object({
  date: z.string().refine(isRealDate, "Invalid date (use YYYY-MM-DD)"),
  amount: z.number().int().positive().max(1e13),
  categoryAccountId: z.number().int().positive(),
  accountId: z.number().int().positive(),     // cash / bank account
  method: z.enum(["cash", "bank_transfer", "online", "other"]),
  description: z.string().max(300).optional(),
  referenceNo: z.string().max(60).nullish(),
  notes: z.string().max(1000).nullish(),
  idempotencyKey: z.string().min(16).max(100).optional(),
});

async function create(c: import("hono").Context<AppEnv>, which: "income" | "expense") {
  const b = entrySchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: b.error.issues[0]?.message ?? "Invalid request" }, 400);
  const d = b.data; const db = c.env.DB; const user = c.get("user");
  const cat = await db.prepare("SELECT id, name, type, is_active, is_control FROM chart_of_accounts WHERE id = ?").bind(d.categoryAccountId).first<{ id: number; name: string; type: string; is_active: number; is_control: number }>();
  if (!cat || !cat.is_active || cat.is_control || cat.type !== (which === "income" ? "revenue" : "expense")) return c.json({ error: `Choose a valid ${which} category` }, 400);
  const money = await db.prepare("SELECT id, subtype, is_active FROM chart_of_accounts WHERE id = ?").bind(d.accountId).first<{ id: number; subtype: string; is_active: number }>();
  if (!money || !money.is_active || (money.subtype !== "cash" && money.subtype !== "bank")) return c.json({ error: "Choose a cash or bank account" }, 400);

  const fy = fyOf(financialYear(d.date).label);
  const seq = which === "income" ? "RV" : "PV";
  const table = which === "income" ? "income" : "expenses";
  const voucher = which === "income" ? "receipts" : "payments";
  const noCol = which === "income" ? "receipt_no" : "payment_no";
  const sel = "(SELECT id FROM journal_entries WHERE idempotency_key = ?)";
  try {
    const r = await postJournal(db, {
      date: d.date, kind: which, description: d.description?.trim() || cat.name, referenceNo: d.referenceNo ?? null, paymentMethod: d.method, notes: d.notes ?? null,
      lines: which === "income"
        ? [{ accountId: money.id, debit: d.amount, credit: 0 }, { accountId: cat.id, debit: 0, credit: d.amount }]
        : [{ accountId: cat.id, debit: d.amount, credit: 0 }, { accountId: money.id, debit: 0, credit: d.amount }],
      idempotencyKey: d.idempotencyKey,
    }, user.id, c.get("ip"), (key) => [
      db.prepare("INSERT INTO number_sequences (kind, fy, last_value) VALUES (?,?,1) ON CONFLICT(kind, fy) DO UPDATE SET last_value = last_value + 1").bind(seq, fy),
      db.prepare(`INSERT INTO ${table} (journal_entry_id, category_account_id, amount) VALUES (${sel},?,?)`).bind(key, cat.id, d.amount),
      db.prepare(
        `INSERT INTO ${voucher} (${noCol}, journal_entry_id, party_type, party_id, amount, method)
         VALUES ((SELECT ? || '-' || ? || '-' || printf('%05d', last_value) FROM number_sequences WHERE kind = ? AND fy = ?), ${sel}, NULL, NULL, ?, ?)`,
      ).bind(seq, fy, seq, fy, key, d.amount, d.method),
    ]);
    return c.json(r, r.duplicate ? 200 : 201);
  } catch (e) {
    if (e instanceof PostingError) return c.json({ error: e.message }, e.status);
    throw e;
  }
}
incomeExpenseRoutes.post("/income", requirePerm("incomeexp.create"), (c) => create(c, "income"));
incomeExpenseRoutes.post("/expenses", requirePerm("incomeexp.create"), (c) => create(c, "expense"));

function lister(which: "income" | "expense") {
  const table = which === "income" ? "income" : "expenses";
  const voucher = which === "income" ? "receipts" : "payments";
  const noCol = which === "income" ? "receipt_no" : "payment_no";
  return async (c: import("hono").Context<AppEnv>) => {
    const q = c.req.query(); const where: string[] = []; const b: unknown[] = [];
    if (q.from && isRealDate(q.from)) { where.push("je.entry_date >= ?"); b.push(q.from); }
    if (q.to && isRealDate(q.to)) { where.push("je.entry_date <= ?"); b.push(q.to); }
    if (Number(q.category)) { where.push("t.category_account_id = ?"); b.push(Number(q.category)); }
    if (q.q) { const l = `%${q.q}%`; where.push("(je.description LIKE ? OR je.reference_no LIKE ? OR je.entry_no LIKE ?)"); b.push(l, l, l); }
    const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const limit = Math.min(Number(q.limit) || 100, 500); const offset = Math.max(Number(q.offset) || 0, 0);
    const { results } = await c.env.DB.prepare(
      `SELECT t.id, je.id AS entryId, je.entry_no AS entryNo, v.id AS voucherId, v.${noCol} AS voucherNo, je.entry_date AS date, je.description, je.reference_no AS referenceNo,
              t.amount, je.payment_method AS method, je.status, a.id AS categoryId, a.name AS category, u.full_name AS createdBy
         FROM ${table} t JOIN journal_entries je ON je.id = t.journal_entry_id JOIN chart_of_accounts a ON a.id = t.category_account_id
         JOIN users u ON u.id = je.created_by LEFT JOIN ${voucher} v ON v.journal_entry_id = je.id ${w}
        ORDER BY je.entry_date DESC, t.id DESC LIMIT ? OFFSET ?`,
    ).bind(...b, limit, offset).all();
    const tot = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN je.status = 'posted' THEN t.amount END),0) AS total FROM ${table} t JOIN journal_entries je ON je.id = t.journal_entry_id ${w}`,
    ).bind(...b).first<{ n: number; total: number }>();
    return c.json({ items: results, count: tot!.n, total: tot!.total });
  };
}
incomeExpenseRoutes.get("/income", requirePerm("incomeexp.view"), lister("income"));
incomeExpenseRoutes.get("/expenses", requirePerm("incomeexp.view"), lister("expense"));

// Totals by category and by month for the period (posted entries only).
incomeExpenseRoutes.get("/summary", requirePerm("incomeexp.view"), async (c) => {
  const from = c.req.query("from"); const to = c.req.query("to");
  const range: string[] = []; const rb: unknown[] = [];
  if (from && isRealDate(from)) { range.push("je.entry_date >= ?"); rb.push(from); }
  if (to && isRealDate(to)) { range.push("je.entry_date <= ?"); rb.push(to); }
  const w = ["je.status = 'posted'", ...range].join(" AND ");
  const one = async (table: string) => {
    const { results: cats } = await c.env.DB.prepare(
      `SELECT a.id, a.name, SUM(t.amount) AS total FROM ${table} t JOIN journal_entries je ON je.id = t.journal_entry_id JOIN chart_of_accounts a ON a.id = t.category_account_id
        WHERE ${w} GROUP BY a.id ORDER BY total DESC`).bind(...rb).all<{ id: number; name: string; total: number }>();
    const { results: months } = await c.env.DB.prepare(
      `SELECT substr(je.entry_date,1,7) AS month, SUM(t.amount) AS total FROM ${table} t JOIN journal_entries je ON je.id = t.journal_entry_id WHERE ${w} GROUP BY month ORDER BY month`,
    ).bind(...rb).all<{ month: string; total: number }>();
    return { categories: cats, months, total: cats.reduce((s, x) => s + x.total, 0) };
  };
  const income = await one("income"); const expenses = await one("expenses");
  return c.json({ income, expenses, net: income.total - expenses.total });
});

// ----- custom categories (a revenue or expense account) -----
incomeExpenseRoutes.get("/categories", requirePerm("incomeexp.view"), async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, code, name, type, is_system AS isSystem FROM chart_of_accounts WHERE is_active = 1 AND is_control = 0 AND type IN ('revenue','expense') ORDER BY type DESC, code",
  ).all<{ id: number; type: string }>();
  return c.json({ income: results.filter((r) => r.type === "revenue"), expense: results.filter((r) => r.type === "expense") });
});

incomeExpenseRoutes.post("/categories", requirePerm("incomeexp.create"), async (c) => {
  const b = z.object({ kind: z.enum(["income", "expense"]), name: z.string().trim().min(2).max(60) }).safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: "A category name (2-60 characters) is required" }, 400);
  const dup = await c.env.DB.prepare("SELECT 1 FROM chart_of_accounts WHERE name = ? COLLATE NOCASE").bind(b.data.name).first();
  if (dup) return c.json({ error: "A category or account with that name already exists" }, 409);
  const code = b.data.kind === "income" ? await nextCode(c.env.DB, 4600, 4899) : await nextCode(c.env.DB, 6000, 6999);
  if (!code) return c.json({ error: "No more category codes available" }, 400);
  try {
    const r = await c.env.DB.prepare("INSERT INTO chart_of_accounts (code,name,type,subtype) VALUES (?,?,?,?)")
      .bind(code, b.data.name, b.data.kind === "income" ? "revenue" : "expense", b.data.kind === "income" ? "revenue" : "expense").run();
    await audit(c.env.DB, c.get("user").id, "category_created", "account", r.meta.last_row_id, { code, ...b.data }, c.get("ip"));
    return c.json({ ok: true, id: r.meta.last_row_id, code }, 201);
  } catch (e) {
    if (/UNIQUE/i.test(String(e))) return c.json({ error: "Another category was created at the same time. Please try again." }, 409);
    throw e;
  }
});
