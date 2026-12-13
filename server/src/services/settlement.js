import { toPaise, fromPaise, proportionalReturn, toMilli } from '@apm/shared';
import { Err } from '../errors.js';
import { audit } from '../lib/audit.js';
import { nextDocNo } from '../lib/numbering.js';
import { lockProducts, moveStock, assertStock } from './stock.js';

// The sales side and the purchases side are mirror images; this table lets one implementation serve both.
export const SIDES = {
  sale: {
    label: 'Sale', doc: 'sales', items: 'sale_items', ret: 'sale_returns', retItems: 'sale_return_items', docFk: 'sale_id', itemFk: 'sale_item_id',
    paid: 'amount_received', refunded: 'refunded_total', payKind: 'customer_receipt', refundKind: 'customer_refund', partyCol: 'customer_id',
    partyTable: 'customers', numCol: 'invoice_no', retSeries: 'sale_return', stockType: 'sale_return', stockSign: +1, entity: 'sale',
  },
  purchase: {
    label: 'Purchase', doc: 'purchases', items: 'purchase_items', ret: 'purchase_returns', retItems: 'purchase_return_items', docFk: 'purchase_id', itemFk: 'purchase_item_id',
    paid: 'amount_paid', refunded: 'refund_received', payKind: 'supplier_payment', refundKind: 'supplier_refund', partyCol: 'supplier_id',
    partyTable: 'suppliers', numCol: 'purchase_no', retSeries: 'purchase_return', stockType: 'purchase_return', stockSign: -1, entity: 'purchase',
  },
};

const today = async (c) => (await c.query('SELECT current_date::text AS d')).rows[0].d;

async function lockDoc(c, side, id) {
  const { rows: [d] } = await c.query(`SELECT * FROM ${side.doc} WHERE id = $1 FOR UPDATE`, [id]);
  if (!d) throw Err.notFound(side.label);
  return d;
}

