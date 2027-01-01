-- Advance orders can keep some pieces of a multi-piece item line (e.g. 1 of 2), not only single pieces.
--   items.reserved_qty: pieces kept for customers on open advance orders. Free to sell = stock_qty - reserved_qty.
--   items.status is 'reserved' only when every piece left is kept; otherwise it stays 'in_stock'.
--   advance_order_lines.qty: pieces of the item kept on the order.
-- New databases made from schema.sql already have this. Run once:
--   mysql -u root -p jewellery_system < database/migrations/2026-12-21-advance-order-quantities.sql

ALTER TABLE items
  ADD COLUMN reserved_qty INT NOT NULL DEFAULT 0 AFTER stock_qty;

ALTER TABLE advance_order_lines
  ADD COLUMN qty INT NOT NULL DEFAULT 1 AFTER karat_id;

UPDATE items i
SET i.reserved_qty = (SELECT COALESCE(SUM(l.qty), 0) FROM advance_order_lines l JOIN advance_orders o ON o.id = l.order_id
                      WHERE l.item_id = i.id AND o.status = 'active');
