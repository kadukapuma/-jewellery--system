-- Advance orders: a customer picks pieces they cannot pay for yet. The shop takes an advance and keeps the
-- pieces aside (items.status = 'reserved': still shop stock, but not for sale). More payments come in over time.
-- When the customer has paid the price at the gold rate of the day they collect, the pieces go out on a normal bill.
-- If the customer backs out, the order is cancelled: the shop may keep a deduction, the rest is refunded
-- (cash / bank, money out) or kept as the customer's advance.
-- New databases made from schema.sql already have this. Run once:
--   mysql -u root -p jewellery_system < database/migrations/2026-12-20-advance-orders.sql

CREATE TABLE advance_orders (
  id                   INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_no             VARCHAR(30) NOT NULL UNIQUE,     -- ADV-000001
  customer_id          INT UNSIGNED NOT NULL,
  order_date           DATE NOT NULL,
  promised_date        DATE NULL,                       -- when the customer said they would pay in full
  notes                VARCHAR(255) NULL,
  status               ENUM('active','released','cancelled') NOT NULL DEFAULT 'active',
  sale_id              INT UNSIGNED NULL,               -- the bill the pieces went out on
  released_date        DATE NULL,
  cancel_date          DATE NULL,
  deduction            DECIMAL(14,2) NOT NULL DEFAULT 0,-- kept by the shop when cancelled
  refund_mode          ENUM('cash','credit') NULL,      -- cash = money given back; credit = customer's advance
  refund_method        ENUM('cash','card','bank_transfer','cheque') NULL,
  bank_account_id      INT UNSIGNED NULL,               -- account the refund was paid from (not cash)
  reference_no         VARCHAR(50) NULL,
  refund_amount        DECIMAL(14,2) NOT NULL DEFAULT 0,-- money given back (cash book: money out)
  credited_amount      DECIMAL(14,2) NOT NULL DEFAULT 0,-- left with the shop as the customer's advance
  cancel_reason        VARCHAR(255) NULL,
  created_by           INT UNSIGNED NOT NULL,
  created_at           TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ao_customer     FOREIGN KEY (customer_id)     REFERENCES customers(id),
  CONSTRAINT fk_ao_sale         FOREIGN KEY (sale_id)         REFERENCES sales(id),
  CONSTRAINT fk_ao_bank_account FOREIGN KEY (bank_account_id) REFERENCES bank_accounts(id),
  CONSTRAINT fk_ao_user         FOREIGN KEY (created_by)      REFERENCES users(id),
  INDEX idx_ao_status (status, order_date),
  INDEX idx_ao_customer (customer_id)
) ENGINE=InnoDB;

CREATE TABLE advance_order_lines (
  id                   INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id             INT UNSIGNED NOT NULL,
  item_id              INT UNSIGNED NOT NULL,
  karat_id             INT UNSIGNED NOT NULL,
  price_at_order       DECIMAL(14,2) NOT NULL DEFAULT 0,-- max price when reserved (information only)
  gram_price_at_order  DECIMAL(14,2) NOT NULL DEFAULT 0,
  CONSTRAINT fk_aol_order FOREIGN KEY (order_id) REFERENCES advance_orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_aol_item  FOREIGN KEY (item_id)  REFERENCES items(id),
  CONSTRAINT fk_aol_karat FOREIGN KEY (karat_id) REFERENCES karats(id),
  INDEX idx_aol_order (order_id),
  INDEX idx_aol_item (item_id)
) ENGINE=InnoDB;

-- Advance money is ordinary receipts that point at the order.
-- locked_amount: the part of a cancelled order's receipt that was refunded or kept as a deduction,
-- so it never becomes the customer's free advance.
ALTER TABLE customer_payments
  ADD COLUMN advance_order_id INT UNSIGNED NULL AFTER repair_id,
  ADD COLUMN locked_amount DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER amount,
  ADD CONSTRAINT fk_cp_advance_order FOREIGN KEY (advance_order_id) REFERENCES advance_orders(id);

ALTER TABLE items
  MODIFY COLUMN status ENUM('in_stock','sold','with_craftsman','inactive','reserved') NOT NULL DEFAULT 'in_stock';

INSERT INTO document_sequences (code, prefix) VALUES ('ADV', 'ADV-');

INSERT INTO permissions (code, module, action, description, sort_order) VALUES
  ('advance_orders.view',    'advance_orders', 'view',    'See advance orders (items kept for a customer)', 340),
  ('advance_orders.create',  'advance_orders', 'create',  'Keep items for a customer against an advance',   341),
  ('advance_orders.payment', 'advance_orders', 'payment', 'Take more payments on an advance order',          342),
  ('advance_orders.release', 'advance_orders', 'release', 'Hand over the items on a bill when fully paid',   343),
  ('advance_orders.cancel',  'advance_orders', 'cancel',  'Cancel an advance order and refund it',           344);

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p
WHERE (r.name = 'Manager' AND p.module = 'advance_orders')
   OR (r.name = 'Cashier' AND p.code IN ('advance_orders.view', 'advance_orders.create', 'advance_orders.payment', 'advance_orders.release'));

-- What each customer owes (+) or has in advance (-). A cancelled advance order: the money refunded and the
-- deduction kept are no longer the customer's.
CREATE OR REPLACE VIEW v_customer_balances AS
SELECT c.id AS customer_id, c.name, c.phone, c.credit_limit,
       c.opening_balance
       + COALESCE((SELECT SUM(s.total - s.returned_amount) FROM sales s
                   WHERE s.customer_id = c.id AND s.status = 'completed'), 0)
       + COALESCE((SELECT SUM(r.total_charge) FROM repair_orders r
                   WHERE r.customer_id = c.id AND r.status = 'delivered'), 0)
       - COALESCE((SELECT SUM(p.amount) FROM customer_payments p
                   WHERE p.customer_id = c.id AND p.status = 'active'), 0)
       + COALESCE((SELECT SUM(sr.refund_amount) FROM sales_returns sr
                   WHERE sr.customer_id = c.id AND sr.status = 'active'), 0)
       + COALESCE((SELECT SUM(ao.refund_amount + ao.deduction) FROM advance_orders ao
                   WHERE ao.customer_id = c.id AND ao.status = 'cancelled'), 0)
         AS balance
FROM customers c;
