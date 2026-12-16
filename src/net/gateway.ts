import { Matchmaker } from "../competitive/matchmaking";
import { FRAME_MS } from "../replay/replay";
import { MatchRoom, type GarbageSent } from "./match";
import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type QueueKind,
  type ServerMessage,
} from "./protocol";

/** Emitted when a match concludes, so the runtime can persist results. */
export interface MatchResult {
  matchId: string;
  kind: QueueKind;
  seed: number;
  startedAt: number;
  endedAt: number;
  winnerId: string | null;
  /** Account ids of all participants. */
  playerIds: string[];
  /** Inputs the server applied per player, canonical `frame:action,...` form. */
  inputLogs: Record<string, string>;
  /** Number of applied inputs per player (minimum-activity rule for ranked). */
  inputCounts: Record<string, number>;
}

/** What a session token resolves to. A bare string is treated as the account id. */
export interface AuthIdentity {
  accountId: string;
  /** Opaque session id (the token hash), used to drop sockets on logout. */
  sessionId?: string;
  /** Session expiry (epoch ms); the socket is closed once it passes. */
  expiresAt?: number;
}

export interface Socket {
  readonly id: string;
  send(msg: ServerMessage): void;
  close(): void;
}

interface Conn {
  socket: Socket;
  /** Account id once the hello handshake authenticated the session token. */
  accountId: string | null;
  sessionId: string | null;
  expiresAt: number;
  authPending: boolean;
  rating: number;
  matchId: string | null;
}

interface RoomMeta {
  room: MatchRoom;
  kind: QueueKind;
  seed: number;
  startsAt: number;
}

export interface GatewayOptions {
  /** Resolve a session token to an account (null = reject). Required. */
  authenticate: (token: string) => Promise<string | AuthIdentity | null>;
  /** Current rating for matchmaking; defaults to 1000. */
  loadRating?: (accountId: string) => Promise<number>;
  now?: () => number;
  makeSeed?: () => number;
  onResult?: (r: MatchResult) => void;
  /** Countdown between match found and the first frame. */
  countdownMs?: number;
  /**
   * Ranked matchmaking will not pair the same two accounts more than `max`
   * times within `windowMs` (alt-account ELO farming). Default 3 per hour.
   */
  rankedRematchLimit?: { max: number; windowMs: number };
}

let seedCounter = 1;

/**
 * Transport-agnostic multiplayer gateway. Owns connections, matchmaking and the
 * authoritative match rooms. Every connection must authenticate with a session
 * token in `hello`; the account id (not the socket id) is the player id, so
 * results and ELO always land on real accounts and one account cannot hold two
 * connections (no self-matching). Line clears are derived from the server-side
 * simulation of each player's input stream; client `clear` reports are ignored.
 */
export class Gateway {
  private conns = new Map<string, Conn>();
  private socketByAccount = new Map<string, string>();
  private matchmaker = new Matchmaker();
  private matches = new Map<string, RoomMeta>();
  private now: () => number;
  private makeSeed: () => number;
  private onResult: ((r: MatchResult) => void) | null;
  private authenticate: (token: string) => Promise<string | AuthIdentity | null>;
  private rematchLimit: { max: number; windowMs: number };
  /** Start times of recent ranked pairings, keyed by the sorted account pair. */
  private rankedPairs = new Map<string, number[]>();
  /**
   * Revocation epoch: bumped on every revokeSessions/revokeAccount. A hello
   * remembers the epoch before awaiting authenticate() and afterwards checks
   * whether its session or account was revoked in the meantime (TOCTOU).
   */
  private revocationEpoch = 0;
  private revokedSessionAt = new Map<string, number>();
  private revokedAccountAt = new Map<string, number>();

  private noteRevocation(map: Map<string, number>, key: string): void {
    map.delete(key);
    map.set(key, this.revocationEpoch);
    // Only revocations that overlap an in-flight hello matter; keep the newest.
    while (map.size > 10_000) {
      const first = map.keys().next();
      if (first.done) break;
      map.delete(first.value);
    }
  }

