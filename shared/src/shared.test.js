import { describe, it, expect } from 'vitest';
import { MR_NUMBER_TABLE } from './words.js';
import {
  computeLine, computeDocument, proportionalReturn, isValidGstin, gstinCheckChar, amountInWords,
  can, permissionsFor, fiscalYear, isStateCode, STATES,
} from './index.js';

describe('computeLine', () => {
  it('exclusive GST, intra-state splits CGST/SGST', () => {
    const l = computeLine({ qty: 2, unitPrice: 500, discountPct: 10, gstRate: 18 }, { intraState: true });
    expect(l).toMatchObject({ gross: 100000, discount: 10000, taxable: 90000, tax: 16200, cgst: 8100, sgst: 8100, igst: 0, total: 106200 });
  });
  it('inter-state uses IGST only', () => {
    const l = computeLine({ qty: 1, unitPrice: 100, gstRate: 28 }, { intraState: false });
    expect(l).toMatchObject({ cgst: 0, sgst: 0, igst: 2800, total: 12800 });
  });
  it('odd paise tax: CGST + SGST always equals tax', () => {
    const l = computeLine({ qty: 1, unitPrice: 0.5, gstRate: 5 }, {});
    expect(l.cgst + l.sgst).toBe(l.tax);
  });
  it('non-GST ignores the rate', () => {
    const l = computeLine({ qty: 3, unitPrice: 10, gstRate: 18 }, { gst: false });
    expect(l.tax).toBe(0);
    expect(l.total).toBe(3000);
  });
  it('tax-inclusive price: total equals the entered amount exactly', () => {
    const l = computeLine({ qty: 1, unitPrice: 118, gstRate: 18 }, { priceIncludesTax: true });
    expect(l).toMatchObject({ taxable: 10000, tax: 1800, total: 11800 });
    const m = computeLine({ qty: 3, unitPrice: 99, gstRate: 18 }, { priceIncludesTax: true });
    expect(m.total).toBe(29700);
    expect(m.gross - m.discount).toBe(m.taxable);
  });
  it('fractional quantity', () => {
    const l = computeLine({ qty: 2.5, unitPrice: 120, gstRate: 18 }, {});
    expect(l.gross).toBe(30000);
  });
});

describe('computeDocument', () => {
  it('rounds off to the nearest rupee and reports the difference', () => {
    const { totals } = computeDocument([{ qty: 1, unitPrice: 99.5, gstRate: 18 }], { roundOff: true });
    expect(totals.total).toBe(11741);
    expect(totals.grand_total).toBe(11700);
    expect(totals.round_off).toBe(-41);
  });
  it('no round-off when disabled', () => {
    const { totals } = computeDocument([{ qty: 1, unitPrice: 99.5, gstRate: 18 }], { roundOff: false });
    expect(totals.grand_total).toBe(totals.total);
    expect(totals.round_off).toBe(0);
  });
  it('totals equal the sum of lines', () => {
    const { lines, totals } = computeDocument([
      { qty: 3, unitPrice: 33.33, discountPct: 5, gstRate: 12 },
      { qty: 7, unitPrice: 17.77, gstRate: 28 },
    ], {});
    expect(totals.total).toBe(lines[0].total + lines[1].total);
    expect(totals.cgst + totals.sgst + totals.igst).toBe(totals.tax);
  });
});

