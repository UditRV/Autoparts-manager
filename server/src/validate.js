import { z } from 'zod';
import { Err } from './errors.js';
import { isValidGstin, normalizeGstin, isStateCode } from '@apm/shared';

const valueAt = (data, path) => path.reduce((v, k) => (v == null ? undefined : v[k]), data);

// Works with both zod 3 and 4 issue shapes (zod 4 renamed `type` to `origin` and dropped `received`).
function issueCode(i, data) {
  switch (i.code) {
    case 'invalid_type': { const v = valueAt(data, i.path); return v === undefined || v === null ? 'required' : 'invalid'; }
    case 'too_small': return (i.type ?? i.origin) === 'string' && i.minimum === 1 ? 'required' : 'too_small';
    case 'too_big': return 'too_big';
    case 'custom': return i.message || 'invalid';
    default: return 'invalid';
  }
}

export function parse(schema, data) {
  const r = schema.safeParse(data ?? {});
  if (r.success) return r.data;
  throw Err.validation(r.error.issues.map((i) => ({ path: i.path.join('.'), code: issueCode(i, data ?? {}), ...(i.minimum !== undefined ? { min: Number(i.minimum) } : {}), ...(i.maximum !== undefined ? { max: Number(i.maximum) } : {}) })));
}

export const text = (max = 200) => z.string().trim().max(max);
export const reqText = (max = 200) => z.string().trim().min(1).max(max);
export const optText = (max = 200) => z.string().trim().max(max).optional().default('');
const dp = (n) => (v) => Math.abs(v * 10 ** n - Math.round(v * 10 ** n)) < 1e-6;
export const money = (max = 1e9) => z.coerce.number().finite().min(0).max(max).refine(dp(2), 'too_many_decimals');
export const qty = () => z.coerce.number().finite().gt(0).max(1e7).refine(dp(3), 'too_many_decimals');
export const pct = () => z.coerce.number().finite().min(0).max(100).refine(dp(2), 'too_many_decimals');
export const uuid = () => z.string().uuid();
export const dateStr = () => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'invalid').refine((s) => !Number.isNaN(Date.parse(s)), 'invalid');
export const stateCode = () => z.string().refine(isStateCode, 'invalid_state');
export const email = () => z.string().trim().toLowerCase().email().max(200);
export const password = () => z.string().min(10).max(128);
export const gstin = () => z.preprocess((v) => normalizeGstin(v), z.string().refine(isValidGstin, 'invalid_gstin').nullable());
export const optGstin = () => gstin().optional().default(null);
export const phone = () => z.string().trim().max(20).regex(/^[0-9+\-() ]*$/, 'invalid').optional().default('');
export const method = () => z.enum(['cash', 'upi', 'card', 'bank', 'cheque']);
