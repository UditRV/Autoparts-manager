import { computeDocument, toPaise, fromPaise, ALLOWED_GST_RATES } from '@apm/shared';
import { Err } from '../errors.js';
import { audit } from '../lib/audit.js';
import { nextDocNo } from '../lib/numbering.js';
import { lockProducts, moveStock, assertStock } from './stock.js';

const today = async (c) => (await c.query('SELECT current_date::text AS d')).rows[0].d;

function sumNeeds(items) {
  const needs = new Map();
  for (const i of items) needs.set(i.product_id, (needs.get(i.product_id) ?? 0) + i.qty);
  return needs;
}

function insertItemSql(table, fk) {
  return `INSERT INTO ${table} (${fk}, line_no, product_id, product_code, product_name, hsn_code, unit, qty, unit_price, discount_pct, gst_rate,
            gross, discount_amount, taxable_value, cgst, sgst, igst, tax_amount, line_total)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`;
}
const itemParams = (docId, n, p, i, unitPrice, gstRate, l) => [docId, n, p.id, p.product_code, p.name, p.hsn_code, p.unit, i.qty, unitPrice,
  i.discount_pct ?? 0, gstRate, fromPaise(l.gross), fromPaise(l.discount), fromPaise(l.taxable), fromPaise(l.cgst), fromPaise(l.sgst), fromPaise(l.igst), fromPaise(l.tax), fromPaise(l.total)];

// ------------------------------------------------------------------ SALES
export async function createSale(c, ctx, b) {
  const { rows: [shop] } = await c.query('SELECT * FROM shop_settings WHERE id = 1');
  const gst = b.doc_type === 'gst';
  if (gst && !shop.gstin) throw Err.invalid('SHOP_GSTIN_MISSING', 'Add your shop GSTIN in Settings to issue GST invoices, or create a non-GST bill.');

  let customer = null;
  if (b.customer_id) {
    customer = (await c.query('SELECT * FROM customers WHERE id = $1 FOR SHARE', [b.customer_id])).rows[0];
    if (!customer || !customer.active) throw Err.notFound('Customer');
  }
  const products = await lockProducts(c, b.items.map((i) => i.product_id));
  for (const i of b.items) {
    const p = products.get(i.product_id);
    if (!p) throw Err.notFound('Product');
    if (!p.active) throw Err.invalid('PRODUCT_INACTIVE', `${p.name} is archived and cannot be sold`);
  }
  assertStock(products, sumNeeds(b.items));

  const place = b.place_of_supply ?? customer?.state_code ?? shop.state_code;
  const inclusive = gst && (b.price_includes_tax ?? shop.default_price_inclusive);
  const prices = b.items.map((i) => i.unit_price ?? Number(products.get(i.product_id).selling_price));
  const { lines, totals } = computeDocument(
    b.items.map((i, k) => ({ qty: i.qty, unitPrice: prices[k], discountPct: i.discount_pct ?? 0, gstRate: Number(products.get(i.product_id).gst_rate) })),
    { gst, intraState: place === shop.state_code, priceIncludesTax: inclusive, roundOff: shop.round_off_enabled });
  if (totals.grand_total <= 0) throw Err.validation([{ path: 'items', code: 'invalid_total' }]);

  const received = b.amount_received === undefined ? totals.grand_total : toPaise(b.amount_received);
  if (received > totals.grand_total) throw Err.overpayment(fromPaise(totals.grand_total));
  if (received < totals.grand_total && !customer) throw Err.invalid('CUSTOMER_REQUIRED_FOR_CREDIT', 'Select a customer to sell on credit or part payment');

  const date = await today(c);
  const invoiceNo = await nextDocNo(c, gst ? 'sale_gst' : 'sale_non_gst', date, shop.invoice_prefix);
  const { rows: [sale] } = await c.query(
    `INSERT INTO sales (invoice_no, doc_type, customer_id, customer_name, customer_phone, customer_gstin, customer_address, invoice_date, place_of_supply,
        price_includes_tax, subtotal, discount_total, taxable_total, cgst_total, sgst_total, igst_total, round_off, grand_total, payment_method, amount_received, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING *`,
    [invoiceNo, b.doc_type, customer?.id ?? null, customer?.name ?? (b.customer_name || 'Walk-in Customer'), customer?.phone ?? b.customer_phone ?? '',
      customer?.gstin ?? b.customer_gstin ?? null, customer?.address ?? b.customer_address ?? '', date, place, inclusive,
      fromPaise(totals.subtotal), fromPaise(totals.discount), fromPaise(totals.taxable), fromPaise(totals.cgst), fromPaise(totals.sgst), fromPaise(totals.igst),
      fromPaise(totals.round_off), fromPaise(totals.grand_total), b.payment_method, fromPaise(received), b.notes ?? '', ctx.user.id]);

  for (let k = 0; k < b.items.length; k++) {
    const i = b.items[k]; const p = products.get(i.product_id);
    await c.query(insertItemSql('sale_items', 'sale_id'), itemParams(sale.id, k + 1, p, i, prices[k], gst ? Number(p.gst_rate) : 0, lines[k]));
  }
  for (const [pid, qty] of sumNeeds(b.items)) await moveStock(c, ctx, { productId: pid, delta: -qty, type: 'sale', refType: 'sale', refId: sale.id, note: invoiceNo });
  if (received > 0) {
    await c.query(
      `INSERT INTO payments (kind, sale_id, customer_id, amount, method, created_by) VALUES ('customer_receipt',$1,$2,$3,$4,$5)`,
      [sale.id, customer?.id ?? null, fromPaise(received), b.payment_method, ctx.user.id]);
  }
  await audit(c, ctx, 'sale_created', 'sale', sale.id, { invoice_no: invoiceNo, grand_total: sale.grand_total, received: fromPaise(received), items: b.items.length });
  return sale.id;
}

