import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { requireAuth, requirePerm } from "../auth";
import { audit } from "../audit";
import { getLedger } from "../ledger";
import { isRealDate, todayUTC } from "../posting";

export const accountRoutes = new Hono<AppEnv>();
accountRoutes.use("*", requireAuth);

const SUBTYPE_TYPE: Record<string, string> = {
  cash: "asset", bank: "asset", receivable: "asset", other_asset: "asset",
  payable: "liability", other_liability: "liability", capital: "equity", retained_earnings: "equity",
  revenue: "revenue", expense: "expense",
};

accountRoutes.get("/", requirePerm("coa.view"), async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.code, a.name, a.type, a.subtype, a.is_control AS isControl, a.is_system AS isSystem, a.is_active AS isActive,
            COALESCE(SUM(jl.debit),0) AS debit, COALESCE(SUM(jl.credit),0) AS credit
       FROM chart_of_accounts a LEFT JOIN journal_lines jl ON jl.account_id = a.id
      GROUP BY a.id ORDER BY a.code`,
  ).all();
  return c.json({ accounts: results });
});

const createSchema = z.object({
  code: z.string().regex(/^\d{4,6}$/, "Code must be 4-6 digits"),
  name: z.string().min(2).max(100),
  subtype: z.enum(["other_asset", "other_liability", "revenue", "expense", "capital"]),
});

accountRoutes.post("/", requirePerm("coa.manage"), async (c) => {
  const b = createSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: b.error.issues[0]?.message ?? "Invalid request" }, 400);
  const dup = await c.env.DB.prepare("SELECT 1 FROM chart_of_accounts WHERE code = ?").bind(b.data.code).first();
  if (dup) return c.json({ error: "Account code already exists" }, 409);
  const r = await c.env.DB.prepare("INSERT INTO chart_of_accounts (code,name,type,subtype) VALUES (?,?,?,?)")
    .bind(b.data.code, b.data.name, SUBTYPE_TYPE[b.data.subtype], b.data.subtype).run();
  await audit(c.env.DB, c.get("user").id, "account_created", "account", r.meta.last_row_id, b.data, c.get("ip"));
  return c.json({ ok: true, id: r.meta.last_row_id }, 201);
});

accountRoutes.patch("/:id", requirePerm("coa.manage"), async (c) => {
  const id = Number(c.req.param("id"));
  const b = z.object({ name: z.string().min(2).max(100).optional(), isActive: z.boolean().optional() }).safeParse(await c.req.json().catch(() => null));
  if (!Number.isInteger(id) || !b.success) return c.json({ error: "Invalid request" }, 400);
  const a = await c.env.DB.prepare("SELECT is_system, is_control FROM chart_of_accounts WHERE id = ?").bind(id).first<{ is_system: number; is_control: number }>();
  if (!a) return c.json({ error: "Not found" }, 404);
  if (b.data.isActive === false) {
    if (a.is_system) return c.json({ error: "System accounts cannot be deactivated" }, 400);
    const bal = await c.env.DB.prepare("SELECT COALESCE(SUM(debit),0) - COALESCE(SUM(credit),0) AS n FROM journal_lines WHERE account_id = ?").bind(id).first<{ n: number }>();
    if (bal!.n !== 0) return c.json({ error: "Account has a non-zero balance" }, 400);
  }
  const sets: string[] = []; const vals: unknown[] = [];
  if (b.data.name) { sets.push("name = ?"); vals.push(b.data.name); }
  if (b.data.isActive !== undefined) { sets.push("is_active = ?"); vals.push(b.data.isActive ? 1 : 0); }
  if (!sets.length) return c.json({ error: "Nothing to update" }, 400);
  await c.env.DB.prepare(`UPDATE chart_of_accounts SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ?`).bind(...vals, id).run();
  await audit(c.env.DB, c.get("user").id, "account_updated", "account", id, b.data, c.get("ip"));
  return c.json({ ok: true });
});

const dateQ = (v: string | undefined) => (v && isRealDate(v) ? v : undefined);

// General ledger for one account
accountRoutes.get("/:id/ledger", requirePerm("ledger.view"), async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid id" }, 400);
  const acc = await c.env.DB.prepare("SELECT id, code, name, type FROM chart_of_accounts WHERE id = ?").bind(id).first();
  if (!acc) return c.json({ error: "Not found" }, 404);
  const ledger = await getLedger(c.env.DB, { accountId: id, from: dateQ(c.req.query("from")), to: dateQ(c.req.query("to")) });
  return c.json({ account: acc, ...ledger });
});

export const trialBalanceRoutes = new Hono<AppEnv>();
trialBalanceRoutes.use("*", requireAuth);
trialBalanceRoutes.get("/", requirePerm("reports.view"), async (c) => {
  const from = dateQ(c.req.query("from")); const to = dateQ(c.req.query("to")) ?? todayUTC();
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.code, a.name, a.type,
            COALESCE(SUM(jl.debit),0) AS debit, COALESCE(SUM(jl.credit),0) AS credit
       FROM chart_of_accounts a
       LEFT JOIN (SELECT jl.* FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
                   WHERE je.entry_date <= ? ${from ? "AND je.entry_date >= ?" : ""}) jl ON jl.account_id = a.id
      GROUP BY a.id HAVING debit <> 0 OR credit <> 0 ORDER BY a.code`,
  ).bind(...(from ? [to, from] : [to])).all<{ id: number; code: string; name: string; type: string; debit: number; credit: number }>();
  const rows = results.map((r) => {
    const net = r.debit - r.credit;
    return { ...r, balanceDebit: net > 0 ? net : 0, balanceCredit: net < 0 ? -net : 0 };
  });
  const totalDebit = rows.reduce((s, r) => s + r.balanceDebit, 0);
  const totalCredit = rows.reduce((s, r) => s + r.balanceCredit, 0);
  return c.json({ from: from ?? null, to, rows, totalDebit, totalCredit, balanced: totalDebit === totalCredit });
});
