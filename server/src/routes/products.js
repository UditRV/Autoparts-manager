import { Router } from 'express';
import { z } from 'zod';
import { query, tx } from '../db.js';
import { Err, AppError } from '../errors.js';
import { parse, reqText, optText, uuid, money, text } from '../validate.js';
import { audit, ctxOf } from '../lib/audit.js';
import { pageParams, pageResult, likeEscape, tokens } from '../lib/paging.js';
import { requirePerm } from '../middleware/auth.js';
import { moveStock } from '../services/stock.js';
import { ALLOWED_GST_RATES, UNITS, can } from '@apm/shared';

const r = Router();

export const productSchema = z.object({
  product_code: text(50).optional().default(''),
  name: reqText(200),
  brand: optText(100),
  part_number: optText(100),
  category_id: uuid().nullable().optional().default(null),
  vehicle_compatibility: optText(500),
  hsn_code: z.string().trim().regex(/^\d{0,8}$/, 'invalid').optional().default(''),
  gst_rate: z.coerce.number().refine((v) => ALLOWED_GST_RATES.includes(v), 'invalid'),
  unit: z.enum(UNITS).optional().default('pcs'),
  purchase_price: money(),
  selling_price: money(),
  reorder_level: z.coerce.number().min(0).max(1e7).optional().default(0),
  rack_location: optText(50),
  barcode: z.preprocess((v) => (v === '' || v == null ? null : String(v).trim()), z.string().max(64).nullable()).optional().default(null),
  opening_qty: z.coerce.number().min(0).max(1e7).optional().default(0),
});

// Billing staff do not see what the shop paid for goods.
const mask = (role, p) => {
  if (can(role, 'purchases:read')) return p;
  const { purchase_price, ...rest } = p; // eslint-disable-line no-unused-vars
  return rest;
};

async function nextProductCode(c) {
  for (;;) {
    const { rows: [s] } = await c.query(
      `INSERT INTO doc_sequences (doc_type, fiscal_year, last_no) VALUES ('product','all',1)
       ON CONFLICT (doc_type, fiscal_year) DO UPDATE SET last_no = doc_sequences.last_no + 1 RETURNING last_no`);
    const code = `P-${String(s.last_no).padStart(5, '0')}`;
    if (!(await c.query('SELECT 1 FROM products WHERE lower(product_code) = lower($1)', [code])).rowCount) return code;
  }
}

const SORTS = { name: 'lower(p.name)', code: 'lower(p.product_code)', stock: 'p.stock_qty', price: 'p.selling_price', updated: 'p.updated_at', brand: 'lower(p.brand)' };

function listQuery(req) {
  const p = pageParams(req.query, { sorts: SORTS, defaultSort: 'name' });
  const params = [];
  const where = [];
  for (const t of tokens(req.query.q)) { params.push(`%${likeEscape(t)}%`); where.push(`p.search_text LIKE $${params.length}`); }
  if (req.query.category_id) { params.push(req.query.category_id); where.push(`p.category_id = $${params.length}`); }
  if (req.query.brand) { params.push(String(req.query.brand)); where.push(`lower(p.brand) = lower($${params.length})`); }
  const status = req.query.active ?? 'true';
  if (status === 'true') where.push('p.active'); else if (status === 'false') where.push('NOT p.active');
  if (req.query.stock === 'low') where.push('p.stock_qty <= p.reorder_level AND p.stock_qty > 0');
  if (req.query.stock === 'out') where.push('p.stock_qty = 0');
  if (req.query.stock === 'in') where.push('p.stock_qty > 0');
  if (req.query.stock === 'alert') where.push('p.stock_qty <= p.reorder_level');
  return { p, params, w: where.length ? `WHERE ${where.join(' AND ')}` : '' };
}

const COLS = `p.id, p.product_code, p.name, p.brand, p.part_number, p.category_id, c.name AS category_name, c.name_mr AS category_name_mr,
  p.vehicle_compatibility, p.hsn_code, p.gst_rate, p.unit, p.purchase_price, p.selling_price, p.stock_qty, p.reorder_level,
  p.rack_location, p.barcode, p.active, p.updated_at, (p.stock_qty <= p.reorder_level) AS low_stock`;

r.get('/', requirePerm('products:read'), async (req, res) => {
  const { p, params, w } = listQuery(req);
  const total = (await query(`SELECT count(*)::int n FROM products p ${w}`, params)).rows[0].n;
  const { rows } = await query(
    `SELECT ${COLS} FROM products p LEFT JOIN categories c ON c.id = p.category_id ${w}
      ORDER BY ${p.orderBy} LIMIT ${p.pageSize} OFFSET ${p.offset}`, params);
  res.json(pageResult(rows.map((x) => mask(req.user.role, x)), total, p));
});

