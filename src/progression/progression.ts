/** Player XP and account level progression. */

export interface Progress {
  level: number;
  xp: number; // XP accumulated within the current level
}

export const MAX_LEVEL = 100;

/** XP required to advance from `level` to `level + 1`. */
export function xpForLevel(level: number): number {
  return 100 + (level - 1) * 50;
}

export interface XpGain {
  progress: Progress;
  levelsGained: number;
}

/**
 * Add XP to a progress record, rolling over into level-ups. Caps at
 * {@link MAX_LEVEL} where surplus XP is discarded.
 */
export function addXp(progress: Progress, amount: number): XpGain {
  if (amount < 0) throw new Error("xp gain must be non-negative");
  let { level, xp } = progress;
  let levelsGained = 0;
  xp += amount;
  while (level < MAX_LEVEL && xp >= xpForLevel(level)) {
    xp -= xpForLevel(level);
    level++;
    levelsGained++;
  }
  if (level >= MAX_LEVEL) {
    level = MAX_LEVEL;
    xp = 0;
  }
  return { progress: { level, xp }, levelsGained };
}

/** XP awarded for a finished game, scaled by lines and score. */
export function xpForGame(opts: { lines: number; score: number; won?: boolean }): number {
  const base = 10 + opts.lines * 2 + Math.floor(opts.score / 1000);
  return opts.won ? Math.floor(base * 1.5) : base;
}
