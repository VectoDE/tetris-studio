import { describe, expect, it } from "vitest";
import { Tournament, type Seed } from "./tournament";

function seeds(n: number): Seed[] {
  return Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, seed: i + 1 }));
}

describe("Tournament", () => {
  it("builds a full bracket for a power-of-two field", () => {
    const t = new Tournament(seeds(4));
    expect(t.rounds.length).toBe(2); // semis + final
    expect(t.rounds[0].length).toBe(2);
    // Top seed faces the lowest seed first.
    expect(t.rounds[0][0].a).toBe("p1");
    expect(t.rounds[0][0].b).toBe("p4");
  });

  it("gives byes to top seeds in a non-power-of-two field", () => {
    const t = new Tournament(seeds(3));
    const byeMatch = t.rounds[0].find((m) => m.a === "p1");
    expect(byeMatch?.b).toBeNull();
    expect(byeMatch?.winner).toBe("p1"); // auto-advanced
    // p1 already sits in the final waiting for the p2/p3 winner.
    expect(t.rounds[1][0].a).toBe("p1");
  });

  it("advances winners to a champion", () => {
    const t = new Tournament(seeds(4));
    t.reportWinner(0, 0, "p1");
    t.reportWinner(0, 1, "p2");
    expect(t.champion()).toBeNull();
    t.reportWinner(1, 0, "p1");
    expect(t.champion()).toBe("p1");
  });

  it("rejects a winner that is not in the match", () => {
    const t = new Tournament(seeds(4));
    expect(() => t.reportWinner(0, 0, "p9")).toThrow();
  });
});
