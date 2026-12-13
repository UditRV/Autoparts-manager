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
const val = (label, v, root = screen) => fireEvent.change(root.getByLabelText(label), { target: { value: v } });

let mgr; let p1;
beforeEach(async () => {
  cleanup(); cookie = ''; setCsrf(null); localStorage.clear();
  await resetDb();
  await query("UPDATE shop_settings SET gstin='27AAPFU0939F1ZV'");
  mgr = await asRole('manager');
  p1 = (await mgr.post('/api/products', { name: 'Oil Filter', product_code: 'OF1', gst_rate: 18, purchase_price: 60, selling_price: 100, opening_qty: 10 })).body;
});

describe('products screen', () => {
  it('adds a product with opening stock, and reports a duplicate code next to the field', async () => {
    const m = await makeUser('stock', { email: 'stock@example.com' });
    renderApp('/products');
    await signIn(m.email);
    fireEvent.click(await screen.findByRole('button', { name: /Add product/ }, T));
    let dlg = await screen.findByRole('dialog');
    val('Name', 'Brake Pad', within(dlg)); val('Selling price', '950', within(dlg)); val('Purchase price', '640', within(dlg)); val(/^Opening stock/, '5', within(dlg));
    fireEvent.click(within(dlg).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Brake Pad', {}, T)).toBeInTheDocument();
    const { rows: [p] } = await query("SELECT product_code, stock_qty, selling_price FROM products WHERE name='Brake Pad'");
    expect(p).toMatchObject({ product_code: 'P-00001', stock_qty: 5, selling_price: 950 });
    expect((await query("SELECT count(*)::int n FROM stock_movements WHERE movement_type='opening'")).rows[0].n).toBe(2);

    fireEvent.click(screen.getByRole('button', { name: /Add product/ }));
    dlg = await screen.findByRole('dialog');
    val(/^Product code/, 'of1', within(dlg)); val('Name', 'Clash', within(dlg)); val('Selling price', '1', within(dlg)); val('Purchase price', '1', within(dlg));
    fireEvent.click(within(dlg).getByRole('button', { name: 'Save' }));
    expect(await within(dlg).findByText('Already exists', {}, T)).toBeInTheDocument();
    expect((await query("SELECT count(*)::int n FROM products WHERE name='Clash'")).rows[0].n).toBe(0);
  });
});

describe('purchase entry', () => {
  it('stock staff record a supplier purchase: stock up, GST right, balance payable', async () => {
    await mgr.post('/api/suppliers', { name: 'Gupta Traders', phone: '9000000000' });
    const m = await makeUser('stock', { email: 'stock2@example.com' });
    renderApp('/purchases/new');
    await signIn(m.email);
    fireEvent.change(await screen.findByPlaceholderText('Select supplier', {}, T), { target: { value: 'gupta' } });
    fireEvent.click(await screen.findByRole('option', { name: /Gupta Traders/ }, T));
    fireEvent.change(screen.getByLabelText(/^Supplier invoice no\./), { target: { value: 'GT/101' } });
    fireEvent.change(screen.getByPlaceholderText('Search product to add…'), { target: { value: 'oil' } });
    fireEvent.click(await screen.findByRole('option', { name: /Oil Filter/ }, T));
    fireEvent.change(await screen.findByLabelText('Qty'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Cost rate'), { target: { value: '70' } });
    expect(await screen.findByRole('button', { name: /Save purchase · ₹ 826\.00/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Save purchase/ }));
    await waitFor(async () => expect((await query('SELECT grand_total, amount_paid, balance_due, supplier_invoice_no FROM purchases')).rows[0]).toEqual({ grand_total: 826, amount_paid: 0, balance_due: 826, supplier_invoice_no: 'GT/101' }), T);
    expect((await query('SELECT stock_qty, purchase_price FROM products WHERE id=$1', [p1.id])).rows[0]).toEqual({ stock_qty: 20, purchase_price: 70 });
  });
});

describe('team invitations', () => {
  it('owner creates an invite link; the employee opens it, sets a password and lands signed in', async () => {
    const o = await makeUser('owner', { email: 'owner@example.com', name: 'Owner' });
    renderApp('/team');
    await signIn(o.email);
    fireEvent.click(await screen.findByRole('button', { name: /Invite employee/ }, T));
    const dlg = await screen.findByRole('dialog');
    val('Email', 'new.hire@example.com', within(dlg));
    fireEvent.click(within(dlg).getByRole('button', { name: 'Create invitation' }));
    const link = (await screen.findByDisplayValue(/\/accept\//, {}, T)).value;
    const token = link.split('/accept/')[1];
    expect(token.length).toBeGreaterThan(30);

    cleanup(); cookie = ''; setCsrf(null);
    renderApp(`/accept/${token}`);
    expect(await screen.findByText('Join the team', {}, T)).toBeInTheDocument();
    expect(screen.getByText(/Billing staff/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'short' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'other' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set password & continue' }));
    expect(await screen.findByText('At least 10 characters')).toBeInTheDocument();
    expect(screen.getByText('Passwords do not match')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'a-strong-password-1' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'a-strong-password-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set password & continue' }));
    expect(await screen.findByText(/Welcome, new\.hire@example\.com/, {}, T)).toBeInTheDocument();
    expect((await query("SELECT role FROM users WHERE email='new.hire@example.com'")).rows[0].role).toBe('billing');
  });
});

describe('settings', () => {
  it('rejects a bad GSTIN, saves valid details with the prefix upper-cased', async () => {
    const o = await makeUser('owner', { email: 'owner2@example.com', name: 'Owner' });
    renderApp('/settings');
    await signIn(o.email);
    const prefix = await screen.findByLabelText('Bill number prefix', {}, T);
    fireEvent.change(screen.getByLabelText(/^Shop GSTIN/), { target: { value: '27AAPFU0939F1ZX' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    expect(await screen.findByText('Invalid GSTIN (15 characters, check digit must match)')).toBeInTheDocument();
    expect((await query('SELECT gstin FROM shop_settings')).rows[0].gstin).toBe('27AAPFU0939F1ZV');
    fireEvent.change(screen.getByLabelText(/^Shop GSTIN/), { target: { value: '27AAPFU0939F1ZV' } });
    fireEvent.change(screen.getByLabelText('Shop name'), { target: { value: 'Shree Auto Parts' } });
    fireEvent.change(prefix, { target: { value: 'sap' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    expect(await screen.findByText('Settings saved', {}, T)).toBeInTheDocument();
    expect((await query('SELECT shop_name, invoice_prefix FROM shop_settings')).rows[0]).toEqual({ shop_name: 'Shree Auto Parts', invoice_prefix: 'SAP' });
  });
});
