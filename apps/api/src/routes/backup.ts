import { Hono } from "hono";
import type { AppEnv } from "../env";
import { requireAuth, requirePerm } from "../auth";
import { audit } from "../audit";
import { buildBackup, sha256Bytes, verifyBackup } from "../backup";

export const backupRoutes = new Hono<AppEnv>();
backupRoutes.use("*", requireAuth, requirePerm("backup.manage"));

backupRoutes.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT b.id, b.size_bytes AS size, b.sha256, b.row_counts AS rowCounts, b.verified_at AS verifiedAt, b.created_at AS createdAt, u.full_name AS createdBy
       FROM backups b LEFT JOIN users u ON u.id = b.created_by ORDER BY b.id DESC`,
  ).all<{ rowCounts: string }>();
  return c.json({ backups: results.map((r) => ({ ...r, rowCounts: JSON.parse(r.rowCounts ?? "{}") })) });
});

backupRoutes.post("/", async (c) => {
  const user = c.get("user");
  let data;
  try { data = await buildBackup(c.env.DB); } catch (e) { return c.json({ error: e instanceof Error ? e.message : "Backup failed" }, 500); }
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  const sha = await sha256Bytes(bytes);
  const stamp = data.createdAt.replace(/[-:T]/g, "").slice(0, 14);
  const key = `backups/tabeer-backup-${stamp}-${sha.slice(0, 8)}.json`;
  await c.env.FILES.put(key, bytes, { httpMetadata: { contentType: "application/json" }, customMetadata: { sha256: sha } });
  const ins = await c.env.DB.prepare("INSERT INTO backups (r2_key, size_bytes, sha256, row_counts, created_by) VALUES (?,?,?,?,?)")
    .bind(key, bytes.length, sha, JSON.stringify(data.rowCounts), user.id).run();
  const id = ins.meta.last_row_id;
  await audit(c.env.DB, user.id, "backup_created", "backup", id, { key, size: bytes.length, sha256: sha }, c.get("ip"));
  // Verify immediately by re-reading what was stored.
  const checks = await verifyBackup(c.env.FILES, key, sha);
  const ok = checks.every((x) => x.ok);
  if (ok) await c.env.DB.prepare("UPDATE backups SET verified_at = datetime('now') WHERE id = ?").bind(id).run();
  return c.json({ id, sha256: sha, size: bytes.length, verified: ok, checks }, 201);
});

backupRoutes.post("/:id/verify", async (c) => {
  const id = Number(c.req.param("id"));
  const b = await c.env.DB.prepare("SELECT r2_key, sha256 FROM backups WHERE id = ?").bind(id).first<{ r2_key: string; sha256: string }>();
  if (!b) return c.json({ error: "Not found" }, 404);
  const checks = await verifyBackup(c.env.FILES, b.r2_key, b.sha256); const ok = checks.every((x) => x.ok);
  if (ok) await c.env.DB.prepare("UPDATE backups SET verified_at = datetime('now') WHERE id = ?").bind(id).run();
  await audit(c.env.DB, c.get("user").id, "backup_verified", "backup", id, { ok }, c.get("ip"));
  return c.json({ ok, checks });
});

/** Backups are never public: only a signed-in backup manager can download, and every download is audited. */
backupRoutes.get("/:id/download", async (c) => {
  const id = Number(c.req.param("id"));
  const b = await c.env.DB.prepare("SELECT r2_key, sha256 FROM backups WHERE id = ?").bind(id).first<{ r2_key: string; sha256: string }>();
  if (!b) return c.json({ error: "Not found" }, 404);
  const obj = await c.env.FILES.get(b.r2_key);
  if (!obj) return c.json({ error: "Backup file is missing from storage" }, 404);
  await audit(c.env.DB, c.get("user").id, "backup_downloaded", "backup", id, undefined, c.get("ip"));
  return new Response(obj.body, { headers: {
    "Content-Type": "application/json", "Content-Disposition": `attachment; filename="${b.r2_key.split("/").pop()}"`,
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Backup-Sha256": b.sha256,
  } });
});
