import { Game, type GameConfig } from "../engine/game";
import { NES_PHYSICS } from "../engine/physics";

export type ModeId = "marathon" | "sprint" | "ultra" | "classic" | "zen" | "daily";

export interface ModeDef {
  id: ModeId;
  name: string;
  description: string;
  /** Line goal that ends the run (0 = no line goal). */
  lineGoal: number;
  /** Time limit in ms that ends the run (0 = no time limit). */
  timeLimitMs: number;
  /** Which metric is the "result" the player optimizes. */
  primary: "time" | "score" | "lines";
  config: Partial<GameConfig>;
}

export const MODES: Record<ModeId, ModeDef> = {
  marathon: {
    id: "marathon",
    name: "Marathon",
    description: "Clear 150 lines. Speed ramps up every 10 lines.",
    lineGoal: 150,
    timeLimitMs: 0,
    primary: "score",
    config: { startLevel: 1 },
  },
  sprint: {
    id: "sprint",
    name: "Sprint (40L)",
    description: "Clear 40 lines as fast as possible.",
    lineGoal: 40,
    timeLimitMs: 0,
    primary: "time",
    config: { startLevel: 1 },
  },
  ultra: {
    id: "ultra",
    name: "Ultra (2 min)",
    description: "Score as high as you can in two minutes.",
    lineGoal: 0,
    timeLimitMs: 120_000,
    primary: "score",
    config: { startLevel: 1 },
  },
  classic: {
    id: "classic",
    name: "Classic (NES)",
    description: "Frame-accurate NES physics: no hold, no hard drop.",
    lineGoal: 0,
    timeLimitMs: 0,
    primary: "score",
    config: { startLevel: 0, physics: NES_PHYSICS },
  },
  zen: {
    id: "zen",
    name: "Zen",
    description: "Endless, relaxed play. No goal, no clock.",
    lineGoal: 0,
    timeLimitMs: 0,
    primary: "lines",
    config: { startLevel: 1 },
  },
  daily: {
    id: "daily",
    name: "Daily Challenge",
    description: "Everyone plays the same seeded board today.",
    lineGoal: 40,
    timeLimitMs: 0,
    primary: "time",
    config: { startLevel: 1 },
  },
};

/**
 * Deterministic seed for the daily challenge: the same UTC calendar day yields
 * the same board for every player worldwide.
 */
export function dailySeed(date: Date = new Date()): number {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  const d = date.getUTCDate();
  return (y * 10000 + m * 100 + d) >>> 0;
}

export interface RunResult {
  mode: ModeId;
  score: number;
  lines: number;
  level: number;
  timeMs: number;
  cleared: boolean;
}

export class ModeController {
  readonly def: ModeDef;
  readonly game: Game;
  elapsedMs = 0;
  finished = false;
  result: RunResult | null = null;

  constructor(modeId: ModeId, seed: number) {
    this.def = MODES[modeId];
    this.game = new Game({ ...this.def.config, seed });
  }

  start(): void {
    this.game.start();
  }

  update(dt: number): void {
    if (this.finished || this.game.status !== "playing") return;
    this.elapsedMs += dt;
    this.game.tick(dt);
    this.checkEnd();
  }

  private checkEnd(): void {
    const s = this.game.stats;
    if (this.game.status === "gameover") {
      this.finish(false);
      return;
    }
    if (this.def.lineGoal > 0 && s.lines >= this.def.lineGoal) {
      this.finish(true);
      return;
    }
    if (this.def.timeLimitMs > 0 && this.elapsedMs >= this.def.timeLimitMs) {
      this.finish(true);
    }
  }

  private finish(cleared: boolean): void {
    this.finished = true;
    this.game.status = "gameover";
    const s = this.game.stats;
    this.result = {
      mode: this.def.id,
      score: s.score,
      lines: s.lines,
      level: s.level,
      timeMs: this.elapsedMs,
      cleared,
    };
  }

  /** Remaining time for timed modes, in ms. */
  remainingMs(): number {
    if (this.def.timeLimitMs === 0) return 0;
    return Math.max(0, this.def.timeLimitMs - this.elapsedMs);
  }
}

export function formatTime(ms: number): string {
  const total = Math.floor(ms);
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const cs = Math.floor((total % 1000) / 10);
  return `${m}:${s.toString().padStart(2, "0")}.${cs.toString().padStart(2, "0")}`;
}
