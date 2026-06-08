# Tetris Studio Release — Roadmap

This roadmap captures the **full product vision** and the engineering plan to get there:
a modern, commercially viable, fully scalable reinterpretation of Tetris — a cross-platform
single-player **and** real-time multiplayer live-service game with retro aesthetics, modern
tech, and long-term operability.

It is the single source of truth for *what* must exist, *how* it must work, and *where* it
must run flawlessly. Each phase ships as its own reviewed PR through the branch & CI strategy
described below.

---

## 1. Guiding principles

- **Deterministic core.** One engine, no DOM dependencies, identical results for identical
  seeds + inputs. The same engine runs in the browser, on the Node game server (authoritative
  validation), and inside replays.
- **Modular & replaceable.** Every system (engine, rendering, audio, netcode, matchmaking,
  ranking, replays, profiles, cosmetics, telemetry) is an independent module that can be
  extended, replaced, or upgraded without touching the others.
- **Security, privacy, performance, scalability, maintainability first** — in every phase, not
  bolted on later.
- **Live-service ready.** Seasons, leaderboards, achievements, cosmetics, events, battle
  passes, clans/teams, tournaments, and e-sport features can be layered on without rewrites.

---

## 2. Branch & CI/CD strategy (in place now)

Three long-lived branches:

| Branch | Purpose | Automation |
| --- | --- | --- |
| `development` | Integration branch for ongoing work | CI test gate on every push/PR |
| `testing` | Pre-production; **everything** is tested here | Full suite; on green it auto-opens/auto-merges a PR to `main` |
| `main` | **Live / production** | Release pipeline (web build now; launcher + stores + updates later) |

Flow: `feature/* → development → testing → main`.

Workflows (`.github/workflows/`):

- **`ci.yml`** — lint, typecheck, unit tests, build. Runs on all PRs and on
  `main`/`testing`/`development`.
- **`promote-testing.yml`** — on push to `testing`: run the full suite, and if green, open (or
  update) a promotion PR to `main` and enable auto-merge. A successful test run promotes to
  production automatically.
- **`release.yml`** — on push to `main`: build & publish the web artifact today; gated jobs
  (`desktop-launcher`, `store-publish`) are scaffolded and switch on via repo variables once
  signing certs/store credentials are configured.

**Manual one-time setup the maintainer should do** (documented here so nothing is silently
assumed):

1. Branch protection on `main` and `testing`: require the `CI / verify` check to pass; require
   PRs (no direct pushes).
2. Enable **Allow auto-merge** in repo settings (so `promote-testing.yml` can auto-merge).
3. Add secrets/variables when their phase arrives (see §10).

---

## 3. Quality bar — "must work flawlessly"

A phase is **Done** only when all of these hold:

- `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` are green in CI.
- New logic has unit tests; netcode/critical paths have integration tests.
- No console errors in the browser; no unhandled promise rejections.
- 60 FPS on a mid-range laptop; input latency target < 50 ms end-to-end.
- Works with **keyboard, mouse, and controller**; UI is fully navigable by controller.
- Accessibility: remappable controls, colorblind-safe palettes, scalable UI, reduced-motion
  option (disables CRT/flicker).
- No regressions in determinism (seeded replay tests still reproduce byte-for-byte).

---

## 4. Target platforms (must run consistently on all)

| Platform | Delivery | Notes |
| --- | --- | --- |
| Web | PWA (installable, offline) | Reference build; ships first |
| Windows | Steam, Epic, Microsoft Store, standalone launcher | Signed installer + auto-update |
| Linux | Steam, standalone (AppImage/.deb) | |
| Steam Deck | Steam (Verified target) | Full controller + suspend/resume |
| Android | Play Store | Touch controls, offline, cloud sync |
| iOS | App Store | Touch controls, offline, cloud sync |
| Smart TV | Tizen / webOS / Android TV | D-pad navigation |

Rendering must support 4K, ultrawide, and high refresh rates, with hardware acceleration
(WebGL/WebGPU) and graphics profiles: Classic, Game Boy, Arcade, Neon, Synthwave, Cyber Retro,
plus the CRT effect (scanlines, curvature, vignette, RGB-split, phosphor glow, noise).

---

## 5. Phase plan

### Phase 1 — Singleplayer Web MVP ✅ (this delivery)
Deterministic engine (seedable RNG, 7-bag, SRS + wall kicks, hold, ghost, soft/hard drop, lock
delay, guideline scoring with T-spin/combo/back-to-back). Modes: Marathon, Sprint (40L), Ultra
(2 min). Canvas rendering with retro themes + CRT overlay. Keyboard (DAS/ARR) + gamepad. Local
highscores. Vitest engine tests. CI + branch automation. *(Shipped — see `README.md`.)*