// Fast lookup for the billing screen
r.get('/search', requirePerm('products:read'), async (req, res) => {
  const params = [];
  const where = ['p.active'];
  for (const t of tokens(req.query.q)) { params.push(`%${likeEscape(t)}%`); where.push(`p.search_text LIKE $${params.length}`); }
  const { rows } = await query(
    `SELECT ${COLS} FROM products p LEFT JOIN categories c ON c.id = p.category_id
      WHERE ${where.join(' AND ')} ORDER BY (p.stock_qty > 0) DESC, lower(p.name) LIMIT 20`, params);
  res.json({ items: rows.map((x) => mask(req.user.role, x)) });
});

// Exact barcode / product-code match (barcode scanner)
r.get('/lookup', requirePerm('products:read'), async (req, res) => {
  const code = String(req.query.code ?? '').trim();
  if (!code) throw Err.validation([{ path: 'code', code: 'required' }]);
  const { rows: [row] } = await query(
    `SELECT ${COLS} FROM products p LEFT JOIN categories c ON c.id = p.category_id
      WHERE p.active AND (p.barcode = $1 OR lower(p.product_code) = lower($1)) LIMIT 1`, [code]);
  if (!row) throw Err.notFound('Product');
  res.json(mask(req.user.role, row));
});

r.get('/export.csv', requirePerm('products:read'), async (req, res) => {
  const { rows } = await query(
    `SELECT p.product_code, p.name, p.brand, p.part_number, c.name AS category, p.vehicle_compatibility, p.hsn_code, p.gst_rate, p.unit,
            p.purchase_price, p.selling_price, p.stock_qty, p.reorder_level, p.rack_location, p.barcode, p.active
       FROM products p LEFT JOIN categories c ON c.id = p.category_id ORDER BY lower(p.name)`);
  const canCost = can(req.user.role, 'purchases:read');
  const head = ['product_code', 'name', 'brand', 'part_number', 'category', 'vehicle_compatibility', 'hsn_code', 'gst_rate', 'unit', ...(canCost ? ['purchase_price'] : []), 'selling_price', 'stock_qty', 'reorder_level', 'rack_location', 'barcode', 'active'];
  const cell = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = [head.join(','), ...rows.map((x) => head.map((h) => cell(x[h])).join(','))].join('\r\n');
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="products.csv"' }).send(`\ufeff${csv}`);
});

r.get('/:id', requirePerm('products:read'), async (req, res) => {
  const { rows: [row] } = await query(`SELECT ${COLS} FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = $1`, [req.params.id]);
  if (!row) throw Err.notFound('Product');
  res.json(mask(req.user.role, row));
});

r.get('/:id/ledger', requirePerm('products:read'), async (req, res) => {
  const p = pageParams(req.query, { sorts: { created_at: 'm.created_at' }, defaultSort: 'created_at', defaultDir: 'desc' });
  const total = (await query('SELECT count(*)::int n FROM stock_movements WHERE product_id = $1', [req.params.id])).rows[0].n;
  const { rows } = await query(
    `SELECT m.id, m.movement_type, m.qty_change, m.qty_after, m.reference_type, m.reference_id, m.note, m.created_at, u.name AS user_name
       FROM stock_movements m LEFT JOIN users u ON u.id = m.created_by WHERE m.product_id = $1
      ORDER BY ${p.orderBy} LIMIT ${p.pageSize} OFFSET ${p.offset}`, [req.params.id]);
  res.json(pageResult(rows, total, p));
});

