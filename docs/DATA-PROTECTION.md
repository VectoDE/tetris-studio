# Data protection: what the server stores and for how long

This page is the technical basis for the privacy notice. It describes the
current code (multiplayer server, `src/server`, `server/`). It is not legal
advice. Before going live, have the privacy notice and the processing
records checked by someone qualified (data protection officer or lawyer).

## Accounts and sign-in

| Data | Where | Purpose | Deleted |
| --- | --- | --- | --- |
| E-mail address (normalised: NFKC, lower case) | `accounts.email` | Sign-in, confirmation and reset e-mails | With the account. Unconfirmed accounts are deleted 24 hours after registration, checked every 10 minutes. |
| Username (public display name) | `accounts.username`, `profiles.display_name` | Shown in matches and leaderboards | With the account |
| Password hash (scrypt, never the password) | `accounts.password_hash` | Sign-in | With the account. Replaced on reset |
| Registration and confirmation time | `accounts.created_at`, `accounts.email_verified_at` | Deleting unconfirmed accounts, proof of confirmation | With the account |
| Language of the account e-mails (`en` or `de`) | `accounts.locale` | Sending account e-mails in the user's language; taken from the client's choice or the browser's `Accept-Language` at registration | With the account |
| Device-token generation (a counter) | `accounts.device_generation` | "Sign out everywhere", invalidating device tokens after a reset | With the account |
| Session: SHA-256 of the bearer token, account, created and expiry time | `sessions` | Staying signed in | After 7 days at the latest (purged hourly), on sign-out, on reset |
| One-time token: SHA-256 of the token, account, purpose (`verify`/`reset`), created and expiry time | `account_tokens` | Confirmation link (24 h) and reset link (30 min) | On use, when a newer token of the same purpose is issued, after expiry (purged every 10 minutes), with the account |

The plain tokens (session, confirmation, reset) are never stored. The links
carry the token in the URL fragment (`#token=…`), which browsers do not send
to the web server, so it does not end up in access logs or `Referer` headers.

## E-mails

Registration, a second registration with a known address and a reset request
send an e-mail through the SMTP server configured by the operator
(`SMTP_HOST`). That provider processes the recipient address and the content
of the e-mail (for a reset: the link). It is a processor in the sense of
Art. 28 GDPR, so a data processing agreement is needed. The server itself
keeps no copy of sent e-mails.

## Short-lived, in memory only (not in the database)

| Data | Purpose | Kept |
| --- | --- | --- |
| Client IP address (IPv6 grouped per /64) | Rate limits on sign-in, registration, reset, telemetry, WebSocket connections | In the gateway's memory. An entry counts for its window (at most 1 hour) and is dropped after that when the table needs room, at the latest on restart |
| Normalised e-mail address of sign-in and reset attempts | Per-account sign-in limits, reset and e-mail limits per address | Same as above (no attempt for 1 hour: eligible for removal; tables are bounded, e.g. 50,000 accounts) |
| Client IP address passed to Cloudflare Turnstile (`remoteip`) | Human check on throttled sign-ins, only when Turnstile is configured | Sent to Cloudflare per check; nothing stored by the gateway |

Error logs contain no tokens, passwords or e-mail bodies (checked in CI for
the confirmation links).

## Other data

| Data | Where | Deleted |
| --- | --- | --- |
| Telemetry events (allow-listed event names, payload with fixed fields only, no free text beyond the documented bounds) | `telemetry` | After 90 days (purged hourly) |
| Matches, replays, rankings, cloud save, profile (level, XP, optional country and avatar) | `matches`, `match_players`, `replays`, `rankings`, `saves`, `profiles` | With the account (`ON DELETE CASCADE`); matches keep the other players' data |

## Open points

- A self-service account deletion route does not exist yet. Until it does,
  a deletion request (Art. 17 GDPR) has to be handled by the operator in the
  database (`DELETE FROM accounts WHERE id = ?` removes the dependent data
  by cascade).
- The privacy notice text for players (website and app) still has to be
  written from this page.
