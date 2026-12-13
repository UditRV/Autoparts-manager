import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { DICT } from '../i18n/dict.js';
import { makeTranslator, makeFormatters } from '../i18n/index.jsx';
import { parseCsv, csvToObjects, toCsv } from '../lib/csv.js';

const SRC = path.resolve(__dirname, '..');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === '__tests__' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]));
const files = walk(SRC).filter((f) => /\.(jsx?)$/.test(f) && !f.endsWith('dict.js') && !f.endsWith('.test.js'));
const source = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');

describe('translations', () => {
  it('every entry has English and Marathi text with identical placeholders', () => {
    const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    for (const [k, [en, mr]] of Object.entries(DICT)) {
      expect(en, k).toBeTruthy(); expect(mr, k).toBeTruthy();
      expect(ph(en), `placeholders of ${k}`).toBe(ph(mr));
    }
  });
  it('Marathi strings are really Marathi (contain Devanagari), apart from a tiny allow-list', () => {
    const allow = new Set(['common.dash']);
    for (const [k, [, mr]] of Object.entries(DICT)) if (!allow.has(k)) expect(mr, k).toMatch(/[\u0900-\u097F]/);
  });
  it('every static t("key") used in the code exists in the dictionary', () => {
    const used = new Set([...source.matchAll(/\bt\(\s*'([a-z]+\.[A-Za-z0-9_.]+)'/g)].map((m) => m[1]));
    expect(used.size).toBeGreaterThan(150);
    const missing = [...used].filter((k) => !DICT[k]);
    expect(missing).toEqual([]);
  });
  it('dynamic key families are fully defined', () => {
    const need = [
      ...['paid', 'partial', 'credit', 'returned', 'unpaid'].map((s) => `st.${s}`),
      ...['cash', 'upi', 'card', 'bank', 'cheque'].map((s) => `pay.${s}`),
      ...['owner', 'manager', 'billing', 'stock'].map((s) => `role.${s}`),
      ...['opening', 'purchase', 'sale', 'sale_return', 'purchase_return', 'adjustment'].map((s) => `mv.${s}`),
      ...['customer_receipt', 'customer_refund', 'supplier_payment', 'supplier_refund'].map((s) => `pay.k.${s}`),
      ...['manager', 'billing', 'stock'].map((s) => `team.role_help_${s}`),
    ];
    expect(need.filter((k) => !DICT[k])).toEqual([]);
  });
  it('every error code the server can send has a message in both languages', () => {
    const serverDir = path.resolve(SRC, '../../server/src');
    const sv = walk(serverDir).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    const codes = new Set([
      ...[...sv.matchAll(/Err\.invalid\(\s*'([A-Z_]+)'/g)].map((m) => m[1]),
      ...[...sv.matchAll(/new AppError\(\s*\d+,\s*'([A-Z_]+)'/g)].map((m) => m[1]),
      ...[...sv.matchAll(/code: '([A-Z_]{4,})'/g)].map((m) => m[1]),
      'VALIDATION', 'UNAUTHENTICATED', 'FORBIDDEN', 'NOT_FOUND', 'DUPLICATE', 'INSUFFICIENT_STOCK', 'OVERPAYMENT',
    ]);
    const missing = [...codes].filter((c) => !DICT[`err.${c}`] && c !== 'NETWORK');
    expect(missing).toEqual([]);
    expect(DICT['err.NETWORK']).toBeTruthy();
  });
  it('every validation code the server emits is translated', () => {
    const sv = fs.readFileSync(path.resolve(SRC, '../../server/src/validate.js'), 'utf8');
    const custom = [...sv.matchAll(/'((?:invalid|too_many|invalid_)[a-z_]*)'/g)].map((m) => m[1]).filter((c) => c !== 'invalid_type');
    for (const c of ['required', 'invalid', 'too_small', 'too_big', 'duplicate', 'invalid_gstin', 'invalid_state', 'gstin_state_mismatch', 'too_many_decimals', 'invalid_total', ...custom]) expect(DICT[`val.${c}`], c).toBeTruthy();
  });
  it('translator substitutes parameters and falls back to the key', () => {
    const en = makeTranslator('en'); const mr = makeTranslator('mr');
    expect(en('common.showing', { from: 1, to: 25, total: 90 })).toBe('Showing 1–25 of 90');
    expect(mr('common.showing', { from: 1, to: 25, total: 90 })).toBe('90 पैकी 1–25 दाखवत आहे');
    expect(en('no.such.key')).toBe('no.such.key');
  });
});

describe('formatters', () => {
  it('Indian digit grouping and rupee sign in both languages', () => {
    expect(makeFormatters('en').money(1234567.5)).toBe('₹ 12,34,567.50');
    expect(makeFormatters('mr').money(1234567.5)).toBe('₹ 12,34,567.50');
    expect(makeFormatters('en').num(2.5)).toBe('2.5');
  });
  it('dates render in the right language but keep Latin digits', () => {
    expect(makeFormatters('en').date('2026-12-10')).toMatch(/10 Dec 2026/);
    const mr = makeFormatters('mr').date('2026-12-10');
    expect(mr).toMatch(/[\u0900-\u097F]/); expect(mr).toMatch(/10/); expect(mr).toMatch(/2026/);
    expect(makeFormatters('en').date(null)).toBe('—');
  });
});

describe('csv helpers', () => {
  it('parses quotes, commas, newlines and BOM', () => {
    expect(parseCsv('\uFEFFa,b\r\n"x,1","he said ""hi"""\n"multi\nline",z')).toEqual([['a', 'b'], ['x,1', 'he said "hi"'], ['multi\nline', 'z']]);
  });
  it('maps headers to normalised keys', () => {
    expect(csvToObjects('Product Code, Name\nA1, Oil Filter\n\n')).toEqual([{ product_code: 'A1', name: 'Oil Filter' }]);
  });
  it('exports with formula-injection protection and quoting', () => {
    const out = toCsv(['a', 'b'], [['=SUM(1)', 'x,y'], ['ok', null]]);
    expect(out).toContain("'=SUM(1)"); expect(out).toContain('"x,y"');
  });
});
