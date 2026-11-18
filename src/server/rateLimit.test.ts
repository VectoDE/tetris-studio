import { describe, expect, it } from "vitest";
import { RateLimiter, TokenBucket } from "./rateLimit";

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
