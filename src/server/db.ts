import { DEFAULT_RATING } from "../competitive/elo";

/**
 * Persistence layer contract. MySQL is the single source of truth in production;
 * this interface lets the game services depend on an abstraction so they can be
 * unit-tested against the in-memory implementation below and run against MySQL
 * in integration/production.
 */

export interface Account {
  id: string;
  email: string;
  username: string;
  passwordHash: string;
  createdAt: number;
  /**
   * Device-token generation (missing = 0). Raised by "sign out everywhere" and
   * by a password change; device tokens carry it, so older ones stop counting.
   */
  deviceGeneration?: number;
  /**
   * When the owner confirmed the e-mail address (epoch ms). Null or missing:
   * not confirmed, so no login (fail-closed). Unconfirmed accounts are deleted
   * 24 h after registration (see accountTokens.ts).
   */
  emailVerifiedAt?: number | null;
  /** Language of the account e-mails ("en", "de"); null or missing: from the request. */
  locale?: string | null;
}

export type AccountTokenPurpose = "verify" | "reset";

/**
 * One-time token for e-mail confirmation or password reset. Only the SHA-256
 * hash of the token is stored; the token itself exists only in the e-mail.
 */
export interface AccountTokenRecord {
  tokenHash: string;
  accountId: string;
  purpose: AccountTokenPurpose;
  createdAt: number;
  expiresAt: number;
}

export interface Profile {
  accountId: string;
  displayName: string;
  country: string | null;
  avatar: string | null;
  level: number;
  xp: number;
}

export interface MatchRecord {
  id: string;
  mode: string;
  seed: number;
  startedAt: number;
  endedAt: number;
  winnerId: string | null;
  playerIds: string[];
  /** True if this (ranked) result changed ELO ratings. */
  rated?: boolean;
  /**
   * SHA-256 (hex) of each player's server-recorded input log, keyed by account
   * id. Lets the replay endpoint prove a submitted replay is the one played.
   */
  inputDigests?: Record<string, string>;
}

export interface ReplayRecord {
  id: string;
  matchId: string;
  accountId: string;
  /** Compact input log (frame + action), serialized. */
  inputLog: string;
  seed: number;
}

export interface RankingRecord {
  accountId: string;
  season: number;
  rating: number;
  wins: number;
  losses: number;
}

export interface LeaderboardEntry {
  accountId: string;
  displayName: string;
  rating: number;
  wins: number;
  losses: number;
}

export interface SaveRecord {
  accountId: string;
  /** Serialized PlayerSave blob (cloud save). */
  data: string;
  updatedAt: number;
}

/**
 * A login session. Only the SHA-256 hash of the bearer token is stored, so a
 * database leak does not hand out usable tokens.
 */
export interface SessionRecord {
  tokenHash: string;
  accountId: string;
  createdAt: number;
  expiresAt: number;
}

export interface TelemetryEvent {
  accountId: string | null;
  event: string;
  payload: string | null;
  createdAt: number;
}

export interface Database {
  createAccount(a: Account): Promise<void>;
  getAccountByEmail(email: string): Promise<Account | null>;
  getAccountById(id: string): Promise<Account | null>;
  /** Re-hash with current parameters after a good login (same password, device tokens stay valid). */
  updatePasswordHash(accountId: string, passwordHash: string): Promise<void>;
  /** New password (change or reset): stores the hash and raises the device-token generation. */
  setPassword(accountId: string, passwordHash: string): Promise<void>;
  /** Raise the device-token generation: every device token issued so far stops counting. */
  revokeDeviceTokens(accountId: string): Promise<void>;
  /** Mark the e-mail as confirmed (keeps an earlier time); returns false if the account no longer exists. */
  markEmailVerified(accountId: string, at: number): Promise<boolean>;
  /** Delete accounts whose e-mail is still unconfirmed and that were created before `before`; returns how many. */
  purgeUnverifiedAccounts(before: number): Promise<number>;

