import { registers } from './registers.js';
import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../config/db.js';
import { hasPermission, requirePermission } from '../../middleware/auth.js';
import { dateSchema } from '../../utils/validation.js';

const router = Router();

const round2 = (n) => Math.round(Number(n) * 100) / 100;
const round3 = (n) => Math.round(Number(n) * 1000) / 1000;

const rangeSchema = z
  .object({ from: dateSchema, to: dateSchema })
  .refine((r) => r.from <= r.to, { message: '"From" must be before "To"', path: ['to'] });

router.use(registers(rangeSchema));

// Sales whose date falls inside [from, to] (whole days).
const IN_RANGE = 's.sale_date >= ? AND s.sale_date < DATE_ADD(?, INTERVAL 1 DAY)';

router.get('/sales', requirePermission('reports.sales'), async (req, res) => {
  const { from, to } = rangeSchema.parse(req.query);
  const range = [from, to];
  const type = z.enum(['Walk-in', 'Registered']).optional().parse(req.query.customer_type);
  const customerScope = alias => type
    ? ` AND ${alias}.customer_id IS ${type === 'Registered' ? 'NOT ' : ''}NULL`
    : '';

  const [[totals]] = await pool.query(
    `SELECT COUNT(*) AS bills, COALESCE(SUM(s.subtotal), 0) AS subtotal, COALESCE(SUM(s.discount), 0) AS discount,
            COALESCE(SUM(s.total), 0) AS total, COALESCE(SUM(s.balance), 0) AS on_credit,
            (SELECT COUNT(*) FROM sales c WHERE c.status = 'cancelled' AND c.sale_date >= ? AND c.sale_date < DATE_ADD(?, INTERVAL 1 DAY)${customerScope('c')}) AS cancelled
     FROM sales s WHERE s.status = 'completed' AND ${IN_RANGE}${customerScope('s')}`,
    [...range, ...range],
  );
  const [[weights]] = await pool.query(
    `SELECT COALESCE(SUM(sl.qty), 0) AS pieces, COALESCE(SUM(sl.net_weight_g), 0) AS net_g,
            COALESCE(SUM(sl.wastage_g), 0) AS wastage_g, COALESCE(SUM(sl.billed_weight_g), 0) AS billed_g,
            COALESCE(SUM(sl.gold_value), 0) AS gold_value, COALESCE(SUM(sl.making_charge), 0) AS making
     FROM sale_lines sl JOIN sales s ON s.id = sl.sale_id WHERE s.status = 'completed' AND ${IN_RANGE}${customerScope('s')}`,
    range,
  );
  const [byDay] = await pool.query(
    `SELECT DATE(s.sale_date) AS day, COUNT(*) AS bills, SUM(s.total) AS total
     FROM sales s WHERE s.status = 'completed' AND ${IN_RANGE}${customerScope('s')} GROUP BY DATE(s.sale_date) ORDER BY day`,
    range,
  );
  const [byKarat] = await pool.query(
    `SELECT k.name AS label, k.metal, SUM(sl.qty) AS pieces, SUM(sl.billed_weight_g) AS weight_g, SUM(sl.line_total) AS amount
     FROM sale_lines sl JOIN sales s ON s.id = sl.sale_id JOIN karats k ON k.id = sl.karat_id
     WHERE s.status = 'completed' AND ${IN_RANGE}${customerScope('s')} GROUP BY k.id, k.metal ORDER BY k.metal, amount DESC`,
    range,
  );
  const [byCategory] = await pool.query(
    `SELECT c.name AS label, SUM(sl.qty) AS pieces, SUM(sl.billed_weight_g) AS weight_g, SUM(sl.line_total) AS amount
     FROM sale_lines sl JOIN sales s ON s.id = sl.sale_id JOIN items i ON i.id = sl.item_id JOIN categories c ON c.id = i.category_id
     WHERE s.status = 'completed' AND ${IN_RANGE}${customerScope('s')} GROUP BY c.id ORDER BY amount DESC`,
    range,
  );
  const [byCashier] = await pool.query(
    `SELECT u.name AS label, COUNT(*) AS bills, SUM(s.total) AS amount
     FROM sales s JOIN users u ON u.id = s.created_by
     WHERE s.status = 'completed' AND ${IN_RANGE}${customerScope('s')} GROUP BY u.id ORDER BY amount DESC`,
    range,
  );
  // Money actually received in the period (counter + later receipts), by method.
  const [byMethod] = await pool.query(
    `SELECT p.method AS label, COUNT(*) AS receipts, SUM(p.amount) AS amount
     FROM customer_payments p
     WHERE p.status = 'active' AND p.payment_date >= ? AND p.payment_date < DATE_ADD(?, INTERVAL 1 DAY)${customerScope('p')}
     GROUP BY p.method ORDER BY amount DESC`,
    range,
  );

  // Items brought back in the period (whatever day they were sold): they come off the period's sales.
  const [[returns]] = await pool.query(
    `SELECT COUNT(*) AS n, COALESCE(SUM(r.total), 0) AS amount, COALESCE(SUM(r.refund_amount), 0) AS refunded
     FROM sales_returns r WHERE r.status = 'active' AND r.return_date >= ? AND r.return_date < DATE_ADD(?, INTERVAL 1 DAY)${customerScope('r')}`,
    range,
  );

  const num = (rows, keys) => rows.map((r) => ({ ...r, ...Object.fromEntries(keys.map((k) => [k, Number(r[k])])) }));
  res.json({
    from, to,
    totals: {
      bills: totals.bills, cancelled: totals.cancelled, subtotal: round2(totals.subtotal), discount: round2(totals.discount),
      total: round2(totals.total), on_credit: round2(totals.on_credit),
      returns: Number(returns.n), returns_amount: round2(returns.amount), refunded: round2(returns.refunded),
      net_sales: round2(totals.total - returns.amount),
      pieces: Number(weights.pieces), net_g: round3(weights.net_g), wastage_g: round3(weights.wastage_g), billed_g: round3(weights.billed_g),
      gold_value: round2(weights.gold_value), making: round2(weights.making),
    },
    by_day: num(byDay, ['total']),
    by_karat: num(byKarat, ['pieces', 'weight_g', 'amount']),
    by_category: num(byCategory, ['pieces', 'weight_g', 'amount']),
    by_cashier: num(byCashier, ['amount']),
    by_method: num(byMethod, ['amount']),
  });
});

