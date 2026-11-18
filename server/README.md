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
  so nobody can lock out the owner from elsewhere, plus a per-account limit
  against distributed guessing (20 free failures, then up to 30 s). It cannot
  be used to lock the owner out: with a challenge configured (`verifyChallenge`,
  e.g. Turnstile) a solved challenge passes, without one it is only a soft
  delay of at most 3 s; networks and devices (`deviceId`) that logged in
  successfully in the last 30 days are exempt; only attempts from networks
  that are not throttled count, and throttled attempts do not extend the
  window.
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
```

## Health

`GET /health` returns `{ "ok": true }`.
