-- Reporting database: the transactions an Admin posted (Today's Transactions -> Post to reporting).
-- Only these (with their lines / allocations) are copied to the reporting database.
CREATE TABLE IF NOT EXISTS report_posts (
  table_name  VARCHAR(64)  NOT NULL,              -- sales, customer_payments, expenses ...
  row_id      INT UNSIGNED NOT NULL,
  posted_by   INT UNSIGNED NOT NULL,
  posted_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (table_name, row_id)
) ENGINE=InnoDB;
