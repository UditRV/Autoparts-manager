import { Router } from 'express';
import { query } from '../db.js';
import { Err } from '../errors.js';
import { requirePerm } from '../middleware/auth.js';
import { can } from '@apm/shared';

const r = Router();

const range = async (req) => {
  const { rows: [d] } = await query("SELECT current_date::text AS today, date_trunc('month', current_date)::date::text AS month_start");
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const from = re.test(req.query.from ?? '') ? req.query.from : d.month_start;
  const to = re.test(req.query.to ?? '') ? req.query.to : d.today;
  if (from > to) throw Err.validation([{ path: 'from', code: 'invalid' }]);
  return { from, to };
};
const grp = (req) => (req.query.group === 'month' ? 'month' : 'day');

r.get('/dashboard', async (req, res) => {
  const role = req.user.role; const out = { role };
  const one = async (sql, p = []) => (await query(sql, p)).rows[0];
  out.today = (await one("SELECT current_date::text AS d")).d;
  if (can(role, 'sales:read')) {
    out.sales_today = await one("SELECT count(*)::int AS invoices, COALESCE(SUM(grand_total),0) AS total FROM sales WHERE invoice_date = current_date");
    out.sales_month = await one("SELECT count(*)::int AS invoices, COALESCE(SUM(grand_total),0) AS total FROM sales WHERE invoice_date >= date_trunc('month', current_date)");
    out.returns_today = (await one("SELECT COALESCE(SUM(return_total),0) AS total FROM sale_returns WHERE return_date = current_date")).total;
    out.collected_today = (await one("SELECT COALESCE(SUM(amount),0) AS total FROM payments WHERE kind='customer_receipt' AND paid_at >= current_date AND paid_at < current_date + 1")).total;
    out.receivables = (await one('SELECT COALESCE(SUM(outstanding),0) AS total, count(*) FILTER (WHERE outstanding > 0)::int AS parties FROM customer_balances WHERE outstanding > 0'));
    out.daily_sales = (await query(
      `SELECT to_char(d, 'YYYY-MM-DD') AS day, COALESCE(SUM(s.grand_total),0) AS total
         FROM generate_series(current_date - 13, current_date, '1 day') d LEFT JOIN sales s ON s.invoice_date = d::date GROUP BY d ORDER BY d`)).rows;
    out.recent_sales = (await query('SELECT id, invoice_no, customer_name, grand_total, payment_status, created_at FROM sales ORDER BY created_at DESC LIMIT 6')).rows;
    out.top_products = (await query(
      `SELECT si.product_name, si.product_code, SUM(si.qty) AS qty, SUM(si.line_total) AS revenue FROM sale_items si JOIN sales s ON s.id = si.sale_id
        WHERE s.invoice_date >= date_trunc('month', current_date) GROUP BY 1, 2 ORDER BY revenue DESC LIMIT 5`)).rows;
  }
  if (can(role, 'products:read')) {
    out.low_stock = await one('SELECT count(*) FILTER (WHERE stock_qty <= reorder_level AND stock_qty > 0)::int AS low, count(*) FILTER (WHERE stock_qty = 0)::int AS out FROM products WHERE active');
    out.low_stock_items = (await query('SELECT id, product_code, name, stock_qty, reorder_level, unit FROM products WHERE active AND stock_qty <= reorder_level ORDER BY stock_qty, lower(name) LIMIT 8')).rows;
  }
  if (can(role, 'purchases:read')) {
    out.purchases_month = await one("SELECT count(*)::int AS invoices, COALESCE(SUM(grand_total),0) AS total FROM purchases WHERE invoice_date >= date_trunc('month', current_date)");
    out.payables = (await one('SELECT COALESCE(SUM(outstanding),0) AS total, count(*) FILTER (WHERE outstanding > 0)::int AS parties FROM supplier_balances WHERE outstanding > 0'));
  }
  if (can(role, 'reports:stock')) out.stock_value = await one('SELECT COALESCE(SUM(stock_qty * purchase_price),0) AS cost, COALESCE(SUM(stock_qty * selling_price),0) AS retail FROM products WHERE active');
  res.json(out);
});

