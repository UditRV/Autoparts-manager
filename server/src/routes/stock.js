import { Router } from 'express';
import { z } from 'zod';
import { query, tx } from '../db.js';
import { Err } from '../errors.js';
import { parse, uuid, reqText } from '../validate.js';
import { audit, ctxOf } from '../lib/audit.js';
import { pageParams, pageResult } from '../lib/paging.js';
import { requirePerm } from '../middleware/auth.js';
import { lockProducts, moveStock } from '../services/stock.js';

const r = Router();

r.post('/adjustments', requirePerm('stock:adjust'), async (req, res) => {
  const b = parse(z.object({
    product_id: uuid(),
    qty_change: z.coerce.number().finite().refine((v) => v !== 0, 'invalid').refine((v) => Math.abs(v) <= 1e7, 'invalid'),
    note: reqText(300),
  }), req.body);
  const out = await tx(async (c) => {
    const ps = await lockProducts(c, [b.product_id]);
    const p = ps.get(b.product_id);
    if (!p) throw Err.notFound('Product');
    if (Number(p.stock_qty) + b.qty_change < 0) throw Err.insufficientStock([{ product_id: p.id, name: p.name, available: Number(p.stock_qty), requested: -b.qty_change }]);
    const after = await moveStock(c, ctxOf(req), { productId: p.id, delta: b.qty_change, type: 'adjustment', refType: 'adjustment', note: b.note });
    await audit(c, ctxOf(req), 'stock_adjusted', 'product', p.id, { code: p.product_code, change: b.qty_change, before: Number(p.stock_qty), after, note: b.note });
    return { product_id: p.id, qty_before: Number(p.stock_qty), qty_after: after };
  });
  res.status(201).json(out);
});

// Whole-shop stock ledger
r.get('/ledger', requirePerm('products:read'), async (req, res) => {
  const p = pageParams(req.query, { sorts: { created_at: 'm.created_at' }, defaultSort: 'created_at', defaultDir: 'desc', maxPageSize: 200 });
  const params = []; const where = [];
  const add = (sql, v) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
  if (req.query.product_id) add('m.product_id = ?', String(req.query.product_id));
  if (req.query.type) add('m.movement_type = ?', String(req.query.type));
  if (req.query.from) add('m.created_at >= ?::date', String(req.query.from));
  if (req.query.to) add('m.created_at < (?::date + 1)', String(req.query.to));
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await query(`SELECT count(*)::int n FROM stock_movements m ${w}`, params)).rows[0].n;
  const { rows } = await query(
    `SELECT m.id, m.product_id, pr.product_code, pr.name AS product_name, m.movement_type, m.qty_change, m.qty_after,
            m.reference_type, m.reference_id, m.note, m.created_at, u.name AS user_name
       FROM stock_movements m JOIN products pr ON pr.id = m.product_id LEFT JOIN users u ON u.id = m.created_by
       ${w} ORDER BY ${p.orderBy} LIMIT ${p.pageSize} OFFSET ${p.offset}`, params);
  res.json(pageResult(rows, total, p));
});

export default r;
