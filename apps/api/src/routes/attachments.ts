import { Hono } from "hono";
import { hasPermission, type Permission } from "@tabeer/core";
import type { AppEnv } from "../env";
import { requireAuth } from "../auth";
import { randomToken } from "../crypto";
import { audit } from "../audit";

export const attachmentRoutes = new Hono<AppEnv>();
attachmentRoutes.use("*", requireAuth);

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_PER_ENTRY = 5;
const ADD: Permission[] = ["journal.post", "receipts.create", "payments.create", "incomeexp.create", "invoices.create"];
const VIEW: Permission[] = ["journal.view", "receipts.view", "payments.view", "incomeexp.view", "ledger.view", "invoices.view"];
const any = (u: { role: import("@tabeer/core").Role; permissions: readonly string[] }, perms: Permission[]) => perms.some((p) => hasPermission(u.role, u.permissions, p));

/** Decide the real type from the file's first bytes, never from the client-supplied name or type. */
function sniff(b: Uint8Array): { mime: string; ext: string } | null {
  const s = (i: number, str: string) => [...str].every((ch, k) => b[i + k] === ch.charCodeAt(0));
  if (s(0, "%PDF")) return { mime: "application/pdf", ext: "pdf" };
  if (b[0] === 0x89 && s(1, "PNG")) return { mime: "image/png", ext: "png" };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (s(0, "RIFF") && s(8, "WEBP")) return { mime: "image/webp", ext: "webp" };
  return null;
}

attachmentRoutes.get("/entry/:entryId", async (c) => {
  if (!any(c.get("user"), VIEW)) return c.json({ error: "Forbidden" }, 403);
  const id = Number(c.req.param("entryId"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid id" }, 400);
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.file_name AS fileName, a.mime_type AS mimeType, a.size_bytes AS size, a.created_at AS createdAt, u.full_name AS uploadedBy
       FROM attachments a JOIN users u ON u.id = a.uploaded_by WHERE a.journal_entry_id = ? ORDER BY a.id`,
  ).bind(id).all();
  return c.json({ attachments: results });
});

attachmentRoutes.post("/entry/:entryId", async (c) => {
  const user = c.get("user");
  if (!any(user, ADD)) return c.json({ error: "Forbidden" }, 403);
  const id = Number(c.req.param("entryId")); const db = c.env.DB;
  if (!Number.isInteger(id)) return c.json({ error: "Invalid id" }, 400);
  if (!(await db.prepare("SELECT 1 FROM journal_entries WHERE id = ?").bind(id).first())) return c.json({ error: "Entry not found" }, 404);
  const n = await db.prepare("SELECT COUNT(*) AS n FROM attachments WHERE journal_entry_id = ?").bind(id).first<{ n: number }>();
  if (n!.n >= MAX_PER_ENTRY) return c.json({ error: `At most ${MAX_PER_ENTRY} attachments per entry` }, 400);
  const form = await c.req.formData().catch(() => null);
  const raw = form?.get("file") as unknown;
  if (!raw || typeof raw === "string" || typeof (raw as File).arrayBuffer !== "function") return c.json({ error: "Choose a file" }, 400);
  const file = raw as File;
  if (file.size === 0) return c.json({ error: "The file is empty" }, 400);
  if (file.size > MAX_BYTES) return c.json({ error: "File is larger than 5 MB" }, 413);
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const kind = sniff(head);
  if (!kind) return c.json({ error: "Only PDF, PNG, JPG or WEBP files are allowed" }, 400);
  const key = `attachments/${id}/${randomToken(16)}.${kind.ext}`;
  await c.env.FILES.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: kind.mime } });
  const safeName = file.name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || `file.${kind.ext}`;
  const r = await db.prepare("INSERT INTO attachments (journal_entry_id, r2_key, file_name, mime_type, size_bytes, uploaded_by) VALUES (?,?,?,?,?,?)")
    .bind(id, key, safeName, kind.mime, file.size, user.id).run();
  await audit(db, user.id, "attachment_added", "journal_entry", id, { name: safeName, size: file.size }, c.get("ip"));
  return c.json({ ok: true, id: r.meta.last_row_id }, 201);
});

attachmentRoutes.get("/:id", async (c) => {
  if (!any(c.get("user"), VIEW)) return c.json({ error: "Forbidden" }, 403);
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid id" }, 400);
  const a = await c.env.DB.prepare("SELECT r2_key, file_name, mime_type FROM attachments WHERE id = ?").bind(id).first<{ r2_key: string; file_name: string; mime_type: string }>();
  if (!a) return c.json({ error: "Not found" }, 404);
  const obj = await c.env.FILES.get(a.r2_key);
  if (!obj) return c.json({ error: "File is missing from storage" }, 404);
  return new Response(obj.body, { headers: {
    "Content-Type": a.mime_type, "Content-Disposition": `attachment; filename="${a.file_name.replace(/"/g, "")}"`,
    "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
  } });
});