### Phase 2 — Engine completeness & game feel
- Configurable handling (DAS/ARR/DCD/SDF) with presets; finesse helpers.
- Retro physics profiles incl. authentic **NES mode** (frame-accurate gravity, DAS, no hold).
- Additional modes: Classic, Challenge modes, Zen, daily seeded challenges, special events.
- Settings UI, control remapping, audio mixer, accessibility options.
- WebGL/WebGPU renderer with the full set of graphics profiles + tunable CRT.
- Audio system: retro SFX, modern music, dynamic mixing, sound packs, **streamer mode** with
  copyright-safe music + overlay hooks.

### Phase 3 — Online multiplayer (real-time)
- Authoritative Node server reusing the **same deterministic engine**.
- WebSocket realtime; client prediction + server reconciliation; deterministic sync.
- Garbage/attack system, versus (1v1), and battle-royale-style lobbies.
- Server-side validation/anti-cheat (input sanity, rate limits, impossible-state detection).
- Custom rooms + **spectator mode**.

### Phase 4 — Replays
- Input-based replay format (store inputs + seed, not video) → tiny files, exact reproduction.
- Replay viewer with free camera/perspective, scrubbing, and analysis overlays.
- Replays double as the anti-cheat audit trail (re-simulate server-side).

### Phase 5 — Competitive systems
- Matchmaking with **ELO/MMR** for fair, balanced games.
- Ranked / Casual / Custom / **Tournament** queues.
- Seasons, leaderboards, rankings, detailed statistics, achievements.

### Phase 6 — Profiles, progression & cosmetics
- Accounts, stats, ranking history, season history, achievements.
- Cosmetic progression: avatars, frames, titles, block skins, backgrounds, unlockables.
- Cloud save / cross-device sync.

### Phase 7 — Distribution & platforms
- **PWA**: installable + offline.
- **Desktop launcher** (Tauri/Electron): standalone installer, **auto-updates via the
  launcher**, delta patching, rollback safety.
- **Mobile** (Android/iOS): touch controls, offline, cloud sync.
- **Smart TV** builds.

### Phase 8 — Store integrations
- **Steam**: achievements, leaderboards, Steam Cloud, Rich Presence, friends, invites, overlay,
  full **Steam Deck** compatibility.
- **Microsoft Store** (MSIX) and **Epic Games Store** (EOS: achievements, cloud, friends).
- Per-store achievements mapped to the internal achievement service.

### Phase 9 — Infrastructure, telemetry & operations
- Services: matchmaking, ranking, replay, profile, telemetry.
- **PostgreSQL** (persistent data) + **Redis** (sessions, queues, leaderboards, presence).
- Fully **containerized**; runs locally, on dedicated servers, or in the cloud (compose + IaC).
- **Monitoring**: server health, performance, latency, errors, player activity (e.g.
  Prometheus + Grafana, structured logs, alerting).
- Autoscaling for matchmaking/game servers; graceful deploys.

### Phase 10 — Live-service & expansion
- Tournaments, clans, teams, community events, **battle passes**, seasonal content, e-sport
  features, additional game modes.

---

## 6. Auto-update flow (launcher) — required behavior

1. Launcher checks an update feed (version manifest) on start and periodically.
2. If a newer build exists, download a **delta patch**, verify signature + checksum.
3. Apply atomically with rollback on failure; never corrupt an installed game.
4. Channels: `stable` (from `main`) and optional `beta` (from `testing`).
5. The same launcher installs and launches the game across Windows/Linux/Steam Deck.

## 7. Achievements — required behavior

- One internal achievement service is the source of truth.
- Achievements are mirrored to Steam / Microsoft / Epic where the player owns the game.
- Unlocks are validated server-side (no client-trusted unlocks) and survive reinstalls via
  cloud sync.

---

## 8. Security & fair play

- Authoritative server simulation; clients never trusted for game state.
- Replay-based re-simulation to catch tampering.
- Rate limiting, input validation, anomaly detection, ban/report tooling.
- Signed installers + verified update payloads.
- GDPR-aware data handling; least-privilege service credentials.

## 9. Data model (high level)

`accounts`, `profiles`, `stats`, `matches`, `replays`, `rankings/seasons`, `achievements`,
`cosmetics/inventory`, `leaderboards` (Redis-backed), `telemetry_events`.

## 10. Secrets & variables (added per phase, never committed)

- Desktop signing: `WINDOWS_CERT`, `APPLE_*`, notarization creds.
- Steam: `STEAM_USERNAME`, `STEAM_CONFIG_VDF`/`STEAM_TOTP`, app/depot IDs.
- Microsoft Store: partner-center credentials. Epic: `EOS_*` / BuildPatchTool creds.
- Backend: `DATABASE_URL` (PostgreSQL), `REDIS_URL`, JWT signing keys.
- Toggles: `ENABLE_DESKTOP_BUILDS`, `ENABLE_STORE_PUBLISH` (repo variables).

---

*This document evolves with the project. Each phase updates the relevant sections and ships
through `development → testing → main`.*
