import { Game, type GameConfig } from "../engine/game";
import { NES_PHYSICS, MODERN_PHYSICS } from "../engine/physics";
import type { InputAction } from "../net/protocol";

/** A single timestamped input in a replay (frame index + action). */
export interface ReplayInput {
  frame: number;
  action: InputAction;
}

/** Replay config is the deterministic subset of GameConfig (no object refs). */
export interface ReplayConfig {
  seed: number;
  startLevel: number;
  lockDelayMs: number;
  maxLockResets: number;
  softDropFactor: number;
  gravity: boolean;
  physics: "modern" | "nes";
}

export interface Replay {
  version: 1;
  config: ReplayConfig;
  inputs: ReplayInput[];
  totalFrames: number;
}

export interface ReplayResult {
  score: number;
  lines: number;
  level: number;
  pieces: number;
  status: "playing" | "gameover";
  frames: number;
  /** Deterministic checksum of the final state — used for anti-cheat. */
  checksum: string;
}

export const REPLAY_VERSION = 1;
/** Re-simulation timestep: 60 logical frames per second. */
export const FRAME_MS = 1000 / 60;

function physicsFor(p: "modern" | "nes") {
  return p === "nes" ? NES_PHYSICS : MODERN_PHYSICS;
}

function gameConfig(c: ReplayConfig): Partial<GameConfig> {
  return {
    seed: c.seed,
    startLevel: c.startLevel,
    lockDelayMs: c.lockDelayMs,
    maxLockResets: c.maxLockResets,
    softDropFactor: c.softDropFactor,
    gravity: c.gravity,
    physics: physicsFor(c.physics),
  };
}

/** Apply one replay action to a live game. */
export function applyAction(game: Game, action: InputAction): void {
  switch (action) {
    case "left": game.moveLeft(); break;
    case "right": game.moveRight(); break;
    case "cw": game.rotate(1); break;
    case "ccw": game.rotate(-1); break;
    case "rotate180": game.rotate(1); game.rotate(1); break;
    case "softDropOn": game.softDropping = true; break;
    case "softDropOff": game.softDropping = false; break;
    case "hardDrop": game.hardDrop(); break;
    case "hold": game.holdPiece(); break;
  }
}

/** Records inputs against a monotonic frame counter while a player plays. */
export class ReplayRecorder {
  private inputs: ReplayInput[] = [];
  private frame = 0;

  constructor(private config: ReplayConfig) {}

  /** Advance the recorder's frame clock (call once per simulation frame). */
  tick(): void {
    this.frame++;
  }

  currentFrame(): number {
    return this.frame;
  }

  record(action: InputAction): void {
    this.inputs.push({ frame: this.frame, action });
  }

  build(): Replay {
    return {
      version: REPLAY_VERSION,
      config: this.config,
      inputs: [...this.inputs],
      totalFrames: this.frame,
    };
  }
}

function checksum(game: Game): string {
  // FNV-1a over the final board + key stats; stable across runs/platforms.
  let h = 0x811c9dc5;
  const push = (n: number) => {
    h ^= n & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  };
  for (let r = 0; r < game.board.height; r++) {
    for (let c = 0; c < game.board.width; c++) {
      const cell = game.board.grid[r][c];
      push(cell === null ? 0 : cell === "G" ? 8 : cell.charCodeAt(0));
    }
  }
  for (const v of [game.stats.score, game.stats.lines, game.stats.level, game.stats.pieces]) {
    push(v); push(v >>> 8); push(v >>> 16); push(v >>> 24);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * Deterministically re-run a replay. Returns the resulting stats + a checksum.
 * Because the engine is deterministic, the same replay always yields the same
 * result on every machine — this is the foundation for replay playback and for
 * server-side anti-cheat verification.
 */
export function simulateReplay(
  replay: Replay,
  onFrame?: (game: Game, frame: number) => void,
): ReplayResult {
  const game = new Game(gameConfig(replay.config));
  game.start();

  let idx = 0;
  const inputs = replay.inputs;
  for (let frame = 0; frame <= replay.totalFrames; frame++) {
    while (idx < inputs.length && inputs[idx].frame === frame) {
      applyAction(game, inputs[idx].action);
      idx++;
    }
    onFrame?.(game, frame);
    if (game.status === "gameover") break;
    game.tick(FRAME_MS);
  }

  return {
    score: game.stats.score,
    lines: game.stats.lines,
    level: game.stats.level,
    pieces: game.stats.pieces,
    status: game.status === "gameover" ? "gameover" : "playing",
    frames: replay.totalFrames,
    checksum: checksum(game),
  };
}

/**
 * Verify a claimed result against a re-simulation. Returns true only if the
 * deterministic replay reproduces the claimed score/lines/checksum exactly.
 */
export function verifyReplay(replay: Replay, claimed: Pick<ReplayResult, "score" | "lines" | "checksum">): boolean {
  const actual = simulateReplay(replay);
  return (
    actual.score === claimed.score &&
    actual.lines === claimed.lines &&
    actual.checksum === claimed.checksum
  );
}

const VALID_ACTIONS = new Set<InputAction>([
  "left", "right", "cw", "ccw", "rotate180",
  "softDropOn", "softDropOff", "hardDrop", "hold",
]);

export function serializeReplay(replay: Replay): string {
  return JSON.stringify(replay);
}

/** Parse + validate an untrusted replay; returns null if malformed. */
export function deserializeReplay(raw: string): Replay | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const d = data as Record<string, unknown>;
  if (d.version !== REPLAY_VERSION) return null;
  if (typeof d.totalFrames !== "number" || d.totalFrames < 0) return null;
  if (!Array.isArray(d.inputs)) return null;
  if (typeof d.config !== "object" || d.config === null) return null;

  const c = d.config as Record<string, unknown>;
  if (c.physics !== "modern" && c.physics !== "nes") return null;
  if (typeof c.seed !== "number") return null;

  const inputs: ReplayInput[] = [];
  let lastFrame = -1;
  for (const item of d.inputs) {
    if (typeof item !== "object" || item === null) return null;
    const it = item as Record<string, unknown>;
    if (typeof it.frame !== "number" || it.frame < 0) return null;
    if (it.frame < lastFrame) return null; // inputs must be chronological
    if (typeof it.action !== "string" || !VALID_ACTIONS.has(it.action as InputAction)) return null;
    inputs.push({ frame: it.frame, action: it.action as InputAction });
    lastFrame = it.frame;
  }

  return {
    version: REPLAY_VERSION,
    config: {
      seed: c.seed,
      startLevel: typeof c.startLevel === "number" ? c.startLevel : 1,
      lockDelayMs: typeof c.lockDelayMs === "number" ? c.lockDelayMs : 500,
      maxLockResets: typeof c.maxLockResets === "number" ? c.maxLockResets : 15,
      softDropFactor: typeof c.softDropFactor === "number" ? c.softDropFactor : 20,
      gravity: c.gravity !== false,
      physics: c.physics,
    },
    inputs,
    totalFrames: d.totalFrames,
  };
}
