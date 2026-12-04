# Jewellery Management System

Node.js (Express) API + React (Vite, MUI) frontend + MySQL 8.

```
database/schema.sql   full database design (tables, seed data, views)
backend/              REST API  -> http://localhost:5000/api
frontend/             React app -> http://localhost:5173
```

## First-time setup

1. Make sure MySQL is running (WAMP: port 3306, user `root`, no password).
2. Backend:
   ```bash
   cd backend
   cp .env.example .env      # then set JWT_SECRET to a long random string
   npm install
   npm run db:init           # creates the jewellery_system database
   npm run db:seed           # creates the "admin" user (password = ADMIN_PASSWORD in .env)
   npm run dev
   ```
3. Frontend (second terminal):
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
4. Open http://localhost:5173 and log in as `admin`. You will be asked to choose a new password.

`npm run db:fresh` deletes the database and creates it again from `database/schema.sql`.

### Database updates (migrations)

Changes to an existing database live in `database/migrations/` (one `.sql` file each, named `YYYY-MM-DD-what.sql`).
The `schema_migrations` table records which ones a database has had, so each runs only once.

```bash
cd backend
npm run db:migrate                 # run every migration this database hasn't had yet
npm run db:migrate -- --status     # list applied / pending, change nothing
npm run db:migrate -- --mark-all   # record all as applied WITHOUT running them
npm run db:migrate -- --mark <file.sql>   # record one as applied without running it
```

- A new database (`db:init` / `db:fresh`) records every current migration as applied, because `schema.sql` already has them.
- A database you updated by hand before this existed: run `--mark-all` once, then use `db:migrate` from then on.
- When you change the database: add a new migration file **and** make the same change in `schema.sql`.

### Reporting database (owner's internal copy)

A second database the owner can edit freely without touching the real data. It is never the official record.

1. Set `REPORT_DB_NAME=jewellery_reporting` in `backend/.env`. It must be on the same MySQL server and use the same DB user as `DB_NAME`.
2. Run `npm run db:migrate`, then `npm run report:setup`. Setup creates the database, adds change tracking and copies the data across. It is safe to run again.
3. Set the reporting login in `backend/.env` with `REPORT_USERNAME` and `REPORT_PASSWORD`. On every server start that user is created (Admin role) or given that password, and always works in the reporting database. To change the login, edit `.env` and restart the server.
4. Optionally, on **Users**, an Admin can also tick **Works in reporting database** for other users. Don't tick it for your own Admin account: reporting users can't open Users, Roles, Settings or the Danger Zone.

How it works:
- **Only posted transactions are copied.** On **Today's Transactions**, open a module, tick transactions and click **Post to reporting** (Admin only, on the real system). Linked records go with them: a bill with the receipts that paid it and its exchange old gold, a receipt with the bill / repair it paid, a purchase with its supplier payments, a craft job with its craftsman payments. **Unpost** takes them (and the records that depend on them, e.g. a bill's receipts) back out of the reporting database; changes made to them there are lost.
- **Master data is always copied in full**: customers, suppliers, craftsmen, items (with their current stock), karats, gold prices, bank accounts, expense categories, users and roles. Activity / login logs, day closings and change requests are never copied.
- **Posting, unposting and closing a day** run the copy. Nothing ever flows back. To copy by hand, run `npm run report:sync`.
- **Rows a reporting user edits or deletes** are remembered in `report_overrides`. Later copies leave them as the user left them. Other rows keep following the real data, including later payments and stock changes.
- **The reporting database is a separate system for transactions.** A posted bill, receipt, payment, expense… gets the reporting database’s own id and number: the first bill posted is `INV-000001`, whatever its real number. Its lines, allocations and stock movements point at that copy. `report_id_map` (in the reporting database) remembers which real record each copy is, so later real changes (payments, cancel) still reach it — the copy keeps its own number, and rows a reporting user edited are left alone. Unposting and posting again gives the next number. Records a reporting user makes there take the same numbering.
- **Master data keeps the real ids** (customers, items, karats…); master rows a reporting user creates get ids from 1,000,000,000 up. **Auto-made numbers** (`INV-…`, `RCP-…`, `PUR-…`, `REP-…`, `JOB-…` …) can be changed with **Change number** next to Edit / Delete; the new number must not be used by another record, and if it is ahead of the counter, the counter moves past it.
- **Day locks and Admin approval** don't apply in the reporting database.
- **List pages show an S.No column** worked out on screen. After a delete, the numbers close up (1, 2, 3…); invoice and receipt numbers never change.
- **`npm run db:migrate`** also migrates the reporting database and renews its change tracking.

## Modules

| # | Module | Status |
|---|--------|--------|
| 1 | Login, users, roles & permissions, activity log | Done |
| 2 | Karats & daily gold price setup | Done |
| 3 | Categories & items (with barcode tags) | Done |
| 4 | Suppliers & purchases (+ supplier payments) | Done |
| 5 | Craftsmen & craft jobs (+ gold / cash account) | Done |
| 6 | Customers, sales / billing, payments & credit | Done |
| 7 | Reports (sales, profit, stock, wastage, balances) | Done |

## How permissions work

- Every user has one **role**; a role is a set of permissions (`sales.create`, `gold_prices.update`, ...).
- A user can also have **exceptions**: extra permissions (Allow) or removed ones (Block).
- The **Admin** role always has every permission.
- The API checks permissions on every request; the menu and buttons hide what a user cannot do.
- After 5 wrong passwords an account is locked for 15 minutes (changeable in the `settings` table).
