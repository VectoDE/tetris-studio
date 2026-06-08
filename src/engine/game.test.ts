import { describe, expect, it } from "vitest";
import { Game } from "./game";
import { Board } from "./board";
import { BOARD_WIDTH, TOTAL_ROWS, SPAWN_Y } from "./constants";

function playing(seed = 1): Game {
  const g = new Game({ seed, gravity: false });
  g.status = "playing";
  return g;
}

describe("Game", () => {
  it("hard drop locks the piece on the floor", () => {
    const g = playing();
    g.active = { type: "I", rotation: 0, x: 0, y: 0 };
    g.hardDrop();
    const bottom = TOTAL_ROWS - 1;
    // I piece (rotation 0) occupies one horizontal row of 4 cells.
    expect(g.board.grid[bottom].slice(0, 4).every((c) => c === "I")).toBe(true);
    expect(g.stats.pieces).toBe(1);
  });

  it("scores a single line clear at 100 x level", () => {
    const g = playing();
    const bottom = TOTAL_ROWS - 1;
    for (let c = 4; c < BOARD_WIDTH; c++) g.board.grid[bottom][c] = "Z";
    g.active = { type: "I", rotation: 0, x: 0, y: TOTAL_ROWS - 2 };
    g.hardDrop();
    expect(g.stats.lines).toBe(1);
    expect(g.stats.score).toBe(100);
  });

  it("scores a tetris at 800 x level", () => {
    const g = playing();
    // Fill the bottom 4 rows except the left-most column.
    for (let r = TOTAL_ROWS - 4; r < TOTAL_ROWS; r++) {
      for (let c = 1; c < BOARD_WIDTH; c++) g.board.grid[r][c] = "L";
    }
    // Vertical I in the well. Rotation 1 occupies relative column 2, so x = -2
    // places the minos in board column 0.
    g.active = { type: "I", rotation: 1, x: -2, y: TOTAL_ROWS - 4 };
    g.hardDrop();
    expect(g.stats.lines).toBe(4);
    expect(g.stats.score).toBe(800);
  });

  it("rotation with SRS produces a valid placement", () => {
    const g = playing();
    g.active = { type: "T", rotation: 0, x: 4, y: 5 };
    expect(g.rotate(1)).toBe(true);
    expect(g.active.rotation).toBe(1);
    expect(g.board.isValid(g.active)).toBe(true);
  });

  it("ghost lands flush with the floor", () => {
    const g = playing();
    g.active = { type: "O", rotation: 0, x: 4, y: 0 };
    const ghost = g.ghost()!;
    const bottomCells = Board.cellsOf(ghost).map(([, r]) => r);
    expect(Math.max(...bottomCells)).toBe(TOTAL_ROWS - 1);
  });

  it("hold swaps pieces and blocks a second hold until lock", () => {
    const g = playing();
    g.active = { type: "T", rotation: 0, x: 3, y: 5 };
    expect(g.holdPiece()).toBe(true);
    expect(g.hold).toBe("T");
    expect(g.holdPiece()).toBe(false);
  });

  it("hold swap into a blocked spawn triggers game over", () => {
    const g = playing();
    g.hold = "I";
    g.active = { type: "O", rotation: 0, x: 4, y: 5 };
    // Fill the spawn rows so the swapped-in piece cannot be placed.
    for (let c = 0; c < BOARD_WIDTH; c++) {
      g.board.grid[SPAWN_Y][c] = "Z";
      g.board.grid[SPAWN_Y + 1][c] = "Z";
    }
    g.holdPiece();
    expect(g.status).toBe("gameover");
  });

  it("gravity moves the piece down over time", () => {
    const g = new Game({ seed: 3, gravity: true, startLevel: 1 });
    g.status = "playing";
    g.active = { type: "O", rotation: 0, x: 4, y: 0 };
    const startY = g.active.y;
    g.tick(1000); // one second at level 1 ~= one cell
    expect(g.active!.y).toBeGreaterThan(startY);
  });
});
