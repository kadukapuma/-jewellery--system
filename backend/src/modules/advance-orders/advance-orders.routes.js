import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../../config/db.js';
import { requirePermission } from '../../middleware/auth.js';
import { HttpError, parseId } from '../../utils/httpError.js';
import { registered } from '../../utils/changeGuard.js';
import { cancelledRecordRoutes } from '../../utils/cancelledRecords.js';
import { snapshot } from '../../utils/recycleBin.js';
import { PAYMENT_METHODS, dateSchema, idSchema, optionalText } from '../../utils/validation.js';
import { assertDayOpen, dbToday } from '../../utils/dayLock.js';
import { writeAudit } from '../../utils/audit.js';
import { cancelReason, money as fmtMoney, runCancel, sendCancel } from '../../utils/cancelEffects.js';
import { nextDocumentNumber } from '../../utils/sequences.js';
import { BANK_JOIN_SQL, BANK_LABEL_SQL, bankAccountIdField, resolveBankAccount } from '../../utils/bankAccount.js';
import { calcPriceRange } from '../../services/pricing.js';
import { lockReceipts, orderStanding, splitCancel } from '../../services/advanceOrders.js';
import { applyCustomerAdvances } from '../customer-payments/customer-payments.service.js';
import { createSale, createSchema } from '../sales/sales.service.js';
import { notFreeReason, syncReservedStatus } from '../items/items.service.js';

// Advance orders: a customer picks pieces they cannot pay for yet.
//   active   - the pieces are kept aside (items.reserved_qty; status 'reserved' once every piece of the item is kept);
//              the customer pays bit by bit. One or more pieces of a multi-piece item line can be kept.
//              Nothing is priced yet: the price follows the gold rate every day.
//   released - paid in full at the day's price: the pieces went out on a normal bill (sale_id), and the
//              order's receipts were put on that bill. Anything paid beyond the price is the customer's advance.
//   cancelled- the pieces are back on sale. The shop may keep a deduction; the rest of the money is given
//              back (money out) or kept as the customer's advance. The part refunded / kept is locked on the
//              receipts (customer_payments.locked_amount), so it never becomes a free advance.
// Money is ordinary customer receipts with advance_order_id. While the order is active they are not the
// customer's free advance (they do not pay other bills).

const router = Router();

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const optionalDate = dateSchema.optional().nullable().or(z.literal('').transform(() => null));
const amountField = (label) => z.coerce.number({ error: `Enter the ${label}` }).min(0, 'Cannot be negative').max(1e10).default(0);

const paymentFields = {
  amount: amountField('amount'),
  method: z.enum(PAYMENT_METHODS).default('cash'),
  bank_account_id: bankAccountIdField,
  reference_no: optionalText(50),
  cheque_date: optionalDate,
};

const createOrderSchema = z.object({
  customer_id: z.coerce.number({ error: 'Choose a customer' }).int().positive('Choose a customer'),
  order_date: dateSchema,
  promised_date: optionalDate,
  items: z.array(z.object({
    item_id: idSchema,
    qty: z.coerce.number().int('Whole number only').min(1, 'At least 1').max(10000).default(1),
  })).min(1, 'Add at least one item').max(50),
  notes: optionalText(255),
  advance: z.object(paymentFields).optional().nullable(),
});

const paySchema = z.object({ payment_date: dateSchema, ...paymentFields, notes: optionalText(255) });

const releaseSchema = z.object({
  salesman_id: z.coerce.number().int().positive().optional().nullable(),
  // Price for each piece; left out = its max price today.
  lines: z.array(z.object({ item_id: idSchema, unit_price: z.coerce.number().positive().max(1e12).optional().nullable() })).max(50).default([]),
  payments: createSchema.shape.payments,
  use_advance: z.boolean().default(false),
  expected_total: z.coerce.number().optional().nullable(),
  notes: optionalText(255),
});

const cancelSchema = z.object({
  deduction: amountField('deduction'),
  // Default 'credit' so a cancel with no details (e.g. from the reporting database) never pays money out.
  refund_mode: z.enum(['cash', 'credit']).default('credit'),
  refund_method: z.enum(PAYMENT_METHODS).default('cash'),
  bank_account_id: bankAccountIdField,
  reference_no: optionalText(50),
});

const editSchema = z.object({ promised_date: optionalDate, notes: optionalText(255) });

const listSchema = z.object({
  status: z.enum(['active', 'released', 'cancelled', 'all']).default('active'),
  customer_id: z.coerce.number().int().positive().optional(),
  search: z.string().trim().max(50).default(''),
  page: z.coerce.number().int().min(0).default(0),
  page_size: z.coerce.number().int().min(1).max(200).default(25),
});

