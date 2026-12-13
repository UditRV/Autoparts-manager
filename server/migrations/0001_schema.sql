-- AutoParts Manager - base schema.  Money: NUMERIC(14,2).  Quantities: NUMERIC(14,3).
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ---------- auth ----------
CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  name          text NOT NULL DEFAULT '',
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('owner','manager','billing','stock')),
  active        boolean NOT NULL DEFAULT true,
  language      text NOT NULL DEFAULT 'en' CHECK (language IN ('en','mr')),
  failed_logins integer NOT NULL DEFAULT 0,
  locked_until  timestamptz,
  last_login_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));
CREATE UNIQUE INDEX users_single_owner ON users ((true)) WHERE role = 'owner';

CREATE TABLE sessions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash          text NOT NULL UNIQUE,
  csrf_token          text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  last_seen_at        timestamptz NOT NULL DEFAULT now(),
  expires_at          timestamptz NOT NULL,
  absolute_expires_at timestamptz NOT NULL,
  ip                  text,
  user_agent          text
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

CREATE TABLE invites (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       text NOT NULL CHECK (kind IN ('invite','reset')),
  email      text NOT NULL,
  name       text NOT NULL DEFAULT '',
  role       text CHECK (role IN ('manager','billing','stock')),
  user_id    uuid REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'invite' OR role IS NOT NULL),
  CHECK (kind <> 'reset'  OR user_id IS NOT NULL)
);

-- ---------- settings, numbering, idempotency ----------
CREATE TABLE shop_settings (
  id                      integer PRIMARY KEY CHECK (id = 1),
  shop_name               text NOT NULL DEFAULT 'My Auto Parts Shop',
  shop_name_mr            text NOT NULL DEFAULT '',
  owner_name              text NOT NULL DEFAULT '',
  phone                   text NOT NULL DEFAULT '',
  email                   text NOT NULL DEFAULT '',
  address                 text NOT NULL DEFAULT '',
  address_mr              text NOT NULL DEFAULT '',
  gstin                   text,
  state                   text NOT NULL DEFAULT 'Maharashtra',
  state_code              text NOT NULL DEFAULT '27',
  invoice_prefix          text NOT NULL DEFAULT 'AP' CHECK (invoice_prefix ~ '^[A-Z0-9]{1,3}$'),
  round_off_enabled       boolean NOT NULL DEFAULT true,
  default_price_inclusive boolean NOT NULL DEFAULT false,
  bank_details            text NOT NULL DEFAULT '',
  invoice_terms           text NOT NULL DEFAULT '',
  invoice_terms_mr        text NOT NULL DEFAULT '',
  updated_at              timestamptz NOT NULL DEFAULT now()
);
INSERT INTO shop_settings (id) VALUES (1);

CREATE TABLE doc_sequences (
  doc_type    text NOT NULL,
  fiscal_year text NOT NULL,
  last_no     integer NOT NULL DEFAULT 0,
  PRIMARY KEY (doc_type, fiscal_year)
);

CREATE TABLE idempotency_keys (
  key        text NOT NULL,
  user_id    uuid NOT NULL,
  scope      text NOT NULL,
  response   jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key, user_id)
);

-- ---------- master data ----------
CREATE TABLE categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  name_mr     text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX categories_name_uq ON categories (lower(name));

