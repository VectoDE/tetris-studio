import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { WebSocketServer, type WebSocket } from "ws";
import { Gateway, type Socket } from "../../src/net/gateway";
import { MAX_CLIENT_MESSAGE_BYTES, parseClientMessage, type ServerMessage } from "../../src/net/protocol";
import { InMemoryDatabase, type Database } from "../../src/server/db";
import { recordMatchResult } from "../../src/server/rankingService";
import { currentSeason } from "../../src/competitive/season";
import { authenticateSession, purgeExpiredSessions, type TokenCrypto } from "../../src/server/sessionService";
import { bodyLimitFor, createApi } from "../../src/server/httpApi";
import { KeyedTokenBucket, TokenBucket } from "../../src/server/rateLimit";
import { clientAddress, parseTrustProxy, rateLimitKey } from "../../src/server/clientAddress";
import { createCors } from "../../src/server/cors";
import { allowedOriginsFromEnv, createProxyHint } from "../../src/server/originsConfig";
import { createGameMetrics } from "../../src/telemetry/metrics";
import { purgeOldTelemetry } from "../../src/server/telemetryService";
import { challengeConfigFromEnv } from "../../src/server/turnstile";
import { createLogMailer, mailConfigFromEnv } from "../../src/server/accountMail";
import { purgeAccountTokens } from "../../src/server/accountTokens";
import { createSmtpMailer } from "./smtpMailer";
import { scryptHasher } from "./scryptHasher";

const PORT = Number(process.env.PORT ?? 8080);
/** Prometheus scrape port. Kept off the public port; do not publish it. */
const METRICS_PORT = Number(process.env.METRICS_PORT ?? 9464);
const METRICS_HOST = process.env.METRICS_HOST ?? "127.0.0.1";
/**
 * Number of reverse proxies in front of the gateway that append to
 * X-Forwarded-For (0 = header ignored). See server/README.md.
 */
const TRUST_PROXY_HOPS = parseTrustProxy(process.env.TRUST_PROXY);
const SESSION_PURGE_MS = 60 * 60_000;
/** Unconfirmed accounts are gone at most 10 min after their 24 h. */
const ACCOUNT_PURGE_MS = 10 * 60_000;
/**
 * Browser origins allowed to open a WebSocket and to call the HTTP API
 * cross-origin (CORS, see src/server/cors.ts). Clients without Origin
 * (native) are allowed.
 */
const originsConfig = allowedOriginsFromEnv(process.env);
if (originsConfig.warning) console.warn(originsConfig.warning);
const ALLOWED_ORIGINS = originsConfig.origins;
const proxyHint = createProxyHint(process.env.NODE_ENV === "production", TRUST_PROXY_HOPS);
const MAX_CONNECTIONS = Number(process.env.MAX_CONNECTIONS ?? 2000);
const MAX_CONNECTIONS_PER_IP = Number(process.env.MAX_CONNECTIONS_PER_IP ?? 8);
const HELLO_TIMEOUT_MS = 10_000;
const HEARTBEAT_MS = 30_000;
const BODY_TIMEOUT_MS = 10_000;

process.on("unhandledRejection", (reason) => {
  console.error("[server] unhandled rejection", reason);
});

const metrics = createGameMetrics();

const sha256 = async (t: string): Promise<string> => createHash("sha256").update(t).digest("hex");

/**
 * Secret for device tokens (login limits, see src/server/loginGuard.ts).
 * DEVICE_TOKEN_SECRET: at least 32 characters. Without it a random secret is
 * used per process, i.e. all devices count as unknown again after a restart
 * (safe, only less convenient). The value is never logged.
 */
const DEVICE_TOKEN_SECRET = (() => {
  const configured = process.env.DEVICE_TOKEN_SECRET;
  if (configured && configured.length >= 32) return Buffer.from(configured, "utf8");
  if (configured) throw new Error("DEVICE_TOKEN_SECRET must be at least 32 characters");
  console.warn("[auth] DEVICE_TOKEN_SECRET not set, device tokens are valid until the next restart only");
  return randomBytes(32);
})();
const signDevice = async (data: string): Promise<string> =>
  createHmac("sha256", DEVICE_TOKEN_SECRET).update(data).digest("hex");

