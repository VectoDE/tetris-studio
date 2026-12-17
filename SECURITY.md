# Security Policy

## Supported versions

Only the latest release on `main` receives security fixes. There are no
long-lived release branches.

## Reporting a vulnerability

Please do not open a public issue for security problems. Use GitHub's
private vulnerability reporting for this repository
(Security tab -> "Report a vulnerability"). If that is unavailable, contact
the maintainer @VectoDE privately via GitHub.

You can expect an acknowledgement within a few days. Please include steps
to reproduce, the affected version or commit, and the impact you observed.

## Scope notes

- The multiplayer gateway is server-authoritative; client-reported scores
  and clears are not trusted.
- Secrets (SMTP, Turnstile, store credentials, signing keys) are provided
  via environment/CI secrets only and must never be committed.
- Dependency and container findings are tracked in GitHub issues with
  expiry dates for accepted upstream findings.
