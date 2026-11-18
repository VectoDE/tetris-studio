import { describe, expect, it } from "vitest";
import { evaluateAchievements } from "./achievements";
import { emptyCareer } from "./cloudSave";

describe("achievements", () => {
  it("unlocks based on career stats", () => {
    const stats = { ...emptyCareer(), gamesPlayed: 1, wins: 1 };
    const unlocked = evaluateAchievements(stats);
    expect(unlocked).toContain("first_game");
    expect(unlocked).toContain("first_win");
    expect(unlocked).not.toContain("wins_100");
  });

  it("does not re-report already unlocked achievements", () => {
    const stats = { ...emptyCareer(), gamesPlayed: 5 };
    const unlocked = evaluateAchievements(stats, ["first_game"]);
    expect(unlocked).not.toContain("first_game");
  });

  it("checks threshold achievements", () => {
    const stats = { ...emptyCareer(), totalLines: 1000, maxCombo: 10, bestScore: 100000 };
    const unlocked = evaluateAchievements(stats);
    expect(unlocked).toEqual(expect.arrayContaining(["lines_1000", "combo_10", "score_100k"]));
  });
});
