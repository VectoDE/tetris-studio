import { PIECE_TYPES } from "./constants";
import type { Rng } from "./rng";
import type { PieceType } from "./types";

/**
 * 7-bag randomizer: every group of 7 spawns contains each tetromino exactly once,
 * shuffled deterministically via the provided RNG.
 */
export class SevenBag {
  private queue: PieceType[] = [];

  constructor(private readonly rng: Rng) {}

  private refill(): void {
    const bag = [...PIECE_TYPES];
    // Fisher-Yates shuffle using the deterministic RNG.
    for (let i = bag.length - 1; i > 0; i--) {
      const j = this.rng.nextInt(i + 1);
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
    this.queue.push(...bag);
  }

  /** Pop the next piece, refilling the bag as needed. */
  next(): PieceType {
    if (this.queue.length === 0) this.refill();
    return this.queue.shift()!;
  }

  /** Peek at the next `count` pieces without consuming beyond what is needed. */
  peek(count: number): PieceType[] {
    while (this.queue.length < count) this.refill();
    return this.queue.slice(0, count);
  }
}
