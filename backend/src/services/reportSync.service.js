// Reporting database: a one-way copy of the real database for the owner's internal analysis.
//
// - Only transactions an Admin posted (Today's Transactions -> Post to reporting) are copied, with
//   their lines / allocations; master data (customers, items, prices...) is copied in full.
// - Transactions are a separate system there: each copied row gets the copy's own id, and bills,
//   receipts, payments... get the copy's own numbers (INV-000001 is the first bill posted).
//   `report_id_map` remembers which real row each copy is; links between them (lines -> bill,
//   allocations -> receipt / bill, stock movement -> bill) are translated to the copy's ids.
// - Master data keeps the real ids; master rows made in the copy get ids from REPORT_ID_START up.
// - Posting / unposting, day end and `npm run report:sync` run the copy. Nothing flows back.
//   Later real changes (payments, cancel) still reach a posted copy, keeping the copy's number.
// - Users ticked "Works in reporting database" work on the copy and may edit / delete anything there.
// - Triggers in the copy record every row such a user changed or deleted in `report_overrides`
//   (by the copy's id); the next sync leaves those rows exactly as the user left them.
// Both databases must be on the same MySQL server: the copy is done with INSERT ... SELECT across them.
import mysql from 'mysql2/promise';
import { env } from '../config/env.js';

export const REPORT_ID_START = 1_000_000_000;

// Numbered records: the document_sequences code and the column holding the number.
// Items: the barcode comes from the sequence; item_code is the same unless typed in by hand.
export const NUMBERED = [
  { code: 'INV', table: 'sales', col: 'invoice_no' },
  { code: 'RCP', table: 'customer_payments', col: 'receipt_no' },
  { code: 'PUR', table: 'purchases', col: 'purchase_no' },
  { code: 'SPY', table: 'supplier_payments', col: 'payment_no' },
  { code: 'JOB', table: 'craft_jobs', col: 'job_no' },
  { code: 'CPY', table: 'craftsman_payments', col: 'payment_no' },
  { code: 'EXP', table: 'expenses', col: 'expense_no' },
  { code: 'CSH', table: 'cash_entries', col: 'entry_no' },
  { code: 'REP', table: 'repair_orders', col: 'repair_no' },
  { code: 'ADV', table: 'advance_orders', col: 'order_no' },
  { code: 'OGR', table: 'old_gold_receipts', col: 'receipt_no' },
  { code: 'SM', table: 'salesmen', col: 'code' },
  { code: 'ITEM', table: 'items', col: 'barcode', alsoCol: 'item_code' },
];
// Older copies used an "R-" prefix for their own numbers; those are given plain numbers.
const OLD_PREFIX = 'R-';

// Always copied over completely from the real database (logins and permissions live there).
export const MIRROR_TABLES = ['roles', 'permissions', 'role_permissions', 'users', 'user_permissions', 'settings'];

// Transactions: a real row only goes to the copy when an Admin posted it (live `report_posts`).
// Their lines, allocations, instalments... follow automatically (a child is only copied when its parent is).
// Everything else (customers, items, karats, prices, accounts...) is master data and is copied in full.
export const POSTED_ROOTS = [
  'sales', 'customer_payments', 'old_gold_receipts', 'purchases', 'supplier_payments',
  'craftsman_payments', 'repair_orders', 'craft_jobs', 'expenses', 'cash_entries', 'advance_orders',
];
// Would show real activity that was not posted: never copied, and earlier copied rows are cleared.
// Rows the reporting database made itself (ids from REPORT_ID_START) are kept.
export const PRIVATE_TABLES = ['audit_logs', 'login_logs', 'change_requests', 'deleted_records', 'day_closings'];

// Real id -> copy id of every transaction row copied (in the reporting database).
export const MAP_TABLE = 'report_id_map';

// Numbered transactions: their numbers are the copy's own. Master numbers (SM, ITEM) stay the real ones.
export const TXN_NUMBERED = NUMBERED.filter((n) => POSTED_ROOTS.includes(n.table));
// Date that orders a transaction's number (oldest first) when the copy's numbers are set afresh.
export const ROOT_DATES = {
  sales: 'sale_date', customer_payments: 'payment_date', old_gold_receipts: 'receipt_date', purchases: 'purchase_date',
  supplier_payments: 'payment_date', craftsman_payments: 'payment_date', repair_orders: 'received_date',
  craft_jobs: 'issue_date', expenses: 'expense_date', cash_entries: 'entry_date', advance_orders: 'order_date',
};

// Never copied: the copy keeps its own numbering and migration record.
export const SKIP_TABLES = ['document_sequences', 'schema_migrations', 'report_overrides', 'report_posts', MAP_TABLE, ...PRIVATE_TABLES];
// Not watched by triggers: logs are only ever added to, so a sync never overwrites anything there.
const UNWATCHED_TABLES = [...MIRROR_TABLES, ...SKIP_TABLES];