async function insertProduct(c, ctx, b) {
  const code = b.product_code || await nextProductCode(c);
  const { rows: [p] } = await c.query(
    `INSERT INTO products (product_code, name, brand, part_number, category_id, vehicle_compatibility, hsn_code, gst_rate, unit,
                           purchase_price, selling_price, reorder_level, rack_location, barcode)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [code, b.name, b.brand, b.part_number, b.category_id, b.vehicle_compatibility, b.hsn_code, b.gst_rate, b.unit,
      b.purchase_price, b.selling_price, b.reorder_level, b.rack_location, b.barcode]);
  if (b.opening_qty > 0) await moveStock(c, ctx, { productId: p.id, delta: b.opening_qty, type: 'opening', refType: 'product', refId: p.id, note: 'Opening stock' });
  await audit(c, ctx, 'product_created', 'product', p.id, { code: p.product_code, name: p.name, opening_qty: b.opening_qty });
  return p;
}

r.post('/', requirePerm('products:write'), async (req, res) => {
  const b = parse(productSchema, req.body);
  const out = await tx((c) => insertProduct(c, ctxOf(req), b));
  const { rows: [row] } = await query(`SELECT ${COLS} FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = $1`, [out.id]);
  res.status(201).json(mask(req.user.role, row));
});

r.put('/:id', requirePerm('products:write'), async (req, res) => {
  const b = parse(productSchema.omit({ opening_qty: true }), req.body);
  const out = await tx(async (c) => {
    const { rows: [old] } = await c.query('SELECT * FROM products WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!old) throw Err.notFound('Product');
    const code = b.product_code || old.product_code;
    const { rows: [p] } = await c.query(
      `UPDATE products SET product_code=$2, name=$3, brand=$4, part_number=$5, category_id=$6, vehicle_compatibility=$7, hsn_code=$8,
              gst_rate=$9, unit=$10, purchase_price=$11, selling_price=$12, reorder_level=$13, rack_location=$14, barcode=$15, updated_at=now()
        WHERE id=$1 RETURNING *`,
      [old.id, code, b.name, b.brand, b.part_number, b.category_id, b.vehicle_compatibility, b.hsn_code, b.gst_rate, b.unit,
        b.purchase_price, b.selling_price, b.reorder_level, b.rack_location, b.barcode]);
    const changed = {};
    for (const k of ['product_code', 'name', 'brand', 'part_number', 'hsn_code', 'gst_rate', 'unit', 'purchase_price', 'selling_price', 'reorder_level', 'rack_location', 'barcode']) {
      if (String(old[k] ?? '') !== String(p[k] ?? '')) changed[k] = { from: old[k], to: p[k] };
    }
    await audit(c, ctxOf(req), 'product_updated', 'product', p.id, { changed });
    return p;
  });
  const { rows: [row] } = await query(`SELECT ${COLS} FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = $1`, [out.id]);
  res.json(mask(req.user.role, row));
});

r.patch('/:id/active', requirePerm('products:write'), async (req, res) => {
  const { active } = parse(z.object({ active: z.boolean() }), req.body);
  const { rows: [p] } = await query('UPDATE products SET active=$2, updated_at=now() WHERE id=$1 RETURNING id, active', [req.params.id, active]);
  if (!p) throw Err.notFound('Product');
  await audit({ query }, ctxOf(req), active ? 'product_activated' : 'product_archived', 'product', p.id);
  res.json(p);
});

// Bulk import (rows already parsed by the browser). All-or-nothing.
r.post('/import', requirePerm('products:write'), async (req, res) => {
  const { rows } = parse(z.object({ rows: z.array(z.record(z.string(), z.any())).min(1).max(5000) }), req.body);
  const ctx = ctxOf(req);
  const errors = [];
  const result = await tx(async (c) => {
    const cats = new Map((await c.query('SELECT id, lower(name) n FROM categories')).rows.map((x) => [x.n, x.id]));
    let created = 0; let updated = 0;
    for (let i = 0; i < rows.length; i++) {
      const raw = rows[i];
      let catId = null;
      const catName = String(raw.category ?? '').trim();
      if (catName) {
        catId = cats.get(catName.toLowerCase());
        if (!catId) {
          const { rows: [nc] } = await c.query('INSERT INTO categories (name) VALUES ($1) RETURNING id', [catName]);
          catId = nc.id; cats.set(catName.toLowerCase(), catId);
        }
      }
      const parsed = productSchema.safeParse({ ...raw, category_id: catId, gst_rate: raw.gst_rate === '' || raw.gst_rate == null ? 18 : raw.gst_rate,
        purchase_price: raw.purchase_price === '' || raw.purchase_price == null ? 0 : raw.purchase_price, selling_price: raw.selling_price === '' || raw.selling_price == null ? 0 : raw.selling_price,
        opening_qty: raw.opening_qty === '' || raw.opening_qty == null ? (raw.stock_qty ?? 0) : raw.opening_qty });
      if (!parsed.success) { for (const is of parsed.error.issues) errors.push({ row: i + 1, path: is.path.join('.'), code: is.code === 'invalid_type' ? 'required' : (is.message || 'invalid') }); continue; }
      const b = parsed.data;
      try {
        await c.query('SAVEPOINT sp_row');
        const existing = b.product_code ? (await c.query('SELECT id FROM products WHERE lower(product_code) = lower($1) FOR UPDATE', [b.product_code])).rows[0] : null;
        if (existing) {
          await c.query(
            `UPDATE products SET name=$2, brand=$3, part_number=$4, category_id=$5, vehicle_compatibility=$6, hsn_code=$7, gst_rate=$8, unit=$9,
                    purchase_price=$10, selling_price=$11, reorder_level=$12, rack_location=$13, barcode=$14, updated_at=now() WHERE id=$1`,
            [existing.id, b.name, b.brand, b.part_number, b.category_id, b.vehicle_compatibility, b.hsn_code, b.gst_rate, b.unit, b.purchase_price, b.selling_price, b.reorder_level, b.rack_location, b.barcode]);
          updated++;
        } else { await insertProduct(c, ctx, b); created++; }
        await c.query('RELEASE SAVEPOINT sp_row');
      } catch (e) {
        await c.query('ROLLBACK TO SAVEPOINT sp_row');
        if (e.code === '23505') errors.push({ row: i + 1, path: String(e.constraint).includes('barcode') ? 'barcode' : 'product_code', code: 'duplicate' });
        else throw e;
      }
    }
    if (errors.length) throw new AppError(422, 'IMPORT_FAILED', 'Some rows have problems. Nothing was imported.', errors);
    await audit(c, ctx, 'products_imported', 'product', null, { created, updated });
    return { created, updated };
  });
  res.status(201).json(result);
});

export default r;
