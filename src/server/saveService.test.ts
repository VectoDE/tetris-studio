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

  it("rejects malformed and oversized saves", async () => {
    const db = new InMemoryDatabase();
    expect(await syncSave(db, "a", { version: 1 })).toEqual({ ok: false, reason: "malformed" });
    expect(await syncSave(db, "a", "not json")).toEqual({ ok: false, reason: "malformed" });
    const big = { ...save(1), settings: "x".repeat(300 * 1024) };
    expect(await syncSave(db, "a", big)).toEqual({ ok: false, reason: "too_large" });
    expect(await loadSave(db, "a")).toBeNull();
  });

  it("clamps a far-future updatedAt so one write cannot win forever", async () => {
    const db = new InMemoryDatabase();
    const res = await syncSave(db, "a", save(Number.MAX_SAFE_INTEGER, 50), 1000);
    expect(res.ok).toBe(true);
    expect((await loadSave(db, "a"))!.updatedAt).toBeLessThanOrEqual(1000 + 5 * 60 * 1000);
  });
});
