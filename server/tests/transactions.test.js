import { describe, it, expect, beforeEach, afterEach, afterAll } from 'vitest';
import { resetDb, asRole, query, closePool } from './helpers.js';

afterAll(closePool);

let mgr; let bill; let stk;
let p1; let p2; let cust; let supp;

async function base({ gstin = true, stock1 = 10, stock2 = 5 } = {}) {
  await resetDb();
  await query('UPDATE shop_settings SET gstin = $1', [gstin ? '27AAPFU0939F1ZV' : null]);
  mgr = await asRole('manager'); bill = await asRole('billing'); stk = await asRole('stock');
  const mk = async (b) => (await mgr.post('/api/products', b)).body;
  p1 = await mk({ name: 'Oil Filter', product_code: 'OF1', gst_rate: 18, purchase_price: 60, selling_price: 100, opening_qty: stock1, hsn_code: '8421' });
  p2 = await mk({ name: 'Coolant 1L', product_code: 'CL1', gst_rate: 5, purchase_price: 30, selling_price: 50, opening_qty: stock2, unit: 'litre' });
  cust = (await mgr.post('/api/customers', { name: 'Sharma Garage', phone: '9820012345', state_code: '27' })).body;
  supp = (await mgr.post('/api/suppliers', { name: 'Gupta Traders', state_code: '27' })).body;
}

// Bookkeeping must always reconcile, whatever the test did.
async function expectConsistent() {
  const stock = (await query(`SELECT p.product_code, p.stock_qty, COALESCE(SUM(m.qty_change),0) AS ledger FROM products p LEFT JOIN stock_movements m ON m.product_id = p.id GROUP BY p.id`)).rows;
  for (const r of stock) expect(Number(r.stock_qty), `stock vs ledger for ${r.product_code}`).toBeCloseTo(Number(r.ledger), 6);
  const sales = (await query(`SELECT s.invoice_no, s.amount_received, s.refunded_total, s.return_total,
      COALESCE((SELECT SUM(amount) FROM payments WHERE sale_id = s.id AND kind='customer_receipt'),0) AS rec,
      COALESCE((SELECT SUM(amount) FROM payments WHERE sale_id = s.id AND kind='customer_refund'),0) AS ref,
      COALESCE((SELECT SUM(return_total) FROM sale_returns WHERE sale_id = s.id),0) AS rets FROM sales s`)).rows;
  for (const s of sales) {
    expect(s.amount_received, s.invoice_no).toBeCloseTo(Number(s.rec), 6);
    expect(s.refunded_total, s.invoice_no).toBeCloseTo(Number(s.ref), 6);
    expect(s.return_total, s.invoice_no).toBeCloseTo(Number(s.rets), 6);
  }
  const purchases = (await query(`SELECT p.purchase_no, p.amount_paid, p.refund_received, p.return_total,
      COALESCE((SELECT SUM(amount) FROM payments WHERE purchase_id = p.id AND kind='supplier_payment'),0) AS pd,
      COALESCE((SELECT SUM(amount) FROM payments WHERE purchase_id = p.id AND kind='supplier_refund'),0) AS rf,
      COALESCE((SELECT SUM(return_total) FROM purchase_returns WHERE purchase_id = p.id),0) AS rets FROM purchases p`)).rows;
  for (const p of purchases) {
    expect(p.amount_paid, p.purchase_no).toBeCloseTo(Number(p.pd), 6);
    expect(p.refund_received, p.purchase_no).toBeCloseTo(Number(p.rf), 6);
    expect(p.return_total, p.purchase_no).toBeCloseTo(Number(p.rets), 6);
  }
  const items = (await query(`SELECT si.id, si.returned_qty, COALESCE((SELECT SUM(qty) FROM sale_return_items WHERE sale_item_id = si.id),0) AS q FROM sale_items si`)).rows;
  for (const i of items) expect(Number(i.returned_qty)).toBeCloseTo(Number(i.q), 6);
}
afterEach(expectConsistent);

const sale = (c, over = {}) => c.post('/api/sales', { items: [{ product_id: p1.id, qty: 1 }], payment_method: 'cash', ...over });
const stockOf = async (id) => Number((await query('SELECT stock_qty FROM products WHERE id=$1', [id])).rows[0].stock_qty);

