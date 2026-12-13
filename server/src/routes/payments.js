import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { Err } from '../errors.js';
import { parse, uuid } from '../validate.js';
import { ctxOf } from '../lib/audit.js';
import { idempotentRoute } from '../lib/idempotency.js';
import { pageParams, pageResult } from '../lib/paging.js';
import { requireAnyPerm } from '../middleware/auth.js';
import { SIDES, settleOnAccount } from '../services/settlement.js';
import { paySchema } from './sales.js';
import { can } from '@apm/shared';

const r = Router();

// Lump-sum payment from a customer / to a supplier, applied to the oldest dues first.
r.post('/on-account', requireAnyPerm('payments:customer', 'payments:supplier'), idempotentRoute('payment.on-account', async (c, req) => {
  const b = parse(paySchema.extend({ party: z.enum(['customer', 'supplier']), party_id: uuid() }), req.body);
  if (!can(req.user.role, b.party === 'customer' ? 'payments:customer' : 'payments:supplier')) throw Err.forbidden();
  return settleOnAccount(c, b.party === 'customer' ? SIDES.sale : SIDES.purchase, ctxOf(req), b.party_id, b);
}));

// Payment history
r.get('/', requireAnyPerm('payments:customer', 'payments:supplier'), async (req, res) => {
  const p = pageParams(req.query, { sorts: { date: 'p.paid_at' }, defaultSort: 'date', defaultDir: 'desc' });
  const kinds = [];
  if (can(req.user.role, 'payments:customer')) kinds.push('customer_receipt', 'customer_refund');
  if (can(req.user.role, 'payments:supplier')) kinds.push('supplier_payment', 'supplier_refund');
  const params = [kinds]; const where = ['p.kind = ANY($1)'];
  const add = (sql, v) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
  if (req.query.kind && kinds.includes(req.query.kind)) add('p.kind = ?', String(req.query.kind));
  if (req.query.from) add('p.paid_at >= ?::date', String(req.query.from));
  if (req.query.to) add('p.paid_at < (?::date + 1)', String(req.query.to));
  if (req.query.customer_id) add('coalesce(p.customer_id, s.customer_id) = ?', String(req.query.customer_id));
  if (req.query.supplier_id) add('coalesce(p.supplier_id, pu.supplier_id) = ?', String(req.query.supplier_id));
  const from = `FROM payments p LEFT JOIN sales s ON s.id = p.sale_id LEFT JOIN purchases pu ON pu.id = p.purchase_id
                LEFT JOIN customers c ON c.id = coalesce(p.customer_id, s.customer_id) LEFT JOIN suppliers sp ON sp.id = coalesce(p.supplier_id, pu.supplier_id)
                LEFT JOIN users u ON u.id = p.created_by WHERE ${where.join(' AND ')}`;
  const total = (await query(`SELECT count(*)::int n ${from}`, params)).rows[0].n;
  const { rows } = await query(
    `SELECT p.id, p.kind, p.amount, p.method, p.reference_no, p.note, p.paid_at, p.sale_id, s.invoice_no, p.purchase_id, pu.purchase_no,
            coalesce(c.name, s.customer_name, sp.name, pu.supplier_name) AS party_name, u.name AS user_name
       ${from} ORDER BY ${p.orderBy} LIMIT ${p.pageSize} OFFSET ${p.offset}`, params);
  res.json(pageResult(rows, total, p));
});

export default r;
