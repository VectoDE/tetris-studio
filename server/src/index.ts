import { createServer } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { Gateway, type Socket } from "../../src/net/gateway";
import { parseClientMessage, type ServerMessage } from "../../src/net/protocol";
import { InMemoryDatabase, type Database } from "../../src/server/db";
import { submitReplay } from "../../src/server/replayService";
import { applyRankedResult } from "../../src/server/rankingService";
import { currentSeason } from "../../src/competitive/season";
import { login, registerAccount } from "../../src/server/accountService";
import { loadSave, syncSave } from "../../src/server/saveService";
import { recordEvent } from "../../src/server/telemetryService";
import { createGameMetrics } from "../../src/telemetry/metrics";
import { scryptHasher } from "./scryptHasher";
import { randomUUID } from "node:crypto";

const metrics = createGameMetrics();

const PORT = Number(process.env.PORT ?? 8080);

/** Wire MySQL when configured; otherwise fall back to in-memory for local dev. */
async function createDatabase(): Promise<Database> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.warn("[db] DATABASE_URL not set — using in-memory store (data is not persisted)");
    return new InMemoryDatabase();
  }
  // Lazy import keeps mysql2 out of the dev/in-memory path.
  const { MysqlDatabase } = await import("./mysqlDatabase");
  return MysqlDatabase.fromUrl(url);
}

const db = await createDatabase();

const gateway = new Gateway({
  onResult: (r) => {
    // Persist ELO only for ranked 1v1 results with a decisive winner.
    if (r.kind !== "ranked" || !r.winnerId || r.playerIds.length !== 2) return;
    const loserId = r.playerIds.find((id) => id !== r.winnerId);
    if (!loserId) return;
    void applyRankedResult(db, currentSeason(), r.winnerId, loserId).catch((e) =>
      console.error("[ranking] failed to persist result", e),
    );
  },
});

function readBody(req: import("node:http").IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 2_000_000) reject(new Error("payload too large"));
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

const http = createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, matches: gateway.matchCount() }));
    return;
  }

  // Prometheus scrape endpoint.
  if (req.method === "GET" && req.url === "/metrics") {
    metrics.set("tetris_matches_active", gateway.matchCount());
    metrics.set("tetris_players_online", gateway.playerCount());
    res.writeHead(200, { "content-type": "text/plain; version=0.0.4" });
    res.end(metrics.render());
    return;
  }

  // Client telemetry ingest (validated against an event allowlist).
  if (req.method === "POST" && req.url === "/telemetry") {
    void (async () => {
      try {
        const { event, accountId, payload } = JSON.parse(await readBody(req));
        const out = await recordEvent(db, { event, accountId, payload });
        res.writeHead(out.ok ? 202 : 422, { "content-type": "application/json" });
        res.end(JSON.stringify(out));
      } catch {
        res.writeHead(400);
        res.end();
      }
    })();
    return;
  }

  // Anti-cheat replay submission: re-simulated server-side before storage.
  if (req.method === "POST" && req.url === "/replay") {
    void (async () => {
      try {
        const body = await readBody(req);
        const input = JSON.parse(body);
        const out = await submitReplay(db, input);
        metrics.inc("tetris_replays_submitted_total");
        if (!out.accepted) metrics.inc("tetris_replays_rejected_total");
        res.writeHead(out.accepted ? 200 : 422, { "content-type": "application/json" });
        res.end(JSON.stringify(out));
      } catch {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ accepted: false, reason: "bad_request" }));
      }
    })();
    return;
  }

  if (req.method === "POST" && req.url === "/auth/register") {
    void (async () => {
      try {
        const { email, username, password } = JSON.parse(await readBody(req));
        const out = await registerAccount(db, scryptHasher, { id: randomUUID(), email, username, password });
        res.writeHead(out.ok ? 201 : 422, { "content-type": "application/json" });
        res.end(JSON.stringify(out));
      } catch {
        res.writeHead(400);
        res.end();
      }
    })();
    return;
  }

  if (req.method === "POST" && req.url === "/auth/login") {
    void (async () => {
      try {
        const { email, password } = JSON.parse(await readBody(req));
        const out = await login(db, scryptHasher, email, password);
        res.writeHead(out.ok ? 200 : 401, { "content-type": "application/json" });
        res.end(JSON.stringify(out));
      } catch {
        res.writeHead(400);
        res.end();
      }
    })();
    return;
  }

  const profileMatch = req.method === "GET" && req.url?.match(/^\/profile\/([\w-]+)$/);
  if (profileMatch) {
    void (async () => {
      const profile = await db.getProfile(profileMatch[1]);
      if (!profile) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(profile));
    })();
    return;
  }

  const saveMatch = req.url?.match(/^\/save\/([\w-]+)$/);
  if (saveMatch && (req.method === "GET" || req.method === "POST")) {
    void (async () => {
      const accountId = saveMatch[1];
      if (req.method === "GET") {
        const save = await loadSave(db, accountId);
        res.writeHead(save ? 200 : 404, { "content-type": "application/json" });
        res.end(save ? JSON.stringify(save) : "");
        return;
      }
      try {
        const incoming = JSON.parse(await readBody(req));
        const out = await syncSave(db, accountId, incoming);
        res.writeHead(out.ok ? 200 : 422, { "content-type": "application/json" });
        res.end(JSON.stringify(out));
      } catch {
        res.writeHead(400);
        res.end();
      }
    })();
    return;
  }

  if (req.method === "GET" && req.url?.startsWith("/leaderboard")) {
    void (async () => {
      const season = currentSeason();
      const entries = await db.topRankings(season, 100);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ season, entries }));
    })();
    return;
  }

  const replayMatch = req.method === "GET" && req.url?.match(/^\/replay\/([\w-]+)$/);
  if (replayMatch) {
    void (async () => {
      const replay = await db.getReplay(replayMatch[1]);
      if (!replay) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(replay));
    })();
    return;
  }

  res.writeHead(404);
  res.end();
});

const wss = new WebSocketServer({ server: http });
let nextId = 1;

wss.on("connection", (ws: WebSocket) => {
  const id = `p${nextId++}`;
  const socket: Socket = {
    id,
    send: (msg: ServerMessage) => ws.send(JSON.stringify(msg)),
    close: () => ws.close(),
  };
  gateway.connect(socket);

  ws.on("message", (raw) => {
    const msg = parseClientMessage(raw.toString());
    if (!msg) {
      socket.send({ t: "error", code: "bad_message", message: "could not parse message" });
      return;
    }
    gateway.message(id, msg);
  });

  ws.on("close", () => gateway.disconnect(id));
});

http.listen(PORT, () => {
  console.log(`[server] Tetris Studio gateway listening on :${PORT}`);
});
