import type { Progress } from "./progression";
import type { Inventory } from "./cosmetics";
import type { CareerStats } from "./achievements";

/** The full per-account save bundle synced to the cloud. */
export interface PlayerSave {
  version: 1;
  updatedAt: number;
  progress: Progress;
  inventory: Inventory;
  career: CareerStats;
  unlockedAchievements: string[];
  /** Opaque serialized settings blob (owned by the settings module). */
  settings: string | null;
}

export const SAVE_VERSION = 1;

export function emptyCareer(): CareerStats {
  return { gamesPlayed: 0, wins: 0, totalLines: 0, bestScore: 0, tetrises: 0, tSpins: 0, maxCombo: 0 };
}

/**
 * Resolve local vs. cloud saves. Last-write-wins by `updatedAt`; ties prefer the
 * cloud copy so a freshly synced device stays canonical.
 */
export function mergeSaves(local: PlayerSave, remote: PlayerSave): PlayerSave {
  return remote.updatedAt >= local.updatedAt ? remote : local;
}

export function serializeSave(save: PlayerSave): string {
  return JSON.stringify(save);
}

/** Parse + validate an untrusted save; returns null if malformed. */
export function deserializeSave(raw: string): PlayerSave | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const d = data as Record<string, unknown>;
  if (d.version !== SAVE_VERSION) return null;
  if (typeof d.updatedAt !== "number") return null;
  if (typeof d.progress !== "object" || d.progress === null) return null;
  if (typeof d.inventory !== "object" || d.inventory === null) return null;
  if (typeof d.career !== "object" || d.career === null) return null;
  if (!Array.isArray(d.unlockedAchievements)) return null;
  return data as PlayerSave;
}
