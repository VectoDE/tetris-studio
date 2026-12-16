/**
 * Wire protocol for the realtime multiplayer gateway. Messages are small JSON
 * objects with a `t` (type) discriminator. The protocol is versioned so the
 * server can reject incompatible clients during the handshake.
 */
export const PROTOCOL_VERSION = 1;

export type InputAction =
  | "left"
  | "right"
  | "cw"
  | "ccw"
  | "rotate180"
  | "softDropOn"
  | "softDropOff"
  | "hardDrop"
  | "hold";

export type QueueKind = "ranked" | "casual" | "custom";

/** Line-clear notification used for garbage routing during a match. */
export interface ClearReport {
  lines: number;
  tSpin: "none" | "mini" | "full";
  combo: number;
  backToBack: boolean;
  perfectClear?: boolean;
}

export type ClientMessage =
  | { t: "hello"; version: number; token?: string }
  | { t: "queue"; kind: QueueKind; roomCode?: string }
  | { t: "cancelQueue" }
  | { t: "ready" }
  | { t: "input"; seq: number; frame: number; action: InputAction }
  | { t: "clear"; clear: ClearReport }
  | { t: "topout" }
  | { t: "resign" }
  | { t: "ping"; ts: number };

export type ServerMessage =
  | { t: "welcome"; playerId: string; version: number }
  | { t: "queued"; kind: QueueKind }
  | { t: "matchFound"; matchId: string; seed: number; opponents: string[] }
  | { t: "start"; startsAt: number }
  | { t: "garbage"; amount: number; column: number }
  | { t: "opponentState"; playerId: string; topRow: number; alive: boolean }
  | { t: "result"; winnerId: string | null }
  | { t: "pong"; ts: number }
  | { t: "error"; code: string; message: string };

const INPUT_ACTIONS = new Set<InputAction>([
  "left", "right", "cw", "ccw", "rotate180",
  "softDropOn", "softDropOff", "hardDrop", "hold",
]);

const QUEUE_KINDS = new Set<QueueKind>(["ranked", "casual", "custom"]);
const TSPINS = new Set(["none", "mini", "full"]);

/** Largest raw client message the gateway accepts (also the WebSocket maxPayload). */
export const MAX_CLIENT_MESSAGE_BYTES = 4096;
/** Room codes: short, URL-safe, case-sensitive. */
export const ROOM_CODE_RE = /^[A-Za-z0-9_-]{4,16}$/;
const MAX_TOKEN_LENGTH = 128;
/** Upper bound for frame / sequence counters (about 9.9 hours at 60 fps). */
const MAX_COUNTER = 60 * 60 * 60 * 10 - 1;

function isInt(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
}

function parseClear(v: unknown): ClearReport | null {
  if (!isObj(v)) return null;
  if (!isInt(v.lines, 0, 4)) return null;
  if (typeof v.tSpin !== "string" || !TSPINS.has(v.tSpin)) return null;
  if (!isInt(v.combo, 0, 100) || typeof v.backToBack !== "boolean") return null;
  return {
    lines: v.lines,
    tSpin: v.tSpin as ClearReport["tSpin"],
    combo: v.combo,
    backToBack: v.backToBack,
    perfectClear: v.perfectClear === true,
  };
}

export function encode(msg: ClientMessage | ServerMessage): string {
  return JSON.stringify(msg);
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** Parse + validate an untrusted client message; returns null if malformed. */
export function parseClientMessage(raw: string): ClientMessage | null {
  if (typeof raw !== "string" || raw.length > MAX_CLIENT_MESSAGE_BYTES) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(data) || typeof data.t !== "string") return null;

  switch (data.t) {
    case "hello":
      if (!isInt(data.version, 0, 1_000_000)) return null;
      if (data.token !== undefined && (typeof data.token !== "string" || data.token.length > MAX_TOKEN_LENGTH)) return null;
      return { t: "hello", version: data.version, token: typeof data.token === "string" ? data.token : undefined };
    case "queue":
      if (!QUEUE_KINDS.has(data.kind as QueueKind)) return null;
      if (data.roomCode !== undefined && (typeof data.roomCode !== "string" || !ROOM_CODE_RE.test(data.roomCode))) return null;
      return { t: "queue", kind: data.kind as QueueKind, roomCode: typeof data.roomCode === "string" ? data.roomCode : undefined };
    case "cancelQueue":
      return { t: "cancelQueue" };
    case "ready":
      return { t: "ready" };
    case "input":
      if (!isInt(data.seq, 0, MAX_COUNTER) || !isInt(data.frame, 0, MAX_COUNTER)) return null;
      if (!INPUT_ACTIONS.has(data.action as InputAction)) return null;
      return { t: "input", seq: data.seq, frame: data.frame, action: data.action as InputAction };
    case "clear": {
      const c = parseClear(data.clear);
      return c ? { t: "clear", clear: c } : null;
    }
    case "topout":
      return { t: "topout" };
    case "resign":
      return { t: "resign" };
    case "ping":
      if (typeof data.ts !== "number" || !Number.isFinite(data.ts)) return null;
      return { t: "ping", ts: data.ts };
    default:
      return null;
  }
}
