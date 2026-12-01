export async function audit(
  db: D1Database, userId: number | null, action: string, entity: string,
  entityId: string | number | null, details?: unknown, ip?: string,
) {
  await db.prepare(
    "INSERT INTO audit_logs (user_id, action, entity, entity_id, details, ip) VALUES (?,?,?,?,?,?)",
  ).bind(userId, action, entity, entityId == null ? null : String(entityId),
    details === undefined ? null : JSON.stringify(details), ip ?? null).run();
}