describe('creating sales', () => {
  beforeEach(() => base());

  it('GST intra-state: exact CGST/SGST, discount, round-off, number, stock, payment, audit', async () => {
    const res = await sale(bill, { items: [{ product_id: p1.id, qty: 2, discount_pct: 10 }] });
    expect(res.status).toBe(201);
    const s = res.body;
    expect(s.invoice_no).toMatch(/^AP\/\d\d-\d\d\/00001$/);
    expect(s.invoice_no.length).toBeLessThanOrEqual(16);
    expect(s).toMatchObject({ subtotal: 200, discount_total: 20, taxable_total: 180, cgst_total: 16.2, sgst_total: 16.2, igst_total: 0, round_off: -0.4, grand_total: 212, amount_received: 212, balance_due: 0, payment_status: 'paid', customer_name: 'Walk-in Customer' });
    expect(s.items[0]).toMatchObject({ qty: 2, taxable_value: 180, cgst: 16.2, sgst: 16.2, gst_rate: 18, product_code: 'OF1', hsn_code: '8421' });
    expect(await stockOf(p1.id)).toBe(8);
    expect(s.payments).toHaveLength(1);
    expect((await query("SELECT count(*)::int n FROM audit_logs WHERE action='sale_created'")).rows[0].n).toBe(1);
    const led = (await query("SELECT qty_change, movement_type FROM stock_movements WHERE movement_type='sale'")).rows;
    expect(led).toEqual([{ qty_change: -2, movement_type: 'sale' }]);
  });

  it('inter-state sale uses IGST only', async () => {
    const guj = (await mgr.post('/api/customers', { name: 'Patel Motors', state_code: '24' })).body;
    const s = (await sale(bill, { customer_id: guj.id })).body;
    expect(s).toMatchObject({ cgst_total: 0, sgst_total: 0, igst_total: 18, grand_total: 118, place_of_supply: '24' });
  });

  it('place of supply can be set explicitly for walk-in customers', async () => {
    const s = (await sale(bill, { place_of_supply: '29' })).body;
    expect(s.igst_total).toBe(18);
  });

  it('non-GST bill: no tax and its own number series', async () => {
    const s = (await sale(bill, { doc_type: 'non_gst', items: [{ product_id: p1.id, qty: 1 }] })).body;
    expect(s).toMatchObject({ taxable_total: 100, cgst_total: 0, igst_total: 0, grand_total: 100 });
    expect(s.invoice_no).toMatch(/^APB\/\d\d-\d\d\/00001$/);
    const g = (await sale(bill)).body;
    expect(g.invoice_no).toMatch(/^AP\/\d\d-\d\d\/00001$/);
  });

  it('tax-inclusive pricing: the customer pays exactly the entered price', async () => {
    const s = (await sale(bill, { price_includes_tax: true, items: [{ product_id: p1.id, qty: 3, unit_price: 99 }] })).body;
    expect(s.grand_total).toBe(297);
    expect(s.taxable_total + s.cgst_total + s.sgst_total).toBeCloseTo(297, 2);
    expect(s.price_includes_tax).toBe(true);
  });

  it('price can be overridden per line, but the GST rate always comes from the product', async () => {
    const s = (await sale(bill, { items: [{ product_id: p1.id, qty: 1, unit_price: 80, gst_rate: 0 }] })).body;
    expect(s.items[0]).toMatchObject({ unit_price: 80, gst_rate: 18, taxable_value: 80 });
  });

  it('insufficient stock: 409 with details, nothing written, invoice number NOT consumed', async () => {
    const bad = await sale(bill, { items: [{ product_id: p1.id, qty: 11 }] });
    expect(bad.status).toBe(409);
    expect(bad.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(bad.body.error.details[0]).toMatchObject({ product_code: 'OF1', available: 10, requested: 11 });
    expect((await query('SELECT count(*)::int n FROM sales')).rows[0].n).toBe(0);
    expect(await stockOf(p1.id)).toBe(10);
    const ok = await sale(bill);
    expect(ok.body.invoice_no).toMatch(/\/00001$/);
  });

  it('the same product on two lines is checked against stock together', async () => {
    const bad = await sale(bill, { items: [{ product_id: p1.id, qty: 6 }, { product_id: p1.id, qty: 6 }] });
    expect(bad.status).toBe(409);
  });

  it('credit sales need a customer; part payment and credit leave a balance', async () => {
    const noCust = await sale(bill, { amount_received: 0 });
    expect(noCust.status).toBe(409);
    expect(noCust.body.error.code).toBe('CUSTOMER_REQUIRED_FOR_CREDIT');
    const credit = (await sale(bill, { customer_id: cust.id, amount_received: 0 })).body;
    expect(credit).toMatchObject({ balance_due: 118, payment_status: 'credit', amount_received: 0 });
    expect(credit.payments).toHaveLength(0);
    const part = (await sale(bill, { customer_id: cust.id, amount_received: 50 })).body;
    expect(part).toMatchObject({ balance_due: 68, payment_status: 'partial' });
    expect((await bill.get('/api/customers?balance=due')).body.items[0].outstanding).toBe(186);
  });

  it('rejects overpayment, GST invoice without shop GSTIN, archived products, zero totals, bad decimals', async () => {
    const over = await sale(bill, { amount_received: 500 });
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('OVERPAYMENT');
    await mgr.patch(`/api/products/${p2.id}/active`, { active: false });
    expect((await sale(bill, { items: [{ product_id: p2.id, qty: 1 }] })).body.error.code).toBe('PRODUCT_INACTIVE');
    expect((await sale(bill, { items: [{ product_id: p1.id, qty: 1, unit_price: 0 }] })).body.error.details[0].code).toBe('invalid_total');
    expect((await sale(bill, { items: [{ product_id: p1.id, qty: 1.2345 }] })).status).toBe(422);
    expect((await sale(bill, { items: [{ product_id: p1.id, qty: 0 }] })).status).toBe(422);
    expect((await sale(bill, { items: [] })).status).toBe(422);
    await query('UPDATE shop_settings SET gstin = NULL');
    const noGstin = await sale(bill);
    expect(noGstin.body.error.code).toBe('SHOP_GSTIN_MISSING');
    expect((await sale(bill, { doc_type: 'non_gst' })).status).toBe(201);
  });

  it('permissions: stock staff cannot bill; billing cannot see purchases', async () => {
    expect((await sale(stk)).status).toBe(403);
    expect((await bill.get('/api/purchases')).status).toBe(403);
    expect((await sale(mgr)).status).toBe(201);
  });

  it('round-off can be turned off', async () => {
    await query('UPDATE shop_settings SET round_off_enabled = false');
    const s = (await sale(bill, { items: [{ product_id: p1.id, qty: 2, discount_pct: 10 }] })).body;
    expect(s).toMatchObject({ round_off: 0, grand_total: 212.4 });
  });
});

describe('idempotency & concurrency', () => {
  beforeEach(() => base());

  it('a repeated request with the same Idempotency-Key creates ONE sale and returns the same invoice', async () => {
    const body = { items: [{ product_id: p1.id, qty: 1 }] };
    const a = await bill.withKey('key-aaaa-0001').post('/api/sales', body);
    const b = await bill.withKey('key-aaaa-0001').post('/api/sales', body);
    expect(a.status).toBe(201); expect(b.status).toBe(201);
    expect(b.body.id).toBe(a.body.id);
    expect((await query('SELECT count(*)::int n FROM sales')).rows[0].n).toBe(1);
    expect(await stockOf(p1.id)).toBe(9);
  });

  it('simultaneous duplicates (double-click) still create one sale', async () => {
    const body = { items: [{ product_id: p1.id, qty: 1 }] };
    const rs = await Promise.all(Array.from({ length: 5 }, () => bill.withKey('key-dbl-0002').post('/api/sales', body)));
    expect(new Set(rs.map((r) => r.body.id)).size).toBe(1);
    expect((await query('SELECT count(*)::int n FROM sales')).rows[0].n).toBe(1);
    expect(await stockOf(p1.id)).toBe(9);
  });

  it('two billers selling the last units at once: exactly one wins, stock never negative', async () => {
    await mgr.post('/api/stock/adjustments', { product_id: p1.id, qty_change: -5, note: 'leave 5' });
    const rs = await Promise.all([sale(bill, { items: [{ product_id: p1.id, qty: 3 }] }), sale(mgr, { items: [{ product_id: p1.id, qty: 3 }] })]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await stockOf(p1.id)).toBe(2);
  });

  it('20 simultaneous sales get unique, consecutive invoice numbers (no gaps, no duplicates)', async () => {
    await mgr.post('/api/stock/adjustments', { product_id: p1.id, qty_change: 40, note: 'restock' });
    const rs = await Promise.all(Array.from({ length: 20 }, () => sale(bill)));
    expect(rs.every((r) => r.status === 201)).toBe(true);
    const nums = rs.map((r) => Number(r.body.invoice_no.split('/')[2])).sort((a, b) => a - b);
    expect(nums).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(await stockOf(p1.id)).toBe(30);
  });
});

describe('customer payments', () => {
  beforeEach(() => base());
  const credit = async (amount = 0) => (await sale(bill, { customer_id: cust.id, items: [{ product_id: p1.id, qty: 10 }], amount_received: amount })).body; // 1180

  it('part payments reduce the balance until paid; nothing more can be taken', async () => {
    const s = await credit();
    expect(s.grand_total).toBe(1180);
    const p = await bill.post(`/api/sales/${s.id}/payments`, { amount: 400, method: 'upi', reference_no: 'UPI123' });
    expect(p.body).toMatchObject({ amount_received: 400, balance_due: 780, payment_status: 'partial' });
    const done = await bill.post(`/api/sales/${s.id}/payments`, { amount: 780, method: 'cash' });
    expect(done.body).toMatchObject({ balance_due: 0, payment_status: 'paid' });
    const again = await bill.post(`/api/sales/${s.id}/payments`, { amount: 1, method: 'cash' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('NOTHING_DUE');
  });

  it('overpayment is rejected and reports the maximum', async () => {
    const s = await credit();
    const r = await bill.post(`/api/sales/${s.id}/payments`, { amount: 1181, method: 'cash' });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: 'OVERPAYMENT', details: { max: 1180 } });
    expect((await bill.post(`/api/sales/${s.id}/payments`, { amount: 0, method: 'cash' })).status).toBe(422);
    expect((await bill.post(`/api/sales/${s.id}/payments`, { amount: 10.123, method: 'cash' })).status).toBe(422);
    expect((await bill.post(`/api/sales/${s.id}/payments`, { amount: 10, method: 'bitcoin' })).status).toBe(422);
  });

  it('a double-clicked payment (same key) is recorded once', async () => {
    const s = await credit();
    const rs = await Promise.all(Array.from({ length: 4 }, () => bill.withKey('pay-key-0001').post(`/api/sales/${s.id}/payments`, { amount: 500, method: 'cash' })));
    expect(rs.every((r) => r.status === 201)).toBe(true);
    const row = (await query('SELECT amount_received FROM sales WHERE id=$1', [s.id])).rows[0];
    expect(row.amount_received).toBe(500);
    expect((await query('SELECT count(*)::int n FROM payments WHERE sale_id=$1', [s.id])).rows[0].n).toBe(1);
  });

  it('two different payments racing past the balance: only what fits is accepted', async () => {
    const s = await credit();
    const rs = await Promise.all([700, 700].map((amount, i) => bill.withKey(`race-key-000${i}`).post(`/api/sales/${s.id}/payments`, { amount, method: 'cash' })));
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await query('SELECT amount_received FROM sales WHERE id=$1', [s.id])).rows[0].amount_received).toBe(700);
  });

  it('lump-sum payment on account clears opening balance first, then oldest invoices', async () => {
    const c2 = (await mgr.post('/api/customers', { name: 'Opening Co', opening_balance: 500 })).body;
    const mk = async (qty) => (await sale(bill, { customer_id: c2.id, items: [{ product_id: p1.id, qty }], amount_received: 0 })).body;
    const a = await mk(2); // 236
    const b = await mk(3); // 354
    const r = await bill.post('/api/payments/on-account', { party: 'customer', party_id: c2.id, amount: 600, method: 'cash' });
    expect(r.status).toBe(201);
    expect(r.body.allocations.map((x) => x.amount)).toEqual([500, 100]);
    expect(r.body.allocations[0].opening).toBe(true);
    const detailA = (await bill.get(`/api/sales/${a.id}`)).body;
    expect(detailA).toMatchObject({ amount_received: 100, balance_due: 136 });
    expect((await bill.get(`/api/sales/${b.id}`)).body.balance_due).toBe(354);
    expect((await bill.get(`/api/customers/${c2.id}`)).body.outstanding).toBe(490);
    const over = await bill.post('/api/payments/on-account', { party: 'customer', party_id: c2.id, amount: 491, method: 'cash' });
    expect(over.body.error.code).toBe('OVERPAYMENT');
    expect(over.body.error.details.max).toBe(490);
    const rest = await bill.post('/api/payments/on-account', { party: 'customer', party_id: c2.id, amount: 490, method: 'upi' });
    expect(rest.body.outstanding_after).toBe(0);
    expect((await bill.get('/api/payments?kind=customer_receipt')).body.total).toBeGreaterThanOrEqual(4);
  });

  it('role limits on payments', async () => {
    const s = await credit();
    expect((await stk.post(`/api/sales/${s.id}/payments`, { amount: 10, method: 'cash' })).status).toBe(403);
    expect((await stk.post('/api/payments/on-account', { party: 'customer', party_id: cust.id, amount: 10, method: 'cash' })).status).toBe(403);
    expect((await bill.post('/api/payments/on-account', { party: 'supplier', party_id: supp.id, amount: 10, method: 'cash' })).status).toBe(403);
  });
});

