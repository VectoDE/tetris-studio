import { describe, expect, it } from "vitest";
import { InMemoryDatabase } from "./db";
import { bodyLimitFor, createApi, type ApiRequest } from "./httpApi";
import { DEVICE_TOKEN_TTL_MS, issueDeviceToken, LOGIN_LIMITS, verifyDeviceToken } from "./loginGuard";
import { fakeHasher, testTokens } from "./testSupport";
import { setAccountPassword } from "./accountService";
import { defaultInventory } from "../progression/cosmetics";
import { emptyCareer, type PlayerSave } from "../progression/cloudSave";
import { ReplayRecorder, serializeReplay, simulateReplay } from "../replay/replay";
import { RANKED_RULES } from "./replayService";
import { OverloadedError } from "./concurrency";
import type { MailMessage } from "./accountMail";
import { purgeAccountTokens, RESET_TOKEN_TTL_MS, UNVERIFIED_ACCOUNT_TTL_MS, VERIFY_TOKEN_TTL_MS } from "./accountTokens";

/** Token from the link of an account e-mail ("...#token=<64 hex>"). */
function tokenFromMail(m: MailMessage | undefined): string {
  const t = /#token=([0-9a-f]{64})/.exec(m?.text ?? "")?.[1];
  if (!t) throw new Error("no token link in e-mail");
  return t;
}

/**
 * `autoVerify` (default true): after a successful registration the test
 * client opens the confirmation link from the e-mail, like a real user, so
 * tests about other features start with a usable account.
 */
