import { describe, expect, it } from "vitest";
import { InMemoryDatabase } from "./db";
import { recordEvent } from "./telemetryService";

describe("telemetryService", () => {
  it("records known events and counts them", async () => {
    const db = new InMemoryDatabase();
    expect(await recordEvent(db, { event: "game_start", accountId: "a" })).toEqual({ ok: true });
    await recordEvent(db, { event: "game_start", payload: { mode: "sprint" } });
    expect(await db.countTelemetry("game_start")).toBe(2);
  });

  it("rejects unknown events", async () => {
    const db = new InMemoryDatabase();
    const res = await recordEvent(db, { event: "totally_made_up" });
    expect(res).toEqual({ ok: false, reason: "unknown_event" });
    expect(await db.countTelemetry("totally_made_up")).toBe(0);
  });

  it("serializes payloads as JSON", async () => {
    const db = new InMemoryDatabase();
    await recordEvent(db, { event: "purchase", accountId: "a", payload: { sku: "skin_synthwave", price: 500 } });
    expect(await db.countTelemetry("purchase")).toBe(1);
  });

  it("rejects oversized payloads and non-string event names", async () => {
    const db = new InMemoryDatabase();
    expect(await recordEvent(db, { event: "error", payload: { msg: "x".repeat(5000) } })).toEqual({ ok: false, reason: "payload_too_large" });
    expect(await recordEvent(db, { event: ["game_start"] })).toEqual({ ok: false, reason: "unknown_event" });
  });
});
