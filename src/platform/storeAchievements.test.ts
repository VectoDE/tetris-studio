import { describe, expect, it } from "vitest";
import { ACHIEVEMENTS } from "../progression/achievements";
import {
  STORE_ACHIEVEMENTS,
  storeAchievementId,
  unmappedAchievements,
  type StoreId,
} from "./storeAchievements";

const STORES: StoreId[] = ["steam", "microsoft", "epic"];

describe("storeAchievements", () => {
  it("maps every internal achievement to every store", () => {
    expect(unmappedAchievements()).toEqual([]);
    for (const a of ACHIEVEMENTS) {
      for (const store of STORES) {
        expect(storeAchievementId(a.code, store), `${a.code}/${store}`).toBeTruthy();
      }
    }
  });

  it("uses unique ids within each store", () => {
    for (const store of STORES) {
      const ids = Object.values(STORE_ACHIEVEMENTS).map((m) => m[store]);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("returns undefined for unknown codes", () => {
    expect(storeAchievementId("nope", "steam")).toBeUndefined();
  });
});
