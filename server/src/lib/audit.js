export async function audit(db, ctx, action, entityType, entityId = null, details = {}) {
  await db.query(
    `INSERT INTO audit_logs (user_id, user_email, action, entity_type, entity_id, details, ip)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [ctx?.user?.id ?? null, ctx?.user?.email ?? null, action, entityType, entityId ? String(entityId) : null, JSON.stringify(details ?? {}), ctx?.ip ?? null],
  );
}
export const ctxOf = (req) => ({ user: req.user, ip: req.ip });
