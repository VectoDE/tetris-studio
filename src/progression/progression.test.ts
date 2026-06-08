import { describe, expect, it } from "vitest";
import { addXp, xpForGame, xpForLevel, MAX_LEVEL } from "./progression";

describe("progression", () => {
  it("levels up when XP crosses the threshold", () => {
    const r = addXp({ level: 1, xp: 0 }, xpForLevel(1));
    expect(r.progress.level).toBe(2);
    expect(r.progress.xp).toBe(0);
    expect(r.levelsGained).toBe(1);
  });

  it("rolls multiple levels from a big XP gain", () => {
    const r = addXp({ level: 1, xp: 0 }, xpForLevel(1) + xpForLevel(2) + 10);
    expect(r.progress.level).toBe(3);
    expect(r.progress.xp).toBe(10);
    expect(r.levelsGained).toBe(2);
  });

  it("caps at MAX_LEVEL and discards surplus", () => {
    const r = addXp({ level: MAX_LEVEL, xp: 0 }, 999999);
    expect(r.progress.level).toBe(MAX_LEVEL);
    expect(r.progress.xp).toBe(0);
  });

  it("rejects negative XP", () => {
    expect(() => addXp({ level: 1, xp: 0 }, -5)).toThrow();
  });

  it("awards more XP for a win", () => {
    const lost = xpForGame({ lines: 40, score: 50000 });
    const won = xpForGame({ lines: 40, score: 50000, won: true });
    expect(won).toBeGreaterThan(lost);
  });
});
