import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { env } from './config/env.js';
import {
  authenticate, blockInReporting, requireAdmin, requirePasswordChanged, useReportingDb, viewOnlyInReporting,
} from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import authRoutes from './modules/auth/auth.routes.js';
import usersRoutes from './modules/users/users.routes.js';
import rolesRoutes from './modules/roles/roles.routes.js';
import permissionsRoutes from './modules/permissions/permissions.routes.js';
import activityRoutes from './modules/activity/activity.routes.js';
import dashboardRoutes from './modules/dashboard/dashboard.routes.js';
import karatsRoutes from './modules/karats/karats.routes.js';
import goldPricesRoutes from './modules/gold-prices/gold-prices.routes.js';
import categoriesRoutes from './modules/categories/categories.routes.js';
import itemsRoutes from './modules/items/items.routes.js';
import tagsRoutes from './modules/tags/tags.routes.js';
import settingsRoutes from './modules/settings/settings.routes.js';
import suppliersRoutes from './modules/suppliers/suppliers.routes.js';
import purchasesRoutes from './modules/purchases/purchases.routes.js';
import supplierPaymentsRoutes from './modules/supplier-payments/supplier-payments.routes.js';
import craftsmenRoutes from './modules/craftsmen/craftsmen.routes.js';
import craftJobsRoutes from './modules/craft-jobs/craft-jobs.routes.js';
import craftsmanPaymentsRoutes from './modules/craftsman-payments/craftsman-payments.routes.js';
import customersRoutes from './modules/customers/customers.routes.js';
import salesmenRoutes from './modules/salesmen/salesmen.routes.js';
import salesRoutes from './modules/sales/sales.routes.js';
import customerPaymentsRoutes from './modules/customer-payments/customer-payments.routes.js';
import salesReturnsRoutes from './modules/sales-returns/sales-returns.routes.js';
import purchaseReturnsRoutes from './modules/purchase-returns/purchase-returns.routes.js';
import reportsRoutes from './modules/reports/reports.routes.js';
import financeRoutes from './modules/finance/finance.routes.js';
import bankAccountsRoutes from './modules/bank-accounts/bank-accounts.routes.js';
import expensesRoutes from './modules/expenses/expenses.routes.js';
import dayEndRoutes from './modules/day-end/day-end.routes.js';
import todayRoutes from './modules/today/today.routes.js';
import repairsRoutes from './modules/repairs/repairs.routes.js';
import advanceOrdersRoutes from './modules/advance-orders/advance-orders.routes.js';
import oldGoldRoutes from './modules/old-gold/old-gold.routes.js';
import helpdeskRoutes from './modules/helpdesk/helpdesk.routes.js';
import announcementRoutes from './modules/helpdesk/announcements.routes.js';
import assistantRoutes from './modules/assistant/assistant.routes.js';
import dangerZoneRoutes, { myRequestsRouter } from './modules/danger-zone/danger-zone.routes.js';
import reportingRoutes from './modules/reporting/reporting.routes.js';
import postingRoutes from './modules/reporting/posting.routes.js';

const app = express();

app.set('trust proxy', 'loopback');
app.use(cors({ origin: env.corsOrigin }));
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (req, res) => res.json({ ok: true }));

app.use('/api/auth', authRoutes);

// Everything below needs a logged-in user who has finished any forced password change.
// Reporting users are switched to the reporting database here (see useReportingDb).
const secured = [authenticate, requirePasswordChanged, useReportingDb];
// Real users / roles: reporting users may only look.
const liveOnly = [...secured, viewOnlyInReporting];
app.use('/api/users', liveOnly, usersRoutes);
app.use('/api/roles', liveOnly, rolesRoutes);
app.use('/api/permissions', liveOnly, permissionsRoutes);
app.use('/api/activity', secured, activityRoutes);
app.use('/api/dashboard', secured, dashboardRoutes);
app.use('/api/karats', secured, karatsRoutes);
app.use('/api/gold-prices', secured, goldPricesRoutes);
app.use('/api/categories', secured, categoriesRoutes);
app.use('/api/items', secured, itemsRoutes);
app.use('/api/tags', secured, tagsRoutes);
app.use('/api/settings', liveOnly, settingsRoutes);
app.use('/api/suppliers', secured, suppliersRoutes);
app.use('/api/purchases', secured, purchasesRoutes);
app.use('/api/supplier-payments', secured, supplierPaymentsRoutes);
app.use('/api/craftsmen', secured, craftsmenRoutes);
app.use('/api/craft-jobs', secured, craftJobsRoutes);
app.use('/api/craftsman-payments', secured, craftsmanPaymentsRoutes);
app.use('/api/customers', secured, customersRoutes);
app.use('/api/salesmen', secured, salesmenRoutes);
app.use('/api/sales', secured, salesRoutes);
app.use('/api/customer-payments', secured, customerPaymentsRoutes);
app.use('/api/sales-returns', secured, salesReturnsRoutes);
app.use('/api/purchase-returns', secured, purchaseReturnsRoutes);
app.use('/api/reports', secured, reportsRoutes);
app.use('/api/finance', secured, financeRoutes);
app.use('/api/bank-accounts', secured, bankAccountsRoutes);
app.use('/api/expenses', secured, expensesRoutes);
app.use('/api/day-end', secured, dayEndRoutes);
app.use('/api/today', secured, todayRoutes);
app.use('/api/repairs', secured, repairsRoutes);
app.use('/api/advance-orders', secured, advanceOrdersRoutes);
app.use('/api/old-gold', secured, oldGoldRoutes);
app.use('/api/helpdesk', secured, helpdeskRoutes);
app.use('/api/v1/help-desk/announcements', secured, announcementRoutes);
app.use('/api/assistant', secured, assistantRoutes);
app.use('/api/danger-zone', secured, requireAdmin, dangerZoneRoutes);
app.use('/api/change-requests', secured, myRequestsRouter);
// Admin only, on the real system: choose which transactions go to the reporting database.
app.use('/api/reporting-posts', secured, blockInReporting, requireAdmin, postingRoutes);
app.use('/api/reporting', secured, reportingRoutes);

// On the server, the API also serves the built React app (frontend/dist), so one Node app runs everything.
// Any non-API page (e.g. /finance after a refresh) gets index.html and React Router takes over.
const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/dist');
if (fs.existsSync(webRoot)) {
  app.use(express.static(webRoot));
  app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(webRoot, 'index.html')));
}

app.use((req, res) => res.status(404).json({ message: 'Not found' }));
app.use(errorHandler);

export default app;
