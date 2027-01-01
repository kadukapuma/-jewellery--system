-- Silver prices are entered per gram.
SET @col_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'karats' AND COLUMN_NAME = 'metal'
);
SET @sql = IF(@col_exists = 0,
  "ALTER TABLE karats ADD COLUMN metal ENUM('gold','silver') NOT NULL DEFAULT 'gold' AFTER name",
  'SELECT 1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Reporting copies receive these rows from sync with their original IDs.
INSERT IGNORE INTO karats (name, metal, purity, sort_order)
SELECT 'SILVER 999', 'silver', 0.9990, 101 WHERE @reporting_setup IS NULL
UNION ALL
SELECT 'SILVER 925', 'silver', 0.9250, 102 WHERE @reporting_setup IS NULL;

CREATE OR REPLACE VIEW v_current_gold_prices AS
SELECT k.id AS karat_id, k.name AS karat, k.metal, gp.id AS gold_price_id,
       gp.pound_price, gp.gram_price, gp.effective_at
FROM karats k
JOIN gold_prices gp ON gp.id = (
  SELECT g2.id FROM gold_prices g2
  WHERE g2.karat_id = k.id
  ORDER BY g2.effective_at DESC, g2.id DESC
  LIMIT 1
)
WHERE k.is_active = 1;
