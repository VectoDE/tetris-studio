import { describe, expect, it } from "vitest";
import { InMemoryDatabase } from "./db";
import { bodyLimitFor, createApi, LOGIN_SOFT_DELAY_MAX_MS, type ApiRequest } from "./httpApi";
import { fakeHasher, testTokens } from "./testSupport";
import { defaultInventory } from "../progression/cosmetics";
import { emptyCareer, type PlayerSave } from "../progression/cloudSave";
import { ReplayRecorder, serializeReplay, simulateReplay } from "../replay/replay";
import { RANKED_RULES } from "./replayService";
import { OverloadedError } from "./concurrency";

function setup(extra: Partial<Parameters<typeof createApi>[0]> = {}) {
  const db = new InMemoryDatabase();
  let n = 0;
  let t = 1_000_000;
  const revocations: Array<{ sessionIds?: string[]; accountId?: string }> = [];
  const api = createApi({
    db,
    hasher: fakeHasher(),
    tokens: testTokens,
    newId: () => `id${++n}`,
    now: () => t,
    log: () => undefined,
    onSessionsRevoked: (e) => revocations.push(e),
    ...extra,
  });
  const call = (r: Partial<ApiRequest> & { method: string; path: string }) =>
    api({ headers: {}, body: "", ip: "1.2.3.4", ...r });
  const advance = (ms: number) => {
    t += ms;
  };
  return { db, api, call, advance, revocations };
}

async function registerAndLogin(call: ReturnType<typeof setup>["call"], email: string, username: string) {
  const reg = await call({
    method: "POST",
    path: "/auth/register",
    body: JSON.stringify({ email, username, password: "supersecret" }),
  });
  expect(reg.status).toBe(202);
  const res = await call({ method: "POST", path: "/auth/login", body: JSON.stringify({ email, password: "supersecret" }) });
  expect(res.status).toBe(200);
  const body = res.body as { accountId: string; token: string };
  return { accountId: body.accountId, auth: { authorization: `Bearer ${body.token}` } };
}

function save(updatedAt: number, level: number): PlayerSave {
  return {
    version: 1,
    updatedAt,
    progress: { level, xp: 0 },
    inventory: defaultInventory(),
    career: emptyCareer(),
    unlockedAchievements: [],
    settings: null,
  };
}