  /** Store a one-time token after deleting the account's earlier tokens of the same purpose. */
  replaceAccountToken(t: AccountTokenRecord): Promise<void>;
  /**
   * Use a token up: deletes it and returns its account id if it existed, had
   * this purpose and had not expired at `now`. Of concurrent calls with the
   * same token at most one gets the account id.
   */
  consumeAccountToken(tokenHash: string, purpose: AccountTokenPurpose, now: number): Promise<string | null>;
  /** Delete the one-time tokens of an account (of one purpose, or all). */
  deleteAccountTokens(accountId: string, purpose?: AccountTokenPurpose): Promise<void>;
  /** Delete tokens that expired at or before `now`; returns how many. */
  purgeExpiredAccountTokens(now: number): Promise<number>;

  createSession(s: SessionRecord): Promise<void>;
  getSession(tokenHash: string): Promise<SessionRecord | null>;
  /** Delete one session; returns the number of rows removed (0 or 1). */
  deleteSession(tokenHash: string): Promise<number>;
  /** Revoke every session of an account; returns the removed token hashes. */
  deleteSessionsForAccount(accountId: string): Promise<string[]>;
  /** Keep only the `keep` newest sessions of an account; returns the removed token hashes. */
  trimSessions(accountId: string, keep: number): Promise<string[]>;
  /** Delete all sessions that expired at or before `now`; returns how many were removed. */
  purgeExpiredSessions(now: number): Promise<number>;

  upsertProfile(p: Profile): Promise<void>;
  getProfile(accountId: string): Promise<Profile | null>;

  saveMatch(m: MatchRecord): Promise<void>;
  getMatch(id: string): Promise<MatchRecord | null>;

  /** Throws if the account already has a replay for this match (UNIQUE match_id, account_id). */
  saveReplay(r: ReplayRecord): Promise<void>;
  getReplay(id: string): Promise<ReplayRecord | null>;
  getReplayFor(matchId: string, accountId: string): Promise<ReplayRecord | null>;

  getRanking(accountId: string, season: number): Promise<RankingRecord | null>;
  upsertRanking(r: RankingRecord): Promise<void>;
  /**
   * Read-modify-write several rankings atomically (MySQL: one transaction with
   * row locks). Missing rows start at the default rating. `update` receives the
   * records in the order of `accountIds` and returns the records to persist.
   */
  updateRankings(
    season: number,
    accountIds: string[],
    update: (current: RankingRecord[]) => RankingRecord[],
  ): Promise<RankingRecord[]>;
  /** Rated matches both accounts took part in that ended at or after `since`. */
  countRatedMatchesBetween(a: string, b: string, since: number): Promise<number>;
  topRankings(season: number, limit: number): Promise<LeaderboardEntry[]>;

  getSave(accountId: string): Promise<SaveRecord | null>;
  putSave(s: SaveRecord): Promise<void>;

  recordTelemetry(e: TelemetryEvent): Promise<void>;
  countTelemetry(event: string): Promise<number>;
  /** Delete telemetry events created before `before` (epoch ms); returns how many were removed. */
  purgeTelemetry(before: number): Promise<number>;

  close(): Promise<void>;
}

/** In-memory Database for tests and local dev (no MySQL required). */
export class InMemoryDatabase implements Database {
  private accounts = new Map<string, Account>();
  private emailIndex = new Map<string, string>();
  private usernameIndex = new Map<string, string>();
  private sessions = new Map<string, SessionRecord>();
  private accountTokens = new Map<string, AccountTokenRecord>();
  private profiles = new Map<string, Profile>();
  private matches = new Map<string, MatchRecord>();
  private replays = new Map<string, ReplayRecord>();
  private rankings = new Map<string, RankingRecord>();
  private saves = new Map<string, SaveRecord>();
  private telemetry: TelemetryEvent[] = [];

  private rankKey(accountId: string, season: number): string {
    return `${season}:${accountId}`;
  }

  async createAccount(a: Account): Promise<void> {
    // Mirrors the UNIQUE keys on accounts.email / accounts.username in MySQL
    // (username: utf8mb4_unicode_ci; email: utf8mb4_bin on the already
    // normalised, lower-case address, so lower-casing here matches it).
    if (this.emailIndex.has(a.email.toLowerCase())) {
      throw new Error("email already registered");
    }
    if (this.usernameIndex.has(a.username.toLowerCase())) {
      throw new Error("username already registered");
    }
    this.accounts.set(a.id, a);
    this.emailIndex.set(a.email.toLowerCase(), a.id);
    this.usernameIndex.set(a.username.toLowerCase(), a.id);
  }

