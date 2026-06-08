import { describe, expect, it } from "vitest";
import { InMemoryDatabase } from "./db";
import { loadSave, syncSave } from "./saveService";
import { defaultInventory } from "../progression/cosmetics";
import { emptyCareer, type PlayerSave } from "../progression/cloudSave";

function save(updatedAt: number, level = 1): PlayerSave {
  return {
    version: 1,
    updatedAt,
    progress: { level, xp: 0 },
    inventory: defaultInventory(),
    career: emptyCareer(),
    unlockedAchievements: [],
    settings: null,
  };
}

describe("saveService", () => {
  it("stores an incoming save when none exists", async () => {
    const db = new InMemoryDatabase();
    const res = await syncSave(db, "a", save(100, 3));
    expect(res).toMatchObject({ ok: true, source: "incoming" });
    expect((await loadSave(db, "a"))?.progress.level).toBe(3);
  });

  it("keeps the newer save on conflict", async () => {
    const db = new InMemoryDatabase();
    await syncSave(db, "a", save(200, 9)); // cloud is newer
    const res = await syncSave(db, "a", save(100, 3)); // older incoming
    expect(res).toMatchObject({ ok: true, source: "cloud" });
    expect((await loadSave(db, "a"))?.progress.level).toBe(9);
  });

  it("accepts a newer incoming save", async () => {
    const db = new InMemoryDatabase();
    await syncSave(db, "a", save(100, 3));
    const res = await syncSave(db, "a", save(300, 12));
    expect(res).toMatchObject({ ok: true, source: "incoming" });
    expect((await loadSave(db, "a"))?.progress.level).toBe(12);
  });
});
