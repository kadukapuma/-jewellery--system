// Posting transactions to the reporting database (Admin, on the real system only).
// Only posted transactions are copied there; see services/reportSync.service.js.
import { Router } from 'express';
import { z } from 'zod';
import { livePool } from '../../config/db.js';
import { env } from '../../config/env.js';
import { HttpError } from '../../utils/httpError.js';
import { writeAudit } from '../../utils/audit.js';
import { syncAfterChange } from '../../services/reportSync.service.js';
import { findModule, findModuleByTable } from '../today/today.service.js';

const router = Router();

router.use((req, res, next) => {
  if (!env.reportDbName) throw new HttpError(503, 'The reporting database is not set up (REPORT_DB_NAME in backend/.env).');
  next();
});

const bodySchema = z.object({
  module: z.string(),
  ids: z.array(z.coerce.number().int().positive()).min(1, 'Choose at least one transaction').max(500),
});

// Records that go together: [from table, to table, SQL giving the linked ids for `from` ids, dependent].
// Posting follows every link, so a bill comes with its payments and a payment with the bills it paid.
// Unposting follows only `dependent` links (the `to` record points at the `from` one and cannot stay
// without it); unposting a receipt leaves its bill posted.
const LINKS = [
  ['sales', 'customer_payments', 'SELECT id FROM customer_payments WHERE sale_id IN (?)', true], // paid at the counter
  ['sales', 'customer_payments', 'SELECT DISTINCT payment_id AS id FROM customer_payment_allocations WHERE sale_id IN (?)', true],
  ['sales', 'old_gold_receipts', 'SELECT id FROM old_gold_receipts WHERE sale_id IN (?)', true], // exchange gold
  ['customer_payments', 'sales', 'SELECT sale_id AS id FROM customer_payments WHERE id IN (?) AND sale_id IS NOT NULL', false],
  ['customer_payments', 'sales', 'SELECT DISTINCT sale_id AS id FROM customer_payment_allocations WHERE payment_id IN (?)', false],
  ['customer_payments', 'repair_orders', 'SELECT repair_id AS id FROM customer_payments WHERE id IN (?) AND repair_id IS NOT NULL', false],
  ['customer_payments', 'old_gold_receipts', 'SELECT old_gold_id AS id FROM customer_payments WHERE id IN (?) AND old_gold_id IS NOT NULL', false],
  ['old_gold_receipts', 'sales', 'SELECT sale_id AS id FROM old_gold_receipts WHERE id IN (?) AND sale_id IS NOT NULL', false],
  ['old_gold_receipts', 'customer_payments', 'SELECT id FROM customer_payments WHERE old_gold_id IN (?)', true], // credit entry
  ['repair_orders', 'customer_payments', 'SELECT id FROM customer_payments WHERE repair_id IN (?)', true], // advances
  // Advance orders: posted with their receipts and, once handed over, with the bill they went out on.
  ['customer_payments', 'advance_orders', 'SELECT advance_order_id AS id FROM customer_payments WHERE id IN (?) AND advance_order_id IS NOT NULL', false],
  ['advance_orders', 'customer_payments', 'SELECT id FROM customer_payments WHERE advance_order_id IN (?)', true],
  ['advance_orders', 'sales', 'SELECT sale_id AS id FROM advance_orders WHERE id IN (?) AND sale_id IS NOT NULL', false],
  ['sales', 'advance_orders', 'SELECT id FROM advance_orders WHERE sale_id IN (?)', true],
  // Returns are copied with their bill / purchase (they point at it); posting a return posts its bill / purchase.
  ['sales', 'sales_returns', 'SELECT id FROM sales_returns WHERE sale_id IN (?)', true],
  ['sales_returns', 'sales', 'SELECT sale_id AS id FROM sales_returns WHERE id IN (?)', false],
  ['purchases', 'purchase_returns', 'SELECT id FROM purchase_returns WHERE purchase_id IN (?)', true],
  ['purchase_returns', 'purchases', 'SELECT purchase_id AS id FROM purchase_returns WHERE id IN (?)', false],
  ['purchases', 'supplier_payments', 'SELECT DISTINCT payment_id AS id FROM supplier_payment_allocations WHERE purchase_id IN (?)', true],
  ['supplier_payments', 'purchases', 'SELECT DISTINCT purchase_id AS id FROM supplier_payment_allocations WHERE payment_id IN (?)', false],
  ['craftsman_payments', 'craft_jobs', 'SELECT craft_job_id AS id FROM craftsman_payments WHERE id IN (?) AND craft_job_id IS NOT NULL', false],
  ['craft_jobs', 'craftsman_payments', 'SELECT id FROM craftsman_payments WHERE craft_job_id IN (?)', true],
];

// The chosen rows plus everything linked to them: Map(table -> Set(ids)).
// dependentOnly: only records that cannot stay without the chosen ones (for unposting).
export async function withLinked(db, table, ids, dependentOnly = false) {
  const all = new Map([[table, new Set(ids)]]);
  let fresh = new Map(all);
  while (fresh.size) {
    const next = new Map();
    for (const [from, to, sql, dependent] of LINKS) {
      if (dependentOnly && !dependent) continue;
      const src = fresh.get(from);
      if (!src?.size) continue;
      const [rows] = await db.query(sql, [[...src]]);
      for (const { id } of rows) {
        if (!all.has(to)) all.set(to, new Set());
        if (all.get(to).has(id)) continue;
        all.get(to).add(id);
        if (!next.has(to)) next.set(to, new Set());
        next.get(to).add(id);
      }
    }
    fresh = next;
  }
  return all;
}

// What was added beyond the chosen rows, for the confirmation message.
function linkedSummary(all, table, chosen) {
  const out = [];
  for (const [t, ids] of all) {
    const extra = t === table ? ids.size - chosen.length : ids.size;
    if (extra > 0) out.push({ module: findModuleByTable(t)?.label || t, count: extra });
  }
  return out;
}

async function change(req, action) {
  const { module, ids } = bodySchema.parse(req.body);
  const mod = findModule(module);
  if (!mod) throw new HttpError(404, 'Unknown module');
  const all = await withLinked(livePool, mod.table, ids, action === 'unpost');

  let changed = 0;
  for (const [table, set] of all) {
    const list = [...set];
    if (action === 'post') {
      const [r] = await livePool.query(
        'INSERT IGNORE INTO report_posts (table_name, row_id, posted_by) VALUES ?',
        [list.map((id) => [table, id, req.user.id])],
      );
      changed += r.affectedRows;
    } else {
      const [r] = await livePool.query('DELETE FROM report_posts WHERE table_name = ? AND row_id IN (?)', [table, list]);
      changed += r.affectedRows;
    }
  }
  await writeAudit(livePool, req, {
    action: action === 'post' ? 'reporting_post' : 'reporting_unpost',
    table: mod.table,
    newValues: Object.fromEntries([...all].map(([t, s]) => [t, [...s]])),
  });

  const sync = await syncAfterChange(console.log);
  return { changed, linked: linkedSummary(all, mod.table, ids), sync: { ok: sync.ok, errors: sync.errors } };
}

router.post('/', async (req, res) => res.json(await change(req, 'post')));
router.post('/remove', async (req, res) => res.json(await change(req, 'unpost')));

export default router;
