CREATE TABLE IF NOT EXISTS announcement_reads (
  user_id INT UNSIGNED NOT NULL,
  site BIGINT UNSIGNED NOT NULL,
  announcement_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (user_id, site, announcement_id),
  CONSTRAINT fk_announcement_reader FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