  async getAccountByEmail(email: string): Promise<Account | null> {
    const id = this.emailIndex.get(email.toLowerCase());
    return id ? this.accounts.get(id) ?? null : null;
  }

  async getAccountById(id: string): Promise<Account | null> {
    return this.accounts.get(id) ?? null;
  }

  async updatePasswordHash(accountId: string, passwordHash: string): Promise<void> {
    const a = this.accounts.get(accountId);
    if (a) this.accounts.set(accountId, { ...a, passwordHash });
  }

  async setPassword(accountId: string, passwordHash: string): Promise<void> {
    const a = this.accounts.get(accountId);
    if (a) this.accounts.set(accountId, { ...a, passwordHash, deviceGeneration: (a.deviceGeneration ?? 0) + 1 });
  }

  async revokeDeviceTokens(accountId: string): Promise<void> {
    const a = this.accounts.get(accountId);
    if (a) this.accounts.set(accountId, { ...a, deviceGeneration: (a.deviceGeneration ?? 0) + 1 });
  }

  async markEmailVerified(accountId: string, at: number): Promise<boolean> {
    const a = this.accounts.get(accountId);
    if (!a) return false;
    if (a.emailVerifiedAt == null) this.accounts.set(accountId, { ...a, emailVerifiedAt: at });
    return true;
  }

  async purgeUnverifiedAccounts(before: number): Promise<number> {
    let n = 0;
    for (const a of [...this.accounts.values()]) {
      if (a.emailVerifiedAt == null && a.createdAt < before) {
        // Mirrors ON DELETE CASCADE in MySQL.
        this.accounts.delete(a.id);
        this.emailIndex.delete(a.email.toLowerCase());
        this.usernameIndex.delete(a.username.toLowerCase());
        this.profiles.delete(a.id);
        await this.deleteSessionsForAccount(a.id);
        await this.deleteAccountTokens(a.id);
        this.saves.delete(a.id);
        n++;
      }
    }
    return n;
  }

  async replaceAccountToken(t: AccountTokenRecord): Promise<void> {
    if (!this.accounts.has(t.accountId)) throw new Error("unknown account"); // FK in MySQL
    for (const [h, x] of this.accountTokens) {
      if (x.accountId === t.accountId && x.purpose === t.purpose) this.accountTokens.delete(h);
    }
    this.accountTokens.set(t.tokenHash, t);
  }

  async consumeAccountToken(tokenHash: string, purpose: AccountTokenPurpose, now: number): Promise<string | null> {
    const t = this.accountTokens.get(tokenHash);
    if (!t || t.purpose !== purpose) return null;
    this.accountTokens.delete(tokenHash);
    return t.expiresAt > now ? t.accountId : null;
  }

  async deleteAccountTokens(accountId: string, purpose?: AccountTokenPurpose): Promise<void> {
    for (const [h, x] of this.accountTokens) {
      if (x.accountId === accountId && (purpose === undefined || x.purpose === purpose)) this.accountTokens.delete(h);
    }
  }

  async purgeExpiredAccountTokens(now: number): Promise<number> {
    let n = 0;
    for (const [h, x] of this.accountTokens) {
      if (x.expiresAt <= now) {
        this.accountTokens.delete(h);
        n++;
      }
    }
    return n;
  }

  /** Test helper: number of stored one-time tokens. */
  countAccountTokens(): number {
    return this.accountTokens.size;
  }

  async createSession(s: SessionRecord): Promise<void> {
    this.sessions.set(s.tokenHash, s);
  }

  async getSession(tokenHash: string): Promise<SessionRecord | null> {
    return this.sessions.get(tokenHash) ?? null;
  }

  async deleteSession(tokenHash: string): Promise<number> {
    return this.sessions.delete(tokenHash) ? 1 : 0;
  }

  async deleteSessionsForAccount(accountId: string): Promise<string[]> {
    const removed = [...this.sessions.values()].filter((s) => s.accountId === accountId).map((s) => s.tokenHash);
    for (const h of removed) this.sessions.delete(h);
    return removed;
  }

