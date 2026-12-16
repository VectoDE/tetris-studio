/** Classic ELO rating math used for ranked MMR. */

export const DEFAULT_RATING = 1000;
export const DEFAULT_K = 32;

/** Expected score (win probability) of A against B. */
export function expectedScore(ratingA: number, ratingB: number): number {
  return 1 / (1 + 10 ** ((ratingB - ratingA) / 400));
}

export interface EloUpdate {
  ratingA: number;
  ratingB: number;
}

/**
 * Update both ratings after a game. `scoreA` is 1 if A won, 0 if A lost, 0.5 for
 * a draw. Ratings are rounded and never drop below 0.
 */
export function updateElo(ratingA: number, ratingB: number, scoreA: 0 | 0.5 | 1, k: number = DEFAULT_K): EloUpdate {
  const expA = expectedScore(ratingA, ratingB);
  const expB = expectedScore(ratingB, ratingA);
  const scoreB = (1 - scoreA) as 0 | 0.5 | 1;
  return {
    ratingA: Math.max(0, Math.round(ratingA + k * (scoreA - expA))),
    ratingB: Math.max(0, Math.round(ratingB + k * (scoreB - expB))),
  };
}
