# Publishing & Store Integration

This document lists everything required to publish Tetris Studio to the desktop
stores. All publish jobs live in `.github/workflows/release.yml` and stay
**disabled** until the matching repository variable + secrets are configured, so
nothing uploads accidentally.

The actual store uploads are the only parts that are gated on the owner. The
code, packaging configs, achievement mappings and CI jobs are complete and run
on a single switch.

## Multiplayer gateway endpoint (CSP)

Set the repository variable `GATEWAY_URL` to the public `wss://` address of the
multiplayer gateway (for example `wss://play.example.com`). The release build
adds its origin to the Content-Security-Policy `connect-src` of the web bundle
(`vite.config.ts`) and of the Tauri window (`scripts/gateway-origin.mjs --tauri`
is passed to `tauri build --config`). Without it, both builds only allow
`'self'`, so the clients cannot open a multiplayer connection. Only `wss://` is
accepted (`ws://` for localhost during development).

The account pages call the HTTP API of the same server; its `https://` origin
is derived from `GATEWAY_URL` and also added to `connect-src`. Set the
optional repository variable `API_URL` (https) when the API runs elsewhere,
and `BASE_PATH` (e.g. `/game/`) when the web build is served below a path.
The host of the web build must serve `index.html` for every path below
`/account/` (SPA fallback, see the main README). Both CSPs allow
`https://challenges.cloudflare.com` in `script-src` and `frame-src` for the
Turnstile widget, nothing else.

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

Config: `publishing/epic/buildpatchtool.json`. The upload step is **not
implemented yet**: the `epic-publish` job fails on purpose instead of reporting
a fake success.

## Code signing (required before any store accepts a build)

- Windows: `WINDOWS_CERT_PFX` (base64) + `WINDOWS_CERT_PASSWORD`.
- macOS: `APPLE_CERTIFICATE` (base64 .p12) + `APPLE_CERTIFICATE_PASSWORD`,
  `APPLE_ID`, `APPLE_PASSWORD` (app-specific), `APPLE_TEAM_ID` for notarization.

## Desktop auto-update (disabled)

The launcher currently ships **without** the Tauri updater. The previous
configuration pointed at a third-party host and carried a placeholder public
key, so shipped clients would have polled infrastructure we do not control.
To turn it back on, the owner has to:

1. Pick an update host we control (e.g. GitHub Releases `latest.json` or a
   Cloudflare R2 bucket behind our own domain).
2. Generate the updater key pair locally with `tauri signer generate`, store the
   private key and its password as the secrets `TAURI_SIGNING_PRIVATE_KEY` /
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, and commit only the public key.
3. Re-add `tauri-plugin-updater`, the `updater:default` capability and a
   `plugins.updater` block with that endpoint and public key, and let the
   release job generate the feed with `scripts/generate-update-feed.mjs`
   (it refuses non-https URLs and unsigned artifacts).

## Releases

Releases are cut from `main` only, by pushing a signed tag `vX.Y.Z` that points
at a commit on `main`. `release.yml` verifies that, builds the web bundle and,
when enabled, the launcher and store jobs. There are no promotion branches.

### Signed releases (build provenance)

Status: prepared, active once the repository is public.

- The `provenance` job in `release.yml` signs the web bundle
  (`tetris-studio-web.tar.gz`) and the CycloneDX SBOM (`sbom.cdx.json`) with
  `actions/attest-build-provenance`: a keyless Sigstore signature over SLSA
  build provenance (which workflow, commit and tag built it). Check a
  download with
  `gh attestation verify tetris-studio-web.tar.gz -R VectoDE/tetris-studio`
  or `gh attestation verify sbom.cdx.json -R VectoDE/tetris-studio`.
- Artifact attestations are free for public repositories only. For private
  repositories GitHub requires GitHub Enterprise Cloud
  ([attest-build-provenance README](https://github.com/actions/attest-build-provenance)).
  The job is skipped while the repository is private and starts working by
  itself with the first release after publication; nothing else to change.
- Not used meanwhile: Sigstore `cosign sign-blob` (keyless) would be free in a
  private repository too, but writes every signature with its certificate to
  the public Rekor transparency log. The certificate names the repository,
  workflow, tag and commit, so the private repository would be disclosed.
  That is a decision for the owner, not a default.
- Until then every release carries `tetris-studio-web.tar.gz.sha256` (integrity
  against transfer errors, not a signature: it comes from the same release).
- Launcher installers are not attested yet; they need code signing first
  (see "Code signing").

## Web / PWA

The web build (`npm run build`) is a static bundle that is installable as a
PWA with offline support. It carries a strict Content-Security-Policy via
`<meta>`; the host should additionally send `Content-Security-Policy`
(including `frame-ancestors 'none'`), `Strict-Transport-Security` and
`X-Content-Type-Options: nosniff` as HTTP headers.
