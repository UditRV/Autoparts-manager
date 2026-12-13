import { Router } from 'express';
import { query } from '../db.js';
import { Err } from '../errors.js';
import { pageParams, pageResult, likeEscape, tokens } from '../lib/paging.js';
import { requirePerm } from '../middleware/auth.js';
import { saleReturnPdf } from '../pdf/invoice.js';
import { getSaleDetail } from '../services/documents.js';

const r = Router();

function listRoute(kind) {
  const cfg = kind === 'sales'
    ? { perm: 'sales:read', ret: 'sale_returns', doc: 'sales', fk: 'sale_id', num: 'invoice_no', party: 'customer_name', items: 'sale_return_items', retFk: 'sale_return_id', itemFk: 'sale_item_id', itemTable: 'sale_items' }
    : { perm: 'purchases:read', ret: 'purchase_returns', doc: 'purchases', fk: 'purchase_id', num: 'purchase_no', party: 'supplier_name', items: 'purchase_return_items', retFk: 'purchase_return_id', itemFk: 'purchase_item_id', itemTable: 'purchase_items' };

  r.get(`/${kind}`, requirePerm(cfg.perm), async (req, res) => {
    const p = pageParams(req.query, { sorts: { date: 'r.created_at', total: 'r.return_total', number: 'r.return_no' }, defaultSort: 'date', defaultDir: 'desc' });
    const params = []; const where = [];
    for (const t of tokens(req.query.q)) {
      params.push(`%${likeEscape(t)}%`);
      where.push(`(lower(r.return_no) LIKE $${params.length} OR lower(d.${cfg.num}) LIKE $${params.length} OR lower(d.${cfg.party}) LIKE $${params.length})`);
    }
    if (req.query.from) { params.push(String(req.query.from)); where.push(`r.return_date >= $${params.length}::date`); }
    if (req.query.to) { params.push(String(req.query.to)); where.push(`r.return_date <= $${params.length}::date`); }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (await query(`SELECT count(*)::int n FROM ${cfg.ret} r JOIN ${cfg.doc} d ON d.id = r.${cfg.fk} ${w}`, params)).rows[0].n;
    const { rows } = await query(
      `SELECT r.id, r.return_no, r.return_date, r.created_at, r.return_total, r.refund_amount, r.reason, r.${cfg.fk} AS doc_id, d.${cfg.num} AS doc_no, d.${cfg.party} AS party_name
         FROM ${cfg.ret} r JOIN ${cfg.doc} d ON d.id = r.${cfg.fk} ${w} ORDER BY ${p.orderBy} LIMIT ${p.pageSize} OFFSET ${p.offset}`, params);
    res.json(pageResult(rows, total, p));
  });

  r.get(`/${kind}/:id`, requirePerm(cfg.perm), async (req, res) => {
    const { rows: [ret] } = await query(`SELECT r.*, d.${cfg.num} AS doc_no, d.${cfg.party} AS party_name FROM ${cfg.ret} r JOIN ${cfg.doc} d ON d.id = r.${cfg.fk} WHERE r.id = $1`, [req.params.id]);
    if (!ret) throw Err.notFound('Return');
    const items = (await query(
      `SELECT ri.*, i.product_name, i.product_code, i.hsn_code, i.unit, i.gst_rate FROM ${cfg.items} ri JOIN ${cfg.itemTable} i ON i.id = ri.${cfg.itemFk}
        WHERE ri.${cfg.retFk} = $1 ORDER BY i.line_no`, [req.params.id])).rows;
    res.json({ ...ret, items });
  });
}
listRoute('sales');
listRoute('purchases');

r.get('/sales/:id/pdf', requirePerm('sales:read'), async (req, res) => {
  const { rows: [ret] } = await query('SELECT * FROM sale_returns WHERE id = $1', [req.params.id]);
  if (!ret) throw Err.notFound('Return');
  ret.items = (await query(
    `SELECT ri.*, i.product_name, i.product_code, i.hsn_code, i.unit, i.gst_rate FROM sale_return_items ri JOIN sale_items i ON i.id = ri.sale_item_id
      WHERE ri.sale_return_id = $1 ORDER BY i.line_no`, [ret.id])).rows;
  const sale = await getSaleDetail({ query }, ret.sale_id);
  const { rows: [shop] } = await query('SELECT * FROM shop_settings WHERE id = 1');
  const buf = await saleReturnPdf(ret, sale, shop, req.query.lang === 'mr' ? 'mr' : 'en');
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${ret.return_no.replace(/\//g, '-')}.pdf"`, 'Cache-Control': 'no-store' }).send(buf);
});

export default r;
