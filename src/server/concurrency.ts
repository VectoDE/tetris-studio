/** Thrown when a {@link ConcurrencyGate} is saturated and its wait queue is full. */
export class OverloadedError extends Error {
  constructor(what = "server") {
    super(`${what} is overloaded, try again later`);
    this.name = "OverloadedError";
  }
}

/**
 * Bounded concurrency with a bounded wait queue. At most `maxActive` tasks run
 * at once, at most `maxQueued` wait for a slot; anything beyond that fails fast
 * with {@link OverloadedError} (mapped to HTTP 503) instead of piling up memory
 * and latency for everyone.
 */
export class ConcurrencyGate {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(
    readonly maxActive: number,
    readonly maxQueued: number,
    private readonly what = "server",
  ) {
    if (!Number.isInteger(maxActive) || maxActive < 1) throw new RangeError("maxActive must be >= 1");
    if (!Number.isInteger(maxQueued) || maxQueued < 0) throw new RangeError("maxQueued must be >= 0");
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active < this.maxActive) {
      this.active++;
    } else {
      if (this.queue.length >= this.maxQueued) throw new OverloadedError(this.what);
      // The releasing task hands its slot over directly, so `active` stays put.
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    try {
      return await fn();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.active--;
    }
  }

  stats(): { active: number; queued: number } {
    return { active: this.active, queued: this.queue.length };
  }
}
