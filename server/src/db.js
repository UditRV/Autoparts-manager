import pg from 'pg';
import { loadConfig } from './config.js';

pg.types.setTypeParser(1082, (v) => v); // DATE stays 'YYYY-MM-DD'
pg.types.setTypeParser(1700, (v) => parseFloat(v)); // NUMERIC -> number (rupee amounts are far below 2^53)

let pool;
export function getPool() {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: loadConfig().databaseUrl,
      max: Number(process.env.DB_POOL_MAX || 10),
      idleTimeoutMillis: 30_000,
      statement_timeout: 30_000,
      options: `-c timezone=${loadConfig().timezone}`,
    });
    pool.on('error', (err) => console.error('pg pool error', err.message));
  }
  return pool;
}
export async function closePool() { if (pool) { await pool.end(); pool = undefined; } }

export const query = (text, params) => getPool().query(text, params);

/** Run fn inside a transaction; commits on success, rolls back on any throw. */
export async function tx(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  } finally {
    client.release();
  }
}
