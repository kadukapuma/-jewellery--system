// Sales returns: a customer brings back some (or all) items of a bill.
//   - The items go back into stock.
//   - The return's value first comes off what is still owed on the bill.
//   - Money already paid beyond the new bill total is either given back now (refund: cash / bank, money out)
//     or kept as the customer's advance (credit), which then pays their other open bills.
// A bill can have several returns until every piece is back. A return can be cancelled (everything reversed).
import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../../config/db.js';
import { requirePermission } from '../../middleware/auth.js';
import { HttpError, parseId } from '../../utils/httpError.js';
import { registered } from '../../utils/changeGuard.js';
import { PAYMENT_METHODS, dateSchema, idSchema, optionalText } from '../../utils/validation.js';
import { writeAudit } from '../../utils/audit.js';
import { assertDayOpen } from '../../utils/dayLock.js';
import { cancelReason, grams, money, runCancel, sendCancel } from '../../utils/cancelEffects.js';
import { nextDocumentNumber } from '../../utils/sequences.js';
import { BANK_JOIN_SQL, BANK_LABEL_SQL, bankAccountIdField, resolveBankAccount } from '../../utils/bankAccount.js';
import { allocateCustomerPayment, applyCustomerAdvances, recomputeSale } from '../customer-payments/customer-payments.service.js';
import { lineReturnValue, lineReturnWeight, saleLineValue, settleReturn, splitExcess } from '../../services/returns.js';

const router = Router();

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const round3 = (n) => Math.round(Number(n || 0) * 1000) / 1000;

const createSchema = z.object({
  sale_id: idSchema,
  lines: z
    .array(z.object({
      sale_line_id: idSchema,
      qty: z.coerce.number().int('Whole number only').min(1, 'At least 1').max(100000),
    }))
    .min(1, 'Choose at least one item to take back')
    .max(100),
  deduction: z.coerce.number().min(0, 'Cannot be negative').max(1e12).default(0),
  refund_mode: z.enum(['cash', 'credit']),
  refund_method: z.enum(PAYMENT_METHODS).default('cash'),
  bank_account_id: bankAccountIdField,
  reference_no: optionalText(50),
  // Money to give back now (cash mode). Leave out to give back everything that can be given back.
  refund_amount: z.coerce.number().min(0, 'Cannot be negative').max(1e12).optional().nullable(),
  reason: z.string({ error: 'Give a reason' }).trim().min(1, 'Give a reason').max(255),
  notes: optionalText(255),
});

const listSchema = z.object({
  search: z.string().trim().max(50).default(''),
  customer_id: z.coerce.number().int().positive().optional(),
  sale_id: z.coerce.number().int().positive().optional(),
  status: z.enum(['active', 'cancelled', 'all']).default('active'),
  refund_mode: z.enum(['cash', 'credit', 'all']).default('all'),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  page: z.coerce.number().int().min(0).default(0),
  page_size: z.coerce.number().int().min(1).max(200).default(25),
});

export async function findSalesReturn(db, id) {
  const [[ret]] = await db.query(
    `SELECT r.*, s.invoice_no, s.sale_date, s.total AS sale_total, c.name AS customer_name, c.phone AS customer_phone,
            u.name AS created_by_name, ${BANK_LABEL_SQL()} AS bank_account_label
     FROM sales_returns r
     JOIN sales s ON s.id = r.sale_id
     LEFT JOIN customers c ON c.id = r.customer_id
     JOIN users u ON u.id = r.created_by
     ${BANK_JOIN_SQL('r')}
     WHERE r.id = ?`,
    [id],
  );
  if (!ret) throw new HttpError(404, 'Sales return not found');
  const [lines] = await db.query(
    `SELECT rl.*, i.item_code, i.barcode, i.name AS item_name, k.name AS karat_name, cat.name AS category_name, sl.qty AS sold_qty
     FROM sales_return_lines rl
     JOIN sale_lines sl ON sl.id = rl.sale_line_id
     JOIN items i ON i.id = rl.item_id
     JOIN karats k ON k.id = rl.karat_id
     JOIN categories cat ON cat.id = i.category_id
     WHERE rl.return_id = ? ORDER BY rl.id`,
    [id],
  );
  return { ...ret, lines };
}

