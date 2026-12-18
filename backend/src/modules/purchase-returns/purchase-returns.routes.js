// Purchase returns: items sent back to the supplier (part or all of a purchase).
//   - The items leave stock (an item with nothing left becomes inactive).
//   - The return's value first comes off what is still owed on the purchase.
//   - Money already paid beyond the new purchase total is either taken back from the supplier now
//     (cash / bank, money in) or left with the supplier as an advance (settles their other purchases).
// A return can be cancelled: the items come back into stock and everything is reversed.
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
import { allocatePayment, applyAdvances, recomputePurchase } from '../supplier-payments/supplier-payments.service.js';
import { lineReturnValue, lineReturnWeight, settleReturn, splitExcess } from '../../services/returns.js';
import { syncReservedStatus } from '../items/items.service.js';

const router = Router();

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const round3 = (n) => Math.round(Number(n || 0) * 1000) / 1000;

const createSchema = z.object({
  purchase_id: idSchema,
  return_date: dateSchema,
  lines: z
    .array(z.object({
      purchase_line_id: idSchema,
      qty: z.coerce.number().int('Whole number only').min(1, 'At least 1').max(100000),
    }))
    .min(1, 'Choose at least one item to send back')
    .max(200),
  settlement: z.enum(['balance', 'cash']),
  method: z.enum(PAYMENT_METHODS).default('cash'),
  bank_account_id: bankAccountIdField,
  reference_no: optionalText(50),
  // Money the supplier gives back now (cash settlement). Leave out for all that can come back.
  received_amount: z.coerce.number().min(0, 'Cannot be negative').max(1e12).optional().nullable(),
  reason: z.string({ error: 'Give a reason' }).trim().min(1, 'Give a reason').max(255),
  notes: optionalText(255),
});

const listSchema = z.object({
  search: z.string().trim().max(50).default(''),
  supplier_id: z.coerce.number().int().positive().optional(),
  purchase_id: z.coerce.number().int().positive().optional(),
  status: z.enum(['active', 'cancelled', 'all']).default('active'),
  settlement: z.enum(['balance', 'cash', 'all']).default('all'),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  page: z.coerce.number().int().min(0).default(0),
  page_size: z.coerce.number().int().min(1).max(200).default(25),
});

export async function findPurchaseReturn(db, id) {
  const [[ret]] = await db.query(
    `SELECT r.*, p.purchase_no, p.purchase_date, p.supplier_invoice_no, s.name AS supplier_name, s.phone AS supplier_phone,
            u.name AS created_by_name, ${BANK_LABEL_SQL()} AS bank_account_label
     FROM purchase_returns r
     JOIN purchases p ON p.id = r.purchase_id
     JOIN suppliers s ON s.id = r.supplier_id
     JOIN users u ON u.id = r.created_by
     ${BANK_JOIN_SQL('r')}
     WHERE r.id = ?`,
    [id],
  );
  if (!ret) throw new HttpError(404, 'Purchase return not found');
  const [lines] = await db.query(
    `SELECT rl.*, i.item_code, i.barcode, i.name AS item_name, k.name AS karat_name, cat.name AS category_name, pl.qty AS bought_qty
     FROM purchase_return_lines rl
     JOIN purchase_lines pl ON pl.id = rl.purchase_line_id
     JOIN items i ON i.id = rl.item_id
     JOIN karats k ON k.id = rl.karat_id
     JOIN categories cat ON cat.id = i.category_id
     WHERE rl.return_id = ? ORDER BY rl.id`,
    [id],
  );
  return { ...ret, lines };
}

