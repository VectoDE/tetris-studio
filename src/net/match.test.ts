import { describe, expect, it } from "vitest";
import { MatchRoom, MAX_LAG_FRAMES, MAX_LEAD_FRAMES } from "./match";
import { TOTAL_ROWS } from "../engine/constants";
import { Board } from "../engine/board";
import { Game } from "../engine/game";

/** First seed whose opening piece is an I (so a vertical drop can score a tetris). */
function seedWithOpeningI(): number {
  for (let seed = 1; seed < 10_000; seed++) {
    const g = new Game({ seed });
    g.start();
    if (g.active?.type === "I") return seed;
  }
  throw new Error("no seed found");
}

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

  it("derives garbage from the server-side simulation (vertical I = tetris = 4 lines)", () => {
    const seed = seedWithOpeningI();
    const m = new MatchRoom({ seed, playerIds: ["a", "b"] });
    m.start();
    const a = m.players.get("a")!.game;
    // Where will the I land once rotated? Leave exactly that column open in the bottom 4 rows.
    const probe = new Game({ seed });
    probe.start();
    probe.rotate(1);
    const column = Board.cellsOf(probe.ghost()!)[0][0];
    for (let r = TOTAL_ROWS - 4; r < TOTAL_ROWS; r++) {
      for (let c = 0; c < a.board.width; c++) a.board.grid[r][c] = c === column ? null : "G";
    }
    // One extra block above, away from the I's column, so the clear is not a perfect clear.
    a.board.grid[TOTAL_ROWS - 5][column === 0 ? 9 : 0] = "G";
    expect(m.applyInput("a", 0, "cw", 0)).toMatchObject({ ok: true, sent: [] });
    const out = m.applyInput("a", 0, "hardDrop", 0);
    expect(out.ok && out.sent).toEqual([expect.objectContaining({ to: "b", amount: 4 })]);
    expect(m.players.get("b")!.garbage.pendingTotal()).toBe(4);
  });

  it("refuses inputs before start, out of order or too far ahead", () => {
    const m = new MatchRoom({ seed: 3, playerIds: ["a", "b"] });
    expect(m.applyInput("a", 0, "left", 0)).toEqual({ ok: false, reason: "not_playing" });
    m.start();
    expect(m.applyInput("a", 10, "left", 0)).toMatchObject({ ok: true });
    expect(m.applyInput("a", 5, "left", 0)).toEqual({ ok: false, reason: "frame_out_of_order" });
    expect(m.applyInput("a", MAX_LEAD_FRAMES + 1, "left", 0)).toEqual({ ok: false, reason: "frame_ahead" });
  });

  it("catchUp advances lagging players to the lag limit", () => {
    const m = new MatchRoom({ seed: 3, playerIds: ["a", "b"] });
    m.start();
    m.catchUp(MAX_LAG_FRAMES + 100);
    expect(m.players.get("a")!.frame).toBe(100);
    expect(m.players.get("b")!.frame).toBe(100);
  });
});
