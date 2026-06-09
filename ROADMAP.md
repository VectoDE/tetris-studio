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

**Strict promotion flow (mandatory):** `feature/* → development → testing → main`, after which
the **release pipeline** (`release.yml`) runs on `main`. `release` is a pipeline stage, not a
branch. Nothing is committed directly to `testing` or `main`; code only *earns* its way up by passing
the gate at each stage. Direct pushes to `main` were used **once** to seed the empty repo and
for the CI hotfix that made the workflows parseable — from now on every change follows the
flow above. See [`docs/BRANCHING.md`](docs/BRANCHING.md) for the exact rules and the
branch-protection settings the maintainer must enable.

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

### Phase 2 — Engine completeness & game feel ✅
- Configurable handling (DAS/ARR/DCD/SDF) with presets; finesse helpers.
- Retro physics profiles incl. authentic **NES mode** (frame-accurate gravity, DAS, no hold).
- Additional modes: Classic, Challenge modes, Zen, daily seeded challenges, special events.
- Settings UI, control remapping, audio mixer, accessibility options.
- WebGL/WebGPU renderer with the full set of graphics profiles + tunable CRT.
- Audio system: retro SFX, modern music, dynamic mixing, sound packs, **streamer mode** with
  copyright-safe music + overlay hooks.

### Phase 3 — Online multiplayer (real-time) + dedicated server ✅
- **Dedicated multiplayer server** (Node + TypeScript) that *is* the product's online backbone
  and reuses the **same deterministic engine** for authoritative simulation.
- WebSocket realtime transport; client prediction + server reconciliation; deterministic sync.
- Garbage/attack system, versus (1v1), and battle-royale-style lobbies.
- Server-side validation/anti-cheat (input sanity, rate limits, impossible-state detection).
- Custom rooms + **spectator mode**.
- **Persistence in MySQL** (see §11) for accounts/profiles/stats/matches/replays; **Redis** for
  ephemeral realtime state (sessions, lobby/queue, presence, live leaderboards).
- Full architecture in §12.

### Phase 4 — Replays ✅
- Input-based replay format (store inputs + seed, not video) → tiny files, exact reproduction.
- Replay viewer with free camera/perspective, scrubbing, and analysis overlays.
- Replays double as the anti-cheat audit trail (re-simulate server-side).

### Phase 5 — Competitive systems ✅
- Matchmaking with **ELO/MMR** for fair, balanced games.
- Ranked / Casual / Custom / **Tournament** queues.
- Seasons, leaderboards, rankings, detailed statistics, achievements.

### Phase 6 — Profiles, progression & cosmetics ✅
- Accounts, stats, ranking history, season history, achievements.
- Cosmetic progression: avatars, frames, titles, block skins, backgrounds, unlockables.
- Cloud save / cross-device sync.

### Phase 7 — Distribution & platforms ✅
- **PWA**: installable + offline.
- **Desktop launcher** (Tauri/Electron): standalone installer, **auto-updates via the
  launcher**, delta patching, rollback safety.
- **Mobile** (Android/iOS): touch controls, offline, cloud sync.
- **Smart TV** builds.

### Phase 8 — Store integrations ✅ (code + gated CI; publishing needs owner store credentials)
- **Steam**: achievements, leaderboards, Steam Cloud, Rich Presence, friends, invites, overlay,
  full **Steam Deck** compatibility.
- **Microsoft Store** (MSIX) and **Epic Games Store** (EOS: achievements, cloud, friends).
- Per-store achievements mapped to the internal achievement service.

### Phase 9 — Infrastructure, telemetry & operations ✅
- Services: matchmaking, ranking, replay, profile, telemetry.
- **MySQL 8** (primary persistent data store — see §11) + **Redis** (sessions, queues,
  leaderboards, presence).
- Fully **containerized**; runs locally, on dedicated servers, or in the cloud (compose + IaC).
- **Monitoring**: server health, performance, latency, errors, player activity (e.g.
  Prometheus + Grafana, structured logs, alerting).
- Autoscaling for matchmaking/game servers; graceful deploys.

### Phase 10 — Live-service & expansion ✅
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
`cosmetics/inventory`, `leaderboards` (Redis-backed), `telemetry_events`. Stored in **MySQL**
(see §11 for the concrete schema); live leaderboards/presence are mirrored in Redis.

## 10. Secrets & variables (added per phase, never committed)

