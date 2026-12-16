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

/** Minimal gate interface (see ConcurrencyGate). */
export interface SlotGate {
  run<T>(fn: () => Promise<T>): Promise<T>;
}

/**
 * Verify-side derivation in ONE gate slot: the real derivation with the
 * stored parameters plus, for legacy hashes, the padding derivation. Every
 * verify (current hash, legacy hash, dummy hash for unknown e-mails) thus
 * takes exactly one slot and the same compute, so neither timing nor
 * load-shedding (503) reveals which path was taken.
 */
export function deriveForVerify<T>(
  gate: SlotGate,
  derive: (cost: ScryptCost) => Promise<T>,
  stored: ScryptCost,
  current: ScryptCost,
): Promise<T> {
  return gate.run(async () => {
    const result = await derive(stored);
    const pad = scryptPadding(stored, current);
    if (pad) await derive(pad);
    return result;
  });
}
