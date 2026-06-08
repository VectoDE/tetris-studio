/** Seasons + rank tiers derived from MMR. */

/** Seasons are 90-day (quarterly) windows counted from this epoch. */
const SEASON_EPOCH_UTC = Date.UTC(2024, 0, 1);
const SEASON_LENGTH_MS = 90 * 24 * 60 * 60 * 1000;

/** Season number (1-based) for a given date. */
export function currentSeason(date: Date = new Date()): number {
  const elapsed = date.getTime() - SEASON_EPOCH_UTC;
  return Math.max(1, Math.floor(elapsed / SEASON_LENGTH_MS) + 1);
}

export type Tier =
  | "Bronze" | "Silver" | "Gold" | "Platinum"
  | "Diamond" | "Master" | "Grandmaster";

interface TierBand {
  tier: Tier;
  min: number;
}

// Highest first so the first match wins.
const TIERS: TierBand[] = [
  { tier: "Grandmaster", min: 2400 },
  { tier: "Master", min: 2100 },
  { tier: "Diamond", min: 1800 },
  { tier: "Platinum", min: 1500 },
  { tier: "Gold", min: 1200 },
  { tier: "Silver", min: 900 },
  { tier: "Bronze", min: 0 },
];

export function tierForRating(rating: number): Tier {
  for (const band of TIERS) {
    if (rating >= band.min) return band.tier;
  }
  return "Bronze";
}
