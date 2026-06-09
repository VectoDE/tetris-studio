/**
 * Live events: time-windowed community events (daily/weekly/seasonal) that the
 * client surfaces and the server validates. Pure time math (no globals) so a
 * caller injects `now` for deterministic tests.
 */

export type EventKind = "daily" | "weekly" | "seasonal" | "special";

export interface LiveEvent {
  id: string;
  name: string;
  kind: EventKind;
  startsAt: number; // epoch ms (inclusive)
  endsAt: number; // epoch ms (exclusive)
  rewardItem: string;
}

export function isEventActive(event: LiveEvent, now: number): boolean {
  return now >= event.startsAt && now < event.endsAt;
}

export function activeEvents(events: LiveEvent[], now: number): LiveEvent[] {
  return events.filter((e) => isEventActive(e, now));
}

export function upcomingEvents(events: LiveEvent[], now: number): LiveEvent[] {
  return events.filter((e) => e.startsAt > now).sort((a, b) => a.startsAt - b.startsAt);
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

/** Build a recurring window [start, start+duration) for the period containing `now`. */
export function currentWindow(now: number, kind: "daily" | "weekly"): { startsAt: number; endsAt: number } {
  const period = kind === "daily" ? DAY_MS : WEEK_MS;
  const startsAt = Math.floor(now / period) * period;
  return { startsAt, endsAt: startsAt + period };
}

/** Generate the active recurring event for the current period. */
export function recurringEvent(now: number, kind: "daily" | "weekly", rewardItem: string): LiveEvent {
  const { startsAt, endsAt } = currentWindow(now, kind);
  return {
    id: `${kind}-${startsAt}`,
    name: kind === "daily" ? "Daily Challenge" : "Weekly Gauntlet",
    kind,
    startsAt,
    endsAt,
    rewardItem,
  };
}
