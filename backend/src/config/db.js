import { AsyncLocalStorage } from 'node:async_hooks';
import mysql from 'mysql2/promise';
import { env } from './env.js';

const poolOptions = { connectionLimit: 10, decimalNumbers: true, dateStrings: true };

// The real shop database. Logins, users and permissions always come from here.
export const livePool = mysql.createPool({ ...env.db, ...poolOptions });

// The reporting copy (filled at day end). Only exists when REPORT_DB_NAME is set.
export const reportPool = env.reportDbName
  ? mysql.createPool({ ...env.db, database: env.reportDbName, ...poolOptions })
  : null;

// Which database the current request works on: { pool, conn }. Users flagged "use reporting database"
// run their whole request inside runWithPool(reportPool, ...); everyone else gets the live pool.
// `conn` is set inside runInSharedTransaction: then every query of the request uses that one connection.
const active = new AsyncLocalStorage();
const store = () => active.getStore();
const current = () => store()?.pool ?? livePool;

export function runWithPool(p, fn) {
  return active.run({ pool: p, conn: null }, fn);
}

// True while the current request works on the reporting database.
export function isReportingDb() {
  return !!reportPool && store()?.pool === reportPool;
}

// Inside a shared transaction, getConnection() hands out the shared connection. Its own
// transactions become savepoints, so a handler's rollback only undoes its own part, and
// nothing is committed until the outer transaction is.
function joinedConnection(s) {
  const name = `sp_${(s.savepoints += 1)}`;
  return {
    query: (...args) => s.conn.query(...args),
    execute: (...args) => s.conn.execute(...args),
    beginTransaction: () => s.conn.query(`SAVEPOINT ${name}`),
    commit: () => s.conn.query(`RELEASE SAVEPOINT ${name}`),
    rollback: () => s.conn.query(`ROLLBACK TO SAVEPOINT ${name}`),
    release: () => {},
  };
}

// Every module imports `pool`; it sends each call to the database (and connection) of the current request.
export const pool = {
  query: (...args) => (store()?.conn ? store().conn.query(...args) : current().query(...args)),
  execute: (...args) => (store()?.conn ? store().conn.execute(...args) : current().execute(...args)),
  getConnection: async () => (store()?.conn ? joinedConnection(store()) : current().getConnection()),
  end: () => Promise.all([livePool.end(), reportPool?.end()]),
};

// Runs fn(conn) as ONE transaction on the current request's database: everything fn does through
// `pool` or withTransaction (including whole route handlers) is committed together or not at all.
export async function runInSharedTransaction(fn) {
  const conn = await current().getConnection();
  const s = { pool: current(), conn, savepoints: 0 };
  try {
    await conn.beginTransaction();
    const result = await active.run(s, () => fn(conn));
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// Runs fn(conn) inside a transaction; rolls back if fn throws.
export async function withTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}
