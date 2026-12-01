import { Hono } from "hono";
import { z } from "zod";
import { ROLES } from "@tabeer/core";
import type { AppEnv } from "../env";
import { requireAuth, requirePerm } from "../auth";
import { hashPassword, passwordProblem } from "../crypto";
import { audit } from "../audit";

export const userRoutes = new Hono<AppEnv>();
userRoutes.use("*", requireAuth);

userRoutes.get("/", requirePerm("users.view"), async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT u.id, u.email, u.full_name AS fullName, r.code AS role, u.is_active AS isActive, u.last_login_at AS lastLoginAt
       FROM users u JOIN roles r ON r.id = u.role_id ORDER BY u.id`,
  ).all();
  return c.json({ users: results });
});

userRoutes.get("/login-history", requirePerm("users.view"), async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, email, success, reason, ip, created_at AS createdAt FROM login_history ORDER BY id DESC LIMIT 200",
  ).all();
  return c.json({ history: results });
});

const createSchema = z.object({
  email: z.string().email(), fullName: z.string().min(2).max(100),
  role: z.enum(ROLES), password: z.string(),
});

userRoutes.post("/", requirePerm("users.manage"), async (c) => {
  const body = createSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Invalid request" }, 400);
  const actor = c.get("user");
  // Only a SUPER_ADMIN can create another SUPER_ADMIN.
  if (body.data.role === "SUPER_ADMIN" && actor.role !== "SUPER_ADMIN") return c.json({ error: "Forbidden" }, 403);
  const problem = passwordProblem(body.data.password);
  if (problem) return c.json({ error: problem }, 400);
  const exists = await c.env.DB.prepare("SELECT 1 FROM users WHERE email = ?").bind(body.data.email).first();
  if (exists) return c.json({ error: "A user with that email already exists" }, 409);
  const res = await c.env.DB.prepare(
    "INSERT INTO users (email,full_name,password_hash,role_id) VALUES (?,?,?,(SELECT id FROM roles WHERE code=?))",
  ).bind(body.data.email, body.data.fullName, await hashPassword(body.data.password), body.data.role).run();
  await audit(c.env.DB, actor.id, "user_created", "user", res.meta.last_row_id, { email: body.data.email, role: body.data.role }, c.get("ip"));
  return c.json({ ok: true, id: res.meta.last_row_id }, 201);
});

const patchSchema = z.object({
  role: z.enum(ROLES).optional(), isActive: z.boolean().optional(), fullName: z.string().min(2).max(100).optional(),
});

userRoutes.patch("/:id", requirePerm("users.manage"), async (c) => {
  const id = Number(c.req.param("id"));
  const body = patchSchema.safeParse(await c.req.json().catch(() => null));
  if (!Number.isInteger(id) || !body.success) return c.json({ error: "Invalid request" }, 400);
  const actor = c.get("user");
  const target = await c.env.DB.prepare("SELECT u.id, r.code AS role FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=?")
    .bind(id).first<{ id: number; role: string }>();
  if (!target) return c.json({ error: "Not found" }, 404);
  if ((target.role === "SUPER_ADMIN" || body.data.role === "SUPER_ADMIN") && actor.role !== "SUPER_ADMIN") return c.json({ error: "Forbidden" }, 403);
  if (id === actor.id && (body.data.isActive === false || (body.data.role && body.data.role !== actor.role))) {
    return c.json({ error: "You cannot deactivate or change the role of your own account" }, 400);
  }
  const sets: string[] = []; const vals: unknown[] = [];
  if (body.data.role) { sets.push("role_id = (SELECT id FROM roles WHERE code=?)"); vals.push(body.data.role); }
  if (body.data.isActive !== undefined) { sets.push("is_active = ?"); vals.push(body.data.isActive ? 1 : 0); }
  if (body.data.fullName) { sets.push("full_name = ?"); vals.push(body.data.fullName); }
  if (!sets.length) return c.json({ error: "Nothing to update" }, 400);
  const stmts = [c.env.DB.prepare(`UPDATE users SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ?`).bind(...vals, id)];
  if (body.data.isActive === false || body.data.role) stmts.push(c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id));
  await c.env.DB.batch(stmts);
  await audit(c.env.DB, actor.id, "user_updated", "user", id, body.data, c.get("ip"));
  return c.json({ ok: true });
});
