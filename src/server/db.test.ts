import { describe, expect, it } from "vitest";
import { InMemoryDatabase } from "./db";

function account(id: string, email: string) {
  return { id, email, username: id, passwordHash: "x", createdAt: 0 };
}

describe("InMemoryDatabase", () => {
  it("creates and finds accounts by email and id", async () => {
    const db = new InMemoryDatabase();
    await db.createAccount(account("a1", "A@Example.com"));
    expect((await db.getAccountByEmail("a@example.com"))?.id).toBe("a1");
    expect((await db.getAccountById("a1"))?.email).toBe("A@Example.com");
  });

  it("rejects duplicate emails", async () => {
    const db = new InMemoryDatabase();
    await db.createAccount(account("a1", "dup@x.com"));
    await expect(db.createAccount(account("a2", "DUP@x.com"))).rejects.toThrow();
  });

  it("stores matches and replays", async () => {
    const db = new InMemoryDatabase();
    await db.saveMatch({ id: "m1", mode: "ranked", seed: 5, startedAt: 1, endedAt: 2, winnerId: "a1", playerIds: ["a1", "a2"] });
    await db.saveReplay({ id: "r1", matchId: "m1", accountId: "a1", inputLog: "[]", seed: 5 });
    expect((await db.getMatch("m1"))?.winnerId).toBe("a1");
    expect((await db.getReplay("r1"))?.matchId).toBe("m1");
  });

  it("ranks players by rating in a season", async () => {
    const db = new InMemoryDatabase();
    await db.upsertProfile({ accountId: "a1", displayName: "Alice", country: null, avatar: null, level: 1, xp: 0 });
    await db.upsertProfile({ accountId: "a2", displayName: "Bob", country: null, avatar: null, level: 1, xp: 0 });
    await db.upsertRanking({ accountId: "a1", season: 1, rating: 1200, wins: 3, losses: 1 });
    await db.upsertRanking({ accountId: "a2", season: 1, rating: 1500, wins: 6, losses: 0 });
    const top = await db.topRankings(1, 10);
    expect(top.map((t) => t.displayName)).toEqual(["Bob", "Alice"]);
  });
});