const PAID_SQL = `COALESCE((SELECT SUM(p.amount) FROM customer_payments p WHERE p.advance_order_id = o.id AND p.status = 'active'), 0)`;

const ORDER_SELECT = `
  SELECT o.*, c.name AS customer_name, c.phone AS customer_phone, s.invoice_no, s.total AS sale_total,
         u.name AS created_by_name, ${PAID_SQL} AS paid_amount, ${BANK_LABEL_SQL()} AS bank_account_label
  FROM advance_orders o
  JOIN customers c ON c.id = o.customer_id
  LEFT JOIN sales s ON s.id = o.sale_id
  JOIN users u ON u.id = o.created_by
  ${BANK_JOIN_SQL('o')}`;

// Pieces of the orders, each priced at today's gold rate (null when the karat has no price yet).
async function orderLines(db, orderIds) {
  if (!orderIds.length) return new Map();
  const [rows] = await db.query(
    `SELECT l.id, l.order_id, l.item_id, l.qty, l.price_at_order, l.gram_price_at_order,
            i.item_code, i.barcode, i.name AS item_name, i.status AS item_status, i.net_weight_g, i.wastage_g, i.making_charge,
            i.price_min_percent, i.price_max_percent, k.name AS karat_name, cat.name AS category_name, cp.gram_price AS current_gram_price
     FROM advance_order_lines l
     JOIN items i ON i.id = l.item_id
     JOIN karats k ON k.id = l.karat_id
     JOIN categories cat ON cat.id = i.category_id
     LEFT JOIN v_current_gold_prices cp ON cp.karat_id = i.karat_id
     WHERE l.order_id IN (?) ORDER BY l.id`,
    [orderIds],
  );
  const byOrder = new Map();
  for (const r of rows) {
    const range = r.current_gram_price === null ? null : calcPriceRange(r, Number(r.current_gram_price));
    const line = {
      ...r,
      qty: Number(r.qty),
      price_at_order: Number(r.price_at_order),
      price_now: range?.final ?? null,
      price_min_now: range?.min ?? null,
      price_max_now: range?.max ?? null,
    };
    if (!byOrder.has(r.order_id)) byOrder.set(r.order_id, []);
    byOrder.get(r.order_id).push(line);
  }
  return byOrder;
}

function toOrder(row, lines = []) {
  const paid = round2(row.paid_amount);
  const missingPrice = lines.some((l) => l.price_max_now === null);
  const valueNow = round2(lines.reduce((s, l) => s + (l.price_max_now || 0) * l.qty, 0));
  const standing = orderStanding(valueNow, paid);
  return {
    ...row,
    deduction: Number(row.deduction),
    refund_amount: Number(row.refund_amount),
    credited_amount: Number(row.credited_amount),
    paid_amount: paid,
    lines,
    value_now: row.status === 'active' && !missingPrice ? valueNow : null,
    balance_now: row.status === 'active' && !missingPrice ? standing.balance : null,
    extra_now: row.status === 'active' && !missingPrice ? standing.extra : null,
    fully_paid_now: row.status === 'active' && !missingPrice && standing.fully_paid,
    missing_price: missingPrice,
  };
}

async function findOrder(db, id, lock = false) {
  const [rows] = await db.query(`${ORDER_SELECT} WHERE o.id = ?${lock ? ' FOR UPDATE' : ''}`, [id]);
  if (!rows.length) throw new HttpError(404, 'Advance order not found');
  const lines = await orderLines(db, [id]);
  return toOrder(rows[0], lines.get(id) || []);
}

async function orderReceipts(db, id) {
  const [rows] = await db.query(
    `SELECT p.id, p.receipt_no, p.payment_date, p.amount, p.locked_amount, p.method, p.reference_no, p.status, p.notes,
            COALESCE((SELECT SUM(a.amount) FROM customer_payment_allocations a WHERE a.payment_id = p.id), 0) AS allocated,
            ${BANK_LABEL_SQL()} AS bank_account_label
     FROM customer_payments p ${BANK_JOIN_SQL('p')} WHERE p.advance_order_id = ? ORDER BY p.payment_date, p.id`,
    [id],
  );
  return rows.map((p) => ({ ...p, amount: Number(p.amount), locked_amount: Number(p.locked_amount), allocated: Number(p.allocated) }));
}

async function findOrderFull(db, id) {
  const order = await findOrder(db, id);
  return { ...order, payments: await orderReceipts(db, id) };
}

