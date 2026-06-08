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

function parseClear(v: unknown): ClearReport | null {
  if (!isObj(v)) return null;
  if (typeof v.lines !== "number" || v.lines < 0 || v.lines > 4) return null;
  if (typeof v.tSpin !== "string" || !TSPINS.has(v.tSpin)) return null;
  if (typeof v.combo !== "number" || typeof v.backToBack !== "boolean") return null;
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
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(data) || typeof data.t !== "string") return null;

  switch (data.t) {
    case "hello":
      if (typeof data.version !== "number") return null;
      return { t: "hello", version: data.version, token: typeof data.token === "string" ? data.token : undefined };
    case "queue":
      if (!QUEUE_KINDS.has(data.kind as QueueKind)) return null;
      return { t: "queue", kind: data.kind as QueueKind, roomCode: typeof data.roomCode === "string" ? data.roomCode : undefined };
    case "cancelQueue":
      return { t: "cancelQueue" };
    case "ready":
      return { t: "ready" };
    case "input":
      if (typeof data.seq !== "number" || typeof data.frame !== "number") return null;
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
      if (typeof data.ts !== "number") return null;
      return { t: "ping", ts: data.ts };
    default:
      return null;
  }
}
