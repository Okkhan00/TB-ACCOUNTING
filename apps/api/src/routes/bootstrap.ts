import { Hono } from "hono";
import { z } from "zod";
import { DEFAULT_ROLE_PERMISSIONS, PERMISSIONS, ROLES, financialYear } from "@tabeer/core";
import type { AppEnv } from "../env";
import { hashPassword, passwordProblem, timingSafeEqual } from "../crypto";
import { audit } from "../audit";

export const bootstrapRoutes = new Hono<AppEnv>();

/**
 * One-time creation of the first SUPER_ADMIN. Requires the BOOTSTRAP_SECRET worker secret and
 * only works while the users table is empty. There are no default credentials.
 */
bootstrapRoutes.post("/", async (c) => {
  const secret = c.env.BOOTSTRAP_SECRET;
  const given = c.req.header("X-Bootstrap-Secret") ?? "";
  if (!secret || secret.length < 16 || !timingSafeEqual(secret, given)) return c.json({ error: "Forbidden" }, 403);
  const body = z.object({
    email: z.string().email(), fullName: z.string().min(2).max(100), password: z.string(),
  }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Invalid request" }, 400);
  const problem = passwordProblem(body.data.password);
  if (problem) return c.json({ error: problem }, 400);

  const db = c.env.DB;
  const count = await db.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
  if (count!.n > 0) return c.json({ error: "Already bootstrapped" }, 409);

  const today = new Date().toISOString().slice(0, 10);
  const fy = financialYear(today);
  const roleId = await db.prepare("SELECT id FROM roles WHERE code='SUPER_ADMIN'").first<{ id: number }>();
  const stmts: D1PreparedStatement[] = [];
  for (const p of PERMISSIONS) stmts.push(db.prepare("INSERT OR IGNORE INTO permissions (code) VALUES (?)").bind(p));
  for (const r of ROLES) {
    for (const p of DEFAULT_ROLE_PERMISSIONS[r]) {
      stmts.push(db.prepare(
        "INSERT OR IGNORE INTO role_permissions (role_id, permission_id) SELECT (SELECT id FROM roles WHERE code=?), (SELECT id FROM permissions WHERE code=?)",
      ).bind(r, p));
    }
  }
  stmts.push(db.prepare("INSERT OR IGNORE INTO accounting_periods (label,start_date,end_date) VALUES (?,?,?)").bind(fy.label, fy.start, fy.end));
  stmts.push(db.prepare("INSERT INTO users (email,full_name,password_hash,role_id) VALUES (?,?,?,?)")
    .bind(body.data.email, body.data.fullName, await hashPassword(body.data.password), roleId!.id));
  await db.batch(stmts);
  const u = await db.prepare("SELECT id FROM users WHERE email = ?").bind(body.data.email).first<{ id: number }>();
  await audit(db, u!.id, "bootstrap_super_admin", "user", u!.id, undefined, c.get("ip"));
  return c.json({ ok: true, message: "Super admin created. Remove the BOOTSTRAP_SECRET secret now." }, 201);
});
