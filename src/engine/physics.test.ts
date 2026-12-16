import { describe, expect, it } from "vitest";
import {
  MODERN_PHYSICS,
  NES_PHYSICS,
  NES_FRAME_MS,
  nesGravityFrames,
} from "./physics";
import { Game } from "./game";

describe("physics profiles", () => {
  it("modern gravity slows is ~1s at level 1 and speeds up with level", () => {
    expect(MODERN_PHYSICS.gravityMs(1)).toBeCloseTo(1000, 0);
    expect(MODERN_PHYSICS.gravityMs(10)).toBeLessThan(MODERN_PHYSICS.gravityMs(1));
  });

  it("NES gravity uses the frame table", () => {
    expect(nesGravityFrames(0)).toBe(48);
    expect(nesGravityFrames(9)).toBe(6);
    expect(nesGravityFrames(29)).toBe(1);
    expect(nesGravityFrames(999)).toBe(1);
    expect(NES_PHYSICS.gravityMs(0)).toBeCloseTo(48 * NES_FRAME_MS, 5);
  });

  it("NES disables hold, hard drop and ghost", () => {
    expect(NES_PHYSICS.allowHold).toBe(false);
    expect(NES_PHYSICS.allowHardDrop).toBe(false);
    expect(NES_PHYSICS.allowGhost).toBe(false);
  });

  it("a NES-mode game refuses hold and hard drop", () => {
    const g = new Game({ seed: 1, gravity: false, physics: NES_PHYSICS });
    g.status = "playing";
    g.active = { type: "T", rotation: 0, x: 3, y: 5 };
    expect(g.holdPiece()).toBe(false);
    expect(g.hold).toBeNull();
    g.hardDrop();
    expect(g.stats.pieces).toBe(0); // hard drop was a no-op
    expect(g.ghost()).toBeNull();
  });
});
