import { describe, expect, it } from "vitest";
import {
  BATTLEPASS_TIERS,
  XP_PER_TIER,
  addBattlePassXp,
  claimReward,
  newBattlePass,
  rewardFor,
} from "./battlepass";

describe("battlepass", () => {
  it("advances tiers as xp accrues and caps at max", () => {
    let s = newBattlePass();
    const g = addBattlePassXp(s, XP_PER_TIER * 2 + 250);
    expect(g.tiersGained).toBe(2);
    expect(g.state.tier).toBe(3);
    expect(g.state.xp).toBe(250);
    s = addBattlePassXp(g.state, XP_PER_TIER * BATTLEPASS_TIERS).state;
    expect(s.tier).toBe(BATTLEPASS_TIERS);
    expect(s.xp).toBe(0);
  });

  it("rejects negative xp", () => {
    expect(() => addBattlePassXp(newBattlePass(), -1)).toThrow();
  });

  it("claims free rewards once tier reached, blocks duplicates and unreached", () => {
    const s = addBattlePassXp(newBattlePass(), XP_PER_TIER * 4).state; // tier 5
    expect(claimReward(s, 5, "free")).toEqual({ ok: true, reward: rewardFor(5, "free") });
    expect(claimReward(s, 5, "free")).toEqual({ ok: false, reason: "already_claimed" });
    expect(claimReward(s, 6, "free")).toEqual({ ok: false, reason: "not_reached" });
  });

  it("gates premium lane behind ownership", () => {
    const free = addBattlePassXp(newBattlePass(false), XP_PER_TIER).state;
    expect(claimReward(free, 2, "premium")).toEqual({ ok: false, reason: "premium_locked" });
    const prem = addBattlePassXp(newBattlePass(true), XP_PER_TIER).state;
    expect(claimReward(prem, 2, "premium").ok).toBe(true);
  });

  it("rejects out-of-range tiers", () => {
    expect(claimReward(newBattlePass(), 0, "free")).toEqual({ ok: false, reason: "out_of_range" });
    expect(claimReward(newBattlePass(), 999, "free")).toEqual({ ok: false, reason: "out_of_range" });
  });
});
