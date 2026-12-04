// Reporting database: a one-way copy of the real database for the owner's internal analysis.
//
// - Day end (and `npm run report:sync`) copies the real data into REPORT_DB_NAME. Nothing flows back.
// - Users ticked "Works in reporting database" work on the copy and may edit / delete anything there.
// - Triggers in the copy record every row such a user changed or deleted in `report_overrides`;
//   the next sync leaves those rows exactly as the user left them.
// - Rows created in the copy get ids from REPORT_ID_START up. Their numbers (INV-..., RCP-...) continue
//   the real sequence; if the real system later uses the same number, the copy's record is given the
//   next free number at the following sync (renumberClashes).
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
  { code: 'OGR', table: 'old_gold_receipts', col: 'receipt_no' },
  { code: 'SM', table: 'salesmen', col: 'code' },
  { code: 'ITEM', table: 'items', col: 'barcode', alsoCol: 'item_code' },
];
// Older copies used an "R-" prefix for their own numbers; those are given plain numbers.
const OLD_PREFIX = 'R-';

// Always copied over completely from the real database (logins and permissions live there).
export const MIRROR_TABLES = ['roles', 'permissions', 'role_permissions', 'users', 'user_permissions', 'settings'];
// Never copied: the copy keeps its own numbering and migration record.
export const SKIP_TABLES = ['document_sequences', 'schema_migrations', 'report_overrides'];
// Not watched by triggers: logs are only ever added to, so a sync never overwrites anything there.
const UNWATCHED_TABLES = [...MIRROR_TABLES, ...SKIP_TABLES, 'audit_logs', 'login_logs'];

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

// Conditions shared by the update and insert below: skip rows a reporting user changed or deleted,
// and rows whose parent is no longer in the copy (e.g. lines of a bill deleted there).
function keepConditions(reportDb, table, columns, fks) {
  return [
    `NOT EXISTS (SELECT 1 FROM ${q(reportDb)}.report_overrides o WHERE o.table_name = ${str(table)} AND o.row_id = l.id)`,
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
    `WHERE ${keepConditions(reportDb, table, columns, fks).join('\nAND ')}`,
  ].join('\n');
}

// Real rows not in the copy yet are added. IGNORE: a unique clash with an edited row skips the new row.
export function buildInsertNewSql(liveDb, reportDb, table, columns, fks) {
  return [
    `INSERT IGNORE INTO ${q(reportDb)}.${q(table)} (${columns.map(q).join(', ')})`,
    `SELECT ${columns.map((c) => `l.${q(c)}`).join(', ')} FROM ${q(liveDb)}.${q(table)} l`,
    `WHERE NOT EXISTS (SELECT 1 FROM ${q(reportDb)}.${q(table)} x WHERE x.id = l.id)`,
    `AND ${keepConditions(reportDb, table, columns, fks).join('\nAND ')}`,
  ].join('\n');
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

    const tables = (await readTables(conn, rep)).filter((t) => t.hasId);
    let watched = 0;
    for (const t of tables) {
      await conn.query(`ALTER TABLE ${q(t.name)} AUTO_INCREMENT = ${REPORT_ID_START}`);
      if (UNWATCHED_TABLES.includes(t.name)) continue;
      for (const sql of buildTriggerSql(t.name)) await conn.query(sql);
      watched += 1;
    }
    await alignSequences(conn, env.db.database, rep);
    log(`Reporting database "${rep}": ${watched} tables watched for changes, new ids start at ${REPORT_ID_START}.`);
  } finally {
    await conn.end();
  }
}

// The copy's numbering uses the real prefixes and never falls behind the real counters.
export async function alignSequences(conn, live, rep) {
  await conn.query(
    `INSERT INTO ${q(rep)}.document_sequences (code, prefix, next_number, pad_length)
     SELECT l.code, l.prefix, l.next_number, l.pad_length FROM ${q(live)}.document_sequences l
     ON DUPLICATE KEY UPDATE prefix = l.prefix, pad_length = l.pad_length,
       next_number = GREATEST(${q(rep)}.document_sequences.next_number, l.next_number)`,
  );
}

// Records made in the copy - or real records whose number a reporting user changed - whose number
// the real system has since used on another record (or an old "R-" number) get the next free number,
// before the real records are copied in.
export async function renumberClashes(conn, live, rep) {
  let changed = 0;
  for (const n of NUMBERED) {
    const [rows] = await conn.query(
      `SELECT r.id, r.${q(n.col)} AS num${n.alsoCol ? `, r.${q(n.alsoCol)} AS also` : ''}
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
      // item_code follows the barcode when it was the barcode (or clashes too).
      if (n.alsoCol && (row.also === row.num || String(row.also).startsWith(OLD_PREFIX))) {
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

async function runSync(log) {
  const started = Date.now();
  const result = { ok: false, tables: 0, errors: [], ms: 0 };
  let conn;
  try {
    assertConfigured();
    const live = env.db.database;
    const rep = env.reportDbName;
    conn = await connectServer();

    const [[ready]] = await conn.query(
      "SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'report_overrides'",
      [rep],
    );
    if (!ready.n) throw new Error(`Reporting database "${rep}" is not set up. Run: npm run report:setup`);

    const liveTables = await readTables(conn, live);
    const repTables = new Map((await readTables(conn, rep)).map((t) => [t.name, t]));
    const fks = await readForeignKeys(conn, rep);

    // Only tables and columns both databases have (the copy may be one migration behind).
    const tables = liveTables
      .filter((t) => repTables.has(t.name) && !SKIP_TABLES.includes(t.name))
      .map((t) => ({ ...t, columns: t.columns.filter((c) => repTables.get(t.name).columns.includes(c)) }));
    const mirror = tables.filter((t) => MIRROR_TABLES.includes(t.name));
    const rest = orderTables(tables.filter((t) => !MIRROR_TABLES.includes(t.name)), fks);

    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    await conn.query('SET @report_sync = 1');

    // Numbers first: free any number the real system now uses, so its records can come in.
    try {
      await alignSequences(conn, live, rep);
      result.renumbered = await renumberClashes(conn, live, rep);
    } catch (err) {
      result.errors.push(`numbering: ${err.message}`);
    }

    for (const t of [...mirror, ...rest]) {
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

    // Some MySQL versions forget a raised AUTO_INCREMENT on restart; raise it again.
    for (const t of rest.filter((x) => x.hasId)) {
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