function periodRows(sales, returns) {
  const m = new Map();
  for (const s of sales) m.set(s.period, { period: s.period, invoices: s.invoices, taxable: s.taxable, tax: s.tax, total: s.total, returns: 0 });
  for (const x of returns) { const e = m.get(x.period) ?? { period: x.period, invoices: 0, taxable: 0, tax: 0, total: 0, returns: 0 }; e.returns = x.total; m.set(x.period, e); }
  const rows = [...m.values()].sort((a, b) => a.period.localeCompare(b.period)).map((e) => ({ ...e, net: Math.round((e.total - e.returns) * 100) / 100 }));
  const sum = (k) => Math.round(rows.reduce((a, e) => a + e[k], 0) * 100) / 100;
  return { rows, totals: { invoices: rows.reduce((a, e) => a + e.invoices, 0), taxable: sum('taxable'), tax: sum('tax'), total: sum('total'), returns: sum('returns'), net: sum('net') } };
}

r.get('/sales', requirePerm('reports:sales'), async (req, res) => {
  const { from, to } = await range(req); const g = grp(req);
  const sales = (await query(
    `SELECT to_char(date_trunc($3, invoice_date), 'YYYY-MM-DD') AS period, count(*)::int AS invoices, SUM(taxable_total) AS taxable, SUM(cgst_total + sgst_total + igst_total) AS tax, SUM(grand_total) AS total
       FROM sales WHERE invoice_date BETWEEN $1 AND $2 GROUP BY 1`, [from, to, g])).rows;
  const returns = (await query(
    `SELECT to_char(date_trunc($3, return_date), 'YYYY-MM-DD') AS period, SUM(return_total) AS total FROM sale_returns WHERE return_date BETWEEN $1 AND $2 GROUP BY 1`, [from, to, g])).rows;
  const methods = (await query(
    `SELECT method, SUM(amount) AS total FROM payments WHERE kind = 'customer_receipt' AND paid_at >= $1::date AND paid_at < $2::date + 1 GROUP BY method ORDER BY total DESC`, [from, to])).rows;
  const top = (await query(
    `SELECT si.product_name, si.product_code, SUM(si.qty) AS qty, SUM(si.line_total) AS revenue FROM sale_items si JOIN sales s ON s.id = si.sale_id
      WHERE s.invoice_date BETWEEN $1 AND $2 GROUP BY 1, 2 ORDER BY revenue DESC LIMIT 10`, [from, to])).rows;
  res.json({ from, to, group: g, ...periodRows(sales, returns), methods, top_products: top });
});

r.get('/purchases', requirePerm('reports:purchases'), async (req, res) => {
  const { from, to } = await range(req); const g = grp(req);
  const purchases = (await query(
    `SELECT to_char(date_trunc($3, invoice_date), 'YYYY-MM-DD') AS period, count(*)::int AS invoices, SUM(taxable_total) AS taxable, SUM(cgst_total + sgst_total + igst_total) AS tax, SUM(grand_total) AS total
       FROM purchases WHERE invoice_date BETWEEN $1 AND $2 GROUP BY 1`, [from, to, g])).rows;
  const returns = (await query(
    `SELECT to_char(date_trunc($3, return_date), 'YYYY-MM-DD') AS period, SUM(return_total) AS total FROM purchase_returns WHERE return_date BETWEEN $1 AND $2 GROUP BY 1`, [from, to, g])).rows;
  const suppliers = (await query(
    `SELECT supplier_name, count(*)::int AS invoices, SUM(grand_total) AS total FROM purchases WHERE invoice_date BETWEEN $1 AND $2 GROUP BY 1 ORDER BY total DESC LIMIT 10`, [from, to])).rows;
  res.json({ from, to, group: g, ...periodRows(purchases, returns), suppliers });
});