export const q = (name) => `\`${String(name).replace(/`/g, '``')}\``;
const str = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;

export function triggerNames(table) {
  return { update: `rpt_${table}_au`.slice(0, 64), remove: `rpt_${table}_ad`.slice(0, 64) };
}

// AFTER UPDATE / AFTER DELETE triggers that remember which real rows a reporting user touched.
// The sync sets @report_sync, so its own writes are not counted.
export function buildTriggerSql(table) {
  const names = triggerNames(table);
  const record = (action, onDup) => `
    BEGIN
      IF @report_sync IS NULL AND OLD.id < ${REPORT_ID_START} THEN
        INSERT INTO report_overrides (table_name, row_id, action) VALUES (${str(table)}, OLD.id, '${action}')
        ON DUPLICATE KEY UPDATE ${onDup}changed_at = NOW();
      END IF;
    END`;
  return [
    `CREATE TRIGGER ${q(names.update)} AFTER UPDATE ON ${q(table)} FOR EACH ROW${record('update', '')}`,
    `CREATE TRIGGER ${q(names.remove)} AFTER DELETE ON ${q(table)} FOR EACH ROW${record('delete', "action = 'delete', ")}`,
  ];
}

// Parents before children, so a child is only copied when its parent is already in the copy.
export function orderTables(tables, fks) {
  const names = new Set(tables.map((t) => t.name));
  const parents = new Map(tables.map((t) => [t.name, new Set()]));
  for (const fk of fks) {
    if (fk.table !== fk.refTable && names.has(fk.table) && names.has(fk.refTable)) parents.get(fk.table).add(fk.refTable);
  }
  const done = new Set();
  const visiting = new Set();
  const out = [];
  const visit = (name) => {
    if (done.has(name) || visiting.has(name)) return; // a cycle is broken wherever it is met
    visiting.add(name);
    for (const p of parents.get(name)) visit(p);
    visiting.delete(name);
    done.add(name);
    out.push(name);
  };
  for (const t of [...tables].sort((a, b) => a.name.localeCompare(b.name))) visit(t.name);
  const byName = new Map(tables.map((t) => [t.name, t]));
  return out.map((n) => byName.get(n));
}

// `alias.idCol` of table `tableExpr` has been posted by an Admin (tableExpr: quoted name or a column).
const postedSql = (liveDb, tableExpr, idExpr) =>
  `EXISTS (SELECT 1 FROM ${q(liveDb)}.report_posts rp WHERE rp.table_name = ${tableExpr} AND rp.row_id = ${idExpr})`;

const ROOTS_LIST = POSTED_ROOTS.map(str).join(', ');

// Which rows of a table may be in the copy at all (a = the row's alias). Null = every row.
// - posted transactions only
// - stock movements of a transaction only when that transaction is posted (manual adjustments always)
// - craftsman gold moves of a job / repair (they follow the job / repair); loose adjustments never
export function postedFilter(liveDb, table, a) {
  if (POSTED_ROOTS.includes(table)) return postedSql(liveDb, str(table), `${a}.id`);
  if (table === 'stock_movements') {
    return `(${a}.ref_table IS NULL OR ${a}.ref_table NOT IN (${ROOTS_LIST}) OR ${postedSql(liveDb, `${a}.ref_table`, `${a}.ref_id`)})`;
  }
  if (table === 'craftsman_gold_ledger') return `(${a}.craft_job_id IS NOT NULL OR ${a}.repair_id IS NOT NULL)`;
  return null;
}

// Tables whose rows depend on what is posted: the posted roots and everything that points at them,
// directly or through another such table (sale_lines, allocations, instalment_schedule...).
export function postedFamily(fks) {
  const family = new Set(POSTED_ROOTS);
  let grew = true;
  while (grew) {
    grew = false;
    for (const fk of fks) {
      if (fk.table !== fk.refTable && family.has(fk.refTable) && !family.has(fk.table)) {
        family.add(fk.table);
        grew = true;
      }
    }
  }
  return family;
}

// Conditions shared by the update and insert below: skip rows a reporting user changed or deleted,
// rows that were not posted, and rows whose parent is not in the copy (e.g. lines of a bill not posted).
function keepConditions(liveDb, reportDb, table, columns, fks) {
  const posted = postedFilter(liveDb, table, 'l');
  return [
    `NOT EXISTS (SELECT 1 FROM ${q(reportDb)}.report_overrides o WHERE o.table_name = ${str(table)} AND o.row_id = l.id)`,
    ...(posted ? [posted] : []),
    ...fks
      .filter((fk) => fk.table === table && fk.refTable !== table && columns.includes(fk.column))
      .map((fk) => `(l.${q(fk.column)} IS NULL OR EXISTS (SELECT 1 FROM ${q(reportDb)}.${q(fk.refTable)} p WHERE p.${q(fk.refColumn)} = l.${q(fk.column)}))`),
  ];
}

