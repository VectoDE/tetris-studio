import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  deserializeSettings,
  loadSettings,
  normalizeSettings,
  saveSettings,
  serializeSettings,
  type KeyValueStore,
} from "./settings";
import { HANDLING_PRESETS } from "../engine/handling";

class MemoryStore implements KeyValueStore {
  private map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
}

describe("settings", () => {
  it("normalizes empty input to defaults", () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });

  it("clamps out-of-range values", () => {
    const s = normalizeSettings({ uiScale: 99, volumes: { master: 5, music: -1, sfx: 0.5 } });
    expect(s.uiScale).toBe(2);
    expect(s.volumes.master).toBe(1);
    expect(s.volumes.music).toBe(0);
    expect(s.volumes.sfx).toBe(0.5);
  });

  it("a named preset overrides custom handling values", () => {
    const s = normalizeSettings({ handlingPreset: "modern", handling: { das: 1, arr: 1, sdf: 1, dcd: 1, dasInterruptOnSpawn: true } });
    expect(s.handling).toEqual(HANDLING_PRESETS.modern);
  });

  it("custom preset keeps clamped handling", () => {
    const s = normalizeSettings({ handlingPreset: "custom", handling: { das: 120, arr: 0, sdf: 9999, dcd: 0, dasInterruptOnSpawn: false } });
    expect(s.handlingPreset).toBe("custom");
    expect(s.handling.das).toBe(120);
    expect(s.handling.sdf).toBe(999); // clamped
  });

  it("round-trips through serialize/deserialize", () => {
    const s = normalizeSettings({ theme: "neon", crt: false });
    expect(deserializeSettings(serializeSettings(s))).toEqual(s);
  });

  it("recovers from corrupt JSON", () => {
    expect(deserializeSettings("{not json")).toEqual(DEFAULT_SETTINGS);
  });

  it("persists via a key-value store", () => {
    const store = new MemoryStore();
    const s = normalizeSettings({ theme: "synthwave" });
    saveSettings(store, s);
    expect(loadSettings(store)).toEqual(s);
  });
});
