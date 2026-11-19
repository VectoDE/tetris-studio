# Tetris Studio — Multiplayer Server

Authoritative WebSocket gateway + MySQL persistence for online versus play.

## Architecture

- **Gateway** (`../src/net/gateway.ts`): transport-agnostic routing — connections,
  matchmaking, authoritative match rooms, garbage routing, win detection. Fully
  unit-tested in the root test suite (no network required).
- **Match room** (`../src/net/match.ts`): shared piece seed for fairness + a
  separate deterministic stream for garbage holes, so a whole match is
  reproducible from `seed` + the input log (basis for replays & anti-cheat).
- **Protocol** (`../src/net/protocol.ts`): versioned JSON message schema with
  strict validation of untrusted client input.
- **Persistence** (`../src/server/db.ts` + `src/mysqlDatabase.ts`): a `Database`
  interface with an in-memory impl (tests/dev) and a MySQL 8 impl (production).
- **Runtime** (`src/index.ts`): adapts `ws` sockets to the gateway and exposes
  `/health`.

## Security model

- **Sessions:** `POST /auth/login` returns a random 256-bit bearer token; only its
  SHA-256 hash is stored (`sessions` table, 7-day expiry, a fresh token per
  login). At most 10 sessions per account (the oldest are revoked).
  `POST /auth/logout` revokes the current session, `POST /auth/logout-all`
  every session of the account; both also close the affected WebSocket
  connections. A socket is closed as soon as its session expires, and expired
  sessions are purged from the database every hour.
- **E-mail confirmation and password reset** (`src/server/accountTokens.ts`,
  `src/server/accountMail.ts`):
  - `POST /auth/register` always answers `202 { ok: true }`. A new address
    gets an unconfirmed account and a link `<ACCOUNT_LINK_BASE>/account/verify#token=…`
    (24 h). A known address (confirmed or not) gets no new link, only a hint
    to reset the password, so a stranger cannot make the owner confirm the
    stranger's password. The e-mail work runs after the answer, so new and
    known addresses look the same, also in timing.
  - `POST /auth/login` with the right password but an unconfirmed address:
    `403 { reason: "email_unverified" }`, no session. Only someone who knows
    the password learns this.
  - `POST /auth/verify { token }`: `200`, or `400 { reason: "invalid_token" }`.
  - `POST /auth/reset-request { email }`: always `202` (lookup and e-mail
    after the answer); link `…/account/reset#token=…`, valid 30 min. Limits:
    10 per hour and network, 3 per hour and address (counted for unknown
    addresses too), `429` beyond.
  - `POST /auth/reset { token, password }`: `204`. Sets the password, raises
    the device-token generation, revokes every session (and closes the
    sockets) and confirms the address. A too short password is refused
    (`422`) before the link is used up.
  - Tokens: 32 random bytes; only the SHA-256 is stored (`account_tokens`),
    one active token per account and purpose, deleted on use (single use,
    also under concurrency). The token sits in the URL fragment, which
    browsers never send to a server (no access logs, no `Referer`).
  - Unconfirmed accounts are deleted 24 h after registration (checked every
    10 min), which frees the address and the username.
  - At most 5 account e-mails per address and hour; more are dropped
    silently (no mail bombing via registration or reset).
  - The web client has pages for every link (`/account/verify`,
    `/account/reset`, `/account/forgot`, plus `/account/login` and
    `/account/register`); see "Account pages" in the main README. The page
    reads the token from the fragment, removes it from the address bar at
    once (`history.replaceState`) and sends no `Referer`.
- **CORS** (`src/server/cors.ts`): the web client calls the API from its
  own origin, so the HTTP API answers cross-origin requests, but only for
  origins on `ALLOWED_ORIGINS` (the same list as for WebSockets):
  - Allowed origin: `Access-Control-Allow-Origin` with exactly that origin
    (never `*`; `null` is never allowed), `Vary: Origin`, and
    `Access-Control-Expose-Headers: retry-after` so the client can say when
    to retry.
  - Preflight (`OPTIONS`): `204` with `Access-Control-Allow-Methods: GET, POST`,
    `Access-Control-Allow-Headers: content-type, authorization` and
    `Access-Control-Max-Age: 600`. A preflight asking for another method or
    header gets no CORS headers, so the browser stops the request.
  - No `Access-Control-Allow-Credentials`: sessions are bearer tokens in the
    `authorization` header, never cookies.
  - Unknown origins get no CORS headers at all (only `Vary: Origin`).
    Clients without `Origin` (desktop launcher, curl) are not affected.
  - Preflights count against a limit of 120 per minute and IPv4 address /
    IPv6 /64 (`429` with `retry-after` beyond).
  - Production: add the HTTPS origin of the web client, e.g.
    `ALLOWED_ORIGINS=https://play.example.com,tauri://localhost,http://tauri.localhost,https://tauri.localhost`.
