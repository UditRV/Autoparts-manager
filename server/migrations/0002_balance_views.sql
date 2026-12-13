-- Running balances. Positive = the other party owes the shop (customers) / the shop owes them (suppliers).
CREATE VIEW customer_balances AS
SELECT c.id AS customer_id,
       c.opening_balance,
       COALESCE(op.paid, 0)  AS opening_paid,
       COALESCE(s.due, 0)    AS invoices_due,
       c.opening_balance - COALESCE(op.paid, 0) + COALESCE(s.due, 0) AS outstanding
  FROM customers c
  LEFT JOIN (SELECT customer_id, SUM(amount) AS paid FROM payments
              WHERE kind = 'customer_receipt' AND sale_id IS NULL GROUP BY customer_id) op ON op.customer_id = c.id
  LEFT JOIN (SELECT customer_id, SUM(balance_due) AS due FROM sales
              WHERE customer_id IS NOT NULL GROUP BY customer_id) s ON s.customer_id = c.id;

CREATE VIEW supplier_balances AS
SELECT sp.id AS supplier_id,
       sp.opening_balance,
       COALESCE(op.paid, 0)  AS opening_paid,
       COALESCE(p.due, 0)    AS invoices_due,
       sp.opening_balance - COALESCE(op.paid, 0) + COALESCE(p.due, 0) AS outstanding
  FROM suppliers sp
  LEFT JOIN (SELECT supplier_id, SUM(amount) AS paid FROM payments
              WHERE kind = 'supplier_payment' AND purchase_id IS NULL GROUP BY supplier_id) op ON op.supplier_id = sp.id
  LEFT JOIN (SELECT supplier_id, SUM(balance_due) AS due FROM purchases GROUP BY supplier_id) p ON p.supplier_id = sp.id;
