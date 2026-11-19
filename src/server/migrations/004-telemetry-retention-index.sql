-- Migration 004 (2026-11-19): index for the telemetry retention purge.
-- Apply once, after 003, to databases created from an older schema.sql:
--   mysql -u <admin> -p tetris < src/server/migrations/004-telemetry-retention-index.sql
-- Fresh databases created from the current schema.sql already contain this
-- index; running the script again is harmless (it checks first).
USE tetris;

-- The gateway deletes telemetry older than 90 days every hour
-- (TELEMETRY_RETENTION_MS in src/server/telemetryService.ts). Without an index
-- on created_at every purge would scan the whole table.
SET @have_idx := (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'telemetry' AND index_name = 'idx_telemetry_created'
);
SET @ddl := IF(@have_idx = 0,
  'ALTER TABLE telemetry ADD INDEX idx_telemetry_created (created_at)',
  'DO 0');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
