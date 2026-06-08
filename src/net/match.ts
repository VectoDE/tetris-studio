import { Game, type GameConfig } from "../engine/game";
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
}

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
      });
    }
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
