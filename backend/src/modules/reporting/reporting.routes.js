// Reporting database only: one-click delete and full edit of bills, receipts, payments, vouchers...
// See services/reportEdit.service.js for how it reuses the modules' own create / cancel / delete.
import { Router } from 'express';
import { isReportingDb } from '../../config/db.js';
import { HttpError } from '../../utils/httpError.js';
import { RECORD_TYPES, deleteRecord, replaceRecord } from '../../services/reportEdit.service.js';

const router = Router();

// Only users working on the reporting database; the real system keeps cancel with a reason.
router.use((req, res, next) => {
  if (!isReportingDb()) throw new HttpError(403, 'You do not have permission to do this');
  next();
});

// Which record types can be deleted / fully edited here.
router.get('/record-types', (req, res) => {
  res.json(Object.fromEntries(Object.entries(RECORD_TYPES).map(([k, t]) => [k, { editable: t.editable }])));
});

router.delete('/records/:type/:id', async (req, res) => {
  await deleteRecord(req.params.type, req.params.id, req);
  res.status(204).end();
});

router.put('/records/:type/:id', async (req, res) => {
  res.json(await replaceRecord(req.params.type, req.params.id, req.body, req));
});

export default router;
