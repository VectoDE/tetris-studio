import { describe, expect, it } from "vitest";
import {
  ReplayRecorder,
  simulateReplay,
  verifyReplay,
  serializeReplay,
  deserializeReplay,
  type Replay,
  type ReplayConfig,
} from "./replay";

const cfg: ReplayConfig = {
  seed: 12345,
  startLevel: 1,
  lockDelayMs: 500,
  maxLockResets: 15,
  softDropFactor: 20,
  gravity: true,
  physics: "modern",
};

function sampleReplay(): Replay {
  const rec = new ReplayRecorder(cfg);
  // Play a few hard drops with some movement; advance frames between actions.
  for (let i = 0; i < 8; i++) {
    rec.record(i % 2 === 0 ? "left" : "right");
    rec.tick();
    rec.record("hardDrop");
    for (let f = 0; f < 5; f++) rec.tick();
  }
  return rec.build();
}

describe("replay", () => {
  it("re-simulation is deterministic (same result twice)", () => {
    const r = sampleReplay();
    const a = simulateReplay(r);
    const b = simulateReplay(r);
    expect(a).toEqual(b);
    expect(a.pieces).toBeGreaterThan(0);
  });

  it("survives a serialize/deserialize round-trip", () => {
    const r = sampleReplay();
    const restored = deserializeReplay(serializeReplay(r));
    expect(restored).not.toBeNull();
    expect(simulateReplay(restored!)).toEqual(simulateReplay(r));
  });

  it("verifies a genuine result and rejects a tampered score", () => {
    const r = sampleReplay();
    const res = simulateReplay(r);
    expect(verifyReplay(r, { score: res.score, lines: res.lines, checksum: res.checksum })).toBe(true);
    expect(verifyReplay(r, { score: res.score + 999999, lines: res.lines, checksum: res.checksum })).toBe(false);
  });

  it("rejects malformed and out-of-order replays", () => {
    expect(deserializeReplay("{bad")).toBeNull();
    expect(deserializeReplay(JSON.stringify({ version: 1, config: cfg, totalFrames: 10, inputs: [{ frame: 5, action: "left" }, { frame: 2, action: "right" }] }))).toBeNull();
    expect(deserializeReplay(JSON.stringify({ version: 1, config: cfg, totalFrames: 10, inputs: [{ frame: 0, action: "fly" }] }))).toBeNull();
    expect(deserializeReplay(JSON.stringify({ version: 2, config: cfg, totalFrames: 0, inputs: [] }))).toBeNull();
  });

  it("invokes the per-frame callback for viewer playback", () => {
    const r = sampleReplay();
    const frames: number[] = [];
    simulateReplay(r, (_g, f) => frames.push(f));
    expect(frames[0]).toBe(0);
    expect(frames.length).toBeGreaterThan(1);
  });

  it("NES physics replays are also deterministic", () => {
    const rec = new ReplayRecorder({ ...cfg, physics: "nes" });
    for (let i = 0; i < 5; i++) {
      rec.record("hardDrop");
      for (let f = 0; f < 3; f++) rec.tick();
    }
    const r = rec.build();
    // NES disables hard drop; pieces should still settle via gravity ticks only.
    expect(simulateReplay(r)).toEqual(simulateReplay(r));
  });
});
