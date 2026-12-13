import crypto from 'node:crypto';
import { query } from '../db.js';
import { loadConfig } from '../config.js';
import { Err } from '../errors.js';
import { can, permissionsFor } from '@apm/shared';

export const COOKIE = 'apm_sid';
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const newToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

export function cookieOptions(maxAgeMs) {
  const cfg = loadConfig();
  return { httpOnly: true, sameSite: 'lax', secure: cfg.cookieSecure, path: '/', maxAge: maxAgeMs };
}

export async function createSession(res, user, req) {
  const cfg = loadConfig();
  const token = newToken();
  const csrf = newToken(24);
  const idleMs = cfg.sessionIdleHours * 3600_000;
  const absMs = cfg.sessionAbsoluteDays * 86400_000;
  await query(
    `INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at, absolute_expires_at, ip, user_agent)
     VALUES ($1,$2,$3, now() + ($4 || ' milliseconds')::interval, now() + ($5 || ' milliseconds')::interval, $6, $7)`,
    [user.id, sha256(token), csrf, String(idleMs), String(absMs), req.ip, (req.get('user-agent') || '').slice(0, 300)]);
  res.cookie(COOKIE, token, cookieOptions(absMs));
  query('DELETE FROM sessions WHERE absolute_expires_at < now() OR expires_at < now()').catch(() => {});
  return csrf;
}

export const publicUser = (u) => ({
  id: u.id, email: u.email, name: u.name, role: u.role, language: u.language, permissions: permissionsFor(u.role),
});

/** Loads req.user / req.session from the cookie, if valid. */
export async function loadSession(req, _res, next) {
  try {
    const token = req.cookies?.[COOKIE];
    if (!token) return next();
    const { rows } = await query(
      `SELECT s.id AS sid, s.csrf_token, s.last_seen_at, u.id, u.email, u.name, u.role, u.language
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.expires_at > now() AND s.absolute_expires_at > now() AND u.active`,
      [sha256(token)]);
    if (rows[0]) {
      const r = rows[0];
      req.session = { id: r.sid, csrf: r.csrf_token };
      req.user = { id: r.id, email: r.email, name: r.name, role: r.role, language: r.language };
      if (Date.now() - new Date(r.last_seen_at).getTime() > 5 * 60_000) {
        const idleMs = loadConfig().sessionIdleHours * 3600_000;
        query(`UPDATE sessions SET last_seen_at = now(),
               expires_at = LEAST(now() + ($2 || ' milliseconds')::interval, absolute_expires_at) WHERE id = $1`, [r.sid, String(idleMs)]).catch(() => {});
      }
    }
    next();
  } catch (e) { next(e); }
}

/** State-changing requests with a session must carry the CSRF token header. */
export function csrfGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !req.session) return next();
  const sent = Buffer.from(req.get('x-csrf-token') || '');
  const want = Buffer.from(req.session.csrf);
  if (sent.length !== want.length || !crypto.timingSafeEqual(sent, want)) {
    return res.status(403).json({ error: { code: 'CSRF', message: 'Security token missing or invalid. Please reload the page.' } });
  }
  next();
}

export const requireAuth = (req, _res, next) => (req.user ? next() : next(Err.unauthenticated()));
export const requirePerm = (perm) => (req, _res, next) => {
  if (!req.user) return next(Err.unauthenticated());
  return can(req.user.role, perm) ? next() : next(Err.forbidden());
};
export const requireAnyPerm = (...perms) => (req, _res, next) => {
  if (!req.user) return next(Err.unauthenticated());
  return perms.some((p) => can(req.user.role, p)) ? next() : next(Err.forbidden());
};
