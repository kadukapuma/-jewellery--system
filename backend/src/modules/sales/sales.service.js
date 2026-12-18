import { z } from 'zod';
import { assertDayOpen, dbToday as dbTodayOf } from '../../utils/dayLock.js';
import { hasPermission } from '../../middleware/auth.js';
import { HttpError } from '../../utils/httpError.js';
import { PAYMENT_METHODS, dateSchema, idSchema, optionalText } from '../../utils/validation.js';
import { writeAudit } from '../../utils/audit.js';
import { nextDocumentNumber } from '../../utils/sequences.js';
import { calcItemPrice, calcPriceRange } from '../../services/pricing.js';
import { getCurrentPrice } from '../gold-prices/gold-prices.service.js';
import { findCustomer } from '../customers/customers.routes.js';
import { applyCustomerAdvances, buildSchedule, recomputeSale } from '../customer-payments/customer-payments.service.js';
import { createOldGoldReceipt, oldGoldLinesSchema, priceOldGoldLines } from '../old-gold/old-gold.service.js';
import { bankAccountIdField, resolveBankAccount } from '../../utils/bankAccount.js';
import { freeQty, notFreeReason, syncReservedStatus } from '../items/items.service.js';

// Making a bill, shared by the sales counter and by advance orders (pieces handed over once paid).

const round2 = (n) => Math.round(n * 100) / 100;
const round3 = (n) => Math.round(n * 1000) / 1000;

export const createSchema = z.object({
  customer_id: z.coerce.number().int().positive().optional().nullable(),
  salesman_id: z.coerce.number().int().positive().optional().nullable(),
  lines: z
    .array(z.object({
      item_id: idSchema,
      qty: z.coerce.number().int('Whole number only').min(1).max(100000).default(1),
      // Price for ONE unit. Leave out to sell at the item's max price.
      unit_price: z.coerce.number().positive('Price must be above 0').max(1e12).optional().nullable(),
    }))
    .min(1, 'Add at least one item')
    .max(100),
  // Extra discount on the whole bill - Admin only, because it can go below the min prices.
  discount: z.coerce.number().min(0, 'Cannot be negative').max(1e12).default(0),
  payments: z
    .array(z.object({
      method: z.enum(PAYMENT_METHODS),
      bank_account_id: bankAccountIdField,
      amount: z.coerce.number().positive('Amount must be above 0').max(1e12),
      reference_no: optionalText(50),
    }))
    .max(5)
    .default([]),
  due_date: dateSchema.optional().nullable(),
  instalments: z
    .object({
      count: z.coerce.number().int().min(2, 'At least 2 instalments').max(60),
      frequency: z.enum(['weekly', 'monthly']),
      start_date: dateSchema,
    })
    .optional()
    .nullable(),
  notes: optionalText(255),
  // Total the counter showed. If the gold price changed since, the bill is not saved.
  expected_total: z.coerce.number().optional().nullable(),
  // Use the customer's advance (unallocated payments) on this bill.
  use_advance: z.boolean().default(true),
  // Customer's old gold taken in exchange: its value comes off this bill.
  old_gold: z.object({ lines: oldGoldLinesSchema }).optional().nullable(),
});

