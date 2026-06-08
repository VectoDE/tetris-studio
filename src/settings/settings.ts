import {
  clampHandling,
  DEFAULT_HANDLING,
  HANDLING_PRESETS,
  type Handling,
  type HandlingPresetId,
} from "../engine/handling";
import type { PhysicsMode } from "../engine/physics";

export type GameAction =
  | "moveLeft"
  | "moveRight"
  | "softDrop"
  | "hardDrop"
  | "rotateCW"
  | "rotateCCW"
  | "rotate180"
  | "hold"
  | "pause";

export interface Volumes {
  master: number;
  music: number;
  sfx: number;
}

export interface Settings {
  handlingPreset: HandlingPresetId | "custom";
  handling: Handling;
  physics: PhysicsMode;
  theme: string;
  crt: boolean;
  /** Disables flashing/shake/CRT flicker for accessibility. */
  reducedMotion: boolean;
  /** Colorblind-safe palette. */
  colorblind: boolean;
  /** UI scale multiplier (0.75–2.0). */
  uiScale: number;
  volumes: Volumes;
  keymap: Record<GameAction, string>;
}

export const DEFAULT_KEYMAP: Record<GameAction, string> = {
  moveLeft: "ArrowLeft",
  moveRight: "ArrowRight",
  softDrop: "ArrowDown",
  hardDrop: "Space",
  rotateCW: "ArrowUp",
  rotateCCW: "KeyZ",
  rotate180: "KeyA",
  hold: "KeyC",
  pause: "Escape",
};

export const DEFAULT_SETTINGS: Settings = {
  handlingPreset: "standard",
  handling: DEFAULT_HANDLING,
  physics: "modern",
  theme: "classic",
  crt: true,
  reducedMotion: false,
  colorblind: false,
  uiScale: 1,
  volumes: { master: 0.8, music: 0.6, sfx: 0.9 },
  keymap: { ...DEFAULT_KEYMAP },
};

const STORAGE_KEY = "tetris-studio.settings.v1";

function clampVol(v: unknown, fallback: number): number {
  const n = typeof v === "number" ? v : NaN;
  if (Number.isNaN(n)) return fallback;
  return Math.min(1, Math.max(0, n));
}

/** Merge partial/untrusted input over defaults, clamping every field. */
export function normalizeSettings(input: Partial<Settings> | null | undefined): Settings {
  const base = DEFAULT_SETTINGS;
  const i = input ?? {};
  const preset = i.handlingPreset && (i.handlingPreset in HANDLING_PRESETS || i.handlingPreset === "custom")
    ? i.handlingPreset
    : base.handlingPreset;
  const handling = clampHandling({ ...DEFAULT_HANDLING, ...(i.handling ?? {}) });
  return {
    handlingPreset: preset,
    handling: preset === "custom" ? handling : HANDLING_PRESETS[preset],
    physics: i.physics === "nes" ? "nes" : "modern",
    theme: typeof i.theme === "string" ? i.theme : base.theme,
    crt: typeof i.crt === "boolean" ? i.crt : base.crt,
    reducedMotion: typeof i.reducedMotion === "boolean" ? i.reducedMotion : base.reducedMotion,
    colorblind: typeof i.colorblind === "boolean" ? i.colorblind : base.colorblind,
    uiScale: Math.min(2, Math.max(0.75, typeof i.uiScale === "number" ? i.uiScale : base.uiScale)),
    volumes: {
      master: clampVol(i.volumes?.master, base.volumes.master),
      music: clampVol(i.volumes?.music, base.volumes.music),
      sfx: clampVol(i.volumes?.sfx, base.volumes.sfx),
    },
    keymap: { ...DEFAULT_KEYMAP, ...(i.keymap ?? {}) },
  };
}

export function serializeSettings(s: Settings): string {
  return JSON.stringify(s);
}

export function deserializeSettings(json: string | null): Settings {
  if (!json) return normalizeSettings(null);
  try {
    return normalizeSettings(JSON.parse(json) as Partial<Settings>);
  } catch {
    return normalizeSettings(null);
  }
}

/** Minimal storage shape so this is testable without a DOM. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function loadSettings(store: KeyValueStore): Settings {
  return deserializeSettings(store.getItem(STORAGE_KEY));
}

export function saveSettings(store: KeyValueStore, settings: Settings): void {
  store.setItem(STORAGE_KEY, serializeSettings(settings));
}
