// Brings an existing database up to date by running the files in database/migrations/ that it hasn't had yet.
// Each applied file is recorded in the schema_migrations table, so it never runs twice.
//   npm run db:migrate                   -> run every pending migration, oldest first
//   npm run db:migrate -- --status       -> list applied and pending migrations, change nothing
//   npm run db:migrate -- --mark-all     -> record every migration as applied WITHOUT running it
//                                           (for a database already brought up to date by hand)
//   npm run db:migrate -- --mark <file>  -> record one migration as applied without running it
// With REPORT_DB_NAME set, pending migrations also run on the reporting database.
import {
  appliedMigrations, connect, dbName, ensureMigrationsTable, markApplied, migrationFiles,
} from './lib/migrations.js';
import { migrateDatabase } from './lib/migrate-runner.js';
import { prepareReportingDb } from '../src/services/reportSync.service.js';

const reportDb = (process.env.REPORT_DB_NAME || '').trim();

async function databaseExists(name) {
  const c = await connect();
  try {
    const [[{ n }]] = await c.query('SELECT COUNT(*) AS n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [name]);
    return n > 0;
  } finally {
    await c.end();
  }
}

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);

let conn;
try {
  conn = await connect({ database: dbName });
} catch (err) {
  console.error(`Could not connect to database "${dbName}": ${err.message}`);
  console.error('If it does not exist yet, run "npm run db:init" first.');
  process.exit(1);
}

try {
  await ensureMigrationsTable(conn);
  const files = migrationFiles();
  const applied = await appliedMigrations(conn);
  const pending = files.filter((f) => !applied.has(f));

  if (has('--status')) {
    for (const f of files) {
      const at = applied.get(f);
      console.log(`${at ? 'applied' : 'PENDING'}  ${f}${at ? `  (${new Date(at).toLocaleString()})` : ''}`);
    }
    for (const name of applied.keys()) {
      if (!files.includes(name)) console.log(`applied  ${name}  (file no longer in database/migrations)`);
    }
    console.log(`\n${pending.length} pending of ${files.length}.`);
  } else if (has('--mark-all')) {
    await markApplied(conn, pending);
    console.log(pending.length
      ? `Recorded ${pending.length} migration(s) as applied without running them:\n  ${pending.join('\n  ')}`
      : 'Nothing to mark: every migration is already recorded.');
  } else if (has('--mark')) {
    const name = args[args.indexOf('--mark') + 1];
    if (!name || !files.includes(name)) {
      console.error(`Give a file name from database/migrations, e.g. --mark ${files[files.length - 1] || '2026-01-01-example.sql'}`);
      process.exitCode = 1;
    } else {
      await markApplied(conn, [name]);
      console.log(`Recorded ${name} as applied without running it.`);
    }
  } else {
    await conn.end();
    conn = null;
    if (!(await migrateDatabase(dbName))) process.exit(1);
    // The reporting database (if any) gets the same migrations, then its change tracking is renewed
    // so new tables are watched too.
    if (reportDb && !(await databaseExists(reportDb))) {
      console.log(`Reporting database "${reportDb}" does not exist yet. Create it with: npm run report:setup`);
    } else if (reportDb) {
      if (!(await migrateDatabase(reportDb))) process.exit(1);
      await prepareReportingDb(console.log);
    }
  }
} finally {
  if (conn) await conn.end();
}