// The bill's lines with what can still come back, and the bill's money as it stands.
export async function returnableOfSale(db, saleId, { lock = false } = {}) {
  const [[sale]] = await db.query(
    `SELECT s.*, c.name AS customer_name,
            (SELECT COUNT(*) FROM instalment_plans ip WHERE ip.sale_id = s.id AND ip.status = 'active') AS instalment_active
     FROM sales s LEFT JOIN customers c ON c.id = s.customer_id WHERE s.id = ?${lock ? ' FOR UPDATE' : ''}`,
    [saleId],
  );
  if (!sale) throw new HttpError(404, 'Bill not found');
  const [lines] = await db.query(
    `SELECT sl.id AS sale_line_id, sl.item_id, sl.karat_id, sl.qty, sl.net_weight_g, sl.billed_weight_g, sl.line_total, sl.unit_cost,
            i.item_code, i.name AS item_name, k.name AS karat_name, cat.name AS category_name,
            COALESCE(SUM(rl.qty), 0) AS returned_qty, COALESCE(SUM(rl.amount), 0) AS returned_value,
            COALESCE(SUM(rl.net_weight_g), 0) AS returned_net_g, COALESCE(SUM(rl.billed_weight_g), 0) AS returned_billed_g
     FROM sale_lines sl
     JOIN items i ON i.id = sl.item_id
     JOIN karats k ON k.id = sl.karat_id
     JOIN categories cat ON cat.id = i.category_id
     LEFT JOIN (sales_return_lines rl JOIN sales_returns r ON r.id = rl.return_id AND r.status = 'active') ON rl.sale_line_id = sl.id
     WHERE sl.sale_id = ?
     GROUP BY sl.id ORDER BY sl.id`,
    [saleId],
  );
  const sumLines = lines.reduce((s, l) => s + Number(l.line_total), 0);
  return {
    sale: {
      id: sale.id, invoice_no: sale.invoice_no, sale_date: sale.sale_date, customer_id: sale.customer_id, customer_name: sale.customer_name,
      status: sale.status, total: Number(sale.total), returned_amount: Number(sale.returned_amount), paid_amount: Number(sale.paid_amount),
      refunded_amount: Number(sale.refunded_amount), balance: Number(sale.balance), instalment_active: Number(sale.instalment_active) > 0,
    },
    lines: lines.map((l) => {
      const lineValue = saleLineValue(l.line_total, sale.total, sumLines);
      return {
        ...l,
        qty: Number(l.qty),
        returned_qty: Number(l.returned_qty),
        returned_value: round2(l.returned_value),
        returned_net_g: round3(l.returned_net_g),
        returned_billed_g: round3(l.returned_billed_g),
        returnable_qty: Number(l.qty) - Number(l.returned_qty),
        line_value: lineValue,
      };
    }),
  };
}

// Why a bill cannot take a return (null = it can).
function returnBlock(sale) {
  if (sale.status !== 'completed') return 'This bill is cancelled';
  if (sale.instalment_active) return 'This bill is on an instalment plan. Use "Correct bill" or cancel the bill instead.';
  return null;
}

// Takes `amount` of the payments on a bill off it, newest payment first. That money becomes the customer's advance.
async function releaseSaleAllocations(conn, saleId, amount) {
  let left = round2(amount);
  if (left <= 0) return;
  const [rows] = await conn.query(
    `SELECT a.id, a.amount FROM customer_payment_allocations a JOIN customer_payments p ON p.id = a.payment_id
     WHERE a.sale_id = ? AND p.status = 'active'
     ORDER BY p.payment_date DESC, a.id DESC FOR UPDATE`,
    [saleId],
  );
  for (const a of rows) {
    if (left <= 0) break;
    const take = round2(Math.min(left, Number(a.amount)));
    if (take >= Number(a.amount)) await conn.query('DELETE FROM customer_payment_allocations WHERE id = ?', [a.id]);
    else await conn.query('UPDATE customer_payment_allocations SET amount = amount - ? WHERE id = ?', [take, a.id]);
    left = round2(left - take);
  }
  if (left > 0.005) throw new HttpError(409, 'The payments on this bill do not add up. Refresh and try again.');
}