// Makes a bill inside the caller's transaction. Every line is priced at the gold price in force right now,
// and that price is stored on the line so the bill never changes when the price is updated later.
// Returns { saleId, change }.
//   opts.reservedOrderId: pieces kept on this advance order may be sold (they are released from items.reserved_qty).
//   opts.prepaid: [{ id, amount }] receipts already paid towards these pieces (an advance order); they come
//                 off the bill first and are put on it directly.
//   opts.noCredit: the bill must be fully paid.
export async function createSale(conn, req, data, opts = {}) {
  if (data.discount > 0 && !req.user.is_super_admin) throw new HttpError(403, 'Only an Admin can give a discount on the whole bill');
  if (data.old_gold?.lines?.length && !hasPermission(req, 'old_gold.create')) throw new HttpError(403, 'You do not have permission to take old gold');
  const ids = data.lines.map((l) => l.item_id);
  if (new Set(ids).size !== ids.length) throw new HttpError(400, 'The same item is on the bill twice');
  // Pieces kept on the advance order being handed over.
  const reserved = new Map(); // item id -> pieces kept on this order
  if (opts.reservedOrderId) {
    const [rows] = await conn.query('SELECT item_id, qty FROM advance_order_lines WHERE order_id = ?', [opts.reservedOrderId]);
    for (const r of rows) reserved.set(r.item_id, Number(r.qty));
  }

  await assertDayOpen(conn); // bills are always dated now
  let customer = null;
  if (data.customer_id) customer = await findCustomer(conn, data.customer_id);

  // 1. Price every line.
  const priceByKarat = new Map();
  const lines = [];
  for (const [index, line] of data.lines.entries()) {
    const [[item]] = await conn.query(
      'SELECT i.*, k.name AS karat_name FROM items i JOIN karats k ON k.id = i.karat_id WHERE i.id = ? FOR UPDATE',
      [line.item_id],
    );
    if (!item) throw new HttpError(400, `Line ${index + 1}: item not found`);
    // Pieces kept for customers cannot be sold, except the ones kept on the order being handed over.
    const kept = Math.min(reserved.get(item.id) || 0, line.qty);
    if (kept) {
      if (freeQty(item) + kept < line.qty) throw new HttpError(400, notFreeReason(item, line.qty));
    } else if (notFreeReason(item, line.qty)) {
      throw new HttpError(400, notFreeReason(item, line.qty));
    }
    if (!priceByKarat.has(item.karat_id)) priceByKarat.set(item.karat_id, await getCurrentPrice(conn, item.karat_id));
    const price = priceByKarat.get(item.karat_id);
    if (!price) throw new HttpError(400, `No gold price entered for ${item.karat_name}. Update gold prices first.`);

    const unit = calcItemPrice(item, Number(price.gram_price));
    const range = calcPriceRange(item, Number(price.gram_price));

    // Selling price: the max price unless lowered. Discount permission goes down to the min price;
    // only an Admin can go below the min price. Nobody goes above the max price.
    const sold = line.unit_price ?? range.max;
    const fmt = (n) => n.toFixed(2);
    if (sold > range.max + 0.009) throw new HttpError(400, `${item.item_code}: price cannot be above the max price ${fmt(range.max)}`);
    if (sold < range.max - 0.009 && !hasPermission(req, 'sales.discount')) {
      throw new HttpError(403, `You cannot give discounts. Sell ${item.item_code} at ${fmt(range.max)}.`);
    }
    if (sold < range.min - 0.009 && !req.user.is_super_admin) {
      throw new HttpError(403, `${item.item_code}: the lowest price is ${fmt(range.min)}. Only an Admin can go lower.`);
    }

    lines.push({
      item,
      qty: line.qty,
      kept,
      gold_price_id: price.id,
      pound_price_used: Number(price.pound_price),
      gram_price_used: Number(price.gram_price),
      net_weight_g: round3(Number(item.net_weight_g) * line.qty),
      wastage_g: round3(Number(item.wastage_g) * line.qty),
      billed_weight_g: round3(unit.billed_weight_g * line.qty),
      gold_value: round2(unit.gold_value * line.qty),
      // The shop's margin above the final price is shown as part of the making charge,
      // so gold value + making = the max price printed on the bill.
      making_charge: round2((range.max - unit.gold_value) * line.qty),
      price_final: round2(range.final * line.qty),
      price_min: round2(range.min * line.qty),
      price_max: round2(range.max * line.qty),
      line_total: round2(sold * line.qty),
    });
  }

  // 2. Totals: subtotal at max prices, discount = what was taken off the lines + any Admin bill discount.
  const subtotal = round2(lines.reduce((s, l) => s + l.price_max, 0));
  const afterLines = round2(lines.reduce((s, l) => s + l.line_total, 0));
  if (data.discount > afterLines) throw new HttpError(400, 'Discount cannot be more than the bill');
  const total = round2(afterLines - data.discount);
  const discount = round2(subtotal - total);
  if (data.expected_total !== null && data.expected_total !== undefined && Math.abs(data.expected_total - total) > 0.009) {
    throw new HttpError(409, `The gold price changed while you were billing. New total is ${total.toFixed(2)} — please check and save again.`, 'PRICE_CHANGED');
  }

  // 3. Old gold taken in exchange comes off first. A walk-in cannot get more than the bill;
  //    a customer's extra value stays with the shop as their advance.
  let oldGoldValue = 0;
  if (data.old_gold?.lines?.length) {
    oldGoldValue = (await priceOldGoldLines(conn, data.old_gold.lines, req)).total_value;
    if (!customer && oldGoldValue > total + 0.009) {
      throw new HttpError(400, `The old gold (${oldGoldValue.toFixed(2)}) is worth more than the bill. Choose the customer to keep the rest as an advance, or buy it for cash from Old Gold.`);
    }
  }
  const oldGoldUsed = round2(Math.min(oldGoldValue, total));
  const oldGoldExtra = round2(oldGoldValue - oldGoldUsed);

  // Money already paid towards these pieces (advance order) comes off next.
  const prepaid = (opts.prepaid || []).filter((p) => p.amount > 0);
  const prepaidUsed = round2(Math.max(0, Math.min(prepaid.reduce((s, p) => s + p.amount, 0), total - oldGoldUsed)));

  // Then the advance (if chosen): money the customer already left with the shop comes off the bill.
  const advanceUsed = customer && data.use_advance
    ? round2(Math.max(0, Math.min(Number(customer.advance_available) || 0, total - oldGoldUsed - prepaidUsed)))
    : 0;
  const due = round2(total - oldGoldUsed - prepaidUsed - advanceUsed); // what the customer pays now

  // Payments: anything over what is due is change, given back from the cash.
  const payments = data.payments.map((p) => ({ ...p }));
  for (const p of payments) p.bank_account_id = await resolveBankAccount(conn, p.method, p.bank_account_id);
  const received = round2(payments.reduce((s, p) => s + p.amount, 0));
  let change = 0;
  if (received > due) {
    change = round2(received - due);
    const cash = payments.find((p) => p.method === 'cash');
    if (!cash || cash.amount < change) throw new HttpError(400, 'Card, bank or cheque payments cannot be more than the amount to pay');
    cash.amount = round2(cash.amount - change);
  }
  const paid = round2(Math.min(received, due));
  const balance = round2(total - oldGoldUsed - prepaidUsed - paid); // left after the old gold, prepaid and counter payments
  const creditNeeded = round2(due - paid);

  // 4. Credit rules (only for what the advance doesn't cover).
  if (creditNeeded > 0 && opts.noCredit) {
    throw new HttpError(400, `${creditNeeded.toFixed(2)} is still to pay. The items are handed over only when fully paid.`, 'NOT_FULLY_PAID');
  }
  if (creditNeeded > 0) {
    if (!customer) throw new HttpError(400, 'Choose a customer to give credit (the bill is not fully paid)');
    if (!hasPermission(req, 'sales.credit')) throw new HttpError(403, 'You do not have permission to give credit. Take the full amount.');
    const newBalance = round2(customer.balance + balance); // customer.balance already nets the advance
    if (Number(customer.credit_limit) <= 0) {
      throw new HttpError(400, `${customer.name} has no credit limit. Set one on the customer to allow credit.`);
    }
    if (newBalance > Number(customer.credit_limit)) {
      throw new HttpError(400, `Over ${customer.name}'s credit limit of ${Number(customer.credit_limit).toFixed(2)} (would owe ${newBalance.toFixed(2)}).`);
    }
    if (data.instalments && !hasPermission(req, 'instalments.create')) throw new HttpError(403, 'You do not have permission to set up instalments');
  }

  // 5. Save the bill.
  const invoiceNo = await nextDocumentNumber(conn, 'INV');
  const [saleResult] = await conn.query(
    `INSERT INTO sales (invoice_no, customer_id, salesman_id, sale_date, subtotal, discount, total, paid_amount, balance, payment_status, due_date, notes, status, created_by)
     VALUES (?, ?, ?, NOW(), ?, ?, ?, 0, ?, 'unpaid', ?, ?, 'completed', ?)`,
    [invoiceNo, customer?.id ?? null, data.salesman_id ?? null, subtotal, discount, total, total, creditNeeded > 0 ? data.due_date ?? null : null, data.notes, req.user.id],
  );
  const saleId = saleResult.insertId;

  for (const l of lines) {
    await conn.query(
      `INSERT INTO sale_lines (sale_id, item_id, karat_id, gold_price_id, qty, net_weight_g, wastage_g, billed_weight_g,
                               pound_price_used, gram_price_used, gold_value, making_charge, line_total,
                               price_final, price_min, price_max, unit_cost)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [saleId, l.item.id, l.item.karat_id, l.gold_price_id, l.qty, l.net_weight_g, l.wastage_g, l.billed_weight_g,
        l.pound_price_used, l.gram_price_used, l.gold_value, l.making_charge, l.line_total,
        l.price_final, l.price_min, l.price_max, Number(l.item.cost_price)],
    );
    await conn.query(
      "UPDATE items SET stock_qty = stock_qty - ?, reserved_qty = reserved_qty - ?, status = IF(stock_qty = 0, 'sold', status) WHERE id = ?",
      [l.qty, l.kept, l.item.id],
    );
    await syncReservedStatus(conn, l.item.id);
    await conn.query(
      `INSERT INTO stock_movements (item_id, movement_type, qty_change, weight_change_g, ref_table, ref_id, created_by)
       VALUES (?, 'sale', ?, ?, 'sales', ?, ?)`,
      [l.item.id, -l.qty, -l.net_weight_g, saleId, req.user.id],
    );
  }

  let oldGoldReceipt = null;
  if (oldGoldValue > 0) {
    oldGoldReceipt = await createOldGoldReceipt(conn, req, {
      date: await dbTodayOf(conn), customerId: customer?.id ?? null, mode: 'exchange', saleId, lines: data.old_gold.lines,
      notes: `Exchanged on bill ${invoiceNo}`,
    });
    if (oldGoldUsed > 0) {
      await conn.query('INSERT INTO customer_payment_allocations (payment_id, sale_id, amount) VALUES (?, ?, ?)', [oldGoldReceipt.payment_id, saleId, oldGoldUsed]);
    }
  }

  // Advance-order receipts go straight onto this bill, oldest first.
  let prepaidLeft = prepaidUsed;
  for (const p of prepaid) {
    if (prepaidLeft <= 0) break;
    const share = round2(Math.min(prepaidLeft, p.amount));
    await conn.query('INSERT INTO customer_payment_allocations (payment_id, sale_id, amount) VALUES (?, ?, ?)', [p.id, saleId, share]);
    prepaidLeft = round2(prepaidLeft - share);
  }

  for (const p of payments.filter((x) => x.amount > 0)) {
    const receiptNo = await nextDocumentNumber(conn, 'RCP');
    const [pay] = await conn.query(
      `INSERT INTO customer_payments (receipt_no, customer_id, sale_id, payment_date, amount, method, bank_account_id, reference_no, created_by)
       VALUES (?, ?, ?, NOW(), ?, ?, ?, ?, ?)`,
      [receiptNo, customer?.id ?? null, saleId, p.amount, p.method, p.bank_account_id, p.reference_no, req.user.id],
    );
    await conn.query('INSERT INTO customer_payment_allocations (payment_id, sale_id, amount) VALUES (?, ?, ?)', [pay.insertId, saleId, p.amount]);
  }

  if (creditNeeded > 0 && data.instalments) {
    const [plan] = await conn.query(
      `INSERT INTO instalment_plans (sale_id, customer_id, financed_amount, number_of_instalments, frequency, start_date, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [saleId, customer.id, creditNeeded, data.instalments.count, data.instalments.frequency, data.instalments.start_date, req.user.id],
    );
    const schedule = buildSchedule(creditNeeded, data.instalments.count, data.instalments.frequency, data.instalments.start_date);
    await conn.query('INSERT INTO instalment_schedule (plan_id, instalment_no, due_date, amount_due) VALUES ?', [
      schedule.map((r) => [plan.insertId, r.instalment_no, r.due_date, r.amount_due]),
    ]);
    const last = schedule[schedule.length - 1].due_date;
    await conn.query('UPDATE sales SET due_date = ? WHERE id = ?', [last, saleId]);
  }

  await recomputeSale(conn, saleId);
  // Money the customer left with the shop earlier now pays this bill (unless the cashier chose not to).
  if (advanceUsed > 0 || oldGoldExtra > 0) await applyCustomerAdvances(conn, customer.id);

  await writeAudit(conn, req, {
    action: 'create',
    table: 'sales',
    recordId: saleId,
    newValues: {
      invoice_no: invoiceNo, customer_id: customer?.id ?? null, total, discount, bill_discount: data.discount, paid, change, advance_used: advanceUsed,
      ...(opts.reservedOrderId ? { advance_order_id: opts.reservedOrderId, prepaid_used: prepaidUsed } : {}),
      old_gold: oldGoldReceipt ? { receipt_no: oldGoldReceipt.receipt_no, value: oldGoldValue, used: oldGoldUsed } : null,
      lines: lines.map((l) => ({ item: l.item.item_code, min: l.price_min, max: l.price_max, sold: l.line_total })),
    },
  });
  return { saleId, change };
}
