import type { ModeId, RunResult } from "../modes/modes";

const KEY = "tetris-studio:highscores:v1";

export interface HighscoreEntry {
  score: number;
  lines: number;
  level: number;
  timeMs: number;
  date: number;
}

type Store = Record<ModeId, HighscoreEntry[]>;

function load(): Store {
  if (typeof localStorage === "undefined") return emptyStore();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyStore();
    return { ...emptyStore(), ...(JSON.parse(raw) as Store) };
  } catch {
    return emptyStore();
  }
}

function emptyStore(): Store {
  return { marathon: [], sprint: [], ultra: [] };
}

function save(store: Store): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(KEY, JSON.stringify(store));
}

/** Sort best-first depending on the mode's primary metric. */
function sortFor(mode: ModeId, entries: HighscoreEntry[]): HighscoreEntry[] {
  const byTime = mode === "sprint";
  return [...entries].sort((a, b) => (byTime ? a.timeMs - b.timeMs : b.score - a.score));
}

export function recordResult(result: RunResult): HighscoreEntry[] {
  const store = load();
  const entry: HighscoreEntry = {
    score: result.score,
    lines: result.lines,
    level: result.level,
    timeMs: result.timeMs,
    date: Date.now(),
  };
  // Sprint only counts completed 40L runs.
  const eligible = result.mode !== "sprint" || result.cleared;
  if (eligible) {
    store[result.mode] = sortFor(result.mode, [...store[result.mode], entry]).slice(0, 10);
    save(store);
  }
  return store[result.mode];
}

export function getHighscores(mode: ModeId): HighscoreEntry[] {
  return sortFor(mode, load()[mode]);
}
