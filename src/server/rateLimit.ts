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

export interface BackoffRule {
  /** Failures allowed before any delay applies. */
  freeFailures: number;
  /** Delay after the first counted failure; doubles with every further one. */
  baseDelayMs: number;
  maxDelayMs: number;
  /** A key with no failure for this long starts from zero again. */
  forgetAfterMs: number;
}

interface FailureState {
  failures: number;
  lastFailureAt: number;
}

/**
 * Exponential backoff on failures only (e.g. wrong passwords). Successful
 * attempts never count, and the caller chooses the key, so a login lockout can
 * be scoped to (e-mail, client network): an attacker elsewhere cannot lock the
 * real owner out of their account.
 */
export class FailureBackoff {
  private state = new Map<string, FailureState>();

  constructor(
    private readonly rule: BackoffRule,
    private readonly now: () => number = () => Date.now(),
    private readonly maxKeys = 100_000,
  ) {}

  private current(key: string, t: number): FailureState | null {
    const s = this.state.get(key);
    if (!s) return null;
    if (t - s.lastFailureAt >= this.rule.forgetAfterMs) {
      this.state.delete(key);
      return null;
    }
    return s;
  }

  /** Delay in ms imposed by the failures so far (0 while within the free allowance). */
  delayFor(failures: number): number {
    const counted = failures - this.rule.freeFailures;
    if (counted <= 0) return 0;
    return Math.min(this.rule.maxDelayMs, this.rule.baseDelayMs * 2 ** Math.min(30, counted - 1));
  }

  /** Milliseconds until `key` may try again (0 = allowed now). */
  retryAfterMs(key: string): number {
    const t = this.now();
    const s = this.current(key, t);
    if (!s) return 0;
    return Math.max(0, s.lastFailureAt + this.delayFor(s.failures) - t);
  }

  /** Record one failure for `key`. */
  fail(key: string): void {
    const t = this.now();
    const s = this.current(key, t);
    if (s) {
      s.failures++;
      s.lastFailureAt = t;
      return;
    }
    if (this.state.size >= this.maxKeys) this.evict(t);
    this.state.set(key, { failures: 1, lastFailureAt: t });
  }

  /** Take back one reserved failure (the attempt never reached the password check). */
  unfail(key: string): void {
    const s = this.state.get(key);
    if (!s) return;
    if (s.failures <= 1) this.state.delete(key);
    else s.failures--;
  }

  reset(key: string): void {
    this.state.delete(key);
  }

  size(): number {
    return this.state.size;
  }

  private evict(t: number): void {
    for (const [k, s] of this.state) if (t - s.lastFailureAt >= this.rule.forgetAfterMs) this.state.delete(k);
    while (this.state.size >= this.maxKeys) {
      const first = this.state.keys().next();
      if (first.done) break;
      this.state.delete(first.value);
    }
  }
}

/**
 * Bounded set of keys that expire after `ttlMs` (e.g. "this e-mail logged in
 * successfully from this network / device"). In-memory, per process.
 */
export class RecentKeys {
  private seen = new Map<string, number>();

  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number = () => Date.now(),
    private readonly maxKeys = 100_000,
  ) {}

  add(key: string): void {
    this.seen.delete(key);
    this.seen.set(key, this.now());
    while (this.seen.size > this.maxKeys) {
      const first = this.seen.keys().next();
      if (first.done) break;
      this.seen.delete(first.value);
    }
  }

  has(key: string): boolean {
    const t = this.seen.get(key);
    if (t === undefined) return false;
    if (this.now() - t >= this.ttlMs) {
      this.seen.delete(key);
      return false;
    }
    return true;
  }
}
