import type { Database } from "./db";
import { emailKey, login, loginEmailKey, registerAccount, setAccountPassword, validPassword, type Hasher } from "./accountService";
import { consumeAccountToken, issueAccountToken } from "./accountTokens";
import { accountLink, alreadyRegisteredMail, pickMailLocale, resetMail, verifyMail, type MailMessage, type Mailer } from "./accountMail";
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
import {
  AccountLoginGuard,
  issueDeviceToken,
  LoginGuardFullError,
  LoginQueueFullError,
  verifyDeviceToken,
  type DeviceSigner,
  type LoginLimits,
  type Reservation,
} from "./loginGuard";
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
   * Optional human check (e.g. Turnstile siteverify). When set, unknown
   * devices on a throttled account must send a valid `challengeToken`
   * (429 with `challenge: "required"` otherwise); the hard hourly cap for
   * unknown devices then does not apply. See LOGIN_LIMITS in loginGuard.ts.
   * `ip` is the client address as given by the adapter (not the /64 group),
   * so it can be passed on as Siteverify's `remoteip`. Production wiring:
   * server/src/index.ts via src/server/turnstile.ts.
   */
  verifyChallenge?: (token: string, ip: string) => Promise<boolean>;
  /** Public site key of the challenge widget; sent along with `challenge: "required"`. */
  challengeSiteKey?: string;
  /**
   * HMAC-SHA256 with the server's device-token secret. When set, a successful
   * login returns a `deviceToken`; presenting it later marks the device as
   * known for this account. Without it every device counts as unknown.
   */
  signDevice?: DeviceSigner;
  /** Per-account login limits; defaults to LOGIN_LIMITS (injectable for tests). */
  loginLimits?: LoginLimits;
  /** Pause between serialised login checks; injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
  log?: (msg: string, err?: unknown) => void;
  /** Sends the account e-mails (confirmation, reset, "already registered"). */
  mailer: Mailer;
  /** Base URL of the links in account e-mails, without trailing slash (ACCOUNT_LINK_BASE). */
  accountLinkBase: string;
  /**
   * Runs e-mail work after the answer is sent, so new and known addresses get
   * the same answer in the same time. Default: fire and forget (errors are
   * logged). Tests pass a collector to await the work.
   */
  background?: (task: () => Promise<void>) => void;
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
    case "/auth/verify":
    case "/auth/reset-request":
    case "/auth/reset":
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
  logoutPerIp: [30, 60_000],
  registerPerIp: [5, 60 * 60_000],
  /** Confirmation links opened (POST /auth/verify). */
  verifyPerIp: [30, 60_000],
  /** Password reset requests, per network and per address (counted for unknown addresses too). */
  resetRequestPerIp: [10, 60 * 60_000],
  resetRequestPerAddress: [3, 60 * 60_000],
  /** New passwords set with a reset link. */
  resetPerIp: [20, 60_000],
  /**
   * "Already registered" hints per recipient; more are dropped silently. A
   * pot of its own, so registration attempts by strangers can never use up
   * the owner's reset e-mails (R5-M2). Reset e-mails are bounded by
   * resetRequestPerAddress, confirmation e-mails by account creation.
   */
  registeredHintPerAddress: [1, 24 * 60 * 60_000],
  replayPerAccount: [30, 60_000],
  savePerAccount: [60, 60_000],
  /** Every telemetry request, checked before the session lookup. */
  telemetryPerIp: [120, 60_000],
  /** Telemetry without a valid session (much lower, per IPv4 address / IPv6 /64). */
  telemetryAnonPerIp: [20, 60_000],
  telemetryPerAccount: [60, 60_000],
  /** Public reads, and every authenticated route before its session lookup. */
  readPerIp: [300, 60_000],
} as const;

const json = (status: number, body: unknown, headers?: Record<string, string>): ApiResponse => ({ status, body, headers });
const tooMany = (retryAfterMs: number): ApiResponse =>
  json(429, { ok: false, reason: "rate_limited" }, { "retry-after": String(Math.max(1, Math.ceil(retryAfterMs / 1000))) });
const unauthorized = (): ApiResponse => json(401, { ok: false, reason: "unauthorized" }, { "www-authenticate": "Bearer" });
const invalidCredentials = (): ApiResponse => json(401, { ok: false, reason: "invalid_credentials" });
const busy = (): ApiResponse => json(503, { ok: false, reason: "busy" }, { "retry-after": "1" });

