import { describe, expect, it } from "vitest";
import { InMemoryDatabase } from "./db";
import { bodyLimitFor, createApi, type ApiRequest } from "./httpApi";
import { fakeHasher, testTokens } from "./testSupport";
import { defaultInventory } from "../progression/cosmetics";
import { emptyCareer, type PlayerSave } from "../progression/cloudSave";
import { ReplayRecorder, serializeReplay, simulateReplay } from "../replay/replay";
import { RANKED_RULES } from "./replayService";

function setup() {
  const db = new InMemoryDatabase();
  let n = 0;
  let t = 1_000_000;
  const api = createApi({
    db,
    hasher: fakeHasher(),
    tokens: testTokens,
    newId: () => `id${++n}`,
    now: () => t,
    log: () => undefined,
  });
  const call = (r: Partial<ApiRequest> & { method: string; path: string }) =>
    api({ headers: {}, body: "", ip: "1.2.3.4", ...r });
  const advance = (ms: number) => {
    t += ms;
  };
  return { db, api, call, advance };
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

  it("rate-limits login attempts per e-mail", async () => {
    const { call } = setup();
    await registerAndLogin(call, "a@b.com", "alice");
    let last = 0;
    for (let i = 0; i < 6; i++) {
      last = (await call({ method: "POST", path: "/auth/login", body: JSON.stringify({ email: "a@b.com", password: "guess" + i }) })).status;
    }
    expect(last).toBe(429);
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

  it("logout revokes the token", async () => {
    const { call } = setup();
    const a = await registerAndLogin(call, "a@b.com", "alice");
    expect((await call({ method: "POST", path: "/auth/logout", headers: a.auth })).status).toBe(204);
    expect((await call({ method: "GET", path: "/save", headers: a.auth })).status).toBe(401);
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
