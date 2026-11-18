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

## Run locally

Whole stack (MySQL + Redis + gateway):

```bash
docker compose up --build
```

Gateway only (in-memory store, no DB needed):

```bash
cd server && npm install && npm start
```

Set `DATABASE_URL=mysql://user:pass@host:3306/tetris` to enable MySQL. Provision
the schema once with `src/server/schema.sql` (auto-applied by docker compose).

## Health

`GET /health` → `{ "ok": true, "matches": <activeMatchCount> }`
