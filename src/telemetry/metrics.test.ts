import { describe, expect, it } from "vitest";
import { createGameMetrics, MetricsRegistry } from "./metrics";

describe("MetricsRegistry", () => {
  it("increments counters and sets gauges", () => {
    const r = new MetricsRegistry().register("c", "counter", "h").register("g", "gauge", "h");
    r.inc("c");
    r.inc("c", 4);
    r.set("g", 7);
    r.inc("g", -2);
    expect(r.get("c")).toBe(5);
    expect(r.get("g")).toBe(5);
  });

  it("forbids decreasing a counter and setting a non-gauge", () => {
    const r = new MetricsRegistry().register("c", "counter", "h");
    expect(() => r.inc("c", -1)).toThrow();
    expect(() => r.set("c", 3)).toThrow();
  });

  it("throws on unknown metrics", () => {
    const r = new MetricsRegistry();
    expect(() => r.inc("nope")).toThrow();
  });

  it("renders Prometheus text format", () => {
    const r = createGameMetrics();
    r.inc("tetris_matches_total");
    r.set("tetris_players_online", 3);
    const out = r.render();
    expect(out).toContain("# TYPE tetris_matches_total counter");
    expect(out).toContain("tetris_matches_total 1");
    expect(out).toContain("tetris_players_online 3");
    expect(out.endsWith("\n")).toBe(true);
  });

  it("registers the load-shedding counters used by the runbook (R4-I1)", () => {
    const r = createGameMetrics();
    r.inc("tetris_http_overloaded_total");
    r.inc("tetris_ws_refused_total", 2);
    const out = r.render();
    expect(out).toContain("# TYPE tetris_http_overloaded_total counter");
    expect(out).toContain("tetris_http_overloaded_total 1");
    expect(out).toContain("tetris_ws_refused_total 2");
  });
});
