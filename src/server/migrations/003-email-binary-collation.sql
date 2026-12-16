-- Migration 003 (2026-11-19): compare account e-mails byte for byte.
-- Apply once, after 002, to databases created from an older schema.sql:
--   mysql -u <admin> -p tetris < src/server/migrations/003-email-binary-collation.sql
-- Fresh databases created from the current schema.sql already use this
-- collation; running the script again is harmless.
USE tetris;

-- utf8mb4_unicode_ci ignores accents and some invisible characters, so many
-- spellings found the same account while the per-account login limits counted
-- each spelling separately. accountService stores e-mails normalised (NFKC,
-- lower case), so a binary comparison is exact. Addresses that were unique
-- under the old collation stay unique under the binary one.
-- Rows written before e-mails were normalised: lower-case them first, so they
-- are still found (no clash possible, the old collation already treated case
-- variants as equal).
UPDATE accounts SET email = LOWER(TRIM(email));
ALTER TABLE accounts
  MODIFY email VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL;
