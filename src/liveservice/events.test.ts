import { describe, expect, it } from "vitest";
import {
  activeEvents,
  currentWindow,
  isEventActive,
  recurringEvent,
  upcomingEvents,
  type LiveEvent,
} from "./events";

const ev = (id: string, startsAt: number, endsAt: number): LiveEvent => ({
  id,
  name: id,
  kind: "special",
  startsAt,
  endsAt,
  rewardItem: "trophy",
});

describe("events", () => {
  it("detects active windows (inclusive start, exclusive end)", () => {
    const e = ev("e", 100, 200);
    expect(isEventActive(e, 100)).toBe(true);
    expect(isEventActive(e, 199)).toBe(true);
    expect(isEventActive(e, 200)).toBe(false);
    expect(isEventActive(e, 99)).toBe(false);
  });

  it("filters active and upcoming sets", () => {
    const list = [ev("a", 0, 50), ev("b", 100, 200), ev("c", 300, 400)];
    expect(activeEvents(list, 120).map((e) => e.id)).toEqual(["b"]);
    expect(upcomingEvents(list, 120).map((e) => e.id)).toEqual(["c"]);
  });

  it("computes recurring daily/weekly windows containing now", () => {
    const now = 5 * 24 * 60 * 60 * 1000 + 3600_000; // day 5 + 1h
    const daily = currentWindow(now, "daily");
    expect(now).toBeGreaterThanOrEqual(daily.startsAt);
    expect(now).toBeLessThan(daily.endsAt);
    expect(daily.endsAt - daily.startsAt).toBe(24 * 60 * 60 * 1000);
    const e = recurringEvent(now, "weekly", "gauntlet_chest");
    expect(isEventActive(e, now)).toBe(true);
    expect(e.kind).toBe("weekly");
  });
});
