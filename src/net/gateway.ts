import { Matchmaker } from "../competitive/matchmaking";
import { MatchRoom } from "./match";
import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type QueueKind,
  type ServerMessage,
} from "./protocol";

/** Emitted when a match concludes, so the runtime can persist rankings. */
export interface MatchResult {
  matchId: string;
  kind: QueueKind;
  winnerId: string | null;
  playerIds: string[];
}

export interface Socket {
  readonly id: string;
  send(msg: ServerMessage): void;
  close(): void;
}

interface Conn {
  socket: Socket;
  authed: boolean;
  rating: number;
  matchId: string | null;
}

let seedCounter = 1;

/**
 * Transport-agnostic multiplayer gateway. Owns connections, matchmaking and the
 * authoritative match rooms; relays garbage between opponents and detects match
 * end. The concrete WebSocket server (see server/) only adapts sockets to the
 * `Socket` interface, so all routing logic is unit-testable without a network.
 */
export class Gateway {
  private conns = new Map<string, Conn>();
  private matchmaker = new Matchmaker();
  private matches = new Map<string, MatchRoom>();
  private matchKind = new Map<string, QueueKind>();
  private now: () => number;
  private makeSeed: () => number;
  private onResult: ((r: MatchResult) => void) | null;

  constructor(opts: { now?: () => number; makeSeed?: () => number; onResult?: (r: MatchResult) => void } = {}) {
    this.now = opts.now ?? (() => Date.now());
    this.makeSeed = opts.makeSeed ?? (() => (seedCounter++ * 2654435761) >>> 0);
    this.onResult = opts.onResult ?? null;
  }

  connect(socket: Socket): void {
    this.conns.set(socket.id, { socket, authed: false, rating: 1000, matchId: null });
  }

  disconnect(socketId: string): void {
    const conn = this.conns.get(socketId);
    if (!conn) return;
    this.matchmaker.remove(socketId);
    if (conn.matchId) this.handleExit(socketId, conn.matchId);
    this.conns.delete(socketId);
  }

  message(socketId: string, msg: ClientMessage): void {
    const conn = this.conns.get(socketId);
    if (!conn) return;

    switch (msg.t) {
      case "hello":
        if (msg.version !== PROTOCOL_VERSION) {
          conn.socket.send({ t: "error", code: "version", message: "incompatible protocol version" });
          conn.socket.close();
          return;
        }
        conn.authed = true;
        conn.socket.send({ t: "welcome", playerId: socketId, version: PROTOCOL_VERSION });
        return;

      case "queue": {
        if (!conn.authed) return;
        const pair = this.matchmaker.add(
          { id: socketId, kind: msg.kind, rating: conn.rating, enqueuedAt: this.now(), roomCode: msg.roomCode },
          this.now(),
        );
        if (!pair) {
          conn.socket.send({ t: "queued", kind: msg.kind });
          return;
        }
        this.startMatch(pair.a.id, pair.b.id, msg.kind);
        return;
      }

      case "cancelQueue":
        this.matchmaker.remove(socketId);
        return;

      case "clear": {
        const room = conn.matchId ? this.matches.get(conn.matchId) : undefined;
        if (!room) return;
        const sent = room.reportClear(socketId, { ...msg.clear });
        for (const g of sent) {
          this.conns.get(g.to)?.socket.send({ t: "garbage", amount: g.amount, column: g.column });
        }
        this.broadcastState(room, socketId);
        return;
      }

      case "topout":
      case "resign":
        if (conn.matchId) this.handleExit(socketId, conn.matchId);
        return;

      case "ping":
        conn.socket.send({ t: "pong", ts: msg.ts });
        return;

      case "input":
      case "ready":
        return;
    }
  }

  private startMatch(aId: string, bId: string, kind: QueueKind): void {
    const seed = this.makeSeed();
    const matchId = `m_${seed.toString(36)}`;
    const room = new MatchRoom({ seed, playerIds: [aId, bId] });
    this.matches.set(matchId, room);
    this.matchKind.set(matchId, kind);
    for (const id of [aId, bId]) {
      const conn = this.conns.get(id);
      if (!conn) continue;
      conn.matchId = matchId;
      const opponents = [aId, bId].filter((p) => p !== id);
      conn.socket.send({ t: "matchFound", matchId, seed, opponents });
      conn.socket.send({ t: "start", startsAt: this.now() + 3000 });
    }
  }

  private handleExit(playerId: string, matchId: string): void {
    const room = this.matches.get(matchId);
    if (!room) return;
    room.eliminate(playerId);
    if (room.finished) {
      const playerIds = [...room.players.keys()];
      for (const id of playerIds) {
        this.conns.get(id)?.socket.send({ t: "result", winnerId: room.winnerId });
        const conn = this.conns.get(id);
        if (conn) conn.matchId = null;
      }
      this.onResult?.({
        matchId,
        kind: this.matchKind.get(matchId) ?? "casual",
        winnerId: room.winnerId,
        playerIds,
      });
      this.matches.delete(matchId);
      this.matchKind.delete(matchId);
    }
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
      if (id !== fromId) this.conns.get(id)?.socket.send(state);
    }
  }

  matchCount(): number {
    return this.matches.size;
  }

  playerCount(): number {
    return this.conns.size;
  }
}