  async trimSessions(accountId: string, keep: number): Promise<string[]> {
    const mine = [...this.sessions.values()]
      .filter((s) => s.accountId === accountId)
      .sort((a, b) => b.createdAt - a.createdAt);
    const removed = mine.slice(Math.max(0, keep)).map((s) => s.tokenHash);
    for (const h of removed) this.sessions.delete(h);
    return removed;
  }

  async purgeExpiredSessions(now: number): Promise<number> {
    let n = 0;
    for (const [h, s] of this.sessions) {
      if (s.expiresAt <= now) {
        this.sessions.delete(h);
        n++;
      }
    }
    return n;
  }

  async upsertProfile(p: Profile): Promise<void> {
    this.profiles.set(p.accountId, p);
  }

  async getProfile(accountId: string): Promise<Profile | null> {
    return this.profiles.get(accountId) ?? null;
  }

  async saveMatch(m: MatchRecord): Promise<void> {
    this.matches.set(m.id, m);
  }

  async getMatch(id: string): Promise<MatchRecord | null> {
    return this.matches.get(id) ?? null;
  }

  async saveReplay(r: ReplayRecord): Promise<void> {
    // Mirrors UNIQUE KEY uq_replays_match_account in MySQL.
    if (this.replays.has(r.id) || [...this.replays.values()].some((x) => x.matchId === r.matchId && x.accountId === r.accountId)) {
      throw new Error("duplicate replay");
    }
    this.replays.set(r.id, r);
  }

  async getReplay(id: string): Promise<ReplayRecord | null> {
    return this.replays.get(id) ?? null;
  }

  async getReplayFor(matchId: string, accountId: string): Promise<ReplayRecord | null> {
    return [...this.replays.values()].find((r) => r.matchId === matchId && r.accountId === accountId) ?? null;
  }

  async getRanking(accountId: string, season: number): Promise<RankingRecord | null> {
    return this.rankings.get(this.rankKey(accountId, season)) ?? null;
  }

  async upsertRanking(r: RankingRecord): Promise<void> {
    this.rankings.set(this.rankKey(r.accountId, r.season), r);
  }

  async updateRankings(
    season: number,
    accountIds: string[],
    update: (current: RankingRecord[]) => RankingRecord[],
  ): Promise<RankingRecord[]> {
    // Single-threaded and no await between read and write: already atomic.
    const current = accountIds.map(
      (accountId) =>
        this.rankings.get(this.rankKey(accountId, season)) ?? { accountId, season, rating: DEFAULT_RATING, wins: 0, losses: 0 },
    );
    const next = update(current.map((r) => ({ ...r })));
    for (const r of next) this.rankings.set(this.rankKey(r.accountId, r.season), r);
    return next;
  }

  async countRatedMatchesBetween(a: string, b: string, since: number): Promise<number> {
    let n = 0;
    for (const m of this.matches.values()) {
      if (m.rated && m.endedAt >= since && m.playerIds.includes(a) && m.playerIds.includes(b)) n++;
    }
    return n;
  }

  async topRankings(season: number, limit: number): Promise<LeaderboardEntry[]> {
    return [...this.rankings.values()]
      .filter((r) => r.season === season)
      .sort((a, b) => b.rating - a.rating)
      .slice(0, limit)
      .map((r) => ({
        accountId: r.accountId,
        displayName: this.profiles.get(r.accountId)?.displayName ?? r.accountId,
        rating: r.rating,
        wins: r.wins,
        losses: r.losses,
      }));
  }

  async getSave(accountId: string): Promise<SaveRecord | null> {
    return this.saves.get(accountId) ?? null;
  }

  async putSave(s: SaveRecord): Promise<void> {
    this.saves.set(s.accountId, s);
  }

  async recordTelemetry(e: TelemetryEvent): Promise<void> {
    this.telemetry.push(e);
  }

  async countTelemetry(event: string): Promise<number> {
    return this.telemetry.filter((t) => t.event === event).length;
  }

  async purgeTelemetry(before: number): Promise<number> {
    const kept = this.telemetry.filter((t) => t.createdAt >= before);
    const removed = this.telemetry.length - kept.length;
    this.telemetry = kept;
    return removed;
  }

  async close(): Promise<void> {
    // nothing to release
  }
}
