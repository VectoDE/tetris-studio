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

## Account pages

The client has pages for the account API of the multiplayer server
(`server/README.md`): sign in, create an account, forgot password, new
password and confirm e-mail, under `/account/login`, `/account/register`,
`/account/forgot`, `/account/reset` and `/account/verify`. The main menu
links to them (**Account**). Texts are German or English, picked from the
browser languages (English otherwise).

- **Server address:** taken from `GATEWAY_URL` at build time
  (`wss://play.example.com` becomes `https://play.example.com`; `ws://` is
  accepted for localhost only). Set `API_URL` (https) when the HTTP API runs
  elsewhere. Both origins go into the CSP `connect-src`. Without either, the
  pages say that accounts are not available in this build.
- **Server side:** the web client's origin must be on the server's
  `ALLOWED_ORIGINS` (CORS), and `ACCOUNT_LINK_BASE` must be the client's
  public URL, so the e-mail links open these pages.
- **Hosting (SPA fallback):** the web host must answer every path below
  `/account/` with `index.html` (status 200), otherwise the links from the
  e-mails end in a 404. Examples: nginx `try_files $uri $uri/ /index.html;`,
  Caddy `try_files {path} /index.html`, Cloudflare Pages / Netlify a rewrite
  `/account/*  /index.html  200`. `vite dev` and `vite preview` do this
  already, and the installed PWA serves the cached `index.html` for these
  paths (`navigateFallback`).
- **Sub-path hosting:** the build uses absolute asset paths. To serve it
  below a path, build with `BASE_PATH=/game/` and set
  `ACCOUNT_LINK_BASE=https://host/game` on the server.
- **Tokens:** the session token is kept in `sessionStorage` (gone with the
  tab), the device token of the login limits in `localStorage`. Links carry
  their one-time token in the URL fragment; the page removes it from the
  address bar before anything else, and `<meta name="referrer"
  content="no-referrer">` keeps it out of `Referer` headers.
- **Human check:** when the server asks for it on a throttled login
  (`challenge: "required"` with a site key), the page loads Cloudflare
  Turnstile on demand and sends the login again with its token. The CSP
  allows `https://challenges.cloudflare.com` in `script-src` and `frame-src`
  only.
- **Accessibility:** visible labels, `autocomplete` hints, errors announced
  in live regions and tied to their fields, focus on the heading after
  navigation and on the first error after a failed submit, keyboard only,
  `prefers-reduced-motion` respected. Checked with axe (WCAG 2.2 A/AA) in CI.
- **Tests:** unit tests in `src/account/*.test.ts`; end-to-end tests in
  `e2e/` (Playwright, axe) run in CI only (`.github/workflows/e2e.yml`)
  against the gateway image and MySQL. Locally, with a gateway on
  `ws://127.0.0.1:8080` that allows `http://127.0.0.1:4173`:
  `GATEWAY_URL=ws://127.0.0.1:8080 npm run build && npx playwright install chromium && npx playwright test`
  (`E2E_GATEWAY_CONTAINER` names the gateway's Docker container).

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

## Contributing, security, changelog

- [CONTRIBUTING.md](./CONTRIBUTING.md) — workflow, Conventional Commits, local checks
- [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)
- [SECURITY.md](./SECURITY.md) — report vulnerabilities privately
- [CHANGELOG.md](./CHANGELOG.md) and [docs/RELEASING.md](./docs/RELEASING.md) — SemVer releases from `main` tags
- [SUPPORT.md](./SUPPORT.md)
