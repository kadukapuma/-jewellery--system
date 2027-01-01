import { hasPermission } from '../../middleware/auth.js';
import { HttpError } from '../../utils/httpError.js';
import { calcItemPrice, calcPriceRange } from '../../services/pricing.js';

// Item + category, karat and today's gram price for its karat.
export const ITEM_SELECT = `
  SELECT i.*, c.name AS category_name, c.code_prefix AS category_code, c.category_type, k.name AS karat_name,
         cp.gram_price AS current_gram_price,
         -- Open advance orders pieces of this item are kept on (reserved_qty pieces in all).
         (SELECT MIN(o.id) FROM advance_order_lines l JOIN advance_orders o ON o.id = l.order_id
          WHERE l.item_id = i.id AND o.status = 'active') AS reserved_order_id,
         (SELECT GROUP_CONCAT(DISTINCT o.order_no ORDER BY o.id SEPARATOR ', ') FROM advance_order_lines l JOIN advance_orders o ON o.id = l.order_id
          WHERE l.item_id = i.id AND o.status = 'active') AS reserved_order_no
  FROM items i
  JOIN categories c ON c.id = i.category_id
  JOIN karats k ON k.id = i.karat_id
  LEFT JOIN v_current_gold_prices cp ON cp.karat_id = i.karat_id`;

// Adds today's final / min / max price and hides cost unless the user may see it.
export function presentItem(row, req) {
  const { billed_weight_g } = calcItemPrice(row, 0);
  const range = row.current_gram_price === null ? null : calcPriceRange(row, row.current_gram_price);
  const item = {
    ...row,
    free_qty: freeQty(row),
    billed_weight_g,
    price_now: range?.final ?? null, // final price = gold value + making
    price_min_now: range?.min ?? null,
    price_max_now: range?.max ?? null,
  };
  if (!hasPermission(req, 'items.view_cost')) delete item.cost_price;
  return item;
}

// Pieces that can be sold or used: in stock and not kept for a customer on an advance order.
export const freeQty = (item) => Math.max(0, Number(item.stock_qty) - Number(item.reserved_qty || 0));

// Why `qty` pieces of an item cannot be taken (null = they can).
export function notFreeReason(item, qty = 1) {
  if (!['in_stock', 'reserved'].includes(item.status) || Number(item.stock_qty) < 1) return `${item.item_code} is not in stock`;
  const free = freeQty(item);
  if (free >= qty) return null;
  const kept = Number(item.reserved_qty || 0);
  if (!free) return kept === 1 ? `${item.item_code} is kept for a customer on an advance order` : `${item.item_code}: all ${kept} pieces are kept for customers on advance orders`;
  return `${item.item_code}: only ${free} free${kept ? ` (${kept} kept for customers)` : ''}`;
}

// After stock or kept pieces change: 'reserved' when every piece left is kept for customers,
// back to 'in_stock' when some are free again (or 'sold' when none are left).
export async function syncReservedStatus(conn, itemId) {
  await conn.query(
    `UPDATE items SET status = CASE
       WHEN status = 'in_stock' AND reserved_qty > 0 AND stock_qty <= reserved_qty THEN 'reserved'
       WHEN status = 'reserved' AND (reserved_qty = 0 OR stock_qty > reserved_qty) THEN IF(stock_qty > 0, 'in_stock', 'sold')
       ELSE status END
     WHERE id = ?`,
    [itemId],
  );
}

export async function findItem(db, id, req) {
  const [rows] = await db.query(`${ITEM_SELECT} WHERE i.id = ?`, [id]);
  if (!rows.length) throw new HttpError(404, 'Item not found');
  return presentItem(rows[0], req);
}
