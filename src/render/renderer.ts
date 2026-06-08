import { BOARD_WIDTH, BUFFER_ROWS, PIECE_CELLS, VISIBLE_ROWS } from "../engine/constants";
import { Board } from "../engine/board";
import type { Game } from "../engine/game";
import type { Cell, PieceType } from "../engine/types";
import type { Theme } from "./theme";

const CELL = 30;

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private holdCtx: CanvasRenderingContext2D;
  private nextCtx: CanvasRenderingContext2D;

  constructor(
    board: HTMLCanvasElement,
    holdCanvas: HTMLCanvasElement,
    nextCanvas: HTMLCanvasElement,
    private theme: Theme,
  ) {
    this.ctx = required(board.getContext("2d"));
    this.holdCtx = required(holdCanvas.getContext("2d"));
    this.nextCtx = required(nextCanvas.getContext("2d"));
    this.setupCanvas(board, BOARD_WIDTH * CELL, VISIBLE_ROWS * CELL);
    this.setupCanvas(holdCanvas, 4 * CELL, 4 * CELL);
    this.setupCanvas(nextCanvas, 4 * CELL, 14 * CELL);
  }

  setTheme(theme: Theme): void {
    this.theme = theme;
  }

  private cellColor(cell: Cell): string {
    if (cell === "G") return this.theme.garbage;
    return cell ? this.theme.pieces[cell] : this.theme.background;
  }

  private setupCanvas(canvas: HTMLCanvasElement, w: number, h: number): void {
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.aspectRatio = `${w} / ${h}`;
    const ctx = required(canvas.getContext("2d"));
    ctx.scale(dpr, dpr);
  }

  private drawCell(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
    const px = x * CELL;
    const py = y * CELL;
    ctx.fillStyle = color;
    ctx.fillRect(px, py, CELL, CELL);
    // Bevel highlight.
    ctx.fillStyle = "rgba(255,255,255,0.22)";
    ctx.fillRect(px, py, CELL, 3);
    ctx.fillRect(px, py, 3, CELL);
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.fillRect(px, py + CELL - 3, CELL, 3);
    ctx.fillRect(px + CELL - 3, py, 3, CELL);
  }

  render(game: Game): void {
    const ctx = this.ctx;
    const w = BOARD_WIDTH * CELL;
    const h = VISIBLE_ROWS * CELL;
    ctx.fillStyle = this.theme.background;
    ctx.fillRect(0, 0, w, h);

    // Grid lines.
    ctx.strokeStyle = this.theme.grid;
    ctx.lineWidth = 1;
    for (let c = 0; c <= BOARD_WIDTH; c++) {
      ctx.beginPath();
      ctx.moveTo(c * CELL + 0.5, 0);
      ctx.lineTo(c * CELL + 0.5, h);
      ctx.stroke();
    }
    for (let r = 0; r <= VISIBLE_ROWS; r++) {
      ctx.beginPath();
      ctx.moveTo(0, r * CELL + 0.5);
      ctx.lineTo(w, r * CELL + 0.5);
      ctx.stroke();
    }

    // Locked cells (only visible rows).
    for (let row = BUFFER_ROWS; row < game.board.height; row++) {
      for (let col = 0; col < BOARD_WIDTH; col++) {
        const cell = game.board.grid[row][col];
        if (cell) this.drawCell(ctx, col, row - BUFFER_ROWS, this.cellColor(cell));
      }
    }

    // Ghost piece.
    const ghost = game.ghost();
    if (ghost) {
      ctx.fillStyle = this.theme.ghost;
      for (const [col, r] of Board.cellsOf(ghost)) {
        const vr = r - BUFFER_ROWS;
        if (vr >= 0) ctx.fillRect(col * CELL, vr * CELL, CELL, CELL);
      }
    }

    // Active piece.
    if (game.active) {
      const color = this.theme.pieces[game.active.type];
      for (const [col, r] of Board.cellsOf(game.active)) {
        const vr = r - BUFFER_ROWS;
        if (vr >= 0) this.drawCell(ctx, col, vr, color);
      }
    }

    this.drawHold(game.hold, game.canHold);
    this.drawNext(game.preview(5));
  }

  private drawHold(type: PieceType | null, canHold: boolean): void {
    const ctx = this.holdCtx;
    ctx.fillStyle = this.theme.background;
    ctx.fillRect(0, 0, 4 * CELL, 4 * CELL);
    if (type) this.drawMini(ctx, type, 0, canHold ? 1 : 0.35);
  }

  private drawNext(types: PieceType[]): void {
    const ctx = this.nextCtx;
    ctx.fillStyle = this.theme.background;
    ctx.fillRect(0, 0, 4 * CELL, 14 * CELL);
    types.slice(0, 5).forEach((t, i) => this.drawMini(ctx, t, i * 2.8, 1));
  }

  private drawMini(ctx: CanvasRenderingContext2D, type: PieceType, rowOffset: number, alpha: number): void {
    const cells = PIECE_CELLS[type][0];
    const cols = cells.map(([c]) => c);
    const rows = cells.map(([, r]) => r);
    const minC = Math.min(...cols);
    const maxC = Math.max(...cols);
    const wCells = maxC - minC + 1;
    const mini = CELL * 0.7;
    const offX = (4 * CELL - wCells * mini) / 2 - minC * mini;
    const offY = rowOffset * CELL + mini * 0.4;
    const minR = Math.min(...rows);
    ctx.save();
    ctx.globalAlpha = alpha;
    for (const [c, r] of cells) {
      const px = offX + c * mini;
      const py = offY + (r - minR) * mini;
      ctx.fillStyle = this.theme.pieces[type];
      ctx.fillRect(px, py, mini, mini);
      ctx.fillStyle = "rgba(255,255,255,0.22)";
      ctx.fillRect(px, py, mini, 2);
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      ctx.fillRect(px, py + mini - 2, mini, 2);
    }
    ctx.restore();
  }
}

function required<T>(value: T | null): T {
  if (value == null) throw new Error("Canvas 2D context unavailable");
  return value;
}
