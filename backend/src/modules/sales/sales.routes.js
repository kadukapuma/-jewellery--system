import { Router } from 'express';
import { z } from 'zod';
import { assertDayOpen } from '../../utils/dayLock.js';
import { pool, withTransaction } from '../../config/db.js';
import { hasPermission, requirePermission } from '../../middleware/auth.js';
import { HttpError, parseId } from '../../utils/httpError.js';
import { registered } from '../../utils/changeGuard.js';
import { dateSchema, optionalText } from '../../utils/validation.js';
import { writeAudit } from '../../utils/audit.js';
import { cancelReason, grams, money, runCancel, sendCancel } from '../../utils/cancelEffects.js';
import { cancelledRecordRoutes } from '../../utils/cancelledRecords.js';
import { snapshot } from '../../utils/recycleBin.js';
import { applyCustomerAdvances, recomputeSale } from '../customer-payments/customer-payments.service.js';
import { cancelOldGoldReceipt } from '../old-gold/old-gold.service.js';
import { BANK_JOIN_SQL, BANK_LABEL_SQL } from '../../utils/bankAccount.js';
import { createSale, createSchema } from './sales.service.js';

const router = Router();

const METHOD_NAMES = { cash: 'cash', card: 'card', bank_transfer: 'bank transfer', cheque: 'cheque' };

const listSchema = z.object({
  search: z.string().trim().max(50).default(''),
  customer_id: z.coerce.number().int().positive().optional(),
  salesman_id: z.coerce.number().int().positive().optional(),
  status: z.enum(['completed', 'cancelled', 'all']).default('completed'),
  payment_status: z.enum(['unpaid', 'partial', 'paid', 'all']).default('all'),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  page: z.coerce.number().int().min(0).default(0),
  page_size: z.coerce.number().int().min(1).max(200).default(25),
});

export async function findSale(db, id) {
  const [[sale]] = await db.query(
    `SELECT s.*, c.name AS customer_name, c.phone AS customer_phone, c.address AS customer_address, c.nic AS customer_nic,
            sm.name AS salesman_name, sm.code AS salesman_code,
            u.name AS created_by_name
     FROM sales s
     LEFT JOIN customers c ON c.id = s.customer_id
     LEFT JOIN salesmen sm ON sm.id = s.salesman_id
     JOIN users u ON u.id = s.created_by
     WHERE s.id = ?`,
    [id],
  );
  if (!sale) throw new HttpError(404, 'Bill not found');
  const [lines] = await db.query(
    `SELECT sl.*, i.item_code, i.barcode, i.name AS item_name, k.name AS karat_name, cat.name AS category_name,
            (SELECT COALESCE(SUM(rl.qty), 0) FROM sales_return_lines rl JOIN sales_returns r ON r.id = rl.return_id
             WHERE rl.sale_line_id = sl.id AND r.status = 'active') AS returned_qty
     FROM sale_lines sl JOIN items i ON i.id = sl.item_id JOIN karats k ON k.id = sl.karat_id
     JOIN categories cat ON cat.id = i.category_id
     WHERE sl.sale_id = ? ORDER BY sl.id`,
    [id],
  );
  const [payments] = await db.query(
    `SELECT a.amount, p.id AS payment_id, p.receipt_no, p.payment_date, p.method, p.bank_account_id, p.reference_no, p.sale_id = ? AS at_counter,
            ${BANK_LABEL_SQL()} AS bank_account_label
     FROM customer_payment_allocations a JOIN customer_payments p ON p.id = a.payment_id
     ${BANK_JOIN_SQL('p')}
     WHERE a.sale_id = ? AND p.status = 'active' ORDER BY p.payment_date, p.id`,
    [id, id],
  );
  const [oldGold] = await db.query(
    `SELECT id, receipt_no, total_net_weight_g, total_value, status FROM old_gold_receipts WHERE sale_id = ? ORDER BY id`,
    [id],
  );
  const [returns] = await db.query(
    `SELECT r.id, r.return_no, r.return_date, r.total, r.deduction, r.refund_mode, r.refund_amount, r.credited_amount, r.status, r.reason,
            (SELECT COALESCE(SUM(rl.qty), 0) FROM sales_return_lines rl WHERE rl.return_id = r.id) AS pieces
     FROM sales_returns r WHERE r.sale_id = ? ORDER BY r.return_date, r.id`,
    [id],
  );
  const [[plan]] = await db.query('SELECT * FROM instalment_plans WHERE sale_id = ?', [id]);
  let schedule = [];
  if (plan) {
    [schedule] = await db.query(
      `SELECT *, status <> 'paid' AND due_date < CURDATE() AS is_overdue FROM instalment_schedule WHERE plan_id = ? ORDER BY instalment_no`,
      [plan.id],
    );
  }
  return {
    ...sale,
    lines: lines.map((l) => ({ ...l, returned_qty: Number(l.returned_qty) })),
    payments: payments.map((p) => ({ ...p, at_counter: !!p.at_counter })),
    returns: returns.map((r) => ({ ...r, pieces: Number(r.pieces) })),
    old_gold: oldGold.map((g) => ({ ...g, total_net_weight_g: Number(g.total_net_weight_g), total_value: Number(g.total_value) })),
    instalment_plan: plan ? { ...plan, schedule: schedule.map((r) => ({ ...r, is_overdue: !!r.is_overdue })) } : null,
  };
}