describe("httpApi: authentication", () => {
  it("login returns a bearer token; wrong password and unknown e-mail look identical", async () => {
    const { call } = setup();
    await registerAndLogin(call, "a@b.com", "alice");
    const wrong = await call({ method: "POST", path: "/auth/login", body: JSON.stringify({ email: "a@b.com", password: "nope-nope" }) });
    const unknown = await call({ method: "POST", path: "/auth/login", body: JSON.stringify({ email: "x@y.com", password: "nope-nope" }) });
    expect(wrong).toEqual(unknown);
    expect(wrong.status).toBe(401);
  });

  it("registering an existing e-mail gives the same answer as a new one", async () => {
    const { call } = setup();
    await registerAndLogin(call, "a@b.com", "alice");
    const again = await call({
      method: "POST",
      path: "/auth/register",
      body: JSON.stringify({ email: "A@B.com", username: "mallory", password: "supersecret" }),
    });
    expect(again).toEqual({ status: 202, body: { ok: true }, headers: undefined });
  });

  it("backs off failed logins per (e-mail, client network)", async () => {
    const { call, advance } = setup();
    await registerAndLogin(call, "a@b.com", "alice");
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push((await call({ method: "POST", path: "/auth/login", body: JSON.stringify({ email: "a@b.com", password: "guess" + i }) })).status);
    }
    // 3 free failures, the 4th is counted, then the backoff applies.
    expect(statuses).toEqual([401, 401, 401, 401, 429, 429]);
    advance(1000);
    expect((await call({ method: "POST", path: "/auth/login", body: JSON.stringify({ email: "a@b.com", password: "guess" }) })).status).toBe(401);
    // The wait doubles after every further failure.
    const next = await call({ method: "POST", path: "/auth/login", body: JSON.stringify({ email: "a@b.com", password: "guess" }) });
    expect(next.status).toBe(429);
    expect(next.headers?.["retry-after"]).toBe("2");
  });

  it("an attacker elsewhere cannot lock the owner out (B3)", async () => {
    const { call } = setup();
    await registerAndLogin(call, "a@b.com", "alice");
    for (let i = 0; i < 10; i++) {
      await call({ method: "POST", path: "/auth/login", ip: "6.6.6.6", body: JSON.stringify({ email: "a@b.com", password: "x" + i }) });
    }
    const owner = await call({ method: "POST", path: "/auth/login", ip: "203.0.113.9", body: JSON.stringify({ email: "a@b.com", password: "supersecret" }) });
    expect(owner.status).toBe(200);
  });

  it("parallel guesses cannot slip past the backoff (attempt reserved before the check)", async () => {
    const { call } = setup();
    await registerAndLogin(call, "a@b.com", "alice");
    const out = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        call({ method: "POST", path: "/auth/login", body: JSON.stringify({ email: "a@b.com", password: "p" + i }) }),
      ),
    );
    expect(out.filter((r) => r.status === 401)).toHaveLength(4);
    expect(out.filter((r) => r.status === 429)).toHaveLength(6);
  });

  it("with a challenge configured, limits distributed guessing per account (cap 30 s)", async () => {
    const { call, advance } = setup({ verifyChallenge: async () => false });
    await registerAndLogin(call, "a@b.com", "alice");
    const guess = (i: number) =>
      call({ method: "POST", path: "/auth/login", ip: `198.51.100.${i}`, body: JSON.stringify({ email: "a@b.com", password: "g" + i }) });
    const statuses: number[] = [];
    for (let i = 1; i <= 25; i++) statuses.push((await guess(i)).status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(21);
    expect(statuses.slice(21)).toEqual([429, 429, 429, 429]);
    // Many more failures (spread over time) never push the wait beyond 30 s.
    for (let i = 0; i < 20; i++) {
      advance(30_000);
      await guess(100 + i);
    }
    const blocked = await guess(200);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers?.["retry-after"])).toBeLessThanOrEqual(30);
    expect(blocked.body).toMatchObject({ challenge: "required" });
  });

  const distributedGuesses = async (call: ReturnType<typeof setup>["call"], n: number, from = 1) => {
    for (let i = from; i < from + n; i++) {
      await call({ method: "POST", path: "/auth/login", ip: `198.51.100.${i}`, body: JSON.stringify({ email: "a@b.com", password: "g" + i }) });
    }
  };

  it("without a challenge the account is never blocked, only slowed down (capped)", async () => {
    const delays: number[] = [];
    const { call, advance } = setup({ sleep: async (ms) => void delays.push(ms) });
    await registerAndLogin(call, "a@b.com", "alice");
    await distributedGuesses(call, 21);
    for (let i = 0; i < 8; i++) {
      advance(30_000);
      await distributedGuesses(call, 1, 100 + i);
    }
    const owner = await call({ method: "POST", path: "/auth/login", ip: "203.0.113.9", body: JSON.stringify({ email: "a@b.com", password: "supersecret" }) });
    expect(owner.status).toBe(200);
    expect(delays.length).toBeGreaterThan(0);
    expect(Math.max(...delays)).toBeLessThanOrEqual(LOGIN_SOFT_DELAY_MAX_MS);
  });

  it("networks and devices that logged in before skip the account limit", async () => {
    const { call } = setup({ verifyChallenge: async () => false });
    await registerAndLogin(call, "a@b.com", "alice"); // from 1.2.3.4
    const device = "dev_" + "x".repeat(28);
    const fromDevice = await call({
      method: "POST",
      path: "/auth/login",
      ip: "192.0.2.50",
      body: JSON.stringify({ email: "a@b.com", password: "supersecret", deviceId: device }),
    });
    expect(fromDevice.status).toBe(200);
    await distributedGuesses(call, 25);
    const login = (ip: string, extra: Record<string, string> = {}) =>
      call({ method: "POST", path: "/auth/login", ip, body: JSON.stringify({ email: "a@b.com", password: "supersecret", ...extra }) });
    expect((await login("203.0.113.9")).status).toBe(429); // unknown network
    expect((await login("1.2.3.4")).status).toBe(200); // known network
    expect((await login("203.0.113.10", { deviceId: device })).status).toBe(200); // known device
  });

  it("attempts while the account is throttled do not restart its window", async () => {
    const { call, advance } = setup({ verifyChallenge: async () => false });
    await registerAndLogin(call, "a@b.com", "alice");
    await distributedGuesses(call, 21); // 21 counted -> 1 s throttle
    const retryAfter = async (i: number) =>
      (await call({ method: "POST", path: "/auth/login", ip: `198.51.100.${i}`, body: JSON.stringify({ email: "a@b.com", password: "x" }) }))
        .status;
    expect(await retryAfter(50)).toBe(429);
    advance(500);
    expect(await retryAfter(51)).toBe(429);
    advance(500);
    // The window started at the 21st failure, not at the throttled attempts.
    expect(await retryAfter(52)).toBe(401);
  });

  it("only networks that are not throttled themselves count towards the account", async () => {
    const { call } = setup({ verifyChallenge: async () => false });
    await registerAndLogin(call, "a@b.com", "alice");
    // One network hammers: only its 4 unthrottled attempts count.
    for (let i = 0; i < 10; i++) {
      await call({ method: "POST", path: "/auth/login", ip: "6.6.6.6", body: JSON.stringify({ email: "a@b.com", password: "h" + i }) });
    }
    // 4 + 17 = 21 counted: had the 6 throttled attempts counted, the last ones would be 429.
    const spread: number[] = [];
    for (let i = 1; i <= 17; i++) {
      spread.push(
        (await call({ method: "POST", path: "/auth/login", ip: `198.51.100.${i}`, body: JSON.stringify({ email: "a@b.com", password: "s" + i }) }))
          .status,
      );
    }
    expect(spread.every((s) => s === 401)).toBe(true);
    const statuses: number[] = [];
    for (let i = 0; i < 2; i++) {
      statuses.push(
        (await call({ method: "POST", path: "/auth/login", ip: `198.51.100.${200 + i}`, body: JSON.stringify({ email: "a@b.com", password: "z" }) }))
          .status,
      );
    }
    expect(statuses).toEqual([429, 429]);
  });

  it("a solved challenge lets the owner past the per-account limit", async () => {
    const { call } = setup({ verifyChallenge: async (token) => token === "human" });
    await registerAndLogin(call, "a@b.com", "alice");
    for (let i = 1; i <= 22; i++) {
      await call({ method: "POST", path: "/auth/login", ip: `198.51.100.${i}`, body: JSON.stringify({ email: "a@b.com", password: "g" + i }) });
    }
    const owner = (extra: Record<string, string>) =>
      call({ method: "POST", path: "/auth/login", ip: "203.0.113.9", body: JSON.stringify({ email: "a@b.com", password: "supersecret", ...extra }) });
    const without = await owner({});
    expect(without.status).toBe(429);
    expect(without.body).toMatchObject({ challenge: "required" });
    expect((await owner({ challengeToken: "bot" })).status).toBe(429);
    expect((await owner({ challengeToken: "human" })).status).toBe(200);
  });

  it("successful logins do not count towards the backoff", async () => {
    const { call } = setup();
    await registerAndLogin(call, "a@b.com", "alice");
    for (let i = 0; i < 10; i++) {
      const r = await call({ method: "POST", path: "/auth/login", body: JSON.stringify({ email: "a@b.com", password: "supersecret" }) });
      expect(r.status).toBe(200);
    }
  });

  it("treats a whole IPv6 /64 as one client for rate limits (B4)", async () => {
    const { call } = setup();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await call({
        method: "POST",
        path: "/auth/register",
        ip: `2001:db8:1:2::${(i + 1).toString(16)}`,
        body: JSON.stringify({ email: `v6${i}@b.com`, username: `vsix${i}`, password: "supersecret" }),
      });
      statuses.push(r.status);
    }
    expect(statuses[5]).toBe(429);
    const otherNet = await call({
      method: "POST",
      path: "/auth/register",
      ip: "2001:db8:1:3::1",
      body: JSON.stringify({ email: "v6x@b.com", username: "vsixx", password: "supersecret" }),
    });
    expect(otherNet.status).toBe(202);
  });

  it("answers 503 instead of queueing when password hashing is overloaded (B6)", async () => {
    const hasher = fakeHasher();
    hasher.verify = async () => {
      throw new OverloadedError("password hashing");
    };
    const { call } = setup({ hasher });
    const r = await call({ method: "POST", path: "/auth/login", body: JSON.stringify({ email: "a@b.com", password: "whatever1" }) });
    expect(r.status).toBe(503);
    expect(r.headers?.["retry-after"]).toBe("1");
  });

  it("rate-limits registrations per IP", async () => {
    const { call } = setup();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await call({
        method: "POST",
        path: "/auth/register",
        body: JSON.stringify({ email: `u${i}@b.com`, username: `user${i}`, password: "supersecret" }),
      });
      statuses.push(r.status);
    }
    expect(statuses.slice(0, 5)).toEqual([202, 202, 202, 202, 202]);
    expect(statuses[5]).toBe(429);
  });

  it("logout revokes the token and asks the runtime to drop its sockets", async () => {
    const { call, revocations } = setup();
    const a = await registerAndLogin(call, "a@b.com", "alice");
    expect((await call({ method: "POST", path: "/auth/logout", headers: a.auth })).status).toBe(204);
    expect((await call({ method: "GET", path: "/save", headers: a.auth })).status).toBe(401);
    expect(revocations).toEqual([{ sessionIds: [await testTokens.hashToken(a.auth.authorization.slice(7))] }]);
  });

  it("logout-all signs the account out everywhere (B5)", async () => {
    const { call, revocations } = setup();
    const a = await registerAndLogin(call, "a@b.com", "alice");
    const second = await call({ method: "POST", path: "/auth/login", body: JSON.stringify({ email: "a@b.com", password: "supersecret" }) });
    const secondAuth = { authorization: `Bearer ${(second.body as { token: string }).token}` };
    const bob = await registerAndLogin(call, "b@b.com", "bobby");
    expect((await call({ method: "POST", path: "/auth/logout-all" })).status).toBe(401);
    expect((await call({ method: "POST", path: "/auth/logout-all", headers: a.auth })).status).toBe(204);
    expect((await call({ method: "GET", path: "/save", headers: a.auth })).status).toBe(401);
    expect((await call({ method: "GET", path: "/save", headers: secondAuth })).status).toBe(401);
    expect((await call({ method: "GET", path: "/save", headers: bob.auth })).status).toBe(404);
    expect(revocations.at(-1)).toMatchObject({ accountId: a.accountId });
    expect(revocations.at(-1)?.sessionIds).toHaveLength(2);
  });
});

