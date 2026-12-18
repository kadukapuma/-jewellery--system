-- Migration: category-wise item codes (RNG-0001, CHN-0001 ...)
-- Each category gets a short code prefix (letters and numbers) and its own running number.
-- New items left without a typed code get <prefix>-<number>. Barcodes (JW000001) are unchanged.
-- Run once: mysql -u root -p jewellery_system < database/migrations/2026-12-18-category-item-codes.sql

SET @col_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'categories' AND COLUMN_NAME = 'code_prefix'
);
SET @sql = IF(@col_exists = 0,
  'ALTER TABLE categories ADD COLUMN code_prefix VARCHAR(10) NULL UNIQUE AFTER name, ADD COLUMN next_item_no INT UNSIGNED NOT NULL DEFAULT 1 AFTER code_prefix',
  'SELECT "Column code_prefix already exists"'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
