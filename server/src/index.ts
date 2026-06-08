import { createServer } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { Gateway, type Socket } from "../../src/net/gateway";
import { parseClientMessage, type ServerMessage } from "../../src/net/protocol";
import { InMemoryDatabase, type Database } from "../../src/server/db";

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
void db; // persistence services are wired per-feature; keep a live handle here.

const gateway = new Gateway();

const http = createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, matches: gateway.matchCount() }));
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
