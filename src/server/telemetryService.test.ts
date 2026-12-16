import { describe, expect, it } from "vitest";
import { InMemoryDatabase } from "./db";
import { purgeOldTelemetry, recordEvent, TELEMETRY_RETENTION_MS } from "./telemetryService";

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

  it("refuses purchase and match events without an account (R4-L2)", async () => {
    const db = new InMemoryDatabase();
    for (const event of ["purchase", "match_start", "match_end"]) {
      expect(await recordEvent(db, { event })).toEqual({ ok: false, reason: "login_required" });
      expect(await recordEvent(db, { event, accountId: null })).toEqual({ ok: false, reason: "login_required" });
      expect(await db.countTelemetry(event)).toBe(0);
    }
    expect(await recordEvent(db, { event: "error" })).toEqual({ ok: true });
  });

  it("purges events older than the 90-day retention (R4-L2)", async () => {
    const db = new InMemoryDatabase();
    const now = 1_000 * TELEMETRY_RETENTION_MS;
    const at = (createdAt: number) => db.recordTelemetry({ accountId: null, event: "game_end", payload: null, createdAt });
    await at(now - TELEMETRY_RETENTION_MS - 1);
    await at(now - TELEMETRY_RETENTION_MS);
    await at(now - 1000);
    expect(TELEMETRY_RETENTION_MS).toBe(90 * 24 * 60 * 60 * 1000);
    expect(await purgeOldTelemetry(db, now)).toBe(1);
    expect(await db.countTelemetry("game_end")).toBe(2);
    expect(await purgeOldTelemetry(db, now)).toBe(0);
  });

  it("rejects oversized payloads and non-string event names", async () => {
    const db = new InMemoryDatabase();
    expect(await recordEvent(db, { event: "error", payload: { msg: "x".repeat(5000) } })).toEqual({ ok: false, reason: "payload_too_large" });
    expect(await recordEvent(db, { event: ["game_start"] })).toEqual({ ok: false, reason: "unknown_event" });
  });

  it("measures the size limit in UTF-8 bytes", async () => {
    const db = new InMemoryDatabase();
    // 1400 characters, but 4200 bytes in UTF-8.
    expect(await recordEvent(db, { event: "error", payload: { msg: "€".repeat(1400) } })).toEqual({ ok: false, reason: "payload_too_large" });
  });

  it("accepts only the fields of the event's payload schema", async () => {
    const db = new InMemoryDatabase();
    const ok = (event: string, payload: unknown, accountId: string | null = null) => recordEvent(db, { event, payload, accountId });
    expect(await ok("game_end", { mode: "sprint", score: 1200, lines: 40, level: 5, durationMs: 90_000 })).toEqual({ ok: true });
    expect(await ok("match_end", { matchId: "m1", result: "win" }, "a")).toEqual({ ok: true });
    expect(await ok("error", { code: "E_AUDIO", msg: "context suspended" })).toEqual({ ok: true });
    for (const [event, payload] of [
      ["game_start", { mode: "sprint", email: "someone@example.com" }], // unknown field
      ["game_start", { mode: { nested: true } }], // wrong type
      ["game_start", "sprint"], // not an object
      ["game_start", ["sprint"]], // array
      ["game_start", null],
      ["game_end", { score: -1 }], // out of range
      ["game_end", { score: 1.5 }], // not an integer
      ["error", { msg: "x".repeat(513) }], // longer than allowed
    ] as const) {
      expect(await ok(event, payload)).toEqual({ ok: false, reason: "invalid_payload" });
    }
    expect(await ok("match_end", { result: "maybe" }, "a")).toEqual({ ok: false, reason: "invalid_payload" });
    expect(await ok("purchase", { sku: "skin", price: 500, card: "4111" }, "a")).toEqual({ ok: false, reason: "invalid_payload" });
    expect(await db.countTelemetry("game_start")).toBe(0);
  });
});
