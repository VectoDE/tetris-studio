-- Tetris Studio — MySQL 8 schema (InnoDB, utf8mb4).
-- Single source of truth for accounts, profiles, matches, replays, rankings.
-- Redis (separate) is used only for ephemeral realtime/cache state.
--
-- This file provisions a fresh database. Existing databases are upgraded with
-- the numbered scripts in ./migrations (applied in order, once each).

CREATE DATABASE IF NOT EXISTS tetris
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE tetris;

CREATE TABLE IF NOT EXISTS accounts (
  id           CHAR(36)     NOT NULL,
  -- Stored normalised (NFKC, lower case) by accountService and compared byte
  -- for byte: the database default utf8mb4_unicode_ci would treat look-alikes
  -- such as "ci@" and "cí@" as one address while the per-account login limits
  -- keep them apart (migration 003).
  email        VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  username     VARCHAR(32)  NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  -- Raised by "sign out everywhere" and password changes; device tokens of
  -- the login limits carry it (src/server/loginGuard.ts).
  device_generation INT UNSIGNED NOT NULL DEFAULT 0,
  created_at   BIGINT       NOT NULL,
  -- Set when the owner opens the confirmation link. NULL: no login, and the
  -- account is deleted 24 h after created_at. 0: account from before
  -- confirmation existed (migration 005). The gateway always inserts NULL
  -- explicitly for a new account; the default only covers older writers.
  email_verified_at BIGINT  NULL DEFAULT 0,
  -- Language of the account e-mails ("en", "de"), taken at registration.
  locale            VARCHAR(8) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_accounts_email (email),
  UNIQUE KEY uq_accounts_username (username),
  KEY idx_accounts_unverified (email_verified_at, created_at)
) ENGINE=InnoDB;

-- One-time tokens for e-mail confirmation and password reset. Only the
-- SHA-256 of the token is stored; one active token per account and purpose.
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

CREATE TABLE IF NOT EXISTS profiles (
  account_id   CHAR(36)     NOT NULL,
  display_name VARCHAR(32)  NOT NULL,
  country      CHAR(2)      NULL,
  avatar       VARCHAR(128) NULL,
  level        INT          NOT NULL DEFAULT 1,
  xp           INT          NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id),
  CONSTRAINT fk_profiles_account FOREIGN KEY (account_id)
    REFERENCES accounts (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Login sessions. Only the SHA-256 hash of the bearer token is stored.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash CHAR(64)     NOT NULL,
  account_id CHAR(36)     NOT NULL,
  created_at BIGINT       NOT NULL,
  expires_at BIGINT       NOT NULL,
  PRIMARY KEY (token_hash),
  KEY idx_sessions_account (account_id),
  KEY idx_sessions_expires (expires_at),
  CONSTRAINT fk_sessions_account FOREIGN KEY (account_id)
    REFERENCES accounts (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS matches (
  id         CHAR(36) NOT NULL,
  mode       VARCHAR(32) NOT NULL,
  seed       BIGINT   NOT NULL,
  started_at BIGINT   NOT NULL,
  ended_at   BIGINT   NOT NULL,
  winner_id  CHAR(36) NULL,
  -- 1 if this ranked result changed ELO (see rankingService.rankedEligibility).
  rated      TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY idx_matches_mode (mode),
  KEY idx_matches_rated_ended (rated, ended_at),
  CONSTRAINT fk_matches_winner FOREIGN KEY (winner_id)
    REFERENCES accounts (id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS match_players (
  match_id   CHAR(36) NOT NULL,
  account_id CHAR(36) NOT NULL,
  placement  INT      NOT NULL,
  -- SHA-256 of the input log the gateway applied for this player.
  input_digest CHAR(64) NULL,
  PRIMARY KEY (match_id, account_id),
  KEY idx_mp_account (account_id),
  CONSTRAINT fk_mp_match FOREIGN KEY (match_id)
    REFERENCES matches (id) ON DELETE CASCADE,
  CONSTRAINT fk_mp_account FOREIGN KEY (account_id)
    REFERENCES accounts (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS replays (
  id         CHAR(36) NOT NULL,
  match_id   CHAR(36) NOT NULL,
  account_id CHAR(36) NOT NULL,
  seed       BIGINT   NOT NULL,
  input_log  LONGTEXT NOT NULL,
  PRIMARY KEY (id),
  -- At most one replay per player and match (bounds re-simulation work).
  UNIQUE KEY uq_replays_match_account (match_id, account_id),
  KEY idx_replays_match (match_id),
  CONSTRAINT fk_replays_match FOREIGN KEY (match_id)
    REFERENCES matches (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS rankings (
  account_id CHAR(36) NOT NULL,
  season     INT      NOT NULL,
  rating     INT      NOT NULL DEFAULT 1000,
  wins       INT      NOT NULL DEFAULT 0,
  losses     INT      NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, season),
  KEY idx_rankings_season_rating (season, rating DESC),
  CONSTRAINT fk_rankings_account FOREIGN KEY (account_id)
    REFERENCES accounts (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS achievements (
  account_id CHAR(36)    NOT NULL,
  code       VARCHAR(64) NOT NULL,
  unlocked_at BIGINT     NOT NULL,
  PRIMARY KEY (account_id, code),
  CONSTRAINT fk_ach_account FOREIGN KEY (account_id)
    REFERENCES accounts (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS cosmetics (
  account_id CHAR(36)    NOT NULL,
  item_code  VARCHAR(64) NOT NULL,
  equipped   TINYINT(1)  NOT NULL DEFAULT 0,
  acquired_at BIGINT     NOT NULL,
  PRIMARY KEY (account_id, item_code),
  CONSTRAINT fk_cos_account FOREIGN KEY (account_id)
    REFERENCES accounts (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS telemetry (
  id         BIGINT AUTO_INCREMENT,
  account_id CHAR(36) NULL,
  event      VARCHAR(64) NOT NULL,
  payload    JSON NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (id),
  KEY idx_telemetry_event (event),
  KEY idx_telemetry_created (created_at)
) ENGINE=InnoDB;

-- Cloud save: one synced blob per account (last-write-wins by updated_at).
CREATE TABLE IF NOT EXISTS saves (
  account_id CHAR(36)   NOT NULL,
  data       LONGTEXT   NOT NULL,
  updated_at BIGINT     NOT NULL,
  PRIMARY KEY (account_id),
  CONSTRAINT fk_save_account FOREIGN KEY (account_id)
    REFERENCES accounts (id) ON DELETE CASCADE
) ENGINE=InnoDB;
