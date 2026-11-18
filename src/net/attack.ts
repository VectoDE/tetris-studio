import type { LineClearEvent } from "../engine/game";

/**
 * Versus attack table: how many garbage lines a clear sends to opponents.
 * Values follow common guideline-style multiplayer (Tetris-like) conventions.
 */
export interface AttackEvent extends LineClearEvent {
  /** Board was fully cleared (perfect clear / all clear). */
  perfectClear?: boolean;
}

const BASE_ATTACK: Record<number, number> = { 1: 0, 2: 1, 3: 2, 4: 4 };
const TSPIN_ATTACK: Record<number, number> = { 1: 2, 2: 4, 3: 6 };
const TSPIN_MINI_ATTACK: Record<number, number> = { 1: 0, 2: 1 };

/** Combo damage ramp indexed by combo count (0-based: first clear = combo 0). */
const COMBO_TABLE: readonly number[] = [0, 0, 1, 1, 1, 2, 2, 3, 3, 4, 4, 4, 5];

export const PERFECT_CLEAR_BONUS = 10;
export const BACK_TO_BACK_BONUS = 1;

export function comboBonus(combo: number): number {
  if (combo <= 0) return 0;
  return COMBO_TABLE[Math.min(combo, COMBO_TABLE.length - 1)];
}

/** Total garbage lines an event sends. Never negative. */
export function attackLines(e: AttackEvent): number {
  if (e.lines <= 0) return 0;

  let lines: number;
  if (e.tSpin === "full") {
    lines = TSPIN_ATTACK[e.lines] ?? 0;
  } else if (e.tSpin === "mini") {
    lines = TSPIN_MINI_ATTACK[e.lines] ?? 0;
  } else {
    lines = BASE_ATTACK[e.lines] ?? 0;
  }

  const isDifficult = e.lines === 4 || (e.tSpin !== "none" && e.lines > 0);
  if (isDifficult && e.backToBack) lines += BACK_TO_BACK_BONUS;

  lines += comboBonus(e.combo);

  if (e.perfectClear) lines += PERFECT_CLEAR_BONUS;

  return Math.max(0, lines);
}
