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
  login, `POST /auth/logout` revokes it).
- **Authorisation:** every account-bound route (`/save`, `POST /replay`, the
  WebSocket `hello`) derives the account id from the token. Account ids in URLs
  or bodies are never trusted.
- **Abuse limits:** per-IP and per-e-mail rate limits on login/registration,
  per-account limits on saves and replays, per-route body limits, bounded
  replay length with a simulation time budget, WebSocket `maxPayload`, origin
  allowlist, per-IP connection cap, message rate limit and heartbeat.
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
| `TRUST_PROXY` | unset | `1` only behind a reverse proxy that sets `X-Forwarded-For` |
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
cd server && npm ci && npm start
```

Set `DATABASE_URL=mysql://user:pass@host:3306/tetris` to enable MySQL. Provision
the schema once with `src/server/schema.sql` (auto-applied by docker compose).

## Health

`GET /health` returns `{ "ok": true }`.
