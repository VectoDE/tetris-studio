import { describe, expect, it } from "vitest";
import { FailureBackoff, KeyedTokenBucket, RateLimiter, TokenBucket } from "./rateLimit";

describe("RateLimiter", () => {
  it("allows up to the limit per window, then blocks until the window resets", () => {
    let t = 0;
    const rl = new RateLimiter({ limit: 3, windowMs: 1000 }, () => t);
    expect([rl.hit("ip"), rl.hit("ip"), rl.hit("ip"), rl.hit("ip")]).toEqual([true, true, true, false]);
    expect(rl.retryAfterMs("ip")).toBe(1000);
    expect(rl.hit("other")).toBe(true);
    t = 1000;
    expect(rl.hit("ip")).toBe(true);
  });

  it("reset clears a key", () => {
    const rl = new RateLimiter({ limit: 1, windowMs: 1000 }, () => 0);
    rl.hit("k");
    expect(rl.hit("k")).toBe(false);
    rl.reset("k");
    expect(rl.hit("k")).toBe(true);
  });

  it("never tracks more than maxKeys keys", () => {
    const rl = new RateLimiter({ limit: 1, windowMs: 60_000 }, () => 0, 100);
    for (let i = 0; i < 1000; i++) rl.hit(`k${i}`);
    expect(rl.size()).toBeLessThanOrEqual(100);
  });

  it("a flood of new keys cannot push out a limited key; new keys fail closed until windows expire (R3-L2)", () => {
    let t = 0;
    const rl = new RateLimiter({ limit: 2, windowMs: 1000 }, () => t, 10);
    rl.hit("victim");
    rl.hit("victim");
    expect(rl.hit("victim")).toBe(false);
    t = 10;
    const flood: boolean[] = [];
    for (let i = 0; i < 100; i++) flood.push(rl.hit(`k${i}`));
    expect(flood.filter(Boolean)).toHaveLength(9);
    expect(rl.retryAfterMs("k99")).toBe(990); // until the oldest window (the victim's) ends
    expect(rl.hit("victim")).toBe(false); // still limited, not evicted
    t = 1000; // the victim's window expired: room for one new key
    expect(rl.hit("new")).toBe(true);
    expect(rl.hit("other")).toBe(false); // the flood windows are still running
    t = 1010;
    expect(rl.hit("other")).toBe(true);
  });
});

describe("FailureBackoff bounds (R3-L2)", () => {
  it("never drops a key that is still remembered; new keys are refused while full", () => {
    let t = 0;
    const b = new FailureBackoff({ freeFailures: 0, baseDelayMs: 1000, maxDelayMs: 60_000, forgetAfterMs: 10_000 }, () => t, 3);
    for (let i = 0; i < 5; i++) expect(b.fail("victim")).toBe(true);
    const victimWait = b.retryAfterMs("victim");
    expect(victimWait).toBeGreaterThan(0);
    t = 1;
    expect(b.fail("s1")).toBe(true);
    expect(b.fail("s2")).toBe(true);
    for (let i = 3; i < 50; i++) expect(b.fail(`s${i}`)).toBe(false);
    expect(b.size()).toBe(3);
    expect(b.retryAfterMs("victim")).toBe(victimWait - 1);
    t = 10_000; // the victim is forgotten (quiet for forgetAfterMs), s1/s2 are not
    expect(b.fail("late")).toBe(true);
    expect(b.fail("later")).toBe(false);
  });
});

describe("TokenBucket", () => {
  it("permits a burst, then refills over time", () => {
    let t = 0;
    const b = new TokenBucket(10, 5, () => t);
    for (let i = 0; i < 5; i++) expect(b.take()).toBe(true);
    expect(b.take()).toBe(false);
    t = 100; // +1 token at 10/s
    expect(b.take()).toBe(true);
    expect(b.take()).toBe(false);
  });
});

describe("KeyedTokenBucket (new WebSocket connections per IP, R4-L3)", () => {
  it("allows a burst per key, then refills at the configured rate", () => {
    let t = 0;
    const b = new KeyedTokenBucket(0.5, 3, () => t);
    expect([b.take("a"), b.take("a"), b.take("a"), b.take("a")]).toEqual([true, true, true, false]);
    // Other keys have their own bucket.
    expect(b.take("b")).toBe(true);
    t = 1999;
    expect(b.take("a")).toBe(false);
    t = 2000 + 1999; // the refused attempt at 1999 must not cost a token
    expect(b.take("a")).toBe(true);
    expect(b.take("a")).toBe(false);
  });

  it("never tracks more than maxKeys keys and keeps busy keys under a flood (fail-closed)", () => {
    let t = 0;
    const b = new KeyedTokenBucket(1, 2, () => t, 3);
    expect(b.take("victim-net")).toBe(true);
    expect(b.take("victim-net")).toBe(true);
    expect(b.take("x1")).toBe(true);
    expect(b.take("x2")).toBe(true);
    // Table full, nothing refilled: new keys are refused, the drained key stays drained.
    expect(b.take("x3")).toBe(false);
    expect(b.take("victim-net")).toBe(false);
    expect(b.size()).toBe(3);
    // Once buckets have refilled completely they carry no state and make room.
    t = 2000;
    expect(b.take("x3")).toBe(true);
    expect(b.size()).toBeLessThanOrEqual(3);
  });

  it("rejects nonsensical parameters", () => {
    expect(() => new KeyedTokenBucket(0, 5)).toThrow(RangeError);
    expect(() => new KeyedTokenBucket(1, 0)).toThrow(RangeError);
  });
});
