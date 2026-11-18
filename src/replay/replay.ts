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

/** Longest accepted replay: 30 minutes at 60 fps. */
export const MAX_REPLAY_FRAMES = 60 * 60 * 30;
/** Most inputs a replay may carry (about 28 per second over the full length). */
export const MAX_REPLAY_INPUTS = 50_000;
/** Largest serialized replay accepted from a client. */
export const MAX_REPLAY_BYTES = 1_000_000;

/** Thrown when a re-simulation exceeds its wall-clock budget. */
export class ReplayBudgetExceeded extends Error {
  constructor() {
    super("replay simulation exceeded its time budget");
    this.name = "ReplayBudgetExceeded";
  }
}

export interface SimulateOptions {
  /** Abort (throw {@link ReplayBudgetExceeded}) once this many ms have passed. */
  budgetMs?: number;
  now?: () => number;
}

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

/** Frames simulated between two budget checks / event-loop yields. */
const CHUNK_FRAMES = 1024;

/**
 * Core re-simulation as a generator: it yields after every {@link CHUNK_FRAMES}
 * frames so callers can check a budget or hand control back to the event loop.
 */
function* runReplay(
  replay: Replay,
  onFrame?: (game: Game, frame: number) => void,
): Generator<void, ReplayResult, void> {
  if (!Number.isInteger(replay.totalFrames) || replay.totalFrames < 0 || replay.totalFrames > MAX_REPLAY_FRAMES) {
    throw new RangeError("replay length out of range");
  }
  const game = new Game(gameConfig(replay.config));
  game.start();

  let idx = 0;
  const inputs = replay.inputs;
  for (let frame = 0; frame <= replay.totalFrames; frame++) {
    if ((frame & (CHUNK_FRAMES - 1)) === 0) yield;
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
 * Deterministically re-run a replay. Returns the resulting stats + a checksum.
 * Because the engine is deterministic, the same replay always yields the same
 * result on every machine — this is the foundation for replay playback and for
 * server-side anti-cheat verification.
 */
export function simulateReplay(
  replay: Replay,
  onFrame?: (game: Game, frame: number) => void,
  opts: SimulateOptions = {},
): ReplayResult {
  const now = opts.now ?? (() => Date.now());
  const deadline = opts.budgetMs === undefined ? Infinity : now() + opts.budgetMs;
  const it = runReplay(replay, onFrame);
  for (;;) {
    const step = it.next();
    if (step.done) return step.value;
    if (now() > deadline) throw new ReplayBudgetExceeded();
  }
}

export interface AsyncSimulateOptions {
  /** Abort once this much *compute* time (sum of all chunks) has been spent. */
  budgetMs?: number;
  now?: () => number;
  /** Hands control back to the event loop between chunks (default: setTimeout 0). */
  yieldToLoop?: () => Promise<void>;
}

const defaultYield = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Like {@link simulateReplay}, but cooperative: it runs in chunks of
 * {@link CHUNK_FRAMES} frames and yields to the event loop in between, so a
 * server re-simulation never blocks other requests or WebSocket traffic for
 * more than one chunk. The budget counts compute time only, not time spent
 * waiting for the loop.
 */
export async function simulateReplayAsync(replay: Replay, opts: AsyncSimulateOptions = {}): Promise<ReplayResult> {
  const now = opts.now ?? (() => Date.now());
  const budget = opts.budgetMs ?? Infinity;
  const yieldToLoop = opts.yieldToLoop ?? defaultYield;
  const it = runReplay(replay);
  let used = 0;
  for (;;) {
    const t0 = now();
    const step = it.next();
    used += now() - t0;
    if (step.done) return step.value;
    if (used > budget) throw new ReplayBudgetExceeded();
    await yieldToLoop();
  }
}

/**
 * Canonical text form of an input list (`frame:action,...`). The gateway
 * records the inputs it actually applied in this form, so a submitted replay
 * can be matched against the server's own record of the match.
 */
export function canonicalInputs(inputs: ReadonlyArray<ReplayInput>): string {
  return inputs.map((i) => `${i.frame}:${i.action}`).join(",");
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

function isInt(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
}

function optInt(v: unknown, fallback: number, min: number, max: number): number | null {
  if (v === undefined) return fallback;
  return isInt(v, min, max) ? v : null;
}

/**
 * Parse + validate an untrusted replay; returns null if malformed. All numbers
 * must be integers in sane ranges and the length is capped, so a single replay
 * cannot pin the CPU (see MAX_REPLAY_FRAMES / MAX_REPLAY_INPUTS).
 */
export function deserializeReplay(raw: string): Replay | null {
  if (typeof raw !== "string" || raw.length > MAX_REPLAY_BYTES) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const d = data as Record<string, unknown>;
  if (d.version !== REPLAY_VERSION) return null;
  const totalFrames = d.totalFrames;
  if (!isInt(totalFrames, 0, MAX_REPLAY_FRAMES)) return null;
  if (!Array.isArray(d.inputs) || d.inputs.length > MAX_REPLAY_INPUTS) return null;
  if (typeof d.config !== "object" || d.config === null) return null;

  const c = d.config as Record<string, unknown>;
  if (c.physics !== "modern" && c.physics !== "nes") return null;
  const seed = c.seed;
  const physics = c.physics;
  if (!isInt(seed, 0, 0xffffffff)) return null;
  const startLevel = optInt(c.startLevel, 1, 1, 30);
  const lockDelayMs = optInt(c.lockDelayMs, 500, 0, 5000);
  const maxLockResets = optInt(c.maxLockResets, 15, 0, 100);
  const softDropFactor = optInt(c.softDropFactor, 20, 1, 100);
  if (startLevel === null || lockDelayMs === null || maxLockResets === null || softDropFactor === null) return null;
  if (c.gravity !== undefined && typeof c.gravity !== "boolean") return null;

  const inputs: ReplayInput[] = [];
  let lastFrame = -1;
  for (const item of d.inputs) {
    if (typeof item !== "object" || item === null) return null;
    const it = item as Record<string, unknown>;
    const frame = it.frame;
    if (!isInt(frame, 0, totalFrames)) return null;
    if (frame < lastFrame) return null; // inputs must be chronological
    if (typeof it.action !== "string" || !VALID_ACTIONS.has(it.action as InputAction)) return null;
    inputs.push({ frame, action: it.action as InputAction });
    lastFrame = frame;
  }

  return {
    version: REPLAY_VERSION,
    config: {
      seed,
      startLevel,
      lockDelayMs,
      maxLockResets,
      softDropFactor,
      gravity: c.gravity !== false,
      physics,
    },
    inputs,
    totalFrames,
  };
}
