import { Err } from '../errors.js';

/** Lock the given products (stable order -> no deadlocks) and return them keyed by id. */
export async function lockProducts(client, ids) {
  const uniq = [...new Set(ids)].sort();
  const { rows } = await client.query('SELECT * FROM products WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [uniq]);
  return new Map(rows.map((r) => [r.id, r]));
}

/** Apply a stock change and write the ledger row. Product row must already be locked. */
export async function moveStock(client, ctx, { productId, delta, type, refType = null, refId = null, note = '' }) {
  const { rows: [p] } = await client.query(
    'UPDATE products SET stock_qty = stock_qty + $2, updated_at = now() WHERE id = $1 RETURNING stock_qty, name, product_code',
    [productId, delta]);
  await client.query(
    `INSERT INTO stock_movements (product_id, movement_type, qty_change, qty_after, reference_type, reference_id, note, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [productId, type, delta, p.stock_qty, refType, refId, note, ctx?.user?.id ?? null]);
  return p.stock_qty;
}

export function assertStock(products, needs) {
  // needs: Map productId -> required qty
  const short = [];
  for (const [id, qty] of needs) {
    const p = products.get(id);
    if (!p) throw Err.notFound('Product');
    if (Number(p.stock_qty) + 1e-9 < qty) short.push({ product_id: id, name: p.name, product_code: p.product_code, available: Number(p.stock_qty), requested: qty });
  }
  if (short.length) throw Err.insufficientStock(short);
}
