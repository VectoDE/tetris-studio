import { describe, expect, it } from "vitest";
import { attackLines, comboBonus } from "./attack";

const base = { combo: 0, backToBack: false } as const;

describe("attack table", () => {
  it("single sends nothing, tetris sends four", () => {
    expect(attackLines({ ...base, lines: 1, tSpin: "none" })).toBe(0);
    expect(attackLines({ ...base, lines: 2, tSpin: "none" })).toBe(1);
    expect(attackLines({ ...base, lines: 3, tSpin: "none" })).toBe(2);
    expect(attackLines({ ...base, lines: 4, tSpin: "none" })).toBe(4);
  });

  it("t-spins send more", () => {
    expect(attackLines({ ...base, lines: 1, tSpin: "full" })).toBe(2);
    expect(attackLines({ ...base, lines: 2, tSpin: "full" })).toBe(4);
    expect(attackLines({ ...base, lines: 3, tSpin: "full" })).toBe(6);
  });

  it("back-to-back adds one to difficult clears only", () => {
    expect(attackLines({ ...base, lines: 4, tSpin: "none", backToBack: true })).toBe(5);
    expect(attackLines({ ...base, lines: 1, tSpin: "full", backToBack: true })).toBe(3);
    // A non-difficult clear gets no B2B bonus.
    expect(attackLines({ ...base, lines: 2, tSpin: "none", backToBack: true })).toBe(1);
  });

  it("combo ramps damage", () => {
    expect(comboBonus(0)).toBe(0);
    expect(comboBonus(2)).toBe(1);
    expect(comboBonus(5)).toBe(2);
    expect(attackLines({ lines: 2, tSpin: "none", backToBack: false, combo: 5 })).toBe(1 + 2);
  });

  it("perfect clear adds the all-clear bonus", () => {
    expect(attackLines({ ...base, lines: 4, tSpin: "none", perfectClear: true })).toBe(14);
  });

  it("no clear sends nothing", () => {
    expect(attackLines({ ...base, lines: 0, tSpin: "none" })).toBe(0);
  });
});
