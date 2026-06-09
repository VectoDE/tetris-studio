/**
 * Battle Pass: a seasonal reward track with a free and a premium lane. Players
 * earn pass XP which advances tiers; each tier yields a claimable reward on each
 * lane (premium lane gated behind ownership). Pure/headless so it can be unit
 * tested and reused on client and server.
 */

export const BATTLEPASS_TIERS = 50;
export const XP_PER_TIER = 1000;

export type RewardTrack = "free" | "premium";

export interface Reward {
  tier: number;
  track: RewardTrack;
  item: string;
}

export interface BattlePassState {
  tier: number; // 1-based current tier
  xp: number; // xp within the current tier
  premium: boolean;
  claimedFree: number[];
  claimedPremium: number[];
}

export function newBattlePass(premium = false): BattlePassState {
  return { tier: 1, xp: 0, premium, claimedFree: [], claimedPremium: [] };
}

export interface BattlePassGain {
  state: BattlePassState;
  tiersGained: number;
}

/** Add pass XP and advance tiers (capped at BATTLEPASS_TIERS). */
export function addBattlePassXp(state: BattlePassState, amount: number): BattlePassGain {
  if (amount < 0) throw new Error("battle pass xp must be non-negative");
  let { tier, xp } = state;
  let tiersGained = 0;
  xp += amount;
  while (tier < BATTLEPASS_TIERS && xp >= XP_PER_TIER) {
    xp -= XP_PER_TIER;
    tier++;
    tiersGained++;
  }
  if (tier >= BATTLEPASS_TIERS) {
    tier = BATTLEPASS_TIERS;
    xp = 0;
  }
  return { state: { ...state, tier, xp }, tiersGained };
}

// Deterministic reward tables. Premium lane is richer (cosmetics + currency).
function freeReward(tier: number): string {
  return tier % 5 === 0 ? `coins_${tier * 10}` : `xp_boost_${tier}`;
}
function premiumReward(tier: number): string {
  return tier % 10 === 0 ? `skin_exclusive_${tier}` : `gems_${tier * 5}`;
}

export function rewardFor(tier: number, track: RewardTrack): Reward {
  return { tier, track, item: track === "free" ? freeReward(tier) : premiumReward(tier) };
}

export type ClaimResult =
  | { ok: true; reward: Reward }
  | { ok: false; reason: "not_reached" | "already_claimed" | "premium_locked" | "out_of_range" };

/** Claim a tier reward on a lane, enforcing reach/ownership/duplicate rules. */
export function claimReward(state: BattlePassState, tier: number, track: RewardTrack): ClaimResult {
  if (tier < 1 || tier > BATTLEPASS_TIERS) return { ok: false, reason: "out_of_range" };
  if (tier > state.tier) return { ok: false, reason: "not_reached" };
  if (track === "premium" && !state.premium) return { ok: false, reason: "premium_locked" };
  const claimed = track === "free" ? state.claimedFree : state.claimedPremium;
  if (claimed.includes(tier)) return { ok: false, reason: "already_claimed" };
  claimed.push(tier);
  return { ok: true, reward: rewardFor(tier, track) };
}
