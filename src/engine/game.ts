import { SevenBag } from "./bag";
import { Board } from "./board";
import {
  SPAWN_X,
  SPAWN_Y,
  kickTableFor,
  NO_KICKS,
  rotateState,
} from "./constants";
import { Rng } from "./rng";
import { MODERN_PHYSICS, type PhysicsProfile } from "./physics";
import type { ActivePiece, Cell2, PieceType, Rotation } from "./types";

export type GameStatus = "ready" | "playing" | "paused" | "gameover";

export interface GameConfig {
  seed: number;
  /** Whether gravity pulls the piece down automatically. */
  gravity: boolean;
  /** Lock delay in milliseconds. */
  lockDelayMs: number;
  /** Maximum number of lock-delay resets from moves/rotations before a forced lock. */
  maxLockResets: number;
  /** Starting level (affects gravity speed and scoring). */
  startLevel: number;
  /** Soft-drop speed multiplier relative to current gravity. */
  softDropFactor: number;
  /** Physics profile (gravity curve + which mechanics are enabled). */
  physics: PhysicsProfile;
}

export const DEFAULT_CONFIG: GameConfig = {
  seed: 1,
  gravity: true,
  lockDelayMs: 500,
  maxLockResets: 15,
  startLevel: 1,
  softDropFactor: 20,
  physics: MODERN_PHYSICS,
};

export interface LineClearEvent {
  lines: number;
  tSpin: "none" | "mini" | "full";
  combo: number;
  backToBack: boolean;
}

export interface GameStats {
  score: number;
  lines: number;
  level: number;
  pieces: number;
  combo: number;
  backToBack: boolean;
}

const LINE_SCORES: Record<number, number> = { 1: 100, 2: 300, 3: 500, 4: 800 };
const TSPIN_SCORES: Record<number, number> = { 0: 400, 1: 800, 2: 1200, 3: 1600 };
const TSPIN_MINI_SCORES: Record<number, number> = { 0: 100, 1: 200, 2: 400 };

export class Game {
  readonly config: GameConfig;
  readonly board = new Board();
  private readonly rng: Rng;
  private readonly bag: SevenBag;

  active: ActivePiece | null = null;
  hold: PieceType | null = null;
  canHold = true;
  status: GameStatus = "ready";

  stats: GameStats = { score: 0, lines: 0, level: 1, pieces: 0, combo: -1, backToBack: false };

  softDropping = false;
  private gravityTimer = 0;
  private lockTimer = 0;
  private lockResets = 0;
  private lastMoveWasRotation = false;
  private lastKickIndex = 0;

  /** Optional callback fired whenever lines are cleared. */
  onLineClear: ((e: LineClearEvent) => void) | null = null;
  onLock: (() => void) | null = null;

  constructor(config: Partial<GameConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.rng = new Rng(this.config.seed);
    this.bag = new SevenBag(this.rng);
    this.stats.level = this.config.startLevel;
  }

  start(): void {
    this.status = "playing";
    this.spawn();
  }

  pause(): void {
    if (this.status === "playing") this.status = "paused";
  }

  resume(): void {
    if (this.status === "paused") this.status = "playing";
  }

  /** Next pieces preview. */
  preview(count: number): PieceType[] {
    return this.bag.peek(count);
  }

  private spawn(fromHold = false): void {
    const type = fromHold ? this.hold! : this.bag.next();
    const piece: ActivePiece = {
      type,
      rotation: 0,
      x: SPAWN_X[type],
      y: SPAWN_Y,
    };
    this.active = piece;
    this.gravityTimer = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    this.lastMoveWasRotation = false;
    if (!fromHold) this.canHold = true;
    // Block out: cannot place the new piece -> game over.
    if (!this.board.isValid(piece)) {
      this.active = piece;
      this.status = "gameover";
    }
  }

  /** Gravity interval in ms, delegated to the active physics profile. */
  gravityIntervalMs(): number {
    return this.config.physics.gravityMs(this.stats.level);
  }

  private isGrounded(): boolean {
    if (!this.active) return false;
    return !this.board.isValid({ ...this.active, y: this.active.y + 1 });
  }

  private tryMove(dx: number, dy: number): boolean {
    if (!this.active) return false;
    const moved = { ...this.active, x: this.active.x + dx, y: this.active.y + dy };
    if (this.board.isValid(moved)) {
      this.active = moved;
      return true;
    }
    return false;
  }

  moveLeft(): boolean {
    const ok = this.tryMove(-1, 0);
    if (ok) this.onSuccessfulShift();
    return ok;
  }

  moveRight(): boolean {
    const ok = this.tryMove(1, 0);
    if (ok) this.onSuccessfulShift();
    return ok;
  }

  /** A single soft-drop step (one cell). Awards 1 point per cell. */
  softDropStep(): boolean {
    const ok = this.tryMove(0, 1);
    if (ok) {
      this.stats.score += 1;
      this.lastMoveWasRotation = false;
    }
    return ok;
  }

  hardDrop(): void {
    if (!this.active || this.status !== "playing") return;
    if (!this.config.physics.allowHardDrop) return;
    let cells = 0;
    while (this.tryMove(0, 1)) cells++;
    this.stats.score += cells * 2;
    this.lockActivePiece();
  }

  rotate(dir: 1 | -1): boolean {
    if (!this.active) return false;
    const from = this.active.rotation;
    const to = rotateState(from, dir);
    const table = this.active.type === "O" ? null : kickTableFor(this.active.type);
    const kicks: readonly Cell2[] = table ? table[`${from}>${to}`] : NO_KICKS;
    for (let i = 0; i < kicks.length; i++) {
      const [kx, ky] = kicks[i];
      // y is negated: SRS tables use y-up, the board uses y-down.
      const candidate: ActivePiece = {
        ...this.active,
        rotation: to as Rotation,
        x: this.active.x + kx,
        y: this.active.y - ky,
      };
      if (this.board.isValid(candidate)) {
        this.active = candidate;
        this.lastMoveWasRotation = true;
        this.lastKickIndex = i;
        this.onSuccessfulShift();
        return true;
      }
    }
    return false;
  }

