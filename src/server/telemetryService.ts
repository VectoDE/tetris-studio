import type { Database } from "./db";

/** Allowed telemetry event names (allowlist keeps the table clean). */
export const TELEMETRY_EVENTS = [
  "game_start",
  "game_end",
  "match_start",
  "match_end",
  "purchase",
  "error",
] as const;

export type TelemetryEventName = (typeof TELEMETRY_EVENTS)[number];

/**
 * Events that describe an account's own activity (purchases, online matches)
 * are only accepted with a valid session: anonymous senders could otherwise
 * fill them with made-up data. Client-side game events and errors stay open.
 */
export const LOGIN_REQUIRED_EVENTS: ReadonlySet<TelemetryEventName> = new Set(["purchase", "match_start", "match_end"]);

/** Telemetry is kept for 90 days, then deleted by {@link purgeOldTelemetry}. */
export const TELEMETRY_RETENTION_MS = 90 * 24 * 60 * 60_000;

export interface TelemetryInput {
  /** From the authenticated session (or null for anonymous events), never from the body. */
  accountId?: string | null;
  event: unknown;
  payload?: unknown;
}

/** Largest serialized payload stored per event (UTF-8 bytes). */
export const MAX_TELEMETRY_PAYLOAD_BYTES = 4096;

type FieldRule =
  | { type: "string"; max: number }
  | { type: "int"; min: number; max: number }
  | { type: "enum"; values: readonly string[] };

const MODE: FieldRule = { type: "string", max: 32 };
const ID: FieldRule = { type: "string", max: 36 };
const COUNT: FieldRule = { type: "int", min: 0, max: 1_000_000_000 };
const DURATION_MS: FieldRule = { type: "int", min: 0, max: 24 * 60 * 60_000 };

/**
 * Payload schema per event: the payload is optional, but when present it must
 * be a flat object with only these fields (all optional), each with its type
 * and size bound. Anything else (unknown fields, nesting, free text beyond the
 * bounds) is refused, so the table only holds what the analysis needs and no
 * stray personal data (GDPR Art. 5(1)(c), data minimisation).
 */
export const TELEMETRY_PAYLOAD_SCHEMAS: Record<TelemetryEventName, Readonly<Record<string, FieldRule>>> = {
  game_start: { mode: MODE },
  game_end: { mode: MODE, score: COUNT, lines: COUNT, level: { type: "int", min: 0, max: 1000 }, durationMs: DURATION_MS },
  match_start: { matchId: ID, mode: MODE },
  match_end: { matchId: ID, mode: MODE, result: { type: "enum", values: ["win", "loss", "draw"] }, durationMs: DURATION_MS },
  purchase: { sku: { type: "string", max: 64 }, price: COUNT, currency: { type: "string", max: 8 } },
  error: { code: { type: "string", max: 64 }, msg: { type: "string", max: 512 } },
};

function fieldOk(rule: FieldRule, v: unknown): boolean {
  switch (rule.type) {
    case "string":
      return typeof v === "string" && v.length <= rule.max;
    case "int":
      return typeof v === "number" && Number.isInteger(v) && v >= rule.min && v <= rule.max;
    case "enum":
      return typeof v === "string" && rule.values.includes(v);
  }
}

/** True if `payload` is a flat object that matches the event's schema. */
export function validTelemetryPayload(event: TelemetryEventName, payload: unknown): boolean {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return false;
  const schema = TELEMETRY_PAYLOAD_SCHEMAS[event];
  return Object.entries(payload).every(([k, v]) => Object.hasOwn(schema, k) && fieldOk(schema[k], v));
}

export type TelemetryResult =
  | { ok: true }
  | { ok: false; reason: "unknown_event" | "payload_too_large" | "invalid_payload" | "login_required" };

function isKnown(event: unknown): event is TelemetryEventName {
  return typeof event === "string" && (TELEMETRY_EVENTS as readonly string[]).includes(event);
}

/** Validate and persist a telemetry event. */
export async function recordEvent(db: Database, input: TelemetryInput): Promise<TelemetryResult> {
  if (!isKnown(input.event)) return { ok: false, reason: "unknown_event" };
  if (!input.accountId && LOGIN_REQUIRED_EVENTS.has(input.event)) return { ok: false, reason: "login_required" };
  let payload: string | null = null;
  if (input.payload !== undefined) {
    payload = JSON.stringify(input.payload) ?? null;
    if (payload !== null && new TextEncoder().encode(payload).length > MAX_TELEMETRY_PAYLOAD_BYTES) {
      return { ok: false, reason: "payload_too_large" };
    }
    if (!validTelemetryPayload(input.event, input.payload)) return { ok: false, reason: "invalid_payload" };
  }
  await db.recordTelemetry({
    accountId: input.accountId ?? null,
    event: input.event,
    payload,
    createdAt: Date.now(),
  });
  return { ok: true };
}

/** Delete telemetry older than the retention period; returns the number of removed events. */
export function purgeOldTelemetry(db: Database, now: number): Promise<number> {
  return db.purgeTelemetry(now - TELEMETRY_RETENTION_MS);
}