async function addReceipt(conn, req, order, date, pay, note) {
  if (!pay || !(pay.amount > 0)) return null;
  await assertDayOpen(conn, date);
  const bankAccountId = await resolveBankAccount(conn, pay.method, pay.bank_account_id);
  const receiptNo = await nextDocumentNumber(conn, 'RCP');
  const [result] = await conn.query(
    `INSERT INTO customer_payments (receipt_no, customer_id, advance_order_id, payment_date, amount, method, bank_account_id, reference_no, cheque_date, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [receiptNo, order.customer_id, order.id, date, pay.amount, pay.method, bankAccountId, pay.reference_no ?? null, pay.cheque_date ?? null,
      pay.notes || `${note} ${order.order_no}`, req.user.id],
  );
  await writeAudit(conn, req, { action: 'create', table: 'customer_payments', recordId: result.insertId, newValues: { ...pay, receipt_no: receiptNo, advance_order_id: order.id } });
  return receiptNo;
}

router.get('/', requirePermission('advance_orders.view'), async (req, res) => {
  const q = listSchema.parse(req.query);
  const where = [];
  const params = [];
  if (q.status !== 'all') { where.push('o.status = ?'); params.push(q.status); }
  if (q.customer_id) { where.push('o.customer_id = ?'); params.push(q.customer_id); }
  if (q.search) {
    where.push(`(o.order_no LIKE ? OR c.name LIKE ? OR c.phone LIKE ?
                 OR EXISTS (SELECT 1 FROM advance_order_lines l JOIN items i ON i.id = l.item_id
                            WHERE l.order_id = o.id AND (i.item_code LIKE ? OR i.barcode = ? OR i.name LIKE ?)))`);
    params.push(`%${q.search}%`, `%${q.search}%`, `%${q.search}%`, `%${q.search}%`, q.search, `%${q.search}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM advance_orders o JOIN customers c ON c.id = o.customer_id ${whereSql}`, params);
  const [counts] = await pool.query('SELECT status, COUNT(*) AS n FROM advance_orders GROUP BY status');
  const [rows] = await pool.query(
    `${ORDER_SELECT} ${whereSql} ORDER BY FIELD(o.status, 'active', 'released', 'cancelled'), o.order_date DESC, o.id DESC LIMIT ? OFFSET ?`,
    [...params, q.page_size, q.page * q.page_size],
  );
  const lines = await orderLines(pool, rows.map((r) => r.id));
  res.json({
    total,
    counts: Object.fromEntries(counts.map((c) => [c.status, Number(c.n)])),
    orders: rows.map((r) => toOrder(r, lines.get(r.id) || [])),
  });
});

router.get('/:id', requirePermission('advance_orders.view'), async (req, res) => {
  res.json(await findOrderFull(pool, parseId(req.params.id)));
});

// Keep pieces aside for a customer, with an optional first advance.
router.post('/', requirePermission('advance_orders.create'), registered('advance_orders.create', async (req, res) => {
  const data = createOrderSchema.parse(req.body);
  const ids = data.items.map((l) => l.item_id);
  if (new Set(ids).size !== ids.length) throw new HttpError(400, 'The same item is on the order twice');
  const id = await withTransaction(async (conn) => {
    await assertDayOpen(conn, data.order_date);
    const [[customer]] = await conn.query('SELECT id FROM customers WHERE id = ?', [data.customer_id]);
    if (!customer) throw new HttpError(400, 'Customer not found');
    if (data.promised_date && data.promised_date < data.order_date) throw new HttpError(400, 'The pay-by date is before the order date');

    const items = [];
    for (const line of data.items) {
      const [[item]] = await conn.query(
        `SELECT i.*, cp.gram_price AS current_gram_price FROM items i
         LEFT JOIN v_current_gold_prices cp ON cp.karat_id = i.karat_id WHERE i.id = ? FOR UPDATE`,
        [line.item_id],
      );
      if (!item) throw new HttpError(400, 'Item not found');
      const problem = notFreeReason(item, line.qty);
      if (problem) throw new HttpError(400, problem);
      items.push({ ...item, qty: line.qty });
    }

    const orderNo = await nextDocumentNumber(conn, 'ADV');
    const [result] = await conn.query(
      `INSERT INTO advance_orders (order_no, customer_id, order_date, promised_date, notes, status, created_by)
       VALUES (?, ?, ?, ?, ?, 'active', ?)`,
      [orderNo, data.customer_id, data.order_date, data.promised_date ?? null, data.notes, req.user.id],
    );
    const order = { id: result.insertId, order_no: orderNo, customer_id: data.customer_id };
    for (const item of items) {
      const gram = item.current_gram_price === null ? 0 : Number(item.current_gram_price);
      const priceAtOrder = gram ? calcPriceRange(item, gram).max : 0;
      await conn.query(
        'INSERT INTO advance_order_lines (order_id, item_id, karat_id, qty, price_at_order, gram_price_at_order) VALUES (?, ?, ?, ?, ?, ?)',
        [order.id, item.id, item.karat_id, item.qty, priceAtOrder, gram],
      );
      await conn.query('UPDATE items SET reserved_qty = reserved_qty + ? WHERE id = ?', [item.qty, item.id]);
      await syncReservedStatus(conn, item.id);
    }
    await addReceipt(conn, req, order, data.order_date, data.advance, 'Advance for order');
    await writeAudit(conn, req, {
      action: 'create', table: 'advance_orders', recordId: order.id,
      newValues: { ...data, order_no: orderNo, items: items.map((i) => `${i.item_code}${i.qty > 1 ? ` × ${i.qty}` : ''}`) },
    });
    return order.id;
  });
  res.status(201).json(await findOrderFull(pool, id));
}));

// Pay-by date and note only; pieces and money change through their own steps.
router.put('/:id', requirePermission('advance_orders.create'), async (req, res) => {
  const id = parseId(req.params.id);
  const data = editSchema.parse(req.body);
  await withTransaction(async (conn) => {
    const before = await findOrder(conn, id, true);
    if (before.status !== 'active') throw new HttpError(400, `${before.order_no} is already ${before.status}`);
    if (data.promised_date && data.promised_date < String(before.order_date).slice(0, 10)) throw new HttpError(400, 'The pay-by date is before the order date');
    await conn.query('UPDATE advance_orders SET promised_date = ?, notes = ? WHERE id = ?', [data.promised_date ?? null, data.notes, id]);
    await writeAudit(conn, req, { action: 'update', table: 'advance_orders', recordId: id, oldValues: { promised_date: before.promised_date, notes: before.notes }, newValues: data });
  });
  res.json(await findOrderFull(pool, id));
});

// Another payment towards the order. Never more than today's price still to pay.
router.post('/:id/payments', requirePermission('advance_orders.payment'), async (req, res) => {
  const id = parseId(req.params.id);
  const data = paySchema.parse(req.body);
  if (!(data.amount > 0)) throw new HttpError(400, 'Amount must be above 0');
  await withTransaction(async (conn) => {
    const order = await findOrder(conn, id, true);
    if (order.status !== 'active') throw new HttpError(400, `${order.order_no} is already ${order.status}`);
    if (order.balance_now !== null && data.amount > order.balance_now + 0.005) {
      throw new HttpError(400, `Only ${order.balance_now.toFixed(2)} is left to pay at today's gold rate`);
    }
    await addReceipt(conn, req, order, data.payment_date, data, 'Payment for order');
  });
  res.status(201).json(await findOrderFull(pool, id));
});

