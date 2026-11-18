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
  updatePasswordHash(accountId: string, passwordHash: string): Promise<void>;

  createSession(s: SessionRecord): Promise<void>;
  getSession(tokenHash: string): Promise<SessionRecord | null>;
  deleteSession(tokenHash: string): Promise<void>;

  upsertProfile(p: Profile): Promise<void>;
  getProfile(accountId: string): Promise<Profile | null>;

  saveMatch(m: MatchRecord): Promise<void>;
  getMatch(id: string): Promise<MatchRecord | null>;

  saveReplay(r: ReplayRecord): Promise<void>;
  getReplay(id: string): Promise<ReplayRecord | null>;

  getRanking(accountId: string, season: number): Promise<RankingRecord | null>;
  upsertRanking(r: RankingRecord): Promise<void>;
  topRankings(season: number, limit: number): Promise<LeaderboardEntry[]>;

  getSave(accountId: string): Promise<SaveRecord | null>;
  putSave(s: SaveRecord): Promise<void>;

  recordTelemetry(e: TelemetryEvent): Promise<void>;
  countTelemetry(event: string): Promise<number>;

  close(): Promise<void>;
}

/** In-memory Database for tests and local dev (no MySQL required). */
export class InMemoryDatabase implements Database {
  private accounts = new Map<string, Account>();
  private emailIndex = new Map<string, string>();
  private usernameIndex = new Map<string, string>();
  private sessions = new Map<string, SessionRecord>();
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
    // (utf8mb4_unicode_ci compares case-insensitively).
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

  async createSession(s: SessionRecord): Promise<void> {
    this.sessions.set(s.tokenHash, s);
  }

  async getSession(tokenHash: string): Promise<SessionRecord | null> {
    return this.sessions.get(tokenHash) ?? null;
  }

  async deleteSession(tokenHash: string): Promise<void> {
    this.sessions.delete(tokenHash);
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
    this.replays.set(r.id, r);
  }

  async getReplay(id: string): Promise<ReplayRecord | null> {
    return this.replays.get(id) ?? null;
  }

  async getRanking(accountId: string, season: number): Promise<RankingRecord | null> {
    return this.rankings.get(this.rankKey(accountId, season)) ?? null;
  }

  async upsertRanking(r: RankingRecord): Promise<void> {
    this.rankings.set(this.rankKey(r.accountId, r.season), r);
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

  async close(): Promise<void> {
    // nothing to release
  }
}
