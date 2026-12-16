import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import { DEFAULT_RATING } from "../../src/competitive/elo";
import type {
  Account,
  AccountTokenPurpose,
  AccountTokenRecord,
  Database,
  LeaderboardEntry,
  MatchRecord,
  Profile,
  RankingRecord,
  ReplayRecord,
  SaveRecord,
  SessionRecord,
  TelemetryEvent,
} from "../../src/server/db";

/**
 * MySQL-backed implementation of the {@link Database} contract used in
 * production. Mirrors {@link InMemoryDatabase} so services are storage-agnostic.
 * Run `src/server/schema.sql` once to provision the tables.
 */
export class MysqlDatabase implements Database {
  private constructor(private pool: Pool) {}

  static fromUrl(url: string): MysqlDatabase {
    // Objects/arrays in parameters are never expanded into SQL fragments
    // (mysql2 would otherwise turn {"a":1} into `a` = 1).
    return new MysqlDatabase(mysql.createPool({ uri: url, stringifyObjects: true, waitForConnections: true, connectionLimit: 10 }));
  }

  static fromConfig(cfg: { host: string; port: number; user: string; password: string; database: string }): MysqlDatabase {
    return new MysqlDatabase(
      mysql.createPool({ ...cfg, waitForConnections: true, connectionLimit: 10, namedPlaceholders: false, stringifyObjects: true }),
    );
  }

  async createAccount(a: Account): Promise<void> {
    await this.pool.execute(
      "INSERT INTO accounts (id, email, username, password_hash, created_at, email_verified_at, locale) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [a.id, a.email, a.username, a.passwordHash, a.createdAt, a.emailVerifiedAt ?? null, a.locale ?? null],
    );
  }

