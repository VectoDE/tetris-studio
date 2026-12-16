/**
 * Input handling configuration (independent of the deterministic engine so the
 * same engine can be driven by different feels). All values are milliseconds
 * except ARR/SDF which use the conventional units below.
 */
export interface Handling {
  /** Delayed Auto Shift: ms held before a piece starts auto-repeating sideways. */
  das: number;
  /** Auto Repeat Rate: ms between auto-shift steps. 0 = instant (whole row). */
  arr: number;
  /** Soft Drop Factor: gravity multiplier while soft dropping. */
  sdf: number;
  /** DAS Cut Delay: ms to pause auto-shift after a rotation/hard drop. */
  dcd: number;
  /** Auto-shift continues across a piece spawn if the key is still held. */
  dasInterruptOnSpawn: boolean;
}

export type HandlingPresetId = "standard" | "modern" | "instant" | "classic";

export const HANDLING_PRESETS: Record<HandlingPresetId, Handling> = {
  // Comfortable defaults for new players.
  standard: { das: 167, arr: 33, sdf: 20, dcd: 0, dasInterruptOnSpawn: false },
  // Competitive: fast DAS, near-instant ARR, fast soft drop.
  modern: { das: 100, arr: 0, sdf: 40, dcd: 17, dasInterruptOnSpawn: false },
  // Maxed out: instant shift and soft drop.
  instant: { das: 80, arr: 0, sdf: 999, dcd: 0, dasInterruptOnSpawn: false },
  // Slow, deliberate retro feel.
  classic: { das: 267, arr: 100, sdf: 10, dcd: 0, dasInterruptOnSpawn: true },
};

export const DEFAULT_HANDLING: Handling = HANDLING_PRESETS.standard;

/** Clamp user-provided handling into sane ranges to avoid degenerate input. */
export function clampHandling(h: Handling): Handling {
  return {
    das: clamp(h.das, 0, 1000),
    arr: clamp(h.arr, 0, 500),
    sdf: clamp(h.sdf, 1, 999),
    dcd: clamp(h.dcd, 0, 500),
    dasInterruptOnSpawn: !!h.dasInterruptOnSpawn,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  if (Number.isNaN(v)) return lo;
  return Math.min(hi, Math.max(lo, v));
}
