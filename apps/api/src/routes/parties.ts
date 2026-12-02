import { Hono } from "hono";
import { z } from "zod";
import { hasPermission, type Permission, type PartyType } from "@tabeer/core";
import type { AppEnv } from "../env";
import { requireAuth, requirePerm } from "../auth";
import { audit } from "../audit";
import { PostingError, isRealDate, postJournal, todayUTC, type EntryKind, type PaymentMethod } from "../posting";

interface Cfg {
  table: string; prefix: string; control: string; view: Permission; manage: Permission;
  fields: Record<string, string>;   // camelCase API field -> snake_case column
  select: string;                    // extra select aliases
}
const COMMON = { name: "name", phone: "phone", whatsapp: "whatsapp", email: "email", address: "address", notes: "notes" };
const CFG: Record<PartyType, Cfg> = {
  agent: {
    table: "agents", prefix: "AG", control: "1200", view: "agents.view", manage: "agents.manage",
    fields: { ...COMMON, businessName: "business_name", creditLimit: "credit_limit" },
    select: "p.business_name AS businessName, p.credit_limit AS creditLimit",
  },
  supplier: {
    table: "suppliers", prefix: "SU", control: "2100", view: "suppliers.view", manage: "suppliers.manage",
    fields: { ...COMMON, category: "category", contactPerson: "contact_person" },
    select: "p.category AS category, p.contact_person AS contactPerson",
  },
  customer: {
    table: "customers", prefix: "CU", control: "1210", view: "customers.view", manage: "customers.manage",
    fields: { ...COMMON }, select: "p.is_walkin_pool AS isWalkinPool",
  },
};

const text = (max: number) => z.string().max(max).nullish().transform((v) => (v && v.trim() ? v.trim() : null));
const base = {
  name: z.string().trim().min(2).max(120),
  phone: text(40), whatsapp: text(40), address: text(300), notes: text(1000),
  email: z.string().max(120).nullish().refine((v) => !v || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), "Invalid email").transform((v) => (v && v.trim() ? v.trim() : null)),
};
const opening = {
  openingBalance: z.number().int().min(0).max(1e13).default(0),
  openingSide: z.enum(["Dr", "Cr"]).optional(),
  openingDate: z.string().refine(isRealDate, "Invalid opening date").optional(),
};
const SCHEMA: Record<PartyType, z.ZodObject<z.ZodRawShape>> = {
  agent: z.object({ ...base, businessName: text(120), creditLimit: z.number().int().min(0).max(1e13).default(0) }),
  supplier: z.object({
    ...base, category: z.enum(["airline", "hotel", "ticket", "visa", "transport", "umrah", "other"]), contactPerson: text(120),
  }),
  customer: z.object({ ...base }),
};

const SELECT = (c: Cfg, type: PartyType) => `
  SELECT p.id, p.code, p.name, p.phone, ${type === "customer" ? "NULL" : "p.whatsapp"} AS whatsapp, p.email, p.address, p.notes, p.status, p.version,
         p.opening_balance AS openingBalance, p.created_at AS createdAt, ${c.select},
         COALESCE(b.debit,0) AS totalDebit, COALESCE(b.credit,0) AS totalCredit,
         COALESCE(b.debit,0) - COALESCE(b.credit,0) AS balance, b.lastDate AS lastActivity
    FROM ${c.table} p
    LEFT JOIN (SELECT jl.party_id, SUM(jl.debit) AS debit, SUM(jl.credit) AS credit, MAX(je.entry_date) AS lastDate
                 FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
                WHERE jl.party_type = '${type}' GROUP BY jl.party_id) b ON b.party_id = p.id`;

