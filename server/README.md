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
| `ALLOWED_ORIGINS` | localhost dev server + Tauri origins | Comma-separated browser origins allowed to open a WebSocket |
| `DEVICE_TOKEN_SECRET` | random per process | Secret (at least 32 characters) for device tokens of the login limits. Without it devices count as unknown again after every restart. Keep it in the secret store, never in the repository. |
| `TURNSTILE_SECRET_KEY` | unset (no challenge) | Cloudflare Turnstile secret key for the human check on throttled logins (free plan is enough). Server-side only, keep it in the secret store. Without it the server warns in production, see "Abuse limits". |
| `TURNSTILE_SITE_KEY` | unset | Public Turnstile site key. The server returns it with `challenge: "required"` so the client can render the widget (action `login`). |
| `TURNSTILE_EXPECTED_HOSTNAME` | unset (not checked) | Optional: only accept Turnstile tokens issued for this hostname. |
| `TRUST_PROXY` | unset (`0`) | Number of reverse-proxy hops in front of the gateway that append to `X-Forwarded-For`. `0`: the header is ignored and the socket address is used. `1`: one proxy (nginx, Caddy, a load balancer); the rightmost entry is the client. `2`: e.g. CDN in front of a load balancer; the second entry from the right is the client. Set it exactly to the number of proxies you run: too high lets clients spoof their address via the header, too low makes all clients share the proxy's address. |
| `MAX_CONNECTIONS` / `MAX_CONNECTIONS_PER_IP` | `2000` / `8` | WebSocket connection caps |
| `METRICS_HOST` / `METRICS_PORT` | `127.0.0.1` / `9464` | Internal Prometheus endpoint |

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
```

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
