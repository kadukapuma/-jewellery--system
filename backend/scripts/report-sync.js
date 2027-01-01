// Copies the real database into the reporting database now (day end does this automatically).
//   npm run report:sync
import { syncToReporting } from '../src/services/reportSync.service.js';

const result = await syncToReporting(console.log);
process.exitCode = result.ok ? 0 : 1;
