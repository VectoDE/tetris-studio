/**
 * Fixed-window rate limiter keyed by an arbitrary string (IP, account, e-mail).
 * In-memory and per process: good enough for a single gateway instance; a
 * horizontally scaled deployment needs a shared store (e.g. Redis).
 */
export interface RateLimitRule {
  /** Maximum hits allowed per window. */
  limit: number;
  windowMs: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

export class RateLimiter {
  private buckets = new Map<string, Bucket>();

  constructor(
    private readonly rule: RateLimitRule,
    private readonly now: () => number = () => Date.now(),
    /** Upper bound on tracked keys so the limiter itself cannot exhaust memory. */
    private readonly maxKeys = 100_000,
  ) {}

  /** Count one hit for `key`. Returns false when the key is over its limit. */
  hit(key: string): boolean {
    const t = this.now();
    let b = this.buckets.get(key);
    if (!b || b.resetAt <= t) {
      if (!b && this.buckets.size >= this.maxKeys) this.evict(t);
      b = { count: 0, resetAt: t + this.rule.windowMs };
      this.buckets.set(key, b);
    }
    b.count++;
    return b.count <= this.rule.limit;
  }

  /** Milliseconds until `key` may try again (0 if not limited). */
  retryAfterMs(key: string): number {
    const b = this.buckets.get(key);
    if (!b || b.count <= this.rule.limit) return 0;
    return Math.max(0, b.resetAt - this.now());
  }

  /** Forget a key (e.g. reset the per-account counter after a good login). */
  reset(key: string): void {
    this.buckets.delete(key);
  }

  size(): number {
    return this.buckets.size;
  }

  private evict(t: number): void {
    for (const [k, b] of this.buckets) {
      if (b.resetAt <= t) this.buckets.delete(k);
    }
    // Still full: drop the oldest entries (Map iterates in insertion order).
    while (this.buckets.size >= this.maxKeys) {
      const first = this.buckets.keys().next();
      if (first.done) break;
      this.buckets.delete(first.value);
    }
  }
}

/** Token bucket for message streams (WebSocket): `burst` tokens, refilled at `perSecond`. */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly perSecond: number,
    private readonly burst: number,
    private readonly now: () => number = () => Date.now(),
  ) {
    this.tokens = burst;
    this.last = now();
  }

  take(): boolean {
    const t = this.now();
    this.tokens = Math.min(this.burst, this.tokens + ((t - this.last) / 1000) * this.perSecond);
    this.last = t;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
