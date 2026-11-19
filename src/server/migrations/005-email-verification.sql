-- Migration 005 (2026-11-19): e-mail confirmation and password reset (issue #18).
-- Apply after 004 to databases created from an older schema.sql:
--   mysql -u <admin> -p tetris < src/server/migrations/005-email-verification.sql
-- Idempotent: every step checks first, so running it again (or on a database
-- created from the current schema.sql) changes nothing.
USE tetris;

-- 1. accounts.email_verified_at. Accounts that exist before this migration
--    could never confirm their address; they are taken over as confirmed
--    (their created_at), in the same run that adds the column, so a second
--    run never confirms accounts registered after the migration.
SET @have_col := (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'accounts' AND column_name = 'email_verified_at'
);
SET @ddl := IF(@have_col = 0,
  'ALTER TABLE accounts ADD COLUMN email_verified_at BIGINT NULL AFTER created_at',
  'DO 0');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
SET @dml := IF(@have_col = 0,
  'UPDATE accounts SET email_verified_at = created_at WHERE email_verified_at IS NULL',
  'DO 0');
PREPARE stmt FROM @dml;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 2. Index for the hourly purge of unconfirmed accounts.
SET @have_idx := (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'accounts' AND index_name = 'idx_accounts_unverified'
);
SET @ddl := IF(@have_idx = 0,
  'ALTER TABLE accounts ADD INDEX idx_accounts_unverified (email_verified_at, created_at)',
  'DO 0');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 3. One-time tokens (same definition as in schema.sql).
CREATE TABLE IF NOT EXISTS account_tokens (
  token_hash CHAR(64)                NOT NULL,
  account_id CHAR(36)                NOT NULL,
  purpose    ENUM('verify', 'reset') NOT NULL,
  created_at BIGINT                  NOT NULL,
  expires_at BIGINT                  NOT NULL,
  PRIMARY KEY (token_hash),
  KEY idx_account_tokens_account (account_id, purpose),
  KEY idx_account_tokens_expires (expires_at),
  CONSTRAINT fk_account_tokens_account FOREIGN KEY (account_id)
    REFERENCES accounts (id) ON DELETE CASCADE
) ENGINE=InnoDB;
