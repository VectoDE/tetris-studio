import { AccountLoginGuard, LOGIN_LIMITS, LoginGuardFullError } from "./loginGuard";
import { describe, expect, it } from "vitest";
import { ConcurrencyGate, OverloadedError } from "./concurrency";
import { clientAddress, parseTrustProxy, rateLimitKey } from "./clientAddress";
import { FailureBackoff } from "./rateLimit";
import { deriveForVerify, scryptPadding } from "./passwordCost";
import { InMemoryDatabase } from "./db";
import {
  issueSession,
  authenticateSession,
  MAX_SESSIONS_PER_ACCOUNT,
  purgeExpiredSessions,
  revokeAllSessions,
  SESSION_TTL_MS,
} from "./sessionService";
import { testTokens } from "./testSupport";
import { rankedEligibility, recordMatchResult, RANKED_ELO_RULES, type FinishedMatch } from "./rankingService";
import { DEFAULT_RATING } from "../competitive/elo";

describe("ConcurrencyGate", () => {
  it("runs at most maxActive tasks, queues up to maxQueued and rejects the rest", async () => {
    const gate = new ConcurrencyGate(1, 1);
    let release!: () => void;
    const first = gate.run(() => new Promise<string>((r) => (release = () => r("a"))));
    const second = gate.run(async () => "b");
    await expect(gate.run(async () => "c")).rejects.toBeInstanceOf(OverloadedError);
    expect(gate.stats()).toEqual({ active: 1, queued: 1 });
    release();
    expect(await first).toBe("a");
    expect(await second).toBe("b");
    expect(gate.stats()).toEqual({ active: 0, queued: 0 });
  });

  it("releases the slot when a task throws", async () => {
    const gate = new ConcurrencyGate(1, 0);
    await expect(gate.run(async () => Promise.reject(new Error("x")))).rejects.toThrow("x");
    expect(await gate.run(async () => 1)).toBe(1);
  });
});

