import { Hono } from "hono";
import type { AppEnv } from "../env";
import { requireAuth, requirePerm } from "../auth";
import { isRealDate } from "../posting";

type Kind = "receipt" | "payment";
const CFG = {
  receipt: { table: "receipts", no: "receipt_no", view: "receipts.view" as const },
  payment: { table: "payments", no: "payment_no", view: "payments.view" as const },
};

export function voucherRoutes(kind: Kind) {
  const c = CFG[kind];
  const app = new Hono<AppEnv>();
  app.use("*", requireAuth);

  const BASE = `
    SELECT v.id, v.${c.no} AS no, je.entry_date AS date, v.amount, v.method, v.party_type AS partyType, v.party_id AS partyId,
           COALESCE(a.name, s.name, cu.name) AS partyName, COALESCE(a.code, s.code, cu.code) AS partyCode,
           je.description, je.reference_no AS referenceNo, je.notes, je.status, v.journal_entry_id AS entryId, je.kind AS entryKind,
           u.full_name AS createdBy, je.created_at AS createdAt
      FROM ${c.table} v
      JOIN journal_entries je ON je.id = v.journal_entry_id JOIN users u ON u.id = je.created_by
      LEFT JOIN agents a ON v.party_type = 'agent' AND a.id = v.party_id
      LEFT JOIN suppliers s ON v.party_type = 'supplier' AND s.id = v.party_id
      LEFT JOIN customers cu ON v.party_type = 'customer' AND cu.id = v.party_id`;

  app.get("/", requirePerm(c.view), async (c2) => {
    const q = c2.req.query(); const where: string[] = []; const b: unknown[] = [];
    if (q.from && isRealDate(q.from)) { where.push("je.entry_date >= ?"); b.push(q.from); }
    if (q.to && isRealDate(q.to)) { where.push("je.entry_date <= ?"); b.push(q.to); }
    if (q.partyType === "agent" || q.partyType === "supplier" || q.partyType === "customer") { where.push("v.party_type = ?"); b.push(q.partyType); }
    if (q.partyType === "other") where.push("v.party_type IS NULL");
    if (q.method) { where.push("v.method = ?"); b.push(q.method); }
    if (q.q) { const l = `%${q.q}%`; where.push(`(v.${c.no} LIKE ? OR je.description LIKE ? OR je.reference_no LIKE ? OR COALESCE(a.name, s.name, cu.name, '') LIKE ?)`); b.push(l, l, l, l); }
    const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const limit = Math.min(Number(q.limit) || 100, 500); const offset = Math.max(Number(q.offset) || 0, 0);
    const { results } = await c2.env.DB.prepare(`${BASE} ${w} ORDER BY je.entry_date DESC, v.id DESC LIMIT ? OFFSET ?`).bind(...b, limit, offset).all();
    const tot = await c2.env.DB.prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN je.status = 'posted' THEN v.amount END), 0) AS total
         FROM ${c.table} v JOIN journal_entries je ON je.id = v.journal_entry_id
         LEFT JOIN agents a ON v.party_type = 'agent' AND a.id = v.party_id LEFT JOIN suppliers s ON v.party_type = 'supplier' AND s.id = v.party_id
         LEFT JOIN customers cu ON v.party_type = 'customer' AND cu.id = v.party_id ${w}`,
    ).bind(...b).first<{ n: number; total: number }>();
    return c2.json({ items: results, count: tot!.n, total: tot!.total });
  });

  app.get("/:id", requirePerm(c.view), async (c2) => {
    const id = Number(c2.req.param("id"));
    if (!Number.isInteger(id)) return c2.json({ error: "Invalid id" }, 400);
    const v = await c2.env.DB.prepare(`${BASE} WHERE v.id = ?`).bind(id).first<{ entryId: number }>();
    if (!v) return c2.json({ error: "Not found" }, 404);
    const { results: lines } = await c2.env.DB.prepare(
      `SELECT a.code AS accountCode, a.name AS accountName, a.subtype, jl.debit, jl.credit
         FROM journal_lines jl JOIN chart_of_accounts a ON a.id = jl.account_id WHERE jl.entry_id = ? ORDER BY jl.line_no`,
    ).bind(v.entryId).all<{ accountName: string; subtype: string; debit: number; credit: number }>();
    const money = lines.find((l) => l.subtype === "cash" || l.subtype === "bank");
    const other = lines.find((l) => l !== money);
    const { results: settings } = await c2.env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('company_name','company_address','company_phone','company_email')").all<{ key: string; value: string }>();
    return c2.json({ voucher: v, lines, moneyAccount: money?.accountName ?? null, otherAccount: other?.accountName ?? null, company: Object.fromEntries(settings.map((s) => [s.key, s.value])) });
  });
  return app;
}