// Real rows already in the copy get the real values again (picks up later payments, stock changes...).
// IGNORE: a row that would clash on a unique value with a row edited in the copy is left as it is.
export function buildUpdateSql(liveDb, reportDb, table, columns, fks) {
  const sets = columns.filter((c) => c !== 'id').map((c) => `r.${q(c)} = l.${q(c)}`);
  if (!sets.length) return null;
  return [
    `UPDATE IGNORE ${q(reportDb)}.${q(table)} r JOIN ${q(liveDb)}.${q(table)} l ON l.id = r.id`,
    `SET ${sets.join(', ')}`,
    `WHERE ${keepConditions(liveDb, reportDb, table, columns, fks).join('\nAND ')}`,
  ].join('\n');
}

// Real rows not in the copy yet are added. IGNORE: a unique clash with an edited row skips the new row.
export function buildInsertNewSql(liveDb, reportDb, table, columns, fks) {
  return [
    `INSERT IGNORE INTO ${q(reportDb)}.${q(table)} (${columns.map(q).join(', ')})`,
    `SELECT ${columns.map((c) => `l.${q(c)}`).join(', ')} FROM ${q(liveDb)}.${q(table)} l`,
    `WHERE NOT EXISTS (SELECT 1 FROM ${q(reportDb)}.${q(table)} x WHERE x.id = l.id)`,
    `AND ${keepConditions(liveDb, reportDb, table, columns, fks).join('\nAND ')}`,
  ].join('\n');
}

// ---------------------------------------------------------------------------------------------
// Transaction tables: the copy's own ids and numbers, linked to the real rows by report_id_map.
// ---------------------------------------------------------------------------------------------

// The posted roots, everything that hangs off them, and stock movements.
export function mappedTables(fks) {
  const set = postedFamily(fks);
  set.add('stock_movements');
  return set;
}

// Parents first; stock movements last (they point at bills / purchases... by ref_table + ref_id).
export function orderMapped(tables, fks) {
  const ordered = orderTables(tables, fks);
  return [...ordered.filter((t) => t.name !== 'stock_movements'), ...ordered.filter((t) => t.name === 'stock_movements')];
}

const numberOf = (table) => TXN_NUMBERED.find((n) => n.table === table);
const fkOf = (fks, table, column) => fks.find((f) => f.table === table && f.column === column && f.refTable !== table);
// The copy's id of a real row (NULL when that row is not in the copy).
const copyIdSql = (rep, tableExpr, liveIdExpr) =>
  `(SELECT xm.rep_id FROM ${q(rep)}.${MAP_TABLE} xm WHERE xm.table_name = ${tableExpr} AND xm.live_id = ${liveIdExpr})`;
const overriddenSql = (rep, table, idExpr) =>
  `EXISTS (SELECT 1 FROM ${q(rep)}.report_overrides o WHERE o.table_name = ${str(table)} AND o.row_id = ${idExpr})`;

// Value of a column in the copy, from real row l: links to other transactions become the copy's ids.
export function mappedValueSql(rep, table, column, fks, mapped) {
  const fk = fkOf(fks, table, column);
  if (fk && mapped.has(fk.refTable)) return copyIdSql(rep, str(fk.refTable), `l.${q(column)}`);
  if (table === 'stock_movements' && column === 'ref_id') {
    return `CASE WHEN l.ref_table IN (${ROOTS_LIST}) THEN ${copyIdSql(rep, 'l.ref_table', 'l.ref_id')} ELSE l.ref_id END`;
  }
  return `l.${q(column)}`;
}

// A real row l may be in the copy: it is posted (or belongs to something posted) and every row it
// links to is in the copy.
export function mappedQualifySql(liveDb, rep, table, columns, fks, mapped) {
  const conds = [];
  const posted = postedFilter(liveDb, table, 'l');
  if (posted) conds.push(posted);
  for (const fk of fks.filter((f) => f.table === table && f.refTable !== table && columns.includes(f.column))) {
    const col = `l.${q(fk.column)}`;
    conds.push(mapped.has(fk.refTable)
      ? `(${col} IS NULL OR EXISTS (SELECT 1 FROM ${q(rep)}.${MAP_TABLE} pm JOIN ${q(rep)}.${q(fk.refTable)} p ON p.id = pm.rep_id
           WHERE pm.table_name = ${str(fk.refTable)} AND pm.live_id = ${col}))`
      : `(${col} IS NULL OR EXISTS (SELECT 1 FROM ${q(rep)}.${q(fk.refTable)} p WHERE p.${q(fk.refColumn)} = ${col}))`);
  }
  if (table === 'stock_movements') {
    conds.push(`(l.ref_table IS NULL OR l.ref_table NOT IN (${ROOTS_LIST})
      OR EXISTS (SELECT 1 FROM ${q(rep)}.${MAP_TABLE} pm WHERE pm.table_name = l.ref_table AND pm.live_id = l.ref_id))`);
  }
  return conds.length ? conds.join('\nAND ') : 'TRUE';
}

