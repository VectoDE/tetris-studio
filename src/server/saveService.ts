import type { Database } from "./db";
import {
  deserializeSave,
  mergeSaves,
  serializeSave,
  type PlayerSave,
} from "../progression/cloudSave";

/** Largest cloud save accepted per account. */
export const MAX_SAVE_BYTES = 256 * 1024;
/** Clock skew tolerated for a client's `updatedAt`. */
export const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

export type SyncResult =
  | { ok: true; save: PlayerSave; source: "incoming" | "cloud" }
  | { ok: false; reason: "malformed" | "too_large" };

/**
 * Cloud sync: merge an incoming save with the stored one (last-write-wins),
 * persist the winner, and return it. Lets a player pick up exactly where they
 * left off on any device. `accountId` must come from the authenticated
 * session; the incoming body is untrusted and validated here.
 */
export async function syncSave(
  db: Database,
  accountId: string,
  incomingRaw: unknown,
  now: number = Date.now(),
): Promise<SyncResult> {
  let raw: string;
  try {
    raw = typeof incomingRaw === "string" ? incomingRaw : JSON.stringify(incomingRaw);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (typeof raw !== "string") return { ok: false, reason: "malformed" };
  if (raw.length > MAX_SAVE_BYTES) return { ok: false, reason: "too_large" };
  const parsed = deserializeSave(raw);
  if (!parsed || !Number.isFinite(parsed.updatedAt) || parsed.updatedAt < 0) return { ok: false, reason: "malformed" };
  // A far-future timestamp would make this copy win every later merge.
  const incoming: PlayerSave = { ...parsed, updatedAt: Math.min(parsed.updatedAt, now + MAX_FUTURE_SKEW_MS) };

  const stored = await db.getSave(accountId);
  let winner = incoming;
  let source: "incoming" | "cloud" = "incoming";

  if (stored) {
    const cloud = deserializeSave(stored.data);
    if (cloud) {
      winner = mergeSaves(incoming, cloud);
      source = winner === cloud ? "cloud" : "incoming";
    }
  }

  await db.putSave({ accountId, data: serializeSave(winner), updatedAt: winner.updatedAt });
  return { ok: true, save: winner, source };
}

/** Load the stored cloud save for an account, or null if none/malformed. */
export async function loadSave(db: Database, accountId: string): Promise<PlayerSave | null> {
  const stored = await db.getSave(accountId);
  if (!stored) return null;
  return deserializeSave(stored.data);
}