  async getAccountByEmail(email: string): Promise<Account | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      "SELECT * FROM accounts WHERE email = ? LIMIT 1",
      [email],
    );
    return rows.length ? this.rowToAccount(rows[0]) : null;
  }

  async getAccountById(id: string): Promise<Account | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      "SELECT * FROM accounts WHERE id = ? LIMIT 1",
      [id],
    );
    return rows.length ? this.rowToAccount(rows[0]) : null;
  }

  async updatePasswordHash(accountId: string, passwordHash: string): Promise<void> {
    await this.pool.execute("UPDATE accounts SET password_hash = ? WHERE id = ?", [passwordHash, accountId]);
  }

  async setPassword(accountId: string, passwordHash: string): Promise<void> {
    await this.pool.execute(
      "UPDATE accounts SET password_hash = ?, device_generation = device_generation + 1 WHERE id = ?",
      [passwordHash, accountId],
    );
  }

  async revokeDeviceTokens(accountId: string): Promise<void> {
    await this.pool.execute("UPDATE accounts SET device_generation = device_generation + 1 WHERE id = ?", [accountId]);
  }

  async markEmailVerified(accountId: string, at: number): Promise<boolean> {
    const [res] = await this.pool.execute<ResultSetHeader>(
      "UPDATE accounts SET email_verified_at = ? WHERE id = ? AND email_verified_at IS NULL",
      [at, accountId],
    );
    if (res.affectedRows > 0) return true;
    // Already confirmed earlier, or the account is gone.
    const [rows] = await this.pool.execute<RowDataPacket[]>("SELECT 1 FROM accounts WHERE id = ? LIMIT 1", [accountId]);
    return rows.length > 0;
  }

  /** Batched like purgeTelemetry; ON DELETE CASCADE removes profile, sessions, tokens and saves. */
  async purgeUnverifiedAccounts(before: number): Promise<number> {
    const BATCH = 1000;
    let removed = 0;
    for (let round = 0; round < 100; round++) {
      const [res] = await this.pool.execute<ResultSetHeader>(
        `DELETE FROM accounts WHERE email_verified_at IS NULL AND created_at < ? ORDER BY created_at LIMIT ${BATCH}`,
        [before],
      );
      removed += res.affectedRows;
      if (res.affectedRows < BATCH) break;
    }
    return removed;
  }

  async replaceAccountToken(t: AccountTokenRecord): Promise<void> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute("DELETE FROM account_tokens WHERE account_id = ? AND purpose = ?", [t.accountId, t.purpose]);
      await conn.execute(
        "INSERT INTO account_tokens (token_hash, account_id, purpose, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
        [t.tokenHash, t.accountId, t.purpose, t.createdAt, t.expiresAt],
      );
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }

  async consumeAccountToken(tokenHash: string, purpose: AccountTokenPurpose, now: number): Promise<string | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      "SELECT account_id, expires_at FROM account_tokens WHERE token_hash = ? AND purpose = ? LIMIT 1",
      [tokenHash, purpose],
    );
    if (!rows.length) return null;
    // Only the request whose DELETE removes the row may use the token.
    const [res] = await this.pool.execute<ResultSetHeader>(
      "DELETE FROM account_tokens WHERE token_hash = ? AND purpose = ?",
      [tokenHash, purpose],
    );
    if (res.affectedRows !== 1) return null;
    return Number(rows[0].expires_at) > now ? String(rows[0].account_id) : null;
  }

  async deleteAccountTokens(accountId: string, purpose?: AccountTokenPurpose): Promise<void> {
    if (purpose === undefined) {
      await this.pool.execute("DELETE FROM account_tokens WHERE account_id = ?", [accountId]);
    } else {
      await this.pool.execute("DELETE FROM account_tokens WHERE account_id = ? AND purpose = ?", [accountId, purpose]);
    }
  }

  async purgeExpiredAccountTokens(now: number): Promise<number> {
    const [res] = await this.pool.execute<ResultSetHeader>("DELETE FROM account_tokens WHERE expires_at <= ?", [now]);
    return res.affectedRows;
  }

  async createSession(s: SessionRecord): Promise<void> {
    await this.pool.execute(
      "INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
      [s.tokenHash, s.accountId, s.createdAt, s.expiresAt],
    );
  }

  async getSession(tokenHash: string): Promise<SessionRecord | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      "SELECT token_hash, account_id, created_at, expires_at FROM sessions WHERE token_hash = ? LIMIT 1",
      [tokenHash],
    );
    if (!rows.length) return null;
    const r = rows[0];
    return {
      tokenHash: r.token_hash,
      accountId: r.account_id,
      createdAt: Number(r.created_at),
      expiresAt: Number(r.expires_at),
    };
  }

  async deleteSession(tokenHash: string): Promise<number> {
    const [res] = await this.pool.execute<ResultSetHeader>("DELETE FROM sessions WHERE token_hash = ?", [tokenHash]);
    return res.affectedRows;
  }

  private async deleteSessionHashes(hashes: string[]): Promise<void> {
    if (!hashes.length) return;
    await this.pool.execute(`DELETE FROM sessions WHERE token_hash IN (${hashes.map(() => "?").join(", ")})`, hashes);
  }

  async deleteSessionsForAccount(accountId: string): Promise<string[]> {
    const [rows] = await this.pool.execute<RowDataPacket[]>("SELECT token_hash FROM sessions WHERE account_id = ?", [accountId]);
    const hashes = rows.map((r) => String(r.token_hash));
    await this.pool.execute("DELETE FROM sessions WHERE account_id = ?", [accountId]);
    return hashes;
  }

  async trimSessions(accountId: string, keep: number): Promise<string[]> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      "SELECT token_hash FROM sessions WHERE account_id = ? ORDER BY created_at DESC, token_hash",
      [accountId],
    );
    const removed = rows.slice(Math.max(0, keep)).map((r) => String(r.token_hash));
    await this.deleteSessionHashes(removed);
    return removed;
  }

  async purgeExpiredSessions(now: number): Promise<number> {
    const [res] = await this.pool.execute<ResultSetHeader>("DELETE FROM sessions WHERE expires_at <= ?", [now]);
    return res.affectedRows;
  }

  async upsertProfile(p: Profile): Promise<void> {
    await this.pool.execute(
      `INSERT INTO profiles (account_id, display_name, country, avatar, level, xp)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE display_name=VALUES(display_name), country=VALUES(country),
         avatar=VALUES(avatar), level=VALUES(level), xp=VALUES(xp)`,
      [p.accountId, p.displayName, p.country, p.avatar, p.level, p.xp],
    );
  }

  async getProfile(accountId: string): Promise<Profile | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      "SELECT * FROM profiles WHERE account_id = ? LIMIT 1",
      [accountId],
    );
    if (!rows.length) return null;
    const r = rows[0];
    return {
      accountId: r.account_id,
      displayName: r.display_name,
      country: r.country,
      avatar: r.avatar,
      level: r.level,
      xp: r.xp,
    };
  }

  async saveMatch(m: MatchRecord): Promise<void> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute(
        "INSERT INTO matches (id, mode, seed, started_at, ended_at, winner_id, rated) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [m.id, m.mode, m.seed, m.startedAt, m.endedAt, m.winnerId, m.rated ? 1 : 0],
      );
      for (let i = 0; i < m.playerIds.length; i++) {
        const id = m.playerIds[i];
        await conn.execute(
          "INSERT INTO match_players (match_id, account_id, placement, input_digest) VALUES (?, ?, ?, ?)",
          [m.id, id, i + 1, m.inputDigests?.[id] ?? null],
        );
      }
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }

  async getMatch(id: string): Promise<MatchRecord | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>("SELECT * FROM matches WHERE id = ? LIMIT 1", [id]);
    if (!rows.length) return null;
    const [players] = await this.pool.execute<RowDataPacket[]>(
      "SELECT account_id, input_digest FROM match_players WHERE match_id = ? ORDER BY placement",
      [id],
    );
    const r = rows[0];
    const inputDigests: Record<string, string> = {};
    for (const p of players) if (p.input_digest) inputDigests[p.account_id] = String(p.input_digest);
    return {
      id: r.id,
      mode: r.mode,
      seed: Number(r.seed),
      startedAt: Number(r.started_at),
      endedAt: Number(r.ended_at),
      winnerId: r.winner_id,
      playerIds: players.map((p) => p.account_id),
      rated: Boolean(r.rated),
      inputDigests,
    };
  }

  async saveReplay(r: ReplayRecord): Promise<void> {
    await this.pool.execute(
      "INSERT INTO replays (id, match_id, account_id, seed, input_log) VALUES (?, ?, ?, ?, ?)",
      [r.id, r.matchId, r.accountId, r.seed, r.inputLog],
    );
  }

  async getReplay(id: string): Promise<ReplayRecord | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>("SELECT * FROM replays WHERE id = ? LIMIT 1", [id]);
    if (!rows.length) return null;
    const r = rows[0];
    return { id: r.id, matchId: r.match_id, accountId: r.account_id, seed: Number(r.seed), inputLog: r.input_log };
  }

  async getReplayFor(matchId: string, accountId: string): Promise<ReplayRecord | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      "SELECT * FROM replays WHERE match_id = ? AND account_id = ? LIMIT 1",
      [matchId, accountId],
    );
    if (!rows.length) return null;
    const r = rows[0];
    return { id: r.id, matchId: r.match_id, accountId: r.account_id, seed: Number(r.seed), inputLog: r.input_log };
  }

  async getRanking(accountId: string, season: number): Promise<RankingRecord | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      "SELECT * FROM rankings WHERE account_id = ? AND season = ? LIMIT 1",
      [accountId, season],
    );
    if (!rows.length) return null;
    const r = rows[0];
    return { accountId: r.account_id, season: r.season, rating: r.rating, wins: r.wins, losses: r.losses };
  }

  async upsertRanking(r: RankingRecord): Promise<void> {
    await this.pool.execute(
      `INSERT INTO rankings (account_id, season, rating, wins, losses)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE rating=VALUES(rating), wins=VALUES(wins), losses=VALUES(losses)`,
      [r.accountId, r.season, r.rating, r.wins, r.losses],
    );
  }

  async updateRankings(
    season: number,
    accountIds: string[],
    update: (current: RankingRecord[]) => RankingRecord[],
  ): Promise<RankingRecord[]> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      // Create missing rows, then lock all of them in a fixed order (no deadlocks
      // between two concurrent results of the same pair).
      const ordered = [...new Set(accountIds)].sort();
      for (const id of ordered) {
        await conn.execute("INSERT IGNORE INTO rankings (account_id, season, rating, wins, losses) VALUES (?, ?, ?, 0, 0)", [
          id,
          season,
          DEFAULT_RATING,
        ]);
      }
      const byId = new Map<string, RankingRecord>();
      for (const id of ordered) {
        const [rows] = await conn.execute<RowDataPacket[]>(
          "SELECT account_id, season, rating, wins, losses FROM rankings WHERE account_id = ? AND season = ? FOR UPDATE",
          [id, season],
        );
        const r = rows[0];
        byId.set(id, r
          ? { accountId: r.account_id, season: r.season, rating: r.rating, wins: r.wins, losses: r.losses }
          : { accountId: id, season, rating: DEFAULT_RATING, wins: 0, losses: 0 });
      }
      const next = update(accountIds.map((id) => ({ ...(byId.get(id) as RankingRecord) })));
      for (const r of next) {
        await conn.execute("UPDATE rankings SET rating = ?, wins = ?, losses = ? WHERE account_id = ? AND season = ?", [
          r.rating,
          r.wins,
          r.losses,
          r.accountId,
          r.season,
        ]);
      }
      await conn.commit();
      return next;
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }

  async countRatedMatchesBetween(a: string, b: string, since: number): Promise<number> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM matches m
       JOIN match_players pa ON pa.match_id = m.id AND pa.account_id = ?
       JOIN match_players pb ON pb.match_id = m.id AND pb.account_id = ?
       WHERE m.rated = 1 AND m.ended_at >= ?`,
      [a, b, since],
    );
    return Number(rows[0]?.n ?? 0);
  }

  async topRankings(season: number, limit: number): Promise<LeaderboardEntry[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT r.account_id, r.rating, r.wins, r.losses, COALESCE(p.display_name, r.account_id) AS display_name
       FROM rankings r LEFT JOIN profiles p ON p.account_id = r.account_id
       WHERE r.season = ? ORDER BY r.rating DESC LIMIT ?`,
      // LIMIT cannot be a prepared-statement parameter reliably; clamp and inline via query().
      [season, Math.max(1, Math.min(1000, Math.trunc(limit)))],
    );
    return rows.map((r) => ({
      accountId: r.account_id,
      displayName: r.display_name,
      rating: r.rating,
      wins: r.wins,
      losses: r.losses,
    }));
  }

  async getSave(accountId: string): Promise<SaveRecord | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      "SELECT * FROM saves WHERE account_id = ? LIMIT 1",
      [accountId],
    );
    if (!rows.length) return null;
    const r = rows[0];
    return { accountId: r.account_id, data: r.data, updatedAt: Number(r.updated_at) };
  }

  async putSave(s: SaveRecord): Promise<void> {
    await this.pool.execute(
      `INSERT INTO saves (account_id, data, updated_at) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE data=VALUES(data), updated_at=VALUES(updated_at)`,
      [s.accountId, s.data, s.updatedAt],
    );
  }

  async recordTelemetry(e: TelemetryEvent): Promise<void> {
    await this.pool.execute(
      "INSERT INTO telemetry (account_id, event, payload, created_at) VALUES (?, ?, ?, ?)",
      [e.accountId, e.event, e.payload, e.createdAt],
    );
  }

  async countTelemetry(event: string): Promise<number> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      "SELECT COUNT(*) AS n FROM telemetry WHERE event = ?",
      [event],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /**
   * Deletes in batches (index idx_telemetry_created) so one purge never holds
   * long row locks; a bounded number of rounds per call, the next hourly run
   * picks up the rest.
   */
  async purgeTelemetry(before: number): Promise<number> {
    const BATCH = 5000;
    let removed = 0;
    for (let round = 0; round < 200; round++) {
      const [res] = await this.pool.execute<ResultSetHeader>(
        `DELETE FROM telemetry WHERE created_at < ? ORDER BY id LIMIT ${BATCH}`,
        [before],
      );
      removed += res.affectedRows;
      if (res.affectedRows < BATCH) break;
    }
    return removed;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  private rowToAccount(r: RowDataPacket): Account {
    return {
      id: r.id,
      email: r.email,
      username: r.username,
      passwordHash: r.password_hash,
      createdAt: Number(r.created_at),
      deviceGeneration: Number(r.device_generation ?? 0),
      emailVerifiedAt: r.email_verified_at == null ? null : Number(r.email_verified_at),
      locale: r.locale ?? null,
    };
  }
}
