import { describe, expect, it } from "vitest";
import { InMemoryDatabase } from "./db";
import { login, loginEmailKey, registerAccount, normalizeEmail, validUsername, type Hasher } from "./accountService";
import { fakeHasher } from "./testSupport";

const valid = { id: "u1", email: "a@b.com", username: "alice", password: "supersecret" };

describe("accountService", () => {
  it("registers a valid account and creates a profile", async () => {
    const db = new InMemoryDatabase();
    const res = await registerAccount(db, fakeHasher(), valid);
    expect(res).toEqual({ ok: true, email: "a@b.com", created: true, accountId: "u1" });
    // Unconfirmed until the owner opens the confirmation link (#18).
    expect((await db.getAccountByEmail("a@b.com"))?.emailVerifiedAt).toBeNull();
    const acct = await db.getAccountByEmail("a@b.com");
    expect(acct?.passwordHash).toBe("fake:supersecret");
    expect((await db.getProfile("u1"))?.displayName).toBe("alice");
  });

  it("rejects invalid input, including non-string fields", async () => {
    const db = new InMemoryDatabase();
    const h = fakeHasher();
    expect(await registerAccount(db, h, { ...valid, email: "nope" })).toMatchObject({ reason: "invalid" });
    expect(await registerAccount(db, h, { ...valid, password: "short" })).toMatchObject({ reason: "invalid" });
    expect(await registerAccount(db, h, { ...valid, password: "x".repeat(257) })).toMatchObject({ reason: "invalid" });
    expect(await registerAccount(db, h, { ...valid, username: "ab" })).toMatchObject({ reason: "invalid" });
    expect(await registerAccount(db, h, { ...valid, email: { email: 1 } })).toMatchObject({ reason: "invalid" });
    expect(await registerAccount(db, h, { ...valid, username: ["alice"] })).toMatchObject({ reason: "invalid" });
  });

  it("refuses usernames that mix scripts (look-alikes, R4-L4)", async () => {
    const mixed = [
      "pаypal", // Cyrillic a inside Latin
      "Аlice", // Cyrillic A
      "Ωmega", // Greek Omega + Latin
      "abc٣", // Latin + Arabic-Indic digit
      "ab​c", // zero-width space
      "ab́c", // combining mark
    ];
    for (const username of mixed) {
      const db = new InMemoryDatabase();
      expect(await registerAccount(db, fakeHasher(), { ...valid, username })).toEqual({ ok: false, reason: "invalid" });
      expect(await db.getAccountByEmail("a@b.com")).toBeNull();
    }
  });

  it("accepts single-script usernames, incl. Japanese, Korean and Chinese combinations (R4-L4)", () => {
    const ok = [
      "alice",
      "Gerd-Müller.1",
      "Ünal_99",
      "Ωμέγα", // Greek
      "алиса", // Cyrillic
      "علي٣", // Arabic with an Arabic-Indic digit
      "山田たろう", // Han + Hiragana
      "ラーメン", // Katakana with the prolonged sound mark
      "김철수漢", // Hangul + Han
    ];
    for (const name of ok) expect(validUsername(name.normalize("NFKC"))).toBe(true);
  });

  it("does not reveal whether an e-mail is already registered", async () => {
    const db = new InMemoryDatabase();
    await registerAccount(db, fakeHasher(), valid);
    const res = await registerAccount(db, fakeHasher(), { ...valid, id: "u2", username: "bob" });
    expect(res).toEqual({ ok: true, email: "a@b.com", created: false, accountId: null });
    // The original account is untouched and no second account exists.
    expect((await db.getAccountByEmail("a@b.com"))?.id).toBe("u1");
    expect(await db.getAccountById("u2")).toBeNull();
  });

  it("normalises e-mails so case variants cannot create duplicate accounts", async () => {
    const db = new InMemoryDatabase();
    await registerAccount(db, fakeHasher(), { ...valid, email: "Alice@Example.COM" });
    expect(normalizeEmail(" Alice@Example.COM ")).toBe("alice@example.com");
    expect((await db.getAccountByEmail("alice@example.com"))?.email).toBe("alice@example.com");
    expect(await login(db, fakeHasher(), "ALICE@example.com", "supersecret")).toEqual({ ok: true, accountId: "u1" });
  });

  it("refuses e-mails with invisible or control characters (no look-alike login keys)", async () => {
    const db = new InMemoryDatabase();
    const h = fakeHasher();
    // Zero-width space, soft hyphen, word joiner, BOM, a control character
    // (inside the address; leading/trailing whitespace incl. BOM is trimmed).
    for (const email of ["jo​hn@example.com", "jo­hn@example.com", "john@exa⁠mple.com", "jo﻿hn@example.com", "jo\u0007hn@example.com"]) {
      expect(loginEmailKey(email, "supersecret")).toBeNull();
      expect(await registerAccount(db, h, { ...valid, email })).toMatchObject({ reason: "invalid" });
    }
    // Ordinary non-ASCII addresses stay valid and distinct from their ASCII look-alikes.
    expect(loginEmailKey("Jöhn@Example.com", "supersecret")).toBe("jöhn@example.com");
    expect(loginEmailKey("john@example.com", "supersecret")).toBe("john@example.com");
  });

  it("refuses e-mail addresses with RFC 5322 specials, which mail libraries read as address lists (R5-L2)", async () => {
    const db = new InMemoryDatabase();
    for (const email of ["victim<attacker@evil.example>", "a@b.com,c@d.com", "a;b@c.de", 'a"b@c.de', "a(b)@c.de", "a[b]@c.de", "a\\b@c.de", "a:b@c.de"]) {
      expect(await registerAccount(db, fakeHasher(), { ...valid, email })).toEqual({ ok: false, reason: "invalid" });
    }
    expect(await registerAccount(db, fakeHasher(), { ...valid, email: "o'brien+tag@example.co.uk" })).toMatchObject({ ok: true });
  });

  it("reports a taken username (usernames are public)", async () => {
    const db = new InMemoryDatabase();
    await registerAccount(db, fakeHasher(), valid);
    const res = await registerAccount(db, fakeHasher(), { ...valid, id: "u2", email: "other@b.com" });
    expect(res).toEqual({ ok: false, reason: "username_taken" });
  });

  it("logs in with correct credentials and gives one uniform error otherwise", async () => {
    const db = new InMemoryDatabase();
    await registerAccount(db, fakeHasher(), valid);
    expect(await login(db, fakeHasher(), "a@b.com", "supersecret")).toEqual({ ok: true, accountId: "u1" });
    const wrongPassword = await login(db, fakeHasher(), "a@b.com", "wrong");
    const unknownEmail = await login(db, fakeHasher(), "no@one.com", "supersecret");
    expect(wrongPassword).toEqual({ ok: false, reason: "invalid_credentials" });
    expect(unknownEmail).toEqual(wrongPassword);
  });

  it("still runs a hash verification for unknown e-mails (timing)", async () => {
    const db = new InMemoryDatabase();
    const h = fakeHasher();
    await login(db, h, "no@one.com", "whatever1");
    expect(h.verifyCalls).toBe(1);
  });

  it("rejects non-string login fields (no object expansion into SQL)", async () => {
    const db = new InMemoryDatabase();
    await registerAccount(db, fakeHasher(), valid);
    expect(await login(db, fakeHasher(), { email: 1 }, "supersecret")).toEqual({ ok: false, reason: "invalid_credentials" });
    expect(await login(db, fakeHasher(), "a@b.com", ["supersecret"])).toEqual({ ok: false, reason: "invalid_credentials" });
  });

  it("re-hashes outdated hashes after a successful login", async () => {
    const db = new InMemoryDatabase();
    const old: Hasher = { hash: async (p) => `old:${p}`, verify: async (p, h) => h === `old:${p}` || h === `new:${p}` };
    await registerAccount(db, old, valid);
    const upgraded: Hasher = {
      hash: async (p) => `new:${p}`,
      verify: old.verify,
      needsRehash: (h) => h.startsWith("old:"),
    };
    expect(await login(db, upgraded, "a@b.com", "supersecret")).toMatchObject({ ok: true });
    expect((await db.getAccountById("u1"))?.passwordHash).toBe("new:supersecret");
  });
});