function setup(extra: Partial<Parameters<typeof createApi>[0]> = {}, { autoVerify = true } = {}) {
  const db = new InMemoryDatabase();
  const mails: MailMessage[] = [];
  const tasks: Promise<void>[] = [];
  /** Waits for every queued background task (e-mails). */
  const settle = async () => {
    while (tasks.length) await Promise.all(tasks.splice(0));
  };
  let n = 0;
  let t = 1_000_000;
  const revocations: Array<{ sessionIds?: string[]; accountId?: string }> = [];
  // Serialised login checks "sleep" on the fake clock.
  const sleeps: number[] = [];
  const api = createApi({
    db,
    hasher: fakeHasher(),
    tokens: testTokens,
    newId: () => `id${++n}`,
    now: () => t,
    log: () => undefined,
    onSessionsRevoked: (e) => revocations.push(e),
    mailer: {
      send: async (m) => {
        mails.push(m);
      },
    },
    accountLinkBase: "https://play.example",
    background: (task) => {
      tasks.push(task());
    },
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
    ...extra,
  });
  const raw = (r: Partial<ApiRequest> & { method: string; path: string }) =>
    api({ headers: {}, body: "", ip: "1.2.3.4", ...r });
  const call = async (r: Partial<ApiRequest> & { method: string; path: string }) => {
    const before = mails.length;
    const res = await raw(r);
    if (autoVerify && r.method === "POST" && r.path === "/auth/register" && res.status === 202) {
      await settle();
      const m = mails.slice(before).find((x) => x.subject.startsWith("Confirm"));
      if (m) {
        const v = await raw({ method: "POST", path: "/auth/verify", ip: "192.0.2.250", body: JSON.stringify({ token: tokenFromMail(m) }) });
        expect(v.status).toBe(200);
      }
    }
    return res;
  };
  const advance = (ms: number) => {
    t += ms;
  };
  return { db, api, call, raw, advance, revocations, sleeps, mails, settle, now: () => t };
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

const sign = async (d: string) => testTokens.hashToken("server-secret|" + d);
const otherSign = async (d: string) => testTokens.hashToken("attacker-secret|" + d);
const ipFor = (i: number) => `10.${(i >> 8) & 255}.${i & 255}.7`;
type Call = ReturnType<typeof setup>["call"];

/** Wrong-password attempt for a@b.com from its own network (no per-network backoff). */
const guess = (call: Call, i: number, extra: Record<string, string> = {}) =>
  call({ method: "POST", path: "/auth/login", ip: ipFor(i), body: JSON.stringify({ email: "a@b.com", password: "guess" + i, ...extra }) });

const ownerLogin = (call: Call, ip: string, extra: Record<string, string> = {}) =>
  call({ method: "POST", path: "/auth/login", ip, body: JSON.stringify({ email: "a@b.com", password: "supersecret", ...extra }) });

/** Registers a@b.com and returns the device token of the owner's first login. */
async function deviceTokenFor(call: Call): Promise<string> {
  await call({ method: "POST", path: "/auth/register", body: JSON.stringify({ email: "a@b.com", username: "alice", password: "supersecret" }) });
  const res = await ownerLogin(call, "198.18.0.1");
  expect(res.status).toBe(200);
  const token = (res.body as { deviceToken?: string }).deviceToken;
  expect(typeof token).toBe("string");
  return token as string;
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

  it("device tokens: only an unexpired token signed for exactly this account and generation is accepted", async () => {
    const t0 = 5_000_000;
    const nonce = "0123456789abcdef0123456789abcdef";
    const acct = { id: "id1", deviceGeneration: 0 };
    const token = await issueDeviceToken(sign, acct, "a@b.com", nonce, t0);
    expect(token).not.toBeNull();
    expect(await verifyDeviceToken(sign, token, "a@b.com", acct, t0 + 1)).toBe(true);
    expect(await verifyDeviceToken(sign, token, "a@b.com", { id: "id1" }, t0 + 1)).toBe(true); // missing = 0
    expect(await verifyDeviceToken(sign, token, "c@d.com", acct, t0 + 1)).toBe(false); // other e-mail
    expect(await verifyDeviceToken(sign, token, "a@b.com", { id: "id1", deviceGeneration: 1 }, t0 + 1)).toBe(false); // revoked
    expect(await verifyDeviceToken(sign, token, "a@b.com", { id: "id9", deviceGeneration: 0 }, t0 + 1)).toBe(false); // account re-created
    expect(await verifyDeviceToken(sign, token, "a@b.com", null, t0 + 1)).toBe(false); // account deleted
    expect(await verifyDeviceToken(sign, token, "a@b.com", acct, t0 + DEVICE_TOKEN_TTL_MS)).toBe(false); // expired
    expect(await verifyDeviceToken(otherSign, token, "a@b.com", acct, t0 + 1)).toBe(false); // other secret
    const [id, n, exp, mac] = (token as string).split(".");
    const flipped = (mac[0] === "0" ? "1" : "0") + mac.slice(1);
    expect(await verifyDeviceToken(sign, [id, n, exp, flipped].join("."), "a@b.com", acct, t0 + 1)).toBe(false);
    expect(await verifyDeviceToken(sign, [id, n, String(Number(exp) + 1), mac].join("."), "a@b.com", acct, t0 + 1)).toBe(false);
    expect(await verifyDeviceToken(sign, "my-laptop-0123456789", "a@b.com", acct, t0 + 1)).toBe(false);
    expect(await verifyDeviceToken(sign, undefined, "a@b.com", acct, t0 + 1)).toBe(false);
  });

  it("sign out everywhere invalidates device tokens", async () => {
    const { call } = setup({ signDevice: sign, verifyChallenge: async () => false });
    const ownerToken = await deviceTokenFor(call);
    for (let i = 1; i <= LOGIN_LIMITS.threshold; i++) await guess(call, i);
    const res = await ownerLogin(call, "203.0.113.9", { deviceToken: ownerToken });
    expect(res.status).toBe(200);
    const fresh = (res.body as { deviceToken: string }).deviceToken;
    const auth = { authorization: `Bearer ${(res.body as { token: string }).token}` };
    expect((await call({ method: "POST", path: "/auth/logout-all", headers: auth })).status).toBe(204);
    for (const deviceToken of [ownerToken, fresh]) {
      const r = await ownerLogin(call, "203.0.113.9", { deviceToken });
      expect(r.status).toBe(429);
      expect(r.body).toMatchObject({ challenge: "required" });
    }
  });

  it("a password change invalidates device tokens and sessions", async () => {
    const hasher = fakeHasher();
    const { call, db } = setup({ hasher, signDevice: sign, verifyChallenge: async () => false });
    const ownerToken = await deviceTokenFor(call);
    const session = await ownerLogin(call, "198.18.0.1", { deviceToken: ownerToken });
    const auth = { authorization: `Bearer ${(session.body as { token: string }).token}` };
    const account = await db.getAccountByEmail("a@b.com");
    expect(await setAccountPassword(db, hasher, account?.id ?? "", "short")).toBeNull();
    const revokedIds = await setAccountPassword(db, hasher, account?.id ?? "", "brand-new-secret");
    expect(revokedIds?.length).toBe(2);
    expect((await call({ method: "GET", path: "/save", headers: auth })).status).toBe(401);
    for (let i = 1; i <= LOGIN_LIMITS.threshold; i++) await guess(call, i);
    const r = await call({
      method: "POST",
      path: "/auth/login",
      ip: "198.18.0.1",
      body: JSON.stringify({ email: "a@b.com", password: "brand-new-secret", deviceToken: ownerToken }),
    });
    expect(r.status).toBe(429);
    expect(r.body).toMatchObject({ challenge: "required" });
  });

  it("a device token of a deleted account does not fit a new account with the same e-mail", async () => {
    const { call, db } = setup({ signDevice: sign, verifyChallenge: async () => false });
    const ownerToken = await deviceTokenFor(call);
    for (let i = 1; i <= LOGIN_LIMITS.threshold; i++) await guess(call, i);
    // Deleted and registered again: same e-mail, new account id (generation starts at 0 again).
    const old = await db.getAccountByEmail("a@b.com");
    db.getAccountByEmail = async () => (old ? { ...old, id: "re-created-id", deviceGeneration: 0 } : null);
    const r = await ownerLogin(call, "203.0.113.9", { deviceToken: ownerToken });
    expect(r.status).toBe(429);
    expect(r.body).toMatchObject({ challenge: "required" });
  });

  it("unknown devices: every failure counts, also while throttled; checks are serialised with a growing pause", async () => {
    const { call, sleeps } = setup();
    await registerAndLogin(call, "a@b.com", "alice");
    for (let i = 1; i <= LOGIN_LIMITS.threshold; i++) expect((await guess(call, i)).status).toBe(401);
    expect(sleeps).toEqual([]);
    const throttled: number[] = [];
    for (let i = 100; i < 107; i++) throttled.push((await guess(call, i)).status);
    // Each throttled attempt still gets a password check (401) and counts: the pause keeps doubling.
    expect(throttled.every((x) => x === 401)).toBe(true);
    expect(sleeps).toEqual([2000, 4000, 8000, 16000, 30000, 30000]);
  });

  it("without a challenge: hard cap for unknown devices, the owner's known device still gets in", async () => {
    const { call } = setup({ signDevice: sign });
    const ownerToken = await deviceTokenFor(call);
    const statuses: number[] = [];
    for (let i = 1; i <= LOGIN_LIMITS.unknownHardCapPerHour + 5; i++) statuses.push((await guess(call, i)).status);
    expect(statuses.filter((x) => x === 401)).toHaveLength(LOGIN_LIMITS.unknownHardCapPerHour);
    expect(statuses.slice(-5)).toEqual([429, 429, 429, 429, 429]);
    // Unknown device with the right password: blocked as well (cap reached) ...
    expect((await ownerLogin(call, "203.0.113.9")).status).toBe(429);
    // ... the owner's known device is not.
    expect((await ownerLogin(call, "203.0.113.9", { deviceToken: ownerToken })).status).toBe(200);
  });

  it("parallel unknown attempts are booked before the check and run one at a time once throttled", async () => {
    const hasher = fakeHasher();
    const verify = hasher.verify.bind(hasher);
    let inflight = 0;
    let maxInflight = 0;
    hasher.verify = async (pw, stored) => {
      inflight++;
      maxInflight = Math.max(maxInflight, inflight);
      await new Promise((r) => setTimeout(r, 1));
      try {
        return await verify(pw, stored);
      } finally {
        inflight--;
      }
    };
    const { call, sleeps } = setup({ hasher });
    await registerAndLogin(call, "a@b.com", "alice");
    // 10 parallel attempts fill the threshold; they are checked concurrently.
    await Promise.all(Array.from({ length: LOGIN_LIMITS.threshold }, (_, i) => guess(call, i + 1)));
    maxInflight = 0;
    // 12 more in parallel: at most 8 may wait, the rest get 429; the 8 run strictly one after another.
    const out = await Promise.all(Array.from({ length: 12 }, (_, i) => guess(call, 50 + i)));
    expect(out.filter((r) => r.status === 429)).toHaveLength(12 - LOGIN_LIMITS.maxQueuedPerAccount);
    expect(out.filter((r) => r.status === 401)).toHaveLength(LOGIN_LIMITS.maxQueuedPerAccount);
    expect(maxInflight).toBe(1);
    expect(sleeps.length).toBe(LOGIN_LIMITS.maxQueuedPerAccount - 1);
  });

  it("with a challenge: unknown devices must solve it from the threshold on, no hard cap", async () => {
    const { call, sleeps } = setup({ verifyChallenge: async (token) => token === "human" });
    await registerAndLogin(call, "a@b.com", "alice");
    for (let i = 1; i <= LOGIN_LIMITS.threshold; i++) await guess(call, i);
    const noChallenge = await guess(call, 200);
    expect(noChallenge.status).toBe(429);
    expect(noChallenge.body).toMatchObject({ challenge: "required" });
    expect((await guess(call, 201, { challengeToken: "bot" })).status).toBe(429);
    // Solved challenges are not capped per hour, but every failure still counts.
    for (let i = 0; i < LOGIN_LIMITS.unknownHardCapPerHour + 20; i++) {
      expect((await guess(call, 300 + i, { challengeToken: "human" })).status).toBe(401);
    }
    expect(sleeps).toEqual([]);
    expect((await ownerLogin(call, "203.0.113.9")).status).toBe(429);
    expect((await ownerLogin(call, "203.0.113.9", { challengeToken: "human" })).status).toBe(200);
  });

  it("hands the full client address to the challenge check and names the site key (S-02)", async () => {
    const seen: string[] = [];
    const { call } = setup({
      verifyChallenge: async (token, ip) => {
        seen.push(ip);
        return token === "human";
      },
      challengeSiteKey: "site-key-123",
    });
    await registerAndLogin(call, "a@b.com", "alice");
    for (let i = 1; i <= LOGIN_LIMITS.threshold; i++) await guess(call, i);
    const v6 = "2001:db8:1:2:aaaa:bbbb:cccc:dddd";
    expect((await ownerLogin(call, v6)).body).toMatchObject({ challenge: "required", siteKey: "site-key-123" });
    expect((await ownerLogin(call, v6, { challengeToken: "human" })).status).toBe(200);
    expect(seen).toEqual([v6]);
  });

  it("known devices skip the account throttle but have their own budget of failures", async () => {
    const { call, sleeps } = setup({ signDevice: sign });
    const ownerToken = await deviceTokenFor(call);
    for (let i = 1; i <= 30; i++) await guess(call, i); // strangers throttle the account
    const before = sleeps.length;
    expect((await ownerLogin(call, "198.18.0.1", { deviceToken: ownerToken })).status).toBe(200);
    expect(sleeps.length).toBe(before); // not queued behind the attackers
    // Someone holding the device token still cannot guess without limit.
    const known: number[] = [];
    for (let i = 1; i <= LOGIN_LIMITS.knownCapPerHour + 1; i++) {
      known.push((await guess(call, 1000 + i, { deviceToken: ownerToken })).status);
    }
    expect(known.filter((x) => x === 401)).toHaveLength(LOGIN_LIMITS.knownCapPerHour);
    expect(known.at(-1)).toBe(429);
  });

  it("a forged, foreign or made-up device token does not make a device known", async () => {
    const { call } = setup({ signDevice: sign, verifyChallenge: async () => false });
    const ownerToken = await deviceTokenFor(call);
    await call({ method: "POST", path: "/auth/register", body: JSON.stringify({ email: "b@b.com", username: "bobby", password: "supersecret" }) });
    const bob = await call({ method: "POST", path: "/auth/login", ip: "192.0.2.77", body: JSON.stringify({ email: "b@b.com", password: "supersecret" }) });
    const bobToken = (bob.body as { deviceToken: string }).deviceToken;
    for (let i = 1; i <= LOGIN_LIMITS.threshold; i++) await guess(call, i);
    const [id, n, exp, mac] = ownerToken.split(".");
    const forged = [id, n, exp, (mac[0] === "a" ? "b" : "a") + mac.slice(1)].join(".");
    const selfMade = await issueDeviceToken(otherSign, { id }, "a@b.com", n, 1_000_000);
    for (const deviceToken of [bobToken, forged, selfMade as string, "my-own-device-id-123456"]) {
      expect((await ownerLogin(call, "203.0.113.9", { deviceToken })).status).toBe(429);
    }
    expect((await ownerLogin(call, "203.0.113.9", { deviceToken: ownerToken })).status).toBe(200);
  });

  it("an e-mail spray cannot reset the limit of a throttled account (R3-M1)", async () => {
    const { call } = setup({
      verifyChallenge: async (token) => token === "human",
      loginLimits: { ...LOGIN_LIMITS, maxAccounts: 20 },
    });
    await registerAndLogin(call, "a@b.com", "alice");
    for (let i = 1; i <= LOGIN_LIMITS.threshold; i++) await guess(call, i);
    expect((await ownerLogin(call, "203.0.113.9")).body).toMatchObject({ challenge: "required" });
    // Input that cannot belong to any account: plain 401, the guard is not touched.
    const invalid = [
      { email: "no-at-sign", password: "pw" },
      { email: "x@y.com", password: "" },
      { email: "x@y.com", password: "p".repeat(257) },
      { email: 42, password: "pw" },
      { email: "a".repeat(250) + "@y.com", password: "pw" },
    ];
    for (const [i, body] of invalid.entries()) {
      const r = await call({ method: "POST", path: "/auth/login", ip: ipFor(400 + i), body: JSON.stringify(body) });
      expect(r).toEqual({ status: 401, body: { ok: false, reason: "invalid_credentials" }, headers: undefined });
    }
    // Valid-looking e-mails from many networks, the victim is never named.
    const spray: number[] = [];
    for (let i = 0; i < 60; i++) {
      const r = await call({ method: "POST", path: "/auth/login", ip: ipFor(500 + i), body: JSON.stringify({ email: `s${i}@x.com`, password: "pw" }) });
      spray.push(r.status);
    }
    // 19 free slots (the victim holds one), then fail-closed.
    expect(spray.filter((x) => x === 401)).toHaveLength(19);
    expect(spray.slice(19).every((x) => x === 429)).toBe(true);
    // The victim is still throttled: unknown devices still need the challenge.
    const after = await ownerLogin(call, "203.0.113.9");
    expect(after.status).toBe(429);
    expect(after.body).toMatchObject({ challenge: "required" });
    expect((await ownerLogin(call, "203.0.113.9", { challengeToken: "human" })).status).toBe(200);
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

  it("a 503 from the hashing pool gives the login bookings back (R3-L3)", async () => {
    const hasher = fakeHasher();
    const verify = hasher.verify.bind(hasher);
    let overloaded = true;
    hasher.verify = async (pw, stored) => {
      if (overloaded) throw new OverloadedError("password hashing");
      return verify(pw, stored);
    };
    const { call } = setup({ hasher, verifyChallenge: async () => false });
    await call({ method: "POST", path: "/auth/register", body: JSON.stringify({ email: "a@b.com", username: "alice", password: "supersecret" }) });
    // Same client network, more attempts than the free backoff and the account threshold.
    for (let i = 0; i < LOGIN_LIMITS.threshold + 2; i++) {
      expect((await ownerLogin(call, "198.18.0.1")).status).toBe(503);
    }
    overloaded = false;
    // Neither the per-network backoff nor the account throttle counted the 503s.
    expect((await ownerLogin(call, "198.18.0.1")).status).toBe(200);
    expect((await ownerLogin(call, "203.0.113.9")).status).toBe(200);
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

  it("logout is rate-limited per IP and only reports sessions that existed (R3-L1)", async () => {
    const { call, revocations } = setup();
    const unknown = { authorization: "Bearer " + "ab".repeat(32) };
    expect((await call({ method: "POST", path: "/auth/logout", headers: unknown })).status).toBe(204);
    expect(revocations).toEqual([]);
    const a = await registerAndLogin(call, "a@b.com", "alice");
    expect((await call({ method: "POST", path: "/auth/logout", headers: a.auth })).status).toBe(204);
    expect((await call({ method: "POST", path: "/auth/logout", headers: a.auth })).status).toBe(204);
    expect(revocations).toHaveLength(1); // the second logout found nothing to revoke
    const statuses: number[] = [];
    for (let i = 0; i < 30; i++) statuses.push((await call({ method: "POST", path: "/auth/logout", headers: unknown })).status);
    expect(statuses.filter((x) => x === 429).length).toBeGreaterThan(0);
    expect(statuses.at(-1)).toBe(429);
    // Another network is not affected.
    expect((await call({ method: "POST", path: "/auth/logout", ip: "5.6.7.8", headers: unknown })).status).toBe(204);
  });

  it("authenticated routes are rate-limited per IP before the session lookup (R3-I1)", async () => {
    const { call, db } = setup();
    let lookups = 0;
    const getSession = db.getSession.bind(db);
    db.getSession = async (h) => {
      lookups++;
      return getSession(h);
    };
    const bogus = { authorization: "Bearer " + "cd".repeat(32) };
    for (let i = 0; i < 300; i++) expect((await call({ method: "GET", path: "/save", headers: bogus })).status).toBe(401);
    expect(lookups).toBe(300);
    for (const r of [
      { method: "GET", path: "/save" },
      { method: "POST", path: "/save", body: "{}" },
      { method: "POST", path: "/replay", body: "{}" },
      { method: "POST", path: "/auth/logout-all" },
    ]) {
      expect((await call({ ...r, headers: bogus })).status).toBe(429);
    }
    expect(lookups).toBe(300); // no session lookup once the IP is limited
    expect((await call({ method: "GET", path: "/save", ip: "5.6.7.8", headers: bogus })).status).toBe(401);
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

  it("telemetry: purchase and match events need a session (R4-L2)", async () => {
    const { call, db } = setup();
    for (const event of ["purchase", "match_start", "match_end"]) {
      const r = await call({ method: "POST", path: "/telemetry", body: JSON.stringify({ event }) });
      expect(r.status).toBe(401);
      expect(r.headers?.["www-authenticate"]).toBe("Bearer");
      // A made-up token is no session either.
      const forged = await call({
        method: "POST",
        path: "/telemetry",
        headers: { authorization: "Bearer " + "ab".repeat(32) },
        body: JSON.stringify({ event }),
      });
      expect(forged.status).toBe(401);
      expect(await db.countTelemetry(event)).toBe(0);
    }
    const { auth } = await registerAndLogin(call, "buyer@example.com", "buyer");
    const ok = await call({ method: "POST", path: "/telemetry", headers: auth, body: JSON.stringify({ event: "purchase" }) });
    expect(ok.status).toBe(202);
    expect(await db.countTelemetry("purchase")).toBe(1);
  });

  it("telemetry: anonymous senders get a much lower limit than accounts (R4-L2)", async () => {
    const { call, advance } = setup();
    const anon = () => call({ method: "POST", path: "/telemetry", body: JSON.stringify({ event: "game_start" }) });
    for (let i = 0; i < 20; i++) expect((await anon()).status).toBe(202);
    const limited = await anon();
    expect(limited.status).toBe(429);
    expect(Number(limited.headers?.["retry-after"])).toBeGreaterThan(0);
    // Logged-in players on the same network still have their own budget.
    const { auth } = await registerAndLogin(call, "player@example.com", "player");
    const authed = () =>
      call({ method: "POST", path: "/telemetry", headers: auth, body: JSON.stringify({ event: "game_start" }) });
    for (let i = 0; i < 60; i++) expect((await authed()).status).toBe(202);
    expect((await authed()).status).toBe(429);
    advance(60_000);
    expect((await anon()).status).toBe(202);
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

describe("httpApi: e-mail confirmation and password reset (#18)", () => {
  const register = (call: Call, email = "a@b.com", username = "alice", password = "supersecret", ip = "1.2.3.4") =>
    call({ method: "POST", path: "/auth/register", ip, body: JSON.stringify({ email, username, password }) });
  const loginAs = (call: Call, email = "a@b.com", password = "supersecret") =>
    call({ method: "POST", path: "/auth/login", body: JSON.stringify({ email, password }) });
  const verify = (call: Call, token: unknown) => call({ method: "POST", path: "/auth/verify", body: JSON.stringify({ token }) });
  const resetRequest = (call: Call, email: unknown, ip = "1.2.3.4") =>
    call({ method: "POST", path: "/auth/reset-request", ip, body: JSON.stringify({ email }) });
  const reset = (call: Call, token: unknown, password: unknown) =>
    call({ method: "POST", path: "/auth/reset", body: JSON.stringify({ token, password }) });

  it("a new account cannot sign in before the link is opened; the link works once", async () => {
    const { call, mails, settle, db } = setup({}, { autoVerify: false });
    expect((await register(call, "Alice@B.com")).status).toBe(202);
    // The e-mail is sent after the answer (same timing as for known addresses).
    expect(mails).toHaveLength(0);
    await settle();
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe("alice@b.com");
    expect(mails[0].text).toMatch(/^https:\/\/play\.example\/account\/verify#token=[0-9a-f]{64}$/m);
    const before = await loginAs(call, "alice@b.com");
    expect(before).toMatchObject({ status: 403, body: { ok: false, reason: "email_unverified" } });
    expect(before.body).not.toHaveProperty("token");
    // A wrong password still looks like any other failure.
    expect((await loginAs(call, "alice@b.com", "wrong-password")).status).toBe(401);
    const token = tokenFromMail(mails[0]);
    expect(await verify(call, token)).toEqual({ status: 200, body: { ok: true }, headers: undefined });
    expect((await loginAs(call, "alice@b.com")).status).toBe(200);
    expect(await verify(call, token)).toMatchObject({ status: 400, body: { reason: "invalid_token" } });
    expect(db.countAccountTokens()).toBe(0);
    for (const bad of ["", "x".repeat(64), token.toUpperCase(), 42, null, { token }]) {
      expect((await verify(call, bad)).status).toBe(400);
    }
  });

  it("the confirmation link expires after 24 hours", async () => {
    const { call, mails, settle, advance } = setup({}, { autoVerify: false });
    await register(call);
    await settle();
    advance(VERIFY_TOKEN_TTL_MS);
    expect((await verify(call, tokenFromMail(mails[0]))).status).toBe(400);
    expect((await loginAs(call)).status).toBe(403);
  });

  it("registering a known address again sends no new link, only a reset hint", async () => {
    const { call, mails, settle } = setup({}, { autoVerify: false });
    await register(call);
    await settle();
    const first = tokenFromMail(mails[0]);
    // Unconfirmed: same answer as for a new address, no new link.
    const again = await register(call, "a@b.com", "mallory", "mallory-password");
    expect(again).toEqual({ status: 202, body: { ok: true }, headers: undefined });
    await settle();
    expect(mails).toHaveLength(2);
    expect(mails[1].subject).toBe("Your Tetris Studio account");
    expect(mails[1].text).not.toMatch(/#token=/);
    expect(mails[1].text).toContain("https://play.example/account/forgot");
    // Still unconfirmed: the earlier link no longer works (R5-L1), so a
    // stranger's pending link cannot be confirmed by the person registering now.
    expect((await verify(call, first)).status).toBe(400);
    expect((await loginAs(call, "a@b.com", "mallory-password")).status).toBe(401);
    expect((await loginAs(call)).status).toBe(403);
    // The way in is a reset, which also confirms the address.
    await resetRequest(call, "a@b.com");
    await settle();
    expect((await reset(call, tokenFromMail(mails.at(-1)), "owner-password")).status).toBe(204);
    expect((await loginAs(call, "a@b.com", "owner-password")).status).toBe(200);
  });

  it("a stranger's pending confirmation link dies when the owner registers (R5-L1)", async () => {
    const { call, mails, settle } = setup({}, { autoVerify: false });
    await register(call, "a@b.com", "stranger", "stranger-password");
    await settle();
    const strangersLink = tokenFromMail(mails[0]);
    await register(call, "a@b.com", "alice", "owner-password", "5.6.7.8");
    await settle();
    expect((await verify(call, strangersLink)).status).toBe(400);
    expect((await loginAs(call, "a@b.com", "stranger-password")).status).toBe(403);
  });

  it("unconfirmed accounts are deleted after 24 hours and free the address and the username", async () => {
    const { call, mails, settle, db, advance, now } = setup({}, { autoVerify: false });
    await register(call);
    await settle();
    advance(UNVERIFIED_ACCOUNT_TTL_MS - 1);
    expect(await purgeAccountTokens(db, now())).toEqual({ tokens: 0, accounts: 0 });
    advance(2);
    expect(await purgeAccountTokens(db, now())).toEqual({ tokens: 1, accounts: 1 });
    expect(await db.getAccountByEmail("a@b.com")).toBeNull();
    expect((await verify(call, tokenFromMail(mails[0]))).status).toBe(400);
    // Address and username can be registered again, with a fresh link.
    expect((await register(call, "a@b.com", "alice", "another-secret", "5.6.7.8")).status).toBe(202);
    await settle();
    expect(mails.at(-1)?.subject).toMatch(/^Confirm/);
    expect((await verify(call, tokenFromMail(mails.at(-1)))).status).toBe(200);
    expect((await loginAs(call, "a@b.com", "another-secret")).status).toBe(200);
  });

  it("confirmed accounts are never purged", async () => {
    const { call, db, advance, now } = setup();
    await register(call);
    advance(10 * UNVERIFIED_ACCOUNT_TTL_MS);
    expect((await purgeAccountTokens(db, now())).accounts).toBe(0);
    expect((await loginAs(call)).status).toBe(200);
  });

  it("a reset request answers the same for known and unknown addresses", async () => {
    const { call, mails, settle } = setup();
    await register(call);
    await settle();
    const sent = mails.length;
    const known = await resetRequest(call, "A@b.com");
    const unknown = await resetRequest(call, "nobody@b.com");
    expect(known).toEqual(unknown);
    expect(known).toEqual({ status: 202, body: { ok: true }, headers: undefined });
    // Nothing is looked up or sent before the answer.
    expect(mails).toHaveLength(sent);
    await settle();
    expect(mails.slice(sent)).toHaveLength(1);
    expect(mails.at(-1)?.to).toBe("a@b.com");
    expect(mails.at(-1)?.text).toMatch(/^https:\/\/play\.example\/account\/reset#token=[0-9a-f]{64}$/m);
    expect((await resetRequest(call, 42)).status).toBe(422);
  });

  it("reset requests are limited per address (known or not) and per network", async () => {
    const { call, advance } = setup();
    await register(call);
    for (const [n, email] of ["a@b.com", "nobody@b.com"].entries()) {
      const statuses: number[] = [];
      for (let i = 0; i < 4; i++) statuses.push((await resetRequest(call, email, ipFor(700 + n * 10 + i))).status);
      expect(statuses).toEqual([202, 202, 202, 429]);
    }
    const perNet: number[] = [];
    for (let i = 0; i < 11; i++) perNet.push((await resetRequest(call, `n${i}@b.com`, "198.51.100.1")).status);
    expect(perNet.slice(0, 10).every((x) => x === 202)).toBe(true);
    expect(perNet[10]).toBe(429);
    advance(60 * 60_000);
    expect((await resetRequest(call, "a@b.com", "198.51.100.1")).status).toBe(202);
  });

  it("a reset sets the new password, ends every session and device token, and works once", async () => {
    const { call, mails, settle, db, revocations } = setup({ signDevice: sign });
    const { accountId, auth } = await registerAndLogin(call, "a@b.com", "alice");
    const oldDevice = (await ownerLogin(call, "198.18.0.1")).body as { deviceToken: string };
    const generation = (await db.getAccountById(accountId))?.deviceGeneration ?? 0;
    await resetRequest(call, "a@b.com");
    await settle();
    const token = tokenFromMail(mails.at(-1));
    // Too short: refused before the link is used up.
    expect(await reset(call, token, "short")).toMatchObject({ status: 422, body: { reason: "invalid_password" } });
    expect(await reset(call, token, "brand-new-secret")).toEqual({ status: 204 });
    expect((await db.getAccountById(accountId))?.deviceGeneration).toBe(generation + 1);
    expect(revocations.at(-1)).toMatchObject({ accountId });
    expect((await call({ method: "GET", path: "/save", headers: auth })).status).toBe(401);
    expect((await loginAs(call)).status).toBe(401);
    expect(await verifyDeviceToken(sign, oldDevice.deviceToken, "a@b.com", await db.getAccountById(accountId), 1_000_000)).toBe(false);
    const fresh = await call({
      method: "POST",
      path: "/auth/login",
      ip: "198.18.0.1",
      body: JSON.stringify({ email: "a@b.com", password: "brand-new-secret" }),
    });
    expect(fresh.status).toBe(200);
    expect((await reset(call, token, "third-secret-1")).status).toBe(400);
  });

  it("reset links expire after 30 minutes, and only the newest one counts", async () => {
    const { call, mails, settle, advance } = setup();
    await register(call);
    await resetRequest(call, "a@b.com");
    await settle();
    const older = tokenFromMail(mails.at(-1));
    await resetRequest(call, "a@b.com");
    await settle();
    const newer = tokenFromMail(mails.at(-1));
    expect(newer).not.toBe(older);
    expect((await reset(call, older, "brand-new-secret")).status).toBe(400);
    advance(RESET_TOKEN_TTL_MS);
    expect((await reset(call, newer, "brand-new-secret")).status).toBe(400);
    expect((await loginAs(call)).status).toBe(200);
  });

  it("a confirmation link is no reset link and the other way round", async () => {
    const { call, mails, settle } = setup({}, { autoVerify: false });
    await register(call);
    await settle();
    const verifyToken = tokenFromMail(mails[0]);
    expect((await reset(call, verifyToken, "brand-new-secret")).status).toBe(400);
    await resetRequest(call, "a@b.com");
    await settle();
    expect((await verify(call, tokenFromMail(mails.at(-1)))).status).toBe(400);
    // Neither attempt used the other link up.
    expect((await verify(call, verifyToken)).status).toBe(200);
  });

  it("a reset of an unconfirmed account also confirms it (the link proves the address)", async () => {
    const { call, mails, settle } = setup({}, { autoVerify: false });
    await register(call, "a@b.com", "alice", "squatter-password");
    await resetRequest(call, "a@b.com");
    await settle();
    const resetLink = mails.find((m) => m.subject.startsWith("Reset"));
    expect((await reset(call, tokenFromMail(resetLink), "owner-password")).status).toBe(204);
    expect((await loginAs(call, "a@b.com", "squatter-password")).status).toBe(401);
    expect((await loginAs(call, "a@b.com", "owner-password")).status).toBe(200);
    // The squatter's confirmation link is gone with the reset.
    expect((await verify(call, tokenFromMail(mails[0]))).status).toBe(400);
  });

  it("sends at most one already-registered hint per address and day, without changing the answers", async () => {
    const { call, mails, settle, advance } = setup();
    await register(call);
    await settle();
    const before = mails.length;
    for (let i = 0; i < 8; i++) {
      expect((await register(call, "a@b.com", `user${i}`, "supersecret", ipFor(800 + i))).status).toBe(202);
    }
    await settle();
    expect(mails.length - before).toBe(1);
    advance(23 * 60 * 60_000);
    await register(call, "a@b.com", "later", "supersecret", "203.0.113.50");
    await settle();
    expect(mails.length - before).toBe(1);
    advance(60 * 60_000);
    await register(call, "a@b.com", "later2", "supersecret", "203.0.113.51");
    await settle();
    expect(mails.length - before).toBe(2);
  });

  it("registration attempts by strangers cannot use up the owner's reset e-mails (R5-M2)", async () => {
    const { call, mails, settle } = setup();
    await register(call);
    for (let i = 0; i < 5; i++) await register(call, "a@b.com", `x${i}`, "supersecret", "198.51.100.9");
    await settle();
    const before = mails.length;
    for (let i = 0; i < 3; i++) expect((await resetRequest(call, "a@b.com", ipFor(900 + i))).status).toBe(202);
    await settle();
    expect(mails.slice(before).filter((m) => m.subject.startsWith("Reset"))).toHaveLength(3);
  });

  it("reset requests for input that is no address are answered alike but not counted (R5-M1)", async () => {
    const { call, mails, settle } = setup();
    await register(call);
    await settle();
    const before = mails.length;
    // NFKC grows U+FDFA 18-fold; such input must not become a stored key.
    const huge = "ﷺ".repeat(200) + "@b.com";
    for (const [i, email] of [huge, "victim<attacker@evil.example>", "a@b.com,x@evil.example", "nope"].entries()) {
      for (let j = 0; j < 4; j++) {
        expect(await resetRequest(call, email, ipFor(1000 + i * 10 + j))).toEqual({ status: 202, body: { ok: true }, headers: undefined });
      }
    }
    await settle();
    expect(mails.length).toBe(before);
  });

  it("sends account e-mails in the account's language: client choice, else Accept-Language, else English", async () => {
    const { call, raw, mails, settle } = setup({}, { autoVerify: false });
    const reg = (email: string, username: string, headers: Record<string, string>, extra: Record<string, unknown> = {}) =>
      raw({ method: "POST", path: "/auth/register", headers, body: JSON.stringify({ email, username, password: "supersecret", ...extra }) });
    await reg("de@b.com", "berta", { "accept-language": "de-DE,de;q=0.9,en;q=0.5" });
    await reg("en@b.com", "emil", { "accept-language": "fr-FR" });
    await reg("pick@b.com", "pia", { "accept-language": "en-US" }, { locale: "de" });
    await settle();
    expect(mails.map((m) => [m.to, m.subject]).sort()).toEqual([
      ["de@b.com", "Bestätige dein Tetris-Studio-Konto"],
      ["en@b.com", "Confirm your Tetris Studio account"],
      ["pick@b.com", "Bestätige dein Tetris-Studio-Konto"],
    ]);
    for (const m of mails) expect(m.html).toContain(tokenFromMail(m));
    // Reset and the "already registered" hint follow the stored language,
    // not the language of whoever sends the request.
    await call({ method: "POST", path: "/auth/reset-request", ip: "5.6.7.8", headers: { "accept-language": "en" }, body: JSON.stringify({ email: "de@b.com" }) });
    await settle();
    await reg("de@b.com", "mallory", { "accept-language": "en" });
    await settle();
    expect(mails.slice(3).map((m) => m.subject)).toEqual(["Passwort für Tetris Studio zurücksetzen", "Dein Tetris-Studio-Konto"]);
  });

  it("a failing mail server does not change the answer", async () => {
    const logs: string[] = [];
    const tasks: Promise<void>[] = [];
    const { raw } = setup(
      {
        mailer: {
          send: async () => {
            throw new Error("connection refused");
          },
        },
        background: (task) => {
          tasks.push(task());
        },
        log: (m) => logs.push(m),
      },
      { autoVerify: false },
    );
    const body = JSON.stringify({ email: "a@b.com", username: "alice", password: "supersecret" });
    expect((await raw({ method: "POST", path: "/auth/register", body })).status).toBe(202);
    expect((await raw({ method: "POST", path: "/auth/reset-request", body: JSON.stringify({ email: "a@b.com" }) })).status).toBe(202);
    await Promise.all(tasks);
    expect(logs.filter((l) => l === "[mail] sending failed")).toHaveLength(2);
  });

  it("limits confirmation and reset attempts per network", async () => {
    const { call } = setup();
    const v: number[] = [];
    for (let i = 0; i < 31; i++) v.push((await verify(call, "0".repeat(64))).status);
    expect(v.slice(0, 30).every((x) => x === 400)).toBe(true);
    expect(v[30]).toBe(429);
    const r: number[] = [];
    for (let i = 0; i < 21; i++) r.push((await reset(call, "0".repeat(64), "brand-new-secret")).status);
    expect(r.slice(0, 20).every((x) => x === 400)).toBe(true);
    expect(r[20]).toBe(429);
  });

  it("has body limits for the new routes", () => {
    for (const path of ["/auth/verify", "/auth/reset-request", "/auth/reset"]) expect(bodyLimitFor("POST", path)).toBe(4096);
  });
});