  private revokedSince(epoch: number, identity: AuthIdentity): boolean {
    const s = identity.sessionId !== undefined ? this.revokedSessionAt.get(identity.sessionId) : undefined;
    const a = this.revokedAccountAt.get(identity.accountId);
    return (s !== undefined && s > epoch) || (a !== undefined && a > epoch);
  }
  private loadRating: (accountId: string) => Promise<number>;
  private countdownMs: number;

  constructor(opts: GatewayOptions) {
    this.authenticate = opts.authenticate;
    this.loadRating = opts.loadRating ?? (async () => 1000);
    this.now = opts.now ?? (() => Date.now());
    this.makeSeed = opts.makeSeed ?? (() => (seedCounter++ * 2654435761) >>> 0);
    this.onResult = opts.onResult ?? null;
    this.countdownMs = opts.countdownMs ?? 3000;
    this.rematchLimit = opts.rankedRematchLimit ?? { max: 3, windowMs: 60 * 60_000 };
  }

  connect(socket: Socket): void {
    this.conns.set(socket.id, {
      socket,
      accountId: null,
      sessionId: null,
      expiresAt: Infinity,
      authPending: false,
      rating: 1000,
      matchId: null,
    });
  }

  /** Close every socket that authenticated with one of these sessions (logout). */
  revokeSessions(sessionIds: Iterable<string>): number {
    const ids = new Set(sessionIds);
    this.revocationEpoch++;
    for (const id of ids) this.noteRevocation(this.revokedSessionAt, id);
    let n = 0;
    for (const conn of [...this.conns.values()]) {
      if (conn.sessionId && ids.has(conn.sessionId)) {
        conn.sessionId = null;
        this.reject(conn, "session_revoked", "the session was signed out");
        n++;
      }
    }
    return n;
  }

  /** Close every socket of an account ("sign out everywhere"). */
  revokeAccount(accountId: string): number {
    this.revocationEpoch++;
    this.noteRevocation(this.revokedAccountAt, accountId);
    let n = 0;
    for (const conn of [...this.conns.values()]) {
      if (conn.accountId === accountId) {
        this.reject(conn, "session_revoked", "the session was signed out");
        n++;
      }
    }
    return n;
  }

  private pairKey(a: string, b: string): string {
    return a < b ? `${a} ${b}` : `${b} ${a}`;
  }

  /** Ranked only: false once this pair met `max` times within the window. */
  private canPairRanked(a: string, b: string): boolean {
    const since = this.now() - this.rematchLimit.windowMs;
    const recent = (this.rankedPairs.get(this.pairKey(a, b)) ?? []).filter((t) => t > since);
    return recent.length < this.rematchLimit.max;
  }

  private notePairing(a: string, b: string): void {
    const key = this.pairKey(a, b);
    const since = this.now() - this.rematchLimit.windowMs;
    const recent = (this.rankedPairs.get(key) ?? []).filter((t) => t > since);
    recent.push(this.now());
    this.rankedPairs.set(key, recent);
    // Keep the map bounded: drop pairs whose entries all fell out of the window.
    if (this.rankedPairs.size > 10_000) {
      for (const [k, ts] of this.rankedPairs) if (!ts.some((t) => t > since)) this.rankedPairs.delete(k);
    }
  }

  /** True once the socket has completed the authenticated hello handshake. */
  isAuthenticated(socketId: string): boolean {
    return this.conns.get(socketId)?.accountId != null;
  }

  disconnect(socketId: string): void {
    const conn = this.conns.get(socketId);
    if (!conn) return;
    if (conn.accountId) {
      this.matchmaker.remove(conn.accountId);
      if (conn.matchId) this.handleExit(conn.accountId, conn.matchId);
      if (this.socketByAccount.get(conn.accountId) === socketId) this.socketByAccount.delete(conn.accountId);
    }
    this.conns.delete(socketId);
  }

  private reject(conn: Conn, code: string, message: string): void {
    conn.socket.send({ t: "error", code, message });
    conn.socket.close();
  }

