import { describe, expect, it } from "vitest";
import { currentSeason, tierForRating } from "./season";

describe("season", () => {
  it("starts at season 1 at the epoch", () => {
    expect(currentSeason(new Date(Date.UTC(2024, 0, 1)))).toBe(1);
  });

  it("advances roughly every quarter", () => {
    expect(currentSeason(new Date(Date.UTC(2024, 5, 1)))).toBe(2);
    expect(currentSeason(new Date(Date.UTC(2025, 0, 1)))).toBe(5);
  });

  it("maps ratings to tiers", () => {
    expect(tierForRating(0)).toBe("Bronze");
    expect(tierForRating(1250)).toBe("Gold");
    expect(tierForRating(1850)).toBe("Diamond");
    expect(tierForRating(2500)).toBe("Grandmaster");
  });
});