// The purchase's lines with what can still go back (also limited by what is in stock now).
export async function returnableOfPurchase(db, purchaseId, { lock = false } = {}) {
  const [[purchase]] = await db.query(
    `SELECT p.*, s.name AS supplier_name FROM purchases p JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?${lock ? ' FOR UPDATE' : ''}`,
    [purchaseId],
  );
  if (!purchase) throw new HttpError(404, 'Purchase not found');
  const [lines] = await db.query(
    `SELECT pl.id AS purchase_line_id, pl.item_id, pl.karat_id, pl.qty, pl.weight_g, pl.purchase_price,
            i.item_code, i.name AS item_name, i.stock_qty, i.status AS item_status, k.name AS karat_name, cat.name AS category_name,
            COALESCE(SUM(rl.qty), 0) AS returned_qty, COALESCE(SUM(rl.amount), 0) AS returned_value,
            COALESCE(SUM(rl.weight_g), 0) AS returned_weight_g
     FROM purchase_lines pl
     JOIN items i ON i.id = pl.item_id
     JOIN karats k ON k.id = pl.karat_id
     JOIN categories cat ON cat.id = i.category_id
     LEFT JOIN (purchase_return_lines rl JOIN purchase_returns r ON r.id = rl.return_id AND r.status = 'active') ON rl.purchase_line_id = pl.id
     WHERE pl.purchase_id = ?
     GROUP BY pl.id ORDER BY pl.id`,
    [purchaseId],
  );
  return {
    purchase: {
      id: purchase.id, purchase_no: purchase.purchase_no, purchase_date: purchase.purchase_date, supplier_id: purchase.supplier_id,
      supplier_name: purchase.supplier_name, supplier_invoice_no: purchase.supplier_invoice_no,
      total_amount: Number(purchase.total_amount), returned_amount: Number(purchase.returned_amount), paid_amount: Number(purchase.paid_amount),
      refund_received: Number(purchase.refund_received), balance: Number(purchase.balance),
    },
    lines: lines.map((l) => {
      const notReturned = Number(l.qty) - Number(l.returned_qty);
      const inStock = l.item_status === 'in_stock' ? Number(l.stock_qty) : 0;
      return {
        ...l,
        qty: Number(l.qty),
        stock_qty: Number(l.stock_qty),
        returned_qty: Number(l.returned_qty),
        returned_value: round2(l.returned_value),
        returned_weight_g: round3(l.returned_weight_g),
        not_returned_qty: notReturned,
        // Only what is still in the shop can go back.
        returnable_qty: Math.max(0, Math.min(notReturned, inStock)),
      };
    }),
  };
}

// Takes `amount` of the supplier payments on a purchase off it, newest first. That money becomes an advance with the supplier.
async function releasePurchaseAllocations(conn, purchaseId, amount) {
  let left = round2(amount);
  if (left <= 0) return;
  const [rows] = await conn.query(
    `SELECT a.id, a.amount FROM supplier_payment_allocations a JOIN supplier_payments sp ON sp.id = a.payment_id
     WHERE a.purchase_id = ? AND sp.status = 'active'
     ORDER BY sp.payment_date DESC, a.id DESC FOR UPDATE`,
    [purchaseId],
  );
  for (const a of rows) {
    if (left <= 0) break;
    const take = round2(Math.min(left, Number(a.amount)));
    if (take >= Number(a.amount)) await conn.query('DELETE FROM supplier_payment_allocations WHERE id = ?', [a.id]);
    else await conn.query('UPDATE supplier_payment_allocations SET amount = amount - ? WHERE id = ?', [take, a.id]);
    left = round2(left - take);
  }
  if (left > 0.005) throw new HttpError(409, 'The payments on this purchase do not add up. Refresh and try again.');
}

