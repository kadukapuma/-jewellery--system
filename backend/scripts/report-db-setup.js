// Sets up the reporting database named by REPORT_DB_NAME (safe to run again at any time):
//   1. creates it from database/schema.sql if it does not exist yet (or brings it up to date with migrations),
//   2. adds change tracking, high ids for rows made there and "R-" document numbers,
//   3. copies the real data into it.
//   npm run report:setup
import fs from 'node:fs';
import { connect, ensureMigrationsTable, markApplied, migrationFiles, schemaPath } from './lib/migrations.js';
import { migrateDatabase } from './lib/migrate-runner.js';
import { prepareReportingDb, syncToReporting } from '../src/services/reportSync.service.js';

const rep = (process.env.REPORT_DB_NAME || '').trim();
const live = process.env.DB_NAME || 'jewellery_system';
if (!rep) {
  console.error('Set REPORT_DB_NAME in backend/.env first (e.g. REPORT_DB_NAME=jewellery_reporting).');
  process.exit(1);
}
if (rep === live) {
  console.error('REPORT_DB_NAME must be different from DB_NAME.');
  process.exit(1);
}

const conn = await connect();
try {
  const [[{ n }]] = await conn.query('SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ?', [rep]);
  if (n === 0) {
    const sql = fs.readFileSync(schemaPath, 'utf8').replace(/\bjewellery_system\b/g, rep);
    await conn.query('SET @reporting_setup = 1');
    await conn.query(sql);
    await conn.query(`USE \`${rep}\``);
    await ensureMigrationsTable(conn);
    await markApplied(conn, migrationFiles());
    console.log(`Created reporting database "${rep}" from ${schemaPath}`);
  }
} finally {
  await conn.end();
}

if (!(await migrateDatabase(rep))) process.exit(1);
await prepareReportingDb(console.log);
const result = await syncToReporting(console.log);
process.exitCode = result.ok ? 0 : 1;
