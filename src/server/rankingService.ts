import type { Database, LeaderboardEntry, RankingRecord } from "./db";
import { DEFAULT_RATING, updateElo } from "../competitive/elo";

async function loadOrInit(db: Database, accountId: string, season: number): Promise<RankingRecord> {
  return (
    (await db.getRanking(accountId, season)) ?? {
      accountId,
      season,
      rating: DEFAULT_RATING,
      wins: 0,
      losses: 0,
    }
  );
}

export interface RankedResult {
  winner: RankingRecord;
  loser: RankingRecord;
}

/**
 * Apply a ranked 1v1 result: pull both players' current ratings (defaulting new
 * players to {@link DEFAULT_RATING}), update them via ELO, bump win/loss counts
 * and persist. Returns the updated records.
 */
export async function applyRankedResult(
  db: Database,
  season: number,
  winnerId: string,
  loserId: string,
): Promise<RankedResult> {
  const winner = await loadOrInit(db, winnerId, season);
  const loser = await loadOrInit(db, loserId, season);

  const updated = updateElo(winner.rating, loser.rating, 1);
  winner.rating = updated.ratingA;
  winner.wins += 1;
  loser.rating = updated.ratingB;
  loser.losses += 1;

  await db.upsertRanking(winner);
  await db.upsertRanking(loser);
  return { winner, loser };
}

export function getLeaderboard(db: Database, season: number, limit = 100): Promise<LeaderboardEntry[]> {
  return db.topRankings(season, limit);
}
