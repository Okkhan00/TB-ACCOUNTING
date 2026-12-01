import { createMiddleware } from "hono/factory";
import { getCookie } from "hono/cookie";
import { DEFAULT_ROLE_PERMISSIONS, hasPermission, type Permission, type Role } from "@tabeer/core";
import type { AppEnv } from "./env";
import { sha256Hex } from "./crypto";

export const SESSION_COOKIE = "tb_session";
export const SESSION_HOURS = 12;

/** Authenticates the session cookie and loads the user + role permissions from D1. */
export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return c.json({ error: "Not authenticated" }, 401);
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.email, u.full_name, u.is_active, r.code AS role
       FROM sessions s JOIN users u ON u.id = s.user_id JOIN roles r ON r.id = u.role_id
      WHERE s.token_hash = ? AND s.expires_at > datetime('now')`,
  ).bind(await sha256Hex(token)).first<{ id: number; email: string; full_name: string; is_active: number; role: Role }>();
  if (!row || !row.is_active) return c.json({ error: "Not authenticated" }, 401);
  c.set("user", {
    id: row.id, email: row.email, fullName: row.full_name, role: row.role,
    permissions: DEFAULT_ROLE_PERMISSIONS[row.role],
  });
  await next();
});

/** Server-side permission check. Never rely on hidden UI buttons. */
export const requirePerm = (perm: Permission) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const u = c.get("user");
    if (!hasPermission(u.role, u.permissions, perm)) return c.json({ error: "Forbidden" }, 403);
    await next();
  });

/** CSRF defence for cookie auth: state-changing requests must be same-origin JSON requests. */
export const csrfGuard = createMiddleware<AppEnv>(async (c, next) => {
  const m = c.req.method;
  if (m === "GET" || m === "HEAD" || m === "OPTIONS") return next();
  const origin = c.req.header("Origin");
  if (origin && origin !== new URL(c.req.url).origin) return c.json({ error: "Cross-origin request blocked" }, 403);
  if (c.req.header("X-Requested-With") !== "tabeer") return c.json({ error: "Missing X-Requested-With header" }, 403);
  await next();
});
