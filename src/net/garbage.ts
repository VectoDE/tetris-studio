/** A pending garbage payload: a number of lines sharing one hole column. */
export interface GarbageLine {
  amount: number;
  column: number;
}

/**
 * Per-player incoming garbage buffer. Garbage waits here until the player places
 * a piece without clearing lines; an outgoing attack can cancel pending garbage
 * before it lands (FIFO), and only the remainder is forwarded to opponents.
 */
export class GarbageQueue {
  private pending: GarbageLine[] = [];

  enqueue(amount: number, column: number): void {
    if (amount > 0) this.pending.push({ amount, column });
  }

  pendingTotal(): number {
    return this.pending.reduce((sum, g) => sum + g.amount, 0);
  }

  /**
   * Offset incoming garbage with an outgoing attack. Returns the leftover
   * attack (>= 0) that should be forwarded to opponents.
   */
  counter(outgoing: number): number {
    let remaining = outgoing;
    while (remaining > 0 && this.pending.length > 0) {
      const head = this.pending[0];
      if (head.amount > remaining) {
        head.amount -= remaining;
        remaining = 0;
      } else {
        remaining -= head.amount;
        this.pending.shift();
      }
    }
    return remaining;
  }

  /** Remove and return all pending garbage (to apply to the board). */
  flush(): GarbageLine[] {
    const out = this.pending;
    this.pending = [];
    return out;
  }

  clear(): void {
    this.pending = [];
  }
}