// Profit per line = what the customer paid for it (after any discount) - its cost.
router.get('/profit', requirePermission('reports.profit'), async (req, res) => {
  const { from, to } = rangeSchema.parse(req.query);
  const [lines] = await pool.query(
    `SELECT s.id AS sale_id, s.invoice_no, s.sale_date, i.item_code, i.name AS item_name, c.name AS category,
            sl.qty, sl.billed_weight_g, sl.line_total, sl.unit_cost,
            -- line_total already has its own discount; only a whole-bill discount is shared across the lines
            sl.line_total * s.total / NULLIF((SELECT SUM(x.line_total) FROM sale_lines x WHERE x.sale_id = s.id), 0) AS revenue,
            sl.unit_cost * sl.qty AS cost
     FROM sale_lines sl
     JOIN sales s ON s.id = sl.sale_id
     JOIN items i ON i.id = sl.item_id
     JOIN categories c ON c.id = i.category_id
     WHERE s.status = 'completed' AND ${IN_RANGE}
     ORDER BY s.sale_date, s.id, sl.id`,
    [from, to],
  );
  // Pieces brought back in the period: their revenue and cost come off (any deduction kept stays as revenue).
  const [returned] = await pool.query(
    `SELECT r.sale_id, r.return_no AS invoice_no, r.return_date AS sale_date, i.item_code, i.name AS item_name, c.name AS category,
            -rl.qty AS qty, -rl.billed_weight_g AS billed_weight_g, -rl.amount AS line_total, rl.unit_cost,
            -rl.amount * r.total / NULLIF(r.gross_amount, 0) AS revenue,
            -rl.unit_cost * rl.qty AS cost, 1 AS is_return
     FROM sales_return_lines rl
     JOIN sales_returns r ON r.id = rl.return_id
     JOIN items i ON i.id = rl.item_id
     JOIN categories c ON c.id = i.category_id
     WHERE r.status = 'active' AND r.return_date >= ? AND r.return_date < DATE_ADD(?, INTERVAL 1 DAY)
     ORDER BY r.return_date, r.id, rl.id`,
    [from, to],
  );
  lines.push(...returned);
  // Advance orders cancelled in the period: the deduction the shop kept is income with no cost.
  const [kept] = await pool.query(
    `SELECT NULL AS sale_id, o.order_no AS invoice_no, o.cancel_date AS sale_date, '' AS item_code,
            CONCAT('Kept on cancelled advance order · ', c.name) AS item_name, 'Advance order deductions' AS category,
            0 AS qty, 0 AS billed_weight_g, o.deduction AS line_total, 0 AS unit_cost, o.deduction AS revenue, 0 AS cost, 1 AS is_deduction
     FROM advance_orders o JOIN customers c ON c.id = o.customer_id
     WHERE o.status = 'cancelled' AND o.deduction > 0 AND o.cancel_date >= ? AND o.cancel_date <= ?
     ORDER BY o.cancel_date, o.id`,
    [from, to],
  );
  lines.push(...kept);
  const category = z.string().optional().parse(req.query.category);
  const rows = lines.filter(l => !category || l.category === category).map((l) => {
    const revenue = round2(l.revenue);
    const cost = round2(l.cost);
    return {
      ...l, revenue, cost, profit: round2(revenue - cost),
      no_cost: !l.is_return && !l.is_deduction && cost <= 0, is_return: !!l.is_return, is_deduction: !!l.is_deduction,
    };
  });
  const byCategory = new Map();
  for (const r of rows) {
    const c = byCategory.get(r.category) || { label: r.category, revenue: 0, cost: 0, profit: 0, pieces: 0 };
    c.revenue = round2(c.revenue + r.revenue);
    c.cost = round2(c.cost + r.cost);
    c.profit = round2(c.profit + r.profit);
    c.pieces += r.qty;
    byCategory.set(r.category, c);
  }
  const revenue = round2(rows.reduce((s, r) => s + r.revenue, 0));
  const cost = round2(rows.reduce((s, r) => s + r.cost, 0));
  res.json({
    from, to,
    totals: { revenue, cost, profit: round2(revenue - cost), margin_percent: revenue > 0 ? round2(((revenue - cost) / revenue) * 100) : null,
      lines_without_cost: rows.filter((r) => r.no_cost).length },
    by_category: [...byCategory.values()].sort((a, b) => b.profit - a.profit),
    lines: rows,
  });
});

