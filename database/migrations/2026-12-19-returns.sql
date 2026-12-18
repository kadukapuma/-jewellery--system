-- Sales returns and purchase returns.
--   Sales return: a customer brings back some items of a bill (part or all). The items go back into stock.
--     The return's value first comes off what is still owed on the bill; anything already paid beyond the
--     new bill total is either refunded (cash / bank, money out) or kept as the customer's advance (credit).
--   Purchase return: items go back to the supplier. Stock goes down. The value first comes off what is still
--     owed on the purchase; anything already paid beyond that is either taken as money back from the supplier
--     (cash / bank, money in) or kept as an advance with the supplier.
-- New databases made from schema.sql already have this. Run once:
--   mysql -u root -p jewellery_system < database/migrations/2026-12-19-returns.sql

ALTER TABLE sales
  ADD COLUMN returned_amount DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER total,      -- = SUM(active sales_returns.total)
  ADD COLUMN refunded_amount DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER paid_amount; -- = SUM(active sales_returns.refund_amount)

ALTER TABLE purchases
  ADD COLUMN returned_amount DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER total_amount,  -- = SUM(active purchase_returns.total_amount)
  ADD COLUMN refund_received DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER paid_amount;   -- = SUM(active purchase_returns.received_amount)

CREATE TABLE sales_returns (
  id                   INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  return_no            VARCHAR(30) NOT NULL UNIQUE,     -- SRT-000001
  sale_id              INT UNSIGNED NOT NULL,
  customer_id          INT UNSIGNED NULL,               -- the bill's customer (NULL = walk-in)
  return_date          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  gross_amount         DECIMAL(14,2) NOT NULL,          -- value of the lines returned (bill discount shared out)
  deduction            DECIMAL(14,2) NOT NULL DEFAULT 0,-- kept by the shop (damage, making charge ...)
  total                DECIMAL(14,2) NOT NULL,          -- gross - deduction: comes off the bill
  refund_mode          ENUM('cash','credit') NOT NULL,  -- cash = money given back; credit = customer's advance
  refund_method        ENUM('cash','card','bank_transfer','cheque') NULL,
  bank_account_id      INT UNSIGNED NULL,               -- account the refund was paid from (not cash)
  reference_no         VARCHAR(50) NULL,
  refund_amount        DECIMAL(14,2) NOT NULL DEFAULT 0,-- money given back (cash book: money out)
  credited_amount      DECIMAL(14,2) NOT NULL DEFAULT 0,-- left with the shop as the customer's advance
  reason               VARCHAR(255) NULL,
  notes                VARCHAR(255) NULL,
  status               ENUM('active','cancelled') NOT NULL DEFAULT 'active',
  cancel_reason        VARCHAR(255) NULL,
  created_by           INT UNSIGNED NOT NULL,
  created_at           TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_sr_sale         FOREIGN KEY (sale_id)         REFERENCES sales(id),
  CONSTRAINT fk_sr_customer     FOREIGN KEY (customer_id)     REFERENCES customers(id),
  CONSTRAINT fk_sr_bank_account FOREIGN KEY (bank_account_id) REFERENCES bank_accounts(id),
  CONSTRAINT fk_sr_user         FOREIGN KEY (created_by)      REFERENCES users(id),
  INDEX idx_sr_date (return_date),
  INDEX idx_sr_sale (sale_id)
) ENGINE=InnoDB;

CREATE TABLE sales_return_lines (
  id                   INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  return_id            INT UNSIGNED NOT NULL,
  sale_line_id         INT UNSIGNED NOT NULL,
  item_id              INT UNSIGNED NOT NULL,
  karat_id             INT UNSIGNED NOT NULL,
  qty                  INT NOT NULL,
  net_weight_g         DECIMAL(10,3) NOT NULL,
  billed_weight_g      DECIMAL(10,3) NOT NULL,
  amount               DECIMAL(14,2) NOT NULL,          -- share of the bill for these pieces
  unit_cost            DECIMAL(14,2) NOT NULL DEFAULT 0,-- from the sale line (profit report)
  CONSTRAINT fk_srl_return    FOREIGN KEY (return_id)    REFERENCES sales_returns(id) ON DELETE CASCADE,
  CONSTRAINT fk_srl_sale_line FOREIGN KEY (sale_line_id) REFERENCES sale_lines(id),
  CONSTRAINT fk_srl_item      FOREIGN KEY (item_id)      REFERENCES items(id),
  CONSTRAINT fk_srl_karat     FOREIGN KEY (karat_id)     REFERENCES karats(id),
  CONSTRAINT chk_srl_qty      CHECK (qty > 0),
  INDEX idx_srl_return (return_id)
) ENGINE=InnoDB;