router.get('/', requirePermission('sales_returns.view'), async (req, res) => {
  const q = listSchema.parse(req.query);
  const where = [];
  const params = [];
  if (q.search) {
    where.push('(r.return_no LIKE ? OR s.invoice_no LIKE ? OR c.name LIKE ? OR c.phone LIKE ?)');
    params.push(...Array(4).fill(`%${q.search}%`));
  }
  if (q.customer_id) { where.push('r.customer_id = ?'); params.push(q.customer_id); }
  if (q.sale_id) { where.push('r.sale_id = ?'); params.push(q.sale_id); }
  if (q.status !== 'all') { where.push('r.status = ?'); params.push(q.status); }
  if (q.refund_mode !== 'all') { where.push('r.refund_mode = ?'); params.push(q.refund_mode); }
  if (q.from) { where.push('r.return_date >= ?'); params.push(q.from); }
  if (q.to) { where.push('r.return_date < DATE_ADD(?, INTERVAL 1 DAY)'); params.push(q.to); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const from = 'FROM sales_returns r JOIN sales s ON s.id = r.sale_id LEFT JOIN customers c ON c.id = r.customer_id';
  const [[sums]] = await pool.query(
    `SELECT COUNT(*) AS total, COALESCE(SUM(r.total), 0) AS amount, COALESCE(SUM(r.refund_amount), 0) AS refunded,
            COALESCE(SUM(r.credited_amount), 0) AS credited
     ${from} ${whereSql}`,
    params,
  );
  const [rows] = await pool.query(
    `SELECT r.*, s.invoice_no, c.name AS customer_name, c.phone AS customer_phone,
            (SELECT COALESCE(SUM(rl.qty), 0) FROM sales_return_lines rl WHERE rl.return_id = r.id) AS pieces
     ${from} ${whereSql} ORDER BY r.return_date DESC, r.id DESC LIMIT ? OFFSET ?`,
    [...params, q.page_size, q.page * q.page_size],
  );
  res.json({
    total: sums.total,
    sums: { amount: round2(sums.amount), refunded: round2(sums.refunded), credited: round2(sums.credited) },
    returns: rows.map((r) => ({ ...r, pieces: Number(r.pieces) })),
  });
});

router.get('/sale/:saleId', requirePermission('sales_returns.create', 'sales_returns.view'), async (req, res) => {
  const data = await returnableOfSale(pool, parseId(req.params.saleId));
  res.json({ ...data, blocked: returnBlock(data.sale) });
});

router.get('/:id', requirePermission('sales_returns.view'), async (req, res) => {
  res.json(await findSalesReturn(pool, parseId(req.params.id)));
});

router.post('/', requirePermission('sales_returns.create'), registered('sales_returns.create', async (req, res) => {
  const data = createSchema.parse(req.body);
  const ids = data.lines.map((l) => l.sale_line_id);
  if (new Set(ids).size !== ids.length) throw new HttpError(400, 'The same item is listed twice');

  const id = await withTransaction(async (conn) => {
    await assertDayOpen(conn); // returns are dated now
    const { sale, lines: saleLines } = await returnableOfSale(conn, data.sale_id, { lock: true });
    const blocked = returnBlock(sale);
    if (blocked) throw new HttpError(400, blocked);

    // 1. Value of every line taken back.
    const lines = [];
    for (const req_ of data.lines) {
      const line = saleLines.find((l) => l.sale_line_id === req_.sale_line_id);
      if (!line) throw new HttpError(400, 'That item is not on this bill');
      if (req_.qty > line.returnable_qty) {
        throw new HttpError(400, line.returnable_qty > 0
          ? `${line.item_code}: only ${line.returnable_qty} can come back`
          : `${line.item_code} has already been returned`);
      }
      const base = { lineQty: line.qty, qty: req_.qty, returnedQty: line.returned_qty };
      lines.push({
        line,
        qty: req_.qty,
        amount: lineReturnValue({ ...base, lineValue: line.line_value, returnedValue: line.returned_value }),
        net_weight_g: lineReturnWeight({ ...base, lineWeight: line.net_weight_g, returnedWeight: line.returned_net_g }),
        billed_weight_g: lineReturnWeight({ ...base, lineWeight: line.billed_weight_g, returnedWeight: line.returned_billed_g }),
      });
    }
    let gross = round2(lines.reduce((s, l) => s + l.amount, 0));
    // Sharing the bill discount over the lines can round a cent or two over what is left on the bill.
    const left = round2(sale.total - sale.returned_amount);
    if (gross > left) {
      if (gross - left > 0.01 * saleLines.length + 0.005) throw new HttpError(400, 'The return is worth more than what is left on the bill');
      lines[lines.length - 1].amount = round2(lines[lines.length - 1].amount - (gross - left));
      gross = left;
    }
    if (data.deduction > gross) throw new HttpError(400, 'The deduction cannot be more than the value of the items');
    const total = round2(gross - data.deduction);

    // 2. Money: first off what is still owed, the rest is refunded or kept as the customer's advance.
    const settle = settleReturn({ total: sale.total, returned: sale.returned_amount, paid: sale.paid_amount, refunded: sale.refunded_amount, value: total });
    if (data.refund_mode === 'credit' && !sale.customer_id && settle.excess > 0) {
      throw new HttpError(400, 'A walk-in bill can only be refunded in cash (there is no customer account to keep the money in)');
    }
    let split;
    try {
      split = splitExcess({ excess: settle.excess, mode: data.refund_mode, amount: data.refund_amount, hasParty: !!sale.customer_id });
    } catch (err) {
      throw new HttpError(400, err.message);
    }
    const refunding = split.refund > 0;
    const bankAccountId = refunding ? await resolveBankAccount(conn, data.refund_method, data.bank_account_id, 'bank account the refund is paid from') : null;

    // 3. Save the return.
    const returnNo = await nextDocumentNumber(conn, 'SRT');
    const [result] = await conn.query(
      `INSERT INTO sales_returns (return_no, sale_id, customer_id, return_date, gross_amount, deduction, total, refund_mode,
                                  refund_method, bank_account_id, reference_no, refund_amount, credited_amount, reason, notes, created_by)
       VALUES (?, ?, ?, NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [returnNo, sale.id, sale.customer_id, gross, data.deduction, total, data.refund_mode,
        refunding ? data.refund_method : null, bankAccountId, refunding ? data.reference_no : null,
        split.refund, split.credit, data.reason, data.notes, req.user.id],
    );
    const returnId = result.insertId;

    // 4. Items back into stock.
    for (const l of lines) {
      await conn.query(
        `INSERT INTO sales_return_lines (return_id, sale_line_id, item_id, karat_id, qty, net_weight_g, billed_weight_g, amount, unit_cost)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [returnId, l.line.sale_line_id, l.line.item_id, l.line.karat_id, l.qty, l.net_weight_g, l.billed_weight_g, l.amount, Number(l.line.unit_cost)],
      );
      await conn.query("UPDATE items SET stock_qty = stock_qty + ?, status = 'in_stock' WHERE id = ?", [l.qty, l.line.item_id]);
      // Linked to the bill, so the stock history opens it (and the reporting copy follows the bill).
      await conn.query(
        `INSERT INTO stock_movements (item_id, movement_type, qty_change, weight_change_g, ref_table, ref_id, note, created_by)
         VALUES (?, 'sale_return', ?, ?, 'sales', ?, ?, ?)`,
        [l.line.item_id, l.qty, l.net_weight_g, sale.id, `Return ${returnNo}`, req.user.id],
      );
    }

    // 5. Paid money kept as an advance comes off the bill's payments; a refund stays on them and counts back.
    if (split.credit > 0) await releaseSaleAllocations(conn, sale.id, split.credit);
    await recomputeSale(conn, sale.id);
    if (split.credit > 0) await applyCustomerAdvances(conn, sale.customer_id); // the advance pays the customer's other open bills

    await writeAudit(conn, req, {
      action: 'create',
      table: 'sales_returns',
      recordId: returnId,
      newValues: {
        return_no: returnNo, invoice_no: sale.invoice_no, gross, deduction: data.deduction, total,
        off_balance: settle.offBalance, refund: split.refund, credit: split.credit, refund_mode: data.refund_mode,
        reason: data.reason, lines: lines.map((l) => ({ item: l.line.item_code, qty: l.qty, amount: l.amount })),
      },
    });
    return returnId;
  });

  res.status(201).json(await findSalesReturn(pool, id));
}));

