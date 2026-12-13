#!/usr/bin/env node
// Post-deploy smoke test.  Usage: node scripts/smoke.mjs <base-url> <owner-email> <owner-password>
// Creates and deletes one temporary category, so it leaves no data behind.
const [base = 'http://localhost:4000', email, password] = process.argv.slice(2);
let jar = ''; let csrf = ''; let failed = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`); if (!cond) failed++; };
async function call(method, path, body, headers = {}) {
  const res = await fetch(base + path, { method, redirect: 'manual', headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(jar ? { cookie: jar } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  for (const c of res.headers.getSetCookie?.() ?? []) { const m = c.match(/^apm_sid=([^;]*)/); if (m) jar = m[1] ? `apm_sid=${m[1]}` : ''; }
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* html */ }
  return { res, text, json };
}
const h = await call('GET', '/api/health'); ok('API health + database reachable', h.res.status === 200 && h.json?.ok === true);
const idx = await call('GET', '/'); ok('web app is served at /', idx.res.status === 200 && /<div id="root">/.test(idx.text), `status ${idx.res.status}`);
const deep = await call('GET', '/sales'); ok('deep link /sales falls back to the app', deep.res.status === 200 && /<div id="root">/.test(deep.text));
const hd = idx.res.headers; ok('security headers present', !!hd.get('content-security-policy') && hd.get('x-content-type-options') === 'nosniff' && !hd.get('x-powered-by'));
ok('API requires sign-in', (await call('GET', '/api/products')).res.status === 401);
if (!email || !password) { console.log('\n(no credentials given: skipping authenticated checks)'); process.exit(failed ? 1 : 0); }
const bad = await call('POST', '/api/auth/login', { email, password: `${password}-wrong` }); ok('wrong password rejected', bad.res.status === 401);
const li = await call('POST', '/api/auth/login', { email, password }); ok('owner can sign in', li.res.status === 200 && li.json?.user?.role === 'owner', `status ${li.res.status}`);
if (li.res.status !== 200) process.exit(1);
csrf = li.json.csrfToken; const sc = li.res.headers.getSetCookie?.().join(';') ?? '';
ok('session cookie is HttpOnly + SameSite', /HttpOnly/i.test(sc) && /SameSite=Lax/i.test(sc)); if (base.startsWith('https')) ok('session cookie is Secure on HTTPS', /Secure/i.test(sc));
ok('write without CSRF token is blocked', (await call('POST', '/api/categories', { name: 'smoke-test' })).res.status === 403);
const name = `smoke-${Date.now()}`; const cr = await call('POST', '/api/categories', { name }, { 'x-csrf-token': csrf }); ok('authenticated write works', cr.res.status === 201);
const lst = await call('GET', '/api/categories'); ok('written data is readable', lst.json?.items?.some((c) => c.name === name));
if (cr.json?.id) await call('DELETE', `/api/categories/${cr.json.id}`, undefined, { 'x-csrf-token': csrf });
ok('dashboard loads', (await call('GET', '/api/reports/dashboard')).res.status === 200);
await call('POST', '/api/auth/logout', {}, { 'x-csrf-token': csrf }); ok('signed out', (await call('GET', '/api/auth/me')).res.status === 401);
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed'); process.exit(failed ? 1 : 0);
