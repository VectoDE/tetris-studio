# Changelog

All notable changes to Tetris Studio are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). Release notes for
each tag are generated from merged pull requests (see `.github/release.yml`
and `docs/RELEASING.md`).

## [Unreleased]

### Added

- Repository governance for the planned public repository: contributing guide,
  code of conduct, security policy, issue and pull request templates, release
  notes categories. CodeQL and OpenSSF Scorecard workflows are still pending:
  they need the repository to be public and cannot be written through the
  current GitHub App integration (no `workflows` permission), see #32.

## [0.1.0]

### Added

- Deterministic singleplayer engine (7-bag, SRS wall kicks, hold, ghost,
  lock delay, T-spin scoring), Marathon/Sprint/Ultra modes, themes, gamepad.
- Multiplayer gateway with server-authoritative simulation, accounts with
  e-mail confirmation and password reset, replays, ranking, progression.
- PWA and Tauri desktop launcher, store integration scaffolding, telemetry
  and monitoring stack.
