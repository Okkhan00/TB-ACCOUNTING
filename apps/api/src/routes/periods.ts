import { Hono } from "hono";
import type { AppEnv } from "../env";
import { requireAuth, requirePerm } from "../auth";
import { audit } from "../audit";

export const periodRoutes = new Hono<AppEnv>();
periodRoutes.use("*", requireAuth);

periodRoutes.get("/", requirePerm("journal.view"), async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.label, p.start_date AS startDate, p.end_date AS endDate, p.status, p.closed_at AS closedAt, u.full_name AS closedBy
       FROM accounting_periods p LEFT JOIN users u ON u.id = p.closed_by ORDER BY p.start_date DESC`,
  ).all();
  return c.json({ periods: results });
});

periodRoutes.post("/:id/close", requirePerm("periods.close"), async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid id" }, 400);
  const r = await c.env.DB.prepare("UPDATE accounting_periods SET status='closed', closed_by=?, closed_at=datetime('now') WHERE id=? AND status='open'")
    .bind(c.get("user").id, id).run();
  if (!r.meta.changes) return c.json({ error: "Period not found or already closed" }, 409);
  await audit(c.env.DB, c.get("user").id, "period_closed", "period", id, undefined, c.get("ip"));
  return c.json({ ok: true });
});

// Reopening a closed period is exceptional: Super Admin only, always audited.
periodRoutes.post("/:id/reopen", async (c) => {
  const u = c.get("user");
  if (u.role !== "SUPER_ADMIN") return c.json({ error: "Forbidden" }, 403);
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid id" }, 400);
  const r = await c.env.DB.prepare("UPDATE accounting_periods SET status='open', closed_by=NULL, closed_at=NULL WHERE id=? AND status='closed'").bind(id).run();
  if (!r.meta.changes) return c.json({ error: "Period not found or not closed" }, 409);
  await audit(c.env.DB, u.id, "period_reopened", "period", id, undefined, c.get("ip"));
  return c.json({ ok: true });
});
