import { Hono } from "hono";
import { z } from "zod";
import { DEFAULT_LEDGER_COLUMNS, DEFAULT_LEDGER_KEYS, LEDGER_TYPES, type LedgerType } from "@tabeer/core";
import type { AppEnv } from "../env";
import { requireAuth, requirePerm } from "../auth";
import { randomToken } from "../crypto";
import { audit } from "../audit";
import { getLedger, type LedgerFilter } from "../ledger";
import { isRealDate } from "../posting";

export const ledgerRoutes = new Hono<AppEnv>();
ledgerRoutes.use("*", requireAuth);

const TABLE: Record<string, string> = { agent: "agents", supplier: "suppliers", customer: "customers" };
const MAX_CUSTOM = 20;

function parseType(v: string): LedgerType | null {
  return (LEDGER_TYPES as readonly string[]).includes(v) ? (v as LedgerType) : null;
}
function filterFor(type: LedgerType, id: number): LedgerFilter {
  return type === "account" ? { accountId: id } : { partyType: type, partyId: id };
}
async function describe(db: D1Database, type: LedgerType, id: number) {
  if (type === "account") return db.prepare("SELECT id, code, name, type AS accountType FROM chart_of_accounts WHERE id = ?").bind(id).first<{ id: number; code: string; name: string }>();
  return db.prepare(`SELECT id, code, name, status FROM ${TABLE[type]} WHERE id = ?`).bind(id).first<{ id: number; code: string; name: string }>();
}

interface ColRow { id: number; key: string; label: string; width: number | null; position: number; is_hidden: number; is_custom: number }

async function loadColumns(db: D1Database, type: LedgerType, id: number) {
  const { results } = await db.prepare(
    "SELECT id, key, label, width, position, is_hidden, is_custom FROM custom_ledger_columns WHERE ledger_type = ? AND ledger_id = ?",
  ).bind(type, id).all<ColRow>();
  const stored = new Map(results.map((r) => [r.key, r]));
  const cols = DEFAULT_LEDGER_COLUMNS.map((d, i) => {
    const s = stored.get(d.key);
    return { id: s?.id ?? null, key: d.key, label: d.label, width: s?.width ?? d.width, hidden: !!s?.is_hidden, position: s ? s.position : i, isCustom: false, align: d.align ?? null };
  });
  for (const r of results.filter((x) => x.is_custom)) {
    cols.push({ id: r.id, key: r.key, label: r.label, width: r.width ?? 160, hidden: !!r.is_hidden, position: r.position, isCustom: true, align: null });
  }
  return cols.sort((a, b) => a.position - b.position);
}

ledgerRoutes.get("/:type/:id", requirePerm("ledger.view"), async (c) => {
  const type = parseType(c.req.param("type")); const id = Number(c.req.param("id"));
  if (!type || !Number.isInteger(id)) return c.json({ error: "Invalid ledger" }, 400);
  const subject = await describe(c.env.DB, type, id);
  if (!subject) return c.json({ error: "Not found" }, 404);
  const from = c.req.query("from"); const to = c.req.query("to");
  const ledger = await getLedger(c.env.DB, { ...filterFor(type, id), from: from && isRealDate(from) ? from : undefined, to: to && isRealDate(to) ? to : undefined });
  const columns = await loadColumns(c.env.DB, type, id);
  const { results: vals } = await c.env.DB.prepare(
    `SELECT v.journal_line_id AS lineId, col.key AS key, v.value
       FROM custom_ledger_values v JOIN custom_ledger_columns col ON col.id = v.column_id
      WHERE col.ledger_type = ? AND col.ledger_id = ?`,
  ).bind(type, id).all<{ lineId: number; key: string; value: string | null }>();
  const cells: Record<number, Record<string, string | null>> = {};
  for (const v of vals) (cells[v.lineId] ??= {})[v.key] = v.value;
  return c.json({ subject, type, ...ledger, columns, cells });
});

