-- Reporting database: users ticked here are connected to the reporting copy (REPORT_DB_NAME)
-- when they log in. There they can edit and delete without touching the real data.
ALTER TABLE users
  ADD COLUMN use_reporting_db TINYINT(1) NOT NULL DEFAULT 0 AFTER must_change_password;
