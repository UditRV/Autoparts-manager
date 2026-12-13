import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { Err } from '../errors.js';
import { parse, uuid, qty, money, pct, optText, phone, optGstin, stateCode, method } from '../validate.js';
import { ctxOf } from '../lib/audit.js';
import { idempotentRoute } from '../lib/idempotency.js';
import { pageParams, pageResult, likeEscape, tokens } from '../lib/paging.js';
import { requirePerm } from '../middleware/auth.js';
import { createSale, getSaleDetail } from '../services/documents.js';
import { SIDES, settle, refund, createReturn } from '../services/settlement.js';
import { saleInvoicePdf } from '../pdf/invoice.js';

const r = Router();

const saleSchema = z.object({
  customer_id: uuid().nullable().optional(),
  customer_name: optText(150), customer_phone: phone(), customer_gstin: optGstin(), customer_address: optText(400),
  doc_type: z.enum(['gst', 'non_gst']).optional().default('gst'),
  place_of_supply: stateCode().optional(),
  price_includes_tax: z.boolean().optional(),
  items: z.array(z.object({ product_id: uuid(), qty: qty(), unit_price: money().optional(), discount_pct: pct().optional().default(0) })).min(1).max(100),
  payment_method: method().optional().default('cash'),
  amount_received: money().optional(),
  notes: optText(500),
});
export const paySchema = z.object({ amount: money().refine((v) => v > 0, 'required'), method: method(), reference_no: optText(100), note: optText(300) });
export const returnSchema = z.object({
  items: z.array(z.object({ item_id: uuid(), qty: qty(), restock: z.boolean().optional() })).min(1).max(100),
  reason: optText(300), refund_amount: money().optional().default(0), refund_method: method().optional(),
}).refine((v) => v.refund_amount === 0 || v.refund_method, { path: ['refund_method'], message: 'required' });

const SORTS = { date: 's.invoice_date', number: 's.invoice_no', total: 's.grand_total', balance: 's.balance_due', customer: 'lower(s.customer_name)' };

r.get('/', requirePerm('sales:read'), async (req, res) => {
  const p = pageParams(req.query, { sorts: SORTS, defaultSort: 'date', defaultDir: 'desc' });
  const params = []; const where = [];
  for (const t of tokens(req.query.q)) {
    params.push(`%${likeEscape(t)}%`);
    where.push(`(lower(s.invoice_no) LIKE $${params.length} OR lower(s.customer_name) LIKE $${params.length} OR s.customer_phone LIKE $${params.length})`);
  }
  const add = (sql, v) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
  if (req.query.from) add('s.invoice_date >= ?::date', String(req.query.from));
  if (req.query.to) add('s.invoice_date <= ?::date', String(req.query.to));
  if (req.query.status) add('s.payment_status = ?', String(req.query.status));
  if (req.query.customer_id) add('s.customer_id = ?', String(req.query.customer_id));
  if (req.query.doc_type) add('s.doc_type = ?', String(req.query.doc_type));
  if (req.query.due === '1') where.push('s.balance_due > 0');
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await query(`SELECT count(*)::int n FROM sales s ${w}`, params)).rows[0].n;
  const { rows } = await query(
    `SELECT s.id, s.invoice_no, s.doc_type, s.invoice_date, s.created_at, s.customer_id, s.customer_name, s.customer_phone, s.grand_total, s.return_total,
            s.amount_received, s.refunded_total, s.balance_due, s.payment_status, s.payment_method
       FROM sales s ${w} ORDER BY ${p.orderBy} LIMIT ${p.pageSize} OFFSET ${p.offset}`, params);
  res.json(pageResult(rows, total, p));
});

r.post('/', requirePerm('sales:write'), idempotentRoute('sale.create', async (c, req) => {
  const b = parse(saleSchema, req.body);
  const id = await createSale(c, ctxOf(req), b);
  return getSaleDetail(c, id);
}));

r.get('/:id', requirePerm('sales:read'), async (req, res) => {
  const s = await getSaleDetail({ query }, req.params.id);
  if (!s) throw Err.notFound('Invoice');
  res.json(s);
});

r.get('/:id/pdf', requirePerm('sales:read'), async (req, res) => {
  const s = await getSaleDetail({ query }, req.params.id);
  if (!s) throw Err.notFound('Invoice');
  const { rows: [shop] } = await query('SELECT * FROM shop_settings WHERE id = 1');
  const lang = req.query.lang === 'mr' ? 'mr' : 'en';
  const buf = await saleInvoicePdf(s, shop, lang);
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `${req.query.download ? 'attachment' : 'inline'}; filename="${s.invoice_no.replace(/\//g, '-')}.pdf"`, 'Cache-Control': 'no-store' }).send(buf);
});

r.post('/:id/payments', requirePerm('payments:customer'), idempotentRoute('sale.pay', async (c, req) => {
  const b = parse(paySchema, req.body);
  await settle(c, SIDES.sale, ctxOf(req), req.params.id, b);
  return getSaleDetail(c, req.params.id);
}));

r.post('/:id/refunds', requirePerm('payments:customer'), idempotentRoute('sale.refund', async (c, req) => {
  const b = parse(paySchema, req.body);
  await refund(c, SIDES.sale, ctxOf(req), req.params.id, b);
  return getSaleDetail(c, req.params.id);
}));

r.post('/:id/returns', requirePerm('returns:sales'), idempotentRoute('sale.return', async (c, req) => {
  const b = parse(returnSchema, req.body);
  await createReturn(c, SIDES.sale, ctxOf(req), req.params.id, b);
  return getSaleDetail(c, req.params.id);
}));

export default r;
