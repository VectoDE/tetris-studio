# Tetris Studio Release

A modern, retro-styled, commercially-minded reinterpretation of Tetris, designed to grow
into a full cross-platform multiplayer live-service game.

This repository starts with **Phase 1: a singleplayer web MVP** built on a clean,
deterministic engine that the later online/competitive systems can build on.

## What's in Phase 1 (this MVP)

- **Deterministic Tetris engine**
  - Seedable PRNG + **7-bag** randomizer (reproducible — required for future replays / server validation)
  - **Hold**, **Next preview** (5 pieces), **Ghost piece**
  - **Soft drop** & **Hard drop**
  - **SRS** rotation with full **wall-kick** tables (JLSTZ + I)
  - **Lock delay** with move/rotation reset cap
  - Guideline-style scoring (singles…tetris, **T-spin** detection, **combo** & **back-to-back** bonuses)
- **Singleplayer modes**: Marathon (150 lines), Sprint (40L, best time), Ultra (2-minute score attack)
- **Canvas rendering** with retro themes (Classic / Neon / Game Boy) and a **CRT overlay** (scanlines, vignette, RGB split, flicker)
- **Input**: keyboard with configurable **DAS/ARR**, plus **gamepad** support
- **Local highscores** (per mode) via `localStorage`
- **Vitest** unit tests for the engine (RNG, bag, board, scoring, rotation, gravity, ghost, hold)

## Getting started

```bash
npm install
npm run dev        # start the dev server
npm run build      # typecheck + production build
npm run test       # run engine unit tests
npm run lint       # eslint
npm run typecheck  # tsc --noEmit
```

Then open the printed local URL and press **PLAY**.

## Controls

| Action | Keys |
| --- | --- |
| Move left / right | ← → or A / D |
| Soft drop | ↓ or S |
| Hard drop | Space |
| Rotate CW / CCW | ↑ or X / Z or Ctrl |
| Hold | C or Shift |
| Pause | Esc or P |
| Restart | R |

A standard gamepad is also supported (D-pad/stick to move, face buttons to rotate, shoulders to hold, start to pause).

## Project structure

```
src/
  engine/      # framework-agnostic, deterministic game logic (+ tests)
    rng.ts        # seedable mulberry32 PRNG
    bag.ts        # 7-bag randomizer
    constants.ts  # piece data, SRS kick tables, board dimensions
    board.ts      # grid, collision, line clears
    game.ts       # state machine: gravity, lock delay, hold, scoring, T-spin
  modes/       # mode definitions + run controller (marathon/sprint/ultra)
  render/      # canvas renderer + themes
  input/       # keyboard (DAS/ARR) + gamepad
  storage/     # local highscores
  main.ts      # menus, game loop, HUD, overlays
```

The engine has **no DOM dependencies**, so it can be reused unchanged on a Node game
server for the planned authoritative multiplayer / replay validation.

## Roadmap

The full product vision, platform targets, automation strategy, and phase plan live in
[ROADMAP.md](./ROADMAP.md). Short version of the later phases (each its own PR):

1. **Multiplayer**: WebSocket realtime, authoritative server simulation, input-based replays, spectator mode
2. **Competitive**: matchmaking + ELO/MMR, seasons, leaderboards, achievements
3. **Profiles & cosmetics**: accounts, stats history, skins/avatars/frames
4. **Distribution**: PWA/offline, mobile (touch), Steam integration
5. **Infrastructure**: PostgreSQL + Redis services, telemetry & monitoring, containerized deploy

## License

MIT — see [LICENSE](./LICENSE).
