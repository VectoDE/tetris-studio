import { describe, expect, it } from "vitest";
import { InMemoryDatabase } from "./db";
import { login, registerAccount, type Hasher } from "./accountService";

// Deterministic fake hasher for unit tests (no node crypto needed).
const fakeHasher: Hasher = {
  async hash(pw) {
    return `fake:${pw}`;
  },
  async verify(pw, hash) {
    return hash === `fake:${pw}`;
  },
};

const valid = { id: "u1", email: "a@b.com", username: "alice", password: "supersecret" };

describe("accountService", () => {
  it("registers a valid account and creates a profile", async () => {
    const db = new InMemoryDatabase();
    const res = await registerAccount(db, fakeHasher, valid);
    expect(res).toEqual({ ok: true, accountId: "u1" });
    const acct = await db.getAccountByEmail("a@b.com");
    expect(acct?.passwordHash).toBe("fake:supersecret");
    expect((await db.getProfile("u1"))?.displayName).toBe("alice");
  });

  it("rejects invalid input", async () => {
    const db = new InMemoryDatabase();
    expect(await registerAccount(db, fakeHasher, { ...valid, email: "nope" })).toMatchObject({ reason: "invalid" });
    expect(await registerAccount(db, fakeHasher, { ...valid, password: "short" })).toMatchObject({ reason: "invalid" });
    expect(await registerAccount(db, fakeHasher, { ...valid, username: "ab" })).toMatchObject({ reason: "invalid" });
  });

  it("rejects a duplicate email", async () => {
    const db = new InMemoryDatabase();
    await registerAccount(db, fakeHasher, valid);
    const res = await registerAccount(db, fakeHasher, { ...valid, id: "u2" });
    expect(res).toMatchObject({ ok: false, reason: "email_taken" });
  });

  it("logs in with correct credentials and rejects wrong ones", async () => {
    const db = new InMemoryDatabase();
    await registerAccount(db, fakeHasher, valid);
    expect(await login(db, fakeHasher, "a@b.com", "supersecret")).toEqual({ ok: true, accountId: "u1" });
    expect(await login(db, fakeHasher, "a@b.com", "wrong")).toMatchObject({ reason: "bad_password" });
    expect(await login(db, fakeHasher, "no@one.com", "supersecret")).toMatchObject({ reason: "not_found" });
  });
});