- **Authorisation:** every account-bound route (`/save`, `POST /replay`, the
  WebSocket `hello`) derives the account id from the token. Account ids in URLs
  or bodies are never trusted.
- **Abuse limits:** per-IP limits on login/registration (IPv6 counted per /64
  network), failed logins back off exponentially per (e-mail, client network)
  so nobody can lock out the owner from elsewhere, plus per-account limits
  (constants in `src/server/loginGuard.ts`, `LOGIN_LIMITS`):
  - After a successful login the server returns a `deviceToken` (HMAC-SHA256
    over account, e-mail, device-token generation, nonce and expiry, 90 days,
    secret `DEVICE_TOKEN_SECRET`). Only such a token makes a device "known";
    the IP address or a client-chosen ID never does. The token is checked
    against the account stored now: "sign out everywhere" and a password
    change raise the generation (all device tokens of the account stop
    counting), and a token of a deleted account never fits a new account with
    the same e-mail (different account id).
  - Unknown devices: every failure counts, also while throttled. From 10
    failures in 15 min the account is throttled. Without a challenge, password
    checks of unknown devices then run one at a time per account with a pause
    of 1 s doubling up to 30 s, at most 8 waiting, and above 100 failures per
    hour they get `429`. With a challenge (`verifyChallenge`, e.g. Turnstile)
    they must solve it instead (`429` with `challenge: "required"` and the
    widget's `siteKey`), and the hourly cap does not apply. In production the
    challenge is Cloudflare Turnstile (`TURNSTILE_SECRET_KEY`,
    `TURNSTILE_SITE_KEY`, widget action `login`), checked server-side via
    Siteverify; any error there counts as not solved.
  - Known devices skip the throttle and the queue and have their own budget
    of 50 failures per hour, so a stranger cannot lock the owner out of a
    device the owner has already signed in on.
  - Limit of this protection: an owner on a new device (no device token, or
    `DEVICE_TOKEN_SECRET` unset and the server restarted) is an unknown
    device. With Turnstile configured, the owner solves the challenge and
    gets in. Without it, a stranger who produces more than 100 failures per
    hour blocks all unknown devices of that account, the owner's new device
    included, for up to an hour. The server therefore warns at start-up in
    production when `TURNSTILE_SECRET_KEY` is missing.
  - Each attempt is booked before the password check (taken back on
    success), so parallel requests cannot slip through.
  Each attempt is reserved before the password check, so parallel requests
  cannot slip through; per-account limits on saves
  and replays, per-route body limits, WebSocket `maxPayload`, origin allowlist,
  per-IP connection cap, message rate limit and heartbeat. Password hashing
  runs at most 4 at a time with a queue of 32; beyond that the API answers
  `503` (`retry-after: 1`). Logins with an old (cheaper) hash format cost the
  same time as all others, and every verify takes exactly one queue slot, so
  neither timing nor `503` behaviour reveals whether an account exists.
  Logout during a pending WebSocket `hello` is caught via a revocation epoch.
- **Replays (`POST /replay`):** one replay per match and account (`409`
  otherwise, also enforced by a unique key). The submitted inputs must match
  the digest of the inputs the gateway applied during the match. Only then is
  the replay re-simulated: in chunks that yield to the event loop, with a
  200 ms compute budget, at most 2 at a time and 8 queued (`503` beyond that).
- **Ranked ELO:** a ranked result changes ratings only if the match lasted at
  least 30 s, both players applied at least 20 inputs and the two accounts had
  fewer than 3 rated games against each other in the last 24 h. Ranked
  matchmaking pairs the same two accounts at most 3 times per hour. Both
  players' ratings are updated in one transaction.
- **Multiplayer integrity:** the gateway simulates each player's input stream
  itself and derives clears, garbage and top-outs; client-reported clears are
  ignored. One connection per account, so nobody can queue against themselves.
- **Metrics:** `/metrics` is served on a separate port (`METRICS_PORT`, default
  9464, bound to `METRICS_HOST`, default `127.0.0.1`); never publish it.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | HTTP + WebSocket port |
| `DATABASE_URL` | unset (in-memory) | `mysql://user:pass@host:3306/tetris`; required when `NODE_ENV=production` |
| `ALLOWED_ORIGINS` | development: localhost dev server + Tauri origins; production: Tauri origins only, with a start-up warning | Comma-separated browser origins allowed to open a WebSocket and to call the HTTP API cross-origin (CORS, see "Security model"). Must contain the origin of the web client. |
| `DEVICE_TOKEN_SECRET` | random per process | Secret (at least 32 characters) for device tokens of the login limits. Without it devices count as unknown again after every restart. Keep it in the secret store, never in the repository. |
| `SMTP_HOST` | unset (development: e-mails go to the log) | SMTP server for the account e-mails. Required with `NODE_ENV=production`; without it the gateway does not start. |
| `SMTP_PORT` / `SMTP_SECURE` | `587` / `true` on port 465 | 587: STARTTLS is required; 465: implicit TLS. Certificates are always checked, TLS 1.2 minimum. |
| `SMTP_USER` / `SMTP_PASS` | unset | SMTP login, both or neither. Secret store only. |
| `MAIL_FROM` | unset | Sender, `Name <address>` or `address`. Required with SMTP. |
| `ACCOUNT_LINK_BASE` | `http://localhost:5173` outside production (the Vite dev server) | Public URL of the web client, e.g. `https://play.example.com`; the e-mails link to `<base>/account/verify`, `/account/reset` and `/account/forgot`. `https` and required in production (no default there, so a wrong host can never end up in e-mails), no query or fragment; a path prefix such as `https://example.com/tetris` is allowed. |
| `TURNSTILE_SECRET_KEY` | unset (no challenge) | Cloudflare Turnstile secret key for the human check on throttled logins (free plan is enough). Server-side only, keep it in the secret store. Without it the server warns in production, see "Abuse limits". |
| `TURNSTILE_SITE_KEY` | unset | Public Turnstile site key. The server returns it with `challenge: "required"` so the client can render the widget (action `login`). |
| `TURNSTILE_EXPECTED_HOSTNAME` | unset (not checked) | Optional: only accept Turnstile tokens issued for this hostname. |
| `TRUST_PROXY` | unset (`0`); `1` in `docker-compose.yml`, which publishes the gateway on 127.0.0.1 behind a host proxy | Number of reverse-proxy hops in front of the gateway that append to `X-Forwarded-For`. `0`: the header is ignored and the socket address is used. `1`: one proxy (nginx, Caddy, a load balancer); the rightmost entry is the client. `2`: e.g. CDN in front of a load balancer; the second entry from the right is the client. Set it exactly to the number of proxies you run: too high lets clients spoof their address via the header, too low makes all clients share the proxy's address. |
| `MAX_CONNECTIONS` / `MAX_CONNECTIONS_PER_IP` | `2000` / `8` | WebSocket connection caps |
| `METRICS_HOST` / `METRICS_PORT` | `127.0.0.1` / `9464` | Internal Prometheus endpoint |

### Reverse proxy in front of the gateway

With `TRUST_PROXY=1` (the `docker-compose.yml` default) the gateway takes the
rightmost `X-Forwarded-For` entry as the client address. That is only safe if
the proxy **overwrites** the header with the address it sees, or appends to
it, and the gateway is reachable through the proxy only (compose publishes it
on `127.0.0.1`). A proxy that passes the client's header through unchanged
lets every client choose its own address and so bypass every per-IP limit.

- **Caddy** (`reverse_proxy`): correct by default.
- **nginx**: set it explicitly, also for the WebSocket location:

  ```nginx
  location / {
      proxy_pass http://127.0.0.1:8080;
      proxy_set_header X-Forwarded-For $remote_addr;   # overwrite, never pass through
      proxy_set_header Host $host;
      proxy_http_version 1.1;
      proxy_set_header Upgrade $http_upgrade;
      proxy_set_header Connection "upgrade";
  }
  ```
- **Cloudflare in front of nginx**: `TRUST_PROXY=2`, and nginx must append
  (`$proxy_add_x_forwarded_for`) and accept connections from Cloudflare's
  address ranges only.

In production the gateway warns once if `TRUST_PROXY` is set but a request
from outside the container arrives without `X-Forwarded-For` (gateway
reachable around the proxy; the image's own health check on 127.0.0.1 does
not count), and
once if it is `0` while requests carry the header. Header values that are not
a valid IP address are ignored.

## Run locally

Whole stack (MySQL + gateway + Prometheus + Grafana):

```bash
cp .env.example .env   # then fill in your own passwords
docker compose up --build
```

Gateway only (in-memory store, no DB needed):

```bash
cd server && npm ci && npm run dev     # tsx watch, for development
cd server && npm run build && npm start  # compiled bundle (dist/index.js), as in the Docker image
```

`npm run build` bundles `src/index.ts` and the shared `../src` modules with
esbuild into `dist/index.js`; production runs plain `node`, without a
TypeScript loader.

Set `DATABASE_URL=mysql://user:pass@host:3306/tetris` to enable MySQL. Provision
a new database once with `src/server/schema.sql` (auto-applied by docker
compose). Existing databases are upgraded with the scripts in
`src/server/migrations/`, in order, once each (back up first):

```bash
mysql -u <admin> -p tetris < src/server/migrations/001-replay-unique-ranked-guards.sql
mysql -u <admin> -p tetris < src/server/migrations/002-device-token-generation.sql
mysql -u <admin> -p tetris < src/server/migrations/003-email-binary-collation.sql
mysql -u <admin> -p tetris < src/server/migrations/004-telemetry-retention-index.sql
mysql -u <admin> -p tetris < src/server/migrations/005-email-verification.sql
mysql -u <admin> -p tetris < src/server/migrations/006-account-locale.sql
```

Migration 005 takes accounts that exist before it over as confirmed (value
`0`, they had no way to confirm). That happens inside the one `ALTER` that
adds the column, so an interrupted run cannot leave old accounts unconfirmed
(they would be purged). It checks every step first, so running it twice is
harmless; the second run never confirms accounts registered in between.
Run it before the new gateway starts. Migration 006 adds the language of the
account e-mails; existing accounts keep `NULL` and get e-mails in the
language of the request.

## Operations runbook

### Load shedding (`503` with `retry-after: 1`)

The gateway refuses work it cannot finish soon instead of queueing it
without bound. A `503 { "reason": "busy" }` is expected behaviour under
load, not a crash:

| Where | Limit | Code |
| --- | --- | --- |
| Password hashing (register, login) | 4 at a time, 32 waiting | `server/src/scryptHasher.ts` (`HASH_GATE`) |
| Replay verification (`POST /replay`) | 2 at a time, 8 waiting, 200 ms compute budget | `src/server/replayService.ts` |
| Serialised logins of a throttled account | 8 waiting per account | `src/server/loginGuard.ts` (`LOGIN_LIMITS`) |
| WebSocket upgrades | `MAX_CONNECTIONS` in total (`503 server full`) | `server/src/index.ts` |

What to watch (internal `/metrics`):

- `tetris_http_overloaded_total`: every HTTP `503`. A short spike during a
  login or registration flood is fine: the hashing gate keeps memory at
  about 4 x 32 MiB and the rest of the API keeps answering.
- `tetris_ws_refused_total`: refused WebSocket upgrades (wrong origin,
  more than 10 new connections in a burst or 30 per minute per IPv4
  address / IPv6 /64, `MAX_CONNECTIONS`, `MAX_CONNECTIONS_PER_IP`).

When the counters keep rising:

1. Check whether the load is legitimate (launch, event) or a flood from a
   few networks (proxy or CDN logs; the per-IP limits group IPv6 by /64).
2. Flood from few networks: block them at the proxy or CDN (for example a
   Cloudflare WAF rule). The gateway limits are per process and only keep
   it alive; they do not replace an edge rule.
3. Legitimate load: add gateway instances behind the proxy. Do not raise
   the hashing gate on the same machine; every extra slot costs 32 MiB and
   CPU time. Note that rate limits are per process (see `rateLimit.ts`).
4. Many `503` on `POST /replay` only: verification queues up behind long
   matches; the replay is not stored, the client has to send it again.

Clients should honour `retry-after`. The web client does not read the
header yet (no automatic retry).

### Data retention

- Sessions: expired sessions are deleted every hour.
- Accounts: unconfirmed accounts 24 h after registration, and expired
  confirmation and reset tokens (checked every 10 min).
- Telemetry: events older than 90 days are deleted every hour
  (`TELEMETRY_RETENTION_MS` in `src/server/telemetryService.ts`, batched
  `DELETE` on `idx_telemetry_created`). `purchase`, `match_start` and
  `match_end` are only accepted with a valid session; anonymous senders
  get 20 events per minute and network, accounts 60 per minute.
  Each event has a payload schema (`TELEMETRY_PAYLOAD_SCHEMAS`): a flat
  object with known fields only, typed and bounded, at most 4 KB in UTF-8.
  Unknown fields or nesting get `422` with `reason: "invalid_payload"`, so
  no free-form data (for example personal data) ends up in the table.

## Health

`GET /health` returns `{ "ok": true }`.
