import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { Err } from '../errors.js';
import { parse, uuid, qty, money, pct, optText, text, method, dateStr, stateCode } from '../validate.js';
import { ctxOf } from '../lib/audit.js';
import { idempotentRoute } from '../lib/idempotency.js';
import { pageParams, pageResult, likeEscape, tokens } from '../lib/paging.js';
import { requirePerm } from '../middleware/auth.js';
import { createPurchase, getPurchaseDetail } from '../services/documents.js';
import { SIDES, settle, refund, createReturn } from '../services/settlement.js';
import { paySchema, returnSchema } from './sales.js';
import { ALLOWED_GST_RATES } from '@apm/shared';

const r = Router();

const purchaseSchema = z.object({
  supplier_id: uuid(),
  supplier_invoice_no: text(60).optional().default(''),
  invoice_date: dateStr().optional(),
  doc_type: z.enum(['gst', 'non_gst']).optional().default('gst'),
  place_of_supply: stateCode().optional(),
  items: z.array(z.object({
    product_id: uuid(), qty: qty(), unit_price: money(), discount_pct: pct().optional().default(0),
    gst_rate: z.coerce.number().refine((v) => ALLOWED_GST_RATES.includes(v), 'invalid').optional(),
  })).min(1).max(100),
  payment_method: method().optional().default('cash'),
  amount_paid: money().optional(),
  update_purchase_price: z.boolean().optional().default(true),
  notes: optText(500),
});

const SORTS = { date: 'p.invoice_date', number: 'p.purchase_no', total: 'p.grand_total', balance: 'p.balance_due', supplier: 'lower(p.supplier_name)' };

r.get('/', requirePerm('purchases:read'), async (req, res) => {
  const p = pageParams(req.query, { sorts: SORTS, defaultSort: 'date', defaultDir: 'desc' });
  const params = []; const where = [];
  for (const t of tokens(req.query.q)) {
    params.push(`%${likeEscape(t)}%`);
    where.push(`(lower(p.purchase_no) LIKE $${params.length} OR lower(p.supplier_name) LIKE $${params.length} OR lower(coalesce(p.supplier_invoice_no,'')) LIKE $${params.length})`);
  }
  const add = (sql, v) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
  if (req.query.from) add('p.invoice_date >= ?::date', String(req.query.from));
  if (req.query.to) add('p.invoice_date <= ?::date', String(req.query.to));
  if (req.query.status) add('p.payment_status = ?', String(req.query.status));
  if (req.query.supplier_id) add('p.supplier_id = ?', String(req.query.supplier_id));
  if (req.query.due === '1') where.push('p.balance_due > 0');
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await query(`SELECT count(*)::int n FROM purchases p ${w}`, params)).rows[0].n;
  const { rows } = await query(
    `SELECT p.id, p.purchase_no, p.supplier_id, p.supplier_name, p.supplier_invoice_no, p.invoice_date, p.created_at, p.grand_total, p.return_total,
            p.amount_paid, p.refund_received, p.balance_due, p.payment_status
       FROM purchases p ${w} ORDER BY ${p.orderBy} LIMIT ${p.pageSize} OFFSET ${p.offset}`, params);
  res.json(pageResult(rows, total, p));
});

r.post('/', requirePerm('purchases:write'), idempotentRoute('purchase.create', async (c, req) => {
  const b = parse(purchaseSchema, req.body);
  const id = await createPurchase(c, ctxOf(req), b);
  return getPurchaseDetail(c, id);
}));

r.get('/:id', requirePerm('purchases:read'), async (req, res) => {
  const s = await getPurchaseDetail({ query }, req.params.id);
  if (!s) throw Err.notFound('Purchase');
  res.json(s);
});

r.post('/:id/payments', requirePerm('payments:supplier'), idempotentRoute('purchase.pay', async (c, req) => {
  await settle(c, SIDES.purchase, ctxOf(req), req.params.id, parse(paySchema, req.body));
  return getPurchaseDetail(c, req.params.id);
}));
r.post('/:id/refunds', requirePerm('payments:supplier'), idempotentRoute('purchase.refund', async (c, req) => {
  await refund(c, SIDES.purchase, ctxOf(req), req.params.id, parse(paySchema, req.body));
  return getPurchaseDetail(c, req.params.id);
}));
r.post('/:id/returns', requirePerm('returns:purchases'), idempotentRoute('purchase.return', async (c, req) => {
  await createReturn(c, SIDES.purchase, ctxOf(req), req.params.id, parse(returnSchema, req.body));
  return getPurchaseDetail(c, req.params.id);
}));

export default r;
