import { describe, expect, it } from "vitest";
import { defaultInventory } from "./cosmetics";
import {
  deserializeSave,
  emptyCareer,
  mergeSaves,
  serializeSave,
  type PlayerSave,
} from "./cloudSave";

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

describe("cloudSave", () => {
  it("merge keeps the most recently updated save", () => {
    const local = save(100, 5);
    const remote = save(200, 9);
    expect(mergeSaves(local, remote).progress.level).toBe(9);
    expect(mergeSaves(remote, local).progress.level).toBe(9);
  });

  it("ties prefer the cloud (remote) copy", () => {
    const local = save(100, 5);
    const remote = save(100, 9);
    expect(mergeSaves(local, remote).progress.level).toBe(9);
  });

  it("round-trips through serialize/deserialize", () => {
    const s = save(123, 7);
    const restored = deserializeSave(serializeSave(s));
    expect(restored).toEqual(s);
  });

  it("rejects malformed saves", () => {
    expect(deserializeSave("{nope")).toBeNull();
    expect(deserializeSave(JSON.stringify({ version: 2 }))).toBeNull();
    expect(deserializeSave(JSON.stringify({ version: 1, updatedAt: 1 }))).toBeNull();
  });
});
