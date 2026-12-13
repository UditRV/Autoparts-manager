import { query } from '../db.js';
import { partyRouter } from './party.js';

export default partyRouter({
  table: 'customers', view: 'customer_balances', idCol: 'customer_id', entity: 'customer',
  readPerm: 'customers:read', writePerm: 'customers:write',
  statement: async (id) => {
    const { rows: [c] } = await query('SELECT t.*, b.outstanding FROM customers t JOIN customer_balances b ON b.customer_id = t.id WHERE t.id = $1', [id]);
    if (!c) return null;
    const invoices = (await query(
      `SELECT id, invoice_no, invoice_date, grand_total, return_total, amount_received, refunded_total, balance_due, payment_status
         FROM sales WHERE customer_id = $1 ORDER BY invoice_date DESC, created_at DESC LIMIT 200`, [id])).rows;
    const payments = (await query(
      `SELECT p.id, p.kind, p.amount, p.method, p.reference_no, p.paid_at, p.sale_id, s.invoice_no
         FROM payments p LEFT JOIN sales s ON s.id = p.sale_id WHERE p.customer_id = $1 OR s.customer_id = $1
        ORDER BY p.paid_at DESC LIMIT 200`, [id])).rows;
    return { customer: c, invoices, payments };
  },
});
