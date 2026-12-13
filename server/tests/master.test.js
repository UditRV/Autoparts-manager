import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { resetDb, asRole, query, closePool } from './helpers.js';

beforeEach(resetDb);
afterAll(closePool);

const P = (over = {}) => ({ name: 'Oil Filter', brand: 'Bosch', part_number: 'OF-100', gst_rate: 18, purchase_price: 100, selling_price: 150,
  vehicle_compatibility: 'Swift, Baleno, i20', hsn_code: '8421', reorder_level: 5, ...over });

describe('categories', () => {
  it('create, duplicate-name rejected, cannot delete while in use', async () => {
    const m = await asRole('manager');
    const c = await m.post('/api/categories', { name: 'Filters', name_mr: 'फिल्टर' });
    expect(c.status).toBe(201);
    expect((await m.post('/api/categories', { name: 'filters' })).status).toBe(409);
    await m.post('/api/products', P({ category_id: c.body.id }));
    const del = await m.delete(`/api/categories/${c.body.id}`);
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe('IN_USE');
  });
  it('billing staff cannot manage categories but can read them', async () => {
    const b = await asRole('billing');
    expect((await b.get('/api/categories')).status).toBe(200);
    expect((await b.post('/api/categories', { name: 'X' })).status).toBe(403);
  });
});

