import { describe, expect, it } from "vitest";
import { Matchmaker, type Ticket } from "./matchmaking";

function ticket(id: string, rating: number, t = 0, extra: Partial<Ticket> = {}): Ticket {
  return { id, kind: "ranked", rating, enqueuedAt: t, ...extra };
}

describe("Matchmaker", () => {
  it("holds a lone player and pairs the next compatible one", () => {
    const mm = new Matchmaker();
    expect(mm.add(ticket("a", 1000, 0), 0)).toBeNull();
    const pair = mm.add(ticket("b", 1050, 0), 0);
    expect(pair).not.toBeNull();
    expect([pair!.a.id, pair!.b.id].sort()).toEqual(["a", "b"]);
    expect(mm.size()).toBe(0);
  });

  it("does not pair players outside the initial rating window", () => {
    const mm = new Matchmaker();
    mm.add(ticket("a", 1000, 0), 0);
    // 500 apart, both just queued -> window ~100, no match.
    expect(mm.add(ticket("b", 1500, 0), 0)).toBeNull();
    expect(mm.size()).toBe(2);
  });

  it("widens the window the longer a player waits", () => {
    const mm = new Matchmaker();
    mm.add(ticket("a", 1000, 0), 0);
    // 10s later the window has grown by ~500, so a 500 gap now matches.
    const pair = mm.add(ticket("b", 1500, 10_000), 10_000);
    expect(pair).not.toBeNull();
  });

  it("pairs custom games by room code only", () => {
    const mm = new Matchmaker();
    mm.add(ticket("a", 0, 0, { kind: "custom", roomCode: "ROOM1" }), 0);
    expect(mm.add(ticket("b", 0, 0, { kind: "custom", roomCode: "OTHER" }), 0)).toBeNull();
    const pair = mm.add(ticket("c", 0, 0, { kind: "custom", roomCode: "ROOM1" }), 0);
    expect(pair).not.toBeNull();
    expect([pair!.a.id, pair!.b.id].sort()).toEqual(["a", "c"]);
  });

  it("can remove a waiting ticket (queue cancel)", () => {
    const mm = new Matchmaker();
    mm.add(ticket("a", 1000, 0), 0);
    mm.remove("a");
    expect(mm.size()).toBe(0);
  });
});
