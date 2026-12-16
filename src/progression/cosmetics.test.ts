import { describe, expect, it } from "vitest";
import { defaultInventory, equip, unlock, unlockableAt } from "./cosmetics";

describe("cosmetics", () => {
  it("default inventory owns and equips the starter items", () => {
    const inv = defaultInventory();
    expect(inv.owned).toContain("avatar_default");
    expect(inv.equipped.avatar).toBe("avatar_default");
    expect(inv.owned).not.toContain("avatar_neon");
  });

  it("lists unlockable items for the current level", () => {
    const inv = defaultInventory();
    const at12 = unlockableAt(12, inv).map((c) => c.code);
    expect(at12).toContain("avatar_neon"); // unlock level 10
    expect(at12).not.toContain("frame_gold"); // unlock level 25
  });

  it("unlocks only when the level requirement is met", () => {
    const inv = defaultInventory();
    expect(unlock(inv, "avatar_neon", 5)).toBe(false);
    expect(unlock(inv, "avatar_neon", 10)).toBe(true);
    expect(inv.owned).toContain("avatar_neon");
    // Re-unlocking is a no-op.
    expect(unlock(inv, "avatar_neon", 10)).toBe(false);
  });

  it("equips only owned items, replacing the slot", () => {
    const inv = defaultInventory();
    expect(equip(inv, "avatar_neon")).toBe(false);
    unlock(inv, "avatar_neon", 10);
    expect(equip(inv, "avatar_neon")).toBe(true);
    expect(inv.equipped.avatar).toBe("avatar_neon");
  });
});