router.get('/', requirePermission('purchase_returns.view'), async (req, res) => {
  const q = listSchema.parse(req.query);
  const where = [];
  const params = [];
  if (q.search) {
    where.push('(r.return_no LIKE ? OR p.purchase_no LIKE ? OR p.supplier_invoice_no LIKE ? OR s.name LIKE ?)');
    params.push(...Array(4).fill(`%${q.search}%`));
  }
  if (q.supplier_id) { where.push('r.supplier_id = ?'); params.push(q.supplier_id); }
  if (q.purchase_id) { where.push('r.purchase_id = ?'); params.push(q.purchase_id); }
  if (q.status !== 'all') { where.push('r.status = ?'); params.push(q.status); }
  if (q.settlement !== 'all') { where.push('r.settlement = ?'); params.push(q.settlement); }
  if (q.from) { where.push('r.return_date >= ?'); params.push(q.from); }
  if (q.to) { where.push('r.return_date <= ?'); params.push(q.to); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const from = 'FROM purchase_returns r JOIN purchases p ON p.id = r.purchase_id JOIN suppliers s ON s.id = r.supplier_id';
  const [[sums]] = await pool.query(
    `SELECT COUNT(*) AS total, COALESCE(SUM(r.total_amount), 0) AS amount, COALESCE(SUM(r.total_weight_g), 0) AS weight,
            COALESCE(SUM(r.received_amount), 0) AS received
     ${from} ${whereSql}`,
    params,
  );
  const [rows] = await pool.query(
    `SELECT r.*, p.purchase_no, p.supplier_invoice_no, s.name AS supplier_name,
            (SELECT COALESCE(SUM(rl.qty), 0) FROM purchase_return_lines rl WHERE rl.return_id = r.id) AS pieces
     ${from} ${whereSql} ORDER BY r.return_date DESC, r.id DESC LIMIT ? OFFSET ?`,
    [...params, q.page_size, q.page * q.page_size],
  );
  res.json({
    total: sums.total,
    sums: { amount: round2(sums.amount), weight_g: round3(sums.weight), received: round2(sums.received) },
    returns: rows.map((r) => ({ ...r, pieces: Number(r.pieces) })),
  });
});

router.get('/purchase/:purchaseId', requirePermission('purchase_returns.create', 'purchase_returns.view'), async (req, res) => {
  res.json(await returnableOfPurchase(pool, parseId(req.params.purchaseId)));
});

router.get('/:id', requirePermission('purchase_returns.view'), async (req, res) => {
  res.json(await findPurchaseReturn(pool, parseId(req.params.id)));
});

router.post('/', requirePermission('purchase_returns.create'), registered('purchase_returns.create', async (req, res) => {
  const data = createSchema.parse(req.body);
  const ids = data.lines.map((l) => l.purchase_line_id);
  if (new Set(ids).size !== ids.length) throw new HttpError(400, 'The same item is listed twice');

  const id = await withTransaction(async (conn) => {
    await assertDayOpen(conn, data.return_date);
    const { purchase, lines: purchaseLines } = await returnableOfPurchase(conn, data.purchase_id, { lock: true });
    if (data.return_date < String(purchase.purchase_date).slice(0, 10)) {
      throw new HttpError(400, 'The return cannot be dated before the purchase');
    }

    // 1. Value and weight of every line sent back; the items must still be in the shop.
    const lines = [];
    for (const want of data.lines) {
      const line = purchaseLines.find((l) => l.purchase_line_id === want.purchase_line_id);
      if (!line) throw new HttpError(400, 'That item is not on this purchase');
      if (want.qty > line.not_returned_qty) {
        throw new HttpError(400, line.not_returned_qty > 0
          ? `${line.item_code}: only ${line.not_returned_qty} can go back`
          : `${line.item_code} has already been sent back`);
      }
      const [[item]] = await conn.query('SELECT stock_qty, reserved_qty, status FROM items WHERE id = ? FOR UPDATE', [line.item_id]);
      const free = ['in_stock', 'reserved'].includes(item.status) ? Math.max(0, item.stock_qty - item.reserved_qty) : 0;
      if (free < want.qty) {
        throw new HttpError(400, `${line.item_code}: only ${free} free in stock now${item.reserved_qty > 0 ? ` (${item.reserved_qty} kept for customers)` : ''}, so ${want.qty} cannot go back`);
      }
      const base = { lineQty: line.qty, qty: want.qty, returnedQty: line.returned_qty };
      lines.push({
        line,
        qty: want.qty,
        amount: lineReturnValue({ ...base, lineValue: line.purchase_price, returnedValue: line.returned_value }),
        weight_g: lineReturnWeight({ ...base, lineWeight: line.weight_g, returnedWeight: line.returned_weight_g }),
      });
    }
    const total = round2(lines.reduce((s, l) => s + l.amount, 0));
    const weight = round3(lines.reduce((s, l) => s + l.weight_g, 0));

    // 2. Money: first off what we still owe, the rest comes back now or stays with the supplier as an advance.
    const settle = settleReturn({
      total: purchase.total_amount, returned: purchase.returned_amount, paid: purchase.paid_amount, refunded: purchase.refund_received, value: total,
    });
    let split;
    try {
      split = splitExcess({ excess: settle.excess, mode: data.settlement, amount: data.received_amount });
    } catch (err) {
      throw new HttpError(400, err.message);
    }
    const receiving = split.refund > 0;
    const bankAccountId = receiving ? await resolveBankAccount(conn, data.method, data.bank_account_id, 'bank account the money came into') : null;

    // 3. Save the return.
    const returnNo = await nextDocumentNumber(conn, 'PRT');
    const [result] = await conn.query(
      `INSERT INTO purchase_returns (return_no, purchase_id, supplier_id, return_date, total_weight_g, total_amount, settlement,
                                     method, bank_account_id, reference_no, received_amount, credited_amount, reason, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [returnNo, purchase.id, purchase.supplier_id, data.return_date, weight, total, data.settlement,
        receiving ? data.method : null, bankAccountId, receiving ? data.reference_no : null,
        split.refund, split.credit, data.reason, data.notes, req.user.id],
    );
    const returnId = result.insertId;

    // 4. Items out of stock.
    for (const l of lines) {
      await conn.query(
        `INSERT INTO purchase_return_lines (return_id, purchase_line_id, item_id, karat_id, qty, weight_g, amount)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [returnId, l.line.purchase_line_id, l.line.item_id, l.line.karat_id, l.qty, l.weight_g, l.amount],
      );
      await conn.query("UPDATE items SET stock_qty = stock_qty - ?, status = IF(stock_qty = 0, 'inactive', status) WHERE id = ?", [l.qty, l.line.item_id]);
      await syncReservedStatus(conn, l.line.item_id);
      await conn.query(
        `INSERT INTO stock_movements (item_id, movement_type, qty_change, weight_change_g, ref_table, ref_id, note, created_by)
         VALUES (?, 'purchase_return', ?, ?, 'purchases', ?, ?, ?)`,
        [l.line.item_id, -l.qty, -l.weight_g, purchase.id, `Return ${returnNo}`, req.user.id],
      );
    }

    // 5. Paid money left with the supplier comes off this purchase's payments and settles their other purchases.
    if (split.credit > 0) await releasePurchaseAllocations(conn, purchase.id, split.credit);
    await recomputePurchase(conn, purchase.id);
    if (split.credit > 0) await applyAdvances(conn, purchase.supplier_id);

    await writeAudit(conn, req, {
      action: 'create',
      table: 'purchase_returns',
      recordId: returnId,
      newValues: {
        return_no: returnNo, purchase_no: purchase.purchase_no, total, weight_g: weight, off_balance: settle.offBalance,
        received: split.refund, credit: split.credit, settlement: data.settlement, reason: data.reason,
        lines: lines.map((l) => ({ item: l.line.item_code, qty: l.qty, amount: l.amount })),
      },
    });
    return returnId;
  });

  res.status(201).json(await findPurchaseReturn(pool, id));
}));

