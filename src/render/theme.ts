import type { PieceType } from "../engine/types";

export interface Theme {
  id: string;
  name: string;
  background: string;
  grid: string;
  border: string;
  text: string;
  ghost: string;
  garbage: string;
  pieces: Record<PieceType, string>;
}

export const THEMES: Theme[] = [
  {
    id: "classic",
    name: "Classic",
    background: "#0a0a12",
    grid: "rgba(255,255,255,0.05)",
    border: "#2a2a44",
    text: "#e6e6f0",
    ghost: "rgba(255,255,255,0.18)",
    garbage: "#6b6b78",
    pieces: {
      I: "#31c7ef",
      J: "#5a65f0",
      L: "#ef8d31",
      O: "#f0d531",
      S: "#42e06a",
      T: "#b14df0",
      Z: "#ef4d4d",
    },
  },
  {
    id: "neon",
    name: "Neon",
    background: "#05010f",
    grid: "rgba(255,0,200,0.06)",
    border: "#ff2bd6",
    text: "#f5e6ff",
    ghost: "rgba(255,43,214,0.2)",
    garbage: "#7a7a8c",
    pieces: {
      I: "#00f0ff",
      J: "#2b6bff",
      L: "#ff8a00",
      O: "#fff200",
      S: "#00ff85",
      T: "#ff2bd6",
      Z: "#ff003c",
    },
  },
  {
    id: "gameboy",
    name: "Game Boy",
    background: "#0f380f",
    grid: "rgba(155,188,15,0.12)",
    border: "#306230",
    text: "#9bbc0f",
    ghost: "rgba(139,172,15,0.25)",
    garbage: "#306230",
    pieces: {
      I: "#9bbc0f",
      J: "#8bac0f",
      L: "#9bbc0f",
      O: "#8bac0f",
      S: "#306230",
      T: "#9bbc0f",
      Z: "#306230",
    },
  },
];

export function themeById(id: string): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}
