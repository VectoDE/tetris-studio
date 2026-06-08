import { BOARD_WIDTH, PIECE_CELLS, SPAWN_X, rotateState } from "./constants";
import type { PieceType, Rotation } from "./types";

/**
 * Finesse: the minimum number of button presses needed to move/orient a piece
 * from spawn to a target column + rotation on an empty board, before the drop.
 * Used to coach players ("finesse faults") and to validate replays/bots.
 */
export interface FinesseOptions {
  /** 180° rotation counts as a single press. */
  allow180: boolean;
  /** A DAS tap (move to the wall) counts as a single press. */
  allowDas: boolean;
}

export const DEFAULT_FINESSE_OPTIONS: FinesseOptions = { allow180: true, allowDas: true };

/** Inclusive [minX, maxX] bounding-box x positions that keep the piece on board. */
export function xRange(type: PieceType, rotation: Rotation): [number, number] {
  const cells = PIECE_CELLS[type][rotation];
  let minCol = Infinity;
  let maxCol = -Infinity;
  for (const [cx] of cells) {
    if (cx < minCol) minCol = cx;
    if (cx > maxCol) maxCol = cx;
  }
  return [-minCol, BOARD_WIDTH - 1 - maxCol];
}

function key(rot: Rotation, x: number): string {
  return `${rot}:${x}`;
}

/**
 * Breadth-first search over (rotation, x) states. Every edge costs one press, so
 * the first time a state is reached is its optimal press count.
 */
function searchCosts(type: PieceType, opts: FinesseOptions): Map<string, number> {
  const start: { rot: Rotation; x: number } = { rot: 0, x: SPAWN_X[type] };
  const costs = new Map<string, number>([[key(start.rot, start.x), 0]]);
  const queue: Array<{ rot: Rotation; x: number }> = [start];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const cost = costs.get(key(cur.rot, cur.x))!;
    const [minX, maxX] = xRange(type, cur.rot);

    const next: Array<{ rot: Rotation; x: number }> = [];
    if (cur.x - 1 >= minX) next.push({ rot: cur.rot, x: cur.x - 1 });
    if (cur.x + 1 <= maxX) next.push({ rot: cur.rot, x: cur.x + 1 });
    if (opts.allowDas) {
      if (cur.x !== minX) next.push({ rot: cur.rot, x: minX });
      if (cur.x !== maxX) next.push({ rot: cur.rot, x: maxX });
    }
    // Rotations keep x on an empty board (kick [0,0] always succeeds), but the
    // valid x-range can change, so clamp into the new rotation's range.
    for (const dir of [1, -1] as const) {
      const rot = rotateState(cur.rot, dir);
      const [lo, hi] = xRange(type, rot);
      next.push({ rot, x: Math.min(hi, Math.max(lo, cur.x)) });
    }
    if (opts.allow180) {
      const rot = rotateState(rotateState(cur.rot, 1), 1);
      const [lo, hi] = xRange(type, rot);
      next.push({ rot, x: Math.min(hi, Math.max(lo, cur.x)) });
    }

    for (const n of next) {
      const k = key(n.rot, n.x);
      if (!costs.has(k)) {
        costs.set(k, cost + 1);
        queue.push(n);
      }
    }
  }
  return costs;
}

const cache = new Map<string, Map<string, number>>();

function costsFor(type: PieceType, opts: FinesseOptions): Map<string, number> {
  const ck = `${type}|${opts.allow180}|${opts.allowDas}`;
  let c = cache.get(ck);
  if (!c) {
    c = searchCosts(type, opts);
    cache.set(ck, c);
  }
  return c;
}

/** Optimal press count to reach (targetX, targetRotation); Infinity if unreachable. */
export function optimalFinesse(
  type: PieceType,
  targetX: number,
  targetRotation: Rotation,
  opts: FinesseOptions = DEFAULT_FINESSE_OPTIONS,
): number {
  // The O piece is rotationally symmetric; treat any target rotation as spawn.
  const rot = type === "O" ? 0 : targetRotation;
  const costs = costsFor(type, opts);
  return costs.get(key(rot, targetX)) ?? Infinity;
}

/** How many wasted presses a player used; 0 means clean finesse. */
export function finesseFaults(
  actualPresses: number,
  type: PieceType,
  targetX: number,
  targetRotation: Rotation,
  opts: FinesseOptions = DEFAULT_FINESSE_OPTIONS,
): number {
  const best = optimalFinesse(type, targetX, targetRotation, opts);
  if (!Number.isFinite(best)) return 0;
  return Math.max(0, actualPresses - best);
}