describe('sales returns (credit notes)', () => {
  beforeEach(() => base());
  const paidSale = async (qty = 2) => (await sale(bill, { customer_id: cust.id, items: [{ product_id: p1.id, qty }] })).body;

  it('partial return of a paid sale: stock restored, credit created, refund settles it', async () => {
    const s = await paidSale(2); // 236 paid
    const r = await bill.post(`/api/sales/${s.id}/returns`, { items: [{ item_id: s.items[0].id, qty: 1 }], reason: 'Wrong part' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ return_total: 118, balance_due: -118 });
    expect(r.body.returns[0].return_no).toMatch(/^APC\/\d\d-\d\d\/00001$/);
    expect(r.body.returns[0]).toMatchObject({ taxable_total: 100, cgst_total: 9, sgst_total: 9, round_off: 0 });
    expect(await stockOf(p1.id)).toBe(9);
    const rf = await bill.post(`/api/sales/${s.id}/refunds`, { amount: 118, method: 'cash' });
    expect(rf.body).toMatchObject({ refunded_total: 118, balance_due: 0 });
    expect((await bill.post(`/api/sales/${s.id}/refunds`, { amount: 1, method: 'cash' })).body.error.code).toBe('NO_CREDIT');
  });

  it('refund can be given at the time of the return, but not more than the credit', async () => {
    const s = await paidSale(2);
    const bad = await bill.post(`/api/sales/${s.id}/returns`, { items: [{ item_id: s.items[0].id, qty: 1 }], refund_amount: 200, refund_method: 'cash' });
    expect(bad.body.error).toMatchObject({ code: 'OVERPAYMENT', details: { max: 118 } });
    expect((await bill.post(`/api/sales/${s.id}/returns`, { items: [{ item_id: s.items[0].id, qty: 1 }], refund_amount: 50 })).status).toBe(422); // method required
    const ok = await bill.post(`/api/sales/${s.id}/returns`, { items: [{ item_id: s.items[0].id, qty: 1 }], refund_amount: 118, refund_method: 'upi' });
    expect(ok.body).toMatchObject({ refunded_total: 118, balance_due: 0 });
    expect(ok.body.payments.map((p) => p.kind)).toEqual(['customer_receipt', 'customer_refund']);
  });

  it('returning part of an UNPAID credit sale reduces what the customer owes (no phantom credit)', async () => {
    const s = (await sale(bill, { customer_id: cust.id, items: [{ product_id: p1.id, qty: 10 }], amount_received: 0 })).body; // 1180 unpaid
    const r = await bill.post(`/api/sales/${s.id}/returns`, { items: [{ item_id: s.items[0].id, qty: 5 }] });
    expect(r.body).toMatchObject({ return_total: 590, balance_due: 590, payment_status: 'credit' });
    expect((await bill.get(`/api/customers/${cust.id}`)).body.outstanding).toBe(590);
    expect((await bill.post(`/api/sales/${s.id}/refunds`, { amount: 10, method: 'cash' })).body.error.code).toBe('NO_CREDIT');
  });

  it('cannot return more than was sold; repeated partial returns add up', async () => {
    const s = await paidSale(3);
    const id = s.items[0].id;
    expect((await bill.post(`/api/sales/${s.id}/returns`, { items: [{ item_id: id, qty: 4 }] })).body.error.code).toBe('RETURN_EXCEEDS');
    expect((await bill.post(`/api/sales/${s.id}/returns`, { items: [{ item_id: id, qty: 2 }] })).status).toBe(201);
    const over = await bill.post(`/api/sales/${s.id}/returns`, { items: [{ item_id: id, qty: 2 }] });
    expect(over.body.error).toMatchObject({ code: 'RETURN_EXCEEDS', details: { remaining: 1 } });
    expect((await bill.post(`/api/sales/${s.id}/returns`, { items: [{ item_id: id, qty: 1 }] })).status).toBe(201);
    expect((await bill.post(`/api/sales/${s.id}/returns`, { items: [{ item_id: id, qty: 1 }] })).body.error.code).toMatch(/RETURN_EXCEEDS|NOTHING_TO_RETURN/);
    expect(await stockOf(p1.id)).toBe(10);
  });

  it('two simultaneous returns of the same goods: only one succeeds', async () => {
    const s = await paidSale(2);
    const rs = await Promise.all([1, 2].map((i) => bill.withKey(`ret-key-000${i}`).post(`/api/sales/${s.id}/returns`, { items: [{ item_id: s.items[0].id, qty: 2 }] })));
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await stockOf(p1.id)).toBe(10);
    expect((await query('SELECT count(*)::int n FROM sale_returns')).rows[0].n).toBe(1);
  });

  it('returning everything in several steps reverses the invoice to the exact paisa (incl. round-off)', async () => {
    const s = (await sale(bill, { customer_id: cust.id, items: [{ product_id: p1.id, qty: 3, unit_price: 33.33 }] })).body;
    expect(s).toMatchObject({ taxable_total: 99.99, grand_total: 118, round_off: 0.01 });
    const id = s.items[0].id;
    for (let i = 0; i < 3; i++) expect((await bill.post(`/api/sales/${s.id}/returns`, { items: [{ item_id: id, qty: 1 }] })).status).toBe(201);
    const d = (await bill.get(`/api/sales/${s.id}`)).body;
    expect(d).toMatchObject({ return_total: 118, payment_status: 'returned', balance_due: -118 });
    const sum = (k) => d.returns.reduce((a, r) => a + r[k], 0);
    expect(sum('taxable_total')).toBeCloseTo(99.99, 2);
    expect(sum('cgst_total') + sum('sgst_total')).toBeCloseTo(18, 2);
    expect(sum('round_off')).toBeCloseTo(0.01, 2);
    expect(await stockOf(p1.id)).toBe(10);
    expect((await bill.post(`/api/sales/${s.id}/returns`, { items: [{ item_id: id, qty: 1 }] })).status).toBe(409);
  });

  it('restock=false returns money but not goods (e.g. damaged)', async () => {
    const s = await paidSale(2);
    await bill.post(`/api/sales/${s.id}/returns`, { items: [{ item_id: s.items[0].id, qty: 1, restock: false }] });
    expect(await stockOf(p1.id)).toBe(8);
  });

  it('return lists and detail', async () => {
    const s = await paidSale(2);
    await bill.post(`/api/sales/${s.id}/returns`, { items: [{ item_id: s.items[0].id, qty: 1 }] });
    const list = (await bill.get('/api/returns/sales')).body;
    expect(list.total).toBe(1);
    expect(list.items[0]).toMatchObject({ doc_no: s.invoice_no, party_name: 'Sharma Garage', return_total: 118 });
    const det = (await bill.get(`/api/returns/sales/${list.items[0].id}`)).body;
    expect(det.items[0]).toMatchObject({ product_name: 'Oil Filter', qty: 1, restocked: true });
    expect((await bill.get('/api/returns/purchases')).status).toBe(403);
  });
});

