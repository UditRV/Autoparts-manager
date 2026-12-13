import { query, closePool } from '../db.js';
import { migrate } from './migrate.js';
import { isMain } from './util.js';

// Reference data only (safe to run many times). Add --demo for sample products/customers/suppliers to try the app.
const CATEGORIES = [
  ['Engine Parts', 'इंजिन पार्ट्स'], ['Filters', 'फिल्टर'], ['Brake System', 'ब्रेक सिस्टीम'], ['Suspension & Steering', 'सस्पेंशन व स्टेअरिंग'],
  ['Electrical', 'इलेक्ट्रिकल'], ['Lubricants & Oils', 'ऑइल व वंगण'], ['Batteries', 'बॅटरी'], ['Tyres & Tubes', 'टायर व ट्यूब'],
  ['Clutch & Transmission', 'क्लच व ट्रान्समिशन'], ['Cooling System', 'कूलिंग सिस्टीम'], ['Lighting', 'लाइटिंग'], ['Body Parts', 'बॉडी पार्ट्स'],
  ['Accessories', 'अॅक्सेसरीज'],
];

export async function seedReference() {
  let added = 0;
  for (const [name, name_mr] of CATEGORIES) {
    const r = await query('INSERT INTO categories (name, name_mr) VALUES ($1,$2) ON CONFLICT (lower(name)) DO NOTHING', [name, name_mr]);
    added += r.rowCount;
  }
  return added;
}

export async function seedDemo() {
  const cat = async (n) => (await query('SELECT id FROM categories WHERE lower(name) = lower($1)', [n])).rows[0]?.id ?? null;
  const items = [
    ['DEMO-OF1', 'Oil Filter', 'Bosch', 'OF-100', 'Filters', 'Swift, Baleno, i20', '8421', 18, 'pcs', 95, 150, 25, 5, 'A1'],
    ['DEMO-BP1', 'Brake Pad Front', 'Brembo', 'BP-210', 'Brake System', 'Bolero, Scorpio', '8708', 18, 'set', 640, 950, 12, 4, 'B2'],
    ['DEMO-EO1', 'Engine Oil 5W-30 (1L)', 'Castrol', 'EO-530', 'Lubricants & Oils', 'All petrol cars', '2710', 18, 'litre', 380, 520, 40, 10, 'C1'],
    ['DEMO-SP1', 'Spark Plug', 'NGK', 'SP-77', 'Engine Parts', 'Activa, Splendor, Pulsar', '8511', 18, 'pcs', 70, 120, 60, 15, 'A3'],
  ];
  let n = 0;
  for (const [code, name, brand, part, catName, veh, hsn, gst, unit, buy, sell, qty, reorder, rack] of items) {
    const r = await query(
      `INSERT INTO products (product_code, name, brand, part_number, category_id, vehicle_compatibility, hsn_code, gst_rate, unit, purchase_price, selling_price, reorder_level, rack_location)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (lower(product_code)) DO NOTHING RETURNING id`,
      [code, name, brand, part, await cat(catName), veh, hsn, gst, unit, buy, sell, reorder, rack]);
    if (r.rowCount) {
      await query(`INSERT INTO stock_movements (product_id, movement_type, qty_change, qty_after, note) VALUES ($1,'opening',$2,$2,'Demo opening stock')`, [r.rows[0].id, qty]);
      await query('UPDATE products SET stock_qty = $2 WHERE id = $1', [r.rows[0].id, qty]);
      n++;
    }
  }
  await query(`INSERT INTO customers (name, phone, state_code) SELECT 'Demo Garage', '9000000001', '27' WHERE NOT EXISTS (SELECT 1 FROM customers WHERE name = 'Demo Garage')`);
  await query(`INSERT INTO suppliers (name, phone, state_code) VALUES ('Demo Distributors', '9000000002', '27') ON CONFLICT (lower(name)) DO NOTHING`);
  return n;
}

if (isMain(import.meta.url)) {
  (async () => {
    await migrate({ log: () => {} });
    console.log(`Categories added: ${await seedReference()}`);
    if (process.argv.includes('--demo')) console.log(`Demo products added: ${await seedDemo()}`);
    await closePool();
  })().catch((e) => { console.error(e.message); process.exit(1); });
}
