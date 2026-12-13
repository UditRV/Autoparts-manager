import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query, tx } from '../db.js';
import { loadConfig } from '../config.js';
import { AppError, Err } from '../errors.js';
import { parse, email, password, optText } from '../validate.js';
import { hashPassword, verifyPassword, burnTime } from '../lib/passwords.js';
import { audit } from '../lib/audit.js';
import { COOKIE, createSession, publicUser, requireAuth, sha256, cookieOptions } from '../middleware/auth.js';

const r = Router();
const MAX_FAILS = 5;
const LOCK_MIN = 15;

const limiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: () => loadConfig().loginRateLimit,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many attempts. Please wait a few minutes.' } }),
});

r.post('/login', limiter, async (req, res) => {
  const b = parse(z.object({ email: email(), password: z.string().min(1).max(200) }), req.body);
  const { rows: [u] } = await query('SELECT * FROM users WHERE lower(email) = lower($1)', [b.email]);
  if (!u) { await burnTime(b.password); throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password'); }
  if (u.locked_until && new Date(u.locked_until) > new Date()) throw new AppError(429, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again later.');
  const ok = await verifyPassword(u.password_hash, b.password);
  const ctx = { user: { id: u.id, email: u.email }, ip: req.ip };
  if (!ok) {
    const fails = u.failed_logins + 1;
    const lock = fails >= MAX_FAILS;
    await query('UPDATE users SET failed_logins = $2, locked_until = $3 WHERE id = $1',
      [u.id, lock ? 0 : fails, lock ? new Date(Date.now() + LOCK_MIN * 60_000) : null]);
    await audit({ query }, ctx, lock ? 'login_locked' : 'login_failed', 'user', u.id);
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password');
  }
  if (!u.active) throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been disabled');
  await query('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1', [u.id]);
  const csrf = await createSession(res, u, req);
  await audit({ query }, ctx, 'login', 'user', u.id);
  res.json({ user: publicUser(u), csrfToken: csrf });
});

r.post('/logout', async (req, res) => {
  if (req.session) {
    await query('DELETE FROM sessions WHERE id = $1', [req.session.id]);
    await audit({ query }, { user: req.user, ip: req.ip }, 'logout', 'user', req.user.id);
  }
  res.clearCookie(COOKIE, cookieOptions(0));
  res.json({ ok: true });
});

r.get('/me', async (req, res) => {
  if (!req.user) throw Err.unauthenticated();
  const { rows: [u] } = await query('SELECT * FROM users WHERE id = $1', [req.user.id]);
  res.json({ user: publicUser(u), csrfToken: req.session.csrf });
});

r.patch('/me', requireAuth, async (req, res) => {
  const b = parse(z.object({ name: optText(100), language: z.enum(['en', 'mr']).optional() }).partial(), req.body);
  const { rows: [u] } = await query(
    'UPDATE users SET name = COALESCE($2, name), language = COALESCE($3, language), updated_at = now() WHERE id = $1 RETURNING *',
    [req.user.id, b.name ?? null, b.language ?? null]);
  res.json({ user: publicUser(u) });
});

r.post('/change-password', requireAuth, async (req, res) => {
  const b = parse(z.object({ current_password: z.string().min(1), new_password: password() }), req.body);
  const { rows: [u] } = await query('SELECT * FROM users WHERE id = $1', [req.user.id]);
  if (!(await verifyPassword(u.password_hash, b.current_password))) throw new AppError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect');
  const hash = await hashPassword(b.new_password);
  await tx(async (c) => {
    await c.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [u.id, hash]);
    await c.query('DELETE FROM sessions WHERE user_id = $1 AND id <> $2', [u.id, req.session.id]);
    await audit(c, { user: req.user, ip: req.ip }, 'password_changed', 'user', u.id);
  });
  res.json({ ok: true });
});

// ----- invitation / reset links (public) -----
async function findInvite(token) {
  const { rows: [inv] } = await query(
    'SELECT * FROM invites WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()', [sha256(String(token))]);
  if (!inv) throw new AppError(410, 'INVITE_INVALID', 'This link is invalid or has expired');
  return inv;
}

r.get('/invite/:token', limiter, async (req, res) => {
  const inv = await findInvite(req.params.token);
  res.json({ kind: inv.kind, email: inv.email, name: inv.name, role: inv.role });
});

r.post('/accept', limiter, async (req, res) => {
  const b = parse(z.object({ token: z.string().min(10).max(200), password: password(), name: optText(100) }), req.body);
  const inv = await findInvite(b.token);
  const hash = await hashPassword(b.password);
  const user = await tx(async (c) => {
    const claimed = await c.query('UPDATE invites SET used_at = now() WHERE id = $1 AND used_at IS NULL RETURNING id', [inv.id]);
    if (!claimed.rowCount) throw new AppError(410, 'INVITE_INVALID', 'This link is invalid or has expired');
    let u;
    if (inv.kind === 'invite') {
      const exists = await c.query('SELECT 1 FROM users WHERE lower(email) = lower($1)', [inv.email]);
      if (exists.rowCount) throw Err.duplicate('email');
      ({ rows: [u] } = await c.query(
        'INSERT INTO users (email, name, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING *',
        [inv.email, b.name || inv.name, hash, inv.role]));
    } else {
      ({ rows: [u] } = await c.query(
        'UPDATE users SET password_hash = $2, failed_logins = 0, locked_until = NULL, updated_at = now() WHERE id = $1 RETURNING *',
        [inv.user_id, hash]));
      await c.query('DELETE FROM sessions WHERE user_id = $1', [u.id]);
    }
    await audit(c, { user: { id: u.id, email: u.email }, ip: req.ip }, inv.kind === 'invite' ? 'invite_accepted' : 'password_reset', 'user', u.id);
    return u;
  });
  const csrf = await createSession(res, user, req);
  res.status(201).json({ user: publicUser(user), csrfToken: csrf });
});

export default r;
