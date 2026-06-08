import { describe, expect, it } from "vitest";
import { InMemoryDatabase } from "./db";
import { submitReplay } from "./replayService";
import { ReplayRecorder, simulateReplay, serializeReplay, type ReplayConfig } from "../replay/replay";

const cfg: ReplayConfig = {
  seed: 999,
  startLevel: 1,
  lockDelayMs: 500,
  maxLockResets: 15,
  softDropFactor: 20,
  gravity: true,
  physics: "modern",
};

function makeReplay() {
  const rec = new ReplayRecorder(cfg);
  for (let i = 0; i < 6; i++) {
    rec.record(i % 2 ? "left" : "right");
    rec.tick();
    rec.record("hardDrop");
    for (let f = 0; f < 4; f++) rec.tick();
  }
  return rec.build();
}

describe("submitReplay (anti-cheat)", () => {
  it("accepts and persists a genuine replay", async () => {
    const db = new InMemoryDatabase();
    const replay = makeReplay();
    const res = simulateReplay(replay);
    const out = await submitReplay(db, {
      id: "rp1",
      matchId: "m1",
      accountId: "a1",
      replay: serializeReplay(replay),
      claimed: { score: res.score, lines: res.lines, checksum: res.checksum },
    });
    expect(out.accepted).toBe(true);
    expect((await db.getReplay("rp1"))?.matchId).toBe("m1");
  });

  it("rejects a tampered claim and does not persist it", async () => {
    const db = new InMemoryDatabase();
    const replay = makeReplay();
    const res = simulateReplay(replay);
    const out = await submitReplay(db, {
      id: "rp2",
      matchId: "m1",
      accountId: "a1",
      replay: serializeReplay(replay),
      claimed: { score: res.score + 100000, lines: res.lines, checksum: res.checksum },
    });
    expect(out).toMatchObject({ accepted: false, reason: "mismatch" });
    expect(await db.getReplay("rp2")).toBeNull();
  });

  it("rejects a malformed replay", async () => {
    const db = new InMemoryDatabase();
    const out = await submitReplay(db, {
      id: "rp3",
      matchId: "m1",
      accountId: "a1",
      replay: "{garbage",
      claimed: { score: 0, lines: 0, checksum: "00000000" },
    });
    expect(out).toMatchObject({ accepted: false, reason: "malformed" });
  });
});