// --------------------------------------------------------------- PURCHASES
export async function createPurchase(c, ctx, b) {
  const { rows: [shop] } = await c.query('SELECT * FROM shop_settings WHERE id = 1');
  const supplier = (await c.query('SELECT * FROM suppliers WHERE id = $1 FOR SHARE', [b.supplier_id])).rows[0];
  if (!supplier || !supplier.active) throw Err.notFound('Supplier');
  const products = await lockProducts(c, b.items.map((i) => i.product_id));
  for (const i of b.items) {
    const p = products.get(i.product_id);
    if (!p) throw Err.notFound('Product');
    if (i.gst_rate !== undefined && !ALLOWED_GST_RATES.includes(i.gst_rate)) throw Err.validation([{ path: 'items.gst_rate', code: 'invalid' }]);
  }
  const gst = b.doc_type === 'gst';
  const place = b.place_of_supply ?? supplier.state_code ?? shop.state_code;
  const rates = b.items.map((i) => i.gst_rate ?? Number(products.get(i.product_id).gst_rate));
  const { lines, totals } = computeDocument(
    b.items.map((i, k) => ({ qty: i.qty, unitPrice: i.unit_price, discountPct: i.discount_pct ?? 0, gstRate: rates[k] })),
    { gst, intraState: place === shop.state_code, roundOff: shop.round_off_enabled });
  if (totals.grand_total <= 0) throw Err.validation([{ path: 'items', code: 'invalid_total' }]);
  const paid = b.amount_paid === undefined ? 0 : toPaise(b.amount_paid);
  if (paid > totals.grand_total) throw Err.overpayment(fromPaise(totals.grand_total));

  const date = b.invoice_date ?? await today(c);
  const purchaseNo = await nextDocNo(c, 'purchase', date, shop.invoice_prefix);
  const { rows: [pu] } = await c.query(
    `INSERT INTO purchases (purchase_no, supplier_id, supplier_name, supplier_gstin, supplier_invoice_no, invoice_date, place_of_supply, doc_type,
        subtotal, discount_total, taxable_total, cgst_total, sgst_total, igst_total, round_off, grand_total, payment_method, amount_paid, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING *`,
    [purchaseNo, supplier.id, supplier.name, supplier.gstin, b.supplier_invoice_no || null, date, place, b.doc_type,
      fromPaise(totals.subtotal), fromPaise(totals.discount), fromPaise(totals.taxable), fromPaise(totals.cgst), fromPaise(totals.sgst), fromPaise(totals.igst),
      fromPaise(totals.round_off), fromPaise(totals.grand_total), b.payment_method, fromPaise(paid), b.notes ?? '', ctx.user.id]);

  for (let k = 0; k < b.items.length; k++) {
    const i = b.items[k]; const p = products.get(i.product_id);
    await c.query(insertItemSql('purchase_items', 'purchase_id'), itemParams(pu.id, k + 1, p, i, i.unit_price, gst ? rates[k] : 0, lines[k]));
  }
  for (const [pid, qty] of sumNeeds(b.items)) await moveStock(c, ctx, { productId: pid, delta: qty, type: 'purchase', refType: 'purchase', refId: pu.id, note: purchaseNo });
  if (b.update_purchase_price) {
    // last net cost (after discount, excluding GST) becomes the product's purchase price
    for (let k = 0; k < b.items.length; k++) {
      const net = Math.round(lines[k].taxable / toQty(b.items[k].qty));
      await c.query('UPDATE products SET purchase_price = $2 WHERE id = $1', [b.items[k].product_id, fromPaise(net)]);
    }
  }
  if (paid > 0) {
    await c.query(`INSERT INTO payments (kind, purchase_id, supplier_id, amount, method, created_by) VALUES ('supplier_payment',$1,$2,$3,$4,$5)`,
      [pu.id, supplier.id, fromPaise(paid), b.payment_method, ctx.user.id]);
  }
  await audit(c, ctx, 'purchase_created', 'purchase', pu.id, { purchase_no: purchaseNo, supplier: supplier.name, supplier_invoice_no: b.supplier_invoice_no ?? null, grand_total: pu.grand_total, paid: fromPaise(paid) });
  return pu.id;
}
const toQty = (q) => Math.max(q, 0.001);

