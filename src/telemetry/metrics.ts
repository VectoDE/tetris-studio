/**
 * Minimal Prometheus-compatible metrics registry (no external deps). Supports
 * counters and gauges and renders the text exposition format scraped by
 * Prometheus at `/metrics`. Kept dependency-free and headless so it can be unit
 * tested and reused by the gateway and any worker.
 */

export type MetricType = "counter" | "gauge";

interface Metric {
  type: MetricType;
  help: string;
  value: number;
}

function isFiniteNumber(n: number): boolean {
  return typeof n === "number" && Number.isFinite(n);
}

export class MetricsRegistry {
  private metrics = new Map<string, Metric>();

  /** Register a metric once (idempotent); returns the registry for chaining. */
  register(name: string, type: MetricType, help: string): this {
    if (!this.metrics.has(name)) {
      this.metrics.set(name, { type, help, value: 0 });
    }
    return this;
  }

  /** Increment a counter or gauge by `delta` (default 1). */
  inc(name: string, delta = 1): void {
    const m = this.must(name);
    if (m.type === "counter" && delta < 0) {
      throw new Error(`counter ${name} cannot decrease`);
    }
    if (!isFiniteNumber(delta)) throw new Error(`invalid delta for ${name}`);
    m.value += delta;
  }

  /** Set a gauge to an absolute value. */
  set(name: string, value: number): void {
    const m = this.must(name);
    if (m.type !== "gauge") throw new Error(`${name} is not a gauge`);
    if (!isFiniteNumber(value)) throw new Error(`invalid value for ${name}`);
    m.value = value;
  }

  get(name: string): number {
    return this.must(name).value;
  }

  /** Render the Prometheus text exposition format. */
  render(): string {
    const lines: string[] = [];
    for (const [name, m] of this.metrics) {
      lines.push(`# HELP ${name} ${m.help}`);
      lines.push(`# TYPE ${name} ${m.type}`);
      lines.push(`${name} ${m.value}`);
    }
    return lines.join("\n") + "\n";
  }

  private must(name: string): Metric {
    const m = this.metrics.get(name);
    if (!m) throw new Error(`unknown metric: ${name}`);
    return m;
  }
}

/** Build the registry the gateway uses with all known game metrics registered. */
export function createGameMetrics(): MetricsRegistry {
  return new MetricsRegistry()
    .register("tetris_matches_active", "gauge", "Currently running matches")
    .register("tetris_matches_total", "counter", "Total matches started")
    .register("tetris_players_online", "gauge", "Connected players")
    .register("tetris_queue_waiting", "gauge", "Players waiting in matchmaking")
    .register("tetris_replays_submitted_total", "counter", "Replays submitted")
    .register("tetris_replays_rejected_total", "counter", "Replays rejected by anti-cheat")
    .register("tetris_http_overloaded_total", "counter", "HTTP requests shed with 503 (hashing/replay queues full)")
    .register("tetris_ws_refused_total", "counter", "WebSocket upgrades refused (origin, new-connection rate, caps)");
}
