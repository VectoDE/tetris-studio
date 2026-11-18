/** scrypt work parameters (cost grows linearly with N * r * p). */
export interface ScryptCost {
  N: number;
  r: number;
  p: number;
}

/**
 * Extra derivation that brings a verify with `stored` parameters up to the
 * cost of `current` (used for legacy hashes, so their faster verify does not
 * reveal that the account exists). Keeps N and r, so memory use stays that of
 * the stored hash, and makes up the difference in p. Returns null if `stored`
 * already costs at least as much as `current`.
 */
export function scryptPadding(stored: ScryptCost, current: ScryptCost): ScryptCost | null {
  const missing = current.N * current.r * current.p - stored.N * stored.r * stored.p;
  if (missing <= 0) return null;
  return { N: stored.N, r: stored.r, p: Math.max(1, Math.round(missing / (stored.N * stored.r))) };
}
