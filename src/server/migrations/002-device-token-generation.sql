-- Migration 002 (2026-11-18): device-token generation per account.
-- Apply once, after 001, to databases created from an older schema.sql:
--   mysql -u <admin> -p tetris < src/server/migrations/002-device-token-generation.sql
-- Fresh databases created from the current schema.sql already contain this
-- column and must NOT run this script.
USE tetris;

-- Raised by "sign out everywhere" and password changes. Device tokens of the
-- login limits carry the generation they were issued for, so raising it
-- invalidates every device token of the account at once.
ALTER TABLE accounts
  ADD COLUMN device_generation INT UNSIGNED NOT NULL DEFAULT 0 AFTER password_hash;
