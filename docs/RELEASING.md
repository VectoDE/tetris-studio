# Releasing

Releases are automated from `main` and follow Semantic Versioning.

## Versioning

- `MAJOR`: incompatible changes (protocol, save format, public API).
- `MINOR`: new features, backwards compatible.
- `PATCH`: bug and security fixes.

Conventional Commits decide the bump: `feat:` -> minor, `fix:` -> patch,
`!` or `BREAKING CHANGE:` -> major. While the version is `0.x`, minor bumps
may still contain breaking changes; the first stable release will be `1.0.0`.

## Cutting a release

1. Make sure `main` is green in CI and `CHANGELOG.md` has an entry under
   `[Unreleased]`.
2. Move the `[Unreleased]` notes into a new `## [X.Y.Z] - YYYY-MM-DD` section
   and bump `version` in `package.json` (and the Tauri config) in the same
   pull request.
3. After merging, tag the merge commit on `main`: `git tag vX.Y.Z` and push
   the tag. The release workflow verifies the tag points at `main`, builds
   the web app and desktop artifacts, generates a CycloneDX SBOM, and
   publishes the GitHub Release with generated notes (categories in
   `.github/release.yml`), checksums and the SBOM.
4. To re-run or backfill the assets of an existing tag (for example after a
   failed or incomplete run), start the workflow manually:
   `gh workflow run release.yml --ref main -f tag=vX.Y.Z`. The build still
   uses the tag's commit, and existing assets are replaced (`--clobber`).
   Store publishing runs only on tag pushes, never on a manual dispatch.
5. Store publishing stays disabled until the owner configures the
   `store-publish` environment and store secrets (see `docs/PUBLISHING.md`).

Never move or delete a published tag; ship a new patch release instead.
