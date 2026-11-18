import { describe, expect, it } from "vitest";
import { FailureBackoff, RateLimiter, TokenBucket } from "./rateLimit";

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