CREATE TABLE purchase_returns (
  id                   INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  return_no            VARCHAR(30) NOT NULL UNIQUE,     -- PRT-000001
  purchase_id          INT UNSIGNED NOT NULL,
  supplier_id          INT UNSIGNED NOT NULL,
  return_date          DATE NOT NULL,
  total_weight_g       DECIMAL(12,3) NOT NULL DEFAULT 0,
  total_amount         DECIMAL(14,2) NOT NULL,          -- comes off the purchase
  settlement           ENUM('balance','cash') NOT NULL, -- balance = less owed / advance; cash = money back
  method               ENUM('cash','card','bank_transfer','cheque') NULL,
  bank_account_id      INT UNSIGNED NULL,               -- account the money came into (not cash)
  reference_no         VARCHAR(50) NULL,
  received_amount      DECIMAL(14,2) NOT NULL DEFAULT 0,-- money back from the supplier (cash book: money in)
  credited_amount      DECIMAL(14,2) NOT NULL DEFAULT 0,-- left with the supplier as an advance
  reason               VARCHAR(255) NULL,
  notes                VARCHAR(255) NULL,
  status               ENUM('active','cancelled') NOT NULL DEFAULT 'active',
  cancel_reason        VARCHAR(255) NULL,
  created_by           INT UNSIGNED NOT NULL,
  created_at           TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_prt_purchase     FOREIGN KEY (purchase_id)     REFERENCES purchases(id),
  CONSTRAINT fk_prt_supplier     FOREIGN KEY (supplier_id)     REFERENCES suppliers(id),
  CONSTRAINT fk_prt_bank_account FOREIGN KEY (bank_account_id) REFERENCES bank_accounts(id),
  CONSTRAINT fk_prt_user         FOREIGN KEY (created_by)      REFERENCES users(id),
  INDEX idx_prt_date (return_date),
  INDEX idx_prt_purchase (purchase_id)
) ENGINE=InnoDB;

CREATE TABLE purchase_return_lines (
  id                   INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  return_id            INT UNSIGNED NOT NULL,
  purchase_line_id     INT UNSIGNED NOT NULL,
  item_id              INT UNSIGNED NOT NULL,
  karat_id             INT UNSIGNED NOT NULL,
  qty                  INT NOT NULL,
  weight_g             DECIMAL(10,3) NOT NULL,
  amount               DECIMAL(14,2) NOT NULL,
  CONSTRAINT fk_prl_return   FOREIGN KEY (return_id)        REFERENCES purchase_returns(id) ON DELETE CASCADE,
  CONSTRAINT fk_prl_line     FOREIGN KEY (purchase_line_id) REFERENCES purchase_lines(id),
  CONSTRAINT fk_prl_item     FOREIGN KEY (item_id)          REFERENCES items(id),
  CONSTRAINT fk_prl_karat    FOREIGN KEY (karat_id)         REFERENCES karats(id),
  CONSTRAINT chk_prl_qty     CHECK (qty > 0),
  INDEX idx_prl_return (return_id)
) ENGINE=InnoDB;

ALTER TABLE stock_movements
  MODIFY COLUMN movement_type ENUM('purchase','sale','craft_issue','craft_return','adjustment','old_gold_in','sale_return','purchase_return') NOT NULL;

INSERT INTO document_sequences (code, prefix) VALUES ('SRT', 'SRT-'), ('PRT', 'PRT-');

INSERT INTO permissions (code, module, action, description, sort_order) VALUES
  ('sales_returns.view',       'sales_returns',    'view',   'See sales returns',                         218),
  ('sales_returns.create',     'sales_returns',    'create', 'Take back items from a bill',               219),
  ('sales_returns.cancel',     'sales_returns',    'cancel', 'Cancel a sales return',                     219),
  ('purchase_returns.view',    'purchase_returns', 'view',   'See purchase returns',                      95),
  ('purchase_returns.create',  'purchase_returns', 'create', 'Send items back to a supplier',             96),
  ('purchase_returns.cancel',  'purchase_returns', 'cancel', 'Cancel a purchase return',                  97),
  ('reports.sales_returns',    'reports',          'sales_returns',    'Sales returns report',            227),
  ('reports.purchase_returns', 'reports',          'purchase_returns', 'Purchase returns report',         228);

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p
WHERE (r.name = 'Manager' AND p.code IN ('sales_returns.view', 'sales_returns.create', 'sales_returns.cancel',
                                          'purchase_returns.view', 'purchase_returns.create', 'purchase_returns.cancel',
                                          'reports.sales_returns', 'reports.purchase_returns'))
   OR (r.name = 'Cashier' AND p.code IN ('sales_returns.view', 'sales_returns.create'))
   OR (r.name = 'Stock Keeper' AND p.code IN ('purchase_returns.view', 'purchase_returns.create'));

-- What each customer owes (+) or has in advance (-): returns come off the bills, cash refunds undo money paid.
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
         AS balance
FROM customers c;

-- What we owe each supplier: returns come off the purchases, money the supplier gave back undoes money paid.
CREATE OR REPLACE VIEW v_supplier_balances AS
SELECT sp.id AS supplier_id, sp.name, sp.phone,
       sp.opening_balance
       + COALESCE((SELECT SUM(pu.total_amount - pu.returned_amount) FROM purchases pu
                   WHERE pu.supplier_id = sp.id), 0)
       - COALESCE((SELECT SUM(py.amount) FROM supplier_payments py
                   WHERE py.supplier_id = sp.id AND py.status = 'active'), 0)
       + COALESCE((SELECT SUM(pr.received_amount) FROM purchase_returns pr
                   WHERE pr.supplier_id = sp.id AND pr.status = 'active'), 0)
         AS balance
FROM suppliers sp;
