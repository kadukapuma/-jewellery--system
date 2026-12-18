// Runs the migrations a database has not had yet. Shared by db-migrate.js and report-db-setup.js.
import fs from 'node:fs';
import path from 'node:path';
import {
  appliedMigrations, connect, ensureMigrationsTable, markApplied, migrationFiles, migrationsDir, splitSql,
} from './migrations.js';

// Returns true when the database is up to date, false when a migration failed (the reason is printed).
export async function migrateDatabase(name) {
  let conn;
  try {
    conn = await connect({ database: name });
  } catch (err) {
    console.error(`Could not connect to database "${name}": ${err.message}`);
    console.error('If it does not exist yet, run "npm run db:init" first.');
    return false;
  }
  try {
    if (name === process.env.REPORT_DB_NAME?.trim()) await conn.query('SET @reporting_setup = 1');
    await ensureMigrationsTable(conn);
    const files = migrationFiles();
    const applied = await appliedMigrations(conn);
    const pending = files.filter((f) => !applied.has(f));
    if (!pending.length) {
      console.log(`Database "${name}" is up to date (${files.length} migration(s) applied).`);
      return true;
    }
    for (const file of pending) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      const statements = splitSql(sql);
      process.stdout.write(`[${name}] Running ${file} (${statements.length} statements)… `);
      for (const [n, statement] of statements.entries()) {
        try {
          await conn.query(statement);
        } catch (err) {
          console.log('FAILED');
          console.error(`\nStatement ${n + 1} of ${file} failed: ${err.message}\n\n${statement}\n`);
          console.error('Stopped here. Earlier statements of this file may already have run (MySQL cannot undo table changes).');
          console.error(`Fix the problem, then run "npm run db:migrate" again — or if the change is already in place,`);
          console.error(`record it with: npm run db:migrate -- --mark ${file}`);
          return false;
        }
      }
      await markApplied(conn, [file]);
      console.log('done');
    }
    console.log(`\nApplied ${pending.length} migration(s). Database "${name}" is up to date.`);
    return true;
  } finally {
    await conn.end();
  }
}
