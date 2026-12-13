import request from 'supertest';
import { createApp } from '../src/app.js';
import { query, closePool } from '../src/db.js';
import { hashPassword } from '../src/lib/passwords.js';

export const PASSWORD = 'correct-horse-battery';
let app;
let pwHash;
export async function getApp() { app ??= await createApp(); return app; }
export { query, closePool };

const TABLES = ['audit_logs', 'idempotency_keys', 'payments', 'stock_movements', 'sale_return_items', 'sale_returns', 'purchase_return_items',
  'purchase_returns', 'sale_items', 'sales', 'purchase_items', 'purchases', 'products', 'categories', 'customers', 'suppliers',
  'invites', 'sessions', 'users', 'doc_sequences'];

export async function resetDb() {
  await query(`TRUNCATE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`);
  await query('UPDATE shop_settings SET shop_name=$1, gstin=NULL, state_code=$2, state=$3, invoice_prefix=$4, round_off_enabled=true, default_price_inclusive=false WHERE id=1',
    ['Test Auto Parts', '27', 'Maharashtra', 'AP']);
}

export async function makeUser(role = 'manager', over = {}) {
  pwHash ??= await hashPassword(PASSWORD);
  const email = over.email ?? `${role}-${Math.random().toString(36).slice(2, 8)}@example.com`;
  const { rows: [u] } = await query(
    'INSERT INTO users (email, name, password_hash, role, active) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [email, over.name ?? role, pwHash, role, over.active ?? true]);
  return u;
}

/** A logged-in client that automatically sends the CSRF token. */
export async function loginAs(user) {
  const a = await getApp();
  const agent = request.agent(a);
  const res = await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  const csrf = res.body.csrfToken;
  const wrap = (m) => (url, body) => {
    const r = agent[m](url).set('x-csrf-token', csrf);
    return m === 'get' || m === 'delete' ? r : r.send(body ?? {});
  };
  return { agent, csrf, user, get: wrap('get'), delete: wrap('delete'), post: wrap('post'), put: wrap('put'), patch: wrap('patch'),
    withKey: (key) => ({ post: (url, body) => agent.post(url).set('x-csrf-token', csrf).set('idempotency-key', key).send(body ?? {}) }) };
}

export async function asRole(role) { return loginAs(await makeUser(role)); }
