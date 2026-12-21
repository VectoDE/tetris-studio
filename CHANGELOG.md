# Changelog

All notable changes to Tetris Studio are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). Release notes for
each tag are generated from merged pull requests (see `.github/release.yml`
and `docs/RELEASING.md`).

## [Unreleased]

### Removed

- Orphaned temporary workflow entries "Lock refresh (temporary)" and
  "Cargo.lock update (temporary)". The workflow files were already gone from
  `main`; their historical runs (18/19 Nov 2026, all successful) were deleted
  so `actions/workflows` matches the repository again. Cargo lockfile updates
  are covered by Dependabot for `src-tauri` (issue #46).

### Security

- Rust dependencies: `url` 2.5.9 (RUSTSEC-2026-0592), `form_urlencoded`
  1.2.3 and `cookie` 0.18.4 (RUSTSEC-2026-0594) in `src-tauri/Cargo.lock`.
- Gateway image: current `node:24-slim` digest plus Debian security
  upgrades in the runtime stage; MySQL compose image moved to the current
  `mysql:8.4` digest and the Trivy compose ignore list re-audited with a
  new expiry (issue #17).

### Added

- Repository governance for the public repository: contributing guide, code
  of conduct, security policy, issue and pull request templates, release
  notes categories. CodeQL and OpenSSF Scorecard workflows are still pending:
  they cannot be written through the current GitHub App integration (no
  `workflows` permission for this repository), see #32 and #37.

## [0.1.0]

### Added

- Deterministic singleplayer engine (7-bag, SRS wall kicks, hold, ghost,
  lock delay, T-spin scoring), Marathon/Sprint/Ultra modes, themes, gamepad.
- Multiplayer gateway with server-authoritative simulation, accounts with
  e-mail confirmation and password reset, replays, ranking, progression.
- PWA and Tauri desktop launcher, store integration scaffolding, telemetry
  and monitoring stack.
