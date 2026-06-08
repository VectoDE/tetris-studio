import type { Database } from "./db";
import {
  deserializeSave,
  mergeSaves,
  serializeSave,
  type PlayerSave,
} from "../progression/cloudSave";

export type SyncResult =
  | { ok: true; save: PlayerSave; source: "incoming" | "cloud" }
  | { ok: false; reason: "malformed" };

/**
 * Cloud sync: merge an incoming save with the stored one (last-write-wins),
 * persist the winner, and return it. Lets a player pick up exactly where they
 * left off on any device.
 */
export async function syncSave(db: Database, accountId: string, incoming: PlayerSave): Promise<SyncResult> {
  const stored = await db.getSave(accountId);
  let winner = incoming;
  let source: "incoming" | "cloud" = "incoming";

  if (stored) {
    const parsed = deserializeSave(stored.data);
    if (parsed) {
      winner = mergeSaves(incoming, parsed);
      source = winner === parsed ? "cloud" : "incoming";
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
