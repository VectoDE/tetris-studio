import { describe, expect, it } from "vitest";
import { Gateway, type Socket } from "./gateway";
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

function gateway() {
  let n = 0;
  return new Gateway({ now: () => 0, makeSeed: () => 12345 + n++ });
}

function hello(g: Gateway, s: FakeSocket) {
  g.connect(s);
  g.message(s.id, { t: "hello", version: PROTOCOL_VERSION });
}

describe("Gateway", () => {
  it("welcomes a client with a compatible version", () => {
    const g = gateway();
    const s = new FakeSocket("p1");
    hello(g, s);
    expect(s.last()).toEqual({ t: "welcome", playerId: "p1", version: PROTOCOL_VERSION });
  });

  it("rejects and closes an incompatible client", () => {
    const g = gateway();
    const s = new FakeSocket("p1");
    g.connect(s);
    g.message(s.id, { t: "hello", version: 999 });
    expect(s.last().t).toBe("error");
    expect(s.closed).toBe(true);
  });

  it("queues a lone player and matches the second", () => {
    const g = gateway();
    const a = new FakeSocket("a");
    const b = new FakeSocket("b");
    hello(g, a);
    hello(g, b);
    g.message("a", { t: "queue", kind: "ranked" });
    expect(a.ofType("queued").length).toBe(1);
    g.message("b", { t: "queue", kind: "ranked" });
    expect(a.ofType("matchFound").length).toBe(1);
    expect(b.ofType("matchFound").length).toBe(1);
    expect(g.matchCount()).toBe(1);
  });

  it("routes garbage from a clear to the opponent", () => {
    const g = gateway();
    const a = new FakeSocket("a");
    const b = new FakeSocket("b");
    hello(g, a);
    hello(g, b);
    g.message("a", { t: "queue", kind: "ranked" });
    g.message("b", { t: "queue", kind: "ranked" });
    g.message("a", { t: "clear", clear: { lines: 4, tSpin: "none", combo: 0, backToBack: false } });
    const garbage = b.ofType("garbage");
    expect(garbage.length).toBe(1);
    expect(garbage[0]).toMatchObject({ t: "garbage", amount: 4 });
  });

  it("ends the match and declares the winner on topout", () => {
    const g = gateway();
    const a = new FakeSocket("a");
    const b = new FakeSocket("b");
    hello(g, a);
    hello(g, b);
    g.message("a", { t: "queue", kind: "ranked" });
    g.message("b", { t: "queue", kind: "ranked" });
    g.message("b", { t: "topout" });
    expect(a.ofType("result")[0]).toEqual({ t: "result", winnerId: "a" });
    expect(g.matchCount()).toBe(0);
  });

  it("emits a result hook with the queue kind on match end", () => {
    const results: { kind: string; winnerId: string | null; playerIds: string[] }[] = [];
    let n = 0;
    const g = new Gateway({ now: () => 0, makeSeed: () => 1 + n++, onResult: (r) => results.push(r) });
    const a = new FakeSocket("a");
    const b = new FakeSocket("b");
    hello(g, a);
    hello(g, b);
    g.message("a", { t: "queue", kind: "ranked" });
    g.message("b", { t: "queue", kind: "ranked" });
    g.message("b", { t: "topout" });
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ kind: "ranked", winnerId: "a" });
    expect(results[0].playerIds.sort()).toEqual(["a", "b"]);
  });

  it("answers pings", () => {
    const g = gateway();
    const s = new FakeSocket("p1");
    hello(g, s);
    g.message("p1", { t: "ping", ts: 42 });
    expect(s.last()).toEqual({ t: "pong", ts: 42 });
  });

  it("awards the win to the remaining player on disconnect", () => {
    const g = gateway();
    const a = new FakeSocket("a");
    const b = new FakeSocket("b");
    hello(g, a);
    hello(g, b);
    g.message("a", { t: "queue", kind: "ranked" });
    g.message("b", { t: "queue", kind: "ranked" });
    g.disconnect("b");
    expect(a.ofType("result")[0]).toEqual({ t: "result", winnerId: "a" });
  });
});
