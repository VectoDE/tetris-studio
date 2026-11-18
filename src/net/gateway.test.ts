import { describe, expect, it } from "vitest";
import { Gateway, type MatchResult, type Socket } from "./gateway";
import { PROTOCOL_VERSION, type ServerMessage } from "./protocol";

class FakeSocket implements Socket {
  sent: ServerMessage[] = [];
  closed = false;
  constructor(readonly id: string) {}
  send(msg: ServerMessage): void {
    this.sent.push(msg);
  }
  close(): void {
    this.closed = true;
  }
  last(): ServerMessage {
    return this.sent[this.sent.length - 1];
  }
  ofType(t: ServerMessage["t"]): ServerMessage[] {
    return this.sent.filter((m) => m.t === t);
  }
}

/** Tokens "tok-<account>" authenticate as <account>; anything else is rejected. */
const authenticate = async (token: string) => (token.startsWith("tok-") ? token.slice(4) : null);

function gateway(opts: { onResult?: (r: MatchResult) => void; now?: () => number } = {}) {
  let n = 0;
  return new Gateway({ authenticate, now: opts.now ?? (() => 0), makeSeed: () => 12345 + n++, onResult: opts.onResult });
}

async function hello(g: Gateway, s: FakeSocket, account = s.id) {
  g.connect(s);
  await g.message(s.id, { t: "hello", version: PROTOCOL_VERSION, token: `tok-${account}` });
}

async function pair(g: Gateway) {
  const a = new FakeSocket("sa");
  const b = new FakeSocket("sb");
  await hello(g, a, "alice");
  await hello(g, b, "bob");
  await g.message("sa", { t: "queue", kind: "ranked" });
  await g.message("sb", { t: "queue", kind: "ranked" });
  return { a, b };
}

describe("Gateway authentication", () => {
  it("welcomes a client with a valid session; the player id is the account id", async () => {
    const g = gateway();
    const s = new FakeSocket("sock1");
    await hello(g, s, "acc-42");
    expect(s.last()).toEqual({ t: "welcome", playerId: "acc-42", version: PROTOCOL_VERSION });
  });

  it("rejects hello without a token or with an invalid token", async () => {
    const g = gateway();
    const a = new FakeSocket("a");
    g.connect(a);
    await g.message("a", { t: "hello", version: PROTOCOL_VERSION });
    expect(a.last()).toMatchObject({ t: "error", code: "unauthorized" });
    expect(a.closed).toBe(true);

    const b = new FakeSocket("b");
    g.connect(b);
    await g.message("b", { t: "hello", version: PROTOCOL_VERSION, token: "forged" });
    expect(b.last()).toMatchObject({ t: "error", code: "unauthorized" });
    expect(b.closed).toBe(true);
  });

  it("rejects and closes an incompatible client", async () => {
    const g = gateway();
    const s = new FakeSocket("p1");
    g.connect(s);
    await g.message(s.id, { t: "hello", version: 999, token: "tok-x" });
    expect(s.last().t).toBe("error");
    expect(s.closed).toBe(true);
  });

  it("ignores queue requests before authentication", async () => {
    const g = gateway();
    const s = new FakeSocket("p1");
    g.connect(s);
    await g.message("p1", { t: "queue", kind: "ranked" });
    expect(s.ofType("queued")).toHaveLength(0);
    expect(s.last()).toMatchObject({ t: "error", code: "unauthorized" });
  });

  it("allows only one connection per account, so nobody can match against themselves", async () => {
    const g = gateway();
    const first = new FakeSocket("s1");
    const second = new FakeSocket("s2");
    await hello(g, first, "farmer");
    await hello(g, second, "farmer");
    expect(second.last()).toMatchObject({ t: "error", code: "already_connected" });
    expect(second.closed).toBe(true);
  });
});