// Mappings whose copy is gone, unless a reporting user deleted it (kept so it is not brought back).
export function buildForgetMapSql(rep, table) {
  return [
    `DELETE m FROM ${q(rep)}.${MAP_TABLE} m`,
    `WHERE m.table_name = ${str(table)}`,
    `AND NOT EXISTS (SELECT 1 FROM ${q(rep)}.${q(table)} r WHERE r.id = m.rep_id)`,
    `AND NOT ${overriddenSql(rep, table, 'm.rep_id')}`,
  ].join('\n');
}

// Copies that must leave: the real row was deleted (unless edited in the copy), was unposted, or
// what it belongs to left the copy. Parents run first, so lines follow their bill out.
export function buildMappedGoneSql(liveDb, rep, table, columns, fks, mapped) {
  return [
    `SELECT m.rep_id FROM ${q(rep)}.${MAP_TABLE} m LEFT JOIN ${q(liveDb)}.${q(table)} l ON l.id = m.live_id`,
    `WHERE m.table_name = ${str(table)}`,
    `AND ((l.id IS NULL AND NOT ${overriddenSql(rep, table, 'm.rep_id')})`,
    `  OR (l.id IS NOT NULL AND NOT (${mappedQualifySql(liveDb, rep, table, columns, fks, mapped)})))`,
  ].join('\n');
}

// Copies get the real values again (later payments, cancel...) - not their number, and not rows
// a reporting user edited.
export function buildMappedUpdateSql(liveDb, rep, table, columns, fks, mapped) {
  const numCol = numberOf(table)?.col;
  const sets = columns
    .filter((c) => c !== 'id' && c !== numCol)
    .map((c) => `r.${q(c)} = ${mappedValueSql(rep, table, c, fks, mapped)}`);
  if (!sets.length) return null;
  return [
    `UPDATE IGNORE ${q(rep)}.${q(table)} r`,
    `JOIN ${q(rep)}.${MAP_TABLE} m ON m.table_name = ${str(table)} AND m.rep_id = r.id`,
    `JOIN ${q(liveDb)}.${q(table)} l ON l.id = m.live_id`,
    `SET ${sets.join(', ')}`,
    `WHERE NOT ${overriddenSql(rep, table, 'r.id')}`,
  ].join('\n');
}

// Real rows to copy now, oldest first (so the copy's numbers follow the dates).
export function buildMappedNewIdsSql(liveDb, rep, table, columns, fks, mapped) {
  const order = ROOT_DATES[table] ? `l.${q(ROOT_DATES[table])}, l.id` : 'l.id';
  return [
    `SELECT l.id FROM ${q(liveDb)}.${q(table)} l`,
    `WHERE NOT EXISTS (SELECT 1 FROM ${q(rep)}.${MAP_TABLE} m WHERE m.table_name = ${str(table)} AND m.live_id = l.id)`,
    `AND ${mappedQualifySql(liveDb, rep, table, columns, fks, mapped)}`,
    `ORDER BY ${order}`,
  ].join('\n');
}

// Copies one real row (params: [number,] real id); the copy's AUTO_INCREMENT gives its id.
export function buildMappedInsertSql(liveDb, rep, table, columns, fks, mapped) {
  const numCol = numberOf(table)?.col;
  const cols = columns.filter((c) => c !== 'id');
  return [
    `INSERT IGNORE INTO ${q(rep)}.${q(table)} (${cols.map(q).join(', ')})`,
    `SELECT ${cols.map((c) => (c === numCol ? '?' : mappedValueSql(rep, table, c, fks, mapped))).join(', ')}`,
    `FROM ${q(liveDb)}.${q(table)} l WHERE l.id = ?`,
  ].join('\n');
}

