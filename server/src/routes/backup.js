import { Router } from 'express';
import express from 'express';
import { query } from '../db.js';
import { AppError } from '../errors.js';
import { audit, ctxOf } from '../lib/audit.js';
import { requirePerm } from '../middleware/auth.js';
import { exportAll, restoreAll } from '../services/backup.js';

const r = Router();
r.use(requirePerm('backup:manage'));

// Contains password hashes and every business record: treat the downloaded file as confidential.
r.get('/export', async (req, res) => {
  const b = await exportAll();
  await audit({ query }, ctxOf(req), 'backup_exported', 'backup', null, { rows: Object.fromEntries(Object.entries(b.tables).map(([k, v]) => [k, v.length])) });
  const stamp = b.created_at.slice(0, 16).replace(/[-:T]/g, '');
  res.set({ 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="autoparts-backup-${stamp}.json"`, 'Cache-Control': 'no-store' }).send(JSON.stringify(b));
});

r.post('/restore', express.json({ limit: '300mb' }), async (req, res) => {
  if (req.query.confirm !== 'RESTORE') throw new AppError(400, 'CONFIRM_REQUIRED', 'Add ?confirm=RESTORE to confirm replacing all data');
  const out = await restoreAll(ctxOf(req), req.body);
  res.json({ ok: true, ...out, note: 'All sessions were ended. Please sign in again.' });
});

export default r;
