import { Router } from 'express';
import { z } from 'zod';
import { isReportingDb, livePool, pool } from '../../config/db.js';
import { env } from '../../config/env.js';
import { HttpError } from '../../utils/httpError.js';
import { dbToday } from '../../utils/dayLock.js';
import { MODULES, findModule, moduleRows, postedIds, summarize } from './today.service.js';

const router = Router();

const has = (req, code) => req.user.is_super_admin || req.user.permissionSet.has(code);
const querySchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

async function resolveDate(req) {
  const q = querySchema.parse(req.query);
  return q.date || dbToday(pool);
}

// Admin on the real system, with a reporting database set up: may post rows to it.
const canPost = (req) => !!env.reportDbName && req.user.is_super_admin && !isReportingDb();

// Count and total per module the user may see.
router.get('/', async (req, res) => {
  const date = await resolveDate(req);
  const allowed = MODULES.filter((m) => has(req, m.perm));
  if (!allowed.length) throw new HttpError(403, 'You do not have permission to view any transactions');
  const modules = await Promise.all(allowed.map(async (m) => summarize(m, await moduleRows(pool, m, date))));
  res.json({ date, modules });
});

// The transactions of one module. For an Admin, each row says whether it is posted to reporting.
router.get('/:key', async (req, res) => {
  const mod = findModule(req.params.key);
  if (!mod) throw new HttpError(404, 'Unknown module');
  if (!has(req, mod.perm)) throw new HttpError(403, 'You do not have permission to view these transactions');
  const date = await resolveDate(req);
  let rows = await moduleRows(pool, mod, date);
  const can_post = canPost(req);
  if (can_post) {
    const posted = await postedIds(livePool, mod, rows.map((r) => r.id));
    rows = rows.map((r) => ({ ...r, posted: posted.has(r.id) }));
  }
  res.json({ date, module: summarize(mod, rows), rows, can_post });
});

export default router;
