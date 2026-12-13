import fs from 'node:fs';
import path from 'node:path';
import { query, tx } from '../db.js';
import { loadConfig } from '../config.js';
import { AppError } from '../errors.js';
import { audit } from '../lib/audit.js';
import { listMigrations } from '../scripts/migrate.js';

// Dependency order (parents first). Sessions, invites and idempotency keys are deliberately not backed up.
export const BACKUP_TABLES = ['users', 'shop_settings', 'doc_sequences', 'categories', 'products', 'customers', 'suppliers', 'sales', 'sale_items',
  'sale_returns', 'sale_return_items', 'purchases', 'purchase_items', 'purchase_returns', 'purchase_return_items', 'payments', 'stock_movements', 'audit_logs'];
const FORMAT = 'autoparts-backup';

export const schemaVersion = () => listMigrations().at(-1);

export async function exportAll(db = { query }) {
  const tables = {};
  for (const t of BACKUP_TABLES) tables[t] = (await db.query(`SELECT to_jsonb(x) AS r FROM ${t} x`)).rows.map((r) => r.r);
  return { format: FORMAT, version: 1, schema: schemaVersion(), created_at: new Date().toISOString(), tables };
}

export function saveToDisk(backup, prefix = 'backup') {
  const dir = path.resolve(loadConfig().backupDir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${prefix}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify(backup), { mode: 0o600 });
  return file;
}

function validate(b) {
  if (!b || b.format !== FORMAT || typeof b.tables !== 'object') throw new AppError(422, 'BACKUP_INVALID', 'This is not an AutoParts Manager backup file');
  if (b.schema !== schemaVersion()) throw new AppError(422, 'BACKUP_SCHEMA_MISMATCH', `Backup was made with a different version (${b.schema}); this system is ${schemaVersion()}`);
  for (const t of BACKUP_TABLES) if (!Array.isArray(b.tables[t])) throw new AppError(422, 'BACKUP_INVALID', `Backup is missing table ${t}`);
  const owners = b.tables.users.filter((u) => u.role === 'owner' && u.active);
  if (owners.length !== 1) throw new AppError(422, 'BACKUP_NO_OWNER', 'The backup must contain exactly one active owner account');
}

/** Replace ALL business data with the backup, atomically. A safety copy of the current data is written to disk first. */
export async function restoreAll(ctx, backup) {
  validate(backup);
  const safety = saveToDisk(await exportAll(), 'pre-restore');
  await tx(async (c) => {
    await c.query(`TRUNCATE ${[...BACKUP_TABLES, 'sessions', 'invites', 'idempotency_keys'].join(', ')} RESTART IDENTITY CASCADE`);
    for (const t of BACKUP_TABLES) {
      const { rows: cols } = await c.query(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND is_generated = 'NEVER' ORDER BY ordinal_position`, [t]);
      const list = cols.map((x) => `"${x.column_name}"`).join(', ');
      const rows = backup.tables[t];
      for (let i = 0; i < rows.length; i += 1000) {
        await c.query(`INSERT INTO ${t} (${list}) SELECT ${list} FROM jsonb_populate_recordset(null::${t}, $1::jsonb)`, [JSON.stringify(rows.slice(i, i + 1000))]);
      }
    }
    await audit(c, ctx, 'backup_restored', 'backup', null, { backup_created_at: backup.created_at, safety_copy: path.basename(safety),
      rows: Object.fromEntries(BACKUP_TABLES.map((t) => [t, backup.tables[t].length])) });
  });
  return { safety_copy: path.basename(safety), tables: Object.fromEntries(BACKUP_TABLES.map((t) => [t, backup.tables[t].length])) };
}