describe('products', () => {
  it('creates with auto code and opening stock written to the ledger', async () => {
    const m = await asRole('stock');
    const res = await m.post('/api/products', P({ opening_qty: 12 }));
    expect(res.status).toBe(201);
    expect(res.body.product_code).toBe('P-00001');
    expect(res.body.stock_qty).toBe(12);
    const led = await m.get(`/api/products/${res.body.id}/ledger`);
    expect(led.body.items).toHaveLength(1);
    expect(led.body.items[0]).toMatchObject({ movement_type: 'opening', qty_change: 12, qty_after: 12 });
    const second = await m.post('/api/products', P({ name: 'Air Filter' }));
    expect(second.body.product_code).toBe('P-00002');
  });

  it('rejects bad input with field-level codes', async () => {
    const m = await asRole('manager');
    const res = await m.post('/api/products', { name: '', gst_rate: 17, selling_price: -5, purchase_price: 'abc', hsn_code: '12AB' });
    expect(res.status).toBe(422);
    const byPath = Object.fromEntries(res.body.error.details.map((d) => [d.path, d.code]));
    expect(byPath.name).toBe('required');
    expect(byPath.gst_rate).toBe('invalid');
    expect(byPath.selling_price).toBeTruthy();
    expect(byPath.purchase_price).toBeTruthy();
    expect(byPath.hsn_code).toBe('invalid');
  });

  it('enforces unique product code and barcode (case-insensitive code, blank barcodes allowed)', async () => {
    const m = await asRole('manager');
    expect((await m.post('/api/products', P({ product_code: 'abc-1', barcode: '8901234567890' }))).status).toBe(201);
    const dupCode = await m.post('/api/products', P({ product_code: 'ABC-1', name: 'Other' }));
    expect(dupCode.status).toBe(409);
    expect(dupCode.body.error.details[0].path).toBe('product_code');
    const dupBar = await m.post('/api/products', P({ product_code: 'ABC-2', barcode: '8901234567890' }));
    expect(dupBar.status).toBe(409);
    expect(dupBar.body.error.details[0].path).toBe('barcode');
    expect((await m.post('/api/products', P({ product_code: 'ABC-3', barcode: '' }))).status).toBe(201);
    expect((await m.post('/api/products', P({ product_code: 'ABC-4', barcode: '' }))).status).toBe(201);
  });

  it('accepts current and legacy GST rates', async () => {
    const m = await asRole('manager');
    for (const gst_rate of [0, 5, 18, 40, 12, 28]) expect((await m.post('/api/products', P({ gst_rate }))).status).toBe(201);
  });

  it('searches by any field, multi-word AND, with pagination and sorting; handles LIKE wildcards literally', async () => {
    const m = await asRole('manager');
    await m.post('/api/products', P({ name: 'Brake Pad Front', brand: 'Brembo', part_number: 'BP-9', vehicle_compatibility: 'Bolero, Scorpio' }));
    await m.post('/api/products', P({ name: 'Oil Filter', brand: 'Bosch', part_number: 'OF-1', vehicle_compatibility: 'Swift' }));
    await m.post('/api/products', P({ name: '100% Synthetic Oil', brand: 'Castrol', part_number: 'SO-5', vehicle_compatibility: 'All' }));
    const q = async (s) => (await m.get(`/api/products?q=${encodeURIComponent(s)}`)).body;
    expect((await q('bolero')).total).toBe(1);
    expect((await q('bosch swift')).total).toBe(1);
    expect((await q('bosch bolero')).total).toBe(0);
    expect((await q('bp-9')).items[0].name).toBe('Brake Pad Front');
    expect((await q('100%')).total).toBe(1);
    expect((await q('%')).total).toBe(1); // literal percent, not "match everything"
    const page = (await m.get('/api/products?pageSize=2&page=2&sort=name&dir=asc')).body;
    expect(page.total).toBe(3);
    expect(page.items).toHaveLength(1);
    const desc = (await m.get('/api/products?sort=name&dir=desc')).body.items.map((x) => x.name);
    expect(desc).toEqual([...desc].sort((a, b) => b.toLowerCase().localeCompare(a.toLowerCase())));
  });

  it('does not cap results at 300 (original app bug): 350 products are all reachable', async () => {
    const m = await asRole('manager');
    await query(`INSERT INTO products (product_code, name, selling_price) SELECT 'C' || g, 'Part ' || g, 10 FROM generate_series(1, 350) g`);
    const all = await m.get('/api/products?pageSize=100&page=4');
    expect(all.body.total).toBe(350);
    expect(all.body.items).toHaveLength(50);
    expect((await m.get('/api/products?q=part%20350')).body.total).toBe(1);
  });

  it('low-stock and out-of-stock filters', async () => {
    const m = await asRole('manager');
    await m.post('/api/products', P({ name: 'A', opening_qty: 2, reorder_level: 5 }));
    await m.post('/api/products', P({ name: 'B', opening_qty: 50, reorder_level: 5 }));
    await m.post('/api/products', P({ name: 'C', opening_qty: 0, reorder_level: 5 }));
    expect((await m.get('/api/products?stock=low')).body.items.map((x) => x.name)).toEqual(['A']);
    expect((await m.get('/api/products?stock=out')).body.items.map((x) => x.name)).toEqual(['C']);
    expect((await m.get('/api/products?stock=alert')).body.total).toBe(2);
  });

  it('barcode / code lookup is exact and ignores archived products', async () => {
    const m = await asRole('manager');
    const p = (await m.post('/api/products', P({ product_code: 'ZX-1', barcode: '123456' }))).body;
    expect((await m.get('/api/products/lookup?code=123456')).body.id).toBe(p.id);
    expect((await m.get('/api/products/lookup?code=zx-1')).body.id).toBe(p.id);
    expect((await m.get('/api/products/lookup?code=1234')).status).toBe(404);
    await m.patch(`/api/products/${p.id}/active`, { active: false });
    expect((await m.get('/api/products/lookup?code=123456')).status).toBe(404);
    expect((await m.get('/api/products')).body.total).toBe(0);
    expect((await m.get('/api/products?active=all')).body.total).toBe(1);
  });

  it('billing staff never see purchase prices; stock staff do', async () => {
    const m = await asRole('manager');
    const p = (await m.post('/api/products', P())).body;
    const b = await asRole('billing');
    const s = await asRole('stock');
    expect('purchase_price' in (await b.get(`/api/products/${p.id}`)).body).toBe(false);
    expect('purchase_price' in (await b.get('/api/products')).body.items[0]).toBe(false);
    expect('purchase_price' in (await b.get('/api/products/search?q=oil')).body.items[0]).toBe(false);
    expect((await b.get('/api/products/export.csv')).text).not.toMatch(/purchase_price/);
    expect((await s.get(`/api/products/${p.id}`)).body.purchase_price).toBe(100);
  });

  it('updates are audited with before/after values; billing cannot edit', async () => {
    const m = await asRole('manager');
    const p = (await m.post('/api/products', P())).body;
    const upd = await m.put(`/api/products/${p.id}`, { ...P(), selling_price: 175 });
    expect(upd.status).toBe(200);
    expect(upd.body.selling_price).toBe(175);
    const { rows } = await query("SELECT details FROM audit_logs WHERE action='product_updated'");
    expect(rows[0].details.changed.selling_price).toEqual({ from: 150, to: 175 });
    const b = await asRole('billing');
    expect((await b.put(`/api/products/${p.id}`, P())).status).toBe(403);
  });

  it('CSV export neutralises spreadsheet formula injection', async () => {
    const m = await asRole('manager');
    await m.post('/api/products', P({ name: '=HYPERLINK("http://evil")', brand: 'A,B' }));
    const csv = (await m.get('/api/products/export.csv')).text;
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csv).toContain('"A,B"');
  });
});

