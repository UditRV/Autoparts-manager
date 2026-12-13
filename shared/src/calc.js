// All money is handled in integer paise to avoid floating point drift.
// Quantities are handled in thousandths (3 decimal places, e.g. litres).

export const toPaise = (n) => Math.round(Number(n) * 100);
export const fromPaise = (p) => p / 100;
export const toMilli = (n) => Math.round(Number(n) * 1000);
export const toBp = (pct) => Math.round(Number(pct) * 100); // percent -> basis points

const split = (tax, intraState) => {
  if (!intraState) return { cgst: 0, sgst: 0, igst: tax };
  const cgst = Math.floor(tax / 2);
  return { cgst, sgst: tax - cgst, igst: 0 };
};

/**
 * Compute one document line.
 * qty/unitPrice/discountPct/gstRate are plain numbers (rupees, percent).
 * Returns integer paise.
 */
export function computeLine({ qty, unitPrice, discountPct = 0, gstRate = 0 }, { gst = true, intraState = true, priceIncludesTax = false } = {}) {
  const qtyMilli = toMilli(qty);
  const price = toPaise(unitPrice);
  const discBp = toBp(discountPct);
  const rateBp = gst ? toBp(gstRate) : 0;
  const entered = Math.round((qtyMilli * price) / 1000); // as typed (incl. tax if priceIncludesTax)
  let gross, discount, taxable, tax;
  if (priceIncludesTax && rateBp > 0) {
    const afterDisc = entered - Math.round((entered * discBp) / 10000);
    taxable = Math.round((afterDisc * 10000) / (10000 + rateBp));
    tax = afterDisc - taxable;
    gross = Math.round((entered * 10000) / (10000 + rateBp));
    discount = gross - taxable;
  } else {
    gross = entered;
    discount = Math.round((gross * discBp) / 10000);
    taxable = gross - discount;
    tax = Math.round((taxable * rateBp) / 10000);
  }
  const { cgst, sgst, igst } = split(tax, intraState);
  return { gross, discount, taxable, tax, cgst, sgst, igst, total: taxable + tax };
}

/** Compute a whole document with round-off. */
export function computeDocument(items, opts = {}) {
  const { roundOff = false } = opts;
  const lines = items.map((it) => computeLine(it, opts));
  const sum = (k) => lines.reduce((a, l) => a + l[k], 0);
  const totals = {
    subtotal: sum('gross'),
    discount: sum('discount'),
    taxable: sum('taxable'),
    cgst: sum('cgst'),
    sgst: sum('sgst'),
    igst: sum('igst'),
    tax: sum('tax'),
    total: sum('total'),
  };
  totals.round_off = roundOff ? Math.round(totals.total / 100) * 100 - totals.total : 0;
  totals.grand_total = totals.total + totals.round_off;
  return { lines, totals };
}

/** Proportional share of a posted line for a (partial) return. */
export function proportionalReturn({ qty, returnedQty, retQty, line, returnedSoFar }) {
  // line / returnedSoFar: { taxable, cgst, sgst, igst } in paise
  const remaining = toMilli(qty) - toMilli(returnedQty);
  const rq = toMilli(retQty);
  if (rq <= 0 || rq > remaining) return null;
  const share = (whole, done) => (rq === remaining ? whole - done : Math.round((whole * rq) / toMilli(qty)));
  const taxable = share(line.taxable, returnedSoFar.taxable);
  const cgst = share(line.cgst, returnedSoFar.cgst);
  const sgst = share(line.sgst, returnedSoFar.sgst);
  const igst = share(line.igst, returnedSoFar.igst);
  const tax = cgst + sgst + igst;
  return { taxable, cgst, sgst, igst, tax, total: taxable + tax };
}
