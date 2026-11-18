import type { Database } from "./db";
import { login, registerAccount, type Hasher } from "./accountService";
import {
  authenticate,
  bearerToken,
  issueSession,
  revokeAllSessions,
  revokeSession,
  type TokenCrypto,
} from "./sessionService";
import { loadSave, syncSave, MAX_SAVE_BYTES } from "./saveService";
import { createReplayGuard, submitReplay, type ReplayGuard } from "./replayService";
import { recordEvent } from "./telemetryService";
import { FailureBackoff, RateLimiter } from "./rateLimit";
import { OverloadedError } from "./concurrency";
import { rateLimitKey } from "./clientAddress";
import { currentSeason } from "../competitive/season";
import { MAX_REPLAY_BYTES } from "../replay/replay";

/**
 * Transport-agnostic HTTP API. The Node adapter in server/src/index.ts reads
 * the body (respecting {@link bodyLimitFor}) and hands a plain request object
 * in, so every route, including auth and IDOR checks, is unit-testable.
 */
export interface ApiRequest {
  method: string;
  path: string;
  headers: Record<string, string | undefined>;
  body: string;
  /** Client address as determined by the adapter (proxy-aware if configured). IPv6 is grouped per /64 here. */
  ip: string;
}

export interface ApiResponse {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface ApiDeps {
  db: Database;
  hasher: Hasher;
  tokens: TokenCrypto;
  newId: () => string;
  now?: () => number;
  onReplay?: (accepted: boolean) => void;
  /** Called after sessions were revoked (logout, logout-all, session cap), e.g. to close WebSockets. */
  onSessionsRevoked?: (e: { sessionIds?: string[]; accountId?: string }) => void;
  /** SHA-256 hex; defaults to `tokens.hashToken` (also SHA-256). */
  digest?: (text: string) => Promise<string>;
  replayGuard?: ReplayGuard;
  /**
   * Optional human check (e.g. Turnstile siteverify). When set, a login that
   * hit the per-account limit may proceed with a valid `challengeToken`, and
   * the 429 answer says `challenge: "required"`.
   */
  verifyChallenge?: (token: string, ip: string) => Promise<boolean>;
  log?: (msg: string, err?: unknown) => void;
}

const KB = 1024;

/** Per-route request body limit in bytes (0 = no body expected). */
export function bodyLimitFor(method: string, path: string): number {
  if (method !== "POST") return 0;
  switch (path) {
    case "/auth/register":
    case "/auth/login":
    case "/auth/logout":
    case "/auth/logout-all":
      return 4 * KB;
    case "/telemetry":
      return 8 * KB;
    case "/save":
      return MAX_SAVE_BYTES + 4 * KB;
    case "/replay":
      return MAX_REPLAY_BYTES + 4 * KB;
    default:
      return 0;
  }
}

/** Rate-limit rules: [limit, window ms]. Per-IP keys group IPv6 by /64. */
const RULES = {
  loginPerIp: [20, 60_000],
  registerPerIp: [5, 60 * 60_000],
  replayPerAccount: [30, 60_000],
  savePerAccount: [60, 60_000],
  telemetryPerIp: [120, 60_000],
  readPerIp: [300, 60_000],
} as const;

const json = (status: number, body: unknown, headers?: Record<string, string>): ApiResponse => ({ status, body, headers });
const tooMany = (retryAfterMs: number): ApiResponse =>
  json(429, { ok: false, reason: "rate_limited" }, { "retry-after": String(Math.max(1, Math.ceil(retryAfterMs / 1000))) });
const unauthorized = (): ApiResponse => json(401, { ok: false, reason: "unauthorized" }, { "www-authenticate": "Bearer" });
const busy = (): ApiResponse => json(503, { ok: false, reason: "busy" }, { "retry-after": "1" });

/**
 * Failed logins per (e-mail, client network): 3 free attempts, then 1 s, 2 s,
 * 4 s ... up to 15 min. Only failures count, and the key includes the client
 * network, so nobody can lock the owner out from somewhere else.
 */
export const LOGIN_BACKOFF = { freeFailures: 3, baseDelayMs: 1000, maxDelayMs: 15 * 60_000, forgetAfterMs: 60 * 60_000 };

/**
 * Failed logins per account (e-mail) from anywhere: bounds distributed
 * guessing from many addresses. Higher threshold (20 free) and a low cap
 * (30 s), so a targeted lockout costs the owner at most 30 s; with a
 * configured challenge (e.g. Cloudflare Turnstile, `verifyChallenge`) a
 * solved challenge skips this limit entirely.
 */
export const LOGIN_ACCOUNT_BACKOFF = { freeFailures: 20, baseDelayMs: 1000, maxDelayMs: 30_000, forgetAfterMs: 60 * 60_000 };

function parseJson(body: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(body);
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function createApi(deps: ApiDeps): (req: ApiRequest) => Promise<ApiResponse> {
  const now = deps.now ?? (() => Date.now());
  const log = deps.log ?? ((m, e) => console.error(m, e));
  const limiter = Object.fromEntries(
    Object.entries(RULES).map(([k, [limit, windowMs]]) => [k, new RateLimiter({ limit, windowMs }, now)]),
  ) as Record<keyof typeof RULES, RateLimiter>;

  const loginBackoff = new FailureBackoff(LOGIN_BACKOFF, now);
  const accountBackoff = new FailureBackoff(LOGIN_ACCOUNT_BACKOFF, now);
  const replayGuard = deps.replayGuard ?? createReplayGuard();
  const digest = deps.digest ?? ((t: string) => deps.tokens.hashToken(t));
  const revoked = (e: { sessionIds?: string[]; accountId?: string }) => {
    if (!e.accountId && (!e.sessionIds || e.sessionIds.length === 0)) return;
    try {
      deps.onSessionsRevoked?.(e);
    } catch (err) {
      log("[api] onSessionsRevoked failed", err);
    }
  };

  function limited(rule: keyof typeof RULES, key: string): ApiResponse | null {
    const l = limiter[rule];
    return l.hit(key) ? null : tooMany(l.retryAfterMs(key));
  }

  async function sessionAccount(req: ApiRequest): Promise<string | null> {
    return authenticate(deps.db, deps.tokens, bearerToken(req.headers["authorization"]), now());
  }

  async function route(req: ApiRequest): Promise<ApiResponse> {
    const { method, path } = req;
    const ip = rateLimitKey(req.ip);

    if (method === "GET" && path === "/health") return json(200, { ok: true });

    if (method === "POST" && path === "/auth/register") {
      const rl = limited("registerPerIp", ip);
      if (rl) return rl;
      const b = parseJson(req.body);
      if (!b) return json(400, { ok: false, reason: "bad_request" });
      const out = await registerAccount(deps.db, deps.hasher, {
        id: deps.newId(),
        email: b.email,
        username: b.username,
        password: b.password,
      });
      if (out.ok) return json(202, { ok: true });
      return json(out.reason === "username_taken" ? 409 : 422, out);
    }

    if (method === "POST" && path === "/auth/login") {
      const rl = limited("loginPerIp", ip);
      if (rl) return rl;
      const b = parseJson(req.body);
      if (!b) return json(400, { ok: false, reason: "bad_request" });
      const emailKey = typeof b.email === "string" ? b.email.normalize("NFKC").trim().toLowerCase().slice(0, 254) : "";
      const backoffKey = emailKey + "|" + ip;
      let wait = loginBackoff.retryAfterMs(backoffKey);
      if (wait > 0) return tooMany(wait);
      const accountWait = accountBackoff.retryAfterMs(emailKey);
      if (accountWait > 0) {
        const token = typeof b.challengeToken === "string" && b.challengeToken.length <= 4096 ? b.challengeToken : null;
        if (!deps.verifyChallenge || !token || !(await deps.verifyChallenge(token, ip))) {
          return json(
            429,
            { ok: false, reason: "rate_limited", ...(deps.verifyChallenge ? { challenge: "required" } : {}) },
            { "retry-after": String(Math.max(1, Math.ceil(accountWait / 1000))) },
          );
        }
        // The challenge check awaited: re-check the per-network backoff.
        wait = loginBackoff.retryAfterMs(backoffKey);
        if (wait > 0) return tooMany(wait);
      }
      // Reserve the attempt as a failure BEFORE awaiting the password check,
      // so parallel requests cannot all pass the backoff; undone on success.
      loginBackoff.fail(backoffKey);
      accountBackoff.fail(emailKey);
      const out = await login(deps.db, deps.hasher, b.email, b.password);
      if (!out.ok) return json(401, { ok: false, reason: "invalid_credentials" });
      loginBackoff.reset(backoffKey);
      accountBackoff.reset(emailKey);
      const session = await issueSession(deps.db, deps.tokens, out.accountId, now());
      revoked({ sessionIds: session.evicted });
      return json(200, { ok: true, accountId: out.accountId, token: session.token, expiresAt: session.expiresAt }, {
        "cache-control": "no-store",
      });
    }

    if (method === "POST" && path === "/auth/logout") {
      const sessionId = await revokeSession(deps.db, deps.tokens, bearerToken(req.headers["authorization"]));
      if (sessionId) revoked({ sessionIds: [sessionId] });
      return { status: 204 };
    }

    if (method === "POST" && path === "/auth/logout-all") {
      const accountId = await sessionAccount(req);
      if (!accountId) return unauthorized();
      const sessionIds = await revokeAllSessions(deps.db, accountId);
      revoked({ accountId, sessionIds });
      return { status: 204 };
    }

    if (method === "GET" && (path === "/save" || path === "/save/me")) {
      const accountId = await sessionAccount(req);
      if (!accountId) return unauthorized();
      const rl = limited("savePerAccount", accountId);
      if (rl) return rl;
      const save = await loadSave(deps.db, accountId);
      return save ? json(200, save, { "cache-control": "no-store" }) : json(404, { ok: false, reason: "not_found" });
    }

    if (method === "POST" && (path === "/save" || path === "/save/me")) {
      const accountId = await sessionAccount(req);
      if (!accountId) return unauthorized();
      const rl = limited("savePerAccount", accountId);
      if (rl) return rl;
      const out = await syncSave(deps.db, accountId, req.body, now());
      return json(out.ok ? 200 : out.reason === "too_large" ? 413 : 422, out);
    }

    if (method === "POST" && path === "/replay") {
      const accountId = await sessionAccount(req);
      if (!accountId) return unauthorized();
      const rl = limited("replayPerAccount", accountId);
      if (rl) return rl;
      const b = parseJson(req.body);
      if (!b) return json(400, { accepted: false, reason: "bad_request" });
      const out = await submitReplay(
        deps.db,
        { id: deps.newId(), matchId: b.matchId, accountId, replay: b.replay, claimed: b.claimed },
        { guard: replayGuard, digest },
      );
      deps.onReplay?.(out.accepted);
      if (!out.accepted && out.reason === "busy") return busy();
      const status = out.accepted
        ? 200
        : out.reason === "not_participant"
          ? 403
          : out.reason === "duplicate"
            ? 409
            : 422;
      return json(status, out);
    }

    if (method === "POST" && path === "/telemetry") {
      const rl = limited("telemetryPerIp", ip);
      if (rl) return rl;
      const b = parseJson(req.body);
      if (!b) return json(400, { ok: false, reason: "bad_request" });
      // Optional login: the account comes from the token, never from the body.
      const accountId = await sessionAccount(req);
      const out = await recordEvent(deps.db, { event: b.event, accountId, payload: b.payload });
      return json(out.ok ? 202 : 422, out);
    }

    // Public read-only routes.
    if (method === "GET") {
      const rl = limited("readPerIp", ip);
      if (rl) return rl;

      const profile = /^\/profile\/([\w-]{1,36})$/.exec(path);
      if (profile) {
        const p = await deps.db.getProfile(profile[1]);
        return p ? json(200, p) : json(404, { ok: false, reason: "not_found" });
      }

      if (path === "/leaderboard") {
        const season = currentSeason();
        const entries = await deps.db.topRankings(season, 100);
        return json(200, { season, entries });
      }

      const replay = /^\/replay\/([\w-]{1,36})$/.exec(path);
      if (replay) {
        const r = await deps.db.getReplay(replay[1]);
        return r ? json(200, r) : json(404, { ok: false, reason: "not_found" });
      }
    }

    return json(404, { ok: false, reason: "not_found" });
  }

  return async (req) => {
    try {
      return await route(req);
    } catch (e) {
      // Password hashing queue full: shed load instead of queueing without bound.
      if (e instanceof OverloadedError) return busy();
      log(`[api] ${req.method} ${req.path} failed`, e);
      return json(500, { ok: false, reason: "internal_error" });
    }
  };
}
