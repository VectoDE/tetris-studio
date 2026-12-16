-- Migration 001 (2026-11-18): replay DoS and ranked-integrity guards.
-- Apply once to databases created from an older schema.sql:
--   mysql -u <admin> -p tetris < src/server/migrations/001-replay-unique-ranked-guards.sql
-- Fresh databases created from the current schema.sql already contain these
-- changes and must NOT run this script.
USE tetris;

-- 1) One replay per (match, account). Keep the lowest id of any duplicates
--    before adding the unique key, otherwise the ALTER fails.
DELETE r1 FROM replays r1
  JOIN replays r2
    ON r1.match_id = r2.match_id
   AND r1.account_id = r2.account_id
   AND r1.id > r2.id;
ALTER TABLE replays
  ADD UNIQUE KEY uq_replays_match_account (match_id, account_id);

-- 2) Ranked results only change ELO when they pass the eligibility rules;
--    the flag lets the server count rated games per pair and time window.
ALTER TABLE matches
  ADD COLUMN rated TINYINT(1) NOT NULL DEFAULT 0 AFTER winner_id,
  ADD KEY idx_matches_rated_ended (rated, ended_at);

-- 3) Server-recorded input log fingerprint per player (replay cross-check).
ALTER TABLE match_players
  ADD COLUMN input_digest CHAR(64) NULL AFTER placement,
  ADD KEY idx_mp_account (account_id);
