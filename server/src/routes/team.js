import { Router } from 'express';
import { z } from 'zod';
import { query, tx } from '../db.js';
import { loadConfig } from '../config.js';
import { Err } from '../errors.js';
import { parse, email, reqText, optText } from '../validate.js';
import { audit, ctxOf } from '../lib/audit.js';
import { newToken, sha256, requirePerm } from '../middleware/auth.js';
import { ASSIGNABLE_ROLES } from '@apm/shared';

const r = Router();
r.use(requirePerm('team:manage'));

const inviteLink = (token) => `${loadConfig().appUrl}/accept/${token}`;

r.get('/users', async (_req, res) => {
  const { rows } = await query(
    `SELECT id, email, name, role, active, language, last_login_at, created_at FROM users
      ORDER BY (role = 'owner') DESC, lower(name), email`);
  res.json({ items: rows });
});

r.get('/invites', async (_req, res) => {
  const { rows } = await query(
    `SELECT id, kind, email, name, role, expires_at, created_at FROM invites
      WHERE used_at IS NULL AND expires_at > now() ORDER BY created_at DESC`);
  res.json({ items: rows });
});

async function issue(c, req, { kind, email: em, name, role, userId }) {
  const token = newToken();
  const hours = loadConfig().inviteHours;
  await c.query('DELETE FROM invites WHERE used_at IS NULL AND lower(email) = lower($1)', [em]);
  const { rows: [inv] } = await c.query(
    `INSERT INTO invites (kind, email, name, role, user_id, token_hash, created_by, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7, now() + ($8 || ' hours')::interval) RETURNING id, kind, email, name, role, expires_at`,
    [kind, em, name, role ?? null, userId ?? null, sha256(token), req.user.id, String(hours)]);
  return { invite: inv, link: inviteLink(token) };
}

r.post('/invites', async (req, res) => {
  const b = parse(z.object({ email: email(), name: optText(100), role: z.enum(ASSIGNABLE_ROLES) }), req.body);
  const out = await tx(async (c) => {
    if ((await c.query('SELECT 1 FROM users WHERE lower(email) = lower($1)', [b.email])).rowCount) throw Err.duplicate('email');
    const o = await issue(c, req, { kind: 'invite', ...b });
    await audit(c, ctxOf(req), 'invite_created', 'invite', o.invite.id, { email: b.email, role: b.role });
    return o;
  });
  res.status(201).json(out);
});

r.delete('/invites/:id', async (req, res) => {
  const { rowCount } = await query('DELETE FROM invites WHERE id = $1 AND used_at IS NULL', [req.params.id]);
  if (!rowCount) throw Err.notFound('Invite');
  await audit({ query }, ctxOf(req), 'invite_revoked', 'invite', req.params.id);
  res.json({ ok: true });
});

r.patch('/users/:id', async (req, res) => {
  const b = parse(z.object({ name: reqText(100), role: z.enum(ASSIGNABLE_ROLES), active: z.boolean() }).partial(), req.body);
  const out = await tx(async (c) => {
    const { rows: [u] } = await c.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!u) throw Err.notFound('User');
    if (u.role === 'owner') throw Err.invalid('OWNER_PROTECTED', 'The owner account cannot be changed here');
    const { rows: [n] } = await c.query(
      `UPDATE users SET name = COALESCE($2, name), role = COALESCE($3, role), active = COALESCE($4, active), updated_at = now()
        WHERE id = $1 RETURNING id, email, name, role, active`, [u.id, b.name ?? null, b.role ?? null, b.active ?? null]);
    if (b.active === false || (b.role && b.role !== u.role)) await c.query('DELETE FROM sessions WHERE user_id = $1', [u.id]);
    await audit(c, ctxOf(req), 'user_updated', 'user', u.id, { before: { role: u.role, active: u.active, name: u.name }, after: b });
    return n;
  });
  res.json(out);
});

r.post('/users/:id/reset-link', async (req, res) => {
  const out = await tx(async (c) => {
    const { rows: [u] } = await c.query('SELECT * FROM users WHERE id = $1', [req.params.id]);
    if (!u) throw Err.notFound('User');
    if (u.role === 'owner') throw Err.invalid('OWNER_PROTECTED', 'Use the command line to reset the owner password');
    const o = await issue(c, req, { kind: 'reset', email: u.email, name: u.name, userId: u.id });
    await audit(c, ctxOf(req), 'reset_link_created', 'user', u.id);
    return o;
  });
  res.status(201).json(out);
});

export default r;
