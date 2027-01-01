// Reporting database only: one-click delete and full edit of money records.
//
// Nothing here knows how a bill or a payment changes stock or money. It runs the modules' own
// handlers (registered in changeGuard.js) one after another inside ONE transaction:
//   delete = cancel (if still active) -> delete            (stock, balances, cash all reversed by cancel)
//   edit   = cancel -> delete -> create with the edited form, then the new record takes back the
//            old id, number and date, so links, URLs and invoice numbers stay the same.
// If any step fails, everything is rolled back and the record stays as it was.
import { pool, runInSharedTransaction } from '../config/db.js';
import { getHandler } from '../utils/changeGuard.js';
import { HttpError, parseId } from '../utils/httpError.js';
import { writeAudit } from '../utils/audit.js';
import { NUMBERED, q } from './reportSync.service.js';

export const REMOVED_REASON = 'Deleted';

// table, number and date columns; module = prefix of the registered handler keys.
// editable: false = no full edit here (repairs and craft jobs have their own edit and work steps).
export const RECORD_TYPES = {
  sale: { table: 'sales', module: 'sales', number: 'invoice_no', date: 'sale_date', dateTime: true, editable: true },
  customer_payment: { table: 'customer_payments', module: 'customer_payments', number: 'receipt_no', date: 'payment_date', dateTime: true, editable: true },
  supplier_payment: { table: 'supplier_payments', module: 'supplier_payments', number: 'payment_no', date: 'payment_date', editable: true },
  expense: { table: 'expenses', module: 'expenses', number: 'expense_no', date: 'expense_date', editable: true },
  cash_entry: { table: 'cash_entries', module: 'cash_entries', number: 'entry_no', date: 'entry_date', editable: true },
  old_gold: { table: 'old_gold_receipts', module: 'old_gold', number: 'receipt_no', date: 'receipt_date', editable: true },
  craftsman_payment: { table: 'craftsman_payments', module: 'craftsman_payments', number: 'payment_no', date: 'payment_date', editable: true },
  purchase: { table: 'purchases', module: 'purchases', number: 'purchase_no', date: 'purchase_date', editable: true, noCancel: true },
  craft_job: { table: 'craft_jobs', module: 'craft_jobs', number: 'job_no', date: 'issue_date', editable: false },
  repair: { table: 'repair_orders', module: 'repairs', number: 'repair_no', date: 'received_date', editable: false, forceCancel: true },
  advance_order: { table: 'advance_orders', module: 'advance_orders', number: 'order_no', date: 'order_date', editable: false, forceCancel: true },
};

export function recordType(type) {
  const t = RECORD_TYPES[type];
  if (!t) throw new HttpError(404, 'Unknown record type');
  return t;
}

// Runs a registered route handler as if the request came in, and returns its response.
async function runHandler(key, outerReq, { params = {}, body = {} } = {}) {
  const handler = getHandler(key);
  if (!handler) throw new Error(`No handler registered for ${key}`);
  const req = {
    params,
    body,
    query: {},
    headers: {},
    get: () => undefined,
    user: outerReq.user,
    ip: outerReq.ip,
  };
  const res = {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.body = b; return this; },
    end() { return this; },
  };
  await handler(req, res);
  return res;
}

async function findRow(table, id) {
  const [[row]] = await pool.query(`SELECT * FROM ${q(table)} WHERE id = ?`, [id]);
  return row || null;
}

const isActive = (row) => row.status !== undefined && row.status !== 'cancelled';

async function cancel(type, id, req) {
  const t = RECORD_TYPES[type];
  const row = await findRow(t.table, id);
  if (!row || t.noCancel || !isActive(row)) return;
  try {
    await runHandler(`${t.module}.cancel`, req, { params: { id: String(id) }, body: { reason: REMOVED_REASON } });
  } catch (err) {
    // A repair that is ready or handed over has nothing left to reverse; just mark it cancelled.
    if (!t.forceCancel) throw err;
    await pool.query(`UPDATE ${q(t.table)} SET status = 'cancelled' WHERE id = ?`, [id]);
  }
}

