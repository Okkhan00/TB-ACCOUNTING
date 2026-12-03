import { Hono } from "hono";
import { z } from "zod";
import { hasPermission } from "@tabeer/core";
import type { AppEnv } from "../env";
import { requireAuth, requirePerm } from "../auth";
import { postJournal, reverseEntry, PostingError, isRealDate, type PaymentMethod } from "../posting";
import { accountIdByCode } from "../util";

/**
 * Invoices are journal entries with extra detail. Invoice number = journal entry number (SI-/PI-, gap-free).
 * "Paid" and "void" are always derived from the books (linked receipts/payments, entry status), never stored twice.
 */
const itemSchema = z.object({
  description: z.string().trim().min(1).max(200),
  quantity: z.number().int().min(1).max(100000),
  unitPrice: z.number().int().min(0).max(1e12),
  accountId: z.number().int().positive(),
});
const createSchema = z.object({
  kind: z.enum(["sales", "purchase"]),
  partyType: z.enum(["agent", "customer", "supplier"]),
  partyId: z.number().int().positive(),
  date: z.string(), dueDate: z.string().nullable().optional(),
  items: z.array(itemSchema).min(1).max(50),
  notes: z.string().max(1000).nullable().optional(),
  overrideCreditLimit: z.boolean().optional(),
  idempotencyKey: z.string().min(16).max(64).optional(),
});
const paySchema = z.object({
  date: z.string(), amount: z.number().int().positive().max(1e13), accountId: z.number().int().positive(),
  method: z.enum(["cash", "bank_transfer", "online", "other"]), idempotencyKey: z.string().min(16).max(64).optional(),
});
const PARTY_TABLE = { agent: "agents", supplier: "suppliers", customer: "customers" } as const;

const BASE = `
  SELECT i.id, i.invoice_no AS no, i.kind, i.invoice_date AS date, i.due_date AS dueDate, i.party_type AS partyType, i.party_id AS partyId,
         COALESCE(a.name, s.name, cu.name) AS partyName, COALESCE(a.code, s.code, cu.code) AS partyCode,
         i.total, i.notes, i.journal_entry_id AS entryId, u.full_name AS createdBy, i.created_at AS createdAt,
         COALESCE((SELECT SUM(r.amount) FROM receipts r JOIN journal_entries e ON e.id = r.journal_entry_id WHERE r.invoice_id = i.id AND e.status = 'posted'), 0)
       + COALESCE((SELECT SUM(p.amount) FROM payments p JOIN journal_entries e ON e.id = p.journal_entry_id WHERE p.invoice_id = i.id AND e.status = 'posted'), 0) AS paid,
         CASE WHEN je.status = 'reversed' THEN 'void' ELSE 'issued' END AS status
    FROM invoices i JOIN journal_entries je ON je.id = i.journal_entry_id JOIN users u ON u.id = i.created_by
    LEFT JOIN agents a ON i.party_type = 'agent' AND a.id = i.party_id
    LEFT JOIN suppliers s ON i.party_type = 'supplier' AND s.id = i.party_id
    LEFT JOIN customers cu ON i.party_type = 'customer' AND cu.id = i.party_id`;
type Inv = { id: number; total: number; paid: number; status: string; kind: "sales" | "purchase"; partyType: "agent" | "supplier" | "customer"; partyId: number; entryId: number; no: string; partyName: string };
const withState = <T extends { total: number; paid: number; status: string }>(r: T) => ({
  ...r, outstanding: r.status === "void" ? 0 : r.total - r.paid,
  payStatus: r.status === "void" ? "void" : r.paid >= r.total ? "paid" : r.paid > 0 ? "partial" : "unpaid",
});

export const invoiceRoutes = new Hono<AppEnv>();
invoiceRoutes.use("*", requireAuth);

