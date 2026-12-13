import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import fs from 'node:fs';
import { resetDb, asRole, query, closePool, PASSWORD } from './helpers.js';
import { seedReference, seedDemo } from '../src/scripts/seed.js';

afterAll(closePool);

let mgr; let bill; let stk; let owner; let p1; let cust; let supp;
async function base() {
  await resetDb();
  await query("UPDATE shop_settings SET gstin='27AAPFU0939F1ZV'");
  owner = await asRole('owner'); mgr = await asRole('manager'); bill = await asRole('billing'); stk = await asRole('stock');
  p1 = (await mgr.post('/api/products', { name: 'Oil Filter', product_code: 'OF1', gst_rate: 18, purchase_price: 60, selling_price: 100, opening_qty: 0, hsn_code: '8421', reorder_level: 3 })).body;
  cust = (await mgr.post('/api/customers', { name: 'Sharma Garage', phone: '9820012345' })).body;
  supp = (await mgr.post('/api/suppliers', { name: 'Gupta Traders' })).body;
}
const buy = (qty = 10, price = 70, n = 'S1') => mgr.post('/api/purchases', { supplier_id: supp.id, supplier_invoice_no: n, items: [{ product_id: p1.id, qty, unit_price: price }], payment_method: 'bank', amount_paid: 0 });
const sell = (qty, over = {}) => bill.post('/api/sales', { customer_id: cust.id, items: [{ product_id: p1.id, qty }], amount_received: 0, ...over });

describe('reports', () => {
  beforeEach(base);

  it('sales report nets credit notes; GST summary = output tax - input tax (hand-computed)', async () => {
    await buy(10, 70); // taxable 700, tax 126
    const s = (await sell(2)).body; // taxable 200, tax 36, total 236
    await bill.post(`/api/sales/${s.id}/returns`, { items: [{ item_id: s.items[0].id, qty: 1 }] }); // credit note taxable 100 tax 18
    const sales = (await mgr.get('/api/reports/sales')).body;
    expect(sales.totals).toMatchObject({ invoices: 1, taxable: 200, tax: 36, total: 236, returns: 118, net: 118 });
    const gst = (await mgr.get('/api/reports/gst')).body;
    expect(gst.output).toEqual([{ rate: 18, taxable: 200, cgst: 18, sgst: 18, igst: 0 }]);
    expect(gst.credit_notes).toEqual([{ rate: 18, taxable: 100, cgst: 9, sgst: 9, igst: 0 }]);
    expect(gst.input).toEqual([{ rate: 18, taxable: 700, cgst: 63, sgst: 63, igst: 0 }]);
    expect(gst.totals).toEqual({ output_tax: 18, input_tax: 126, net_payable: -108 });
    expect(gst.hsn[0]).toMatchObject({ hsn: '8421', rate: 18, qty: 2, taxable: 200 });
  });

  it('date ranges and monthly grouping work; invalid range rejected', async () => {
    await buy(10); await sell(1);
    expect((await mgr.get('/api/reports/sales?from=2000-01-01&to=2000-12-31')).body.totals.invoices).toBe(0);
    const m = (await mgr.get('/api/reports/sales?group=month')).body;
    expect(m.rows).toHaveLength(1);
    expect(m.rows[0].period).toMatch(/-01$/);
    expect((await mgr.get('/api/reports/sales?from=2026-12-31&to=2026-01-01')).status).toBe(422);
  });

  it('payment-method breakdown and top products', async () => {
    await buy(10);
    await sell(2, { amount_received: undefined, payment_method: 'upi' });
    await sell(1, { amount_received: undefined, payment_method: 'cash' });
    const r = (await mgr.get('/api/reports/sales')).body;
    expect(Object.fromEntries(r.methods.map((x) => [x.method, x.total]))).toEqual({ upi: 236, cash: 118 });
    expect(r.top_products[0]).toMatchObject({ product_code: 'OF1', qty: 3 });
  });

  it('stock valuation and reorder list', async () => {
    await buy(2);
    const r = (await stk.get('/api/reports/stock')).body;
    expect(r.totals).toMatchObject({ products: 1, cost: 140, retail: 200 }); // purchase_price updated to 70 by the purchase
    expect(r.reorder.map((x) => x.product_code)).toEqual(['OF1']); // 2 <= reorder level 3
    expect((await bill.get('/api/reports/stock')).status).toBe(403);
  });

  it('outstanding balances for customers and suppliers, role-filtered', async () => {
    await buy(10); await sell(5);
    const m = (await mgr.get('/api/reports/outstanding')).body;
    expect(m.customers[0]).toMatchObject({ name: 'Sharma Garage', outstanding: 590 });
    expect(m.suppliers[0]).toMatchObject({ name: 'Gupta Traders', outstanding: 826 });
    expect(Object.keys((await bill.get('/api/reports/outstanding')).body)).toEqual(['customers']);
    expect(Object.keys((await stk.get('/api/reports/outstanding')).body)).toEqual(['suppliers']);
  });

  it('dashboard shows each role only what it may see', async () => {
    await buy(10); await sell(1);
    const b = (await bill.get('/api/reports/dashboard')).body;
    expect(b.sales_today.invoices).toBe(1);
    expect(b.payables).toBeUndefined(); expect(b.stock_value).toBeUndefined();
    const s = (await stk.get('/api/reports/dashboard')).body;
    expect(s.sales_today).toBeUndefined(); expect(s.payables.total).toBe(826); expect(s.stock_value.cost).toBe(630);
    const o = (await owner.get('/api/reports/dashboard')).body;
    expect(o.receivables.total).toBe(118);
    expect(o.daily_sales).toHaveLength(14);
  });

  it('"today" follows the shop timezone (IST), not the server clock', async () => {
    const { rows: [r] } = await query("SELECT current_date::text AS d, (now() AT TIME ZONE 'Asia/Kolkata')::date::text AS ist");
    expect(r.d).toBe(r.ist);
  });
});

