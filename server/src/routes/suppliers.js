import { query } from '../db.js';
import { optText } from '../validate.js';
import { partyRouter } from './party.js';

export default partyRouter({
  table: 'suppliers', view: 'supplier_balances', idCol: 'supplier_id', entity: 'supplier',
  readPerm: 'suppliers:read', writePerm: 'suppliers:write',
  extra: { contact_person: optText(100) },
  statement: async (id) => {
    const { rows: [s] } = await query('SELECT t.*, b.outstanding FROM suppliers t JOIN supplier_balances b ON b.supplier_id = t.id WHERE t.id = $1', [id]);
    if (!s) return null;
    const invoices = (await query(
      `SELECT id, purchase_no, supplier_invoice_no, invoice_date, grand_total, return_total, amount_paid, refund_received, balance_due, payment_status
         FROM purchases WHERE supplier_id = $1 ORDER BY invoice_date DESC, created_at DESC LIMIT 200`, [id])).rows;
    const payments = (await query(
      `SELECT p.id, p.kind, p.amount, p.method, p.reference_no, p.paid_at, p.purchase_id, pu.purchase_no
         FROM payments p LEFT JOIN purchases pu ON pu.id = p.purchase_id WHERE p.supplier_id = $1 OR pu.supplier_id = $1
        ORDER BY p.paid_at DESC LIMIT 200`, [id])).rows;
    return { supplier: s, invoices, payments };
  },
});