invoiceRoutes.get("/", requirePerm("invoices.view"), async (c) => {
  const q = c.req.query(); const where: string[] = []; const b: unknown[] = [];
  if (q.kind === "sales" || q.kind === "purchase") { where.push("i.kind = ?"); b.push(q.kind); }
  if (q.from && isRealDate(q.from)) { where.push("i.invoice_date >= ?"); b.push(q.from); }
  if (q.to && isRealDate(q.to)) { where.push("i.invoice_date <= ?"); b.push(q.to); }
  if (q.q) { const l = `%${q.q}%`; where.push("(i.invoice_no LIKE ? OR COALESCE(a.name, s.name, cu.name) LIKE ?)"); b.push(l, l); }
  const { results } = await c.env.DB.prepare(`${BASE} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY i.invoice_date DESC, i.id DESC LIMIT 500`).bind(...b).all<Inv & { total: number; paid: number; status: string }>();
  let items = results.map(withState);
  if (q.status === "unpaid" || q.status === "partial" || q.status === "paid" || q.status === "void") items = items.filter((i) => i.payStatus === q.status);
  const live = items.filter((i) => i.status !== "void");
  return c.json({ items, count: items.length, total: live.reduce((s, i) => s + i.total, 0), outstanding: live.reduce((s, i) => s + i.outstanding, 0) });
});

invoiceRoutes.get("/:id", requirePerm("invoices.view"), async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid id" }, 400);
  const inv = await c.env.DB.prepare(`${BASE} WHERE i.id = ?`).bind(id).first<Inv & { total: number; paid: number; status: string }>();
  if (!inv) return c.json({ error: "Not found" }, 404);
  const { results: items } = await c.env.DB.prepare(
    `SELECT ii.description, ii.quantity, ii.unit_price AS unitPrice, ii.quantity * ii.unit_price AS amount, a.name AS accountName
       FROM invoice_items ii LEFT JOIN chart_of_accounts a ON a.id = ii.revenue_account_id WHERE ii.invoice_id = ? ORDER BY ii.id`,
  ).bind(id).all();
  const { results: payments } = await c.env.DB.prepare(
    `SELECT v.no, v.date, v.amount, v.method, v.status FROM (
       SELECT r.receipt_no AS no, e.entry_date AS date, r.amount, r.method, e.status, r.invoice_id FROM receipts r JOIN journal_entries e ON e.id = r.journal_entry_id
       UNION ALL SELECT p.payment_no, e.entry_date, p.amount, p.method, e.status, p.invoice_id FROM payments p JOIN journal_entries e ON e.id = p.journal_entry_id) v
      WHERE v.invoice_id = ? ORDER BY v.date, v.no`,
  ).bind(id).all();
  const { results: st } = await c.env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('company_name','company_address','company_phone','company_email')").all<{ key: string; value: string }>();
  return c.json({ invoice: withState(inv), items, payments, company: Object.fromEntries(st.map((s) => [s.key, s.value])) });
});

