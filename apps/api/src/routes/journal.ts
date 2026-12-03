import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { requireAuth, requirePerm } from "../auth";
import { PostingError, isRealDate, postJournal, reverseEntry, type PostInput } from "../posting";

export const journalRoutes = new Hono<AppEnv>();
journalRoutes.use("*", requireAuth);

const lineSchema = z.object({
  accountId: z.number().int().positive(),
  debit: z.number().int().min(0).default(0),
  credit: z.number().int().min(0).default(0),
  partyType: z.enum(["agent", "supplier", "customer"]).nullable().optional(),
  partyId: z.number().int().positive().nullable().optional(),
  memo: z.string().max(200).optional(),
});
const entrySchema = z.object({
  date: z.string().refine(isRealDate, "Invalid date (use YYYY-MM-DD)"),
  kind: z.enum(["general", "adjustment", "opening"]).default("general"),
  description: z.string().min(2).max(300),
  referenceNo: z.string().max(60).nullable().optional(),
  paymentMethod: z.enum(["cash", "bank_transfer", "online", "other"]).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  lines: z.array(lineSchema).min(2).max(100),
  idempotencyKey: z.string().min(16).max(100).optional(),
});

function fail(c: { json: (b: unknown, s: 400 | 404 | 409) => Response }, e: unknown) {
  if (e instanceof PostingError) return c.json({ error: e.message }, e.status);
  throw e;
}

journalRoutes.get("/", requirePerm("journal.view"), async (c) => {
  const q = c.req.query();
  const where: string[] = []; const b: unknown[] = [];
  if (q.from && isRealDate(q.from)) { where.push("je.entry_date >= ?"); b.push(q.from); }
  if (q.to && isRealDate(q.to)) { where.push("je.entry_date <= ?"); b.push(q.to); }
  if (q.kind) { where.push("je.kind = ?"); b.push(q.kind); }
  if (q.q) { where.push("(je.entry_no LIKE ? OR je.description LIKE ? OR je.reference_no LIKE ?)"); const l = `%${q.q}%`; b.push(l, l, l); }
  const limit = Math.min(Number(q.limit) || 50, 200); const offset = Math.max(Number(q.offset) || 0, 0);
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const { results } = await c.env.DB.prepare(
    `SELECT je.id, je.entry_no AS entryNo, je.entry_date AS date, je.kind, je.description, je.reference_no AS referenceNo,
            je.total_amount AS total, je.status, u.full_name AS createdBy, je.created_at AS createdAt
       FROM journal_entries je JOIN users u ON u.id = je.created_by ${w}
      ORDER BY je.entry_date DESC, je.id DESC LIMIT ? OFFSET ?`,
  ).bind(...b, limit, offset).all();
  const total = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM journal_entries je ${w}`).bind(...b).first<{ n: number }>();
  return c.json({ entries: results, total: total!.n });
});

journalRoutes.get("/:id", requirePerm("journal.view"), async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid id" }, 400);
  const e = await c.env.DB.prepare(
    `SELECT je.*, u.full_name AS created_by_name FROM journal_entries je JOIN users u ON u.id = je.created_by WHERE je.id = ?`,
  ).bind(id).first();
  if (!e) return c.json({ error: "Not found" }, 404);
  const { results: lines } = await c.env.DB.prepare(
    `SELECT jl.line_no AS lineNo, jl.account_id AS accountId, a.code AS accountCode, a.name AS accountName, jl.debit, jl.credit,
            jl.party_type AS partyType, jl.party_id AS partyId, jl.memo
       FROM journal_lines jl JOIN chart_of_accounts a ON a.id = jl.account_id WHERE jl.entry_id = ? ORDER BY jl.line_no`,
  ).bind(id).all();
  const { results: corrections } = await c.env.DB.prepare(
    `SELECT lc.reason, lc.created_at AS createdAt, u.full_name AS by, lc.original_entry_id AS originalId, lc.reversal_entry_id AS reversalId, lc.replacement_entry_id AS replacementId
       FROM ledger_corrections lc JOIN users u ON u.id = lc.corrected_by
      WHERE lc.original_entry_id = ?1 OR lc.reversal_entry_id = ?1 OR lc.replacement_entry_id = ?1`,
  ).bind(id).all();
  const { results: st } = await c.env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('company_name','company_address','company_phone','company_email')").all<{ key: string; value: string }>();
  return c.json({ entry: e, lines, corrections, company: Object.fromEntries(st.map((x) => [x.key, x.value])) });
});

journalRoutes.post("/", requirePerm("journal.post"), async (c) => {
  const b = entrySchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: b.error.issues[0]?.message ?? "Invalid request" }, 400);
  const input: PostInput = { ...b.data, idempotencyKey: b.data.idempotencyKey ?? c.req.header("Idempotency-Key") ?? undefined };
  try {
    const r = await postJournal(c.env.DB, input, c.get("user").id, c.get("ip"));
    return c.json(r, r.duplicate ? 200 : 201);
  } catch (e) { return fail(c, e); }
});

const reverseSchema = z.object({ reason: z.string().min(3).max(300), date: z.string().refine(isRealDate).optional() });

journalRoutes.post("/:id/reverse", requirePerm("journal.reverse"), async (c) => {
  const id = Number(c.req.param("id"));
  const b = reverseSchema.safeParse(await c.req.json().catch(() => null));
  if (!Number.isInteger(id) || !b.success) return c.json({ error: "A reason (3+ characters) is required" }, 400);
  try { return c.json(await reverseEntry(c.env.DB, id, b.data.reason, c.get("user").id, c.get("ip"), { date: b.data.date }), 201); }
  catch (e) { return fail(c, e); }
});

// Correction = reversal of the original + a new replacement entry, in one atomic step.
journalRoutes.post("/:id/correct", requirePerm("journal.reverse"), requirePerm("journal.post"), async (c) => {
  const id = Number(c.req.param("id"));
  const b = z.object({ reason: z.string().min(3).max(300), reversalDate: z.string().refine(isRealDate).optional(), replacement: entrySchema })
    .safeParse(await c.req.json().catch(() => null));
  if (!Number.isInteger(id) || !b.success) return c.json({ error: b.success ? "Invalid id" : (b.error.issues[0]?.message ?? "Invalid request") }, 400);
  try {
    return c.json(await reverseEntry(c.env.DB, id, b.data.reason, c.get("user").id, c.get("ip"),
      { date: b.data.reversalDate, replacement: { ...b.data.replacement, idempotencyKey: undefined } }), 201);
  } catch (e) { return fail(c, e); }
});
