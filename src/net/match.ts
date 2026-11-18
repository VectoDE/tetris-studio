import { Game, type GameConfig } from "../engine/game";
import { applyAction, FRAME_MS, MAX_REPLAY_INPUTS } from "../replay/replay";
import type { InputAction } from "./protocol";
import { Rng } from "../engine/rng";
import { attackLines, type AttackEvent } from "./attack";
import { GarbageQueue } from "./garbage";

export interface MatchPlayer {
  id: string;
  game: Game;
  garbage: GarbageQueue;
  alive: boolean;
  /** Total garbage lines this player has sent (for stats/anti-cheat). */
  attackSent: number;
  /** Total garbage lines this player has received. */
  attackReceived: number;
  /** Last simulated frame of this player's server-side game. */
  frame: number;
  /** Inputs the server actually applied, as `frame:action` (see canonicalInputs). */
  inputLog: string[];
  /** Number of applied inputs (keeps counting past the log cap). */
  inputCount: number;
}

/** How far a client may run ahead of the server clock (clock skew), in frames. */
export const MAX_LEAD_FRAMES = 120;
/** How far a client may lag before the server advances its game anyway, in frames. */
export const MAX_LAG_FRAMES = 300;

export type InputOutcome =
  | { ok: true; sent: GarbageSent[] }
  | { ok: false; reason: "not_playing" | "frame_out_of_order" | "frame_ahead" };

export interface MatchOptions {
  seed: number;
  playerIds: string[];
  config?: Partial<GameConfig>;
}

/** A garbage packet routed to a specific opponent. */
export interface GarbageSent {
  to: string;
  amount: number;
  column: number;
}

/**
 * Authoritative versus room. All players share the same piece seed (fairness)
 * and a separate deterministic stream decides garbage hole columns, so an entire
 * match is reproducible from `seed` + the input log — the basis for replays and
 * server-side anti-cheat re-simulation.
 */
export class MatchRoom {
  readonly players = new Map<string, MatchPlayer>();
  readonly seed: number;
  private readonly garbageRng: Rng;
  finished = false;
  winnerId: string | null = null;

  constructor(opts: MatchOptions) {
    this.seed = opts.seed;
    // Garbage hole stream is independent of the piece RNG but still seeded.
    this.garbageRng = new Rng((opts.seed ^ 0x5bd1e995) >>> 0);
    for (const id of opts.playerIds) {
      const game = new Game({ ...opts.config, seed: opts.seed });
      this.players.set(id, {
        id,
        game,
        garbage: new GarbageQueue(),
        alive: true,
        attackSent: 0,
        attackReceived: 0,
        frame: 0,
        inputLog: [],
        inputCount: 0,
      });
    }
  }

  private started = false;
  /** Garbage produced by the current simulation step, drained by the caller. */
  private outbox: GarbageSent[] = [];

  /**
   * Start the authoritative simulation. From here on the server runs every
   * player's game from their input stream; line clears, garbage and top-outs
   * are derived server-side instead of being trusted from client reports.
   */
  start(): void {
    if (this.started) return;
    this.started = true;
    for (const p of this.players.values()) {
      let clearedThisLock = false;
      let lastClearDifficult = false;
      p.game.onLineClear = (e) => {
        clearedThisLock = true;
        const perfectClear = p.game.board.topRow() === p.game.board.height;
        // The engine reports backToBack *after* updating it, so the first
        // tetris would already count as B2B. Versus attack needs "previous
        // clear was difficult too".
        const difficult = e.lines === 4 || (e.tSpin !== "none" && e.lines > 0);
        const backToBack = difficult && lastClearDifficult;
        lastClearDifficult = difficult;
        this.outbox.push(...this.reportClear(p.id, { ...e, backToBack, perfectClear }));
      };
      p.game.onLock = () => {
        if (!clearedThisLock) this.applyPendingGarbage(p.id);
        clearedThisLock = false;
      };
      p.game.start();
    }
  }

  private drain(): GarbageSent[] {
    const out = this.outbox;
    this.outbox = [];
    return out;
  }

  private settle(p: MatchPlayer): void {
    if (p.alive && p.game.status === "gameover") this.eliminate(p.id);
  }

  private advance(p: MatchPlayer, toFrame: number): void {
    while (p.frame < toFrame && p.alive && !this.finished) {
      p.game.tick(FRAME_MS);
      p.frame++;
      this.settle(p);
    }
  }

