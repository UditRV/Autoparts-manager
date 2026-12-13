import { Router } from 'express';
import { query } from '../db.js';
import { requirePerm } from '../middleware/auth.js';
import { pageParams, pageResult, likeEscape } from '../lib/paging.js';

const r = Router();
r.use(requirePerm('audit:read'));

r.get('/', async (req, res) => {
  const p = pageParams(req.query, { sorts: { created_at: 'a.created_at' }, defaultSort: 'created_at', defaultDir: 'desc', maxPageSize: 200 });
  const where = [];
  const params = [];
  const add = (sql, v) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
  if (req.query.entity_type) add('a.entity_type = ?', String(req.query.entity_type));
  if (req.query.action) add('a.action = ?', String(req.query.action));
  if (req.query.user_id) add('a.user_id = ?', String(req.query.user_id));
  if (req.query.from) add('a.created_at >= ?::date', String(req.query.from));
  if (req.query.to) add('a.created_at < (?::date + 1)', String(req.query.to));
  if (req.query.q) {
    params.push(`%${likeEscape(req.query.q)}%`);
    const i = params.length;
    where.push(`(a.entity_id ILIKE $${i} OR a.user_email ILIKE $${i} OR a.details::text ILIKE $${i})`);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await query(`SELECT count(*)::int n FROM audit_logs a ${w}`, params)).rows[0].n;
  const { rows } = await query(
    `SELECT a.id, a.user_id, a.user_email, a.action, a.entity_type, a.entity_id, a.details, a.ip, a.created_at
       FROM audit_logs a ${w} ORDER BY ${p.orderBy} LIMIT ${p.pageSize} OFFSET ${p.offset}`, params);
  res.json(pageResult(rows, total, p));
});

export default r;