describe("httpApi: cloud save authorisation (IDOR)", () => {
  it("requires a session", async () => {
    const { call } = setup();
    expect((await call({ method: "GET", path: "/save" })).status).toBe(401);
    expect((await call({ method: "POST", path: "/save", body: JSON.stringify(save(1, 1)) })).status).toBe(401);
    expect((await call({ method: "GET", path: "/save", headers: { authorization: "Bearer " + "0".repeat(64) } })).status).toBe(401);
  });

  it("each account only ever reads and writes its own save", async () => {
    const { call } = setup();
    const alice = await registerAndLogin(call, "a@b.com", "alice");
    const bob = await registerAndLogin(call, "b@b.com", "bobby");
    expect((await call({ method: "POST", path: "/save", headers: alice.auth, body: JSON.stringify(save(100, 7)) })).status).toBe(200);
    // The old per-id route no longer exists, so a foreign account id is useless.
    expect((await call({ method: "GET", path: `/save/${alice.accountId}`, headers: bob.auth })).status).toBe(404);
    expect((await call({ method: "GET", path: "/save", headers: bob.auth })).status).toBe(404);
    const mine = await call({ method: "GET", path: "/save", headers: alice.auth });
    expect((mine.body as PlayerSave).progress.level).toBe(7);
  });

  it("rejects malformed saves", async () => {
    const { call } = setup();
    const alice = await registerAndLogin(call, "a@b.com", "alice");
    const r = await call({ method: "POST", path: "/save", headers: alice.auth, body: JSON.stringify({ version: 1 }) });
    expect(r.status).toBe(422);
  });
});

