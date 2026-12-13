import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { Err } from '../errors.js';
import { parse, reqText, optText } from '../validate.js';
import { audit, ctxOf } from '../lib/audit.js';
import { requirePerm } from '../middleware/auth.js';

const r = Router();
const schema = z.object({ name: reqText(100), name_mr: optText(100), description: optText(300) });

r.get('/', async (_req, res) => {
  const { rows } = await query(
    `SELECT c.*, (SELECT count(*)::int FROM products p WHERE p.category_id = c.id) AS product_count
       FROM categories c ORDER BY lower(c.name)`);
  res.json({ items: rows });
});

r.post('/', requirePerm('categories:write'), async (req, res) => {
  const b = parse(schema, req.body);
  const { rows: [c] } = await query('INSERT INTO categories (name, name_mr, description) VALUES ($1,$2,$3) RETURNING *', [b.name, b.name_mr, b.description]);
  await audit({ query }, ctxOf(req), 'category_created', 'category', c.id, { name: b.name });
  res.status(201).json(c);
});

r.put('/:id', requirePerm('categories:write'), async (req, res) => {
  const b = parse(schema, req.body);
  const { rows: [c] } = await query('UPDATE categories SET name=$2, name_mr=$3, description=$4 WHERE id=$1 RETURNING *', [req.params.id, b.name, b.name_mr, b.description]);
  if (!c) throw Err.notFound('Category');
  await audit({ query }, ctxOf(req), 'category_updated', 'category', c.id, { name: b.name });
  res.json(c);
});

r.delete('/:id', requirePerm('categories:write'), async (req, res) => {
  const used = await query('SELECT 1 FROM products WHERE category_id = $1 LIMIT 1', [req.params.id]);
  if (used.rowCount) throw Err.invalid('IN_USE', 'This category still has products. Move them first.');
  const { rowCount } = await query('DELETE FROM categories WHERE id = $1', [req.params.id]);
  if (!rowCount) throw Err.notFound('Category');
  await audit({ query }, ctxOf(req), 'category_deleted', 'category', req.params.id);
  res.json({ ok: true });
});

export default r;