/**
 * Human check for throttled logins (Cloudflare Turnstile Siteverify).
 * TURNSTILE_SECRET_KEY / TURNSTILE_SITE_KEY; without them the server starts,
 * but warns in production (unknown devices then hit the hourly hard cap).
 */
const challenge = challengeConfigFromEnv(process.env);
if (challenge.warning) console.warn(challenge.warning);

/**
 * Account e-mails (confirmation, password reset). SMTP_HOST, SMTP_PORT,
 * SMTP_USER, SMTP_PASS, MAIL_FROM, ACCOUNT_LINK_BASE; mailConfigFromEnv throws
 * (start aborted) when production lacks SMTP or a setting is invalid.
 */
const mailConfig = mailConfigFromEnv(process.env);
const mailer = mailConfig.kind === "smtp" ? createSmtpMailer(mailConfig.smtp) : createLogMailer();
if (mailConfig.kind === "log") {
  console.warn("[mail] SMTP_HOST not set (development): account e-mails, links included, are written to this log");
}

const tokens: TokenCrypto = {
  randomToken: () => randomBytes(32).toString("hex"),
  hashToken: sha256,
};

/** Wire MySQL when configured; otherwise fall back to in-memory for local dev. */
async function createDatabase(): Promise<Database> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("DATABASE_URL must be set in production");
    }
    console.warn("[db] DATABASE_URL not set, using in-memory store (data is not persisted)");
    return new InMemoryDatabase();
  }
  // Lazy import keeps mysql2 out of the dev/in-memory path.
  const { MysqlDatabase } = await import("./mysqlDatabase");
  return MysqlDatabase.fromUrl(url);
}

const db = await createDatabase();

const gateway = new Gateway({
  authenticate: (token) => authenticateSession(db, tokens, token, Date.now()),
  loadRating: async (accountId) => (await db.getRanking(accountId, currentSeason()))?.rating ?? 1000,
  onResult: (r) => {
    // Stores the match with the server-recorded input digests; ELO only for
    // results that pass the anti-farming rules (rankingService.rankedEligibility).
    recordMatchResult(db, r, { season: currentSeason(), digest: sha256 }).catch((e) =>
      console.error("[match] failed to persist result", e),
    );
  },
});

const api = createApi({
  db,
  hasher: scryptHasher,
  tokens,
  digest: sha256,
  signDevice,
  verifyChallenge: challenge.verifyChallenge,
  challengeSiteKey: challenge.siteKey,
  mailer,
  accountLinkBase: mailConfig.linkBase,
  newId: () => randomUUID(),
  onReplay: (accepted) => {
    metrics.inc("tetris_replays_submitted_total");
    if (!accepted) metrics.inc("tetris_replays_rejected_total");
  },
  // Logout / "sign out everywhere" / session cap also drop open WebSockets.
  onSessionsRevoked: ({ sessionIds, accountId }) => {
    if (accountId) gateway.revokeAccount(accountId);
    if (sessionIds?.length) gateway.revokeSessions(sessionIds);
  },
});

/** CORS for the HTTP API: allowlist only, no credentials, preflights limited per IP. */
const cors = createCors({ allowedOrigins: ALLOWED_ORIGINS });

/** Client address (proxy-aware per TRUST_PROXY); not yet grouped for limits. */
function clientIp(req: IncomingMessage): string {
  const hint = proxyHint(req.headers["x-forwarded-for"], req.socket.remoteAddress);
  if (hint) console.warn(hint);
  return clientAddress(req.socket.remoteAddress, req.headers["x-forwarded-for"], TRUST_PROXY_HOPS);
}

// Expired sessions are rejected on use anyway; this keeps the table small.
const purgeSessions = () =>
  purgeExpiredSessions(db, Date.now())
    .then((n) => {
      if (n > 0) console.log(`[sessions] purged ${n} expired session(s)`);
    })
    .catch((e) => console.error("[sessions] purge failed", e));