describe("Gateway matches", () => {
  it("queues a lone player and matches the second", async () => {
    const g = gateway();
    const a = new FakeSocket("sa");
    const b = new FakeSocket("sb");
    await hello(g, a, "alice");
    await hello(g, b, "bob");
    await g.message("sa", { t: "queue", kind: "ranked" });
    expect(a.ofType("queued").length).toBe(1);
    await g.message("sb", { t: "queue", kind: "ranked" });
    expect(a.ofType("matchFound")[0]).toMatchObject({ opponents: ["bob"] });
    expect(b.ofType("matchFound").length).toBe(1);
    expect(g.matchCount()).toBe(1);
  });

  it("custom games need a room code", async () => {
    const g = gateway();
    const a = new FakeSocket("sa");
    await hello(g, a, "alice");
    await g.message("sa", { t: "queue", kind: "custom" });
    expect(a.last()).toMatchObject({ t: "error", code: "bad_message" });
  });

  it("ignores client-reported clears (no garbage from a forged perfect clear)", async () => {
    const g = gateway();
    const { b } = await pair(g);
    for (let i = 0; i < 20; i++) {
      await g.message("sa", { t: "clear", clear: { lines: 4, tSpin: "full", combo: 12, backToBack: true, perfectClear: true } });
    }
    expect(b.ofType("garbage")).toHaveLength(0);
    expect(g.matchCount()).toBe(1);
  });

  it("detects a top-out from the server-side simulation of the input stream", async () => {
    const results: MatchResult[] = [];
    const g = gateway({ onResult: (r) => results.push(r) });
    const { a, b } = await pair(g);
    // Bob only hard-drops at the spawn column; his stack reaches the ceiling.
    for (let i = 0; i < 100 && g.matchCount() > 0; i++) {
      await g.message("sb", { t: "input", seq: i, frame: 0, action: "hardDrop" });
    }
    expect(g.matchCount()).toBe(0);
    expect(a.ofType("result")[0]).toEqual({ t: "result", winnerId: "alice" });
    expect(b.ofType("result")[0]).toEqual({ t: "result", winnerId: "alice" });
    expect(results[0]).toMatchObject({ kind: "ranked", winnerId: "alice" });
    expect(results[0].playerIds.sort()).toEqual(["alice", "bob"]);
  });

  it("rejects inputs that run ahead of the server clock (no fast-forward)", async () => {
    const g = gateway();
    const { a } = await pair(g);
    await g.message("sa", { t: "input", seq: 1, frame: 100_000, action: "left" });
    expect(a.last()).toMatchObject({ t: "error", code: "frame_ahead" });
  });

  it("rejects inputs with frames going backwards", async () => {
    const g = gateway();
    const { a } = await pair(g);
    await g.message("sa", { t: "input", seq: 1, frame: 50, action: "left" });
    await g.message("sa", { t: "input", seq: 2, frame: 10, action: "left" });
    expect(a.last()).toMatchObject({ t: "error", code: "frame_out_of_order" });
  });

  it("advances a stalling player with the server clock", async () => {
    let t = 0;
    const g = gateway({ now: () => t });
    await pair(g);
    // No inputs from either side: gravity keeps running on the server, so the
    // stalled games top out (level-1 gravity, well under 15 minutes) instead
    // of freezing the match.
    for (t = 0; t <= 15 * 60_000 && g.matchCount() > 0; t += 1000) g.tick();
    expect(g.matchCount()).toBe(0);
  });

  it("emits ELO-relevant results on account ids, also on resign", async () => {
    const results: MatchResult[] = [];
    const g = gateway({ onResult: (r) => results.push(r) });
    await pair(g);
    await g.message("sb", { t: "resign" });
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ kind: "ranked", winnerId: "alice", seed: 12345 });
  });

  it("answers pings", async () => {
    const g = gateway();
    const s = new FakeSocket("p1");
    await hello(g, s);
    await g.message("p1", { t: "ping", ts: 42 });
    expect(s.last()).toEqual({ t: "pong", ts: 42 });
  });

  it("awards the win to the remaining player on disconnect", async () => {
    const g = gateway();
    const { a } = await pair(g);
    g.disconnect("sb");
    expect(a.ofType("result")[0]).toEqual({ t: "result", winnerId: "alice" });
  });
});
