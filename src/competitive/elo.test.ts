import { describe, expect, it } from "vitest";
import { expectedScore, updateElo } from "./elo";

describe("elo", () => {
  it("equal ratings have a 50% expected score", () => {
    expect(expectedScore(1500, 1500)).toBeCloseTo(0.5);
  });

  it("a higher rating has a higher expected score", () => {
    expect(expectedScore(1700, 1300)).toBeGreaterThan(0.5);
  });

  it("the winner gains and the loser loses points (zero-sum)", () => {
    const { ratingA, ratingB } = updateElo(1500, 1500, 1);
    expect(ratingA).toBeGreaterThan(1500);
    expect(ratingB).toBeLessThan(1500);
    expect(ratingA - 1500).toBe(1500 - ratingB);
  });

  it("an upset moves ratings more than an expected win", () => {
    const upset = updateElo(1300, 1700, 1); // underdog wins
    const expected = updateElo(1700, 1300, 1); // favorite wins
    expect(upset.ratingA - 1300).toBeGreaterThan(expected.ratingA - 1700);
  });

  it("never drops below zero", () => {
    const { ratingB } = updateElo(50, 5, 1);
    expect(ratingB).toBeGreaterThanOrEqual(0);
  });
});