// ---------------------------------------------------------------- DETAILS
export async function getSaleDetail(db, id) {
  const { rows: [s] } = await db.query(
    `SELECT s.*, u.name AS created_by_name FROM sales s LEFT JOIN users u ON u.id = s.created_by WHERE s.id = $1`, [id]);
  if (!s) return null;
  const items = await db.query('SELECT * FROM sale_items WHERE sale_id = $1 ORDER BY line_no', [id]);
  const payments = await db.query('SELECT * FROM payments WHERE sale_id = $1 ORDER BY paid_at, id', [id]);
  const returns = await db.query(`SELECT r.*, (SELECT json_agg(ri ORDER BY si.line_no) FROM sale_return_items ri JOIN sale_items si ON si.id = ri.sale_item_id WHERE ri.sale_return_id = r.id) AS items
                FROM sale_returns r WHERE r.sale_id = $1 ORDER BY r.created_at`, [id]);
  return { ...s, items: items.rows, payments: payments.rows, returns: returns.rows };
}

export async function getPurchaseDetail(db, id) {
  const { rows: [s] } = await db.query(
    `SELECT p.*, u.name AS created_by_name FROM purchases p LEFT JOIN users u ON u.id = p.created_by WHERE p.id = $1`, [id]);
  if (!s) return null;
  const items = await db.query('SELECT * FROM purchase_items WHERE purchase_id = $1 ORDER BY line_no', [id]);
  const payments = await db.query('SELECT * FROM payments WHERE purchase_id = $1 ORDER BY paid_at, id', [id]);
  const returns = await db.query(`SELECT r.*, (SELECT json_agg(ri ORDER BY pi.line_no) FROM purchase_return_items ri JOIN purchase_items pi ON pi.id = ri.purchase_item_id WHERE ri.purchase_return_id = r.id) AS items
                FROM purchase_returns r WHERE r.purchase_id = $1 ORDER BY r.created_at`, [id]);
  return { ...s, items: items.rows, payments: payments.rows, returns: returns.rows };
}
