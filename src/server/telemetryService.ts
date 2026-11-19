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

/** Largest serialized payload stored per event. */
export const MAX_TELEMETRY_PAYLOAD_BYTES = 4096;

export type TelemetryResult =
  | { ok: true }
  | { ok: false; reason: "unknown_event" | "payload_too_large" | "login_required" };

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
    if (payload !== null && payload.length > MAX_TELEMETRY_PAYLOAD_BYTES) return { ok: false, reason: "payload_too_large" };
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