void purgeSessions();
setInterval(purgeSessions, SESSION_PURGE_MS).unref();

// Telemetry retention: events older than 90 days are deleted every hour.
const purgeTelemetry = () =>
  purgeOldTelemetry(db, Date.now())
    .then((n) => {
      if (n > 0) console.log(`[telemetry] purged ${n} event(s) past retention`);
    })
    .catch((e) => console.error("[telemetry] purge failed", e));
void purgeTelemetry();
setInterval(purgeTelemetry, SESSION_PURGE_MS).unref();

// One-time tokens past their expiry, and accounts still unconfirmed 24 h
// after registration (frees the e-mail address and the username).
const purgeAccounts = () =>
  purgeAccountTokens(db, Date.now())
    .then(({ tokens: t, accounts }) => {
      if (t > 0 || accounts > 0) console.log(`[accounts] purged ${t} expired token(s), ${accounts} unconfirmed account(s)`);
    })
    .catch((e) => console.error("[accounts] purge failed", e));
void purgeAccounts();
setInterval(purgeAccounts, ACCOUNT_PURGE_MS).unref();

const SECURITY_HEADERS: Record<string, string> = {
  "content-type": "application/json; charset=utf-8",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
};

function send(res: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}): void {
  if (res.headersSent) return;
  // Load shedding (see "Operations runbook" in server/README.md).
  if (status === 503) metrics.inc("tetris_http_overloaded_total");
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

/** Read a request body, aborting with 413 as soon as `limit` bytes are exceeded. */
function readBody(
  req: IncomingMessage,
  res: ServerResponse,
  limit: number,
  extra: Record<string, string> = {},
): Promise<string | null> {
  return new Promise((resolve) => {
    const declared = Number(req.headers["content-length"] ?? NaN);
    if (Number.isFinite(declared) && declared > limit) {
      send(res, 413, { ok: false, reason: "payload_too_large" }, { ...extra, connection: "close" });
      req.destroy();
      resolve(null);
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (v: string | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(v);
    };
    const timer = setTimeout(() => {
      send(res, 408, { ok: false, reason: "timeout" }, { ...extra, connection: "close" });
      req.destroy();
      finish(null);
    }, BODY_TIMEOUT_MS);
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        send(res, 413, { ok: false, reason: "payload_too_large" }, { ...extra, connection: "close" });
        req.destroy();
        finish(null);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => finish(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => finish(null));
  });
}

const header = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v.join(", ") : v);

const http = createServer((req, res) => {
  let corsHeaders: Record<string, string> = {};
  void (async () => {
    const method = req.method ?? "GET";
    const path = (req.url ?? "/").split("?")[0];
    const ip = clientIp(req);
    const c = cors({
      method,
      origin: header(req.headers.origin),
      requestMethod: header(req.headers["access-control-request-method"]),
      requestHeaders: header(req.headers["access-control-request-headers"]),
      ip,
    });
    if (c.kind === "preflight") {
      send(res, c.status, undefined, c.headers);
      return;
    }
    corsHeaders = c.headers;
    const limit = bodyLimitFor(method, path);
    let body = "";
    if (limit > 0) {
      const read = await readBody(req, res, limit, corsHeaders);
      if (read === null) return;
      body = read;
    }
    const headers: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(req.headers)) headers[k] = header(v);
    const out = await api({ method, path, headers, body, ip });
    send(res, out.status, out.body, { ...out.headers, ...corsHeaders });
  })().catch((e) => {
    console.error("[http] request failed", e);
    send(res, 500, { ok: false, reason: "internal_error" }, corsHeaders);
  });
});
http.requestTimeout = 30_000;
http.headersTimeout = 15_000;

// ---- WebSocket gateway -------------------------------------------------------

