# Publishing & Store Integration

This document lists everything required to publish Tetris Studio to the desktop
stores. All publish jobs live in `.github/workflows/release.yml` and stay
**disabled** until the matching repository variable + secrets are configured, so
nothing uploads accidentally.

The actual store uploads are the only parts that are gated on the owner. The
code, packaging configs, achievement mappings and CI jobs are complete and run
on a single switch.

## Achievements (single source of truth)

Internal achievement codes are defined in `src/progression/achievements.ts`.
Their per-store ids are mapped in `src/platform/storeAchievements.ts`, and a unit
test enforces that **every** achievement is mapped for **every** store. When you
add an achievement, add its Steam/Microsoft/Epic ids there or CI fails.

| Store     | Id scheme                          | Dashboard step                                  |
| --------- | ---------------------------------- | ----------------------------------------------- |
| Steam     | API name (`ACH_*`)                 | Steamworks → Stats & Achievements               |
| Microsoft | numeric id                         | Partner Center → Xbox services → Achievements   |
| Epic      | achievement (stat) name            | Epic Dev Portal → Achievements                  |

`publishing/steam/achievements.json` mirrors the Steam side for reference.

## Steam

Enable with repo variable `ENABLE_STORE_PUBLISH=true` and `STORE_STEAM=true`.

Secrets / variables:

- `STEAM_APP_ID` (var), `STEAM_DEPOT_ID` (var)
- `STEAM_USERNAME` (secret)
- `STEAM_CONFIG_VDF` (secret) — base64 of a `config.vdf` from a `steamcmd` login
  that already passed Steam Guard (lets CI log in without an interactive 2FA).

Configs: `publishing/steam/app_build.vdf`, `publishing/steam/depot_build.vdf`.
CI runs `steamcmd +login … +run_app_build …`.

## Microsoft Store (MSIX)

Enable with `ENABLE_STORE_PUBLISH=true` and `STORE_MICROSOFT=true`.

Secrets / variables:

- `MSSTORE_IDENTITY_NAME` (var), `MSSTORE_PUBLISHER` (var)
- `MSSTORE_SELLER_ID`, `MSSTORE_CLIENT_ID`, `MSSTORE_CLIENT_SECRET`,
  `MSSTORE_TENANT_ID` (secrets) — Partner Center submission API credentials.

Config: `publishing/microsoft/Package.appxmanifest`. CI builds the MSIX from the
Tauri Windows bundle and submits via the Microsoft Store submission API
(`msstore` CLI).

## Epic Games Store

Enable with `ENABLE_STORE_PUBLISH=true` and `STORE_EPIC=true`.

Secrets / variables:

- `EPIC_ORG_ID`, `EPIC_PRODUCT_ID`, `EPIC_ARTIFACT_ID` (vars)
- `EPIC_BPT_CLIENT_ID`, `EPIC_BPT_CLIENT_SECRET` (secrets)

Config: `publishing/epic/buildpatchtool.json`. CI uploads with Epic
BuildPatchTool.

## Code signing (required before any store accepts a build)

- Windows: `WINDOWS_CERT_PFX` (base64) + `WINDOWS_CERT_PASSWORD`.
- macOS: `APPLE_CERTIFICATE` (base64 .p12) + `APPLE_CERTIFICATE_PASSWORD`,
  `APPLE_ID`, `APPLE_PASSWORD` (app-specific), `APPLE_TEAM_ID` for notarization.
- Auto-update signing: `TAURI_SIGNING_PRIVATE_KEY` +
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (generate with `tauri signer generate`),
  then put the public key into `src-tauri/tauri.conf.json` → `plugins.updater.pubkey`.

## Web / PWA

The web build (`npm run build`) is already published from `main` to
https://dist-mpqyooff.devinapps.com and is installable as a PWA with offline
support — no extra credentials needed.