// Next number of the copy's own sequence (INV-000001, ...).
async function nextCopyNumber(conn, rep, code) {
  const [res] = await conn.query(
    `UPDATE ${q(rep)}.document_sequences SET next_number = LAST_INSERT_ID(next_number) + 1 WHERE code = ?`,
    [code],
  );
  if (!res.affectedRows) throw new Error(`Missing document sequence "${code}" in the reporting database`);
  const [[seq]] = await conn.query(
    `SELECT prefix, pad_length, LAST_INSERT_ID() AS n FROM ${q(rep)}.document_sequences WHERE code = ?`,
    [code],
  );
  return seq.prefix + String(seq.n).padStart(seq.pad_length, '0');
}

async function syncMappedTable(conn, live, rep, t, fks, mapped, result) {
  await conn.query(buildForgetMapSql(rep, t.name));

  const [gone] = await conn.query(buildMappedGoneSql(live, rep, t.name, t.columns, fks, mapped));
  if (gone.length) {
    const ids = gone.map((g) => g.rep_id);
    await conn.query(`DELETE FROM ${q(rep)}.${q(t.name)} WHERE id IN (?)`, [ids]);
    await conn.query(`DELETE FROM ${q(rep)}.${MAP_TABLE} WHERE table_name = ? AND rep_id IN (?)`, [t.name, ids]);
    await conn.query(`DELETE FROM ${q(rep)}.report_overrides WHERE table_name = ? AND row_id IN (?)`, [t.name, ids]);
    result.removed += ids.length;
  }

  const update = buildMappedUpdateSql(live, rep, t.name, t.columns, fks, mapped);
  if (update) await conn.query(update);

  const [fresh] = await conn.query(buildMappedNewIdsSql(live, rep, t.name, t.columns, fks, mapped));
  if (!fresh.length) return;
  const insert = buildMappedInsertSql(live, rep, t.name, t.columns, fks, mapped);
  const num = numberOf(t.name);
  for (const { id } of fresh) {
    const params = num ? [await nextCopyNumber(conn, rep, num.code), id] : [id];
    const [res] = await conn.query(insert, params);
    if (!res.affectedRows) {
      result.errors.push(`${t.name} #${id}: not copied (a unique value clashes with a row in the reporting database)`);
      continue;
    }
    await conn.query(`INSERT INTO ${q(rep)}.${MAP_TABLE} (table_name, live_id, rep_id) VALUES (?, ?, ?)`, [t.name, id, res.insertId]);
    result.added += 1;
  }
}

// One time, when the copy becomes a separate system: drop copies of real transactions made the old
// way (real ids), give the rows the reporting users made there ids from 1 up, and number them afresh
// (INV-000001 ... in date order). Runs with foreign key checks off and the triggers silenced.
async function convertToSeparateIds(conn, rep, fks, mapped, log) {
  const tables = orderMapped((await readTables(conn, rep)).filter((t) => mapped.has(t.name) && t.hasId), fks);
  let dropped = 0;
  let moved = 0;
  for (const t of tables) {
    const [res] = await conn.query(`DELETE FROM ${q(t.name)} WHERE id < ${REPORT_ID_START}`);
    dropped += res.affectedRows;
    await conn.query(`DELETE FROM report_overrides WHERE table_name = ? AND row_id < ${REPORT_ID_START}`, [t.name]);
  }
  for (const t of tables) {
    const refs = fks.filter((f) => f.refTable === t.name && f.refColumn === 'id' && f.table !== t.name);
    const [rows] = await conn.query(`SELECT id FROM ${q(t.name)} ORDER BY id`);
    let next = 1;
    for (const { id } of rows) {
      const fresh = next;
      next += 1;
      if (fresh === id) continue;
      for (const r of refs) await conn.query(`UPDATE ${q(r.table)} SET ${q(r.column)} = ? WHERE ${q(r.column)} = ?`, [fresh, id]);
      await conn.query('UPDATE stock_movements SET ref_id = ? WHERE ref_table = ? AND ref_id = ?', [fresh, t.name, id]);
      await conn.query('UPDATE report_overrides SET row_id = ? WHERE table_name = ? AND row_id = ?', [fresh, t.name, id]);
      await conn.query(`UPDATE ${q(t.name)} SET id = ? WHERE id = ?`, [fresh, id]);
      moved += 1;
    }
    await conn.query(`ALTER TABLE ${q(t.name)} AUTO_INCREMENT = 1`); // = highest id + 1
  }
  for (const n of TXN_NUMBERED) {
    const date = ROOT_DATES[n.table];
    const [rows] = await conn.query(`SELECT id FROM ${q(n.table)} ORDER BY ${q(date)}, id`);
    const [[seq]] = await conn.query('SELECT prefix, pad_length FROM document_sequences WHERE code = ?', [n.code]);
    if (!seq) continue;
    await conn.query(`UPDATE ${q(n.table)} SET ${q(n.col)} = CONCAT('#', id)`); // free the numbers first
    for (const [i, { id }] of rows.entries()) {
      await conn.query(`UPDATE ${q(n.table)} SET ${q(n.col)} = ? WHERE id = ?`, [seq.prefix + String(i + 1).padStart(seq.pad_length, '0'), id]);
    }
    await conn.query('UPDATE document_sequences SET next_number = ? WHERE code = ?', [rows.length + 1, n.code]);
  }
  log(`Reporting database is now a separate system: ${dropped} old copied rows removed, ${moved} own rows given new ids, numbers start again from 1.`);
}