describe("httpApi: replays", () => {
  function replayFor(seed: number) {
    const rec = new ReplayRecorder({ seed, physics: "modern", ...RANKED_RULES });
    for (let i = 0; i < 4; i++) {
      rec.record("hardDrop");
      for (let f = 0; f < 4; f++) rec.tick();
    }
    const replay = rec.build();
    const res = simulateReplay(replay);
    return { replay: serializeReplay(replay), claimed: { score: res.score, lines: res.lines, checksum: res.checksum } };
  }

  it("requires login and takes the account from the session, not the body", async () => {
    const { call, db } = setup();
    const alice = await registerAndLogin(call, "a@b.com", "alice");
    await db.saveMatch({ id: "m1", mode: "ranked", seed: 77, startedAt: 0, endedAt: 1, winnerId: alice.accountId, playerIds: [alice.accountId, "other"] });
    const body = JSON.stringify({ matchId: "m1", accountId: "someone-else", ...replayFor(77) });
    expect((await call({ method: "POST", path: "/replay", body })).status).toBe(401);
    const ok = await call({ method: "POST", path: "/replay", headers: alice.auth, body });
    expect(ok.status).toBe(200);
    const stored = await db.getReplay("id2");
    expect(stored?.accountId).toBe(alice.accountId);
  });

  it("accepts one replay per match and account, then 409 (B1)", async () => {
    const { call, db } = setup();
    const alice = await registerAndLogin(call, "a@b.com", "alice");
    await db.saveMatch({ id: "m9", mode: "ranked", seed: 9, startedAt: 0, endedAt: 1, winnerId: null, playerIds: [alice.accountId, "x"] });
    const body = JSON.stringify({ matchId: "m9", ...replayFor(9) });
    expect((await call({ method: "POST", path: "/replay", headers: alice.auth, body })).status).toBe(200);
    expect((await call({ method: "POST", path: "/replay", headers: alice.auth, body })).status).toBe(409);
  });

  it("rejects replays for matches the account did not play", async () => {
    const { call, db } = setup();
    const bob = await registerAndLogin(call, "b@b.com", "bobby");
    await db.saveMatch({ id: "m2", mode: "ranked", seed: 5, startedAt: 0, endedAt: 1, winnerId: null, playerIds: ["x", "y"] });
    const r = await call({ method: "POST", path: "/replay", headers: bob.auth, body: JSON.stringify({ matchId: "m2", ...replayFor(5) }) });
    expect(r.status).toBe(403);
  });
});

describe("httpApi: robustness", () => {
  it("returns 500 instead of crashing when the database fails", async () => {
    const { db, call } = setup();
    db.getProfile = async () => {
      throw new Error("db down");
    };
    expect((await call({ method: "GET", path: "/profile/abc" })).status).toBe(500);
  });

  it("telemetry ignores a client-supplied accountId", async () => {
    const { call, db } = setup();
    let stored: string | null = "unset";
    db.recordTelemetry = async (e) => {
      stored = e.accountId;
    };
    const r = await call({ method: "POST", path: "/telemetry", body: JSON.stringify({ event: "game_start", accountId: "victim" }) });
    expect(r.status).toBe(202);
    expect(stored).toBeNull();
  });

  it("has tight body limits per route and none for unknown routes", () => {
    expect(bodyLimitFor("POST", "/auth/login")).toBe(4096);
    expect(bodyLimitFor("POST", "/telemetry")).toBe(8192);
    expect(bodyLimitFor("GET", "/save")).toBe(0);
    expect(bodyLimitFor("POST", "/nope")).toBe(0);
  });

  it("unknown routes are 404", async () => {
    const { call } = setup();
    expect((await call({ method: "GET", path: "/metrics" })).status).toBe(404);
  });
});
