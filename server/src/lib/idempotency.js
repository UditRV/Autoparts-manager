import { tx } from '../db.js';
import { AppError } from '../errors.js';

/**
 * Runs fn(client) in a transaction. If the request carries an Idempotency-Key, the first call
 * stores its response; a repeat (double click, retry) returns the stored response without
 * running again. Concurrent duplicates wait for the first to finish.
 * fn must return { status, body }.
 */
export async function runIdempotent(req, scope, fn) {
  const key = req.get('idempotency-key');
  if (key && !/^[A-Za-z0-9_\-:.]{8,100}$/.test(key)) throw new AppError(400, 'BAD_IDEMPOTENCY_KEY', 'Invalid Idempotency-Key');
  return tx(async (client) => {
    if (!key) return fn(client);
    const ins = await client.query(
      'INSERT INTO idempotency_keys (key, user_id, scope) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING key',
      [key, req.user.id, scope]);
    if (ins.rowCount === 0) {
      const { rows } = await client.query('SELECT scope, response FROM idempotency_keys WHERE key=$1 AND user_id=$2', [key, req.user.id]);
      if (!rows[0] || rows[0].scope !== scope || !rows[0].response) throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'This request key was already used for a different action');
      return { ...rows[0].response, replayed: true };
    }
    const out = await fn(client);
    await client.query('UPDATE idempotency_keys SET response=$3 WHERE key=$1 AND user_id=$2', [key, req.user.id, JSON.stringify({ status: out.status, body: out.body })]);
    return out;
  });
}

/** Express handler for a money-moving POST: transaction + idempotency + JSON response. */
export const idempotentRoute = (scope, fn, status = 201) => async (req, res) => {
  const out = await runIdempotent(req, `${scope}:${req.params.id ?? ''}`, async (c) => ({ status, body: await fn(c, req) }));
  res.status(out.status).json(out.body);
};