  private sendTo(accountId: string, msg: ServerMessage): void {
    const sid = this.socketByAccount.get(accountId);
    if (sid) this.conns.get(sid)?.socket.send(msg);
  }

  private async hello(socketId: string, conn: Conn, version: number, token: string | undefined): Promise<void> {
    if (version !== PROTOCOL_VERSION) {
      this.reject(conn, "version", "incompatible protocol version");
      return;
    }
    if (conn.accountId || conn.authPending) return;
    if (!token) {
      this.reject(conn, "unauthorized", "a session token is required");
      return;
    }
    conn.authPending = true;
    const epochBefore = this.revocationEpoch;
    let identity: AuthIdentity | null = null;
    try {
      const out = await this.authenticate(token);
      identity = typeof out === "string" ? { accountId: out } : out;
    } catch {
      identity = null;
    }
    const accountId = identity?.accountId ?? null;
    conn.authPending = false;
    // The socket may have gone away while we were waiting.
    if (this.conns.get(socketId) !== conn) return;
    if (!accountId || !identity) {
      this.reject(conn, "unauthorized", "invalid or expired session");
      return;
    }
    // Logout / sign-out-everywhere while authenticate() was pending.
    if (this.revocationEpoch !== epochBefore && this.revokedSince(epochBefore, identity)) {
      this.reject(conn, "session_revoked", "the session was signed out");
      return;
    }
    if (this.socketByAccount.has(accountId)) {
      this.reject(conn, "already_connected", "this account is already connected");
      return;
    }
    conn.accountId = accountId;
    conn.sessionId = identity?.sessionId ?? null;
    conn.expiresAt = identity?.expiresAt ?? Infinity;
    this.socketByAccount.set(accountId, socketId);
    try {
      conn.rating = await this.loadRating(accountId);
    } catch {
      conn.rating = 1000;
    }
    conn.socket.send({ t: "welcome", playerId: accountId, version: PROTOCOL_VERSION });
  }

  async message(socketId: string, msg: ClientMessage): Promise<void> {
    const conn = this.conns.get(socketId);
    if (!conn) return;

    if (msg.t === "hello") {
      await this.hello(socketId, conn, msg.version, msg.token);
      return;
    }
    if (msg.t === "ping") {
      conn.socket.send({ t: "pong", ts: msg.ts });
      return;
    }

    const accountId = conn.accountId;
    if (!accountId) {
      conn.socket.send({ t: "error", code: "unauthorized", message: "send hello with a session token first" });
      return;
    }

    switch (msg.t) {
      case "queue": {
        if (conn.matchId) return;
        if (msg.kind === "custom" && !msg.roomCode) {
          conn.socket.send({ t: "error", code: "bad_message", message: "custom games need a room code" });
          return;
        }
        this.matchmaker.remove(accountId);
        const pair = this.matchmaker.add(
          { id: accountId, kind: msg.kind, rating: conn.rating, enqueuedAt: this.now(), roomCode: msg.roomCode },
          this.now(),
          msg.kind === "ranked" ? (a, b) => this.canPairRanked(a, b) : undefined,
        );
        if (!pair) {
          conn.socket.send({ t: "queued", kind: msg.kind });
          return;
        }
        this.startMatch(pair.a.id, pair.b.id, msg.kind);
        return;
      }

      case "cancelQueue":
        this.matchmaker.remove(accountId);
        return;

      case "input": {
        const matchId = conn.matchId;
        const meta = matchId ? this.matches.get(matchId) : undefined;
        if (!matchId || !meta) return;
        const out = meta.room.applyInput(accountId, msg.frame, msg.action, this.serverFrame(meta));
        if (!out.ok) {
          if (out.reason !== "not_playing") {
            conn.socket.send({ t: "error", code: out.reason, message: "input rejected" });
          }
          return;
        }
        this.relay(out.sent);
        this.broadcastState(meta.room, accountId);
        this.checkFinished(matchId);
        return;
      }

      case "clear":
        // Clears are derived from the server-side simulation; client reports
        // are not trusted (they used to allow sending arbitrary garbage).
        return;

      case "topout":
      case "resign":
        if (conn.matchId) this.handleExit(accountId, conn.matchId);
        return;

      case "ready":
        return;
    }
  }