  holdPiece(): boolean {
    if (!this.config.physics.allowHold) return false;
    if (!this.active || !this.canHold || this.status !== "playing") return false;
    const current = this.active.type;
    if (this.hold === null) {
      this.hold = current;
      this.spawn(false);
    } else {
      const swap = this.hold;
      this.hold = current;
      this.active = { type: swap, rotation: 0, x: SPAWN_X[swap], y: SPAWN_Y };
      this.gravityTimer = 0;
      this.lockTimer = 0;
      this.lockResets = 0;
      this.lastMoveWasRotation = false;
      this.lastKickIndex = 0;
      if (!this.board.isValid(this.active)) {
        this.status = "gameover";
      }
    }
    this.canHold = false;
    return true;
  }

  private onSuccessfulShift(): void {
    if (this.isGrounded()) {
      if (this.lockResets < this.config.maxLockResets) {
        this.lockTimer = 0;
        this.lockResets++;
      }
    }
  }

  /** Compute where the active piece would land (ghost piece). */
  ghost(): ActivePiece | null {
    if (!this.active || !this.config.physics.allowGhost) return null;
    let y = this.active.y;
    while (this.board.isValid({ ...this.active, y: y + 1 })) y++;
    return { ...this.active, y };
  }

  private detectTSpin(): "none" | "mini" | "full" {
    if (!this.active || this.active.type !== "T" || !this.lastMoveWasRotation) return "none";
    const cx = this.active.x + 1;
    const cy = this.active.y + 1;

    const filled = (c: number, r: number): boolean => {
      if (c < 0 || c >= this.board.width || r >= this.board.height) return true;
      if (r < 0) return false;
      return this.board.at(c, r) !== null;
    };

    const tl = filled(cx - 1, cy - 1);
    const tr = filled(cx + 1, cy - 1);
    const bl = filled(cx - 1, cy + 1);
    const br = filled(cx + 1, cy + 1);
    const occupied = [tl, tr, bl, br].filter(Boolean).length;
    if (occupied < 3) return "none";

    // The two "front" corners depend on the direction the T points.
    const front: [boolean, boolean] =
      this.active.rotation === 0 ? [tl, tr]
        : this.active.rotation === 1 ? [tr, br]
          : this.active.rotation === 2 ? [bl, br]
            : [tl, bl];

    const bothFront = front[0] && front[1];
    if (bothFront) return "full";
    // A last-test kick (TST/fin slots) upgrades a mini into a full T-spin.
    return this.lastKickIndex === 4 ? "full" : "mini";
  }

  private lockActivePiece(): void {
    if (!this.active) return;
    const tSpin = this.detectTSpin();
    this.board.lock(this.active);
    this.stats.pieces++;
    const cleared = this.board.clearLines();

    this.applyScoring(cleared, tSpin);

    this.onLock?.();
    this.active = null;
    if (this.status === "playing") this.spawn();
  }

  private applyScoring(cleared: number, tSpin: "none" | "mini" | "full"): void {
    let base = 0;
    const level = this.stats.level;

    if (tSpin === "full") {
      base = (TSPIN_SCORES[cleared] ?? 0) * level;
    } else if (tSpin === "mini") {
      base = (TSPIN_MINI_SCORES[cleared] ?? 0) * level;
    } else if (cleared > 0) {
      base = (LINE_SCORES[cleared] ?? 0) * level;
    }

    const isDifficult = cleared === 4 || (tSpin !== "none" && cleared > 0);

    if (cleared > 0) {
      // Back-to-back bonus for consecutive difficult clears.
      if (isDifficult && this.stats.backToBack) base = Math.floor(base * 1.5);
      this.stats.backToBack = isDifficult;

      this.stats.combo++;
      if (this.stats.combo > 0) base += 50 * this.stats.combo * level;

      this.stats.lines += cleared;
      this.stats.level = this.config.startLevel + Math.floor(this.stats.lines / 10);
    } else {
      if (tSpin !== "none") base = (tSpin === "full" ? 400 : 100) * level;
      this.stats.combo = -1;
    }

    this.stats.score += base;

    if (cleared > 0) {
      this.onLineClear?.({
        lines: cleared,
        tSpin,
        combo: Math.max(0, this.stats.combo),
        backToBack: this.stats.backToBack,
      });
    }
  }

  /** Advance the simulation by `dt` milliseconds. */
  tick(dt: number): void {
    if (this.status !== "playing" || !this.active) return;
    if (!this.config.gravity) return;

    const baseInterval = this.gravityIntervalMs();
    const interval = this.softDropping
      ? Math.max(1, baseInterval / this.config.softDropFactor)
      : baseInterval;

    this.gravityTimer += dt;
    while (this.gravityTimer >= interval) {
      this.gravityTimer -= interval;
      if (this.tryMove(0, 1)) {
        if (this.softDropping) this.stats.score += 1;
        this.lastMoveWasRotation = false;
      } else {
        this.gravityTimer = 0;
        break;
      }
    }

    if (this.isGrounded()) {
      this.lockTimer += dt;
      if (this.lockTimer >= this.config.lockDelayMs || this.lockResets >= this.config.maxLockResets) {
        this.lockActivePiece();
      }
    } else {
      this.lockTimer = 0;
    }
  }
}