describe('PDF documents', () => {
  beforeEach(base);
  it('serves invoice PDFs in English and Marathi, and credit notes', async () => {
    await buy(10);
    await query("UPDATE shop_settings SET shop_name_mr='श्री ऑटो पार्ट्स'");
    const s = (await sell(2, { amount_received: undefined })).body;
    for (const lang of ['en', 'mr']) {
      const res = await bill.agent.get(`/api/sales/${s.id}/pdf?lang=${lang}`).set('x-csrf-token', bill.csrf).buffer(true).parse((r, cb) => { const d = []; r.on('data', (c) => d.push(c)); r.on('end', () => cb(null, Buffer.concat(d))); });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/application\/pdf/);
      expect(res.body.subarray(0, 5).toString()).toBe('%PDF-');
      expect(res.body.length).toBeGreaterThan(5000);
    }
    const rt = (await bill.post(`/api/sales/${s.id}/returns`, { items: [{ item_id: s.items[0].id, qty: 1 }] })).body;
    const cn = await bill.agent.get(`/api/returns/sales/${rt.returns[0].id}/pdf?lang=mr`).set('x-csrf-token', bill.csrf).buffer(true).parse((r, cb) => { const d = []; r.on('data', (c) => d.push(c)); r.on('end', () => cb(null, Buffer.concat(d))); });
    expect(cn.status).toBe(200);
    expect(cn.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await stk.get(`/api/sales/${s.id}/pdf`)).status).toBe(403);
    expect((await bill.get('/api/sales/00000000-0000-0000-0000-000000000000/pdf')).status).toBe(404);
  });
});

