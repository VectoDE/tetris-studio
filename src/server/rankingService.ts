import type { Database, LeaderboardEntry, RankingRecord } from "./db";
import { updateElo } from "../competitive/elo";

export interface RankedResult {
  winner: RankingRecord;
  loser: RankingRecord;
}

/**
 * Apply a ranked 1v1 result: pull both players' current ratings (defaulting new
 * players to the default rating), update them via ELO, bump win/loss counts and
 * persist. Read and write happen in one transaction (row locks in MySQL), so two
 * results finishing at the same time cannot overwrite each other's update.
 */
export async function applyRankedResult(
  db: Database,
  season: number,
  winnerId: string,
  loserId: string,
): Promise<RankedResult> {
  const [winner, loser] = await db.updateRankings(season, [winnerId, loserId], ([w, l]) => {
    const updated = updateElo(w.rating, l.rating, 1);
    return [
      { ...w, rating: updated.ratingA, wins: w.wins + 1 },
      { ...l, rating: updated.ratingB, losses: l.losses + 1 },
    ];
  });
  return { winner, loser };
}

export function getLeaderboard(db: Database, season: number, limit = 100): Promise<LeaderboardEntry[]> {
  return db.topRankings(season, limit);
}

/**
 * Anti-farming rules for ranked ELO. A result only counts if the match lasted
 * long enough, both players actually played (applied inputs), and the same two
 * accounts have not already had too many rated games against each other in the
 * window. Everything else is stored as an unrated match.
 */
export const RANKED_ELO_RULES = {
  /** Shortest match that may change ratings (from first frame to result). */
  minDurationMs: 30_000,
  /** Inputs each player must have applied (an idle alt account never reaches it). */
  minInputsPerPlayer: 20,
  /** Rated games per account pair and window. */
  maxRatedPerPair: 3,
  pairWindowMs: 24 * 60 * 60_000,
};

export type RankedEligibility =
  | { rated: true }
  | { rated: false; reason: "not_ranked" | "no_winner" | "too_short" | "too_few_inputs" | "pair_limit" };

export interface FinishedMatch {
  matchId: string;
  kind: string;
  seed: number;
  startedAt: number;
  endedAt: number;
  winnerId: string | null;
  playerIds: string[];
  inputLogs: Record<string, string>;
  inputCounts: Record<string, number>;
}

/** Pure part of the rules (everything except the per-pair count, which needs the DB). */
export function rankedEligibility(
  m: FinishedMatch,
  ratedBetweenPair: number,
  rules: typeof RANKED_ELO_RULES = RANKED_ELO_RULES,
): RankedEligibility {
  if (m.kind !== "ranked" || m.playerIds.length !== 2) return { rated: false, reason: "not_ranked" };
  if (!m.winnerId || !m.playerIds.includes(m.winnerId)) return { rated: false, reason: "no_winner" };
  if (m.endedAt - m.startedAt < rules.minDurationMs) return { rated: false, reason: "too_short" };
  if (m.playerIds.some((id) => (m.inputCounts[id] ?? 0) < rules.minInputsPerPlayer)) {
    return { rated: false, reason: "too_few_inputs" };
  }
  if (ratedBetweenPair >= rules.maxRatedPerPair) return { rated: false, reason: "pair_limit" };
  return { rated: true };
}

/**
 * Persist a finished match (with the server-recorded input digests) and, if it
 * passes {@link rankedEligibility}, update both players' ELO.
 */
export async function recordMatchResult(
  db: Database,
  m: FinishedMatch,
  deps: { season: number; digest: (text: string) => Promise<string>; rules?: typeof RANKED_ELO_RULES },
): Promise<RankedEligibility> {
  const rules = deps.rules ?? RANKED_ELO_RULES;
  let pairCount = 0;
  if (m.kind === "ranked" && m.playerIds.length === 2) {
    pairCount = await db.countRatedMatchesBetween(m.playerIds[0], m.playerIds[1], m.endedAt - rules.pairWindowMs);
  }
  const verdict = rankedEligibility(m, pairCount, rules);

  const inputDigests: Record<string, string> = {};
  for (const id of m.playerIds) inputDigests[id] = await deps.digest(m.inputLogs[id] ?? "");

  await db.saveMatch({
    id: m.matchId,
    mode: m.kind,
    seed: m.seed,
    startedAt: m.startedAt,
    endedAt: m.endedAt,
    winnerId: m.winnerId,
    playerIds: m.playerIds,
    rated: verdict.rated,
    inputDigests,
  });
  if (verdict.rated && m.winnerId) {
    const loserId = m.playerIds.find((id) => id !== m.winnerId) as string;
    await applyRankedResult(db, deps.season, m.winnerId, loserId);
  }
  return verdict;
}
