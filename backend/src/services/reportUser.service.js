// The reporting system's login comes from backend/.env:
//   REPORT_USERNAME=admin2
//   REPORT_PASSWORD=...
// On every server start that user is created if missing (Admin role) and otherwise gets the password
// from .env, and is always set to work in the reporting database. Change the .env values and restart.
import bcrypt from 'bcryptjs';
import { livePool } from '../config/db.js';
import { env } from '../config/env.js';

export async function ensureReportingUser(log = console.log) {
  const { username, password } = env.reportUser;
  if (!env.reportDbName || !username || !password) return null;

  const [[user]] = await livePool.query('SELECT id, password_hash, use_reporting_db FROM users WHERE username = ?', [username]);
  if (!user) {
    const [[role]] = await livePool.query('SELECT id FROM roles WHERE is_super_admin = 1 ORDER BY id LIMIT 1');
    const hash = await bcrypt.hash(password, 10);
    const [r] = await livePool.query(
      `INSERT INTO users (name, username, password_hash, role_id, must_change_password, use_reporting_db)
       VALUES (?, ?, ?, ?, 0, 1)`,
      [username, username, hash, role.id],
    );
    log(`Reporting login "${username}" created.`);
    return r.insertId;
  }

  const samePassword = await bcrypt.compare(password, user.password_hash);
  if (!samePassword || !user.use_reporting_db) {
    await livePool.query(
      `UPDATE users SET use_reporting_db = 1, is_active = 1, must_change_password = 0, failed_login_count = 0, locked_until = NULL
         ${samePassword ? '' : ', password_hash = ?'}
       WHERE id = ?`,
      samePassword ? [user.id] : [await bcrypt.hash(password, 10), user.id],
    );
    log(`Reporting login "${username}" updated from .env.`);
  }
  return user.id;
}
