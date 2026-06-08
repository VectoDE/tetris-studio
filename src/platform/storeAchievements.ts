/**
 * Cross-store achievement mapping. The game tracks achievements by internal
 * code (see {@link ACHIEVEMENTS}); each storefront has its own identifier scheme:
 *  - Steam  : API name (string id passed to ISteamUserStats::SetAchievement)
 *  - Microsoft Store / Xbox : numeric achievement id
 *  - Epic Online Services : achievement (stat) name
 *
 * Keeping the mapping in one typed table means the publish jobs and the runtime
 * unlock hooks stay in sync, and a test enforces that every achievement is
 * mapped for every store (no silent gaps when new achievements are added).
 */
import { ACHIEVEMENTS } from "../progression/achievements";

export type StoreId = "steam" | "microsoft" | "epic";

export interface StoreAchievementIds {
  steam: string;
  microsoft: string;
  epic: string;
}

export const STORE_ACHIEVEMENTS: Record<string, StoreAchievementIds> = {
  first_game: { steam: "ACH_FIRST_GAME", microsoft: "1", epic: "FIRST_GAME" },
  first_win: { steam: "ACH_FIRST_WIN", microsoft: "2", epic: "FIRST_WIN" },
  lines_1000: { steam: "ACH_LINES_1000", microsoft: "3", epic: "LINES_1000" },
  score_100k: { steam: "ACH_SCORE_100K", microsoft: "4", epic: "SCORE_100K" },
  tetris_100: { steam: "ACH_TETRIS_100", microsoft: "5", epic: "TETRIS_100" },
  tspin_50: { steam: "ACH_TSPIN_50", microsoft: "6", epic: "TSPIN_50" },
  combo_10: { steam: "ACH_COMBO_10", microsoft: "7", epic: "COMBO_10" },
  wins_100: { steam: "ACH_WINS_100", microsoft: "8", epic: "WINS_100" },
};

/** Resolve the storefront-specific id for an internal achievement code. */
export function storeAchievementId(code: string, store: StoreId): string | undefined {
  return STORE_ACHIEVEMENTS[code]?.[store];
}

/** Internal codes that have no mapping yet (used by tests and tooling). */
export function unmappedAchievements(): string[] {
  return ACHIEVEMENTS.filter((a) => !STORE_ACHIEVEMENTS[a.code]).map((a) => a.code);
}
