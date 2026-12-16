export type PieceType = "I" | "J" | "L" | "O" | "S" | "T" | "Z";

/** Marker for an indestructible-coloured garbage cell sent by an opponent. */
export type GarbageCell = "G";

/** Rotation state: 0 = spawn, 1 = clockwise (R), 2 = 180, 3 = counter-clockwise (L). */
export type Rotation = 0 | 1 | 2 | 3;

/** A cell occupied either by an empty value (null), a piece type, or garbage. */
export type Cell = PieceType | GarbageCell | null;

/** [column, row] offset pair. */
export type Cell2 = readonly [number, number];

export interface ActivePiece {
  type: PieceType;
  rotation: Rotation;
  /** Column of the bounding-box top-left on the board. */
  x: number;
  /** Row of the bounding-box top-left on the board (0 = top). */
  y: number;
}
