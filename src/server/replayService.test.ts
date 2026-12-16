import { describe, expect, it } from "vitest";
import { InMemoryDatabase } from "./db";
import { createReplayGuard, REPLAY_BUDGET_MS, submitReplay } from "./replayService";
import {
  canonicalInputs,
  ReplayRecorder,
  simulateReplay,
  serializeReplay,
  MAX_REPLAY_FRAMES,
  type ReplayConfig,
} from "../replay/replay";

const cfg: ReplayConfig = {
  seed: 999,
  startLevel: 1,
  lockDelayMs: 500,
  maxLockResets: 15,
  softDropFactor: 20,
  gravity: true,
  physics: "modern",
};

function makeReplay(config: ReplayConfig = cfg) {
  const rec = new ReplayRecorder(config);
  for (let i = 0; i < 6; i++) {
    rec.record(i % 2 ? "left" : "right");
    rec.tick();
    rec.record("hardDrop");
    for (let f = 0; f < 4; f++) rec.tick();
  }
  return rec.build();
}

async function dbWithMatch(seed = cfg.seed) {
  const db = new InMemoryDatabase();
  await db.saveMatch({ id: "m1", mode: "ranked", seed, startedAt: 0, endedAt: 1, winnerId: "a1", playerIds: ["a1", "a2"] });
  return db;
}

function claimOf(replay: ReturnType<typeof makeReplay>) {
  const res = simulateReplay(replay);
  return { score: res.score, lines: res.lines, checksum: res.checksum };
}

const zeroClaim = { score: 0, lines: 0, checksum: "00000000" };

describe("submitReplay (anti-cheat)", () => {
  it("accepts and persists a genuine replay", async () => {
    const db = await dbWithMatch();
    const replay = makeReplay();
    const out = await submitReplay(db, { id: "rp1", matchId: "m1", accountId: "a1", replay: serializeReplay(replay), claimed: claimOf(replay) });
    expect(out.accepted).toBe(true);
    expect((await db.getReplay("rp1"))?.matchId).toBe("m1");
  });

  it("rejects a tampered claim and does not persist it", async () => {
    const db = await dbWithMatch();
    const replay = makeReplay();
    const claimed = { ...claimOf(replay), score: claimOf(replay).score + 100000 };
    const out = await submitReplay(db, { id: "rp2", matchId: "m1", accountId: "a1", replay: serializeReplay(replay), claimed });
    expect(out).toMatchObject({ accepted: false, reason: "mismatch" });
    expect(await db.getReplay("rp2")).toBeNull();
  });

  it("rejects a malformed replay or claim", async () => {
    const db = await dbWithMatch();
    const good = serializeReplay(makeReplay());
    expect(await submitReplay(db, { id: "rp3", matchId: "m1", accountId: "a1", replay: "{garbage", claimed: zeroClaim })).toMatchObject({ reason: "malformed" });
    expect(await submitReplay(db, { id: "rp3", matchId: "m1", accountId: "a1", replay: good, claimed: { score: "1" } })).toMatchObject({ reason: "malformed" });
    expect(await submitReplay(db, { id: "rp3", matchId: { gt: "" }, accountId: "a1", replay: good, claimed: zeroClaim })).toMatchObject({ reason: "malformed" });
  });

  it("rejects replays that do not follow the ranked rules (e.g. gravity off)", async () => {
    const db = await dbWithMatch();
    for (const tweak of [{ gravity: false }, { startLevel: 15 }, { lockDelayMs: 5000 }, { softDropFactor: 100 }]) {
      const replay = makeReplay({ ...cfg, ...tweak });
      const out = await submitReplay(db, { id: "rp4", matchId: "m1", accountId: "a1", replay: serializeReplay(replay), claimed: claimOf(replay) });
      expect(out).toMatchObject({ accepted: false, reason: "invalid_config" });
    }
  });

  it("only participants of a known match may submit, with the match seed", async () => {
    const db = await dbWithMatch();
    const replay = makeReplay();
    const base = { id: "rp5", replay: serializeReplay(replay), claimed: claimOf(replay) };
    expect(await submitReplay(db, { ...base, matchId: "nope", accountId: "a1" })).toMatchObject({ reason: "unknown_match" });
    expect(await submitReplay(db, { ...base, matchId: "m1", accountId: "intruder" })).toMatchObject({ reason: "not_participant" });
    const other = makeReplay({ ...cfg, seed: 1 });
    expect(
      await submitReplay(db, { ...base, matchId: "m1", accountId: "a1", replay: serializeReplay(other), claimed: claimOf(other) }),
    ).toMatchObject({ reason: "mismatch" });
  });

  it("rejects absurd lengths before simulating (DoS guard)", async () => {
    const db = await dbWithMatch();
    const huge = JSON.stringify({ version: 1, config: cfg, inputs: [], totalFrames: 1e18 });
    expect(await submitReplay(db, { id: "rp6", matchId: "m1", accountId: "a1", replay: huge, claimed: zeroClaim })).toMatchObject({ reason: "malformed" });
    const tooLong = JSON.stringify({ version: 1, config: cfg, inputs: [], totalFrames: MAX_REPLAY_FRAMES + 1 });
    expect(await submitReplay(db, { id: "rp6", matchId: "m1", accountId: "a1", replay: tooLong, claimed: zeroClaim })).toMatchObject({ reason: "malformed" });
  });

  it("aborts a simulation that exceeds its time budget", async () => {
    const db = await dbWithMatch();
    // Long enough that the budget check (every 1024 frames) runs more than once.
    const replay = { ...makeReplay(), totalFrames: 5000 };
    let t = 0;
    const out = await submitReplay(
      db,
      { id: "rp7", matchId: "m1", accountId: "a1", replay: serializeReplay(replay), claimed: zeroClaim },
      { budgetMs: 10, now: () => (t += 100) },
    );
    expect(out).toMatchObject({ accepted: false, reason: "too_expensive" });
  });
});