// Cancel a return: the items leave stock again (back to the customer), the bill is owed again,
// a refund is cancelled (the customer hands the money back) and an advance goes back onto the bill.
router.post('/:id/cancel', requirePermission('sales_returns.cancel'), registered('sales_returns.cancel', async (req, res) => {
  const id = parseId(req.params.id);
  const reason = cancelReason(req, { required: true });
  const outcome = await runCancel(req, { table: 'sales_returns', recordId: id }, async (conn, fx) => {
    const [[ret]] = await conn.query('SELECT * FROM sales_returns WHERE id = ? FOR UPDATE', [id]);
    if (!ret) throw new HttpError(404, 'Sales return not found');
    if (ret.status === 'cancelled') throw new HttpError(400, 'This return is already cancelled');
    await assertDayOpen(conn, ret.return_date);
    const [[sale]] = await conn.query('SELECT id, invoice_no, customer_id, status FROM sales WHERE id = ? FOR UPDATE', [ret.sale_id]);

    await fx.watchCustomer(conn, sale.customer_id);
    if (sale.customer_id) {
      const [open] = await conn.query("SELECT id FROM sales WHERE customer_id = ? AND status = 'completed'", [sale.customer_id]);
      await fx.watchSales(conn, open.map((s) => s.id));
    } else {
      await fx.watchSales(conn, [sale.id]);
    }

    const [lines] = await conn.query(
      `SELECT rl.*, i.item_code, i.name AS item_name FROM sales_return_lines rl JOIN items i ON i.id = rl.item_id WHERE rl.return_id = ?`,
      [id],
    );
    for (const l of lines) {
      const [[item]] = await conn.query('SELECT stock_qty, status FROM items WHERE id = ? FOR UPDATE', [l.item_id]);
      if (item.status !== 'in_stock' || item.stock_qty < l.qty) {
        throw new HttpError(400, `${l.item_code} is no longer in stock (sold again or moved), so this return cannot be cancelled`);
      }
      await conn.query("UPDATE items SET stock_qty = stock_qty - ?, status = IF(stock_qty = 0, 'sold', status) WHERE id = ?", [l.qty, l.item_id]);
      await conn.query(
        `INSERT INTO stock_movements (item_id, movement_type, qty_change, weight_change_g, ref_table, ref_id, note, created_by)
         VALUES (?, 'sale_return', ?, ?, 'sales', ?, ?, ?)`,
        [l.item_id, -l.qty, -Number(l.net_weight_g), sale.id, `Return ${ret.return_no} cancelled`, req.user.id],
      );
      fx.add('stock', `${l.item_code} ${l.item_name}${l.qty > 1 ? ` × ${l.qty}` : ''} leaves stock again and goes back to the customer (${grams(l.net_weight_g)})`, '/items');
    }
    if (Number(ret.refund_amount) > 0) fx.add('receipt', `The refund of ${money(ret.refund_amount)} is cancelled: take the money back from the customer`);

    await conn.query("UPDATE sales_returns SET status = 'cancelled', cancel_reason = ? WHERE id = ?", [reason, id]);
    await recomputeSale(conn, sale.id);
    // Money kept as an advance on this return goes back onto this bill first.
    if (sale.customer_id) {
      const [payments] = await conn.query(
        `SELECT p.id, p.amount - COALESCE((SELECT SUM(a.amount) FROM customer_payment_allocations a WHERE a.payment_id = p.id), 0) AS unallocated
         FROM customer_payments p
         WHERE p.customer_id = ? AND p.status = 'active'
           AND (p.repair_id IS NULL OR EXISTS (SELECT 1 FROM repair_orders ro WHERE ro.id = p.repair_id AND ro.status = 'cancelled'))
         HAVING unallocated > 0 ORDER BY p.payment_date, p.id`,
        [sale.customer_id],
      );
      for (const p of payments) {
        await allocateCustomerPayment(conn, { paymentId: p.id, customerId: sale.customer_id, amount: Number(p.unallocated), firstSaleId: sale.id });
      }
      await applyCustomerAdvances(conn, sale.customer_id);
    }
    await writeAudit(conn, req, { action: 'cancel', table: 'sales_returns', recordId: id, oldValues: { return_no: ret.return_no, total: ret.total }, newValues: { reason } });
  });
  await sendCancel(res, outcome, () => findSalesReturn(pool, id));
}));

export default router;
