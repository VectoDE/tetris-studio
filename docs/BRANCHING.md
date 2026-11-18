# Branching and release flow

`main` is the only long-lived branch. Everything else is a short-lived topic
branch that ends in a pull request into `main`.

```
feature/* | fix/* | ci/*  ──PR──▶  main  ──tag vX.Y.Z──▶  release.yml
                       CI gate              (web build, GitHub release,
                                             gated launcher/store jobs)
```

The former `development` and `testing` branches and the `promote-testing.yml`
auto-promotion workflow were retired: their content was merged into `main`
(see the consolidation pull request), and auto-merging into production
without review is no longer possible.

## Day-to-day workflow

1. Branch off `main`: `git switch -c feature/<short-name> main`.
2. Open a pull request into `main`. `ci.yml` runs lint, typecheck, tests, build,
   the server typecheck, `npm audit` and the workflow/Dockerfile linters
   (actionlint, zizmor, hadolint) on GitHub-hosted runners.
3. Merge after review once all checks are green.

## Releases

1. Make sure `main` is green.
2. Create a signed tag on a commit of `main`: `git tag -s v1.2.3 -m "v1.2.3"`
   and push it.
3. `release.yml` checks that the tag points at `main`, builds the web bundle on
   a GitHub-hosted runner, publishes a GitHub release with the bundle and its
   SHA-256 sum and, once enabled, builds the launcher and runs the store jobs.

## Required repository settings (owner)

1. **Ruleset / branch protection on `main`:** pull request required, at least
   one approval, required checks `CI / Lint, typecheck, test, build (web)`,
   `CI / Typecheck (multiplayer server)`, `CI / Dependency audit` and
   `CI / Lint workflows and Dockerfile (actionlint, zizmor, hadolint)`,
   `CI / Docker image build and start (smoke test)`, no
   force pushes, no deletions.
2. **Tag protection** for `v*` so only maintainers can create release tags.
3. **Environment `store-publish`** with required reviewers before enabling any
   store upload.
4. **Actions:** keep the default `GITHUB_TOKEN` permission at read-only; the
   workflows request write access per job only where needed.

See [`../ROADMAP.md`](../ROADMAP.md) for the product plan and
[`PUBLISHING.md`](PUBLISHING.md) for launcher and store setup.