CREATE TABLE products (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_code          text NOT NULL,
  name                  text NOT NULL,
  brand                 text NOT NULL DEFAULT '',
  part_number           text NOT NULL DEFAULT '',
  category_id           uuid REFERENCES categories(id) ON DELETE SET NULL,
  vehicle_compatibility text NOT NULL DEFAULT '',
  hsn_code              text NOT NULL DEFAULT '',
  gst_rate              numeric(5,2) NOT NULL DEFAULT 18 CHECK (gst_rate >= 0 AND gst_rate <= 100),
  unit                  text NOT NULL DEFAULT 'pcs',
  purchase_price        numeric(14,2) NOT NULL DEFAULT 0 CONSTRAINT products_purchase_price_nonneg CHECK (purchase_price >= 0),
  selling_price         numeric(14,2) NOT NULL DEFAULT 0 CONSTRAINT products_selling_price_nonneg CHECK (selling_price >= 0),
  stock_qty             numeric(14,3) NOT NULL DEFAULT 0 CONSTRAINT products_stock_nonnegative CHECK (stock_qty >= 0),
  reorder_level         numeric(14,3) NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  rack_location         text NOT NULL DEFAULT '',
  barcode               text,
  active                boolean NOT NULL DEFAULT true,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  search_text           text GENERATED ALWAYS AS (lower(
    product_code || ' ' || name || ' ' || brand || ' ' || part_number || ' ' || vehicle_compatibility || ' ' || coalesce(barcode, '')
  )) STORED
);
CREATE UNIQUE INDEX products_code_uq ON products (lower(product_code));
CREATE UNIQUE INDEX products_barcode_uq ON products (barcode) WHERE barcode IS NOT NULL;
CREATE INDEX products_search_trgm ON products USING gin (search_text gin_trgm_ops);
CREATE INDEX products_category_idx ON products (category_id);
CREATE INDEX products_low_stock_idx ON products (stock_qty) WHERE active;

CREATE TABLE customers (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL,
  phone           text NOT NULL DEFAULT '',
  email           text NOT NULL DEFAULT '',
  gstin           text,
  address         text NOT NULL DEFAULT '',
  state_code      text NOT NULL DEFAULT '27',
  opening_balance numeric(14,2) NOT NULL DEFAULT 0 CHECK (opening_balance >= 0),
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customers_name_idx ON customers (lower(name));
CREATE INDEX customers_phone_idx ON customers (phone);

CREATE TABLE suppliers (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL,
  contact_person  text NOT NULL DEFAULT '',
  phone           text NOT NULL DEFAULT '',
  email           text NOT NULL DEFAULT '',
  gstin           text,
  address         text NOT NULL DEFAULT '',
  state_code      text NOT NULL DEFAULT '27',
  opening_balance numeric(14,2) NOT NULL DEFAULT 0 CHECK (opening_balance >= 0),
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX suppliers_name_uq ON suppliers (lower(name));

-- ---------- sales ----------
CREATE TABLE sales (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_no         text NOT NULL UNIQUE,
  doc_type           text NOT NULL CHECK (doc_type IN ('gst','non_gst')),
  customer_id        uuid REFERENCES customers(id) ON DELETE SET NULL,
  customer_name      text NOT NULL DEFAULT 'Walk-in Customer',
  customer_phone     text NOT NULL DEFAULT '',
  customer_gstin     text,
  customer_address   text NOT NULL DEFAULT '',
  invoice_date       date NOT NULL,
  place_of_supply    text NOT NULL,
  price_includes_tax boolean NOT NULL DEFAULT false,
  subtotal           numeric(14,2) NOT NULL,
  discount_total     numeric(14,2) NOT NULL DEFAULT 0,
  taxable_total      numeric(14,2) NOT NULL,
  cgst_total         numeric(14,2) NOT NULL DEFAULT 0,
  sgst_total         numeric(14,2) NOT NULL DEFAULT 0,
  igst_total         numeric(14,2) NOT NULL DEFAULT 0,
  round_off          numeric(14,2) NOT NULL DEFAULT 0,
  grand_total        numeric(14,2) NOT NULL CHECK (grand_total >= 0),
  payment_method     text NOT NULL DEFAULT 'cash',
  amount_received    numeric(14,2) NOT NULL DEFAULT 0 CHECK (amount_received >= 0),
  refunded_total     numeric(14,2) NOT NULL DEFAULT 0 CHECK (refunded_total >= 0),
  return_total       numeric(14,2) NOT NULL DEFAULT 0,
  notes              text NOT NULL DEFAULT '',
  created_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  -- positive: customer owes the shop; negative: shop owes the customer
  balance_due        numeric(14,2) GENERATED ALWAYS AS (grand_total - return_total - amount_received + refunded_total) STORED,
  payment_status     text GENERATED ALWAYS AS (
    CASE WHEN grand_total > 0 AND return_total >= grand_total THEN 'returned'
         WHEN grand_total - return_total - amount_received + refunded_total <= 0 THEN 'paid'
         WHEN amount_received - refunded_total <= 0 THEN 'credit'
         ELSE 'partial' END) STORED,
  CONSTRAINT sales_refund_le_received CHECK (refunded_total <= amount_received),
  CONSTRAINT sales_return_range CHECK (return_total >= 0 AND return_total <= grand_total)
);
CREATE INDEX sales_date_idx ON sales (invoice_date DESC, created_at DESC);
CREATE INDEX sales_customer_idx ON sales (customer_id);
CREATE INDEX sales_name_trgm ON sales USING gin (lower(customer_name) gin_trgm_ops);

CREATE TABLE sale_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id        uuid NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  line_no        integer NOT NULL,
  product_id     uuid NOT NULL REFERENCES products(id),
  product_code   text NOT NULL,
  product_name   text NOT NULL,
  hsn_code       text NOT NULL DEFAULT '',
  unit           text NOT NULL DEFAULT 'pcs',
  qty            numeric(14,3) NOT NULL CHECK (qty > 0),
  unit_price     numeric(14,2) NOT NULL CHECK (unit_price >= 0),
  discount_pct   numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_pct >= 0 AND discount_pct <= 100),
  gst_rate       numeric(5,2) NOT NULL DEFAULT 0,
  gross          numeric(14,2) NOT NULL,
  discount_amount numeric(14,2) NOT NULL DEFAULT 0,
  taxable_value  numeric(14,2) NOT NULL,
  cgst           numeric(14,2) NOT NULL DEFAULT 0,
  sgst           numeric(14,2) NOT NULL DEFAULT 0,
  igst           numeric(14,2) NOT NULL DEFAULT 0,
  tax_amount     numeric(14,2) NOT NULL DEFAULT 0,
  line_total     numeric(14,2) NOT NULL,
  returned_qty   numeric(14,3) NOT NULL DEFAULT 0,
  CONSTRAINT sale_items_returned_range CHECK (returned_qty >= 0 AND returned_qty <= qty)
);
CREATE INDEX sale_items_sale_idx ON sale_items (sale_id);
CREATE INDEX sale_items_product_idx ON sale_items (product_id);