  /**
   * Periodic housekeeping (call e.g. every 250 ms): advances stalled players so
   * a match cannot be frozen by simply not sending inputs.
   */
  tick(): void {
    const t = this.now();
    for (const conn of [...this.conns.values()]) {
      if (conn.accountId && conn.expiresAt <= t) {
        conn.expiresAt = Infinity; // reject once; the runtime calls disconnect() on close
        this.reject(conn, "session_expired", "the session has expired");
      }
    }
    for (const [matchId, meta] of [...this.matches]) {
      const sent = meta.room.catchUp(this.serverFrame(meta));
      this.relay(sent);
      for (const id of meta.room.players.keys()) this.broadcastState(meta.room, id);
      this.checkFinished(matchId);
    }
  }

  private serverFrame(meta: RoomMeta): number {
    return Math.max(0, Math.floor((this.now() - meta.startsAt) / FRAME_MS));
  }

  private relay(sent: GarbageSent[]): void {
    for (const g of sent) this.sendTo(g.to, { t: "garbage", amount: g.amount, column: g.column });
  }

  private startMatch(aId: string, bId: string, kind: QueueKind): void {
    const seed = this.makeSeed();
    const matchId = `m_${seed.toString(36)}_${this.now().toString(36)}`;
    const room = new MatchRoom({ seed, playerIds: [aId, bId] });
    if (kind === "ranked") this.notePairing(aId, bId);
    room.start();
    const startsAt = this.now() + this.countdownMs;
    this.matches.set(matchId, { room, kind, seed, startsAt });
    for (const id of [aId, bId]) {
      const sid = this.socketByAccount.get(id);
      const conn = sid ? this.conns.get(sid) : undefined;
      if (!conn) continue;
      conn.matchId = matchId;
      const opponents = [aId, bId].filter((p) => p !== id);
      conn.socket.send({ t: "matchFound", matchId, seed, opponents });
      conn.socket.send({ t: "start", startsAt });
    }
  }

  private handleExit(playerId: string, matchId: string): void {
    const meta = this.matches.get(matchId);
    if (!meta) return;
    meta.room.eliminate(playerId);
    this.checkFinished(matchId);
  }

  private checkFinished(matchId: string): void {
    const meta = this.matches.get(matchId);
    if (!meta || !meta.room.finished) return;
    const room = meta.room;
    const playerIds = [...room.players.keys()];
    for (const id of playerIds) {
      this.sendTo(id, { t: "result", winnerId: room.winnerId });
      const sid = this.socketByAccount.get(id);
      const conn = sid ? this.conns.get(sid) : undefined;
      if (conn && conn.matchId === matchId) conn.matchId = null;
    }
    this.matches.delete(matchId);
    const inputLogs: Record<string, string> = {};
    const inputCounts: Record<string, number> = {};
    for (const [id, p] of room.players) {
      inputLogs[id] = p.inputLog.join(",");
      inputCounts[id] = p.inputCount;
    }
    this.onResult?.({
      matchId,
      kind: meta.kind,
      seed: meta.seed,
      startedAt: meta.startsAt,
      endedAt: this.now(),
      winnerId: room.winnerId,
      playerIds,
      inputLogs,
      inputCounts,
    });
  }

  private broadcastState(room: MatchRoom, fromId: string): void {
    const player = room.players.get(fromId);
    if (!player) return;
    const state: ServerMessage = {
      t: "opponentState",
      playerId: fromId,
      topRow: player.game.board.topRow(),
      alive: player.alive,
    };
    for (const id of room.players.keys()) {
      if (id !== fromId) this.sendTo(id, state);
    }
  }

  matchCount(): number {
    return this.matches.size;
  }

  playerCount(): number {
    return this.conns.size;
  }
}
