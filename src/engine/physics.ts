import type { PieceType } from "./types";

/**
 * Physics profiles control gravity, lock behaviour, and which mechanics are
 * available. The "modern" profile follows the current guideline; "nes" recreates
 * the frame-accurate behaviour of the classic NES game (no hold, no hard drop,
 * fixed per-level drop speed).
 */
export type PhysicsMode = "modern" | "nes";

export interface PhysicsProfile {
  mode: PhysicsMode;
  /** Hold queue available? (NES had none.) */
  allowHold: boolean;
  /** Hard drop available? (NES had none — only soft drop.) */
  allowHardDrop: boolean;
  /** Ghost piece available? (NES had none.) */
  allowGhost: boolean;
  /** Milliseconds the piece falls one cell at the given level. */
  gravityMs(level: number): number;
}

/** Modern guideline gravity curve (seconds per row -> ms). */
function modernGravityMs(level: number): number {
  const lvl = Math.max(1, level);
  const seconds = Math.pow(0.8 - (lvl - 1) * 0.007, lvl - 1);
  return Math.max(1, seconds * 1000);
}

export const MODERN_PHYSICS: PhysicsProfile = {
  mode: "modern",
  allowHold: true,
  allowHardDrop: true,
  allowGhost: true,
  gravityMs: modernGravityMs,
};

/** NTSC NES frame duration (the console ran at ~60.0988 Hz). */
export const NES_FRAME_MS = 1000 / 60.0988;

/**
 * Frames per cell of gravity for the classic NES game, indexed by level. Levels
 * beyond the table clamp to the final entry (1 frame = "kill screen" speed).
 */
export const NES_GRAVITY_FRAMES: readonly number[] = [
  48, 43, 38, 33, 28, 23, 18, 13, 8, 6, // 0-9
  5, 5, 5, // 10-12
  4, 4, 4, // 13-15
  3, 3, 3, // 16-18
  2, 2, 2, 2, 2, 2, 2, 2, 2, 2, // 19-28
  1, // 29+
];

export function nesGravityFrames(level: number): number {
  const lvl = Math.max(0, Math.floor(level));
  return NES_GRAVITY_FRAMES[Math.min(lvl, NES_GRAVITY_FRAMES.length - 1)];
}

export const NES_PHYSICS: PhysicsProfile = {
  mode: "nes",
  allowHold: false,
  allowHardDrop: false,
  allowGhost: false,
  gravityMs: (level) => nesGravityFrames(level) * NES_FRAME_MS,
};

export const PHYSICS_PROFILES: Record<PhysicsMode, PhysicsProfile> = {
  modern: MODERN_PHYSICS,
  nes: NES_PHYSICS,
};

/** Pieces unavailable in a given profile (NES kept all 7). Reserved for future variants. */
export function disabledPieces(_profile: PhysicsProfile): readonly PieceType[] {
  return [];
}