// Paid in full at today's price: the pieces go out on a normal bill and the order's money goes on it.
router.post('/:id/release', requirePermission('advance_orders.release'), registered('advance_orders.release', async (req, res) => {
  const id = parseId(req.params.id);
  const data = releaseSchema.parse(req.body);
  const result = await withTransaction(async (conn) => {
    const order = await findOrder(conn, id, true);
    if (order.status !== 'active') throw new HttpError(400, `${order.order_no} is already ${order.status}`);
    const prices = new Map(data.lines.map((l) => [l.item_id, l.unit_price ?? null]));
    const receipts = (await orderReceipts(conn, id)).filter((p) => p.status === 'active');
    const sale = createSchema.parse({
      customer_id: order.customer_id,
      salesman_id: data.salesman_id ?? null,
      lines: order.lines.map((l) => ({ item_id: l.item_id, qty: l.qty, unit_price: prices.get(l.item_id) ?? null })),
      payments: data.payments,
      use_advance: data.use_advance,
      expected_total: data.expected_total ?? null,
      notes: data.notes || `Advance order ${order.order_no}`,
    });
    const { saleId, change } = await createSale(conn, req, sale, {
      reservedOrderId: id,
      prepaid: receipts.map((p) => ({ id: p.id, amount: round2(p.amount - p.allocated - p.locked_amount) })),
      noCredit: true,
    });
    await conn.query(
      "UPDATE advance_orders SET status = 'released', sale_id = ?, released_date = ? WHERE id = ?",
      [saleId, await dbToday(conn), id],
    );
    // Paid beyond today's price (the gold rate fell): that money is now the customer's advance.
    await applyCustomerAdvances(conn, order.customer_id);
    await writeAudit(conn, req, { action: 'release', table: 'advance_orders', recordId: id, newValues: { sale_id: saleId, paid_before: order.paid_amount } });
    return { saleId, change };
  });
  res.json({ ...(await findOrderFull(pool, id)), sale_id: result.saleId, change: result.change });
}));