// Everything in stock now, valued at today's gold price.
router.get('/stock', requirePermission('reports.stock'), async (req, res) => {
  const showCost = hasPermission(req, 'items.view_cost');
  const [byGroup] = await pool.query(
    `SELECT c.name AS category, k.name AS karat, k.metal, COUNT(*) AS item_lines, SUM(i.stock_qty) AS pieces,
            SUM(i.net_weight_g * i.stock_qty) AS net_g,
            SUM(((i.net_weight_g + i.wastage_g) * cp.gram_price + i.making_charge) * i.stock_qty) AS value_now,
            SUM(cp.gram_price IS NULL) AS without_price,
            SUM(i.cost_price * i.stock_qty) AS cost
     FROM items i
     JOIN categories c ON c.id = i.category_id
     JOIN karats k ON k.id = i.karat_id
     LEFT JOIN v_current_gold_prices cp ON cp.karat_id = i.karat_id
     WHERE i.status IN ('in_stock', 'reserved') AND i.stock_qty > 0
     GROUP BY c.id, k.id, k.metal ORDER BY k.metal, c.name, k.sort_order`,
  );
  const [old] = await pool.query(
    `SELECT i.id, i.item_code, i.name, c.name AS category, k.name AS karat, k.metal, i.net_weight_g, i.stock_qty,
            DATEDIFF(CURDATE(), DATE(i.created_at)) AS days_in_stock, i.tag_print_count
     FROM items i JOIN categories c ON c.id = i.category_id JOIN karats k ON k.id = i.karat_id
     WHERE i.status = 'in_stock' AND i.stock_qty > 0 AND (i.created_at < CURDATE() - INTERVAL 90 DAY OR i.tag_print_count = 0)
     ORDER BY i.created_at`,
  );
  const [[withCraftsmen]] = await pool.query("SELECT COALESCE(SUM(gold_held_g), 0) AS g FROM v_craftsman_balances");
  const groups = byGroup.map((g) => ({
    metal: g.metal, category: g.category, karat: g.karat, item_lines: g.item_lines, pieces: Number(g.pieces), net_g: round3(g.net_g),
    value_now: round2(g.value_now || 0), without_price: Number(g.without_price), ...(showCost ? { cost: round2(g.cost) } : {}),
  }));
  const sum = (k) => groups.reduce((s, g) => s + (g[k] || 0), 0);
  res.json({
    totals: {
      pieces: sum('pieces'), net_g: round3(sum('net_g')), value_now: round2(sum('value_now')),
      ...(showCost ? { cost: round2(sum('cost')) } : {}), gold_with_craftsmen_g: round3(withCraftsmen.g),
    },
    groups,
    slow_or_untagged: old.map((o) => ({ ...o, slow: o.days_in_stock > 90, untagged: o.tag_print_count === 0 })),
  });
});