CREATE TABLE sale_returns (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_no      text NOT NULL UNIQUE,
  sale_id        uuid NOT NULL REFERENCES sales(id),
  return_date    date NOT NULL,
  taxable_total  numeric(14,2) NOT NULL,
  cgst_total     numeric(14,2) NOT NULL DEFAULT 0,
  sgst_total     numeric(14,2) NOT NULL DEFAULT 0,
  igst_total     numeric(14,2) NOT NULL DEFAULT 0,
  round_off      numeric(14,2) NOT NULL DEFAULT 0,
  return_total   numeric(14,2) NOT NULL CHECK (return_total > 0),
  refund_amount  numeric(14,2) NOT NULL DEFAULT 0 CHECK (refund_amount >= 0),
  refund_method  text,
  reason         text NOT NULL DEFAULT '',
  created_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sale_returns_sale_idx ON sale_returns (sale_id);

CREATE TABLE sale_return_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_return_id uuid NOT NULL REFERENCES sale_returns(id) ON DELETE CASCADE,
  sale_item_id   uuid NOT NULL REFERENCES sale_items(id),
  product_id     uuid NOT NULL REFERENCES products(id),
  qty            numeric(14,3) NOT NULL CHECK (qty > 0),
  taxable_value  numeric(14,2) NOT NULL,
  cgst           numeric(14,2) NOT NULL DEFAULT 0,
  sgst           numeric(14,2) NOT NULL DEFAULT 0,
  igst           numeric(14,2) NOT NULL DEFAULT 0,
  tax_amount     numeric(14,2) NOT NULL DEFAULT 0,
  line_total     numeric(14,2) NOT NULL,
  restocked      boolean NOT NULL DEFAULT true
);
CREATE INDEX sale_return_items_ret_idx ON sale_return_items (sale_return_id);
CREATE INDEX sale_return_items_item_idx ON sale_return_items (sale_item_id);