// GST summary: output tax (sales less credit notes) vs input tax (purchases less debit notes), by rate, plus HSN summary
r.get('/gst', async (req, res) => {
  if (!(can(req.user.role, 'reports:sales') && can(req.user.role, 'reports:purchases'))) throw Err.forbidden();
  const { from, to } = await range(req);
  const byRate = (table, items, dateCol, extra = '') => query(
    `SELECT i.gst_rate AS rate, SUM(i.taxable_value) AS taxable, SUM(i.cgst) AS cgst, SUM(i.sgst) AS sgst, SUM(i.igst) AS igst
       FROM ${items} i JOIN ${table} d ON d.id = i.${table === 'sales' ? 'sale_id' : 'purchase_id'}
      WHERE d.doc_type = 'gst' AND d.${dateCol} BETWEEN $1 AND $2 ${extra} GROUP BY i.gst_rate ORDER BY i.gst_rate`, [from, to]).then((x) => x.rows);
  const noteByRate = (retItems, itemTable, retTable, docTable, fk, itemFk) => query(
    `SELECT it.gst_rate AS rate, SUM(ri.taxable_value) AS taxable, SUM(ri.cgst) AS cgst, SUM(ri.sgst) AS sgst, SUM(ri.igst) AS igst
       FROM ${retItems} ri JOIN ${itemTable} it ON it.id = ri.${itemFk} JOIN ${retTable} r ON r.id = ri.${retTable === 'sale_returns' ? 'sale_return_id' : 'purchase_return_id'}
       JOIN ${docTable} d ON d.id = r.${fk} WHERE d.doc_type = 'gst' AND r.return_date BETWEEN $1 AND $2 GROUP BY it.gst_rate ORDER BY it.gst_rate`, [from, to]).then((x) => x.rows);
  const output = await byRate('sales', 'sale_items', 'invoice_date');
  const credit_notes = await noteByRate('sale_return_items', 'sale_items', 'sale_returns', 'sales', 'sale_id', 'sale_item_id');
  const input = await byRate('purchases', 'purchase_items', 'invoice_date');
  const debit_notes = await noteByRate('purchase_return_items', 'purchase_items', 'purchase_returns', 'purchases', 'purchase_id', 'purchase_item_id');
  const hsn = (await query(
    `SELECT i.hsn_code AS hsn, i.gst_rate AS rate, SUM(i.qty) AS qty, SUM(i.taxable_value) AS taxable, SUM(i.cgst + i.sgst + i.igst) AS tax
       FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.doc_type = 'gst' AND s.invoice_date BETWEEN $1 AND $2 GROUP BY 1, 2 ORDER BY 1, 2`, [from, to])).rows;
  const tax = (rows) => Math.round(rows.reduce((a, x) => a + x.cgst + x.sgst + x.igst, 0) * 100) / 100;
  const out_tax = Math.round((tax(output) - tax(credit_notes)) * 100) / 100;
  const in_tax = Math.round((tax(input) - tax(debit_notes)) * 100) / 100;
  res.json({ from, to, output, credit_notes, input, debit_notes, hsn, totals: { output_tax: out_tax, input_tax: in_tax, net_payable: Math.round((out_tax - in_tax) * 100) / 100 } });
});

r.get('/stock', requirePerm('reports:stock'), async (_req, res) => {
  const by_category = (await query(
    `SELECT COALESCE(c.name, '—') AS category, COALESCE(c.name_mr, '') AS category_mr, count(*)::int AS products, SUM(p.stock_qty) AS qty,
            SUM(p.stock_qty * p.purchase_price) AS cost, SUM(p.stock_qty * p.selling_price) AS retail
       FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.active GROUP BY c.id, c.name, c.name_mr ORDER BY cost DESC`)).rows;
  const reorder = (await query(
    `SELECT id, product_code, name, brand, stock_qty, reorder_level, unit, rack_location FROM products WHERE active AND stock_qty <= reorder_level ORDER BY stock_qty, lower(name)`)).rows;
  const sum = (k) => Math.round(by_category.reduce((a, x) => a + x[k], 0) * 100) / 100;
  res.json({ by_category, reorder, totals: { products: by_category.reduce((a, x) => a + x.products, 0), cost: sum('cost'), retail: sum('retail') } });
});

r.get('/outstanding', async (req, res) => {
  const out = {};
  if (can(req.user.role, 'reports:sales')) {
    out.customers = (await query(
      `SELECT c.id, c.name, c.phone, b.outstanding, (SELECT min(invoice_date) FROM sales s WHERE s.customer_id = c.id AND s.balance_due > 0) AS oldest_due
         FROM customers c JOIN customer_balances b ON b.customer_id = c.id WHERE b.outstanding > 0 ORDER BY b.outstanding DESC`)).rows;
  }
  if (can(req.user.role, 'reports:purchases')) {
    out.suppliers = (await query(
      `SELECT s.id, s.name, s.phone, b.outstanding, (SELECT min(invoice_date) FROM purchases p WHERE p.supplier_id = s.id AND p.balance_due > 0) AS oldest_due
         FROM suppliers s JOIN supplier_balances b ON b.supplier_id = s.id WHERE b.outstanding > 0 ORDER BY b.outstanding DESC`)).rows;
  }
  if (!out.customers && !out.suppliers) throw Err.forbidden();
  res.json(out);
});

export default r;
