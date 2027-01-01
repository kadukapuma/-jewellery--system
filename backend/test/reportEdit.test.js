import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET ||= 'test-secret';
process.env.REPORT_DB_NAME ||= 'test_reporting';

const { pool, reportPool, runInSharedTransaction, runWithPool, withTransaction } = await import('../src/config/db.js');
const { buildRenameIdSql, recordType, sequenceValue } = await import('../src/services/reportEdit.service.js');

test('a typed number is read against the counter only when it follows the prefix pattern', () => {
  assert.equal(sequenceValue('INV-000012', 'INV-'), 12);
  assert.equal(sequenceValue('INV-12A', 'INV-'), null);
  assert.equal(sequenceValue('X-000012', 'INV-'), null);
  assert.equal(sequenceValue('INV-', 'INV-'), null);
});

// A fake connection that records every statement.
function fakeConnection(log) {
  return {
    query: async (sql) => { log.push(String(sql).split(' ').slice(0, 3).join(' ')); return [[]]; },
    beginTransaction: async () => log.push('BEGIN'),
    commit: async () => log.push('COMMIT'),
    rollback: async () => log.push('ROLLBACK'),
    release: () => log.push('RELEASE'),
  };
}

test('nested transactions join the shared one as savepoints and commit once', async () => {
  const log = [];
  const real = reportPool.getConnection;
  reportPool.getConnection = async () => fakeConnection(log);
  try {
    await runWithPool(reportPool, () => runInSharedTransaction(async () => {
      await pool.query('UPDATE a');
      await withTransaction(async (conn) => { await conn.query('UPDATE b'); });
    }));
  } finally {
    reportPool.getConnection = real;
  }
  assert.deepEqual(log, ['BEGIN', 'UPDATE a', 'SAVEPOINT sp_1', 'UPDATE b', 'RELEASE SAVEPOINT sp_1', 'COMMIT', 'RELEASE']);
});

test('an error anywhere rolls the whole shared transaction back', async () => {
  const log = [];
  const real = reportPool.getConnection;
  reportPool.getConnection = async () => fakeConnection(log);
  try {
    await assert.rejects(runWithPool(reportPool, () => runInSharedTransaction(async () => {
      await withTransaction(async (conn) => { await conn.query('UPDATE b'); });
      await withTransaction(async () => { throw new Error('stock is short'); });
    })), /stock is short/);
  } finally {
    reportPool.getConnection = real;
  }
  assert.deepEqual(log, [
    'BEGIN', 'SAVEPOINT sp_1', 'UPDATE b', 'RELEASE SAVEPOINT sp_1',
    'SAVEPOINT sp_2', 'ROLLBACK TO SAVEPOINT', 'ROLLBACK', 'RELEASE',
  ]);
});

test('a new record takes back the old id everywhere it is used', () => {
  const sql = buildRenameIdSql('sales', [{ t: 'sale_lines', c: 'sale_id' }, { t: 'customer_payments', c: 'sale_id' }]);
  assert.deepEqual(sql, [
    'UPDATE `sales` SET id = ? WHERE id = ?',
    'UPDATE `sale_lines` SET `sale_id` = ? WHERE `sale_id` = ?',
    'UPDATE `customer_payments` SET `sale_id` = ? WHERE `sale_id` = ?',
    'UPDATE stock_movements SET ref_id = ? WHERE ref_table = ? AND ref_id = ?',
  ]);
});

test('only known record types are accepted', () => {
  assert.equal(recordType('sale').table, 'sales');
  assert.throws(() => recordType('users'), /Unknown record type/);
});
