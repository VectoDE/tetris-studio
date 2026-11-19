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

  /**
   * Count one hit for `key`. Returns false when the key is over its limit, or
   * when the table is full of unexpired windows (fail-closed: a flood of new
   * keys never pushes out a key that is currently limited).
   */
  hit(key: string): boolean {
    const t = this.now();
    let b = this.buckets.get(key);
    if (!b || b.resetAt <= t) {
      if (b) this.buckets.delete(key);
      else if (this.buckets.size >= this.maxKeys && !this.evictExpired(t)) return false;
      // Re-inserted at the end: the map stays ordered by resetAt (oldest first).
      b = { count: 0, resetAt: t + this.rule.windowMs };
      this.buckets.set(key, b);
    }
    b.count++;
    return b.count <= this.rule.limit;
  }

  /** Milliseconds until `key` may try again (0 if not limited). */
  retryAfterMs(key: string): number {
    const t = this.now();
    const b = this.buckets.get(key);
    if (!b) {
      // Refused because the table is full: retry once the oldest window ends.
      if (this.buckets.size < this.maxKeys) return 0;
      const first = this.buckets.values().next();
      return first.done ? 0 : Math.max(1, first.value.resetAt - t);
    }
    if (b.count <= this.rule.limit) return 0;
    return Math.max(0, b.resetAt - t);
  }

  /** Forget a key (e.g. reset the per-account counter after a good login). */
  reset(key: string): void {
    this.buckets.delete(key);
  }

  size(): number {
    return this.buckets.size;
  }

  /** Drop expired windows from the front; true if there is room afterwards. */
  private evictExpired(t: number): boolean {
    while (this.buckets.size >= this.maxKeys) {
      const first = this.buckets.entries().next();
      if (first.done || first.value[1].resetAt > t) return false;
      this.buckets.delete(first.value[0]);
    }
    return true;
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

/**
 * One {@link TokenBucket} per key (e.g. new WebSocket connections per IPv4
 * address / IPv6 /64), with a bounded key table. Keys are kept in order of
 * last use; when the table is full, only buckets that have refilled
 * completely (i.e. carry no state worth keeping) are dropped. If none can be
 * dropped, new keys are refused (fail-closed, as in {@link RateLimiter}).
 */
export class KeyedTokenBucket {
  private buckets = new Map<string, { tokens: number; last: number }>();

  constructor(
    private readonly perSecond: number,
    private readonly burst: number,
    private readonly now: () => number = () => Date.now(),
    private readonly maxKeys = 100_000,
  ) {
    if (!(perSecond > 0) || !(burst >= 1)) throw new RangeError("perSecond must be > 0 and burst >= 1");
  }

  take(key: string): boolean {
    const t = this.now();
    let b = this.buckets.get(key);
    if (b) {
      b.tokens = this.refilled(b, t);
      b.last = t;
      // Re-inserted at the end: the map stays ordered by last use.
      this.buckets.delete(key);
    } else {
      if (this.buckets.size >= this.maxKeys && !this.evictFull(t)) return false;
      b = { tokens: this.burst, last: t };
    }
    this.buckets.set(key, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  size(): number {
    return this.buckets.size;
  }

  private refilled(b: { tokens: number; last: number }, t: number): number {
    return Math.min(this.burst, b.tokens + (Math.max(0, t - b.last) / 1000) * this.perSecond);
  }

  /** Drop fully refilled buckets from the front (least recently used); true if there is room afterwards. */
  private evictFull(t: number): boolean {
    while (this.buckets.size >= this.maxKeys) {
      const first = this.buckets.entries().next();
      if (first.done || this.refilled(first.value[1], t) < this.burst) return false;
      this.buckets.delete(first.value[0]);
    }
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

  /**
   * Record one failure for `key`. Returns false if it could not be recorded
   * because every tracked key failed recently (fail-closed: the caller must
   * refuse the attempt; keys still remembered are never dropped).
   */
  fail(key: string): boolean {
    const t = this.now();
    const s = this.current(key, t);
    if (s) {
      s.failures++;
      s.lastFailureAt = t;
      // Re-inserted at the end: the map stays ordered by lastFailureAt.
      this.state.delete(key);
      this.state.set(key, s);
      return true;
    }
    if (this.state.size >= this.maxKeys && !this.evictForgotten(t)) return false;
    this.state.set(key, { failures: 1, lastFailureAt: t });
    return true;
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

  /** Drop forgotten keys (quiet for `forgetAfterMs`) from the front; true if there is room afterwards. */
  private evictForgotten(t: number): boolean {
    while (this.state.size >= this.maxKeys) {
      const first = this.state.entries().next();
      if (first.done || t - first.value[1].lastFailureAt < this.rule.forgetAfterMs) return false;
      this.state.delete(first.value[0]);
    }
    return true;
  }
}