- Desktop signing: `WINDOWS_CERT`, `APPLE_*`, notarization creds.
- Steam: `STEAM_USERNAME`, `STEAM_CONFIG_VDF`/`STEAM_TOTP`, app/depot IDs.
- Microsoft Store: partner-center credentials. Epic: `EOS_*` / BuildPatchTool creds.
- Backend: `DATABASE_URL` (**MySQL**, e.g. `mysql://user:pass@host:3306/tetris`), `REDIS_URL`,
  `JWT_SIGNING_KEY` (access), `JWT_REFRESH_KEY` (refresh).
- Toggles: `ENABLE_DESKTOP_BUILDS`, `ENABLE_STORE_PUBLISH` (repo variables).

---

## 11. Persistence — MySQL (required)

MySQL 8 (InnoDB, `utf8mb4`) is the **single source of truth** for durable data. The game
server and HTTP API talk to it through a typed data layer (e.g. Prisma/Drizzle/Kysely) with
versioned migrations checked into the repo. Redis is a cache/realtime layer only — never the
source of truth.

Core tables (high level):

| Table | Key columns | Purpose |
| --- | --- | --- |
| `accounts` | `id`, `email` (unique), `password_hash`, `created_at`, `status` | Auth identity |
| `profiles` | `account_id` (FK), `display_name`, `country`, `avatar_id`, `frame_id`, `title_id` | Public profile |
| `sessions` | `id`, `account_id`, `refresh_token_hash`, `expires_at`, `revoked` | Refresh-token sessions |
| `stats` | `account_id`, `mode`, `games`, `wins`, `pps`, `apm`, `vs`, `best_*` | Aggregated stats per mode |
| `matches` | `id`, `mode`, `seed`, `started_at`, `ended_at`, `ranked` | One played match |
| `match_players` | `match_id` (FK), `account_id` (FK), `placement`, `score`, `mmr_delta` | Per-player result |
| `replays` | `id`, `match_id` (FK), `seed`, `inputs` (compact blob), `version` | Input-based replay |
| `seasons` | `id`, `name`, `starts_at`, `ends_at` | Ranked seasons |
| `rankings` | `account_id`, `season_id`, `mmr`, `rank`, `peak_mmr` | Per-season rating |
| `achievements` | `id`, `code` (unique), `name`, `description` | Achievement catalog |
| `account_achievements` | `account_id`, `achievement_id`, `unlocked_at` | Server-validated unlocks |
| `cosmetics` | `id`, `type`, `code`, `rarity` | Cosmetic catalog |
| `inventory` | `account_id`, `cosmetic_id`, `acquired_at`, `equipped` | Owned/equipped cosmetics |
| `telemetry_events` | `id`, `account_id?`, `type`, `payload` (JSON), `created_at` | Telemetry/analytics |

Rules: all writes go through migrations; foreign keys + `utf8mb4`; PII minimized and encrypted
at rest where required (GDPR, §8); least-privilege DB users per service. Local dev runs MySQL
via Docker Compose; CI spins up a throwaway MySQL service for integration tests.

## 12. Multiplayer server architecture (required)

A dedicated, horizontally scalable server provides all online play:

- **Gateway / WebSocket layer** — authenticates the JWT, terminates the realtime connection,
  routes players to lobbies/rooms. Stateless; scales behind a load balancer.
- **Game/room workers** — run the **authoritative deterministic engine** per match; receive
  inputs, advance the simulation, send state deltas; reconcile client prediction.
- **Matchmaking service** — ELO/MMR queues (Ranked/Casual/Custom/Tournament), backed by Redis.
- **Persistence layer** — writes match results, MMR deltas, replays, achievements to **MySQL**;
  reads/writes ephemeral state (presence, queues, live leaderboards) in **Redis**.
- **Anti-cheat** — server-side input validation, rate limiting, impossible-state detection, and
  post-match **replay re-simulation** as an audit trail (§8).
- **Spectator** — read-only subscription to a room's state stream.

Non-functional targets: tick-accurate authoritative sim, reconnect/resume, graceful deploys,
autoscaling of room workers, and the same engine version pinned across client/server/replay so
results reproduce byte-for-byte. Everything containerized (Docker) and orchestrated via Compose
locally / IaC in the cloud (§9).

---

*This document evolves with the project. Each phase updates the relevant sections and ships
through `feature/* → development → testing → main`.*
