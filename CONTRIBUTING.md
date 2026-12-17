# Contributing

Thanks for helping improve Tetris Studio.

## Workflow

1. Open or pick an issue with acceptance criteria before starting larger work.
2. Branch from `main` (the only long-lived branch, see `docs/BRANCHING.md`).
3. Use Conventional Commits (`feat:`, `fix:`, `docs:`, `chore(deps):`, ...). The
   commit type decides the next semantic version (see `docs/RELEASING.md`).
4. Add or update tests for every behaviour change.
5. Open a pull request with plan, result and test evidence; link the issue
   with `Fixes #<number>`.

## Local checks

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
```

Server code lives in `server/` and has its own checks in CI. Never commit
secrets: `.env` files, keys and tokens stay out of the repository
(`.env.example` documents the variables with empty values).

## Code of conduct and security

Be kind: see [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md). Report
vulnerabilities privately as described in [SECURITY.md](./SECURITY.md),
never in a public issue.