router.get('/wastage', requirePermission('reports.wastage'), async (req, res) => {
  const { from, to } = rangeSchema.parse(req.query);
  const craftsman = z.coerce.number().int().positive().optional().parse(req.query.craftsman_id);
  const params = craftsman ? [from, to, craftsman] : [from, to];
  const [byCraftsman] = await pool.query(
    `SELECT c.id, c.name, COUNT(*) AS jobs, SUM(j.issued_weight_g) AS issued_g, SUM(j.returned_weight_g) AS returned_g,
            SUM(j.wastage_g) AS wastage_g, SUM(j.craftsman_fee) AS fees, AVG(DATEDIFF(j.completed_date, j.issue_date)) AS avg_days
     FROM craft_jobs j JOIN craftsmen c ON c.id = j.craftsman_id
     WHERE j.status = 'completed' AND j.completed_date BETWEEN ? AND ? ${craftsman ? 'AND j.craftsman_id = ?' : ''}
     GROUP BY c.id ORDER BY wastage_g DESC`,
    params,
  );
  const [jobs] = await pool.query(
    `SELECT j.id, j.job_no, j.completed_date, c.name AS craftsman, cat.name AS category, k.name AS karat, k.metal, j.description,
            j.issued_weight_g, j.returned_weight_g, j.wastage_g, j.craftsman_fee
     FROM craft_jobs j JOIN craftsmen c ON c.id = j.craftsman_id JOIN categories cat ON cat.id = j.category_id JOIN karats k ON k.id = j.karat_id
     WHERE j.status = 'completed' AND j.completed_date BETWEEN ? AND ? ${craftsman ? 'AND j.craftsman_id = ?' : ''}
     ORDER BY j.completed_date, j.id`,
    params,
  );
  const pct = (w, i) => (Number(i) > 0 ? round2((Number(w) / Number(i)) * 100) : null);
  const rows = byCraftsman.map((r) => ({
    ...r, issued_g: round3(r.issued_g), returned_g: round3(r.returned_g), wastage_g: round3(r.wastage_g), fees: round2(r.fees),
    wastage_percent: pct(r.wastage_g, r.issued_g), avg_days: r.avg_days === null ? null : Math.round(Number(r.avg_days) * 10) / 10,
  }));
  const issued = rows.reduce((s, r) => s + r.issued_g, 0);
  const wastage = rows.reduce((s, r) => s + r.wastage_g, 0);
  res.json({
    from, to,
    totals: { jobs: jobs.length, issued_g: round3(issued), wastage_g: round3(wastage), wastage_percent: pct(wastage, issued) },
    by_craftsman: rows,
    jobs: jobs.map((j) => ({ ...j, wastage_percent: pct(j.wastage_g, j.issued_weight_g) })),
  });
});

