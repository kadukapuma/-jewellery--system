import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET ||= 'test-secret';
process.env.REPORT_DB_NAME ||= 'test_reporting';

const {
  buildInsertNewSql, buildMappedGoneSql, buildMappedInsertSql, buildMappedNewIdsSql, buildMappedUpdateSql, buildUpdateSql,
  mappedTables, postedFamily, postedFilter, SKIP_TABLES,
} = await import('../src/services/reportSync.service.js');
const { withLinked } = await import('../src/modules/reporting/posting.routes.js');

const fks = [
  { table: 'sale_lines', column: 'sale_id', refTable: 'sales', refColumn: 'id' },
  { table: 'sales', column: 'customer_id', refTable: 'customers', refColumn: 'id' },
  { table: 'instalment_plans', column: 'sale_id', refTable: 'sales', refColumn: 'id' },
  { table: 'instalment_schedule', column: 'plan_id', refTable: 'instalment_plans', refColumn: 'id' },
  { table: 'items', column: 'category_id', refTable: 'categories', refColumn: 'id' },
];

test('only posted transactions are copied in', () => {
  const sql = buildInsertNewSql('live', 'rep', 'sales', ['id', 'customer_id', 'total'], fks);
  assert.match(sql, /EXISTS \(SELECT 1 FROM `live`\.report_posts rp WHERE rp\.table_name = 'sales' AND rp\.row_id = l\.id\)/);
  assert.match(buildUpdateSql('live', 'rep', 'expenses', ['id', 'amount'], []), /rp\.table_name = 'expenses'/);
});

test('master data is copied in full', () => {
  assert.equal(postedFilter('live', 'customers', 'l'), null);
  assert.doesNotMatch(buildInsertNewSql('live', 'rep', 'items', ['id', 'category_id'], fks), /report_posts/);
});

