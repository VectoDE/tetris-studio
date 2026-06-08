import { describe, expect, it } from "vitest";
import { Board } from "./board";
import { BOARD_WIDTH, TOTAL_ROWS } from "./constants";
import type { ActivePiece } from "./types";

describe("Board", () => {
  it("clears full rows and shifts everything down", () => {
    const board = new Board();
    const bottom = TOTAL_ROWS - 1;
    for (let c = 0; c < BOARD_WIDTH; c++) board.grid[bottom][c] = "I";
    board.grid[bottom - 1][0] = "T";

    const cleared = board.clearLines();
    expect(cleared).toBe(1);
    // The stray T should have fallen into the (new) bottom row.
    expect(board.grid[bottom][0]).toBe("T");
    expect(board.grid[bottom][1]).toBeNull();
  });

  it("clears multiple rows at once", () => {
    const board = new Board();
    for (let r = TOTAL_ROWS - 2; r < TOTAL_ROWS; r++) {
      for (let c = 0; c < BOARD_WIDTH; c++) board.grid[r][c] = "O";
    }
    expect(board.clearLines()).toBe(2);
    expect(board.fullRows()).toEqual([]);
  });

  it("rejects out-of-bounds and overlapping placements", () => {
    const board = new Board();
    board.grid[TOTAL_ROWS - 1][0] = "Z";
    const overlapping: ActivePiece = { type: "O", rotation: 0, x: 0, y: TOTAL_ROWS - 2 };
    expect(board.isValid(overlapping)).toBe(false);
    const offBoard: ActivePiece = { type: "O", rotation: 0, x: BOARD_WIDTH - 1, y: 0 };
    expect(board.isValid(offBoard)).toBe(false);
  });
});
