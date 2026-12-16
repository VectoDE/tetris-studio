-- Migration 006 (2026-11-19): language of the account e-mails (issue #18).
-- Apply after 005 to databases created from an older schema.sql:
--   mysql -u <admin> -p tetris < src/server/migrations/006-account-locale.sql
-- Idempotent: the column is only added when it is missing, so running it
-- again (or on a database created from the current schema.sql) changes
-- nothing. Existing accounts keep NULL: their e-mails follow the
-- Accept-Language header of the request, as before.
USE tetris;

SET @have_col := (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'accounts' AND column_name = 'locale'
);
SET @ddl := IF(@have_col = 0,
  'ALTER TABLE accounts ADD COLUMN locale VARCHAR(8) NULL AFTER email_verified_at',
  'DO 0');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
