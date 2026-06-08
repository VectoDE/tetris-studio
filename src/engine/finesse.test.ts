import { describe, expect, it } from "vitest";
import { optimalFinesse, finesseFaults, xRange } from "./finesse";
import { SPAWN_X } from "./constants";

describe("finesse", () => {
  it("spawn position with no rotation needs zero presses", () => {
    expect(optimalFinesse("T", SPAWN_X.T, 0)).toBe(0);
  });

  it("a single step costs one press", () => {
    expect(optimalFinesse("T", SPAWN_X.T - 1, 0)).toBe(1);
    expect(optimalFinesse("T", SPAWN_X.T + 1, 0)).toBe(1);
  });

  it("reaching a wall is one DAS press", () => {
    const [minX, maxX] = xRange("T", 0);
    expect(optimalFinesse("T", minX, 0)).toBe(1);
    expect(optimalFinesse("T", maxX, 0)).toBe(1);
  });

  it("a rotation against the wall is two presses (DAS + rotate)", () => {
    const [, maxX] = xRange("J", 1);
    expect(optimalFinesse("J", maxX, 1)).toBe(2);
  });

  it("O piece ignores rotation in finesse", () => {
    expect(optimalFinesse("O", SPAWN_X.O, 3)).toBe(0);
  });

  it("counts wasted presses as faults", () => {
    // optimal for spawn column no-rotation is 0; pressing 3 keys = 3 faults.
    expect(finesseFaults(3, "T", SPAWN_X.T, 0)).toBe(3);
    expect(finesseFaults(1, "T", SPAWN_X.T - 1, 0)).toBe(0);
  });
});