// A bill or purchase with active returns cannot be cancelled: the returns are cancelled first
// (their stock and money reversed), then go with the record.
const RETURNS_OF = {
  sale: { table: 'sales_returns', column: 'sale_id', handler: 'sales_returns.cancel' },
  purchase: { table: 'purchase_returns', column: 'purchase_id', handler: 'purchase_returns.cancel' },
};
async function cancelReturns(type, id, req) {
  const r = RETURNS_OF[type];
  if (!r) return;
  const [rows] = await pool.query(`SELECT id FROM ${q(r.table)} WHERE ${q(r.column)} = ? AND status = 'active' ORDER BY id DESC`, [id]);
  for (const row of rows) {
    await runHandler(r.handler, req, { params: { id: String(row.id) }, body: { reason: REMOVED_REASON } });
  }
}

// Records that must go (or be cancelled) before this one can be deleted.
async function clearDependents(type, row, req) {
  if (type === 'sale') {
    // Old gold taken in exchange on this bill stays active (as the customer's advance) after a cancel.
    const [gold] = await pool.query('SELECT id FROM old_gold_receipts WHERE sale_id = ?', [row.id]);
    for (const g of gold) await removeInside('old_gold', g.id, req);
  }
  if (type === 'repair') {
    const [pays] = await pool.query("SELECT id FROM customer_payments WHERE repair_id = ? AND status <> 'cancelled'", [row.id]);
    for (const p of pays) await cancel('customer_payment', p.id, req);
  }
  if (type === 'advance_order') {
    // The money no longer counts as refunded / kept, so its receipts can be cancelled with it.
    await pool.query('UPDATE customer_payments SET locked_amount = 0 WHERE advance_order_id = ?', [row.id]);
    const [pays] = await pool.query("SELECT id FROM customer_payments WHERE advance_order_id = ? AND status <> 'cancelled'", [row.id]);
    for (const p of pays) await cancel('customer_payment', p.id, req);
  }
  if (type === 'craft_job') {
    const [pays] = await pool.query('SELECT id FROM craftsman_payments WHERE craft_job_id = ?', [row.id]);
    for (const p of pays) await removeInside('craftsman_payment', p.id, req);
  }
  if (type === 'purchase') {
    // Payments made against this purchase only; a payment that also paid other purchases is kept.
    const [pays] = await pool.query(
      `SELECT a.payment_id AS id FROM supplier_payment_allocations a
       WHERE a.purchase_id = ?
         AND NOT EXISTS (SELECT 1 FROM supplier_payment_allocations b WHERE b.payment_id = a.payment_id AND b.purchase_id <> a.purchase_id)`,
      [row.id],
    );
    for (const p of pays) await removeInside('supplier_payment', p.id, req);
  }
}

// When the normal delete refuses because the record's goods were already used (a purchase whose
// items are sold, a finished craft job), the reporting copy removes the record anyway:
// stock already sold or made stays as it is, only the record and its own entries go.
const FORCE_DELETE = {
  async purchase(id) {
    // Same rule as findPurchase: the item was made by this purchase (not an existing item topped up).
    const [lines] = await pool.query(
      `SELECT pl.item_id, pl.qty,
              ((SELECT MIN(x.purchase_id) FROM purchase_lines x WHERE x.item_id = pl.item_id) = pl.purchase_id AND i.source = 'purchase') AS created_item
       FROM purchase_lines pl JOIN items i ON i.id = pl.item_id WHERE pl.purchase_id = ?`,
      [id],
    );
    await pool.query('DELETE FROM supplier_payment_allocations WHERE purchase_id = ?', [id]);
    await pool.query('DELETE rl FROM purchase_return_lines rl JOIN purchase_returns r ON r.id = rl.return_id WHERE r.purchase_id = ?', [id]);
    await pool.query('DELETE FROM purchase_returns WHERE purchase_id = ?', [id]);
    await pool.query('DELETE FROM purchase_lines WHERE purchase_id = ?', [id]);
    for (const l of lines.filter((x) => x.created_item)) {
      // An item this purchase brought in that nothing else has touched goes with it.
      const [[used]] = await pool.query(
        `SELECT (SELECT COUNT(*) FROM sale_lines WHERE item_id = ?) + (SELECT COUNT(*) FROM craft_jobs WHERE item_id = ? OR source_item_id = ?)
                + (SELECT COUNT(*) FROM purchase_lines WHERE item_id = ?) + (SELECT COUNT(*) FROM old_gold_lines WHERE item_id = ?) AS n`,
        [l.item_id, l.item_id, l.item_id, l.item_id, l.item_id],
      );
      const [[item]] = await pool.query('SELECT stock_qty, reserved_qty, status FROM items WHERE id = ?', [l.item_id]);
      if (item && !used.n && item.status === 'in_stock' && !Number(item.reserved_qty) && Number(item.stock_qty) === Number(l.qty)) {
        await pool.query('DELETE FROM tag_print_logs WHERE item_id = ?', [l.item_id]);
        await pool.query('DELETE FROM stock_movements WHERE item_id = ?', [l.item_id]);
        await pool.query('DELETE FROM items WHERE id = ?', [l.item_id]);
      }
    }
    await pool.query("DELETE FROM stock_movements WHERE ref_table = 'purchases' AND ref_id = ?", [id]);
    await pool.query('DELETE FROM purchases WHERE id = ?', [id]);
  },
  async craft_job(id) {
    await pool.query('DELETE FROM craftsman_gold_ledger WHERE craft_job_id = ?', [id]);
    await pool.query('DELETE FROM craft_jobs WHERE id = ?', [id]);
  },
};