// Real rows that were deleted in the real database are removed from the copy too (unless a reporting user touched them).
export function buildRemoveGoneSql(liveDb, reportDb, table) {
  return [
    `DELETE r FROM ${q(reportDb)}.${q(table)} r`,
    `WHERE r.id < ${REPORT_ID_START}`,
    `AND NOT EXISTS (SELECT 1 FROM ${q(liveDb)}.${q(table)} l WHERE l.id = r.id)`,
    `AND NOT EXISTS (SELECT 1 FROM ${q(reportDb)}.report_overrides o WHERE o.table_name = ${str(table)} AND o.row_id = r.id)`,
  ].join('\n');
}

export function buildMirrorSql(liveDb, reportDb, table, columns) {
  const cols = columns.map(q).join(', ');
  return [
    `DELETE FROM ${q(reportDb)}.${q(table)}`,
    `INSERT INTO ${q(reportDb)}.${q(table)} (${cols}) SELECT ${cols} FROM ${q(liveDb)}.${q(table)}`,
  ];
}

// Base tables of a database with their copyable columns (generated columns cannot be inserted).
export async function readTables(conn, db) {
  const [tables] = await conn.query(
    "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'",
    [db],
  );
  const [cols] = await conn.query(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND (GENERATION_EXPRESSION IS NULL OR GENERATION_EXPRESSION = '')
     ORDER BY TABLE_NAME, ORDINAL_POSITION`,
    [db],
  );
  const byTable = new Map(tables.map((t) => [t.name, []]));
  for (const { t, c } of cols) byTable.get(t)?.push(c);
  return [...byTable].map(([name, columns]) => ({ name, columns, hasId: columns.includes('id') }));
}

export async function readForeignKeys(conn, db) {
  const [rows] = await conn.query(
    `SELECT TABLE_NAME AS \`table\`, COLUMN_NAME AS \`column\`, REFERENCED_TABLE_NAME AS refTable, REFERENCED_COLUMN_NAME AS refColumn
     FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL`,
    [db],
  );
  return rows;
}

function connectServer() {
  return mysql.createConnection({ ...env.db, database: env.db.database, multipleStatements: false });
}

function assertConfigured() {
  if (!env.reportDbName) throw new Error('REPORT_DB_NAME is not set in backend/.env');
  if (env.reportDbName === env.db.database) throw new Error('REPORT_DB_NAME must be different from DB_NAME');
}

// One-time (and after every migration): change-tracking table, triggers, high ids, "R-" numbers.
export async function prepareReportingDb(log = () => {}) {
  assertConfigured();
  const rep = env.reportDbName;
  const conn = await connectServer();
  try {
    await conn.query(`USE ${q(rep)}`);
    await conn.query(`
      CREATE TABLE IF NOT EXISTS report_overrides (
        table_name  VARCHAR(64)  NOT NULL,
        row_id      INT UNSIGNED NOT NULL,
        action      ENUM('update','delete') NOT NULL,
        changed_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (table_name, row_id)
      ) ENGINE=InnoDB`);

    const [old] = await conn.query(
      "SELECT TRIGGER_NAME AS name FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ? AND TRIGGER_NAME LIKE 'rpt\\_%'",
      [rep],
    );
    for (const t of old) await conn.query(`DROP TRIGGER IF EXISTS ${q(t.name)}`);

    const fks = await readForeignKeys(conn, rep);
    const mapped = mappedTables(fks);

    // First time as a separate system: the id map, then new ids / numbers for what is there.
    const [[hasMap]] = await conn.query(
      'SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?',
      [rep, MAP_TABLE],
    );
    await conn.query(`
      CREATE TABLE IF NOT EXISTS ${MAP_TABLE} (
        table_name  VARCHAR(64)  NOT NULL,
        live_id     INT UNSIGNED NOT NULL,
        rep_id      INT UNSIGNED NOT NULL,
        PRIMARY KEY (table_name, live_id),
        UNIQUE KEY uq_report_id_map_rep (table_name, rep_id)
      ) ENGINE=InnoDB`);
    if (!hasMap.n) {
      await conn.query('SET FOREIGN_KEY_CHECKS = 0');
      try {
        await convertToSeparateIds(conn, rep, fks, mapped, log);
      } finally {
        await conn.query('SET FOREIGN_KEY_CHECKS = 1');
      }
    }

    const tables = (await readTables(conn, rep)).filter((t) => t.hasId);
    let watched = 0;
    for (const t of tables) {
      // Master rows made in the copy start high, clear of the real ids; transactions count from 1.
      if (!mapped.has(t.name)) await conn.query(`ALTER TABLE ${q(t.name)} AUTO_INCREMENT = ${REPORT_ID_START}`);
      if (UNWATCHED_TABLES.includes(t.name)) continue;
      for (const sql of buildTriggerSql(t.name)) await conn.query(sql);
      watched += 1;
    }
    await alignSequences(conn, env.db.database, rep);
    log(`Reporting database "${rep}": ${watched} tables watched for changes; transactions have their own ids and numbers.`);
  } finally {
    await conn.end();
  }
}

