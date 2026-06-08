# Branching, promotion & release flow

This repo uses a strict, gated promotion pipeline. Code only reaches production by
**earning its way up** one stage at a time — never by a direct push.

```
feature/*  ──PR──▶  development  ──PR──▶  testing  ──auto──▶  main
   you           CI gate        CI gate     full suite      prod
                                            green ⇒ auto-PR    │
                                                               ▼
                                                        release pipeline
                                                     (release.yml on main:
                                                      web + later launcher/stores)
```

`release` is a **pipeline stage** that runs on `main` (via `release.yml`), not a branch.

## The three long-lived branches

| Branch | Role | How code arrives |
| --- | --- | --- |
| `development` | Integration branch for ongoing work | PR from a `feature/*` branch, CI green |
| `testing` | Pre-production; **everything** is tested here | PR from `development`, full suite green |
| `main` | **Live / production** | Auto-promotion PR from `testing` when green |

> History note: direct pushes to `main` were used **only** to seed the empty repo and to apply
> the CI hotfix that made the workflow files parseable. From now on, all three branches move
> exclusively through the flow above.

## Day-to-day workflow

1. Branch off `development`: `git checkout -b feature/<short-name> development`.
2. Open a PR into `development`. CI (`ci.yml`) runs lint + typecheck + tests + build.
3. When `development` is ready for a release candidate, open a PR `development → testing`.
4. On push to `testing`, `promote-testing.yml` runs the **full suite**; if green it opens (or
   updates) a `testing → main` PR and enables auto-merge — a green test run promotes to
   production with no manual step.
5. On push to `main`, `release.yml` builds and publishes the web artifact (and, once enabled,
   the desktop launcher installers + store submissions + auto-update feed).

## Required repository settings (maintainer / owner)

These cannot be set by the automation — the repo **owner** must configure them once:

1. **Enable GitHub Actions.** Settings → Actions → General → *Allow all actions and reusable
   workflows*. (If Actions runs fail instantly with `startup_failure`/`BuildFailed`, this is the
   cause — also check billing/spending-limit and account email verification.)
2. **Branch protection on `main`:**
   - Require a pull request before merging.
   - Require status check **`CI / verify`** to pass.
   - Require branches to be up to date before merging.
   - Do **not** allow direct pushes / force-pushes.
3. **Branch protection on `testing`:** require the **`CI / verify`** check (the promotion job
   needs a green suite before it opens the PR to `main`).
4. **Allow auto-merge** (Settings → General → Pull Requests) so `promote-testing.yml` can
   auto-merge the promotion PR once checks pass.

## CI/CD workflows

- `.github/workflows/ci.yml` — test gate on every PR and on pushes to
  `main`/`testing`/`development`.
- `.github/workflows/promote-testing.yml` — on push to `testing`: full suite → auto-PR +
  auto-merge to `main`.
- `.github/workflows/release.yml` — on push to `main`: web build/publish now; gated
  `desktop-launcher` and `store-publish` jobs switch on via repo variables
  (`ENABLE_DESKTOP_BUILDS`, `ENABLE_STORE_PUBLISH`) once signing/store secrets exist.

See [`../ROADMAP.md`](../ROADMAP.md) for the full product plan, the MySQL persistence schema
(§11), and the multiplayer server architecture (§12).
