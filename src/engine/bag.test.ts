import { describe, expect, it } from "vitest";
import { SevenBag } from "./bag";
import { Rng } from "./rng";
import { PIECE_TYPES } from "./constants";

describe("SevenBag", () => {
  it("emits every piece exactly once per group of seven", () => {
    const bag = new SevenBag(new Rng(42));
    for (let group = 0; group < 50; group++) {
      const seven = Array.from({ length: 7 }, () => bag.next());
      expect(new Set(seven).size).toBe(7);
      expect([...seven].sort()).toEqual([...PIECE_TYPES].sort());
    }
  });

  it("is deterministic for a given seed", () => {
    const a = new SevenBag(new Rng(7));
    const b = new SevenBag(new Rng(7));
    const seqA = Array.from({ length: 21 }, () => a.next());
    const seqB = Array.from({ length: 21 }, () => b.next());
    expect(seqA).toEqual(seqB);
  });

  it("peek does not desync from next", () => {
    const bag = new SevenBag(new Rng(5));
    const peeked = bag.peek(5);
    const drawn = Array.from({ length: 5 }, () => bag.next());
    expect(drawn).toEqual(peeked);
  });
});