// The copy's numbering uses the real prefixes. Master numbers (items, salesmen) never fall behind the
// real counters; transaction numbers are the copy's own and start from 1.
const TXN_CODES = TXN_NUMBERED.map((n) => str(n.code)).join(', ');
export async function alignSequences(conn, live, rep) {
  await conn.query(
    `INSERT INTO ${q(rep)}.document_sequences (code, prefix, next_number, pad_length)
     SELECT l.code, l.prefix, IF(l.code IN (${TXN_CODES}), 1, l.next_number), l.pad_length FROM ${q(live)}.document_sequences l
     ON DUPLICATE KEY UPDATE prefix = l.prefix, pad_length = l.pad_length,
       next_number = IF(l.code IN (${TXN_CODES}), ${q(rep)}.document_sequences.next_number,
                        GREATEST(${q(rep)}.document_sequences.next_number, l.next_number))`,
  );
}

// Records made in the copy - or real records whose number a reporting user changed - whose number
// the real system has since used on another record (or an old "R-" number) get the next free number,
// before the real records are copied in.
// Only master numbers: transaction numbers in the copy are its own and never clash with the real ones.
export async function renumberClashes(conn, live, rep) {
  let changed = 0;
  for (const n of NUMBERED.filter((x) => !TXN_NUMBERED.includes(x))) {
    const [rows] = await conn.query(
      `SELECT r.id, r.${q(n.col)} AS num${n.alsoCol ? `, r.${q(n.alsoCol)} AS also,
              EXISTS (SELECT 1 FROM ${q(live)}.${q(n.table)} l WHERE l.${q(n.alsoCol)} = r.${q(n.alsoCol)} AND l.id <> r.id) AS also_clash` : ''}
       FROM ${q(rep)}.${q(n.table)} r
       WHERE (r.id >= ${REPORT_ID_START}
              OR r.id IN (SELECT o.row_id FROM ${q(rep)}.report_overrides o WHERE o.table_name = ${str(n.table)}))
         AND ((r.id >= ${REPORT_ID_START} AND r.${q(n.col)} LIKE ${str(`${OLD_PREFIX}%`)})
              OR EXISTS (SELECT 1 FROM ${q(live)}.${q(n.table)} l WHERE l.${q(n.col)} = r.${q(n.col)} AND l.id <> r.id)
              ${n.alsoCol ? `OR EXISTS (SELECT 1 FROM ${q(live)}.${q(n.table)} l WHERE l.${q(n.alsoCol)} = r.${q(n.alsoCol)} AND l.id <> r.id)` : ''})
       ORDER BY r.id`,
    );
    for (const row of rows) {
      const [[seq]] = await conn.query(`SELECT prefix, next_number, pad_length FROM ${q(rep)}.document_sequences WHERE code = ?`, [n.code]);
      if (!seq) continue;
      await conn.query(`UPDATE ${q(rep)}.document_sequences SET next_number = next_number + 1 WHERE code = ?`, [n.code]);
      const fresh = seq.prefix + String(seq.next_number).padStart(seq.pad_length, '0');
      await conn.query(`UPDATE ${q(rep)}.${q(n.table)} SET ${q(n.col)} = ? WHERE id = ?`, [fresh, row.id]);
      // item_code follows the barcode when it was the barcode, or when the real system has since used it
      // (e.g. a category code RNG-0005 made in the copy and later in the real system too).
      if (n.alsoCol && (row.also === row.num || String(row.also).startsWith(OLD_PREFIX) || Number(row.also_clash))) {
        await conn.query(`UPDATE ${q(rep)}.${q(n.table)} SET ${q(n.alsoCol)} = ? WHERE id = ?`, [fresh, row.id]);
      }
      changed += 1;
    }
  }
  return changed;
}

let running = null;