-- ---------- purchases ----------
CREATE TABLE purchases (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_no         text NOT NULL UNIQUE,
  supplier_id         uuid NOT NULL REFERENCES suppliers(id),
  supplier_name       text NOT NULL,
  supplier_gstin      text,
  supplier_invoice_no text,
  invoice_date        date NOT NULL,
  place_of_supply     text NOT NULL,
  doc_type            text NOT NULL DEFAULT 'gst' CHECK (doc_type IN ('gst','non_gst')),
  subtotal            numeric(14,2) NOT NULL,
  discount_total      numeric(14,2) NOT NULL DEFAULT 0,
  taxable_total       numeric(14,2) NOT NULL,
  cgst_total          numeric(14,2) NOT NULL DEFAULT 0,
  sgst_total          numeric(14,2) NOT NULL DEFAULT 0,
  igst_total          numeric(14,2) NOT NULL DEFAULT 0,
  round_off           numeric(14,2) NOT NULL DEFAULT 0,
  grand_total         numeric(14,2) NOT NULL CHECK (grand_total >= 0),
  payment_method      text NOT NULL DEFAULT 'cash',
  amount_paid         numeric(14,2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  refund_received     numeric(14,2) NOT NULL DEFAULT 0 CHECK (refund_received >= 0),
  return_total        numeric(14,2) NOT NULL DEFAULT 0,
  notes               text NOT NULL DEFAULT '',
  created_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  -- positive: shop owes the supplier; negative: supplier owes the shop (credit)
  balance_due         numeric(14,2) GENERATED ALWAYS AS (grand_total - return_total - amount_paid + refund_received) STORED,
  payment_status      text GENERATED ALWAYS AS (
    CASE WHEN grand_total > 0 AND return_total >= grand_total THEN 'returned'
         WHEN grand_total - return_total - amount_paid + refund_received <= 0 THEN 'paid'
         WHEN amount_paid - refund_received <= 0 THEN 'unpaid'
         ELSE 'partial' END) STORED,
  CONSTRAINT purchases_refund_le_paid CHECK (refund_received <= amount_paid),
  CONSTRAINT purchases_return_range CHECK (return_total >= 0 AND return_total <= grand_total)
);
CREATE UNIQUE INDEX purchases_supplier_invoice_uq ON purchases (supplier_id, lower(supplier_invoice_no)) WHERE supplier_invoice_no IS NOT NULL;
CREATE INDEX purchases_date_idx ON purchases (invoice_date DESC, created_at DESC);
CREATE INDEX purchases_supplier_idx ON purchases (supplier_id);

CREATE TABLE purchase_items (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id     uuid NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  line_no         integer NOT NULL,
  product_id      uuid NOT NULL REFERENCES products(id),
  product_code    text NOT NULL,
  product_name    text NOT NULL,
  hsn_code        text NOT NULL DEFAULT '',
  unit            text NOT NULL DEFAULT 'pcs',
  qty             numeric(14,3) NOT NULL CHECK (qty > 0),
  unit_price      numeric(14,2) NOT NULL CHECK (unit_price >= 0),
  discount_pct    numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_pct >= 0 AND discount_pct <= 100),
  gst_rate        numeric(5,2) NOT NULL DEFAULT 0,
  gross           numeric(14,2) NOT NULL,
  discount_amount numeric(14,2) NOT NULL DEFAULT 0,
  taxable_value   numeric(14,2) NOT NULL,
  cgst            numeric(14,2) NOT NULL DEFAULT 0,
  sgst            numeric(14,2) NOT NULL DEFAULT 0,
  igst            numeric(14,2) NOT NULL DEFAULT 0,
  tax_amount      numeric(14,2) NOT NULL DEFAULT 0,
  line_total      numeric(14,2) NOT NULL,
  returned_qty    numeric(14,3) NOT NULL DEFAULT 0,
  CONSTRAINT purchase_items_returned_range CHECK (returned_qty >= 0 AND returned_qty <= qty)
);
CREATE INDEX purchase_items_purchase_idx ON purchase_items (purchase_id);
CREATE INDEX purchase_items_product_idx ON purchase_items (product_id);