describe('purchases', () => {
  beforeEach(() => base());
  const buy = (c, over = {}) => c.post('/api/purchases', { supplier_id: supp.id, supplier_invoice_no: 'GT/101', items: [{ product_id: p1.id, qty: 10, unit_price: 70 }], payment_method: 'bank', amount_paid: 0, ...over });

  it('increases stock, computes GST, tracks supplier balance, updates purchase price to net cost', async () => {
    const r = await buy(stk, { items: [{ product_id: p1.id, qty: 10, unit_price: 70, discount_pct: 10 }], amount_paid: 300 });
    expect(r.status).toBe(201);
    expect(r.body.purchase_no).toMatch(/^APP\/\d\d-\d\d\/00001$/);
    expect(r.body).toMatchObject({ taxable_total: 630, cgst_total: 56.7, sgst_total: 56.7, grand_total: 743, amount_paid: 300, balance_due: 443, payment_status: 'partial' });
    expect(await stockOf(p1.id)).toBe(20);
    expect((await query('SELECT purchase_price FROM products WHERE id=$1', [p1.id])).rows[0].purchase_price).toBe(63);
    expect((await stk.get(`/api/suppliers/${supp.id}`)).body.outstanding).toBe(443);
  });

  it('can leave purchase price untouched', async () => {
    await buy(stk, { update_purchase_price: false });
    expect((await query('SELECT purchase_price FROM products WHERE id=$1', [p1.id])).rows[0].purchase_price).toBe(60);
  });

  it('rejects a duplicate supplier invoice number for the same supplier (case-insensitive)', async () => {
    expect((await buy(stk)).status).toBe(201);
    const dup = await buy(stk, { supplier_invoice_no: 'gt/101' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.details[0].path).toBe('supplier_invoice_no');
    expect(await stockOf(p1.id)).toBe(20);
    const other = (await mgr.post('/api/suppliers', { name: 'Other Supplier' })).body;
    expect((await buy(stk, { supplier_id: other.id, supplier_invoice_no: 'GT/101' })).status).toBe(201);
  });

  it('inter-state purchase uses IGST; GST rate can follow the supplier invoice', async () => {
    const s2 = (await mgr.post('/api/suppliers', { name: 'Delhi Parts', state_code: '07' })).body;
    const r = await buy(stk, { supplier_id: s2.id, supplier_invoice_no: 'D/1', items: [{ product_id: p1.id, qty: 1, unit_price: 100, gst_rate: 28 }] });
    expect(r.body).toMatchObject({ igst_total: 28, cgst_total: 0, grand_total: 128 });
    expect((await buy(stk, { supplier_invoice_no: 'X', items: [{ product_id: p1.id, qty: 1, unit_price: 100, gst_rate: 17 }] })).status).toBe(422);
  });

  it('supplier payments: partial, full, overpayment, double-click safe', async () => {
    const p = (await buy(stk)).body; // 826
    expect(p.grand_total).toBe(826);
    const a = await stk.withKey('sp-key-0001').post(`/api/purchases/${p.id}/payments`, { amount: 300, method: 'bank', reference_no: 'NEFT1' });
    const b = await stk.withKey('sp-key-0001').post(`/api/purchases/${p.id}/payments`, { amount: 300, method: 'bank', reference_no: 'NEFT1' });
    expect(a.body.amount_paid).toBe(300); expect(b.body.amount_paid).toBe(300);
    expect((await stk.post(`/api/purchases/${p.id}/payments`, { amount: 527, method: 'cash' })).body.error.code).toBe('OVERPAYMENT');
    expect((await stk.post(`/api/purchases/${p.id}/payments`, { amount: 526, method: 'cash' })).body).toMatchObject({ payment_status: 'paid', balance_due: 0 });
  });

  it('supplier lump-sum payment applies to the oldest purchases first', async () => {
    const a = (await buy(stk, { supplier_invoice_no: 'A' })).body;
    const b = (await buy(stk, { supplier_invoice_no: 'B' })).body;
    const r = await stk.post('/api/payments/on-account', { party: 'supplier', party_id: supp.id, amount: 1000, method: 'bank' });
    expect(r.body.allocations.map((x) => x.amount)).toEqual([826, 174]);
    expect((await stk.get(`/api/purchases/${a.id}`)).body.payment_status).toBe('paid');
    expect((await stk.get(`/api/purchases/${b.id}`)).body.balance_due).toBe(652);
  });

  it('purchase return reduces stock, creates supplier credit, supplier refund settles it', async () => {
    const p = (await buy(stk, { amount_paid: 826 })).body;
    const r = await stk.post(`/api/purchases/${p.id}/returns`, { items: [{ item_id: p.items[0].id, qty: 4 }], reason: 'Defective' });
    expect(r.status).toBe(201);
    expect(r.body.returns[0].return_no).toMatch(/^APD\//);
    expect(r.body).toMatchObject({ return_total: 330.4, balance_due: -330.4 });
    expect(await stockOf(p1.id)).toBe(16);
    const rf = await stk.post(`/api/purchases/${p.id}/refunds`, { amount: 330.4, method: 'bank' });
    expect(rf.body).toMatchObject({ refund_received: 330.4, balance_due: 0 });
  });

  it('cannot return goods to the supplier that are no longer in stock', async () => {
    const p = (await buy(stk)).body;
    await sale(bill, { items: [{ product_id: p1.id, qty: 18 }] }); // 10 + 10 - 18 = 2 left
    const r = await stk.post(`/api/purchases/${p.id}/returns`, { items: [{ item_id: p.items[0].id, qty: 5 }] });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(await stockOf(p1.id)).toBe(2);
    expect((await stk.post(`/api/purchases/${p.id}/returns`, { items: [{ item_id: p.items[0].id, qty: 2 }] })).status).toBe(201);
    expect(await stockOf(p1.id)).toBe(0);
  });

  it('role limits: billing cannot buy; stock staff cannot see sales or customers', async () => {
    expect((await buy(bill)).status).toBe(403);
    expect((await stk.get('/api/sales')).status).toBe(403);
    expect((await stk.get('/api/customers')).status).toBe(403);
    expect((await stk.get('/api/purchases')).status).toBe(200);
  });
});

describe('lists, search and audit', () => {
  beforeEach(() => base());
  it('sales list: search, status filter, date range, sort, pagination', async () => {
    for (let i = 0; i < 3; i++) await sale(bill, { customer_id: cust.id, amount_received: i === 0 ? 0 : undefined });
    await sale(bill);
    const all = (await bill.get('/api/sales?pageSize=2&page=2')).body;
    expect(all).toMatchObject({ total: 4, page: 2 });
    expect(all.items).toHaveLength(2);
    expect((await bill.get('/api/sales?q=sharma')).body.total).toBe(3);
    expect((await bill.get('/api/sales?q=walk')).body.total).toBe(1);
    expect((await bill.get('/api/sales?status=credit')).body.total).toBe(1);
    expect((await bill.get('/api/sales?due=1')).body.total).toBe(1);
    const today = (await query('SELECT current_date::text d')).rows[0].d;
    expect((await bill.get(`/api/sales?from=${today}&to=${today}`)).body.total).toBe(4);
    expect((await bill.get('/api/sales?from=2000-01-01&to=2000-01-02')).body.total).toBe(0);
    const asc = (await bill.get('/api/sales?sort=number&dir=asc')).body.items.map((x) => x.invoice_no);
    expect(asc).toEqual([...asc].sort());
  });
  it('every financial action leaves an audit trail with the user', async () => {
    const s = (await sale(bill, { customer_id: cust.id, amount_received: 0, items: [{ product_id: p1.id, qty: 2 }] })).body;
    await bill.post(`/api/sales/${s.id}/payments`, { amount: 100, method: 'cash' });
    await bill.post(`/api/sales/${s.id}/returns`, { items: [{ item_id: s.items[0].id, qty: 1 }] });
    const { rows } = await query("SELECT action, user_email FROM audit_logs WHERE entity_type='sale' ORDER BY created_at");
    expect(rows.map((r) => r.action)).toEqual(['sale_created', 'payment_recorded', 'sale_return_created']);
    expect(rows.every((r) => r.user_email === bill.user.email)).toBe(true);
  });
});
