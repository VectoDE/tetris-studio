import { describe, expect, it } from "vitest";
import { MatchRoom } from "./match";
import { TOTAL_ROWS } from "../engine/constants";

function room(): MatchRoom {
  return new MatchRoom({ seed: 42, playerIds: ["a", "b"], config: { gravity: false } });
}

describe("MatchRoom", () => {
  it("forwards attack to the opponent's pending queue", () => {
    const m = room();
    m.reportClear("a", { lines: 4, tSpin: "none", combo: 0, backToBack: false });
    expect(m.players.get("b")!.garbage.pendingTotal()).toBe(4);
    expect(m.players.get("a")!.attackSent).toBe(4);
  });

  it("incoming garbage is cancelled by the receiver's own attack", () => {
    const m = room();
    // a sends 4 to b.
    m.reportClear("a", { lines: 4, tSpin: "none", combo: 0, backToBack: false });
    // b answers with a tetris (4) which fully cancels; nothing reaches a.
    m.reportClear("b", { lines: 4, tSpin: "none", combo: 0, backToBack: false });
    expect(m.players.get("b")!.garbage.pendingTotal()).toBe(0);
    expect(m.players.get("a")!.garbage.pendingTotal()).toBe(0);
  });

  it("applies pending garbage rows to the board", () => {
    const m = room();
    m.reportClear("a", { lines: 2, tSpin: "none", combo: 0, backToBack: false }); // 1 line to b
    const applied = m.applyPendingGarbage("b");
    expect(applied).toBe(1);
    const board = m.players.get("b")!.game.board;
    // Bottom row is garbage with exactly one hole.
    const bottom = board.grid[TOTAL_ROWS - 1];
    expect(bottom.filter((c) => c === "G").length).toBe(board.width - 1);
    expect(bottom.filter((c) => c === null).length).toBe(1);
  });

  it("declares a winner when only one player remains", () => {
    const m = room();
    expect(m.finished).toBe(false);
    m.eliminate("b");
    expect(m.finished).toBe(true);
    expect(m.winnerId).toBe("a");
  });

  it("uses the same piece seed for all players (fairness)", () => {
    const m = room();
    const a = m.players.get("a")!.game.preview(7).join("");
    const b = m.players.get("b")!.game.preview(7).join("");
    expect(a).toBe(b);
  });

  it("is deterministic: same seed yields the same garbage holes", () => {
    const m1 = new MatchRoom({ seed: 7, playerIds: ["a", "b"], config: { gravity: false } });
    const m2 = new MatchRoom({ seed: 7, playerIds: ["a", "b"], config: { gravity: false } });
    m1.reportClear("a", { lines: 4, tSpin: "none", combo: 0, backToBack: false });
    m2.reportClear("a", { lines: 4, tSpin: "none", combo: 0, backToBack: false });
    m1.applyPendingGarbage("b");
    m2.applyPendingGarbage("b");
    const hole1 = m1.players.get("b")!.game.board.grid[TOTAL_ROWS - 1].indexOf(null);
    const hole2 = m2.players.get("b")!.game.board.grid[TOTAL_ROWS - 1].indexOf(null);
    expect(hole1).toBe(hole2);
  });
});