/**
 * Failed logins per (e-mail, client network): 3 free attempts, then 1 s, 2 s,
 * 4 s ... up to 15 min. Only failures count, and the key includes the client
 * network, so nobody can lock the owner out from somewhere else.
 */
export const LOGIN_BACKOFF = { freeFailures: 3, baseDelayMs: 1000, maxDelayMs: 15 * 60_000, forgetAfterMs: 60 * 60_000 };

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
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const accountGuard = new AccountLoginGuard(now, sleep, deps.loginLimits);
  const replayGuard = deps.replayGuard ?? createReplayGuard();
  const background =
    deps.background ??
    ((task: () => Promise<void>) => {
      void task().catch((e) => log("[api] background task failed", e));
    });
  /**
   * Send an account e-mail from a background task. Errors are logged as code
   * only: mail library errors carry recipient addresses (R5-I5).
   */
  const mail = (m: MailMessage): Promise<void> =>
    deps.mailer.send(m).catch((e: unknown) => {
      const err = (e ?? {}) as { code?: unknown; responseCode?: unknown };
      log("[mail] sending failed", { code: err.code ?? "unknown", responseCode: err.responseCode });
    });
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
      // Language of the account e-mails: the client's choice ("locale"),
      // else Accept-Language, else English. Stored with the account.
      const locale = pickMailLocale(b.locale, req.headers["accept-language"]);
      const out = await registerAccount(deps.db, deps.hasher, {
        id: deps.newId(),
        email: b.email,
        username: b.username,
        password: b.password,
        createdAt: now(),
        locale,
      });
      if (out.ok) {
        // Same answer for new and known addresses; the e-mail goes out later.
        const { email, created, accountId } = out;
        background(async () => {
          if (created && accountId) {
            const token = await issueAccountToken(deps.db, deps.tokens, accountId, "verify", now());
            await mail(verifyMail(email, accountLink(deps.accountLinkBase, "verify", token), locale));
          } else {
            // Known address: no new link (a stranger must not be able to make
            // the owner confirm the stranger's password), only a hint to reset.
            // Still unconfirmed: earlier confirmation links stop working, so
            // a stranger's pending link cannot be confirmed by the owner who
            // registers now (R5-L1). The reset link confirms the address.
            const existing = await deps.db.getAccountByEmail(email);
            if (existing && existing.emailVerifiedAt == null) await deps.db.deleteAccountTokens(existing.id, "verify");
            // In the owner's language, not the requester's.
            const ownerLocale = pickMailLocale(existing?.locale, req.headers["accept-language"]);
            if (limiter.registeredHintPerAddress.hit(email)) await mail(alreadyRegisteredMail(email, deps.accountLinkBase, ownerLocale));
            else log("[mail] already-registered hint skipped (limit per address)");
          }
        });
        return json(202, { ok: true });
      }
      return json(out.reason === "username_taken" ? 409 : 422, out);
    }

    if (method === "POST" && path === "/auth/verify") {
      const rl = limited("verifyPerIp", ip);
      if (rl) return rl;
      const b = parseJson(req.body);
      if (!b) return json(400, { ok: false, reason: "bad_request" });
      const accountId = await consumeAccountToken(deps.db, deps.tokens, b.token, "verify", now());
      if (!accountId || !(await deps.db.markEmailVerified(accountId, now()))) {
        return json(400, { ok: false, reason: "invalid_token" });
      }
      return json(200, { ok: true });
    }

    if (method === "POST" && path === "/auth/reset-request") {
      const rl = limited("resetRequestPerIp", ip);
      if (rl) return rl;
      const b = parseJson(req.body);
      if (!b) return json(400, { ok: false, reason: "bad_request" });
      if (typeof b.email !== "string") return json(422, { ok: false, reason: "invalid" });
      // Input that cannot be an account address gets the usual answer, but is
      // neither counted nor looked up (bounded keys, R5-M1).
      const email = emailKey(b.email);
      if (email === null) return json(202, { ok: true });
      // Counted per address whether or not an account exists, so the limit
      // reveals nothing either.
      const rl2 = limited("resetRequestPerAddress", email);
      if (rl2) return rl2;
      // Lookup, token and e-mail run after the answer: same answer and
      // timing for known and unknown addresses.
      background(async () => {
        const account = await deps.db.getAccountByEmail(email);
        if (!account) return;
        const token = await issueAccountToken(deps.db, deps.tokens, account.id, "reset", now());
        const locale = pickMailLocale(account.locale, req.headers["accept-language"]);
        await mail(resetMail(account.email, accountLink(deps.accountLinkBase, "reset", token), locale));
      });
      return json(202, { ok: true });
    }

    if (method === "POST" && path === "/auth/reset") {
      const rl = limited("resetPerIp", ip);
      if (rl) return rl;
      const b = parseJson(req.body);
      if (!b) return json(400, { ok: false, reason: "bad_request" });
      // Checked before the token is used up, so a too short password does not cost the link.
      if (!validPassword(b.password)) return json(422, { ok: false, reason: "invalid_password" });
      const accountId = await consumeAccountToken(deps.db, deps.tokens, b.token, "reset", now());
      if (!accountId) return json(400, { ok: false, reason: "invalid_token" });
      // New password, device-token generation + 1, every session revoked.
      // The token is checked before the (expensive) hash on purpose, so junk
      // tokens never reach the hashing pool; if that pool is overloaded now
      // (503), this link is used up and the owner requests a new one.
      const sessionIds = await setAccountPassword(deps.db, deps.hasher, accountId, b.password);
      if (sessionIds === null) return json(422, { ok: false, reason: "invalid_password" });
      // The link proves control of the address, so the account counts as confirmed.
      await deps.db.markEmailVerified(accountId, now());
      await deps.db.deleteAccountTokens(accountId);
      revoked({ accountId, sessionIds });
      return { status: 204 };
    }

    if (method === "POST" && path === "/auth/login") {
      const rl = limited("loginPerIp", ip);
      if (rl) return rl;
      const b = parseJson(req.body);
      if (!b) return json(400, { ok: false, reason: "bad_request" });
      // Input that cannot belong to any account is refused before any
      // per-account state is read or written (no table filling by probing).
      const emailKey = loginEmailKey(b.email, b.password);
      if (emailKey === null) return invalidCredentials();
      const backoffKey = emailKey + "|" + ip;
      const signDevice = deps.signDevice;
      // The token is checked against the account stored now (id and device
      // generation), so tokens from before a sign-out-everywhere, a password
      // change or a deleted account do not count.
      const known =
        signDevice !== undefined && typeof b.deviceToken === "string"
          ? await verifyDeviceToken(signDevice, b.deviceToken, emailKey, await deps.db.getAccountByEmail(emailKey), now())
          : false;
      const challengeToken =
        typeof b.challengeToken === "string" && b.challengeToken.length <= 4096 ? b.challengeToken : null;
      const challengeRequired = () =>
        json(
          429,
          deps.challengeSiteKey
            ? { ok: false, reason: "rate_limited", challenge: "required", siteKey: deps.challengeSiteKey }
            : { ok: false, reason: "rate_limited", challenge: "required" },
          { "retry-after": "1" },
        );
      let throttled = false;
      let challengePassed = false;
      if (!known && accountGuard.throttled(emailKey) && deps.verifyChallenge) {
        // Throttled account, challenge configured: unknown devices must solve it.
        if (!challengeToken || !(await deps.verifyChallenge(challengeToken, req.ip))) return challengeRequired();
        challengePassed = true;
      }
      // All checks below are synchronous up to the reservation, so parallel
      // requests always see each other's bookings (no check-then-act gap).
      const wait = loginBackoff.retryAfterMs(backoffKey);
      if (wait > 0) return tooMany(wait);
      const kind = known ? "known" : "unknown";
      if (!known) throttled = accountGuard.throttled(emailKey);
      // The account may have become throttled while this request awaited.
      if (throttled && deps.verifyChallenge && !challengePassed) return challengeRequired();
      const capWait = accountGuard.capWaitMs(emailKey, kind, kind === "unknown" && throttled && !deps.verifyChallenge);
      if (capWait > 0) return tooMany(capWait);
      // Fail-closed when the backoff table is full of recent failures.
      if (!loginBackoff.fail(backoffKey)) return tooMany(60_000);
      let reservation: Reservation;
      try {
        reservation = accountGuard.reserve(emailKey, kind);
      } catch (e) {
        if (e instanceof LoginGuardFullError) {
          // Fail-closed: every tracked account is active, no room for a new one.
          loginBackoff.unfail(backoffKey);
          return tooMany(60_000);
        }
        throw e;
      }
      const check = () => login(deps.db, deps.hasher, b.email, b.password);
      let out: Awaited<ReturnType<typeof login>>;
      try {
        // Throttled without a challenge: one check at a time per account, with
        // an exponential pause. Known devices are never queued behind attackers.
        out = kind === "unknown" && throttled && !deps.verifyChallenge ? await accountGuard.serialize(emailKey, check) : await check();
      } catch (e) {
        // No password check happened (queue full, or the hashing pool shed the
        // load): give both bookings back so they do not count as failures.
        if (e instanceof LoginQueueFullError || e instanceof LoginGuardFullError || e instanceof OverloadedError) {
          accountGuard.release(reservation);
          loginBackoff.unfail(backoffKey);
          if (e instanceof OverloadedError) return busy();
          return tooMany(1000);
        }
        throw e;
      }
      if (!out.ok) return invalidCredentials();
      loginBackoff.reset(backoffKey);
      accountGuard.release(reservation);
      const account = await deps.db.getAccountById(out.accountId);
      // Right password, address not confirmed yet: no session. Only someone
      // who knows the password learns this, so it reveals no account.
      if (!account || account.emailVerifiedAt == null) {
        return json(403, { ok: false, reason: "email_unverified" }, { "cache-control": "no-store" });
      }
      const deviceToken =
        signDevice && account
          ? await issueDeviceToken(signDevice, account, emailKey, deps.tokens.randomToken().slice(0, 32), now())
          : null;
      const session = await issueSession(deps.db, deps.tokens, out.accountId, now());
      revoked({ sessionIds: session.evicted });
      const payload = { ok: true, accountId: out.accountId, token: session.token, expiresAt: session.expiresAt };
      return json(200, deviceToken ? { ...payload, deviceToken } : payload, {
        "cache-control": "no-store",
      });
    }

    if (method === "POST" && path === "/auth/logout") {
      const rl = limited("logoutPerIp", ip);
      if (rl) return rl;
      const sessionId = await revokeSession(deps.db, deps.tokens, bearerToken(req.headers["authorization"]));
      if (sessionId) revoked({ sessionIds: [sessionId] });
      return { status: 204 };
    }

    if (method === "POST" && path === "/auth/logout-all") {
      const rl = limited("readPerIp", ip);
      if (rl) return rl;
      const accountId = await sessionAccount(req);
      if (!accountId) return unauthorized();
      // Device tokens first: no window in which an old token still counts.
      await deps.db.revokeDeviceTokens(accountId);
      const sessionIds = await revokeAllSessions(deps.db, accountId);
      revoked({ accountId, sessionIds });
      return { status: 204 };
    }

    if (method === "GET" && (path === "/save" || path === "/save/me")) {
      const ipRl = limited("readPerIp", ip);
      if (ipRl) return ipRl;
      const accountId = await sessionAccount(req);
      if (!accountId) return unauthorized();
      const rl = limited("savePerAccount", accountId);
      if (rl) return rl;
      const save = await loadSave(deps.db, accountId);
      return save ? json(200, save, { "cache-control": "no-store" }) : json(404, { ok: false, reason: "not_found" });
    }

    if (method === "POST" && (path === "/save" || path === "/save/me")) {
      const ipRl = limited("readPerIp", ip);
      if (ipRl) return ipRl;
      const accountId = await sessionAccount(req);
      if (!accountId) return unauthorized();
      const rl = limited("savePerAccount", accountId);
      if (rl) return rl;
      const out = await syncSave(deps.db, accountId, req.body, now());
      return json(out.ok ? 200 : out.reason === "too_large" ? 413 : 422, out);
    }

    if (method === "POST" && path === "/replay") {
      const ipRl = limited("readPerIp", ip);
      if (ipRl) return ipRl;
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
      const rl2 = accountId ? limited("telemetryPerAccount", accountId) : limited("telemetryAnonPerIp", ip);
      if (rl2) return rl2;
      const out = await recordEvent(deps.db, { event: b.event, accountId, payload: b.payload });
      if (!out.ok && out.reason === "login_required") return unauthorized();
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
