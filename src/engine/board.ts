import { BOARD_WIDTH, PIECE_CELLS, TOTAL_ROWS } from "./constants";
import type { ActivePiece, Cell, PieceType } from "./types";

/** Mutable board grid stored row-major, top row first. */
export class Board {
  readonly width = BOARD_WIDTH;
  readonly height = TOTAL_ROWS;
  readonly grid: Cell[][];

  constructor(grid?: Cell[][]) {
    this.grid = grid ?? Board.empty();
  }

  static empty(): Cell[][] {
    return Array.from({ length: TOTAL_ROWS }, () =>
      Array.from({ length: BOARD_WIDTH }, () => null as Cell),
    );
  }

  at(col: number, row: number): Cell {
    if (row < 0 || row >= this.height || col < 0 || col >= this.width) return null;
    return this.grid[row][col];
  }

  /** Absolute board cells occupied by a piece in a given placement. */
  static cellsOf(piece: ActivePiece): Array<[number, number]> {
    const shape = PIECE_CELLS[piece.type][piece.rotation];
    return shape.map(([cx, cy]) => [piece.x + cx, piece.y + cy] as [number, number]);
  }

  /** True if the placement is valid (in bounds horizontally/below, no overlap). */
  isValid(piece: ActivePiece): boolean {
    for (const [col, row] of Board.cellsOf(piece)) {
      if (col < 0 || col >= this.width) return false;
      if (row >= this.height) return false;
      // Cells above the top buffer are allowed (row < 0) so rotation near the
      // ceiling does not immediately fail; only occupied cells block.
      if (row >= 0 && this.grid[row][col] !== null) return false;
    }
    return true;
  }

  /** Lock a piece into the grid. */
  lock(piece: ActivePiece): void {
    for (const [col, row] of Board.cellsOf(piece)) {
      if (row >= 0 && row < this.height && col >= 0 && col < this.width) {
        this.grid[row][col] = piece.type as PieceType;
      }
    }
  }

  /** Clear full lines and return the number cleared. */
  clearLines(): number {
    let cleared = 0;
    for (let row = this.height - 1; row >= 0; row--) {
      if (this.grid[row].every((c) => c !== null)) {
        this.grid.splice(row, 1);
        this.grid.unshift(Array.from({ length: this.width }, () => null as Cell));
        cleared++;
        row++; // Re-check the same index after the shift-down.
      }
    }
    return cleared;
  }

  /** Indices of currently full rows (used for clear animations). */
  fullRows(): number[] {
    const rows: number[] = [];
    for (let row = 0; row < this.height; row++) {
      if (this.grid[row].every((c) => c !== null)) rows.push(row);
    }
    return rows;
  }

  /** Highest occupied row index, or this.height if the board is empty. */
  topRow(): number {
    for (let row = 0; row < this.height; row++) {
      if (this.grid[row].some((c) => c !== null)) return row;
    }
    return this.height;
  }

  /**
   * Push `count` garbage rows up from the bottom. Each garbage row is solid
   * except for a single hole column. Returns true if any existing block was
   * pushed above the ceiling (a topping-out condition for the receiver).
   */
  addGarbageRows(count: number, holeColumn: number): boolean {
    if (count <= 0) return false;
    const hole = ((holeColumn % this.width) + this.width) % this.width;
    const overflow = this.topRow() - count < 0;
    for (let i = 0; i < count; i++) {
      this.grid.shift();
      const row: Cell[] = Array.from({ length: this.width }, (_, c) =>
        c === hole ? null : ("G" as Cell),
      );
      this.grid.push(row);
    }
    return overflow;
  }
}
