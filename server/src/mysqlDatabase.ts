import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import type {
  Account,
  Database,
  LeaderboardEntry,
  MatchRecord,
  Profile,
  RankingRecord,
  ReplayRecord,
  SaveRecord,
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
    return new MysqlDatabase(mysql.createPool(url));
  }

  static fromConfig(cfg: { host: string; port: number; user: string; password: string; database: string }): MysqlDatabase {
    return new MysqlDatabase(
      mysql.createPool({ ...cfg, waitForConnections: true, connectionLimit: 10, namedPlaceholders: false }),
    );
  }

  async createAccount(a: Account): Promise<void> {
    await this.pool.execute(
      "INSERT INTO accounts (id, email, username, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
      [a.id, a.email, a.username, a.passwordHash, a.createdAt],
    );
  }

  async getAccountByEmail(email: string): Promise<Account | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      "SELECT * FROM accounts WHERE email = ? LIMIT 1",
      [email],
    );
    return rows.length ? this.rowToAccount(rows[0]) : null;
  }

  async getAccountById(id: string): Promise<Account | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      "SELECT * FROM accounts WHERE id = ? LIMIT 1",
      [id],
    );
    return rows.length ? this.rowToAccount(rows[0]) : null;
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
    const [rows] = await this.pool.query<RowDataPacket[]>(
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
        "INSERT INTO matches (id, mode, seed, started_at, ended_at, winner_id) VALUES (?, ?, ?, ?, ?, ?)",
        [m.id, m.mode, m.seed, m.startedAt, m.endedAt, m.winnerId],
      );
      for (let i = 0; i < m.playerIds.length; i++) {
        await conn.execute(
          "INSERT INTO match_players (match_id, account_id, placement) VALUES (?, ?, ?)",
          [m.id, m.playerIds[i], i + 1],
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
    const [rows] = await this.pool.query<RowDataPacket[]>("SELECT * FROM matches WHERE id = ? LIMIT 1", [id]);
    if (!rows.length) return null;
    const [players] = await this.pool.query<RowDataPacket[]>(
      "SELECT account_id FROM match_players WHERE match_id = ? ORDER BY placement",
      [id],
    );
    const r = rows[0];
    return {
      id: r.id,
      mode: r.mode,
      seed: Number(r.seed),
      startedAt: Number(r.started_at),
      endedAt: Number(r.ended_at),
      winnerId: r.winner_id,
      playerIds: players.map((p) => p.account_id),
    };
  }

  async saveReplay(r: ReplayRecord): Promise<void> {
    await this.pool.execute(
      "INSERT INTO replays (id, match_id, account_id, seed, input_log) VALUES (?, ?, ?, ?, ?)",
      [r.id, r.matchId, r.accountId, r.seed, r.inputLog],
    );
  }

  async getReplay(id: string): Promise<ReplayRecord | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>("SELECT * FROM replays WHERE id = ? LIMIT 1", [id]);
    if (!rows.length) return null;
    const r = rows[0];
    return { id: r.id, matchId: r.match_id, accountId: r.account_id, seed: Number(r.seed), inputLog: r.input_log };
  }

  async getRanking(accountId: string, season: number): Promise<RankingRecord | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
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

  async topRankings(season: number, limit: number): Promise<LeaderboardEntry[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT r.account_id, r.rating, r.wins, r.losses, COALESCE(p.display_name, r.account_id) AS display_name
       FROM rankings r LEFT JOIN profiles p ON p.account_id = r.account_id
       WHERE r.season = ? ORDER BY r.rating DESC LIMIT ?`,
      [season, limit],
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
    const [rows] = await this.pool.query<RowDataPacket[]>(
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
    const [rows] = await this.pool.query<RowDataPacket[]>(
      "SELECT COUNT(*) AS n FROM telemetry WHERE event = ?",
      [event],
    );
    return Number(rows[0]?.n ?? 0);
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
    };
  }
}
