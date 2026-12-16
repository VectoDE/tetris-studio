import { describe, expect, it } from "vitest";
import { MODES, ModeController, dailySeed, formatTime } from "./modes";

describe("modes", () => {
  it("exposes all six modes", () => {
    expect(Object.keys(MODES).sort()).toEqual(
      ["classic", "daily", "marathon", "sprint", "ultra", "zen"],
    );
  });

  it("classic mode uses NES physics (no hold/hard drop)", () => {
    const c = new ModeController("classic", 1);
    expect(c.game.config.physics.mode).toBe("nes");
    expect(c.game.config.physics.allowHold).toBe(false);
  });

  it("daily seed is stable for a given UTC day and changes across days", () => {
    const a = dailySeed(new Date(Date.UTC(2026, 5, 8)));
    const b = dailySeed(new Date(Date.UTC(2026, 5, 8, 23, 59)));
    const c = dailySeed(new Date(Date.UTC(2026, 5, 9)));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("formats time as m:ss.cc", () => {
    expect(formatTime(83210)).toBe("1:23.21");
  });
});