router.get('/', requirePermission('sales.view'), async (req, res) => {
  const q = listSchema.parse(req.query);
  const where = [];
  const params = [];
  if (q.search) { where.push('(s.invoice_no LIKE ? OR c.name LIKE ? OR c.phone LIKE ? OR sm.name LIKE ?)'); params.push(`%${q.search}%`, `%${q.search}%`, `%${q.search}%`, `%${q.search}%`); }
  if (q.customer_id) { where.push('s.customer_id = ?'); params.push(q.customer_id); }
  if (q.salesman_id) { where.push('s.salesman_id = ?'); params.push(q.salesman_id); }
  if (q.status !== 'all') { where.push('s.status = ?'); params.push(q.status); }
  if (q.payment_status !== 'all') { where.push('s.payment_status = ?'); params.push(q.payment_status); }
  if (q.from) { where.push('s.sale_date >= ?'); params.push(q.from); }
  if (q.to) { where.push('s.sale_date < DATE_ADD(?, INTERVAL 1 DAY)'); params.push(q.to); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const from = 'FROM sales s LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN salesmen sm ON sm.id = s.salesman_id';
  const [[sums]] = await pool.query(
    `SELECT COUNT(*) AS total, COALESCE(SUM(s.total), 0) AS amount, COALESCE(SUM(s.balance), 0) AS balance ${from} ${whereSql}`,
    params,
  );
  const [rows] = await pool.query(
    `SELECT s.*, c.name AS customer_name, c.phone AS customer_phone, sm.name AS salesman_name, sm.code AS salesman_code,
            (SELECT COUNT(*) FROM sale_lines sl WHERE sl.sale_id = s.id) AS line_count,
            s.status = 'completed' AND s.balance > 0 AND s.due_date < CURDATE() AS is_overdue
     ${from} ${whereSql} ORDER BY s.sale_date DESC, s.id DESC LIMIT ? OFFSET ?`,
    [...params, q.page_size, q.page * q.page_size],
  );
  res.json({
    total: sums.total,
    sums: { amount: Number(sums.amount), balance: Number(sums.balance) },
    sales: rows.map((r) => ({ ...r, is_overdue: !!r.is_overdue })),
  });
});

// Cost is only for people allowed to see what the shop paid.
function presentSale(sale, req) {
  if (hasPermission(req, 'items.view_cost')) return sale;
  return { ...sale, lines: sale.lines.map(({ unit_cost, ...line }) => line) };
}

router.get('/:id', requirePermission('sales.view', 'sales.reprint'), async (req, res) => {
  res.json(presentSale(await findSale(pool, parseId(req.params.id)), req));
});

// Make a bill. Every line is priced at the gold price in force right now, and that price
// is stored on the line so the bill never changes when the price is updated later.
router.post('/', requirePermission('sales.create'), registered('sales.create', async (req, res) => {
  const data = createSchema.parse(req.body);
  const result = await withTransaction((conn) => createSale(conn, req, data));

  res.status(201).json({ ...presentSale(await findSale(pool, result.saleId), req), change: result.change });
}));

// Cancel a bill: items go back into stock, money taken with this bill is refunded (cancelled),
// later payments that were put on it become the customer's advance again.
router.post('/:id/cancel', requirePermission('sales.cancel'), registered('sales.cancel', async (req, res) => {
  const id = parseId(req.params.id);
  const reason = cancelReason(req, { required: true });
  const outcome = await runCancel(req, { table: 'sales', recordId: id }, async (conn, fx) => {
    const sale = await findSale(conn, id);
    if (sale.status === 'cancelled') throw new HttpError(400, 'This bill is already cancelled');
    const activeReturns = sale.returns.filter((r) => r.status === 'active');
    if (activeReturns.length) {
      throw new HttpError(400, `This bill has returns (${activeReturns.map((r) => r.return_no).join(', ')}). Cancel the returns first.`);
    }
    await assertDayOpen(conn, sale.sale_date);
    // Receipts taken with this bill are refunded too, so their days must be open as well.
    const [payDays] = await conn.query(
      "SELECT DISTINCT DATE(payment_date) AS d FROM customer_payments WHERE sale_id = ? AND status = 'active'",
      [id],
    );
    for (const p of payDays) await assertDayOpen(conn, p.d);
    // Money freed from this bill may pay the customer's other open bills.
    await fx.watchCustomer(conn, sale.customer_id);
    if (sale.customer_id) {
      const [open] = await conn.query("SELECT id FROM sales WHERE customer_id = ? AND status = 'completed' AND id <> ?", [sale.customer_id, id]);
      await fx.watchSales(conn, open.map((s) => s.id));
    }

    for (const l of sale.lines) {
      await conn.query("UPDATE items SET stock_qty = stock_qty + ?, status = 'in_stock' WHERE id = ?", [l.qty, l.item_id]);
      await conn.query(
        `INSERT INTO stock_movements (item_id, movement_type, qty_change, weight_change_g, ref_table, ref_id, created_by)
         VALUES (?, 'adjustment', ?, ?, 'sales', ?, ?)`,
        [l.item_id, l.qty, l.net_weight_g, id, req.user.id],
      );
      fx.add('stock', `${l.item_code} ${l.item_name}${l.qty > 1 ? ` × ${l.qty}` : ''} goes back into stock (${grams(l.net_weight_g)})`, '/items');
    }
    // Old gold taken in exchange: a customer keeps its value as an advance; a walk-in gets the gold back.
    const [oldGold] = await conn.query("SELECT * FROM old_gold_receipts WHERE sale_id = ? AND status = 'active' FOR UPDATE", [id]);
    if (!sale.customer_id) {
      for (const g of oldGold) await cancelOldGoldReceipt(conn, req, g, `Bill ${sale.invoice_no} cancelled`, fx);
    } else {
      for (const g of oldGold) fx.add('old_gold', `Old gold ${g.receipt_no} (${money(g.total_value)}) stays with the shop as the customer's advance`, `/old-gold/${g.id}`);
    }
    const [refunds] = await conn.query(
      "SELECT receipt_no, amount, method FROM customer_payments WHERE sale_id = ? AND status = 'active' AND method <> 'old_gold' ORDER BY id",
      [id],
    );
    for (const p of refunds) fx.add('receipt', `Receipt ${p.receipt_no} is cancelled: give back ${money(p.amount)} (${METHOD_NAMES[p.method] || p.method})`, '/customer-payments');
    for (const p of sale.payments.filter((x) => !x.at_counter)) {
      fx.add('receipt', `Receipt ${p.receipt_no}: ${money(p.amount)} paid on this bill later is no longer on it and becomes the customer's advance`, '/customer-payments');
    }
    if (sale.instalment_plan && sale.instalment_plan.status !== 'cancelled') fx.add('bill', 'The instalment plan of this bill is cancelled');
    await conn.query(
      "UPDATE customer_payments SET status = 'cancelled', notes = CONCAT_WS(' · ', notes, ?) WHERE sale_id = ? AND status = 'active' AND method <> 'old_gold'",
      [`Refunded: bill ${sale.invoice_no} cancelled`, id],
    );
    await conn.query('DELETE FROM customer_payment_allocations WHERE sale_id = ?', [id]);
    await conn.query("UPDATE instalment_plans SET status = 'cancelled' WHERE sale_id = ?", [id]);
    await conn.query("UPDATE sales SET status = 'cancelled' WHERE id = ?", [id]);
    await recomputeSale(conn, id);
    await applyCustomerAdvances(conn, sale.customer_id);
    await writeAudit(conn, req, { action: 'cancel', table: 'sales', recordId: id, oldValues: { invoice_no: sale.invoice_no, total: sale.total }, newValues: { reason } });
  });
  await sendCancel(res, outcome, async () => presentSale(await findSale(pool, id), req));
}));

// Bills: only the due date and notes can change (items and money: cancel and make a new bill).
// A cancelled bill can be deleted; its lines, refunded receipts and instalment plan go with it.
cancelledRecordRoutes(router, {
  table: 'sales',
  module: 'sales',
  fields: z.object({ due_date: dateSchema.nullable().or(z.literal('').transform(() => null)), notes: optionalText(255) }),
  children: async (conn, sale) => {
    const payments = await snapshot(conn, 'customer_payments', 'sale_id = ?', [sale.id]);
    if (payments.some((p) => p.status !== 'cancelled')) throw new HttpError(400, 'A receipt taken with this bill is still active. Cancel it first.');
    const [[{ n }]] = await conn.query(
      'SELECT COUNT(*) AS n FROM customer_payment_allocations WHERE sale_id = ? OR payment_id IN (?)',
      [sale.id, [0, ...payments.map((p) => p.id)]],
    );
    if (n > 0) throw new HttpError(400, 'A payment is still applied to this bill. Cancel it first.');
    const oldGold = await snapshot(conn, 'old_gold_receipts', 'sale_id = ?', [sale.id]);
    if (oldGold.some((g) => g.status !== 'cancelled')) throw new HttpError(400, 'Old gold taken on this bill is still active. Cancel it first.');
    const plans = await snapshot(conn, 'instalment_plans', 'sale_id = ?', [sale.id]);
    const returns = await snapshot(conn, 'sales_returns', 'sale_id = ?', [sale.id]);
    if (returns.some((r) => r.status !== 'cancelled')) throw new HttpError(400, 'A return on this bill is still active. Cancel it first.');
    return [
      { table: 'sale_lines', rows: await snapshot(conn, 'sale_lines', 'sale_id = ?', [sale.id]) },
      { table: 'old_gold_receipts', rows: oldGold },
      { table: 'old_gold_lines', rows: oldGold.length ? await snapshot(conn, 'old_gold_lines', 'receipt_id IN (?)', [oldGold.map((g) => g.id)]) : [] },
      { table: 'customer_payments', rows: payments },
      { table: 'instalment_plans', rows: plans },
      { table: 'instalment_schedule', rows: plans.length ? await snapshot(conn, 'instalment_schedule', 'plan_id IN (?)', [plans.map((p) => p.id)]) : [] },
      { table: 'sales_returns', rows: returns },
      { table: 'sales_return_lines', rows: returns.length ? await snapshot(conn, 'sales_return_lines', 'return_id IN (?)', [returns.map((r) => r.id)]) : [] },
    ];
  },
});

export default router;