  /**
   * Apply one client input at `frame`. Frames must be monotonic and may not
   * run ahead of `serverFrame` (derived from wall-clock time) by more than
   * {@link MAX_LEAD_FRAMES}, so a client cannot fast-forward its game.
   */
  applyInput(playerId: string, frame: number, action: InputAction, serverFrame: number): InputOutcome {
    const p = this.players.get(playerId);
    if (!this.started || this.finished || !p || !p.alive) return { ok: false, reason: "not_playing" };
    if (!Number.isInteger(frame) || frame < p.frame) return { ok: false, reason: "frame_out_of_order" };
    if (frame > serverFrame + MAX_LEAD_FRAMES) return { ok: false, reason: "frame_ahead" };
    this.advance(p, frame);
    if (p.alive && !this.finished) {
      applyAction(p.game, action);
      p.inputCount++;
      // Bounded like a client replay; past the cap the log no longer matches
      // any acceptable replay, which is the intended outcome.
      if (p.inputLog.length < MAX_REPLAY_INPUTS) p.inputLog.push(`${frame}:${action}`);
      this.settle(p);
    }
    return { ok: true, sent: this.drain() };
  }

  /**
   * Advance players that fell more than {@link MAX_LAG_FRAMES} behind the
   * server clock, so stalling (never sending inputs) cannot freeze a losing
   * game forever. Returns garbage produced while catching up.
   */
  catchUp(serverFrame: number): GarbageSent[] {
    if (!this.started || this.finished) return [];
    for (const p of this.players.values()) {
      if (p.alive && p.frame < serverFrame - MAX_LAG_FRAMES) this.advance(p, serverFrame - MAX_LAG_FRAMES);
    }
    return this.drain();
  }

  private opponentsOf(id: string): MatchPlayer[] {
    return [...this.players.values()].filter((p) => p.id !== id && p.alive);
  }

  private holeColumn(): number {
    return this.garbageRng.nextInt(10);
  }

  /**
   * Report a line clear by a player. Cancels their own pending garbage with the
   * outgoing attack, then forwards the remainder to every living opponent.
   * Returns the garbage packets routed to opponents (for the gateway to relay).
   */
  reportClear(playerId: string, event: AttackEvent): GarbageSent[] {
    if (this.finished) return [];
    const player = this.players.get(playerId);
    if (!player || !player.alive) return [];

    const outgoing = attackLines(event);
    if (outgoing <= 0) return [];
    const leftover = player.garbage.counter(outgoing);
    if (leftover <= 0) return [];

    player.attackSent += leftover;
    const sent: GarbageSent[] = [];
    for (const opp of this.opponentsOf(playerId)) {
      const column = this.holeColumn();
      opp.garbage.enqueue(leftover, column);
      sent.push({ to: opp.id, amount: leftover, column });
    }
    return sent;
  }

  /**
   * Apply a player's pending garbage to their board. Call this when they place a
   * piece without clearing a line. Returns the number of lines applied; tops the
   * player out (eliminates them) if the garbage overflows the field.
   */
  applyPendingGarbage(playerId: string): number {
    if (this.finished) return 0;
    const player = this.players.get(playerId);
    if (!player || !player.alive) return 0;

    const lines = player.garbage.flush();
    let applied = 0;
    let toppedOut = false;
    for (const g of lines) {
      const overflow = player.game.board.addGarbageRows(g.amount, g.column);
      applied += g.amount;
      if (overflow) toppedOut = true;
    }
    player.attackReceived += applied;
    if (toppedOut) this.eliminate(playerId);
    return applied;
  }

  /** Remove a player from contention (top-out / disconnect / resign). */
  eliminate(playerId: string): void {
    const player = this.players.get(playerId);
    if (!player || !player.alive) return;
    player.alive = false;
    player.game.status = "gameover";
    this.checkWinner();
  }

  private checkWinner(): void {
    if (this.finished) return;
    const alive = [...this.players.values()].filter((p) => p.alive);
    if (alive.length <= 1 && this.players.size > 1) {
      this.finished = true;
      this.winnerId = alive.length === 1 ? alive[0].id : null;
    }
  }

  aliveCount(): number {
    return [...this.players.values()].filter((p) => p.alive).length;
  }
}