describe('backup & restore', () => {
  beforeEach(base);
  const snapshot = async () => ({
    counts: Object.fromEntries(await Promise.all(['products', 'sales', 'sale_items', 'payments', 'stock_movements', 'purchases', 'sale_returns', 'audit_logs'].map(async (t) => [t, (await query(`SELECT count(*)::int n FROM ${t}`)).rows[0].n]))),
    stock: (await query('SELECT stock_qty FROM products WHERE id=$1', [p1.id])).rows[0].stock_qty,
    outstanding: (await query('SELECT outstanding FROM customer_balances WHERE customer_id=$1', [cust.id])).rows[0].outstanding,
    sales: (await query('SELECT invoice_no, balance_due, payment_status FROM sales ORDER BY invoice_no')).rows,
  });

  it('only the owner can export or restore', async () => {
    expect((await mgr.get('/api/backup/export')).status).toBe(403);
    expect((await mgr.post('/api/backup/restore?confirm=RESTORE', {})).status).toBe(403);
    expect((await bill.get('/api/backup/export')).status).toBe(403);
  });

  it('round trip: export, change things, restore => exactly the exported state (incl. computed balances)', async () => {
    await buy(10);
    const s = (await sell(4, { amount_received: 100 })).body;
    await bill.post(`/api/sales/${s.id}/returns`, { items: [{ item_id: s.items[0].id, qty: 1 }] });
    const before = await snapshot();
    const exp = await owner.get('/api/backup/export');
    expect(exp.status).toBe(200);
    expect(exp.headers['content-disposition']).toMatch(/autoparts-backup-\d+\.json/);
    const backup = JSON.parse(exp.text);
    expect(backup).toMatchObject({ format: 'autoparts-backup', version: 1 });
    expect(Object.keys(backup.tables)).not.toContain('sessions');

    await sell(2); // later changes that must disappear
    await mgr.post('/api/products', { name: 'New thing', gst_rate: 18, purchase_price: 1, selling_price: 2 });
    expect((await snapshot()).counts.sales).toBe(before.counts.sales + 1);

    const res = await owner.agent.post('/api/backup/restore?confirm=RESTORE').set('x-csrf-token', owner.csrf).send(backup);
    expect(res.status).toBe(200);
    expect(res.body.safety_copy).toMatch(/^pre-restore-.*\.json$/);
    const after = await snapshot();
    expect(after.stock).toBe(before.stock);
    expect(after.outstanding).toBe(before.outstanding);
    expect(after.sales).toEqual(before.sales);
    expect(after.counts).toEqual({ ...before.counts, audit_logs: before.counts.audit_logs + 1 }); // + the restore entry itself
    expect((await query("SELECT count(*)::int n FROM products WHERE name='New thing'")).rows[0].n).toBe(0);

    // sessions ended, but credentials (restored) still work and numbering continues without reuse
    expect((await owner.get('/api/auth/me')).status).toBe(401);
    const again = await (await import('./helpers.js')).loginAs(owner.user);
    expect((await again.get('/api/products')).status).toBe(200);
    const next = (await again.post('/api/sales', { items: [{ product_id: p1.id, qty: 1 }] })).body;
    expect(Number(next.invoice_no.split('/')[2])).toBe(2);
    expect(fs.existsSync(`./tests/.backups/${res.body.safety_copy}`)).toBe(true);
  });

  it('refuses unsafe restores and changes nothing', async () => {
    await buy(10);
    const backup = JSON.parse((await owner.get('/api/backup/export')).text);
    const before = await snapshot();
    const send = (b, confirm = 'RESTORE') => owner.agent.post(`/api/backup/restore?confirm=${confirm}`).set('x-csrf-token', owner.csrf).send(b);
    expect((await send(backup, 'yes')).status).toBe(400);
    expect((await send({ hello: 'world' })).body.error.code).toBe('BACKUP_INVALID');
    expect((await send({ ...backup, schema: '9999_future.sql' })).body.error.code).toBe('BACKUP_SCHEMA_MISMATCH');
    const noOwner = { ...backup, tables: { ...backup.tables, users: backup.tables.users.filter((u) => u.role !== 'owner') } };
    expect((await send(noOwner)).body.error.code).toBe('BACKUP_NO_OWNER');
    const missing = { ...backup, tables: { ...backup.tables, products: undefined } };
    expect((await send(missing)).body.error.code).toBe('BACKUP_INVALID');
    expect(await snapshot()).toEqual(before);
    expect((await owner.get('/api/auth/me')).status).toBe(200); // still signed in: nothing was touched
  });

  it('a corrupt row rolls the whole restore back', async () => {
    await buy(10);
    const backup = JSON.parse((await owner.get('/api/backup/export')).text);
    backup.tables.sale_items.push({ id: '11111111-1111-1111-1111-111111111111', sale_id: '22222222-2222-2222-2222-222222222222', line_no: 1, product_id: p1.id, product_code: 'x', product_name: 'x', qty: 1, unit_price: 1, gross: 1, taxable_value: 1, line_total: 1 });
    const before = await snapshot();
    const res = await owner.agent.post('/api/backup/restore?confirm=RESTORE').set('x-csrf-token', owner.csrf).send(backup);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await snapshot()).toEqual(before);
  });
});

describe('seed', () => {
  beforeEach(resetDb);
  it('reference and demo seeding are idempotent', async () => {
    const first = await seedReference();
    expect(first).toBeGreaterThan(5);
    expect(await seedReference()).toBe(0);
    expect(await seedDemo()).toBe(4);
    expect(await seedDemo()).toBe(0);
    const { rows } = await query("SELECT p.stock_qty, COALESCE(SUM(m.qty_change),0) AS led FROM products p LEFT JOIN stock_movements m ON m.product_id=p.id GROUP BY p.id");
    for (const r of rows) expect(r.stock_qty).toBe(Number(r.led));
    expect((await query("SELECT count(*)::int n FROM categories WHERE name_mr <> ''")).rows[0].n).toBe(first);
  });
});