describe('stock adjustments & ledger', () => {
  it('adjusts up and down, records ledger rows and audit; blocks negative stock', async () => {
    const m = await asRole('stock');
    const p = (await m.post('/api/products', P({ opening_qty: 5 }))).body;
    expect((await m.post('/api/stock/adjustments', { product_id: p.id, qty_change: 3, note: 'Found in rack' })).body.qty_after).toBe(8);
    expect((await m.post('/api/stock/adjustments', { product_id: p.id, qty_change: -2, note: 'Damaged' })).body.qty_after).toBe(6);
    const neg = await m.post('/api/stock/adjustments', { product_id: p.id, qty_change: -7, note: 'Oops' });
    expect(neg.status).toBe(409);
    expect(neg.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect((await m.post('/api/stock/adjustments', { product_id: p.id, qty_change: 0, note: 'x' })).status).toBe(422);
    expect((await m.post('/api/stock/adjustments', { product_id: p.id, qty_change: 1, note: '' })).status).toBe(422);
    const led = (await m.get('/api/stock/ledger?type=adjustment')).body;
    expect(led.total).toBe(2);
    expect(led.items.map((x) => x.qty_after)).toEqual([6, 8]);
    expect((await query("SELECT count(*)::int n FROM audit_logs WHERE action='stock_adjusted'")).rows[0].n).toBe(2);
    const b = await asRole('billing');
    expect((await b.post('/api/stock/adjustments', { product_id: p.id, qty_change: 1, note: 'x' })).status).toBe(403);
  });

  it('concurrent adjustments never drive stock below zero', async () => {
    const m = await asRole('stock');
    const p = (await m.post('/api/products', P({ opening_qty: 5 }))).body;
    const results = await Promise.all(Array.from({ length: 8 }, () => m.post('/api/stock/adjustments', { product_id: p.id, qty_change: -1, note: 'race' })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
    expect((await query('SELECT stock_qty FROM products WHERE id=$1', [p.id])).rows[0].stock_qty).toBe(0);
  });
});

describe('bulk import', () => {
  it('creates and updates by code, creates categories, all-or-nothing on errors', async () => {
    const m = await asRole('manager');
    const rows = [
      { product_code: 'IMP-1', name: 'Spark Plug', brand: 'NGK', category: 'Ignition', gst_rate: '18', purchase_price: '80', selling_price: '120', opening_qty: '10', unit: 'pcs' },
      { name: 'Wiper Blade', category: 'ignition', selling_price: '200' },
    ];
    const ok = await m.post('/api/products/import', { rows });
    expect(ok.status).toBe(201);
    expect(ok.body).toEqual({ created: 2, updated: 0 });
    expect((await query('SELECT count(*)::int n FROM categories')).rows[0].n).toBe(1);
    const again = await m.post('/api/products/import', { rows: [{ product_code: 'IMP-1', name: 'Spark Plug v2', selling_price: '130', opening_qty: '999' }] });
    expect(again.body).toEqual({ created: 0, updated: 1 });
    const p = (await query("SELECT name, selling_price, stock_qty FROM products WHERE product_code='IMP-1'")).rows[0];
    expect(p).toMatchObject({ name: 'Spark Plug v2', selling_price: 130, stock_qty: 10 }); // import never overwrites stock
    const bad = await m.post('/api/products/import', { rows: [{ name: 'Good One', selling_price: '5' }, { name: '', gst_rate: '17' }] });
    expect(bad.status).toBe(422);
    expect(bad.body.error.details.some((d) => d.row === 2)).toBe(true);
    expect((await query("SELECT count(*)::int n FROM products WHERE name='Good One'")).rows[0].n).toBe(0);
  });
});

describe('customers & suppliers', () => {
  it('customer CRUD, GSTIN validation, state derived from GSTIN, search & balances', async () => {
    const b = await asRole('billing');
    const bad = await b.post('/api/customers', { name: 'X', gstin: '27AAPFU0939F1ZX' });
    expect(bad.status).toBe(422);
    expect(bad.body.error.details[0].code).toBe('invalid_gstin');
    const c = await b.post('/api/customers', { name: 'Sharma Garage', phone: '9820012345', gstin: '27aapfu0939f1zv', opening_balance: 1500 });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ gstin: '27AAPFU0939F1ZV', state_code: '27' });
    const guj = await b.post('/api/customers', { name: 'Patel Motors', state_code: '24' });
    expect(guj.body.state_code).toBe('24');
    const list = (await b.get('/api/customers?q=sharma')).body;
    expect(list.total).toBe(1);
    expect(list.items[0].outstanding).toBe(1500);
    expect((await b.get('/api/customers?balance=due')).body.total).toBe(1);
    expect((await b.get('/api/customers?q=9820')).body.total).toBe(1);
    const st = await b.get(`/api/customers/${c.body.id}/statement`);
    expect(st.body.customer.outstanding).toBe(1500);
  });
  it('billing staff cannot touch suppliers; stock staff cannot touch customers', async () => {
    const b = await asRole('billing'); const s = await asRole('stock');
    expect((await b.get('/api/suppliers')).status).toBe(403);
    expect((await s.get('/api/customers')).status).toBe(403);
    const sup = await s.post('/api/suppliers', { name: 'Gupta Traders', contact_person: 'Gupta', phone: '9000000000' });
    expect(sup.status).toBe(201);
    expect((await s.post('/api/suppliers', { name: 'gupta traders' })).status).toBe(409);
  });
  it('only owner/manager may change an opening balance', async () => {
    const m = await asRole('manager'); const b = await asRole('billing');
    const c = (await m.post('/api/customers', { name: 'Ramesh', opening_balance: 100 })).body;
    expect((await b.put(`/api/customers/${c.id}`, { name: 'Ramesh', opening_balance: 0 })).status).toBe(403);
    expect((await b.put(`/api/customers/${c.id}`, { name: 'Ramesh K', opening_balance: 100 })).status).toBe(200);
    expect((await m.put(`/api/customers/${c.id}`, { name: 'Ramesh K', opening_balance: 250 })).status).toBe(200);
  });
});

describe('validation error codes (independent of the zod version)', () => {
  it('missing fields report "required", empty strings report "required", wrong types report "invalid"', async () => {
    const m = await asRole('manager');
    const res = await m.post('/api/products', { name: '', gst_rate: 18, purchase_price: 1 }); // selling_price missing
    const by = Object.fromEntries(res.body.error.details.map((d) => [d.path, d.code]));
    expect(by.name).toBe('required');
    expect(by.selling_price).toBe('required');
    const bad = await m.post('/api/products', { name: 'x', gst_rate: 18, purchase_price: 'abc', selling_price: 1 });
    expect(Object.fromEntries(bad.body.error.details.map((d) => [d.path, d.code])).purchase_price).toBe('invalid');
    const arr = await m.post('/api/categories', {}); // missing name
    expect(arr.body.error.details[0]).toMatchObject({ path: 'name', code: 'required' });
  });
});
