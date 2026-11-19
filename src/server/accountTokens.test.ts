import { describe, expect, it } from "vitest";
import { InMemoryDatabase, type AccountTokenRecord } from "./db";
import { testTokens } from "./testSupport";
import {
  consumeAccountToken,
  issueAccountToken,
  purgeAccountTokens,
  RESET_TOKEN_TTL_MS,
  UNVERIFIED_ACCOUNT_TTL_MS,
  VERIFY_TOKEN_TTL_MS,
} from "./accountTokens";

const T0 = 1_000_000;

async function dbWithAccount(verified: number | null = null) {
  const db = new InMemoryDatabase();
  await db.createAccount({ id: "u1", email: "a@b.com", username: "alice", passwordHash: "h", createdAt: T0, emailVerifiedAt: verified });
  await db.upsertProfile({ accountId: "u1", displayName: "alice", country: null, avatar: null, level: 1, xp: 0 });
  return db;
}

describe("accountTokens (#18)", () => {
  it("stores only the SHA-256 of a 32-byte token, with 24 h / 30 min expiry", async () => {
    const db = await dbWithAccount();
    const stored: AccountTokenRecord[] = [];
    const orig = db.replaceAccountToken.bind(db);
    db.replaceAccountToken = async (t) => {
      stored.push(t);
      return orig(t);
    };
    const v = await issueAccountToken(db, testTokens, "u1", "verify", T0);
    const r = await issueAccountToken(db, testTokens, "u1", "reset", T0);
    expect(v).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.map((s) => s.tokenHash)).toEqual([await testTokens.hashToken(v), await testTokens.hashToken(r)]);
    expect(stored.every((s) => s.tokenHash !== v && s.tokenHash !== r)).toBe(true);
    expect(stored[0].expiresAt - T0).toBe(VERIFY_TOKEN_TTL_MS);
    expect(stored[1].expiresAt - T0).toBe(RESET_TOKEN_TTL_MS);
    expect(VERIFY_TOKEN_TTL_MS).toBe(24 * 60 * 60_000);
    expect(RESET_TOKEN_TTL_MS).toBe(30 * 60_000);
  });

  it("works once, before expiry, for its purpose only; a new token replaces the old one", async () => {
    const db = await dbWithAccount();
    const first = await issueAccountToken(db, testTokens, "u1", "reset", T0);
    const second = await issueAccountToken(db, testTokens, "u1", "reset", T0);
    expect(await consumeAccountToken(db, testTokens, first, "reset", T0)).toBeNull();
    expect(await consumeAccountToken(db, testTokens, second, "verify", T0)).toBeNull();
    expect(await consumeAccountToken(db, testTokens, second, "reset", T0 + 1)).toBe("u1");
    expect(await consumeAccountToken(db, testTokens, second, "reset", T0 + 2)).toBeNull();
    const late = await issueAccountToken(db, testTokens, "u1", "reset", T0);
    expect(await consumeAccountToken(db, testTokens, late, "reset", T0 + RESET_TOKEN_TTL_MS)).toBeNull();
    for (const bad of [undefined, 1, "", "G".repeat(64), "a".repeat(63)]) {
      expect(await consumeAccountToken(db, testTokens, bad, "reset", T0)).toBeNull();
    }
  });

  it("concurrent use of the same token succeeds at most once", async () => {
    const db = await dbWithAccount();
    const t = await issueAccountToken(db, testTokens, "u1", "verify", T0);
    const out = await Promise.all(Array.from({ length: 5 }, () => consumeAccountToken(db, testTokens, t, "verify", T0)));
    expect(out.filter((x) => x === "u1")).toHaveLength(1);
  });

  it("purges expired tokens and unconfirmed accounts after 24 h, with their data", async () => {
    const db = await dbWithAccount();
    await db.createAccount({ id: "u2", email: "c@d.com", username: "carol", passwordHash: "h", createdAt: T0, emailVerifiedAt: T0 });
    await issueAccountToken(db, testTokens, "u1", "verify", T0);
    expect(await purgeAccountTokens(db, T0 + UNVERIFIED_ACCOUNT_TTL_MS)).toEqual({ tokens: 1, accounts: 0 });
    expect(await purgeAccountTokens(db, T0 + UNVERIFIED_ACCOUNT_TTL_MS + 1)).toEqual({ tokens: 0, accounts: 1 });
    expect(await db.getAccountById("u1")).toBeNull();
    expect(await db.getProfile("u1")).toBeNull();
    expect(await db.getAccountById("u2")).not.toBeNull();
    // Address and username are free again.
    await db.createAccount({ id: "u3", email: "a@b.com", username: "alice", passwordHash: "h", createdAt: T0 });
  });

  it("markEmailVerified keeps the first time and reports a missing account", async () => {
    const db = await dbWithAccount();
    expect(await db.markEmailVerified("u1", T0 + 5)).toBe(true);
    expect(await db.markEmailVerified("u1", T0 + 9)).toBe(true);
    expect((await db.getAccountById("u1"))?.emailVerifiedAt).toBe(T0 + 5);
    expect(await db.markEmailVerified("nope", T0)).toBe(false);
  });
});