const returnsRangeSchema = z
  .object({
    from: dateSchema,
    to: dateSchema,
    customer_id: z.coerce.number().int().positive().optional().or(z.literal('').transform(() => undefined)),
    supplier_id: z.coerce.number().int().positive().optional().or(z.literal('').transform(() => undefined)),
  })
  .refine((r) => r.from <= r.to, { message: '"From" must be before "To"', path: ['to'] });

// Items customers brought back in the period (active returns), with what was refunded or kept as an advance.
router.get('/sales-returns', requirePermission('reports.sales_returns'), async (req, res) => {
  const { from, to, customer_id: customerId } = returnsRangeSchema.parse(req.query);
  const where = ["r.status = 'active'", 'r.return_date >= ?', 'r.return_date < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [from, to];
  if (customerId) { where.push('r.customer_id = ?'); params.push(customerId); }
  const W = where.join(' AND ');

  const [[totals]] = await pool.query(
    `SELECT COUNT(*) AS returns, COALESCE(SUM(r.gross_amount), 0) AS gross, COALESCE(SUM(r.deduction), 0) AS deductions,
            COALESCE(SUM(r.total), 0) AS total, COALESCE(SUM(r.refund_amount), 0) AS refunded,
            COALESCE(SUM(r.credited_amount), 0) AS credited,
            COALESCE(SUM(r.total - r.refund_amount - r.credited_amount), 0) AS off_balance,
            COUNT(DISTINCT r.sale_id) AS bills
     FROM sales_returns r WHERE ${W}`,
    params,
  );
  const [[weights]] = await pool.query(
    `SELECT COALESCE(SUM(rl.qty), 0) AS pieces, COALESCE(SUM(rl.net_weight_g), 0) AS net_g, COALESCE(SUM(rl.billed_weight_g), 0) AS billed_g
     FROM sales_return_lines rl JOIN sales_returns r ON r.id = rl.return_id WHERE ${W}`,
    params,
  );
  const [[cancelled]] = await pool.query(
    `SELECT COUNT(*) AS n FROM sales_returns r
     WHERE r.status = 'cancelled' AND r.return_date >= ? AND r.return_date < DATE_ADD(?, INTERVAL 1 DAY)${customerId ? ' AND r.customer_id = ?' : ''}`,
    customerId ? [from, to, customerId] : [from, to],
  );
  // Sales in the same period, to show returns as a share of sales.
  const [[sold]] = await pool.query(
    `SELECT COALESCE(SUM(s.total), 0) AS total FROM sales s
     WHERE s.status = 'completed' AND ${IN_RANGE}${customerId ? ' AND s.customer_id = ?' : ''}`,
    customerId ? [from, to, customerId] : [from, to],
  );
  const [byDay] = await pool.query(
    `SELECT DATE(r.return_date) AS day, COUNT(*) AS returns, SUM(r.total) AS total
     FROM sales_returns r WHERE ${W} GROUP BY DATE(r.return_date) ORDER BY day`,
    params,
  );
  const [byCategory] = await pool.query(
    `SELECT c.name AS label, SUM(rl.qty) AS pieces, SUM(rl.net_weight_g) AS weight_g, SUM(rl.amount) AS amount
     FROM sales_return_lines rl JOIN sales_returns r ON r.id = rl.return_id JOIN items i ON i.id = rl.item_id JOIN categories c ON c.id = i.category_id
     WHERE ${W} GROUP BY c.id ORDER BY amount DESC`,
    params,
  );
  const [byKarat] = await pool.query(
    `SELECT k.name AS label, k.metal, SUM(rl.qty) AS pieces, SUM(rl.net_weight_g) AS weight_g, SUM(rl.amount) AS amount
     FROM sales_return_lines rl JOIN sales_returns r ON r.id = rl.return_id JOIN karats k ON k.id = rl.karat_id
     WHERE ${W} GROUP BY k.id, k.metal ORDER BY k.metal, amount DESC`,
    params,
  );
  const [byReason] = await pool.query(
    `SELECT COALESCE(NULLIF(TRIM(r.reason), ''), 'No reason') AS label, COUNT(*) AS returns, SUM(r.total) AS amount
     FROM sales_returns r WHERE ${W} GROUP BY label ORDER BY amount DESC`,
    params,
  );
  const [byCustomer] = await pool.query(
    `SELECT r.customer_id AS id, COALESCE(c.name, 'Walk-in') AS label, COUNT(*) AS returns, SUM(r.total) AS amount,
            SUM(r.refund_amount) AS refunded, SUM(r.credited_amount) AS credited
     FROM sales_returns r LEFT JOIN customers c ON c.id = r.customer_id
     WHERE ${W} GROUP BY r.customer_id, c.name ORDER BY amount DESC`,
    params,
  );
  const [lines] = await pool.query(
    `SELECT rl.id, r.id AS return_id, r.return_no, r.return_date, r.sale_id, s.invoice_no, s.sale_date,
            COALESCE(c.name, 'Walk-in') AS customer, i.item_code, i.name AS item_name, cat.name AS category, k.name AS karat, k.metal,
            rl.qty, rl.net_weight_g, rl.amount, r.refund_mode, r.refund_method, r.reason, u.name AS taken_by
     FROM sales_return_lines rl
     JOIN sales_returns r ON r.id = rl.return_id
     JOIN sales s ON s.id = r.sale_id
     LEFT JOIN customers c ON c.id = r.customer_id
     JOIN items i ON i.id = rl.item_id
     JOIN categories cat ON cat.id = i.category_id
     JOIN karats k ON k.id = rl.karat_id
     JOIN users u ON u.id = r.created_by
     WHERE ${W} ORDER BY r.return_date, r.id, rl.id`,
    params,
  );

  const num = (rows, keys) => rows.map((r) => ({ ...r, ...Object.fromEntries(keys.map((k) => [k, Number(r[k] || 0)])) }));
  const total = round2(totals.total);
  res.json({
    from, to,
    totals: {
      returns: Number(totals.returns), bills: Number(totals.bills), cancelled: Number(cancelled.n),
      gross: round2(totals.gross), deductions: round2(totals.deductions), total,
      refunded: round2(totals.refunded), credited: round2(totals.credited), off_balance: round2(totals.off_balance),
      pieces: Number(weights.pieces), net_g: round3(weights.net_g), billed_g: round3(weights.billed_g),
      sales: round2(sold.total), return_rate_percent: Number(sold.total) > 0 ? round2((total / Number(sold.total)) * 100) : null,
    },
    by_day: num(byDay, ['returns', 'total']),
    by_category: num(byCategory, ['pieces', 'weight_g', 'amount']),
    by_karat: num(byKarat, ['pieces', 'weight_g', 'amount']),
    by_reason: num(byReason, ['returns', 'amount']),
    by_customer: num(byCustomer, ['returns', 'amount', 'refunded', 'credited']),
    lines: num(lines, ['qty', 'net_weight_g', 'amount']),
  });
});

// Items sent back to suppliers in the period (active returns), with money taken back or left as an advance.
router.get('/purchase-returns', requirePermission('reports.purchase_returns'), async (req, res) => {
  const { from, to, supplier_id: supplierId } = returnsRangeSchema.parse(req.query);
  const where = ["r.status = 'active'", 'r.return_date BETWEEN ? AND ?'];
  const params = [from, to];
  if (supplierId) { where.push('r.supplier_id = ?'); params.push(supplierId); }
  const W = where.join(' AND ');

  const [[totals]] = await pool.query(
    `SELECT COUNT(*) AS returns, COUNT(DISTINCT r.purchase_id) AS purchases, COALESCE(SUM(r.total_amount), 0) AS total,
            COALESCE(SUM(r.total_weight_g), 0) AS weight_g, COALESCE(SUM(r.received_amount), 0) AS received,
            COALESCE(SUM(r.credited_amount), 0) AS credited,
            COALESCE(SUM(r.total_amount - r.received_amount - r.credited_amount), 0) AS off_balance
     FROM purchase_returns r WHERE ${W}`,
    params,
  );
  const [[pieces]] = await pool.query(
    `SELECT COALESCE(SUM(rl.qty), 0) AS n FROM purchase_return_lines rl JOIN purchase_returns r ON r.id = rl.return_id WHERE ${W}`,
    params,
  );
  const [[cancelled]] = await pool.query(
    `SELECT COUNT(*) AS n FROM purchase_returns r WHERE r.status = 'cancelled' AND r.return_date BETWEEN ? AND ?${supplierId ? ' AND r.supplier_id = ?' : ''}`,
    supplierId ? [from, to, supplierId] : [from, to],
  );
  const [[bought]] = await pool.query(
    `SELECT COALESCE(SUM(p.total_amount), 0) AS total FROM purchases p WHERE p.purchase_date BETWEEN ? AND ?${supplierId ? ' AND p.supplier_id = ?' : ''}`,
    supplierId ? [from, to, supplierId] : [from, to],
  );
  const [byDay] = await pool.query(
    `SELECT r.return_date AS day, COUNT(*) AS returns, SUM(r.total_amount) AS total
     FROM purchase_returns r WHERE ${W} GROUP BY r.return_date ORDER BY day`,
    params,
  );
  const [bySupplier] = await pool.query(
    `SELECT s.id, s.name AS label, COUNT(*) AS returns, SUM(r.total_weight_g) AS weight_g, SUM(r.total_amount) AS amount,
            SUM(r.received_amount) AS received, SUM(r.credited_amount) AS credited
     FROM purchase_returns r JOIN suppliers s ON s.id = r.supplier_id
     WHERE ${W} GROUP BY s.id ORDER BY amount DESC`,
    params,
  );
  const [byKarat] = await pool.query(
    `SELECT k.name AS label, k.metal, SUM(rl.qty) AS pieces, SUM(rl.weight_g) AS weight_g, SUM(rl.amount) AS amount
     FROM purchase_return_lines rl JOIN purchase_returns r ON r.id = rl.return_id JOIN karats k ON k.id = rl.karat_id
     WHERE ${W} GROUP BY k.id, k.metal ORDER BY k.metal, amount DESC`,
    params,
  );
  const [byCategory] = await pool.query(
    `SELECT c.name AS label, SUM(rl.qty) AS pieces, SUM(rl.weight_g) AS weight_g, SUM(rl.amount) AS amount
     FROM purchase_return_lines rl JOIN purchase_returns r ON r.id = rl.return_id JOIN items i ON i.id = rl.item_id JOIN categories c ON c.id = i.category_id
     WHERE ${W} GROUP BY c.id ORDER BY amount DESC`,
    params,
  );
  const [byReason] = await pool.query(
    `SELECT COALESCE(NULLIF(TRIM(r.reason), ''), 'No reason') AS label, COUNT(*) AS returns, SUM(r.total_amount) AS amount
     FROM purchase_returns r WHERE ${W} GROUP BY label ORDER BY amount DESC`,
    params,
  );
  const [lines] = await pool.query(
    `SELECT rl.id, r.id AS return_id, r.return_no, r.return_date, r.purchase_id, p.purchase_no, p.supplier_invoice_no, s.name AS supplier,
            i.item_code, i.name AS item_name, cat.name AS category, k.name AS karat, k.metal, rl.qty, rl.weight_g, rl.amount,
            r.settlement, r.method, r.reason, u.name AS entered_by
     FROM purchase_return_lines rl
     JOIN purchase_returns r ON r.id = rl.return_id
     JOIN purchases p ON p.id = r.purchase_id
     JOIN suppliers s ON s.id = r.supplier_id
     JOIN items i ON i.id = rl.item_id
     JOIN categories cat ON cat.id = i.category_id
     JOIN karats k ON k.id = rl.karat_id
     JOIN users u ON u.id = r.created_by
     WHERE ${W} ORDER BY r.return_date, r.id, rl.id`,
    params,
  );

  const num = (rows, keys) => rows.map((r) => ({ ...r, ...Object.fromEntries(keys.map((k) => [k, Number(r[k] || 0)])) }));
  const total = round2(totals.total);
  res.json({
    from, to,
    totals: {
      returns: Number(totals.returns), purchases: Number(totals.purchases), cancelled: Number(cancelled.n),
      total, weight_g: round3(totals.weight_g), pieces: Number(pieces.n),
      received: round2(totals.received), credited: round2(totals.credited), off_balance: round2(totals.off_balance),
      bought: round2(bought.total), return_rate_percent: Number(bought.total) > 0 ? round2((total / Number(bought.total)) * 100) : null,
    },
    by_day: num(byDay, ['returns', 'total']),
    by_supplier: num(bySupplier, ['returns', 'weight_g', 'amount', 'received', 'credited']),
    by_karat: num(byKarat, ['pieces', 'weight_g', 'amount']),
    by_category: num(byCategory, ['pieces', 'weight_g', 'amount']),
    by_reason: num(byReason, ['returns', 'amount']),
    lines: num(lines, ['qty', 'weight_g', 'amount']),
  });
});

// Who owes the shop, who the shop owes, and what craftsmen hold. Ageing uses days past the due date.
router.get('/balances', requirePermission('reports.customer_balances', 'reports.supplier_balances', 'reports.craftsman_balances'), async (req, res) => {
  const result = {};
  const ageing = (table, who) => `
    SELECT ${who} AS id,
           SUM(CASE WHEN t.due_date IS NULL OR t.due_date >= CURDATE() THEN t.balance ELSE 0 END) AS not_due,
           SUM(CASE WHEN DATEDIFF(CURDATE(), t.due_date) BETWEEN 1 AND 30 THEN t.balance ELSE 0 END) AS d1_30,
           SUM(CASE WHEN DATEDIFF(CURDATE(), t.due_date) BETWEEN 31 AND 60 THEN t.balance ELSE 0 END) AS d31_60,
           SUM(CASE WHEN DATEDIFF(CURDATE(), t.due_date) BETWEEN 61 AND 90 THEN t.balance ELSE 0 END) AS d61_90,
           SUM(CASE WHEN DATEDIFF(CURDATE(), t.due_date) > 90 THEN t.balance ELSE 0 END) AS d90_plus
    FROM ${table} t WHERE t.balance > 0 ${table === 'sales' ? "AND t.status = 'completed'" : ''} GROUP BY ${who}`;
  const toNumbers = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, ['name', 'phone'].includes(k) ? v : Number(v || 0)]));

  if (hasPermission(req, 'reports.customer_balances')) {
    const [rows] = await pool.query(
      `SELECT c.id, c.name, c.phone, b.balance, a.not_due, a.d1_30, a.d31_60, a.d61_90, a.d90_plus
       FROM customers c JOIN v_customer_balances b ON b.customer_id = c.id
       LEFT JOIN (${ageing('sales', 't.customer_id')}) a ON a.id = c.id
       WHERE b.balance <> 0 ORDER BY b.balance DESC`,
    );
    result.customers = rows.map(toNumbers);
  }
  if (hasPermission(req, 'reports.supplier_balances')) {
    const [rows] = await pool.query(
      `SELECT s.id, s.name, s.phone, b.balance, a.not_due, a.d1_30, a.d31_60, a.d61_90, a.d90_plus
       FROM suppliers s JOIN v_supplier_balances b ON b.supplier_id = s.id
       LEFT JOIN (${ageing('purchases', 't.supplier_id')}) a ON a.id = s.id
       WHERE b.balance <> 0 ORDER BY b.balance DESC`,
    );
    result.suppliers = rows.map(toNumbers);
  }
  if (hasPermission(req, 'reports.craftsman_balances')) {
    const [rows] = await pool.query(
      `SELECT c.id, c.name, c.phone, b.gold_held_g, b.cash_due,
              (SELECT COUNT(*) FROM craft_jobs j WHERE j.craftsman_id = c.id AND j.status = 'issued') AS open_jobs
       FROM craftsmen c JOIN v_craftsman_balances b ON b.craftsman_id = c.id
       WHERE b.gold_held_g <> 0 OR b.cash_due <> 0 ORDER BY b.gold_held_g DESC`,
    );
    result.craftsmen = rows.map(toNumbers);
  }
  res.json(result);
});

export default router;
