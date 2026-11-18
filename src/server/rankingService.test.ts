import { describe, expect, it } from "vitest";
import { InMemoryDatabase } from "./db";
import { applyRankedResult, getLeaderboard } from "./rankingService";
import { DEFAULT_RATING } from "../competitive/elo";

describe("rankingService", () => {
  it("initializes new players at the default rating and updates after a match", async () => {
    const db = new InMemoryDatabase();
    const { winner, loser } = await applyRankedResult(db, 1, "a", "b");
    expect(winner.rating).toBeGreaterThan(DEFAULT_RATING);
    expect(loser.rating).toBeLessThan(DEFAULT_RATING);
    expect(winner.wins).toBe(1);
    expect(loser.losses).toBe(1);
  });

  it("persists and accumulates across matches", async () => {
    const db = new InMemoryDatabase();
    await applyRankedResult(db, 1, "a", "b");
    await applyRankedResult(db, 1, "a", "b");
    const a = await db.getRanking("a", 1);
    expect(a?.wins).toBe(2);
  });

  it("produces a leaderboard ordered by rating", async () => {
    const db = new InMemoryDatabase();
    await db.upsertProfile({ accountId: "a", displayName: "Alice", country: null, avatar: null, level: 1, xp: 0 });
    await db.upsertProfile({ accountId: "b", displayName: "Bob", country: null, avatar: null, level: 1, xp: 0 });
    await applyRankedResult(db, 1, "a", "b");
    const board = await getLeaderboard(db, 1, 10);
    expect(board[0].displayName).toBe("Alice");
    expect(board[0].rating).toBeGreaterThan(board[1].rating);
  });
});