invoiceRoutes.post("/", requirePerm("invoices.create"), async (c) => {
  const p = createSchema.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: p.error.issues[0]?.message ?? "Invalid request" }, 400);
  const d = p.data; const db = c.env.DB; const user = c.get("user");
  if (!isRealDate(d.date) || (d.dueDate && !isRealDate(d.dueDate))) return c.json({ error: "Invalid date" }, 400);
  if (d.dueDate && d.dueDate < d.date) return c.json({ error: "Due date cannot be before the invoice date" }, 400);
  const okParty = d.kind === "sales" ? d.partyType !== "supplier" : d.partyType === "supplier";
  if (!okParty) return c.json({ error: d.kind === "sales" ? "A sales invoice is for an agent or customer" : "A purchase invoice is for a supplier" }, 400);

  const party = await db.prepare(`SELECT id, name, status${d.partyType === "agent" ? ", credit_limit AS creditLimit" : ""} FROM ${PARTY_TABLE[d.partyType]} WHERE id = ?`).bind(d.partyId).first<{ id: number; name: string; status: string; creditLimit?: number }>();
  if (!party) return c.json({ error: "Party not found" }, 404);
  if (party.status !== "active") return c.json({ error: "This account is archived" }, 400);

  const want = d.kind === "sales" ? "revenue" : "expense";
  const ids = [...new Set(d.items.map((i) => i.accountId))];
  const { results: accs } = await db.prepare(`SELECT id, type, is_active, is_control FROM chart_of_accounts WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all<{ id: number; type: string; is_active: number; is_control: number }>();
  if (accs.length !== ids.length || accs.some((a) => a.type !== want || !a.is_active || a.is_control)) return c.json({ error: `Every line needs a valid ${want} account` }, 400);

  const byAcc = new Map<number, number>(); let total = 0;
  for (const i of d.items) { const amt = i.quantity * i.unitPrice; byAcc.set(i.accountId, (byAcc.get(i.accountId) ?? 0) + amt); total += amt; }
  if (total <= 0) return c.json({ error: "Invoice total must be greater than zero" }, 400);
  if (!Number.isSafeInteger(total)) return c.json({ error: "Invoice total is too large" }, 400);

  if (d.partyType === "agent" && party.creditLimit && party.creditLimit > 0) {
    const bal = (await db.prepare("SELECT COALESCE(SUM(debit - credit),0) AS n FROM journal_lines WHERE party_type = 'agent' AND party_id = ?").bind(d.partyId).first<{ n: number }>())!.n;
    if (bal + total > party.creditLimit) {
      if (!d.overrideCreditLimit) return c.json({ error: "Credit limit exceeded", code: "CREDIT_LIMIT", balance: bal, creditLimit: party.creditLimit }, 409);
      if (!hasPermission(user.role, user.permissions, "agents.manage")) return c.json({ error: "Only a manager can exceed the credit limit" }, 403);
    }
  }
  const ctl = await accountIdByCode(db, d.partyType === "supplier" ? "2100" : d.partyType === "agent" ? "1200" : "1210");
  const sales = d.kind === "sales";
  const lines = [
    { accountId: ctl, debit: sales ? total : 0, credit: sales ? 0 : total, partyType: d.partyType, partyId: d.partyId },
    ...[...byAcc].map(([accountId, amt]) => ({ accountId, debit: sales ? 0 : amt, credit: sales ? amt : 0 })),
  ];
  const key = d.idempotencyKey ?? crypto.randomUUID().replace(/-/g, "");
  const entryId = "(SELECT id FROM journal_entries WHERE idempotency_key = ?)";
  try {
    const r = await postJournal(db, {
      date: d.date, kind: sales ? "sale" : "purchase", description: `${sales ? "Sales" : "Purchase"} invoice — ${party.name}`, notes: d.notes ?? null, lines, idempotencyKey: key,
    }, user.id, c.get("ip"), (k) => [
      db.prepare(`INSERT INTO invoices (invoice_no, kind, invoice_date, due_date, party_type, party_id, total, journal_entry_id, notes, created_by)
        VALUES ((SELECT entry_no FROM journal_entries WHERE idempotency_key = ?), ?, ?, ?, ?, ?, ?, ${entryId}, ?, ?)`)
        .bind(k, d.kind, d.date, d.dueDate ?? null, d.partyType, d.partyId, total, k, d.notes ?? null, user.id),
      ...d.items.map((i) => db.prepare(`INSERT INTO invoice_items (invoice_id, description, quantity, unit_price, revenue_account_id)
        VALUES ((SELECT id FROM invoices WHERE journal_entry_id = ${entryId}), ?, ?, ?, ?)`).bind(k, i.description, i.quantity, i.unitPrice, i.accountId)),
    ]);
    const inv = await db.prepare("SELECT id FROM invoices WHERE journal_entry_id = ?").bind(r.id).first<{ id: number }>();
    return c.json({ id: inv!.id, no: r.entryNo, total, duplicate: r.duplicate }, r.duplicate ? 200 : 201);
  } catch (e) {
    if (e instanceof PostingError) return c.json({ error: e.message }, e.status);
    throw e;
  }
});

/** Record a payment against one invoice (receipt for sales, payment for purchase). */
invoiceRoutes.post("/:id/payments", requireAuth, async (c) => {
  const id = Number(c.req.param("id")); const user = c.get("user"); const db = c.env.DB;
  const p = paySchema.safeParse(await c.req.json().catch(() => null));
  if (!Number.isInteger(id) || !p.success) return c.json({ error: p.success ? "Invalid id" : (p.error.issues[0]?.message ?? "Invalid request") }, 400);
  const inv = await db.prepare(`${BASE} WHERE i.id = ?`).bind(id).first<Inv & { total: number; paid: number; status: string }>();
  if (!inv) return c.json({ error: "Not found" }, 404);
  const sales = inv.kind === "sales";
  if (!hasPermission(user.role, user.permissions, sales ? "receipts.create" : "payments.create")) return c.json({ error: "Forbidden" }, 403);
  if (inv.status === "void") return c.json({ error: "This invoice is void" }, 409);
  const d = p.data;
  if (!isRealDate(d.date)) return c.json({ error: "Invalid date" }, 400);
  if (d.amount > inv.total - inv.paid) return c.json({ error: "Amount is more than the outstanding balance of this invoice" }, 400);
  const money = await db.prepare("SELECT id FROM chart_of_accounts WHERE id = ? AND subtype IN ('cash','bank') AND is_active = 1").bind(d.accountId).first();
  if (!money) return c.json({ error: "Choose a cash or bank account" }, 400);
  const ctl = await accountIdByCode(db, inv.partyType === "supplier" ? "2100" : inv.partyType === "agent" ? "1200" : "1210");
  const lines = [
    { accountId: ctl, debit: sales ? 0 : d.amount, credit: sales ? d.amount : 0, partyType: inv.partyType, partyId: inv.partyId },
    { accountId: d.accountId, debit: sales ? d.amount : 0, credit: sales ? 0 : d.amount },
  ];
  const tbl = sales ? "receipts" : "payments"; const col = sales ? "receipt_no" : "payment_no";
  try {
    const r = await postJournal(db, {
      date: d.date, kind: sales ? "receipt" : "payment", description: `${sales ? "Payment received" : "Payment made"} against ${inv.no} — ${inv.partyName}`,
      referenceNo: inv.no, paymentMethod: d.method as PaymentMethod, lines, idempotencyKey: d.idempotencyKey,
    }, user.id, c.get("ip"), (k) => [db.prepare(
      `INSERT INTO ${tbl} (${col}, journal_entry_id, party_type, party_id, amount, method, invoice_id)
       VALUES ((SELECT entry_no FROM journal_entries WHERE idempotency_key = ?), (SELECT id FROM journal_entries WHERE idempotency_key = ?), ?, ?, ?, ?, ?)`,
    ).bind(k, k, inv.partyType, inv.partyId, d.amount, d.method, id)]);
    return c.json(r, r.duplicate ? 200 : 201);
  } catch (e) {
    if (e instanceof PostingError) return c.json({ error: e.message }, e.status);
    throw e;
  }
});

invoiceRoutes.post("/:id/void", requirePerm("journal.reverse"), async (c) => {
  const id = Number(c.req.param("id"));
  const b = z.object({ reason: z.string().trim().min(3).max(300) }).safeParse(await c.req.json().catch(() => null));
  if (!Number.isInteger(id) || !b.success) return c.json({ error: "A reason is required" }, 400);
  const inv = await c.env.DB.prepare(`${BASE} WHERE i.id = ?`).bind(id).first<Inv & { total: number; paid: number; status: string }>();
  if (!inv) return c.json({ error: "Not found" }, 404);
  if (inv.status === "void") return c.json({ error: "Invoice is already void" }, 409);
  if (inv.paid > 0) return c.json({ error: "This invoice has payments. Reverse the payments first, then void the invoice." }, 409);
  try { return c.json(await reverseEntry(c.env.DB, inv.entryId, `Void ${inv.no}: ${b.data.reason}`, c.get("user").id, c.get("ip")), 201); }
  catch (e) { if (e instanceof PostingError) return c.json({ error: e.message }, e.status); throw e; }
});
