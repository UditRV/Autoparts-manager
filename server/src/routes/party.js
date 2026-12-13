import { Router } from 'express';
import { z } from 'zod';
import { query, tx } from '../db.js';
import { Err } from '../errors.js';
import { parse, reqText, optText, phone, email, stateCode, optGstin, money } from '../validate.js';
import { audit, ctxOf } from '../lib/audit.js';
import { pageParams, pageResult, likeEscape, tokens } from '../lib/paging.js';
import { requirePerm } from '../middleware/auth.js';

/** Shared CRUD for customers and suppliers (same shape, different tables/permissions). */
export function partyRouter({ table, view, idCol, entity, readPerm, writePerm, extra = {}, statement }) {
  const r = Router();
  const schema = z.object({
    name: reqText(150), phone: phone(), email: z.union([email(), z.literal('')]).optional().default(''),
    gstin: optGstin(), address: optText(400), state_code: stateCode().optional(),
    opening_balance: money().optional().default(0), ...extra,
  });
  const fields = ['name', 'phone', 'email', 'gstin', 'address', 'state_code', 'opening_balance', ...Object.keys(extra)];
  const SORTS = { name: 'lower(t.name)', outstanding: 'b.outstanding', created: 't.created_at' };

  const finalize = (b) => ({ ...b, state_code: b.gstin ? b.gstin.slice(0, 2) : (b.state_code ?? '27') });

  r.get('/', requirePerm(readPerm), async (req, res) => {
    const p = pageParams(req.query, { sorts: SORTS, defaultSort: 'name' });
    const params = []; const where = [];
    for (const t of tokens(req.query.q)) {
      params.push(`%${likeEscape(t)}%`);
      where.push(`(lower(t.name) LIKE $${params.length} OR t.phone LIKE $${params.length} OR lower(coalesce(t.gstin,'')) LIKE $${params.length})`);
    }
    const act = req.query.active ?? 'true';
    if (act === 'true') where.push('t.active'); else if (act === 'false') where.push('NOT t.active');
    if (req.query.balance === 'due') where.push('b.outstanding > 0');
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (await query(`SELECT count(*)::int n FROM ${table} t JOIN ${view} b ON b.${idCol} = t.id ${w}`, params)).rows[0].n;
    const { rows } = await query(
      `SELECT t.*, b.outstanding FROM ${table} t JOIN ${view} b ON b.${idCol} = t.id ${w}
        ORDER BY ${p.orderBy} LIMIT ${p.pageSize} OFFSET ${p.offset}`, params);
    res.json(pageResult(rows, total, p));
  });

  r.get('/:id', requirePerm(readPerm), async (req, res) => {
    const { rows: [row] } = await query(`SELECT t.*, b.outstanding, b.opening_paid, b.invoices_due FROM ${table} t JOIN ${view} b ON b.${idCol} = t.id WHERE t.id = $1`, [req.params.id]);
    if (!row) throw Err.notFound(entity);
    res.json(row);
  });

  r.get('/:id/statement', requirePerm(readPerm), async (req, res) => {
    const out = await statement(req.params.id);
    if (!out) throw Err.notFound(entity);
    res.json(out);
  });

  r.post('/', requirePerm(writePerm), async (req, res) => {
    const b = finalize(parse(schema, req.body));
    const cols = fields; const vals = cols.map((k) => b[k] ?? null);
    const { rows: [row] } = await tx(async (c) => {
      const ins = await c.query(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`, vals);
      await audit(c, ctxOf(req), `${entity}_created`, entity, ins.rows[0].id, { name: b.name, opening_balance: b.opening_balance });
      return ins;
    });
    res.status(201).json(row);
  });

  r.put('/:id', requirePerm(writePerm), async (req, res) => {
    const b = finalize(parse(schema, req.body));
    const out = await tx(async (c) => {
      const { rows: [old] } = await c.query(`SELECT * FROM ${table} WHERE id = $1 FOR UPDATE`, [req.params.id]);
      if (!old) throw Err.notFound(entity);
      if (Number(old.opening_balance) !== b.opening_balance && !(req.user.role === 'owner' || req.user.role === 'manager')) throw Err.forbidden();
      const sets = fields.map((k, i) => `${k} = $${i + 2}`).join(', ');
      const { rows: [row] } = await c.query(`UPDATE ${table} SET ${sets}, updated_at = now() WHERE id = $1 RETURNING *`, [old.id, ...fields.map((k) => b[k] ?? null)]);
      await audit(c, ctxOf(req), `${entity}_updated`, entity, old.id, { name: b.name, opening_balance: { from: Number(old.opening_balance), to: b.opening_balance } });
      return row;
    });
    res.json(out);
  });

  r.patch('/:id/active', requirePerm(writePerm), async (req, res) => {
    const { active } = parse(z.object({ active: z.boolean() }), req.body);
    const { rows: [row] } = await query(`UPDATE ${table} SET active = $2, updated_at = now() WHERE id = $1 RETURNING id, active`, [req.params.id, active]);
    if (!row) throw Err.notFound(entity);
    await audit({ query }, ctxOf(req), active ? `${entity}_activated` : `${entity}_deactivated`, entity, row.id);
    res.json(row);
  });

  return r;
}
