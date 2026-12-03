import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { requireAuth, requirePerm } from "../auth";
import { audit } from "../audit";

const KEYS = ["company_name", "company_address", "company_phone", "company_email"] as const;
export const settingsRoutes = new Hono<AppEnv>();
settingsRoutes.use("*", requireAuth);

settingsRoutes.get("/", requirePerm("settings.view"), async (c) => {
  const { results } = await c.env.DB.prepare(`SELECT key, value FROM settings WHERE key IN (${KEYS.map(() => "?").join(",")})`).bind(...KEYS).all<{ key: string; value: string }>();
  return c.json({ settings: Object.fromEntries(KEYS.map((k) => [k, results.find((r) => r.key === k)?.value ?? ""])), currency: "PKR", financialYear: "July – June" });
});

const schema = z.object({
  company_name: z.string().trim().min(2).max(100), company_address: z.string().trim().max(200).optional().default(""),
  company_phone: z.string().trim().max(40).optional().default(""), company_email: z.union([z.literal(""), z.string().trim().email().max(120)]).optional().default(""),
});
settingsRoutes.put("/", requirePerm("settings.manage"), async (c) => {
  const p = schema.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: p.error.issues[0]?.message ?? "Invalid settings" }, 400);
  await c.env.DB.batch(KEYS.map((k) => c.env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES (?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  ).bind(k, p.data[k])));
  await audit(c.env.DB, c.get("user").id, "settings_updated", "settings", null, p.data, c.get("ip"));
  return c.json({ ok: true });
});