CREATE TABLE purchase_returns (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_no       text NOT NULL UNIQUE,
  purchase_id     uuid NOT NULL REFERENCES purchases(id),
  return_date     date NOT NULL,
  taxable_total   numeric(14,2) NOT NULL,
  cgst_total      numeric(14,2) NOT NULL DEFAULT 0,
  sgst_total      numeric(14,2) NOT NULL DEFAULT 0,
  igst_total      numeric(14,2) NOT NULL DEFAULT 0,
  round_off      numeric(14,2) NOT NULL DEFAULT 0,
  return_total    numeric(14,2) NOT NULL CHECK (return_total > 0),
  refund_amount   numeric(14,2) NOT NULL DEFAULT 0 CHECK (refund_amount >= 0),
  refund_method   text,
  reason          text NOT NULL DEFAULT '',
  created_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX purchase_returns_purchase_idx ON purchase_returns (purchase_id);

CREATE TABLE purchase_return_items (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_return_id uuid NOT NULL REFERENCES purchase_returns(id) ON DELETE CASCADE,
  purchase_item_id   uuid NOT NULL REFERENCES purchase_items(id),
  product_id         uuid NOT NULL REFERENCES products(id),
  qty                numeric(14,3) NOT NULL CHECK (qty > 0),
  taxable_value      numeric(14,2) NOT NULL,
  cgst               numeric(14,2) NOT NULL DEFAULT 0,
  sgst               numeric(14,2) NOT NULL DEFAULT 0,
  igst               numeric(14,2) NOT NULL DEFAULT 0,
  tax_amount         numeric(14,2) NOT NULL DEFAULT 0,
  line_total         numeric(14,2) NOT NULL
);
CREATE INDEX purchase_return_items_ret_idx ON purchase_return_items (purchase_return_id);
CREATE INDEX purchase_return_items_item_idx ON purchase_return_items (purchase_item_id);

-- ---------- payments & stock ledger ----------
CREATE TABLE payments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind         text NOT NULL CHECK (kind IN ('customer_receipt','customer_refund','supplier_payment','supplier_refund')),
  sale_id      uuid REFERENCES sales(id),
  purchase_id  uuid REFERENCES purchases(id),
  customer_id  uuid REFERENCES customers(id),
  supplier_id  uuid REFERENCES suppliers(id),
  amount       numeric(14,2) NOT NULL CHECK (amount > 0),
  method       text NOT NULL DEFAULT 'cash',
  reference_no text NOT NULL DEFAULT '',
  note         text NOT NULL DEFAULT '',
  paid_at      timestamptz NOT NULL DEFAULT now(),
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  CHECK (
    (kind IN ('customer_receipt','customer_refund') AND purchase_id IS NULL AND supplier_id IS NULL AND (sale_id IS NOT NULL OR customer_id IS NOT NULL))
    OR
    (kind IN ('supplier_payment','supplier_refund') AND sale_id IS NULL AND customer_id IS NULL AND (purchase_id IS NOT NULL OR supplier_id IS NOT NULL))
  )
);
CREATE INDEX payments_sale_idx ON payments (sale_id);
CREATE INDEX payments_purchase_idx ON payments (purchase_id);
CREATE INDEX payments_customer_idx ON payments (customer_id);
CREATE INDEX payments_supplier_idx ON payments (supplier_id);
CREATE INDEX payments_paid_at_idx ON payments (paid_at DESC);

CREATE TABLE stock_movements (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id    uuid NOT NULL REFERENCES products(id),
  movement_type text NOT NULL CHECK (movement_type IN
    ('opening','purchase','sale','sale_return','purchase_return','adjustment')),
  qty_change    numeric(14,3) NOT NULL CHECK (qty_change <> 0),
  qty_after     numeric(14,3) NOT NULL,
  reference_type text,
  reference_id  uuid,
  note          text NOT NULL DEFAULT '',
  created_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stock_movements_product_idx ON stock_movements (product_id, created_at DESC);
CREATE INDEX stock_movements_created_idx ON stock_movements (created_at DESC);

-- ---------- audit (append-only) ----------
CREATE TABLE audit_logs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid,
  user_email  text,
  action      text NOT NULL,
  entity_type text NOT NULL,
  entity_id   text,
  details     jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip          text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_created_idx ON audit_logs (created_at DESC);
CREATE INDEX audit_entity_idx ON audit_logs (entity_type, entity_id);
CREATE INDEX audit_user_idx ON audit_logs (user_id);

CREATE FUNCTION audit_logs_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only' USING ERRCODE = '42501';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER audit_logs_no_change BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();
