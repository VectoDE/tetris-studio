import { describe, expect, it } from "vitest";
import { InMemoryDatabase } from "./db";
import { authenticate, bearerToken, issueSession, revokeSession, SESSION_TTL_MS } from "./sessionService";
import { testTokens } from "./testSupport";

describe("sessionService", () => {
  it("issues a 256-bit token and stores only its hash", async () => {
    const db = new InMemoryDatabase();
    const s = await issueSession(db, testTokens, "acc1", 1000);
    expect(s.token).toMatch(/^[0-9a-f]{64}$/);
    expect(s.expiresAt).toBe(1000 + SESSION_TTL_MS);
    expect(await db.getSession(s.token)).toBeNull();
    expect(await db.getSession(await testTokens.hashToken(s.token))).toMatchObject({ accountId: "acc1" });
  });

  it("authenticates a valid token and rejects unknown, malformed and expired ones", async () => {
    const db = new InMemoryDatabase();
    const s = await issueSession(db, testTokens, "acc1", 0);
    expect(await authenticate(db, testTokens, s.token, 10)).toBe("acc1");
    expect(await authenticate(db, testTokens, "f".repeat(64), 10)).toBeNull();
    expect(await authenticate(db, testTokens, "not-a-token", 10)).toBeNull();
    expect(await authenticate(db, testTokens, { $ne: null }, 10)).toBeNull();
    expect(await authenticate(db, testTokens, s.token, SESSION_TTL_MS)).toBeNull();
    // Expired sessions are removed.
    expect(await db.getSession(await testTokens.hashToken(s.token))).toBeNull();
  });

  it("each login gets a fresh token (rotation) and logout revokes it", async () => {
    const db = new InMemoryDatabase();
    const a = await issueSession(db, testTokens, "acc1", 0);
    const b = await issueSession(db, testTokens, "acc1", 0);
    expect(a.token).not.toBe(b.token);
    await revokeSession(db, testTokens, a.token);
    expect(await authenticate(db, testTokens, a.token, 1)).toBeNull();
    expect(await authenticate(db, testTokens, b.token, 1)).toBe("acc1");
  });

  it("parses only well-formed bearer headers", () => {
    const t = "a".repeat(64);
    expect(bearerToken(`Bearer ${t}`)).toBe(t);
    expect(bearerToken(`bearer ${t}`)).toBeNull();
    expect(bearerToken("Bearer abc")).toBeNull();
    expect(bearerToken(undefined)).toBeNull();
  });
});
