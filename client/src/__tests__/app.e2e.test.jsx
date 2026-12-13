import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createApp } from '../../../server/src/app.js';
import { resetDb, makeUser, asRole, query, closePool, PASSWORD } from '../../../server/tests/helpers.js';
import { LangProvider } from '../i18n/index.jsx';
import { AuthProvider } from '../auth.jsx';
import { ToastProvider, ConfirmProvider } from '../ui/index.jsx';
import { setCsrf } from '../api.js';
import App from '../App.jsx';

// --- run the real API on an ephemeral port and let the UI talk to it (with a tiny cookie jar) ---
let server; let port; let cookie = '';
const realFetch = globalThis.fetch;
beforeAll(async () => {
  const app = await createApp();
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  port = server.address().port;
  globalThis.fetch = async (url, opts = {}) => {
    const headers = { ...(opts.headers ?? {}) };
    if (cookie) headers.cookie = cookie;
    const res = await realFetch(`http://127.0.0.1:${port}${url}`, { ...opts, headers });
    for (const c of res.headers.getSetCookie?.() ?? []) { const m = c.match(/^apm_sid=([^;]*)/); if (m) cookie = m[1] ? `apm_sid=${m[1]}` : ''; }
    return res;
  };
});
afterAll(async () => { globalThis.fetch = realFetch; await new Promise((r) => server.close(r)); await closePool(); });

const renderApp = (path = '/') => render(
  <MemoryRouter initialEntries={[path]}><LangProvider><ToastProvider><ConfirmProvider><AuthProvider><App /></AuthProvider></ConfirmProvider></ToastProvider></LangProvider></MemoryRouter>,
);
const T = { timeout: 15000 };

async function signIn(email, password = PASSWORD) {
  fireEvent.change(await screen.findByLabelText('Email', {}, T), { target: { value: email } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

let billing; let mgr; let p1;
beforeEach(async () => {
  cleanup(); cookie = ''; setCsrf(null); localStorage.clear();
  await resetDb();
  await query("UPDATE shop_settings SET gstin='27AAPFU0939F1ZV', shop_name='Shree Auto Parts'");
  mgr = await asRole('manager');
  p1 = (await mgr.post('/api/products', { name: 'Oil Filter', product_code: 'OF1', brand: 'Bosch', gst_rate: 18, purchase_price: 60, selling_price: 100, opening_qty: 10, hsn_code: '8421', barcode: '8901234567890' })).body;
  billing = await makeUser('billing', { email: 'biller@example.com', name: 'Ravi' });
});

describe('sign in', () => {
  it('shows a translated error for a wrong password, then reaches the dashboard', async () => {
    renderApp('/');
    await signIn('biller@example.com', 'wrong-password-xx');
    expect(await screen.findByText('Incorrect email or password.', {}, T)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: PASSWORD } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Welcome, Ravi', {}, T)).toBeInTheDocument();
  });

  it('empty form shows required messages without calling the server', async () => {
    renderApp('/');
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }, T));
    expect((await screen.findAllByText('This field is required')).length).toBe(2);
    expect((await query('SELECT count(*)::int n FROM audit_logs WHERE action = $1', ['login_failed'])).rows[0].n).toBe(0);
  });
});

describe('language', () => {
  it('switches the whole UI to Marathi, remembers it, and saves it on the user', async () => {
    renderApp('/');
    await signIn('biller@example.com');
    await screen.findByText('Welcome, Ravi', {}, T);
    expect(screen.getAllByText('New Sale').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'मराठी' }));
    expect((await screen.findAllByText('नवीन विक्री')).length).toBeGreaterThan(0);
    expect(screen.getByText('स्वागत, Ravi')).toBeInTheDocument();
    expect(localStorage.getItem('apm_lang')).toBe('mr');
    expect(document.documentElement.lang).toBe('mr');
    await waitFor(async () => expect((await query('SELECT language FROM users WHERE id=$1', [billing.id])).rows[0].language).toBe('mr'));
  });

  it('validation messages appear in Marathi', async () => {
    const m = await makeUser('manager', { email: 'm@example.com', name: 'Meena' });
    localStorage.setItem('apm_lang', 'mr');
    renderApp('/products');
    fireEvent.change(await screen.findByLabelText('ईमेल', {}, T), { target: { value: m.email } });
    fireEvent.change(screen.getByLabelText('पासवर्ड'), { target: { value: PASSWORD } });
    fireEvent.click(screen.getByRole('button', { name: 'साइन इन' }));
    fireEvent.click(await screen.findByRole('button', { name: /उत्पादन जोडा/ }, T));
    fireEvent.click(await screen.findByRole('button', { name: 'जतन करा' }, T));
    expect((await screen.findAllByText('हे आवश्यक आहे')).length).toBeGreaterThan(0);
    expect(await screen.findByText('Oil Filter', {}, T)).toBeInTheDocument(); // data itself is untouched
  });
});

describe('access control in the UI', () => {
  it('billing staff see selling screens only and are blocked from other URLs', async () => {
    renderApp('/purchases');
    await signIn('biller@example.com');
    expect((await screen.findAllByText('You do not have permission to do this.', {}, T)).length).toBeGreaterThan(0);
    const nav = screen.getByRole('navigation');
    expect(within(nav).getByText('Sales')).toBeInTheDocument();
    expect(within(nav).queryByText('Purchases')).toBeNull();
    expect(within(nav).queryByText('Team')).toBeNull();
    expect(within(nav).queryByText('Settings')).toBeNull();
  });
});