// Copies the real database into the reporting one. Never throws: problems come back in `errors`.
export function syncToReporting(log = () => {}) {
  if (!running) running = runSync(log).finally(() => { running = null; });
  return running;
}

// After posting / unposting: a sync already under way may have started before the change,
// so wait for it and run a new one (callers arriving together share that new run).
export async function syncAfterChange(log = () => {}) {
  if (running) await running.catch(() => {});
  return syncToReporting(log);
}

async function runSync(log) {
  const started = Date.now();
  const result = { ok: false, tables: 0, added: 0, removed: 0, errors: [], ms: 0 };
  let conn;
  try {
    assertConfigured();
    const live = env.db.database;
    const rep = env.reportDbName;
    conn = await connectServer();

    const [[ready]] = await conn.query(
      'SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (?)',
      [rep, ['report_overrides', MAP_TABLE]],
    );
    if (ready.n < 2) throw new Error(`Reporting database "${rep}" is not set up. Run: npm run db:migrate (or npm run report:setup)`);

    const liveTables = await readTables(conn, live);
    const repTables = new Map((await readTables(conn, rep)).map((t) => [t.name, t]));
    const fks = await readForeignKeys(conn, rep);
    const mapped = mappedTables(fks);

    // Only tables and columns both databases have (the copy may be one migration behind).
    const tables = liveTables
      .filter((t) => repTables.has(t.name) && !SKIP_TABLES.includes(t.name))
      .map((t) => ({ ...t, columns: t.columns.filter((c) => repTables.get(t.name).columns.includes(c)) }));
    const mirror = tables.filter((t) => MIRROR_TABLES.includes(t.name));
    const masters = orderTables(tables.filter((t) => !MIRROR_TABLES.includes(t.name) && !mapped.has(t.name)), fks);
    const txns = orderMapped(tables.filter((t) => mapped.has(t.name) && t.hasId), fks);

    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    await conn.query('SET @report_sync = 1');

    // Master numbers first: free any number the real system now uses, so its records can come in.
    try {
      await alignSequences(conn, live, rep);
      result.renumbered = await renumberClashes(conn, live, rep);
    } catch (err) {
      result.errors.push(`numbering: ${err.message}`);
    }

    // Real activity that was not posted: clear what an older full copy brought in.
    for (const name of PRIVATE_TABLES) {
      const t = repTables.get(name);
      if (!t?.hasId) continue;
      try {
        await conn.query(`DELETE FROM ${q(rep)}.${q(name)} WHERE id < ${REPORT_ID_START}`);
      } catch (err) {
        result.errors.push(`${name}: ${err.message}`);
      }
    }

    // Master data: same ids as the real system.
    for (const t of [...mirror, ...masters]) {
      try {
        if (MIRROR_TABLES.includes(t.name)) {
          for (const sql of buildMirrorSql(live, rep, t.name, t.columns)) await conn.query(sql);
        } else if (t.hasId) {
          await conn.query(buildRemoveGoneSql(live, rep, t.name));
          const update = buildUpdateSql(live, rep, t.name, t.columns, fks);
          if (update) await conn.query(update);
          await conn.query(buildInsertNewSql(live, rep, t.name, t.columns, fks));
        } else {
          const cols = t.columns.map(q).join(', ');
          await conn.query(`INSERT IGNORE INTO ${q(rep)}.${q(t.name)} (${cols}) SELECT ${cols} FROM ${q(live)}.${q(t.name)}`);
        }
        result.tables += 1;
      } catch (err) {
        result.errors.push(`${t.name}: ${err.message}`);
      }
    }

    // Posted transactions: the copy's own ids and numbers.
    for (const t of txns) {
      try {
        await syncMappedTable(conn, live, rep, t, fks, mapped, result);
        result.tables += 1;
      } catch (err) {
        result.errors.push(`${t.name}: ${err.message}`);
      }
    }

    // Some MySQL versions forget a raised AUTO_INCREMENT on restart; raise it again (masters only).
    for (const t of masters.filter((x) => x.hasId)) {
      try {
        await conn.query(`ALTER TABLE ${q(rep)}.${q(t.name)} AUTO_INCREMENT = ${REPORT_ID_START}`);
      } catch (err) {
        result.errors.push(`${t.name} (ids): ${err.message}`);
      }
    }
    result.ok = result.errors.length === 0;
  } catch (err) {
    result.errors.push(err.message);
  } finally {
    if (conn) await conn.end().catch(() => {});
    result.ms = Date.now() - started;
  }
  log(`Reporting sync: ${result.tables} tables in ${result.ms} ms${result.errors.length ? `, ${result.errors.length} problem(s)` : ''}.`);
  for (const e of result.errors) log(`  ${e}`);
  return result;
}
