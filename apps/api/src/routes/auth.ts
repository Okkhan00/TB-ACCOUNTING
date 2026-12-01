import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import type { AppEnv } from "../env";
import {
  hashPassword, passwordProblem, randomToken, sha256Hex, verifyPassword,
} from "../crypto";
import { SESSION_COOKIE, SESSION_HOURS, requireAuth } from "../auth";
import { audit } from "../audit";

export const authRoutes = new Hono<AppEnv>();

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
// Verified against when the email is unknown, so timing does not reveal which emails exist.
const DUMMY_HASH = "pbkdf2-sha256$100000$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000";

const loginSchema = z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200) });

authRoutes.post("/login", async (c) => {
  const parsed = loginSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Email and password are required" }, 400);
  const { email, password } = parsed.data;
  const ip = c.get("ip");
  const ua = c.req.header("User-Agent") ?? null;
  const db = c.env.DB;
  const logAttempt = (userId: number | null, ok: boolean, reason: string | null) =>
    db.prepare("INSERT INTO login_history (user_id,email,success,reason,ip,user_agent) VALUES (?,?,?,?,?,?)")
      .bind(userId, email.toLowerCase(), ok ? 1 : 0, reason, ip, ua).run();

  const u = await db.prepare(
    "SELECT id, password_hash, is_active, failed_attempts, locked_until FROM users WHERE email = ?",
  ).bind(email).first<{ id: number; password_hash: string; is_active: number; failed_attempts: number; locked_until: string | null }>();

  if (!u) {
    await verifyPassword(password, DUMMY_HASH);
    await logAttempt(null, false, "unknown_email");
    return c.json({ error: "Invalid email or password" }, 401);
  }
  const locked = u.locked_until
    ? await db.prepare("SELECT ? > datetime('now') AS l").bind(u.locked_until).first<{ l: number }>()
    : null;
  if (locked?.l) {
    await logAttempt(u.id, false, "locked");
    return c.json({ error: "Account temporarily locked. Try again later." }, 429);
  }
  const ok = await verifyPassword(password, u.password_hash);
  if (!ok || !u.is_active) {
    const fails = u.failed_attempts + 1;
    if (fails >= MAX_FAILS) {
      await db.prepare(`UPDATE users SET failed_attempts = 0, locked_until = datetime('now', '+${LOCK_MINUTES} minutes') WHERE id = ?`).bind(u.id).run();
    } else {
      await db.prepare("UPDATE users SET failed_attempts = ? WHERE id = ?").bind(fails, u.id).run();
    }
    await logAttempt(u.id, false, u.is_active ? "bad_password" : "inactive");
    return c.json({ error: "Invalid email or password" }, 401);
  }
  const token = randomToken();
  await db.batch([
    db.prepare("UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = datetime('now') WHERE id = ?").bind(u.id),
    db.prepare(`INSERT INTO sessions (token_hash,user_id,ip,user_agent,expires_at) VALUES (?,?,?,?,datetime('now','+${SESSION_HOURS} hours'))`)
      .bind(await sha256Hex(token), u.id, ip, ua),
    db.prepare("INSERT INTO login_history (user_id,email,success,reason,ip,user_agent) VALUES (?,?,1,'ok',?,?)")
      .bind(u.id, email.toLowerCase(), ip, ua),
  ]);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true, secure: new URL(c.req.url).protocol === "https:", sameSite: "Lax",
    path: "/", maxAge: SESSION_HOURS * 3600,
  });
  return c.json({ ok: true });
});

authRoutes.post("/logout", async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

authRoutes.get("/me", requireAuth, (c) => {
  const u = c.get("user");
  return c.json({ id: u.id, email: u.email, fullName: u.fullName, role: u.role, permissions: u.permissions });
});

authRoutes.post("/change-password", requireAuth, async (c) => {
  const body = z.object({ current: z.string(), next: z.string() }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Invalid request" }, 400);
  const u = c.get("user");
  const row = await c.env.DB.prepare("SELECT password_hash FROM users WHERE id = ?").bind(u.id).first<{ password_hash: string }>();
  if (!row || !(await verifyPassword(body.data.current, row.password_hash))) return c.json({ error: "Current password is incorrect" }, 400);
  const problem = passwordProblem(body.data.next);
  if (problem) return c.json({ error: problem }, 400);
  const keep = getCookie(c, SESSION_COOKIE)!;
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").bind(await hashPassword(body.data.next), u.id),
    c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").bind(u.id, await sha256Hex(keep)),
  ]);
  await audit(c.env.DB, u.id, "password_changed", "user", u.id, undefined, c.get("ip"));
  return c.json({ ok: true });
});

// Forgot password: always the same response so emails cannot be enumerated.
authRoutes.post("/forgot", async (c) => {
  const body = z.object({ email: z.string().email() }).safeParse(await c.req.json().catch(() => null));
  const generic = { ok: true, message: "If that email is registered, a reset link has been sent." };
  if (!body.success) return c.json(generic);
  const u = await c.env.DB.prepare("SELECT id, email FROM users WHERE email = ? AND is_active = 1").bind(body.data.email).first<{ id: number; email: string }>();
  if (!u) return c.json(generic);
  const token = randomToken();
  await c.env.DB.prepare("INSERT INTO password_resets (token_hash,user_id,expires_at) VALUES (?,?,datetime('now','+1 hour'))")
    .bind(await sha256Hex(token), u.id).run();
  await audit(c.env.DB, u.id, "password_reset_requested", "user", u.id, undefined, c.get("ip"));
  const link = `${c.env.APP_URL}/reset-password?token=${token}`;
  if (c.env.RESEND_API_KEY && c.env.MAIL_FROM) {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${c.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: c.env.MAIL_FROM, to: u.email, subject: "TABEER ACCOUNTING password reset",
        text: `Use this link within 1 hour to reset your password:\n${link}\n\nIf you did not request this, ignore this email.`,
      }),
    }).catch(() => undefined);
  }
  return c.json(generic);
});

authRoutes.post("/reset", async (c) => {
  const body = z.object({ token: z.string().min(20).max(200), password: z.string() }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Invalid request" }, 400);
  const problem = passwordProblem(body.data.password);
  if (problem) return c.json({ error: problem }, 400);
  const th = await sha256Hex(body.data.token);
  const r = await c.env.DB.prepare(
    "SELECT id, user_id FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > datetime('now')",
  ).bind(th).first<{ id: number; user_id: number }>();
  if (!r) return c.json({ error: "Reset link is invalid or expired" }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE password_resets SET used_at = datetime('now') WHERE id = ?").bind(r.id),
    c.env.DB.prepare("UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL, updated_at = datetime('now') WHERE id = ?")
      .bind(await hashPassword(body.data.password), r.user_id),
    c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(r.user_id),
  ]);
  await audit(c.env.DB, r.user_id, "password_reset_completed", "user", r.user_id, undefined, c.get("ip"));
  return c.json({ ok: true });
});