// Delete inside an already running shared transaction.
// allowForce: false when editing - re-making a purchase whose items were sold would duplicate stock.
async function removeInside(type, id, req, { allowForce = true } = {}) {
  const t = RECORD_TYPES[type];
  const row = await findRow(t.table, id);
  if (!row) return;
  try {
    await cancelReturns(type, id, req);
    await cancel(type, id, req);
    await clearDependents(type, row, req);
    await runHandler(`${t.module}.delete`, req, { params: { id: String(id) } });
  } catch (err) {
    if (!FORCE_DELETE[type] || !(err instanceof HttpError)) throw err;
    if (!allowForce) throw new HttpError(400, `${err.message} It can be deleted, but not edited.`);
    await clearDependents(type, row, req);
    await FORCE_DELETE[type](id);
  }
}

export async function deleteRecord(type, rawId, req) {
  const t = recordType(type);
  const id = parseId(rawId);
  return runInSharedTransaction(async () => {
    const row = await findRow(t.table, id);
    if (!row) throw new HttpError(404, 'Record not found');
    await removeInside(type, id, req);
    await writeAudit(pool, req, { action: 'reporting_delete', table: t.table, recordId: id, oldValues: { number: row[t.number] } });
    return { id, number: row[t.number] };
  });
}

// Every column that points at table.id (from the database's foreign keys).
async function referencingColumns(table) {
  const [rows] = await pool.query(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = ? AND REFERENCED_COLUMN_NAME = 'id'`,
    [table],
  );
  return rows;
}

// SQL that gives a new row back the old id: the row itself, everything pointing at it, and stock movements.
export function buildRenameIdSql(table, refs) {
  return [
    `UPDATE ${q(table)} SET id = ? WHERE id = ?`,
    ...refs.map((r) => `UPDATE ${q(r.t)} SET ${q(r.c)} = ? WHERE ${q(r.c)} = ?`),
    'UPDATE stock_movements SET ref_id = ? WHERE ref_table = ? AND ref_id = ?',
  ];
}

// The chosen date, keeping the old time of day for DATETIME columns.
function newDate(t, old, date) {
  const oldValue = String(old[t.date] ?? '');
  const day = date ? String(date).slice(0, 10) : oldValue.slice(0, 10);
  return t.dateTime ? `${day} ${oldValue.slice(11, 19) || '00:00:00'}` : day;
}

// Bills are always stamped "now" when made; move the bill and what it made today to its date.
async function moveSaleDate(id, when) {
  await pool.query('UPDATE sales SET sale_date = ? WHERE id = ?', [when, id]);
  await pool.query('UPDATE customer_payments SET payment_date = ? WHERE sale_id = ?', [when, id]);
  await pool.query("UPDATE stock_movements SET created_at = ? WHERE ref_table = 'sales' AND ref_id = ?", [when, id]);
  await pool.query('UPDATE old_gold_receipts SET receipt_date = ? WHERE sale_id = ?', [when.slice(0, 10), id]);
}

export async function replaceRecord(type, rawId, body, req) {
  const t = recordType(type);
  if (!t.editable) throw new HttpError(400, 'Use the normal Edit for this record');
  const id = parseId(rawId);
  const { date, ...form } = body || {};

  return runInSharedTransaction(async (conn) => {
    const old = await findRow(t.table, id);
    if (!old) throw new HttpError(404, 'Record not found');
    const when = newDate(t, old, date);
    // Give the create handler the chosen day (forms that stamp "now", like bills, ignore it;
    // DATETIME columns get their time of day back below).
    form[t.date] = when.slice(0, 10);

    await removeInside(type, id, req, { allowForce: false });
    const created = await runHandler(`${t.module}.create`, req, { body: form });
    const newId = created.body?.id;
    if (!newId) throw new Error(`${t.module}.create did not return an id`);

    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    try {
      const refs = await referencingColumns(t.table);
      const [self, ...rest] = buildRenameIdSql(t.table, refs);
      await conn.query(self, [id, newId]);
      for (let i = 0; i < refs.length; i++) await conn.query(rest[i], [id, newId]);
      await conn.query(rest[refs.length], [id, t.table, newId]);
    } finally {
      await conn.query('SET FOREIGN_KEY_CHECKS = 1');
    }
    await conn.query(`UPDATE ${q(t.table)} SET ${q(t.number)} = ? WHERE id = ?`, [old[t.number], id]);
    if (type === 'sale') await moveSaleDate(id, when);
    else if (t.dateTime) await conn.query(`UPDATE ${q(t.table)} SET ${q(t.date)} = ? WHERE id = ?`, [when, id]);

    await writeAudit(pool, req, {
      action: 'reporting_edit', table: t.table, recordId: id, oldValues: old, newValues: { ...form, date: when },
    });
    return { id, number: old[t.number] };
  });
}

// The sequence code (INV, RCP, ...) behind a record type's number.
function sequenceCode(t) {
  return NUMBERED.find((n) => n.table === t.table)?.code ?? null;
}

// The running number in e.g. "INV-000012" for prefix "INV-", or null when it does not follow the pattern.
export function sequenceValue(number, prefix) {
  const s = String(number);
  if (!s.startsWith(prefix)) return null;
  const rest = s.slice(prefix.length);
  return /^\d+$/.test(rest) ? Number(rest) : null;
}

// Changes the auto-made number (INV-..., RCP-..., ...) of any record. The number must stay unique;
// if it is ahead of the counter, the counter moves past it so new records never get the same one.
export async function changeNumber(type, rawId, rawNumber, req) {
  const t = recordType(type);
  const id = parseId(rawId);
  const number = String(rawNumber ?? '').trim();
  if (!number) throw new HttpError(400, 'Number is required');
  if (number.length > 30) throw new HttpError(400, 'Number can be at most 30 characters');

  return runInSharedTransaction(async (conn) => {
    const row = await findRow(t.table, id);
    if (!row) throw new HttpError(404, 'Record not found');
    if (row[t.number] === number) return { id, number };

    const [[dup]] = await conn.query(`SELECT id FROM ${q(t.table)} WHERE ${q(t.number)} = ? AND id <> ?`, [number, id]);
    if (dup) throw new HttpError(400, `${number} is already used by another record`);

    await conn.query(`UPDATE ${q(t.table)} SET ${q(t.number)} = ? WHERE id = ?`, [number, id]);

    const code = sequenceCode(t);
    if (code) {
      const [[seq]] = await conn.query('SELECT prefix, next_number FROM document_sequences WHERE code = ? FOR UPDATE', [code]);
      const value = seq ? sequenceValue(number, seq.prefix) : null;
      if (value !== null && value >= seq.next_number) {
        await conn.query('UPDATE document_sequences SET next_number = ? WHERE code = ?', [value + 1, code]);
      }
    }

    await writeAudit(pool, req, {
      action: 'reporting_renumber', table: t.table, recordId: id, oldValues: { number: row[t.number] }, newValues: { number },
    });
    return { id, number };
  });
}
