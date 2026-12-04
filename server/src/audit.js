import { nowIso } from './db.js';

// Records who did what. Never pass passwords or tokens in `detail`.
export function audit(db, req, action, entity = null, entityId = null, detail = null) {
  db.prepare(
    'INSERT INTO audit_log (at, user_id, user_email, action, entity, entity_id, detail, ip) VALUES (?,?,?,?,?,?,?,?)',
  ).run(nowIso(), req?.user?.id ?? null, req?.user?.email ?? null, action, entity, entityId,
    detail ? JSON.stringify(detail) : null, req?.ip ?? null);
}