describe('proportionalReturn', () => {
  const line = { taxable: 10000, cgst: 900, sgst: 900, igst: 0 };
  it('returns a proportional share', () => {
    const r = proportionalReturn({ qty: 4, returnedQty: 0, retQty: 1, line, returnedSoFar: { taxable: 0, cgst: 0, sgst: 0, igst: 0 } });
    expect(r).toMatchObject({ taxable: 2500, cgst: 225, sgst: 225, total: 2950 });
  });
  it('the final return takes exactly what is left (no rounding drift)', () => {
    const a = proportionalReturn({ qty: 3, returnedQty: 0, retQty: 1, line, returnedSoFar: { taxable: 0, cgst: 0, sgst: 0, igst: 0 } });
    const b = proportionalReturn({ qty: 3, returnedQty: 1, retQty: 1, line, returnedSoFar: a });
    const merged = { taxable: a.taxable + b.taxable, cgst: a.cgst + b.cgst, sgst: a.sgst + b.sgst, igst: 0 };
    const c = proportionalReturn({ qty: 3, returnedQty: 2, retQty: 1, line, returnedSoFar: merged });
    expect(a.taxable + b.taxable + c.taxable).toBe(10000);
    expect(a.cgst + b.cgst + c.cgst).toBe(900);
    expect(a.sgst + b.sgst + c.sgst).toBe(900);
  });
  it('rejects returning more than remaining', () => {
    expect(proportionalReturn({ qty: 2, returnedQty: 1, retQty: 2, line, returnedSoFar: { taxable: 0, cgst: 0, sgst: 0, igst: 0 } })).toBeNull();
  });
});

describe('GSTIN', () => {
  it('accepts the well-known sample GSTIN', () => {
    expect(isValidGstin('27AAPFU0939F1ZV')).toBe(true);
  });
  it('round-trips a generated check character', () => {
    const base = '27ABCDE1234F1Z';
    expect(isValidGstin(base + gstinCheckChar(base))).toBe(true);
  });
  it('rejects wrong checksum, bad format and bad state code', () => {
    expect(isValidGstin('27AAPFU0939F1ZX')).toBe(false);
    expect(isValidGstin('NOTAGSTIN')).toBe(false);
    expect(isValidGstin('00AAPFU0939F1ZV')).toBe(false);
  });
});

describe('amountInWords', () => {
  it('English, Indian grouping', () => {
    expect(amountInWords(12345600)).toBe('Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six Only');
    expect(amountInWords(10050)).toBe('Rupees One Hundred and Fifty Paise Only');
    expect(amountInWords(0)).toBe('Rupees Zero Only');
    expect(amountInWords(250000000)).toBe('Rupees Twenty Five Lakh Only');
  });
  it('Marathi produces Devanagari text for all values 1-99', () => {
    for (let i = 1; i <= 99; i++) {
      const s = amountInWords(i * 100, 'mr');
      expect(s).toMatch(/^[\u0900-\u097F\s]+$/);
      expect(s.endsWith('रुपये फक्त')).toBe(true);
    }
    expect(amountInWords(150000, 'mr')).toBe('एक हजार पाचशे रुपये फक्त');
    expect(MR_NUMBER_TABLE.length).toBe(100);
    expect(new Set(MR_NUMBER_TABLE.slice(1)).size).toBe(99);
    expect([MR_NUMBER_TABLE[21], MR_NUMBER_TABLE[50], MR_NUMBER_TABLE[75], MR_NUMBER_TABLE[99]]).toEqual(['एकवीस', 'पन्नास', 'पंच्याहत्तर', 'नव्व्याण्णव']);
  });
});

describe('permissions & misc', () => {
  it('owner can do everything; roles are restricted', () => {
    expect(can('owner', 'anything:at-all')).toBe(true);
    expect(can('billing', 'sales:write')).toBe(true);
    expect(can('billing', 'purchases:write')).toBe(false);
    expect(can('stock', 'sales:write')).toBe(false);
    expect(can('stock', 'stock:adjust')).toBe(true);
    expect(can('manager', 'team:manage')).toBe(false);
    expect(can('manager', 'backup:manage')).toBe(false);
    expect(permissionsFor('nobody')).toEqual([]);
  });
  it('financial year', () => {
    expect(fiscalYear('2026-03-31')).toBe('25-26');
    expect(fiscalYear('2026-04-01')).toBe('26-27');
    expect(fiscalYear('2026-12-10')).toBe('26-27');
  });
  it('state codes', () => {
    expect(isStateCode('27')).toBe(true);
    expect(isStateCode('25')).toBe(false);
    expect(STATES.every((s) => s.mr && s.en)).toBe(true);
  });
});