test('stock movements follow their transaction; manual adjustments always go', () => {
  const f = postedFilter('live', 'stock_movements', 'l');
  assert.match(f, /l\.ref_table IS NULL OR l\.ref_table NOT IN \('sales'/);
  assert.match(f, /rp\.table_name = l\.ref_table AND rp\.row_id = l\.ref_id/);
});

test('children of posted transactions are found through any depth', () => {
  const family = postedFamily(fks);
  for (const t of ['sales', 'sale_lines', 'instalment_plans', 'instalment_schedule']) assert.ok(family.has(t), t);
  assert.ok(!family.has('items'));
  assert.ok(!family.has('customers'));
});

const salesCols = ['id', 'invoice_no', 'customer_id', 'total'];
const lineCols = ['id', 'sale_id', 'qty'];

test('a posted bill gets the copy own id and number; its lines point at the copy of the bill', () => {
  const mapped = mappedTables(fks);
  assert.ok(mapped.has('stock_movements'));
  const bill = buildMappedInsertSql('live', 'rep', 'sales', salesCols, fks, mapped);
  assert.match(bill, /^INSERT IGNORE INTO `rep`\.`sales` \(`invoice_no`, `customer_id`, `total`\)/); // no id: the copy makes it
  assert.match(bill, /SELECT \?, l\.`customer_id`, l\.`total`/); // the copy's own number; customers keep their ids
  assert.match(bill, /WHERE l\.id = \?$/);
  const line = buildMappedInsertSql('live', 'rep', 'sale_lines', lineCols, fks, mapped);
  assert.match(line, /SELECT xm\.rep_id FROM `rep`\.report_id_map xm WHERE xm\.table_name = 'sales' AND xm\.live_id = l\.`sale_id`/);
});

test('stock movements point at the copy of their bill', () => {
  const mapped = mappedTables(fks);
  const sql = buildMappedInsertSql('live', 'rep', 'stock_movements', ['id', 'item_id', 'ref_table', 'ref_id'], fks, mapped);
  assert.match(sql, /CASE WHEN l\.ref_table IN \('sales'.*THEN \(SELECT xm\.rep_id .* xm\.table_name = l\.ref_table AND xm\.live_id = l\.ref_id\) ELSE l\.ref_id END/s);
  assert.match(sql, /l\.`item_id`/);
});

test('only posted rows not copied yet are picked, oldest first', () => {
  const mapped = mappedTables(fks);
  const sql = buildMappedNewIdsSql('live', 'rep', 'sales', [...salesCols, 'sale_date'], fks, mapped);
  assert.match(sql, /NOT EXISTS \(SELECT 1 FROM `rep`\.report_id_map m WHERE m\.table_name = 'sales' AND m\.live_id = l\.id\)/);
  assert.match(sql, /rp\.table_name = 'sales' AND rp\.row_id = l\.id/);
  assert.match(sql, /ORDER BY l\.`sale_date`, l\.id$/);
  const lines = buildMappedNewIdsSql('live', 'rep', 'sale_lines', lineCols, fks, mapped);
  assert.match(lines, /JOIN `rep`\.`sales` p ON p\.id = pm\.rep_id/); // the bill's copy must be there
});

test('updates keep the copy number and skip rows edited there', () => {
  const mapped = mappedTables(fks);
  const sql = buildMappedUpdateSql('live', 'rep', 'sales', salesCols, fks, mapped);
  assert.match(sql, /JOIN `rep`\.report_id_map m ON m\.table_name = 'sales' AND m\.rep_id = r\.id/);
  assert.doesNotMatch(sql, /`invoice_no` =/);
  assert.match(sql, /WHERE NOT EXISTS \(SELECT 1 FROM `rep`\.report_overrides o WHERE o\.table_name = 'sales' AND o\.row_id = r\.id\)/);
});

test('unposted or deleted real rows leave the copy; a deleted row edited in the copy stays', () => {
  const mapped = mappedTables(fks);
  const sql = buildMappedGoneSql('live', 'rep', 'sales', salesCols, fks, mapped);
  assert.match(sql, /LEFT JOIN `live`\.`sales` l ON l\.id = m\.live_id/);
  assert.match(sql, /l\.id IS NULL AND NOT EXISTS \(SELECT 1 FROM `rep`\.report_overrides/);
  assert.match(sql, /l\.id IS NOT NULL AND NOT \(EXISTS \(SELECT 1 FROM `live`\.report_posts/);
});

test('logs and posting records are never copied', () => {
  for (const t of ['report_posts', 'report_id_map', 'audit_logs', 'login_logs', 'deleted_records', 'day_closings']) assert.ok(SKIP_TABLES.includes(t), t);
});

test('posting a receipt brings its bill, and the bill brings its other counter receipts', async () => {
  // Receipt 5 paid bill 1 at the counter; receipt 6 paid it later (allocation only).
  const db = {
    async query(sql, [ids]) {
      const map = /FROM customer_payments WHERE id IN/.test(sql) && /sale_id AS id/.test(sql) ? { 5: [1] }
        : /FROM customer_payments WHERE sale_id IN/.test(sql) ? { 1: [5] }
          : /payment_id AS id FROM customer_payment_allocations WHERE sale_id IN/.test(sql) ? { 1: [5, 6] }
            : /sale_id AS id FROM customer_payment_allocations WHERE payment_id IN/.test(sql) ? { 5: [1], 6: [1] } : {};
      return [ids.flatMap((i) => (map[i] || []).map((id) => ({ id })))];
    },
  };
  const all = await withLinked(db, 'customer_payments', [5]);
  assert.deepEqual([...all.get('customer_payments')].sort(), [5, 6]);
  assert.deepEqual([...all.get('sales')], [1]);

  // Unposting the bill takes the receipts that paid it.
  const gone = await withLinked(db, 'sales', [1], true);
  assert.deepEqual([...gone.get('customer_payments')].sort(), [5, 6]);
  // Unposting a receipt leaves the bill.
  assert.ok(!(await withLinked(db, 'customer_payments', [6], true)).has('sales'));
});