// The customer backs out: the pieces go back on sale. The shop may keep a deduction; the rest is given back
// or kept as the customer's advance.
router.post('/:id/cancel', requirePermission('advance_orders.cancel'), registered('advance_orders.cancel', async (req, res) => {
  const id = parseId(req.params.id);
  const reason = cancelReason(req);
  const data = cancelSchema.parse(req.body);
  const outcome = await runCancel(req, { table: 'advance_orders', recordId: id }, async (conn, fx) => {
    const order = await findOrder(conn, id, true);
    if (order.status !== 'active') throw new HttpError(400, `${order.order_no} is already ${order.status}`);
    const today = await dbToday(conn);
    await assertDayOpen(conn, today);
    await fx.watchCustomer(conn, order.customer_id);

    for (const l of order.lines) {
      await conn.query('UPDATE items SET reserved_qty = GREATEST(0, reserved_qty - ?) WHERE id = ?', [l.qty, l.item_id]);
      await syncReservedStatus(conn, l.item_id);
      fx.add('stock', `${l.item_code} ${l.item_name}${l.qty > 1 ? ` × ${l.qty}` : ''} ${l.qty > 1 ? 'are' : 'is'} back on sale`, '/items');
    }

    const receipts = (await orderReceipts(conn, id)).filter((p) => p.status === 'active');
    const paid = round2(receipts.reduce((s, p) => s + p.amount - p.allocated - p.locked_amount, 0));
    let split;
    try {
      split = splitCancel({ paid, deduction: data.deduction, mode: data.refund_mode });
    } catch (err) {
      throw new HttpError(400, err.message);
    }
    const refundMethod = split.refund > 0 ? data.refund_method : null;
    const bankAccountId = split.refund > 0 ? await resolveBankAccount(conn, refundMethod, data.bank_account_id, 'account the refund is paid from') : null;
    for (const r of lockReceipts(receipts, round2(split.refund + split.deduction))) {
      await conn.query('UPDATE customer_payments SET locked_amount = locked_amount + ? WHERE id = ?', [r.lock, r.id]);
    }
    if (split.refund > 0) fx.add('receipt', `Give ${fmtMoney(split.refund)} back to ${order.customer_name}`);
    if (split.deduction > 0) fx.add('receipt', `The shop keeps ${fmtMoney(split.deduction)} as a deduction`);
    if (split.credit > 0) fx.add('receipt', `${fmtMoney(split.credit)} stays with the shop as ${order.customer_name}'s advance`);

    await conn.query(
      `UPDATE advance_orders SET status = 'cancelled', cancel_date = ?, deduction = ?, refund_mode = ?, refund_method = ?, bank_account_id = ?,
                                 reference_no = ?, refund_amount = ?, credited_amount = ?, cancel_reason = ? WHERE id = ?`,
      [today, split.deduction, data.refund_mode, refundMethod, bankAccountId, split.refund > 0 ? data.reference_no : null,
        split.refund, split.credit, reason, id],
    );
    if (split.credit > 0) await applyCustomerAdvances(conn, order.customer_id); // the advance pays the customer's open bills
    await writeAudit(conn, req, { action: 'cancel', table: 'advance_orders', recordId: id, newValues: { reason, paid, ...split, refund_method: refundMethod } });
  });
  await sendCancel(res, outcome, () => findOrderFull(pool, id));
}));

// A cancelled order can be deleted with its lines once no receipt of it is active.
cancelledRecordRoutes(router, {
  table: 'advance_orders',
  module: 'advance_orders',
  children: async (conn, order) => {
    const payments = await snapshot(conn, 'customer_payments', 'advance_order_id = ?', [order.id]);
    if (payments.some((p) => p.status !== 'cancelled')) {
      throw new HttpError(400, 'Money was received on this order. It stays on record, so the order cannot be deleted.');
    }
    return [
      { table: 'advance_order_lines', rows: await snapshot(conn, 'advance_order_lines', 'order_id = ?', [order.id]) },
      { table: 'customer_payments', rows: payments },
    ];
  },
});

export default router;