describe("clientAddress / rateLimitKey (B4)", () => {
  it("groups IPv6 addresses by /64 and keeps IPv4 as is", () => {
    expect(rateLimitKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
    expect(rateLimitKey("2001:0db8:0001:0002::1")).toBe("2001:db8:1:2::/64");
    expect(rateLimitKey("2001:db8:1:2::ffff")).toBe(rateLimitKey("2001:db8:1:2:1234:5678:9abc:def0"));
    expect(rateLimitKey("2001:db8:1:3::1")).not.toBe(rateLimitKey("2001:db8:1:2::1"));
    expect(rateLimitKey("[2001:db8::1]:443")).toBe("2001:db8:0:0::/64");
    expect(rateLimitKey("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(rateLimitKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(rateLimitKey("203.0.113.7")).toBe("203.0.113.7");
    expect(rateLimitKey("unknown")).toBe("unknown");
  });

  it("parses TRUST_PROXY as a hop count", () => {
    expect(parseTrustProxy(undefined)).toBe(0);
    expect(parseTrustProxy("1")).toBe(1);
    expect(parseTrustProxy("2")).toBe(2);
    expect(parseTrustProxy("true")).toBe(1);
    expect(parseTrustProxy("yes")).toBe(0);
    expect(parseTrustProxy("-1")).toBe(0);
  });

  it("only trusts as many X-Forwarded-For entries as there are proxies", () => {
    const xff = "6.6.6.6, 198.51.100.4, 10.0.0.2";
    expect(clientAddress("10.0.0.1", xff, 0)).toBe("10.0.0.1");
    expect(clientAddress("10.0.0.1", xff, 1)).toBe("10.0.0.2");
    expect(clientAddress("10.0.0.1", xff, 2)).toBe("198.51.100.4");
    // Spoofed leftmost entry is only reached with more hops than entries.
    expect(clientAddress("10.0.0.1", "198.51.100.4", 2)).toBe("198.51.100.4");
    expect(clientAddress("10.0.0.1", "not-an-ip", 1)).toBe("10.0.0.1");
    // Only real addresses become keys (R7-L2): no look-alikes, no huge values.
    expect(clientAddress("10.0.0.1", "1.1.1.1.1.1.9", 1)).toBe("10.0.0.1");
    expect(clientAddress("10.0.0.1", "999.1.1.1", 1)).toBe("10.0.0.1");
    expect(clientAddress("10.0.0.1", "1".repeat(15_001), 1)).toBe("10.0.0.1");
    expect(clientAddress("10.0.0.1", "::::", 1)).toBe("10.0.0.1");
    expect(clientAddress("10.0.0.1", "2001:db8::1", 1)).toBe("2001:db8::1");
    expect(clientAddress("10.0.0.1", "::ffff:198.51.100.4", 1)).toBe("::ffff:198.51.100.4");
    expect(clientAddress("10.0.0.1", "[2001:db8::2]:443", 1)).toBe("2001:db8::2");
    expect(clientAddress(undefined, undefined, 1)).toBe("unknown");
  });
});

describe("FailureBackoff (B3)", () => {
  it("allows free failures, then doubles the wait up to the cap", () => {
    let t = 0;
    const b = new FailureBackoff({ freeFailures: 2, baseDelayMs: 1000, maxDelayMs: 4000, forgetAfterMs: 60_000 }, () => t);
    b.fail("k");
    b.fail("k");
    expect(b.retryAfterMs("k")).toBe(0);
    b.fail("k");
    expect(b.retryAfterMs("k")).toBe(1000);
    t += 1000;
    b.fail("k");
    expect(b.retryAfterMs("k")).toBe(2000);
    for (let i = 0; i < 10; i++) b.fail("k");
    expect(b.retryAfterMs("k")).toBe(4000);
    expect(b.retryAfterMs("other")).toBe(0);
    b.reset("k");
    expect(b.retryAfterMs("k")).toBe(0);
  });

  it("forgets a key after the quiet period", () => {
    let t = 0;
    const b = new FailureBackoff({ freeFailures: 0, baseDelayMs: 1000, maxDelayMs: 1000, forgetAfterMs: 5000 }, () => t);
    b.fail("k");
    expect(b.retryAfterMs("k")).toBe(1000);
    t = 5000;
    expect(b.retryAfterMs("k")).toBe(0);
    expect(b.size()).toBe(0);
  });
});

describe("scryptPadding (B6)", () => {
  it("tops a legacy hash up to the current cost and leaves current hashes alone", () => {
    const current = { N: 2 ** 15, r: 8, p: 3 };
    const legacy = { N: 2 ** 14, r: 8, p: 1 };
    const pad = scryptPadding(legacy, current);
    expect(pad).toEqual({ N: 2 ** 14, r: 8, p: 5 });
    const total = legacy.N * legacy.r * legacy.p + pad!.N * pad!.r * pad!.p;
    expect(total).toBe(current.N * current.r * current.p);
    expect(scryptPadding(current, current)).toBeNull();
    expect(scryptPadding({ N: 2 ** 16, r: 8, p: 3 }, current)).toBeNull();
  });
});

describe("sessions (B5)", () => {
  it("caps sessions per account and reports the evicted ones", async () => {
    const db = new InMemoryDatabase();
    const first = await issueSession(db, testTokens, "acc", 0);
    for (let i = 1; i < MAX_SESSIONS_PER_ACCOUNT; i++) {
      expect((await issueSession(db, testTokens, "acc", i)).evicted).toEqual([]);
    }
    const next = await issueSession(db, testTokens, "acc", 100);
    expect(next.evicted).toEqual([await testTokens.hashToken(first.token)]);
    expect(await authenticateSession(db, testTokens, first.token, 101)).toBeNull();
    expect(await authenticateSession(db, testTokens, next.token, 101)).toMatchObject({ accountId: "acc" });
  });

  it("revokes all sessions of one account only", async () => {
    const db = new InMemoryDatabase();
    const a1 = await issueSession(db, testTokens, "a", 0);
    const a2 = await issueSession(db, testTokens, "a", 0);
    const b = await issueSession(db, testTokens, "b", 0);
    expect((await revokeAllSessions(db, "a")).sort()).toEqual(
      [await testTokens.hashToken(a1.token), await testTokens.hashToken(a2.token)].sort(),
    );
    expect(await authenticateSession(db, testTokens, a2.token, 1)).toBeNull();
    expect(await authenticateSession(db, testTokens, b.token, 1)).not.toBeNull();
  });

  it("purges expired sessions", async () => {
    const db = new InMemoryDatabase();
    await issueSession(db, testTokens, "a", 0);
    const fresh = await issueSession(db, testTokens, "b", SESSION_TTL_MS);
    expect(await purgeExpiredSessions(db, SESSION_TTL_MS)).toBe(1);
    expect(await authenticateSession(db, testTokens, fresh.token, SESSION_TTL_MS + 1)).not.toBeNull();
  });

  it("exposes the session id (token hash) and expiry for socket revocation", async () => {
    const db = new InMemoryDatabase();
    const s = await issueSession(db, testTokens, "a", 0);
    expect(await authenticateSession(db, testTokens, s.token, 1)).toEqual({
      accountId: "a",
      sessionId: await testTokens.hashToken(s.token),
      expiresAt: s.expiresAt,
    });
  });
});

describe("ranked ELO eligibility (B2)", () => {
  const base: FinishedMatch = {
    matchId: "m",
    kind: "ranked",
    seed: 1,
    startedAt: 0,
    endedAt: 60_000,
    winnerId: "a",
    playerIds: ["a", "b"],
    inputLogs: { a: "0:left", b: "0:right" },
    inputCounts: { a: 50, b: 40 },
  };

  it("rates a real game and refuses short, idle, unranked or drawn ones", () => {
    expect(rankedEligibility(base, 0)).toEqual({ rated: true });
    expect(rankedEligibility({ ...base, endedAt: RANKED_ELO_RULES.minDurationMs - 1 }, 0)).toMatchObject({ reason: "too_short" });
    expect(rankedEligibility({ ...base, inputCounts: { a: 50, b: 3 } }, 0)).toMatchObject({ reason: "too_few_inputs" });
    expect(rankedEligibility({ ...base, kind: "casual" }, 0)).toMatchObject({ reason: "not_ranked" });
    expect(rankedEligibility({ ...base, winnerId: null }, 0)).toMatchObject({ reason: "no_winner" });
    expect(rankedEligibility(base, RANKED_ELO_RULES.maxRatedPerPair)).toMatchObject({ reason: "pair_limit" });
  });

  it("stops rating the same pair after the limit within the window", async () => {
    const db = new InMemoryDatabase();
    const digest = async (t: string) => `d(${t})`;
    const verdicts: Awaited<ReturnType<typeof recordMatchResult>>[] = [];
    for (let i = 0; i < RANKED_ELO_RULES.maxRatedPerPair + 2; i++) {
      verdicts.push(
        await recordMatchResult(db, { ...base, matchId: `m${i}`, startedAt: i * 100_000, endedAt: i * 100_000 + 60_000 }, { season: 1, digest }),
      );
    }
    expect(verdicts.filter((v) => v.rated)).toHaveLength(RANKED_ELO_RULES.maxRatedPerPair);
    expect(verdicts.at(-1)).toMatchObject({ rated: false, reason: "pair_limit" });
    expect((await db.getRanking("a", 1))?.wins).toBe(RANKED_ELO_RULES.maxRatedPerPair);
    // All matches are stored, with the server-side input digests.
    const last = await db.getMatch(`m${RANKED_ELO_RULES.maxRatedPerPair + 1}`);
    expect(last).toMatchObject({ rated: false, inputDigests: { a: "d(0:left)", b: "d(0:right)" } });
  });

  it("rates the pair again once the window has passed", async () => {
    const db = new InMemoryDatabase();
    const digest = async (t: string) => t;
    for (let i = 0; i < RANKED_ELO_RULES.maxRatedPerPair; i++) {
      await recordMatchResult(db, { ...base, matchId: `m${i}` }, { season: 1, digest });
    }
    const later = base.endedAt + RANKED_ELO_RULES.pairWindowMs + 1;
    const v = await recordMatchResult(db, { ...base, matchId: "late", startedAt: later - 60_000, endedAt: later }, { season: 1, digest });
    expect(v).toEqual({ rated: true });
  });

  it("an idle alt account does not move ratings", async () => {
    const db = new InMemoryDatabase();
    const v = await recordMatchResult(db, { ...base, inputCounts: { a: 80, b: 0 } }, { season: 1, digest: async (t) => t });
    expect(v).toMatchObject({ rated: false });
    expect(await db.getRanking("a", 1)).toBeNull();
    expect(DEFAULT_RATING).toBe(1000);
  });
});

describe("db: one replay per (match, account) (B1)", () => {
  it("rejects a second replay for the same player and match", async () => {
    const db = new InMemoryDatabase();
    await db.saveReplay({ id: "r1", matchId: "m1", accountId: "a1", inputLog: "[]", seed: 5 });
    await expect(db.saveReplay({ id: "r2", matchId: "m1", accountId: "a1", inputLog: "[]", seed: 5 })).rejects.toThrow();
    await db.saveReplay({ id: "r3", matchId: "m1", accountId: "a2", inputLog: "[]", seed: 5 });
    expect((await db.getReplayFor("m1", "a1"))?.id).toBe("r1");
  });
});

describe("deriveForVerify (B6 load shedding)", () => {
  function countingGate() {
    const gate = new ConcurrencyGate(4, 32);
    let runs = 0;
    const counted = {
      run<T>(fn: () => Promise<T>): Promise<T> {
        runs++;
        return gate.run(fn);
      },
    };
    return { counted, runs: () => runs };
  }
  const current = { N: 2 ** 15, r: 8, p: 3 };

  it("takes exactly one gate slot for current and legacy hashes alike", async () => {
    const calls: Array<{ N: number; p: number }> = [];
    const derive = async (c: { N: number; r: number; p: number }) => {
      calls.push({ N: c.N, p: c.p });
      return "key";
    };
    const g1 = countingGate();
    expect(await deriveForVerify(g1.counted, derive, current, current)).toBe("key");
    expect(g1.runs()).toBe(1);
    const g2 = countingGate();
    expect(await deriveForVerify(g2.counted, derive, { N: 2 ** 14, r: 8, p: 1 }, current)).toBe("key");
    expect(g2.runs()).toBe(1);
    // Legacy: real derivation first (its result is returned), then the padding.
    expect(calls).toEqual([
      { N: 2 ** 15, p: 3 },
      { N: 2 ** 14, p: 1 },
      { N: 2 ** 14, p: 5 },
    ]);
  });

  it("sheds load identically for every path (one queue position per verify)", async () => {
    const gate = new ConcurrencyGate(1, 0);
    let release!: () => void;
    const busy = gate.run(() => new Promise<void>((r) => (release = r)));
    const derive = async () => "k";
    await expect(deriveForVerify(gate, derive, current, current)).rejects.toBeInstanceOf(OverloadedError);
    await expect(deriveForVerify(gate, derive, { N: 2 ** 14, r: 8, p: 1 }, current)).rejects.toBeInstanceOf(OverloadedError);
    release();
    await busy;
  });
});

describe("AccountLoginGuard bookkeeping", () => {
  it("reads never create state: probing many e-mails leaves a throttled account throttled (R3-M1 PoC)", () => {
    const t = 0;
    const g = new AccountLoginGuard(() => t, async () => undefined, { ...LOGIN_LIMITS, maxAccounts: 1000 });
    for (let i = 0; i < 100; i++) g.reserve("victim@x", "unknown");
    expect(g.throttled("victim@x")).toBe(true);
    const capBefore = g.capWaitMs("victim@x", "unknown", true);
    expect(capBefore).toBeGreaterThan(0);
    for (let i = 0; i < 1000; i++) {
      expect(g.throttled("spray" + i)).toBe(false);
      expect(g.capWaitMs("spray" + i, "unknown", true)).toBe(0);
    }
    expect(g.size()).toBe(1);
    expect(g.throttled("victim@x")).toBe(true);
    expect(g.capWaitMs("victim@x", "unknown", true)).toBe(capBefore);
  });

  it("a spray of reservations never evicts hot accounts; new unknown keys fail closed (R3-M1)", () => {
    let t = 0;
    const g = new AccountLoginGuard(() => t, async () => undefined, { ...LOGIN_LIMITS, maxAccounts: 3 });
    for (let i = 0; i < LOGIN_LIMITS.threshold; i++) g.reserve("victim", "unknown");
    // The victim is not touched again while the spray runs.
    g.reserve("spray0", "unknown");
    t += 1;
    g.reserve("spray1", "unknown");
    t += 1;
    for (let i = 2; i < 50; i++) {
      expect(() => g.reserve(`spray${i}`, "unknown")).toThrow(LoginGuardFullError);
      t += 1;
    }
    expect(g.size()).toBe(3);
    expect(g.throttled("victim")).toBe(true);
    // Known devices (server-signed token) are still let through when full.
    expect(() => g.reserve("owner-elsewhere", "known")).not.toThrow();
  });

  it("only cold entries (no attempt within the last hour) make room", () => {
    let t = 0;
    const g = new AccountLoginGuard(() => t, async () => undefined, { ...LOGIN_LIMITS, maxAccounts: 2 });
    g.reserve("old", "unknown");
    t = 50 * 60_000; // within the 15-minute threshold window of the check below
    for (let i = 0; i < LOGIN_LIMITS.threshold; i++) g.reserve("victim", "unknown");
    expect(() => g.reserve("new1", "unknown")).toThrow(LoginGuardFullError);
    t = 60 * 60_000 + 1; // "old" is cold now, the victim is not
    expect(() => g.reserve("new1", "unknown")).not.toThrow();
    expect(() => g.reserve("new2", "unknown")).toThrow(LoginGuardFullError);
    expect(g.throttled("victim")).toBe(true);
  });

  it("a successful login frees its slot again", () => {
    const g = new AccountLoginGuard(() => 0, async () => undefined, { ...LOGIN_LIMITS, maxAccounts: 1 });
    const r = g.reserve("owner", "unknown");
    g.release(r);
    expect(g.size()).toBe(0);
    expect(() => g.reserve("other", "unknown")).not.toThrow();
  });

  it("bounds the stored failures per account", () => {
    const g = new AccountLoginGuard(() => 0, async () => undefined, { ...LOGIN_LIMITS, maxEntriesPerAccount: 5 });
    for (let i = 0; i < 50; i++) g.reserve("a", "unknown");
    expect(g.capWaitMs("a", "unknown", true)).toBe(0); // only 5 kept, below the cap of 100
    expect(g.throttled("a")).toBe(false);
  });
});
