import { Hono } from "hono";
import type { AppEnv } from "../env";
import { requireAuth, requirePerm } from "../auth";
import { isRealDate } from "../posting";

export const auditRoutes = new Hono<AppEnv>();
auditRoutes.use("*", requireAuth, requirePerm("audit.view"));

/** Append-only activity trail. Filter by user, action, entity, date or text; paged with `before` (id). */
auditRoutes.get("/", async (c) => {
  const q = c.req.query(); const where: string[] = []; const b: unknown[] = [];
  if (q.userId && Number.isInteger(Number(q.userId))) { where.push("a.user_id = ?"); b.push(Number(q.userId)); }
  if (q.action) { where.push("a.action LIKE ? ESCAPE '\\'"); b.push(`${q.action.replace(/[\\%_]/g, "\\$&")}%`); }
  if (q.entity) { where.push("a.entity = ?"); b.push(q.entity); }
  if (q.from && isRealDate(q.from)) { where.push("a.created_at >= ?"); b.push(q.from); }
  if (q.to && isRealDate(q.to)) { where.push("a.created_at < date(?, '+1 day')"); b.push(q.to); }
  if (q.q) { where.push("(a.action LIKE ? OR a.entity LIKE ? OR a.entity_id LIKE ? OR a.details LIKE ?)"); const l = `%${q.q}%`; b.push(l, l, l, l); }
  if (q.before && Number.isInteger(Number(q.before))) { where.push("a.id < ?"); b.push(Number(q.before)); }
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.action, a.entity, a.entity_id AS entityId, a.details, a.ip, a.created_at AS createdAt, u.full_name AS userName, u.email AS userEmail
       FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY a.id DESC LIMIT 101`,
  ).bind(...b).all<{ id: number }>();
  const more = results.length > 100; const items = results.slice(0, 100);
  return c.json({ items, nextBefore: more ? items[items.length - 1].id : null });
});

auditRoutes.get("/logins", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, email, success, reason, ip, created_at AS createdAt FROM login_history ORDER BY id DESC LIMIT 200").all();
  return c.json({ history: results });
});

/** Every reversal and correction with who did it and why. */
auditRoutes.get("/corrections", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT lc.id, lc.reason, lc.created_at AS createdAt, u.full_name AS by,
            o.entry_no AS originalNo, o.entry_date AS originalDate, o.total_amount AS amount, r.entry_no AS reversalNo, n.entry_no AS replacementNo
       FROM ledger_corrections lc JOIN users u ON u.id = lc.corrected_by JOIN journal_entries o ON o.id = lc.original_entry_id
       JOIN journal_entries r ON r.id = lc.reversal_entry_id LEFT JOIN journal_entries n ON n.id = lc.replacement_entry_id ORDER BY lc.id DESC LIMIT 200`,
  ).all();
  return c.json({ corrections: results });
});