// ----- column preferences (width / visibility / order) -----
const prefSchema = z.object({
  columns: z.array(z.object({
    key: z.string().min(1).max(40), width: z.number().int().min(40).max(800).optional(),
    hidden: z.boolean().optional(), position: z.number().int().min(0).max(200).optional(),
  })).min(1).max(60),
});

ledgerRoutes.put("/:type/:id/columns", requirePerm("ledger.edit_meta"), async (c) => {
  const type = parseType(c.req.param("type")); const id = Number(c.req.param("id"));
  const b = prefSchema.safeParse(await c.req.json().catch(() => null));
  if (!type || !Number.isInteger(id) || !b.success) return c.json({ error: "Invalid request" }, 400);
  if (!(await describe(c.env.DB, type, id))) return c.json({ error: "Not found" }, 404);
  const db = c.env.DB;
  const existing = new Map((await loadColumns(db, type, id)).map((x) => [x.key, x]));
  const stmts: D1PreparedStatement[] = [];
  for (const col of b.data.columns) {
    const cur = existing.get(col.key);
    if (!cur) return c.json({ error: `Unknown column: ${col.key}` }, 400);
    const label = cur.label; const width = col.width ?? cur.width; const hidden = (col.hidden ?? cur.hidden) ? 1 : 0; const pos = col.position ?? cur.position;
    stmts.push(db.prepare(
      `INSERT INTO custom_ledger_columns (ledger_type, ledger_id, key, label, width, position, is_hidden, is_custom, created_by)
       VALUES (?,?,?,?,?,?,?,0,?)
       ON CONFLICT(ledger_type, ledger_id, key) DO UPDATE SET width = excluded.width, position = excluded.position, is_hidden = excluded.is_hidden`,
    ).bind(type, id, col.key, label, width, pos, hidden, c.get("user").id));
  }
  await db.batch(stmts);
  return c.json({ ok: true });
});

// ----- custom (informational) columns -----
ledgerRoutes.post("/:type/:id/columns", requirePerm("ledger.edit_meta"), async (c) => {
  const type = parseType(c.req.param("type")); const id = Number(c.req.param("id"));
  const b = z.object({ label: z.string().trim().min(1).max(40) }).safeParse(await c.req.json().catch(() => null));
  if (!type || !Number.isInteger(id) || !b.success) return c.json({ error: "Column name is required (up to 40 characters)" }, 400);
  if (!(await describe(c.env.DB, type, id))) return c.json({ error: "Not found" }, 404);
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(MAX(position), 9) AS p FROM custom_ledger_columns WHERE ledger_type = ? AND ledger_id = ? AND is_custom = 1").bind(type, id).first<{ n: number; p: number }>();
  if (n!.n >= MAX_CUSTOM) return c.json({ error: `A ledger can have at most ${MAX_CUSTOM} custom columns` }, 400);
  const key = `c_${randomToken(5)}`;
  const r = await c.env.DB.prepare(
    "INSERT INTO custom_ledger_columns (ledger_type, ledger_id, key, label, width, position, is_custom, created_by) VALUES (?,?,?,?,160,?,1,?)",
  ).bind(type, id, key, b.data.label, Math.max(n!.p, 9) + 1, c.get("user").id).run();
  await audit(c.env.DB, c.get("user").id, "ledger_column_added", "ledger", `${type}:${id}`, { label: b.data.label }, c.get("ip"));
  return c.json({ ok: true, id: r.meta.last_row_id, key }, 201);
});

ledgerRoutes.patch("/columns/:colId", requirePerm("ledger.edit_meta"), async (c) => {
  const colId = Number(c.req.param("colId"));
  const b = z.object({ label: z.string().trim().min(1).max(40) }).safeParse(await c.req.json().catch(() => null));
  if (!Number.isInteger(colId) || !b.success) return c.json({ error: "Invalid request" }, 400);
  const r = await c.env.DB.prepare("UPDATE custom_ledger_columns SET label = ? WHERE id = ? AND is_custom = 1").bind(b.data.label, colId).run();
  return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "Custom column not found" }, 404);
});