export function partyRoutes(type: PartyType) {
  const c = CFG[type];
  const app = new Hono<AppEnv>();
  app.use("*", requireAuth);

  app.get("/", requirePerm(c.view), async (c2) => {
    const q = c2.req.query(); const where: string[] = []; const b: unknown[] = [];
    if (q.status === "active" || q.status === "archived") { where.push("p.status = ?"); b.push(q.status); }
    if (type === "supplier" && q.category) { where.push("p.category = ?"); b.push(q.category); }
    if (q.q) { const l = `%${q.q}%`; where.push("(p.name LIKE ? OR p.code LIKE ? OR p.phone LIKE ?)"); b.push(l, l, l); }
    const { results } = await c2.env.DB.prepare(`${SELECT(c, type)} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY p.name LIMIT 1000`).bind(...b).all();
    return c2.json({ items: results });
  });

  app.get("/:id", requirePerm(c.view), async (c2) => {
    const id = Number(c2.req.param("id"));
    if (!Number.isInteger(id)) return c2.json({ error: "Invalid id" }, 400);
    const row = await c2.env.DB.prepare(`${SELECT(c, type)} WHERE p.id = ?`).bind(id).first();
    return row ? c2.json({ item: row }) : c2.json({ error: "Not found" }, 404);
  });

  if (type !== "customer") {
    const createSchema = SCHEMA[type].extend(opening);
    app.post("/", requirePerm(c.manage), async (c2) => {
      const parsed = createSchema.safeParse(await c2.req.json().catch(() => null));
      if (!parsed.success) return c2.json({ error: parsed.error.issues[0]?.message ?? "Invalid request" }, 400);
      const d = parsed.data as Record<string, unknown> & { openingBalance: number; openingSide?: "Dr" | "Cr"; openingDate?: string };
      const side = d.openingSide ?? (type === "agent" ? "Dr" : "Cr");
      const signed = d.openingBalance === 0 ? 0 : side === "Dr" ? d.openingBalance : -d.openingBalance;
      const cols = Object.entries(c.fields); const db = c2.env.DB; const user = c2.get("user");
      const res = await db.batch([
        db.prepare("INSERT INTO number_sequences (kind, fy, last_value) VALUES (?, '', 1) ON CONFLICT(kind, fy) DO UPDATE SET last_value = last_value + 1").bind(c.prefix),
        db.prepare(
          `INSERT INTO ${c.table} (code, ${cols.map(([, col]) => col).join(", ")}, opening_balance)
           VALUES ((SELECT ? || '-' || printf('%04d', last_value) FROM number_sequences WHERE kind = ? AND fy = ''), ${cols.map(() => "?").join(", ")}, ?)`,
        ).bind(c.prefix, c.prefix, ...cols.map(([k]) => d[k] ?? null), signed),
      ]);
      const id = res[1].meta.last_row_id as number;
      const party = await db.prepare(`SELECT code, name FROM ${c.table} WHERE id = ?`).bind(id).first<{ code: string; name: string }>();
      if (signed !== 0) {
        const open = d.openingBalance;
        try {
          await postJournal(db, {
            date: d.openingDate ?? todayUTC(), kind: "opening", description: `Opening balance - ${party!.name}`, referenceNo: party!.code,
            lines: [
              { accountId: await accountId(db, c.control), debit: side === "Dr" ? open : 0, credit: side === "Cr" ? open : 0, partyType: type, partyId: id },
              { accountId: await accountId(db, "3900"), debit: side === "Cr" ? open : 0, credit: side === "Dr" ? open : 0 },
            ],
          }, user.id, c2.get("ip"));
        } catch (e) {
          await db.prepare(`DELETE FROM ${c.table} WHERE id = ?`).bind(id).run();   // nothing references it yet
          if (e instanceof PostingError) return c2.json({ error: e.message }, e.status);
          throw e;
        }
      }
      await audit(db, user.id, `${type}_created`, type, id, { code: party!.code, openingBalance: signed }, c2.get("ip"));
      return c2.json({ ok: true, id, code: party!.code }, 201);
    });

    const patchSchema = SCHEMA[type].partial().extend({ version: z.number().int().positive() });
    app.patch("/:id", requirePerm(c.manage), async (c2) => {
      const id = Number(c2.req.param("id"));
      const parsed = patchSchema.safeParse(await c2.req.json().catch(() => null));
      if (!Number.isInteger(id) || !parsed.success) return c2.json({ error: parsed.success ? "Invalid id" : (parsed.error.issues[0]?.message ?? "Invalid request") }, 400);
      const d = parsed.data as Record<string, unknown> & { version: number };
      const sets: string[] = []; const vals: unknown[] = [];
      for (const [k, col] of Object.entries(c.fields)) if (k in d && d[k] !== undefined) { sets.push(`${col} = ?`); vals.push(d[k]); }
      if (!sets.length) return c2.json({ error: "Nothing to update" }, 400);
      const r = await c2.env.DB.prepare(`UPDATE ${c.table} SET ${sets.join(", ")}, version = version + 1, updated_at = datetime('now') WHERE id = ? AND version = ?`)
        .bind(...vals, id, d.version).run();
      if (!r.meta.changes) {
        const exists = await c2.env.DB.prepare(`SELECT 1 FROM ${c.table} WHERE id = ?`).bind(id).first();
        return exists ? c2.json({ error: "This record was changed by someone else. Reload and try again." }, 409) : c2.json({ error: "Not found" }, 404);
      }
      await audit(c2.env.DB, c2.get("user").id, `${type}_updated`, type, id, { fields: Object.keys(d).filter((k) => k !== "version") }, c2.get("ip"));
      return c2.json({ ok: true });
    });

    for (const [action, status] of [["archive", "archived"], ["unarchive", "active"]] as const) {
      app.post(`/:id/${action}`, requirePerm(c.manage), async (c2) => {
        const id = Number(c2.req.param("id"));
        if (!Number.isInteger(id)) return c2.json({ error: "Invalid id" }, 400);
        const r = await c2.env.DB.prepare(`UPDATE ${c.table} SET status = ?, version = version + 1, updated_at = datetime('now') WHERE id = ?`).bind(status, id).run();
        if (!r.meta.changes) return c2.json({ error: "Not found" }, 404);
        await audit(c2.env.DB, c2.get("user").id, `${type}_${action}d`, type, id, undefined, c2.get("ip"));
        return c2.json({ ok: true });
      });
    }
  }

  // ----- Transactions on a party ledger -----
  const txSchema = z.object({
    kind: z.enum(["charge", "receive", "pay"]),
    date: z.string().refine(isRealDate, "Invalid date (use YYYY-MM-DD)"),
    amount: z.number().int().positive().max(1e13),
    accountId: z.number().int().positive(),
    description: z.string().max(300).optional(),
    referenceNo: z.string().max(60).nullish(),
    paymentMethod: z.enum(["cash", "bank_transfer", "online", "other"]).nullish(),
    notes: z.string().max(1000).nullish(),
    overrideCreditLimit: z.boolean().optional(),
    idempotencyKey: z.string().min(16).max(100).optional(),
  });
  const NEEDS: Record<string, Permission> = { charge: "invoices.create", receive: "receipts.create", pay: "payments.create" };

  app.post("/:id/transactions", requirePerm(c.view), async (c2) => {
    const id = Number(c2.req.param("id"));
    const parsed = txSchema.safeParse(await c2.req.json().catch(() => null));
    if (!Number.isInteger(id) || !parsed.success) return c2.json({ error: parsed.success ? "Invalid id" : (parsed.error.issues[0]?.message ?? "Invalid request") }, 400);
    const d = parsed.data; const user = c2.get("user"); const db = c2.env.DB;
    if (!hasPermission(user.role, user.permissions, NEEDS[d.kind])) return c2.json({ error: "Forbidden" }, 403);
    const party = await db.prepare(`${SELECT(c, type)} WHERE p.id = ?`).bind(id).first<{ id: number; name: string; status: string; balance: number; creditLimit?: number }>();
    if (!party) return c2.json({ error: "Not found" }, 404);
    if (party.status !== "active") return c2.json({ error: "This account is archived" }, 400);

    const acc = await db.prepare("SELECT id, type, subtype, is_active, is_control FROM chart_of_accounts WHERE id = ?").bind(d.accountId)
      .first<{ id: number; type: string; subtype: string; is_active: number; is_control: number }>();
    if (!acc || !acc.is_active || acc.is_control) return c2.json({ error: "Choose a valid account" }, 400);
    if (d.kind === "charge") {
      const want = type === "supplier" ? "expense" : "revenue";
      if (acc.type !== want) return c2.json({ error: `Choose a ${want} account` }, 400);
    } else {
      if (acc.subtype !== "cash" && acc.subtype !== "bank") return c2.json({ error: "Choose a cash or bank account" }, 400);
      if (!d.paymentMethod) return c2.json({ error: "Payment method is required" }, 400);
    }
    if (type === "agent" && d.kind === "charge" && party.creditLimit && party.creditLimit > 0 && party.balance + d.amount > party.creditLimit) {
      if (!d.overrideCreditLimit) return c2.json({ error: "Credit limit exceeded", code: "CREDIT_LIMIT", balance: party.balance, creditLimit: party.creditLimit }, 409);
      if (!hasPermission(user.role, user.permissions, "agents.manage")) return c2.json({ error: "Only a manager can exceed the credit limit" }, 403);
    }

    const ctl = await accountId(db, c.control);
    const partySide: "debit" | "credit" = d.kind === "charge" ? (type === "supplier" ? "credit" : "debit") : d.kind === "receive" ? "credit" : "debit";
    const other = partySide === "debit" ? "credit" : "debit";
    const lines = [
      { accountId: ctl, debit: partySide === "debit" ? d.amount : 0, credit: partySide === "credit" ? d.amount : 0, partyType: type, partyId: id },
      { accountId: d.accountId, debit: other === "debit" ? d.amount : 0, credit: other === "credit" ? d.amount : 0 },
    ];
    const kind: EntryKind = d.kind === "charge" ? (type === "supplier" ? "purchase" : "sale") : d.kind === "receive" ? "receipt" : "payment";
    const label = d.kind === "charge" ? (type === "supplier" ? `Purchase from ${party.name}` : `Sale to ${party.name}`)
      : d.kind === "receive" ? `Payment received from ${party.name}` : `Payment to ${party.name}`;
    const method = (d.paymentMethod ?? null) as PaymentMethod | null;
    const extra = d.kind === "charge" ? undefined : (key: string) => [db.prepare(
      `INSERT INTO ${d.kind === "receive" ? "receipts" : "payments"} (${d.kind === "receive" ? "receipt_no" : "payment_no"}, journal_entry_id, party_type, party_id, amount, method)
       VALUES ((SELECT entry_no FROM journal_entries WHERE idempotency_key = ?), (SELECT id FROM journal_entries WHERE idempotency_key = ?), ?, ?, ?, ?)`,
    ).bind(key, key, type, id, d.amount, method)];
    try {
      const r = await postJournal(db, {
        date: d.date, kind, description: d.description?.trim() || label, referenceNo: d.referenceNo ?? null,
        paymentMethod: method, notes: d.notes ?? null, lines, idempotencyKey: d.idempotencyKey,
      }, user.id, c2.get("ip"), extra);
      return c2.json(r, r.duplicate ? 200 : 201);
    } catch (e) {
      if (e instanceof PostingError) return c2.json({ error: e.message }, e.status);
      throw e;
    }
  });

  return app;
}

async function accountId(db: D1Database, code: string): Promise<number> {
  const r = await db.prepare("SELECT id FROM chart_of_accounts WHERE code = ?").bind(code).first<{ id: number }>();
  if (!r) throw new Error(`System account ${code} is missing`);
  return r.id;
}

/** Cash/bank and category lookups for forms. */
export const lookupRoutes = new Hono<AppEnv>();
lookupRoutes.use("*", requireAuth);
lookupRoutes.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, code, name, type, subtype FROM chart_of_accounts WHERE is_active = 1 AND is_control = 0 AND subtype IN ('cash','bank','revenue','expense') ORDER BY code",
  ).all<{ id: number; code: string; name: string; type: string; subtype: string }>();
  return c.json({
    cashBank: results.filter((a) => a.subtype === "cash" || a.subtype === "bank"),
    revenue: results.filter((a) => a.subtype === "revenue"),
    expense: results.filter((a) => a.subtype === "expense"),
  });
});
