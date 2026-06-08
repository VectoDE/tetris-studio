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

export interface TelemetryInput {
  accountId?: string | null;
  event: string;
  payload?: unknown;
}

export type TelemetryResult = { ok: true } | { ok: false; reason: "unknown_event" };

function isKnown(event: string): event is TelemetryEventName {
  return (TELEMETRY_EVENTS as readonly string[]).includes(event);
}

/** Validate and persist a telemetry event. */
export async function recordEvent(db: Database, input: TelemetryInput): Promise<TelemetryResult> {
  if (!isKnown(input.event)) return { ok: false, reason: "unknown_event" };
  await db.recordTelemetry({
    accountId: input.accountId ?? null,
    event: input.event,
    payload: input.payload === undefined ? null : JSON.stringify(input.payload),
    createdAt: Date.now(),
  });
  return { ok: true };
}