ledgerRoutes.delete("/columns/:colId", requirePerm("ledger.edit_meta"), async (c) => {
  const colId = Number(c.req.param("colId"));
  if (!Number.isInteger(colId)) return c.json({ error: "Invalid id" }, 400);
  const col = await c.env.DB.prepare("SELECT ledger_type, ledger_id, label FROM custom_ledger_columns WHERE id = ? AND is_custom = 1").bind(colId).first<{ ledger_type: string; ledger_id: number; label: string }>();
  if (!col) return c.json({ error: "Custom column not found" }, 404);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM custom_ledger_values WHERE column_id = ?").bind(colId),
    c.env.DB.prepare("DELETE FROM custom_ledger_columns WHERE id = ? AND is_custom = 1").bind(colId),
  ]);
  await audit(c.env.DB, c.get("user").id, "ledger_column_deleted", "ledger", `${col.ledger_type}:${col.ledger_id}`, { label: col.label }, c.get("ip"));
  return c.json({ ok: true });
});

// ----- cell values: only Remarks and custom columns can be edited; never amounts, dates or descriptions -----
const cellsSchema = z.object({
  cells: z.array(z.object({ lineId: z.number().int().positive(), column: z.string().min(1).max(40), value: z.string().max(500) })).min(1).max(200),
});

ledgerRoutes.put("/:type/:id/cells", requirePerm("ledger.edit_meta"), async (c) => {
  const type = parseType(c.req.param("type")); const id = Number(c.req.param("id"));
  const b = cellsSchema.safeParse(await c.req.json().catch(() => null));
  if (!type || !Number.isInteger(id) || !b.success) return c.json({ error: "Invalid request" }, 400);
  const db = c.env.DB;
  if (!(await describe(db, type, id))) return c.json({ error: "Not found" }, 404);

  // The line must belong to THIS ledger, so one ledger can never write into another's cells.
  const where = type === "account" ? "jl.account_id = ?" : "jl.party_type = ? AND jl.party_id = ?";
  const ownBinds = type === "account" ? [id] : [type, id];
  const lineIds = [...new Set(b.data.cells.map((x) => x.lineId))];
  const { results: own } = await db.prepare(
    `SELECT jl.id FROM journal_lines jl WHERE ${where} AND jl.id IN (${lineIds.map(() => "?").join(",")})`,
  ).bind(...ownBinds, ...lineIds).all<{ id: number }>();
  const ownSet = new Set(own.map((r) => r.id));
  if (lineIds.some((l) => !ownSet.has(l))) return c.json({ error: "A row does not belong to this ledger" }, 400);

  const colKeys = new Set(b.data.cells.map((x) => x.column));
  for (const k of colKeys) if (DEFAULT_LEDGER_KEYS.includes(k) && k !== "remarks") return c.json({ error: `Column "${k}" is part of the accounting record and cannot be edited here` }, 400);

  // Make sure the built-in Remarks column has a row for this ledger.
  if (colKeys.has("remarks")) {
    await db.prepare(
      "INSERT OR IGNORE INTO custom_ledger_columns (ledger_type, ledger_id, key, label, width, position, is_custom, created_by) VALUES (?,?, 'remarks','Remarks',220,9,0,?)",
    ).bind(type, id, c.get("user").id).run();
  }
  const { results: cols } = await db.prepare("SELECT id, key FROM custom_ledger_columns WHERE ledger_type = ? AND ledger_id = ?").bind(type, id).all<{ id: number; key: string }>();
  const colId = new Map(cols.map((x) => [x.key, x.id]));
  for (const k of colKeys) if (!colId.has(k)) return c.json({ error: `Unknown column: ${k}` }, 400);

  await db.batch(b.data.cells.map((x) => db.prepare(
    `INSERT INTO custom_ledger_values (column_id, journal_line_id, value) VALUES (?,?,?)
     ON CONFLICT(column_id, journal_line_id) DO UPDATE SET value = excluded.value`,
  ).bind(colId.get(x.column)!, x.lineId, x.value)));
  await audit(db, c.get("user").id, "ledger_cells_updated", "ledger", `${type}:${id}`, { count: b.data.cells.length }, c.get("ip"));
  return c.json({ ok: true, saved: b.data.cells.length });
});