const insertPayment = (c, side, ctx, { kind, docId, partyId, amount, method, reference_no = '', note = '' }) =>
  c.query(
    `INSERT INTO payments (kind, ${side.docFk}, ${side.partyCol}, amount, method, reference_no, note, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [kind, docId, partyId, fromPaise(amount), method, reference_no, note, ctx.user.id]).then((r) => r.rows[0]);

/** Record money received (sales) / paid (purchases) against one document. */
export async function settle(c, side, ctx, id, { amount, method, reference_no, note }) {
  const d = await lockDoc(c, side, id);
  const amt = toPaise(amount);
  const due = toPaise(d.balance_due);
  if (due <= 0) throw Err.invalid('NOTHING_DUE', 'Nothing is due on this document');
  if (amt > due) throw Err.overpayment(fromPaise(due));
  await c.query(`UPDATE ${side.doc} SET ${side.paid} = ${side.paid} + $2 WHERE id = $1`, [id, fromPaise(amt)]);
  const pay = await insertPayment(c, side, ctx, { kind: side.payKind, docId: id, partyId: d[side.partyCol], amount: amt, method, reference_no, note });
  await audit(c, ctx, 'payment_recorded', side.entity, id, { number: d[side.numCol], amount: fromPaise(amt), method, balance_after: fromPaise(due - amt) });
  return pay;
}

/** Pay back money when a document is overpaid because of returns. */
export async function refund(c, side, ctx, id, { amount, method, reference_no, note }) {
  const d = await lockDoc(c, side, id);
  const amt = toPaise(amount);
  const credit = -toPaise(d.balance_due);
  if (credit <= 0) throw Err.invalid('NO_CREDIT', 'There is no credit to refund on this document');
  if (amt > credit) throw Err.overpayment(fromPaise(credit));
  await c.query(`UPDATE ${side.doc} SET ${side.refunded} = ${side.refunded} + $2 WHERE id = $1`, [id, fromPaise(amt)]);
  const pay = await insertPayment(c, side, ctx, { kind: side.refundKind, docId: id, partyId: d[side.partyCol], amount: amt, method, reference_no, note });
  await audit(c, ctx, 'refund_recorded', side.entity, id, { number: d[side.numCol], amount: fromPaise(amt), method });
  return pay;
}

/** One lump-sum payment from/to a customer/supplier, applied to the opening balance first, then oldest documents first. */
export async function settleOnAccount(c, side, ctx, partyId, { amount, method, reference_no, note }) {
  const { rows: [party] } = await c.query(`SELECT * FROM ${side.partyTable} WHERE id = $1 FOR UPDATE`, [partyId]);
  if (!party) throw Err.notFound(side.partyTable === 'customers' ? 'Customer' : 'Supplier');
  const amt = toPaise(amount);
  const { rows: [op] } = await c.query(
    `SELECT COALESCE(SUM(amount),0) AS paid FROM payments WHERE kind = $1 AND ${side.docFk} IS NULL AND ${side.partyCol} = $2`, [side.payKind, partyId]);
  let openingLeft = Math.max(0, toPaise(party.opening_balance) - toPaise(op.paid));
  const { rows: docs } = await c.query(
    `SELECT id, ${side.numCol} AS number, balance_due FROM ${side.doc} WHERE ${side.partyCol} = $1 AND balance_due > 0
      ORDER BY invoice_date, created_at, id FOR UPDATE`, [partyId]);
  const capacity = openingLeft + docs.reduce((a, x) => a + toPaise(x.balance_due), 0);
  if (capacity <= 0) throw Err.invalid('NOTHING_DUE', 'Nothing is outstanding');
  if (amt > capacity) throw Err.overpayment(fromPaise(capacity));

  let left = amt;
  const allocations = [];
  if (left > 0 && openingLeft > 0) {
    const part = Math.min(left, openingLeft);
    await insertPayment(c, side, ctx, { kind: side.payKind, docId: null, partyId, amount: part, method, reference_no, note: note || 'Opening balance' });
    allocations.push({ doc_id: null, number: null, amount: fromPaise(part), opening: true });
    left -= part;
  }
  for (const d of docs) {
    if (left <= 0) break;
    const part = Math.min(left, toPaise(d.balance_due));
    await c.query(`UPDATE ${side.doc} SET ${side.paid} = ${side.paid} + $2 WHERE id = $1`, [d.id, fromPaise(part)]);
    await insertPayment(c, side, ctx, { kind: side.payKind, docId: d.id, partyId, amount: part, method, reference_no, note });
    allocations.push({ doc_id: d.id, number: d.number, amount: fromPaise(part) });
    left -= part;
  }
  await audit(c, ctx, 'payment_on_account', side.partyTable === 'customers' ? 'customer' : 'supplier', partyId, { amount: fromPaise(amt), method, allocations: allocations.length });
  return { amount: fromPaise(amt), allocations, outstanding_after: fromPaise(capacity - amt) };
}

/** Partial or full return of a sale (credit note) or purchase (debit note). */
export async function createReturn(c, side, ctx, id, input) {
  const d = await lockDoc(c, side, id);
  const { rows: [shop] } = await c.query('SELECT invoice_prefix FROM shop_settings WHERE id = 1');
  const items = (await c.query(`SELECT * FROM ${side.items} WHERE ${side.docFk} = $1 ORDER BY line_no FOR UPDATE`, [id])).rows;
  const byId = new Map(items.map((i) => [i.id, i]));
  const seen = new Set();
  for (const it of input.items) {
    if (seen.has(it.item_id)) throw Err.validation([{ path: 'items', code: 'duplicate' }]);
    seen.add(it.item_id);
    if (!byId.has(it.item_id)) throw Err.notFound('Line item');
  }
  const prev = new Map((await c.query(
    `SELECT ${side.itemFk} AS item_id, SUM(taxable_value) AS taxable, SUM(cgst) AS cgst, SUM(sgst) AS sgst, SUM(igst) AS igst
       FROM ${side.retItems} WHERE ${side.itemFk} = ANY($1::uuid[]) GROUP BY 1`, [items.map((i) => i.id)])).rows.map((r) => [r.item_id, r]));

  const rows = [];
  for (const it of input.items) {
    const li = byId.get(it.item_id);
    const done = prev.get(li.id);
    const share = proportionalReturn({
      qty: Number(li.qty), returnedQty: Number(li.returned_qty), retQty: it.qty,
      line: { taxable: toPaise(li.taxable_value), cgst: toPaise(li.cgst), sgst: toPaise(li.sgst), igst: toPaise(li.igst) },
      returnedSoFar: { taxable: toPaise(done?.taxable ?? 0), cgst: toPaise(done?.cgst ?? 0), sgst: toPaise(done?.sgst ?? 0), igst: toPaise(done?.igst ?? 0) },
    });
    if (!share) throw Err.invalid('RETURN_EXCEEDS', `Only ${Number(li.qty) - Number(li.returned_qty)} of ${li.product_name} can still be returned`, { item_id: li.id, remaining: Number(li.qty) - Number(li.returned_qty) });
    rows.push({ li, qty: it.qty, restock: it.restock !== false, share });
  }

  // stock effects
  const stockNeeds = new Map();
  for (const r of rows) if (side.stockSign < 0 || r.restock) stockNeeds.set(r.li.product_id, (stockNeeds.get(r.li.product_id) ?? 0) + r.qty);
  const products = await lockProducts(c, [...stockNeeds.keys()]);
  if (side.stockSign < 0) assertStock(products, stockNeeds); // returning goods to a supplier needs the goods in stock

  const lines = rows.reduce((a, r) => a + r.share.total, 0);
  const cap = toPaise(d.grand_total) - toPaise(d.return_total);
  if (cap <= 0) throw Err.invalid('NOTHING_TO_RETURN', 'This document has already been fully returned');
  const fullyReturned = items.every((li) => {
    const r = rows.find((x) => x.li.id === li.id);
    return toMilli(li.returned_qty) + (r ? toMilli(r.qty) : 0) === toMilli(li.qty);
  });
  const retTotal = fullyReturned ? cap : Math.min(lines, cap); // final return also reverses the invoice round-off
  if (retTotal <= 0) throw Err.validation([{ path: 'items', code: 'invalid_total' }]);
  const roundOff = retTotal - lines;

  const refundAmt = toPaise(input.refund_amount ?? 0);
  if (refundAmt > 0) {
    const balanceAfter = toPaise(d.grand_total) - (toPaise(d.return_total) + retTotal) - toPaise(d[side.paid]) + toPaise(d[side.refunded]);
    const credit = Math.max(0, -balanceAfter);
    if (refundAmt > credit) throw Err.overpayment(fromPaise(credit));
  }

  const date = await today(c);
  const returnNo = await nextDocNo(c, side.retSeries, date, shop.invoice_prefix);
  const sum = (k) => rows.reduce((a, r) => a + r.share[k], 0);
  const { rows: [ret] } = await c.query(
    `INSERT INTO ${side.ret} (return_no, ${side.docFk}, return_date, taxable_total, cgst_total, sgst_total, igst_total, round_off, return_total, refund_amount, refund_method, reason, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [returnNo, id, date, fromPaise(sum('taxable')), fromPaise(sum('cgst')), fromPaise(sum('sgst')), fromPaise(sum('igst')), fromPaise(roundOff), fromPaise(retTotal),
      fromPaise(refundAmt), refundAmt > 0 ? input.refund_method : null, input.reason ?? '', ctx.user.id]);

  for (const r of rows) {
    const restockCol = side.entity === 'sale' ? ', restocked' : '';
    const restockVal = side.entity === 'sale' ? ',$11' : '';
    await c.query(
      `INSERT INTO ${side.retItems} (${side.ret === 'sale_returns' ? 'sale_return_id' : 'purchase_return_id'}, ${side.itemFk}, product_id, qty, taxable_value, cgst, sgst, igst, tax_amount, line_total${restockCol})
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10${restockVal})`,
      [ret.id, r.li.id, r.li.product_id, r.qty, fromPaise(r.share.taxable), fromPaise(r.share.cgst), fromPaise(r.share.sgst), fromPaise(r.share.igst), fromPaise(r.share.tax), fromPaise(r.share.total),
        ...(side.entity === 'sale' ? [r.restock] : [])]);
    await c.query(`UPDATE ${side.items} SET returned_qty = returned_qty + $2 WHERE id = $1`, [r.li.id, r.qty]);
  }
  for (const [pid, qty] of stockNeeds) {
    await moveStock(c, ctx, { productId: pid, delta: side.stockSign * qty, type: side.stockType, refType: side.entity === 'sale' ? 'sale_return' : 'purchase_return', refId: ret.id, note: returnNo });
  }
  await c.query(`UPDATE ${side.doc} SET return_total = return_total + $2, ${side.refunded} = ${side.refunded} + $3 WHERE id = $1`, [id, fromPaise(retTotal), fromPaise(refundAmt)]);
  if (refundAmt > 0) await insertPayment(c, side, ctx, { kind: side.refundKind, docId: id, partyId: d[side.partyCol], amount: refundAmt, method: input.refund_method, note: returnNo });
  await audit(c, ctx, `${side.entity}_return_created`, side.entity, id, { return_no: returnNo, number: d[side.numCol], total: fromPaise(retTotal), refund: fromPaise(refundAmt), lines: rows.length });
  return ret.id;
}
