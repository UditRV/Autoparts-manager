import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { getApp, resetDb, makeUser, loginAs, asRole, query, closePool, PASSWORD } from './helpers.js';
import { createOwner } from '../src/scripts/create-owner.js';
import { migrate } from '../src/scripts/migrate.js';

beforeEach(resetDb);
afterAll(closePool);

describe('login & sessions', () => {
  it('logs in, sets an httpOnly cookie and returns permissions + CSRF token', async () => {
    const u = await makeUser('billing');
    const app = await getApp();
    const res = await request(app).post('/api/auth/login').send({ email: u.email.toUpperCase(), password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ email: u.email, role: 'billing' });
    expect(res.body.user.permissions).toContain('sales:write');
    expect(res.body.user.permissions).not.toContain('purchases:write');
    expect(res.body.csrfToken).toBeTruthy();
    expect(JSON.stringify(res.body)).not.toMatch(/password/i);
    const cookie = res.headers['set-cookie'][0];
    expect(cookie).toMatch(/apm_sid=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });

  it('gives the same error for wrong password and unknown email', async () => {
    const u = await makeUser('billing');
    const app = await getApp();
    const a = await request(app).post('/api/auth/login').send({ email: u.email, password: 'wrong-password-123' });
    const b = await request(app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'wrong-password-123' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it('locks the account after 5 failures, even for the right password', async () => {
    const u = await makeUser('billing');
    const app = await getApp();
    for (let i = 0; i < 5; i++) await request(app).post('/api/auth/login').send({ email: u.email, password: 'wrong-password-123' });
    const res = await request(app).post('/api/auth/login').send({ email: u.email, password: PASSWORD });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('requires a session for the API', async () => {
    const app = await getApp();
    expect((await request(app).get('/api/settings')).status).toBe(401);
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/health')).status).toBe(200);
  });

  it('rejects state-changing requests without the CSRF token', async () => {
    const c = await asRole('owner');
    const bad = await c.agent.put('/api/settings').send({});
    expect(bad.status).toBe(403);
    expect(bad.body.error.code).toBe('CSRF');
    const wrong = await c.agent.put('/api/settings').set('x-csrf-token', 'nope').send({});
    expect(wrong.status).toBe(403);
  });

  it('logout destroys the session', async () => {
    const c = await asRole('manager');
    expect((await c.get('/api/auth/me')).status).toBe(200);
    expect((await c.post('/api/auth/logout')).status).toBe(200);
    expect((await c.get('/api/auth/me')).status).toBe(401);
  });

  it('disabled users cannot log in and existing sessions stop working', async () => {
    const owner = await asRole('owner');
    const emp = await makeUser('billing');
    const empClient = await loginAs(emp);
    expect((await empClient.get('/api/settings')).status).toBe(200);
    const r = await owner.patch(`/api/team/users/${emp.id}`, { active: false });
    expect(r.status).toBe(200);
    expect((await empClient.get('/api/settings')).status).toBe(401);
    const app = await getApp();
    const login = await request(app).post('/api/auth/login').send({ email: emp.email, password: PASSWORD });
    expect(login.status).toBe(403);
    expect(login.body.error.code).toBe('ACCOUNT_DISABLED');
  });

  it('changing the password requires the current one and ends other sessions', async () => {
    const u = await makeUser('manager');
    const c1 = await loginAs(u);
    const c2 = await loginAs(u);
    expect((await c1.post('/api/auth/change-password', { current_password: 'bad', new_password: 'another-long-password' })).status).toBe(401);
    expect((await c1.post('/api/auth/change-password', { current_password: PASSWORD, new_password: 'short' })).status).toBe(422);
    expect((await c1.post('/api/auth/change-password', { current_password: PASSWORD, new_password: 'another-long-password' })).status).toBe(200);
    expect((await c1.get('/api/auth/me')).status).toBe(200);
    expect((await c2.get('/api/auth/me')).status).toBe(401);
  });

  it('stores sessions hashed, never the raw token', async () => {
    const u = await makeUser('manager');
    const c = await loginAs(u);
    const token = decodeURIComponent((c.agent.jar.getCookies({ path: '/', domain: '127.0.0.1', secure: false, script: false })[0] ?? {}).value ?? '');
    const { rows } = await query('SELECT token_hash FROM sessions');
    expect(rows.length).toBe(1);
    if (token) expect(rows[0].token_hash).not.toBe(token);
    expect(rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('role-based access', () => {
  it('enforces the permission matrix', async () => {
    const [owner, manager, billing, stock] = await Promise.all(['owner', 'manager', 'billing', 'stock'].map(asRole));
    expect((await owner.get('/api/team/users')).status).toBe(200);
    expect((await manager.get('/api/team/users')).status).toBe(403);
    expect((await billing.get('/api/team/users')).status).toBe(403);
    expect((await stock.get('/api/team/users')).status).toBe(403);
    expect((await manager.get('/api/audit')).status).toBe(200);
    expect((await billing.get('/api/audit')).status).toBe(403);
    expect((await stock.get('/api/audit')).status).toBe(403);
    expect((await manager.put('/api/settings', {})).status).toBe(403);
  });
  it('only one owner can exist (database constraint)', async () => {
    await makeUser('owner');
    await expect(makeUser('owner')).rejects.toThrow();
  });
});

describe('employee invitations & resets', () => {
  it('owner invites, employee accepts once with a strong password and is signed in', async () => {
    const owner = await asRole('owner');
    const inv = await owner.post('/api/team/invites', { email: 'Ravi@Example.com', name: 'Ravi', role: 'billing' });
    expect(inv.status).toBe(201);
    const token = inv.body.link.split('/accept/')[1];
    expect(token.length).toBeGreaterThan(30);
    const { rows } = await query('SELECT token_hash FROM invites');
    expect(rows[0].token_hash).not.toBe(token); // only the hash is stored

    const app = await getApp();
    const info = await request(app).get(`/api/auth/invite/${token}`);
    expect(info.body).toMatchObject({ email: 'ravi@example.com', role: 'billing', kind: 'invite' });
    expect((await request(app).post('/api/auth/accept').send({ token, password: 'short' })).status).toBe(422);

    const ok = await request(app).post('/api/auth/accept').send({ token, password: 'a-strong-password-1' });
    expect(ok.status).toBe(201);
    expect(ok.body.user).toMatchObject({ email: 'ravi@example.com', role: 'billing' });
    expect(ok.headers['set-cookie'][0]).toMatch(/apm_sid=/);

    const again = await request(app).post('/api/auth/accept').send({ token, password: 'a-strong-password-1' });
    expect(again.status).toBe(410);
    const login = await request(app).post('/api/auth/login').send({ email: 'ravi@example.com', password: 'a-strong-password-1' });
    expect(login.status).toBe(200);
  });

  it('rejects expired links and duplicate emails; cannot invite as owner', async () => {
    const owner = await asRole('owner');
    const inv = await owner.post('/api/team/invites', { email: 'exp@example.com', role: 'stock' });
    const token = inv.body.link.split('/accept/')[1];
    await query("UPDATE invites SET expires_at = now() - interval '1 minute'");
    const app = await getApp();
    expect((await request(app).get(`/api/auth/invite/${token}`)).status).toBe(410);
    const emp = await makeUser('billing');
    expect((await owner.post('/api/team/invites', { email: emp.email, role: 'billing' })).status).toBe(409);
    expect((await owner.post('/api/team/invites', { email: 'x@example.com', role: 'owner' })).status).toBe(422);
  });

  it('reset link sets a new password and invalidates old sessions', async () => {
    const owner = await asRole('owner');
    const emp = await makeUser('stock');
    const old = await loginAs(emp);
    const r = await owner.post(`/api/team/users/${emp.id}/reset-link`);
    expect(r.status).toBe(201);
    const token = r.body.link.split('/accept/')[1];
    const app = await getApp();
    expect((await request(app).post('/api/auth/accept').send({ token, password: 'brand-new-password-9' })).status).toBe(201);
    expect((await old.get('/api/auth/me')).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ email: emp.email, password: 'brand-new-password-9' })).status).toBe(200);
  });

  it('the owner account cannot be edited or deactivated through the API', async () => {
    const owner = await asRole('owner');
    const res = await owner.patch(`/api/team/users/${owner.user.id}`, { active: false });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('OWNER_PROTECTED');
  });
});

describe('audit log', () => {
  it('records security events and cannot be altered', async () => {
    const u = await makeUser('billing');
    const app = await getApp();
    await request(app).post('/api/auth/login').send({ email: u.email, password: 'wrong-password-123' });
    await request(app).post('/api/auth/login').send({ email: u.email, password: PASSWORD });
    const { rows } = await query('SELECT action FROM audit_logs ORDER BY created_at');
    expect(rows.map((r) => r.action)).toEqual(['login_failed', 'login']);
    await expect(query("UPDATE audit_logs SET action = 'x'")).rejects.toThrow(/append-only/);
    await expect(query('DELETE FROM audit_logs')).rejects.toThrow(/append-only/);
  });
  it('is viewable and filterable by managers', async () => {
    const m = await asRole('manager');
    await m.patch('/api/auth/me', { name: 'Someone' });
    const res = await m.get('/api/audit?entity_type=user&page=1&pageSize=10');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, pageSize: 10 });
    expect(res.body.items.length).toBeGreaterThan(0);
  });
});

describe('settings', () => {
  const base = { shop_name: 'Shree Auto Parts', shop_name_mr: 'श्री ऑटो पार्ट्स', state_code: '27', invoice_prefix: 'sap', round_off_enabled: true, default_price_inclusive: false };
  it('owner can save valid shop details (prefix upper-cased, state name derived)', async () => {
    const owner = await asRole('owner');
    const res = await owner.put('/api/settings', { ...base, gstin: '27AAPFU0939F1ZV' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ invoice_prefix: 'SAP', state: 'Maharashtra', state_name_mr: 'महाराष्ट्र', gstin: '27AAPFU0939F1ZV', shop_name_mr: 'श्री ऑटो पार्ट्स' });
    const { rows } = await query("SELECT details FROM audit_logs WHERE action = 'settings_updated'");
    expect(rows.length).toBe(1);
  });
  it('rejects an invalid GSTIN, a GSTIN from another state, and a long prefix', async () => {
    const owner = await asRole('owner');
    let r = await owner.put('/api/settings', { ...base, gstin: '27AAPFU0939F1ZX' });
    expect(r.status).toBe(422);
    expect(r.body.error.details[0]).toMatchObject({ path: 'gstin', code: 'invalid_gstin' });
    r = await owner.put('/api/settings', { ...base, state_code: '29', gstin: '27AAPFU0939F1ZV' });
    expect(r.body.error.details[0].code).toBe('gstin_state_mismatch');
    r = await owner.put('/api/settings', { ...base, invoice_prefix: 'ABCD' });
    expect(r.status).toBe(422);
  });
});

describe('create-owner script & migrations', () => {
  it('creates the owner, then resets rather than duplicating', async () => {
    expect(await createOwner({ email: 'Boss@Example.com', name: 'Boss', password: 'owner-password-123' })).toBe('created');
    expect(await createOwner({ email: 'boss@example.com', name: 'Boss', password: 'new-owner-password-1' })).toBe('updated');
    const { rows } = await query("SELECT count(*)::int n FROM users WHERE role='owner'");
    expect(rows[0].n).toBe(1);
    await expect(createOwner({ email: 'bad', name: '', password: 'owner-password-123' })).rejects.toThrow();
    await expect(createOwner({ email: 'a@b.co', name: '', password: 'short' })).rejects.toThrow();
  });
  it('re-running migrations is a no-op and uses numeric ordering', async () => {
    expect(await migrate({ log: () => {} })).toBe(0);
    const { listMigrations } = await import('../src/scripts/migrate.js');
    const names = listMigrations();
    expect(names).toEqual([...names].sort((a, b) => parseInt(a, 10) - parseInt(b, 10)));
  });
});