const connectionsPerIp = new Map<string, number>();
/**
 * New WebSocket connections per IPv4 address / IPv6 /64: bursts of 10, then
 * one every 2 s (30/min). Checked in verifyClient, i.e. before the upgrade and
 * long before the session lookup of `hello`.
 */
const newConnectionRate = new KeyedTokenBucket(0.5, 10);
/** Heartbeat state per socket: false once a ping went unanswered. */
const answeredPing = new WeakMap<WebSocket, boolean>();
let openConnections = 0;

const wss = new WebSocketServer({
  server: http,
  maxPayload: MAX_CLIENT_MESSAGE_BYTES,
  verifyClient: (info, done) => {
    const refuse = (code: number, reason: string) => {
      metrics.inc("tetris_ws_refused_total");
      done(false, code, reason);
    };
    const origin = info.origin || info.req.headers.origin;
    if (origin && !ALLOWED_ORIGINS.has(origin)) return refuse(403, "origin not allowed");
    const ip = rateLimitKey(clientIp(info.req));
    if (!newConnectionRate.take(ip)) return refuse(429, "too many new connections");
    if (openConnections >= MAX_CONNECTIONS) return refuse(503, "server full");
    if ((connectionsPerIp.get(ip) ?? 0) >= MAX_CONNECTIONS_PER_IP) return refuse(429, "too many connections");
    done(true);
  },
});

wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
  // Connection caps per IPv4 address / IPv6 /64.
  const ip = rateLimitKey(clientIp(req));
  openConnections++;
  connectionsPerIp.set(ip, (connectionsPerIp.get(ip) ?? 0) + 1);

  const id = randomUUID();
  const socket: Socket = {
    id,
    send: (msg: ServerMessage) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    },
    close: () => ws.close(1008),
  };
  gateway.connect(socket);

  // 30 messages/s sustained, bursts up to 60.
  const bucket = new TokenBucket(30, 60);
  answeredPing.set(ws, true);
  ws.on("pong", () => answeredPing.set(ws, true));

  const helloTimer = setTimeout(() => {
    if (!gateway.isAuthenticated(id)) ws.close(1008, "authentication timeout");
  }, HELLO_TIMEOUT_MS);

  ws.on("message", (raw, isBinary) => {
    if (isBinary) {
      ws.close(1003, "text frames only");
      return;
    }
    if (!bucket.take()) {
      ws.close(1008, "rate limit exceeded");
      return;
    }
    const msg = parseClientMessage(raw.toString());
    if (!msg) {
      socket.send({ t: "error", code: "bad_message", message: "could not parse message" });
      return;
    }
    gateway.message(id, msg).catch((e) => console.error("[ws] message handling failed", e));
  });

  ws.on("close", () => {
    clearTimeout(helloTimer);
    gateway.disconnect(id);
    openConnections--;
    const n = (connectionsPerIp.get(ip) ?? 1) - 1;
    if (n <= 0) connectionsPerIp.delete(ip);
    else connectionsPerIp.set(ip, n);
  });
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (answeredPing.get(ws) === false) {
      ws.terminate();
      continue;
    }
    answeredPing.set(ws, false);
    ws.ping();
  }
}, HEARTBEAT_MS);
const simulation = setInterval(() => gateway.tick(), 250);
wss.on("close", () => {
  clearInterval(heartbeat);
  clearInterval(simulation);
});

http.listen(PORT, () => {
  console.log(`[server] Tetris Studio gateway listening on :${PORT}`);
});

// ---- Metrics (internal port only) ----------------------------------------------

createServer((req, res) => {
  if (req.method === "GET" && req.url === "/metrics") {
    metrics.set("tetris_matches_active", gateway.matchCount());
    metrics.set("tetris_players_online", gateway.playerCount());
    res.writeHead(200, { "content-type": "text/plain; version=0.0.4" });
    res.end(metrics.render());
    return;
  }
  res.writeHead(404);
  res.end();
}).listen(METRICS_PORT, METRICS_HOST, () => {
  console.log(`[server] metrics on ${METRICS_HOST}:${METRICS_PORT}/metrics`);
});
