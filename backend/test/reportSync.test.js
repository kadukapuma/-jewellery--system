import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET ||= 'test-secret';
process.env.REPORT_DB_NAME ||= 'test_reporting';

const {
  buildInsertNewSql, buildMirrorSql, buildRemoveGoneSql, buildTriggerSql, buildUpdateSql, orderTables, REPORT_ID_START,
} = await import('../src/services/reportSync.service.js');
const { isReportingDb, livePool, pool, reportPool, runWithPool } = await import('../src/config/db.js');

const fks = [
  { table: 'sale_lines', column: 'sale_id', refTable: 'sales', refColumn: 'id' },
  { table: 'sales', column: 'customer_id', refTable: 'customers', refColumn: 'id' },
  { table: 'users', column: 'created_by', refTable: 'users', refColumn: 'id' },
];

test('parents are copied before children', () => {
  const order = orderTables(
    [{ name: 'sale_lines' }, { name: 'sales' }, { name: 'customers' }, { name: 'users' }],
    fks,
  ).map((t) => t.name);
  assert.ok(order.indexOf('customers') < order.indexOf('sales'));
  assert.ok(order.indexOf('sales') < order.indexOf('sale_lines'));
  assert.equal(order.length, 4);
});

test('a cycle between tables does not loop forever', () => {
  const order = orderTables([{ name: 'a' }, { name: 'b' }], [
    { table: 'a', column: 'b_id', refTable: 'b', refColumn: 'id' },
    { table: 'b', column: 'a_id', refTable: 'a', refColumn: 'id' },
  ]);
  assert.equal(order.length, 2);
});

test('new rows skip rows changed in the copy and rows whose parent is gone there', () => {
  const sql = buildInsertNewSql('live', 'rep', 'sale_lines', ['id', 'sale_id', 'qty'], fks);
  assert.match(sql, /^INSERT IGNORE INTO `rep`\.`sale_lines` \(`id`, `sale_id`, `qty`\)/);
  assert.match(sql, /FROM `live`\.`sale_lines` l/);
  assert.match(sql, /NOT EXISTS \(SELECT 1 FROM `rep`\.`sale_lines` x WHERE x\.id = l\.id\)/);
  assert.match(sql, /report_overrides o WHERE o\.table_name = 'sale_lines' AND o\.row_id = l\.id/);
  assert.match(sql, /l\.`sale_id` IS NULL OR EXISTS \(SELECT 1 FROM `rep`\.`sales` p WHERE p\.`id` = l\.`sale_id`\)/);
});

test('updates leave the id alone and skip overridden rows', () => {
  const sql = buildUpdateSql('live', 'rep', 'sales', ['id', 'customer_id', 'total'], fks);
  assert.match(sql, /^UPDATE IGNORE `rep`\.`sales` r JOIN `live`\.`sales` l ON l\.id = r\.id/);
  assert.match(sql, /SET r\.`customer_id` = l\.`customer_id`, r\.`total` = l\.`total`/);
  assert.doesNotMatch(sql, /r\.`id` =/);
  assert.match(sql, /report_overrides/);
  assert.equal(buildUpdateSql('live', 'rep', 't', ['id'], []), null);
});

test('self references are not used as a parent check', () => {
  const sql = buildInsertNewSql('live', 'rep', 'users', ['id', 'created_by'], fks);
  assert.doesNotMatch(sql, /`rep`\.`users` p/);
});

test('rows deleted in the real database are removed, but never rows made in the copy', () => {
  const sql = buildRemoveGoneSql('live', 'rep', 'sales');
  assert.match(sql, new RegExp(`r\\.id < ${REPORT_ID_START}`));
  assert.match(sql, /NOT EXISTS \(SELECT 1 FROM `live`\.`sales` l WHERE l\.id = r\.id\)/);
  assert.match(sql, /report_overrides/);
});

test('mirror tables are replaced completely', () => {
  const [del, ins] = buildMirrorSql('live', 'rep', 'users', ['id', 'name']);
  assert.equal(del, 'DELETE FROM `rep`.`users`');
  assert.equal(ins, 'INSERT INTO `rep`.`users` (`id`, `name`) SELECT `id`, `name` FROM `live`.`users`');
});

test('triggers record updates and deletes, but not the sync itself', () => {
  const [upd, del] = buildTriggerSql('sales');
  assert.match(upd, /CREATE TRIGGER `rpt_sales_au` AFTER UPDATE ON `sales`/);
  assert.match(del, /CREATE TRIGGER `rpt_sales_ad` AFTER DELETE ON `sales`/);
  for (const sql of [upd, del]) {
    assert.match(sql, /@report_sync IS NULL/);
    assert.match(sql, new RegExp(`OLD\\.id < ${REPORT_ID_START}`));
  }
  assert.match(del, /action = 'delete'/);
});

test('identifiers are quoted safely', () => {
  const sql = buildRemoveGoneSql('live', 'rep', 'we`ird');
  assert.match(sql, /`we``ird`/);
  assert.match(sql, /table_name = 'we`ird'/);
});

test('each request uses the database it was switched to', async () => {
  assert.ok(reportPool, 'reporting pool exists when REPORT_DB_NAME is set');
  assert.equal(isReportingDb(), false);
  const seen = [];
  const fakeQuery = (name) => async () => { seen.push(name); return [[]]; };
  const realLive = livePool.query;
  const realReport = reportPool.query;
  livePool.query = fakeQuery('live');
  reportPool.query = fakeQuery('report');
  try {
    await pool.query('SELECT 1');
    await runWithPool(reportPool, async () => {
      assert.equal(isReportingDb(), true);
      await new Promise((r) => setTimeout(r, 1)); // still switched after an await
      await pool.query('SELECT 1');
    });
    await pool.query('SELECT 1');
  } finally {
    livePool.query = realLive;
    reportPool.query = realReport;
  }
  assert.deepEqual(seen, ['live', 'report', 'live']);
  await pool.end();
});