// Cancel a return: the items come back into stock, the purchase is owed again, money the supplier gave back
// is cancelled (it goes back to them) and an advance goes back onto this purchase.
router.post('/:id/cancel', requirePermission('purchase_returns.cancel'), registered('purchase_returns.cancel', async (req, res) => {
  const id = parseId(req.params.id);
  const reason = cancelReason(req, { required: true });
  const outcome = await runCancel(req, { table: 'purchase_returns', recordId: id }, async (conn, fx) => {
    const [[ret]] = await conn.query('SELECT * FROM purchase_returns WHERE id = ? FOR UPDATE', [id]);
    if (!ret) throw new HttpError(404, 'Purchase return not found');
    if (ret.status === 'cancelled') throw new HttpError(400, 'This return is already cancelled');
    await assertDayOpen(conn, ret.return_date);
    const [[purchase]] = await conn.query('SELECT id, purchase_no, supplier_id FROM purchases WHERE id = ? FOR UPDATE', [ret.purchase_id]);

    await fx.watchSupplier(conn, purchase.supplier_id);
    const [open] = await conn.query('SELECT id FROM purchases WHERE supplier_id = ?', [purchase.supplier_id]);
    await fx.watchPurchases(conn, open.map((p) => p.id));

    const [lines] = await conn.query(
      `SELECT rl.*, i.item_code, i.name AS item_name, i.status AS item_status FROM purchase_return_lines rl JOIN items i ON i.id = rl.item_id WHERE rl.return_id = ?`,
      [id],
    );
    for (const l of lines) {
      if (l.item_status === 'with_craftsman') throw new HttpError(400, `${l.item_code} is with a craftsman, so this return cannot be cancelled now`);
      await conn.query("UPDATE items SET stock_qty = stock_qty + ?, status = 'in_stock' WHERE id = ?", [l.qty, l.item_id]);
      await conn.query(
        `INSERT INTO stock_movements (item_id, movement_type, qty_change, weight_change_g, ref_table, ref_id, note, created_by)
         VALUES (?, 'purchase_return', ?, ?, 'purchases', ?, ?, ?)`,
        [l.item_id, l.qty, Number(l.weight_g), purchase.id, `Return ${ret.return_no} cancelled`, req.user.id],
      );
      fx.add('stock', `${l.item_code} ${l.item_name}${l.qty > 1 ? ` × ${l.qty}` : ''} comes back into stock (${grams(l.weight_g)})`, '/items');
    }
    if (Number(ret.received_amount) > 0) fx.add('supplier', `The ${money(ret.received_amount)} the supplier gave back is cancelled: it goes back to the supplier`);

    await conn.query("UPDATE purchase_returns SET status = 'cancelled', cancel_reason = ? WHERE id = ?", [reason, id]);
    await recomputePurchase(conn, purchase.id);
    // Advances left with the supplier go back onto this purchase first.
    const [payments] = await conn.query(
      `SELECT sp.id, sp.amount - COALESCE((SELECT SUM(a.amount) FROM supplier_payment_allocations a WHERE a.payment_id = sp.id), 0) AS unallocated
       FROM supplier_payments sp WHERE sp.supplier_id = ? AND sp.status = 'active'
       HAVING unallocated > 0 ORDER BY sp.payment_date, sp.id`,
      [purchase.supplier_id],
    );
    for (const p of payments) {
      await allocatePayment(conn, { paymentId: p.id, supplierId: purchase.supplier_id, amount: Number(p.unallocated), firstPurchaseId: purchase.id });
    }
    await writeAudit(conn, req, { action: 'cancel', table: 'purchase_returns', recordId: id, oldValues: { return_no: ret.return_no, total_amount: ret.total_amount }, newValues: { reason } });
  });
  await sendCancel(res, outcome, () => findPurchaseReturn(pool, id));
}));

export default router;
