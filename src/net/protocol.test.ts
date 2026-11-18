import { describe, expect, it } from "vitest";
import { encode, parseClientMessage, PROTOCOL_VERSION } from "./protocol";

describe("protocol", () => {
  it("round-trips a valid input message", () => {
    const raw = encode({ t: "input", seq: 5, frame: 120, action: "hardDrop" });
    expect(parseClientMessage(raw)).toEqual({ t: "input", seq: 5, frame: 120, action: "hardDrop" });
  });

  it("parses a hello with the protocol version", () => {
    const raw = encode({ t: "hello", version: PROTOCOL_VERSION, token: "abc" });
    expect(parseClientMessage(raw)).toEqual({ t: "hello", version: PROTOCOL_VERSION, token: "abc" });
  });

  it("rejects malformed JSON", () => {
    expect(parseClientMessage("{broken")).toBeNull();
  });

  it("rejects unknown message types", () => {
    expect(parseClientMessage(JSON.stringify({ t: "nope" }))).toBeNull();
  });

  it("rejects invalid input actions", () => {
    expect(parseClientMessage(JSON.stringify({ t: "input", seq: 1, frame: 1, action: "fly" }))).toBeNull();
  });

  it("rejects an invalid queue kind", () => {
    expect(parseClientMessage(JSON.stringify({ t: "queue", kind: "pro" }))).toBeNull();
  });

  it("parses a valid clear report and rejects a bad one", () => {
    const ok = encode({ t: "clear", clear: { lines: 4, tSpin: "none", combo: 1, backToBack: true } });
    expect(parseClientMessage(ok)).toEqual({
      t: "clear",
      clear: { lines: 4, tSpin: "none", combo: 1, backToBack: true, perfectClear: false },
    });
    expect(parseClientMessage(JSON.stringify({ t: "clear", clear: { lines: 9, tSpin: "none", combo: 0, backToBack: false } }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ t: "clear", clear: { lines: 2, tSpin: "spin", combo: 0, backToBack: false } }))).toBeNull();
  });

  it("parses topout", () => {
    expect(parseClientMessage(JSON.stringify({ t: "topout" }))).toEqual({ t: "topout" });
  });

  it("validates room codes, counters and sizes", () => {
    expect(parseClientMessage(JSON.stringify({ t: "queue", kind: "custom", roomCode: "ABCD12" }))).toMatchObject({ roomCode: "ABCD12" });
    expect(parseClientMessage(JSON.stringify({ t: "queue", kind: "custom", roomCode: "x".repeat(10_000) }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ t: "queue", kind: "custom", roomCode: "<script>" }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ t: "input", seq: 1, frame: 1.5, action: "left" }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ t: "input", seq: -1, frame: 1, action: "left" }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ t: "ping", ts: "now" }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ t: "hello", version: 1, token: "x".repeat(500) }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ t: "ping", ts: 1, pad: "x".repeat(5000) }))).toBeNull();
  });
});
