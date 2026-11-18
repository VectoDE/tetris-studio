import { MODES, type ModeId, type RunResult } from "../modes/modes";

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
  return Object.fromEntries(
    (Object.keys(MODES) as ModeId[]).map((id) => [id, [] as HighscoreEntry[]]),
  ) as Store;
}

function save(store: Store): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(KEY, JSON.stringify(store));
}

/** Sort best-first depending on the mode's primary metric. */
function sortFor(mode: ModeId, entries: HighscoreEntry[]): HighscoreEntry[] {
  const byTime = MODES[mode].primary === "time";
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
  // Time-trial modes (Sprint, Daily) only record completed runs.
  const eligible = MODES[result.mode].primary !== "time" || result.cleared;
  if (eligible) {
    store[result.mode] = sortFor(result.mode, [...store[result.mode], entry]).slice(0, 10);
    save(store);
  }
  return store[result.mode];
}

export function getHighscores(mode: ModeId): HighscoreEntry[] {
  return sortFor(mode, load()[mode]);
}
