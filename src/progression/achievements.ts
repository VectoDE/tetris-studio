/** Achievement definitions + evaluation against career stats. */

export interface CareerStats {
  gamesPlayed: number;
  wins: number;
  totalLines: number;
  bestScore: number;
  tetrises: number;
  tSpins: number;
  maxCombo: number;
}

export interface Achievement {
  code: string;
  name: string;
  description: string;
  test: (s: CareerStats) => boolean;
}

export const ACHIEVEMENTS: Achievement[] = [
  { code: "first_game", name: "First Drop", description: "Play your first game", test: (s) => s.gamesPlayed >= 1 },
  { code: "first_win", name: "Victory", description: "Win a multiplayer match", test: (s) => s.wins >= 1 },
  { code: "lines_1000", name: "Line Cook", description: "Clear 1,000 lines total", test: (s) => s.totalLines >= 1000 },
  { code: "score_100k", name: "High Roller", description: "Score 100,000 in one game", test: (s) => s.bestScore >= 100000 },
  { code: "tetris_100", name: "Four by Four", description: "Clear 100 Tetrises", test: (s) => s.tetrises >= 100 },
  { code: "tspin_50", name: "Spin Doctor", description: "Land 50 T-spins", test: (s) => s.tSpins >= 50 },
  { code: "combo_10", name: "Comboist", description: "Reach a 10+ combo", test: (s) => s.maxCombo >= 10 },
  { code: "wins_100", name: "Centurion", description: "Win 100 matches", test: (s) => s.wins >= 100 },
];

const BY_CODE = new Map(ACHIEVEMENTS.map((a) => [a.code, a]));

export function achievementByCode(code: string): Achievement | undefined {
  return BY_CODE.get(code);
}

/**
 * Return achievement codes newly unlocked by `stats` that are not already in
 * `alreadyUnlocked`.
 */
export function evaluateAchievements(stats: CareerStats, alreadyUnlocked: string[] = []): string[] {
  const have = new Set(alreadyUnlocked);
  return ACHIEVEMENTS.filter((a) => !have.has(a.code) && a.test(stats)).map((a) => a.code);
}
