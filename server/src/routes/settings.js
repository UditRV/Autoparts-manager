import { Router } from 'express';
import { z } from 'zod';
import { query, tx } from '../db.js';
import { Err } from '../errors.js';
import { parse, text, optText, stateCode, optGstin } from '../validate.js';
import { audit, ctxOf } from '../lib/audit.js';
import { requireAuth, requirePerm } from '../middleware/auth.js';
import { stateName } from '@apm/shared';

const r = Router();

const shape = (s) => ({ ...s, state_name: stateName(s.state_code, 'en'), state_name_mr: stateName(s.state_code, 'mr') });

r.get('/', requireAuth, async (_req, res) => {
  const { rows: [s] } = await query('SELECT * FROM shop_settings WHERE id = 1');
  res.json(shape(s));
});

const schema = z.object({
  shop_name: z.string().trim().min(1).max(150),
  shop_name_mr: optText(150),
  owner_name: optText(100),
  phone: optText(30),
  email: optText(150),
  address: optText(500),
  address_mr: optText(500),
  gstin: optGstin(),
  state_code: stateCode(),
  invoice_prefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,3}$/, 'invalid'),
  round_off_enabled: z.boolean(),
  default_price_inclusive: z.boolean(),
  bank_details: optText(500),
  invoice_terms: optText(1000),
  invoice_terms_mr: optText(1000),
});

r.put('/', requirePerm('settings:manage'), async (req, res) => {
  const b = parse(schema, req.body);
  if (b.gstin && b.gstin.slice(0, 2) !== b.state_code) throw Err.validation([{ path: 'gstin', code: 'gstin_state_mismatch' }]);
  const out = await tx(async (c) => {
    const { rows: [before] } = await c.query('SELECT * FROM shop_settings WHERE id = 1 FOR UPDATE');
    const { rows: [s] } = await c.query(
      `UPDATE shop_settings SET shop_name=$1, shop_name_mr=$2, owner_name=$3, phone=$4, email=$5, address=$6, address_mr=$7,
              gstin=$8, state_code=$9, state=$10, invoice_prefix=$11, round_off_enabled=$12, default_price_inclusive=$13,
              bank_details=$14, invoice_terms=$15, invoice_terms_mr=$16, updated_at=now()
        WHERE id = 1 RETURNING *`,
      [b.shop_name, b.shop_name_mr, b.owner_name, b.phone, b.email, b.address, b.address_mr, b.gstin, b.state_code,
        stateName(b.state_code, 'en'), b.invoice_prefix, b.round_off_enabled, b.default_price_inclusive, b.bank_details, b.invoice_terms, b.invoice_terms_mr]);
    const changed = Object.keys(b).filter((k) => String(before[k] ?? '') !== String(s[k] ?? ''));
    await audit(c, ctxOf(req), 'settings_updated', 'settings', '1', { changed });
    return s;
  });
  res.json(shape(out));
});

export default r;