describe('billing screen', () => {
  const openBilling = async () => { renderApp('/billing'); await signIn('biller@example.com'); return screen.findByPlaceholderText('Scan barcode or type code and press Enter', {}, T); };
  const addOil = async (box) => { fireEvent.change(box, { target: { value: 'oil' } }); fireEvent.click(await screen.findByRole('option', { name: /Oil Filter/ }, T)); await screen.findByLabelText('Qty'); };

  it('search -> add -> live GST totals -> save creates exactly the expected invoice', async () => {
    const box = await openBilling();
    await addOil(box);
    expect(screen.getByRole('button', { name: /Save bill · ₹ 118\.00/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '2' } });
    expect(await screen.findByRole('button', { name: /Save bill · ₹ 236\.00/ })).toBeInTheDocument();
    expect(screen.getAllByText('18.00').length).toBeGreaterThan(1); // CGST and SGST rows
    fireEvent.click(screen.getByRole('button', { name: /Save bill/ }));
    expect(await screen.findByText(/^AP\/\d\d-\d\d\/00001$/, {}, T)).toBeInTheDocument();
    const { rows: [s] } = await query('SELECT * FROM sales');
    expect(s).toMatchObject({ grand_total: 236, taxable_total: 200, cgst_total: 18, sgst_total: 18, amount_received: 236, customer_name: 'Walk-in Customer' });
    expect((await query('SELECT stock_qty FROM products WHERE id=$1', [p1.id])).rows[0].stock_qty).toBe(8);
  });

  it('a barcode scan (code + Enter) adds the product', async () => {
    const box = await openBilling();
    fireEvent.change(box, { target: { value: '8901234567890' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByLabelText('Qty', {}, T)).toHaveValue(1);
    expect(screen.getByText(/Oil Filter/)).toBeInTheDocument();
  });

  it('refuses more than the stock on hand, before talking to the server', async () => {
    const box = await openBilling();
    await addOil(box);
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '11' } });
    fireEvent.click(screen.getByRole('button', { name: /Save bill/ }));
    expect((await screen.findAllByText('Only 10 in stock')).length).toBeGreaterThan(0);
    expect((await query('SELECT count(*)::int n FROM sales')).rows[0].n).toBe(0);
  });

  it('credit needs a customer', async () => {
    const box = await openBilling();
    await addOil(box);
    fireEvent.change(screen.getByLabelText('Amount received'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: /Save bill/ }));
    expect(await screen.findByText('Select a customer to sell on credit')).toBeInTheDocument();
    expect((await query('SELECT count(*)::int n FROM sales')).rows[0].n).toBe(0);
  });

  it('rapid double-click on Save still creates only one bill', async () => {
    const box = await openBilling();
    await addOil(box);
    const btn = screen.getByRole('button', { name: /Save bill/ });
    fireEvent.click(btn); fireEvent.click(btn); fireEvent.click(btn);
    await screen.findByText(/^AP\/\d\d-\d\d\/00001$/, {}, T);
    expect((await query('SELECT count(*)::int n FROM sales')).rows[0].n).toBe(1);
    expect((await query('SELECT stock_qty FROM products WHERE id=$1', [p1.id])).rows[0].stock_qty).toBe(9);
  });

  it('a GST bill is blocked in the UI when the shop has no GSTIN (bill of supply is offered instead)', async () => {
    await query('UPDATE shop_settings SET gstin = NULL');
    const box = await openBilling();
    await addOil(box);
    expect(screen.getByText('Without a shop GSTIN you can only issue Bills of Supply (no GST).')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save bill · ₹ 100\.00/ })).toBeInTheDocument(); // no tax added
  });
});

describe('payments and returns from the invoice screen', () => {
  it('receive a part payment, then return an item', async () => {
    const cust = (await mgr.post('/api/customers', { name: 'Sharma Garage', phone: '9820012345' })).body;
    const b = await asRole('billing');
    const sale = (await b.post('/api/sales', { customer_id: cust.id, items: [{ product_id: p1.id, qty: 2 }], amount_received: 0 })).body; // 236 on credit
    renderApp(`/sales?open=${sale.id}`);
    await signIn('biller@example.com');
    fireEvent.click(await screen.findByRole('button', { name: 'Receive payment' }, T));
    const dlg = await screen.findByRole('dialog', { name: 'Receive payment' });
    fireEvent.change(within(dlg).getByLabelText('Amount'), { target: { value: '100' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Record payment' }));
    await waitFor(async () => expect((await query('SELECT amount_received, payment_status FROM sales WHERE id=$1', [sale.id])).rows[0]).toEqual({ amount_received: 100, payment_status: 'partial' }), T);

    fireEvent.click(await screen.findByRole('button', { name: 'Return items' }, T));
    const rd = await screen.findByRole('dialog', { name: 'Return items' });
    fireEvent.change(within(rd).getByLabelText('Return qty'), { target: { value: '1' } });
    fireEvent.click(within(rd).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await query('SELECT return_total, balance_due FROM sales WHERE id=$1', [sale.id])).rows[0]).toEqual({ return_total: 118, balance_due: 18 }), T);
    expect((await query('SELECT stock_qty FROM products WHERE id=$1', [p1.id])).rows[0].stock_qty).toBe(9);
  });
});