describe("submitReplay: DoS and authenticity guards (B1)", () => {
  const digest = async (t: string) => `sha(${t})`;

  it("accepts at most one replay per (match, account)", async () => {
    const db = await dbWithMatch();
    const replay = makeReplay();
    const body = { matchId: "m1", accountId: "a1", replay: serializeReplay(replay), claimed: claimOf(replay) };
    expect(await submitReplay(db, { id: "d1", ...body })).toMatchObject({ accepted: true });
    expect(await submitReplay(db, { id: "d2", ...body })).toMatchObject({ accepted: false, reason: "duplicate" });
    expect(await db.getReplay("d2")).toBeNull();
  });

  it("does not simulate the same (match, account) twice in parallel", async () => {
    const db = await dbWithMatch();
    const replay = makeReplay();
    const guard = createReplayGuard(2, 8);
    const body = { matchId: "m1", accountId: "a1", replay: serializeReplay(replay), claimed: claimOf(replay) };
    const [a, b] = await Promise.all([
      submitReplay(db, { id: "p1", ...body }, { guard }),
      submitReplay(db, { id: "p2", ...body }, { guard }),
    ]);
    expect([a.accepted, b.accepted].sort()).toEqual([false, true]);
    expect([a, b].find((r) => !r.accepted)).toMatchObject({ reason: "duplicate" });
  });

  it("sheds load with 'busy' once the global queue is full", async () => {
    const db = new InMemoryDatabase();
    for (const id of ["m1", "m2", "m3"]) {
      await db.saveMatch({ id, mode: "ranked", seed: cfg.seed, startedAt: 0, endedAt: 1, winnerId: "a1", playerIds: ["a1", "a2"] });
    }
    const replay = makeReplay();
    const guard = createReplayGuard(1, 1);
    const body = { accountId: "a1", replay: serializeReplay(replay), claimed: claimOf(replay) };
    const out = await Promise.all(["m1", "m2", "m3"].map((matchId, i) => submitReplay(db, { id: `b${i}`, matchId, ...body }, { guard })));
    expect(out.filter((r) => r.accepted)).toHaveLength(2);
    expect(out.find((r) => !r.accepted)).toMatchObject({ reason: "busy" });
  });

  it("must match the inputs the server recorded for this player", async () => {
    const db = new InMemoryDatabase();
    const replay = makeReplay();
    const recorded = await digest(canonicalInputs(replay.inputs));
    await db.saveMatch({
      id: "m1",
      mode: "ranked",
      seed: cfg.seed,
      startedAt: 0,
      endedAt: 1,
      winnerId: "a1",
      playerIds: ["a1", "a2"],
      inputDigests: { a1: recorded, a2: await digest("") },
    });
    // A different (e.g. optimised offline) input log is rejected before any simulation.
    const forged = makeReplay();
    forged.inputs = forged.inputs.slice(1);
    let simulated = false;
    const forgedOut = await submitReplay(
      db,
      { id: "f1", matchId: "m1", accountId: "a1", replay: serializeReplay(forged), claimed: claimOf(forged) },
      { digest, now: () => ((simulated = true), 0) },
    );
    expect(forgedOut).toMatchObject({ accepted: false, reason: "mismatch" });
    expect(simulated).toBe(false);
    // The genuine log is accepted.
    const ok = await submitReplay(
      db,
      { id: "f2", matchId: "m1", accountId: "a1", replay: serializeReplay(replay), claimed: claimOf(replay) },
      { digest },
    );
    expect(ok).toMatchObject({ accepted: true });
  });

  it("yields to the event loop while simulating", async () => {
    const db = await dbWithMatch();
    const replay = { ...makeReplay(), totalFrames: 5000 };
    let yields = 0;
    await submitReplay(
      db,
      { id: "y1", matchId: "m1", accountId: "a1", replay: serializeReplay(replay), claimed: zeroClaim },
      { yieldToLoop: async () => void yields++ },
    );
    expect(yields).toBeGreaterThanOrEqual(2);
  });

  it("uses a budget of at most 200 ms compute time", () => {
    expect(REPLAY_BUDGET_MS).toBeLessThanOrEqual(200);
  });
});
