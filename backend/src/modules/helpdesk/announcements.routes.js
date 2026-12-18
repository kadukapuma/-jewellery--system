import { Router } from 'express';
import { z } from 'zod';
import { livePool } from '../../config/db.js';
import { requirePermission } from '../../middleware/auth.js';
import { getAnnouncements } from '../../services/taskManager.service.js';
import { HttpError, parseId } from '../../utils/httpError.js';

const router = Router();
router.use(requirePermission('helpdesk.view'));

router.get('/', async (req, res) => {
  const { site_id, items } = await getAnnouncements();
  const [rows] = items.length ? await livePool.query(
    'SELECT announcement_id FROM announcement_reads WHERE user_id = ? AND site = ? AND announcement_id IN (?)',
    [req.user.id, site_id, items.map(item => item.id)],
  ) : [[]];
  const read = new Set(rows.map(row => row.announcement_id));
  res.set('Cache-Control', 'private, no-store').json({
    success: true,
    data: { site_id, items: items.map(item => ({ ...item, is_read: read.has(item.id) })) },
  });
});

// Batch only the IDs the user saw, so a concurrent publication stays unread.
router.post(['/read', '/:id/read'], async (req, res) => {
  const ids = req.params.id ? [parseId(req.params.id)] : z.array(z.int().positive()).min(1).parse(req.body?.ids);
  const { site_id, items } = await getAnnouncements();
  const available = new Set(items.map(item => item.id));
  if ((req.body?.site_id !== undefined && req.body.site_id !== site_id) || ids.some(id => !available.has(id))) {
    throw new HttpError(404, 'This update is no longer available.');
  }
  await livePool.query(
    'INSERT INTO announcement_reads (user_id, site, announcement_id) VALUES ? ON DUPLICATE KEY UPDATE announcement_id = announcement_id',
    [ids.map(id => [req.user.id, site_id, id])],
  );
  res.json({ success: true });
});

export default router;
