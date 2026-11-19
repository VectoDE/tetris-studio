/**
 * Client for the account API of the gateway (issue #18, contract in
 * server/README.md, "E-mail confirmation and password reset"). Every call has
 * a timeout, and every answer is mapped to a small set of outcomes the pages
 * can show; nothing from the server body is ever shown as is.
 */

export type AccountError =
  | { kind: "invalid_credentials" }
  | { kind: "email_unverified" }
  | { kind: "username_taken" }
  /** Registration details refused by the server (e-mail or username). */
  | { kind: "invalid" }
  | { kind: "invalid_password" }
  | { kind: "invalid_token" }
  /** 429. `challenge` is set when a human check is required; `siteKey` when the widget can be shown. */
  | { kind: "rate_limited"; retryAfterS: number | null; challenge?: { siteKey: string | null } }
  | { kind: "busy"; retryAfterS: number | null }
  | { kind: "unauthorized" }
  | { kind: "network" }
  | { kind: "timeout" }
  | { kind: "not_configured" }
  | { kind: "unknown"; status: number };

export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: AccountError };

export interface LoginValue {
  accountId: string;
  token: string;
  expiresAt: number;
  deviceToken: string | null;
}

export interface LoginInput {
  email: string;
  password: string;
  deviceToken?: string | null;
  challengeToken?: string | null;
}

export interface AccountApi {
  register(input: { email: string; username: string; password: string; locale?: "de" | "en" }): Promise<ApiResult<void>>;
  login(input: LoginInput): Promise<ApiResult<LoginValue>>;
  verify(token: string): Promise<ApiResult<void>>;
  resetRequest(email: string): Promise<ApiResult<void>>;
  reset(token: string, password: string): Promise<ApiResult<void>>;
  logout(sessionToken: string): Promise<ApiResult<void>>;
  logoutAll(sessionToken: string): Promise<ApiResult<void>>;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface AccountApiOptions {
  /** API base URL without trailing slash; "" means not configured in this build. */
  baseUrl: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}

export const DEFAULT_TIMEOUT_MS = 15_000;

/** `retry-after` in seconds (delta-seconds only; the API never sends a date). */
export function parseRetryAfter(value: string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const v = value.trim();
  if (!/^\d{1,9}$/.test(v)) return null;
  return Number(v);
}

const reasonOf = (body: unknown): string | undefined =>
  typeof body === "object" && body !== null && typeof (body as { reason?: unknown }).reason === "string"
    ? (body as { reason: string }).reason
    : undefined;

/** Map an error answer (status, parsed JSON body or null, retry-after header) to an outcome. */
export function mapError(status: number, body: unknown, retryAfter: string | null): AccountError {
  const reason = reasonOf(body);
  const retryAfterS = parseRetryAfter(retryAfter);
  switch (status) {
    case 400:
      if (reason === "invalid_token") return { kind: "invalid_token" };
      break;
    case 401:
      return reason === "invalid_credentials" ? { kind: "invalid_credentials" } : { kind: "unauthorized" };
    case 403:
      if (reason === "email_unverified") return { kind: "email_unverified" };
      break;
    case 409:
      if (reason === "username_taken") return { kind: "username_taken" };
      break;
    case 422:
      return reason === "invalid_password" ? { kind: "invalid_password" } : { kind: "invalid" };
    case 429: {
      const b = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
      if (b.challenge === "required") {
        const siteKey = typeof b.siteKey === "string" && /^[\w-]{1,128}$/.test(b.siteKey) ? b.siteKey : null;
        return { kind: "rate_limited", retryAfterS, challenge: { siteKey } };
      }
      return { kind: "rate_limited", retryAfterS };
    }
    case 503:
      return { kind: "busy", retryAfterS };
  }
  return { kind: "unknown", status };
}

/** Parse a successful login body; null if it lacks a field (treated as an unknown error). */
export function parseLogin(body: unknown): LoginValue | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.accountId !== "string" || typeof b.token !== "string" || typeof b.expiresAt !== "number") return null;
  return {
    accountId: b.accountId,
    token: b.token,
    expiresAt: b.expiresAt,
    deviceToken: typeof b.deviceToken === "string" ? b.deviceToken : null,
  };
}

export function createAccountApi(opts: AccountApiOptions): AccountApi {
  const base = opts.baseUrl.replace(/\/+$/, "");
  const doFetch: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function post(
    path: string,
    body: unknown,
    okStatus: number[],
    bearer?: string,
  ): Promise<{ ok: true; body: unknown } | { ok: false; error: AccountError }> {
    if (base === "") return { ok: false, error: { kind: "not_configured" } };
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (bearer) headers.authorization = `Bearer ${bearer}`;
      const res = await doFetch(`${base}${path}`, {
        method: "POST",
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
        // Bearer tokens only: no cookies, no referrer, no cache.
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        mode: "cors",
      });
      const text = await res.text();
      let parsed: unknown = null;
      if (text !== "") {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = null;
        }
      }
      if (okStatus.includes(res.status)) return { ok: true, body: parsed };
      return { ok: false, error: mapError(res.status, parsed, res.headers.get("retry-after")) };
    } catch {
      return { ok: false, error: timedOut ? { kind: "timeout" } : { kind: "network" } };
    } finally {
      clearTimeout(timer);
    }
  }

  const done = (r: { ok: true } | { ok: false; error: AccountError }): ApiResult<void> =>
    r.ok ? { ok: true, value: undefined } : { ok: false, error: r.error };

  return {
    async register(input) {
      return done(await post("/auth/register", input, [200, 202]));
    },
    async login(input) {
      const body: Record<string, string> = { email: input.email, password: input.password };
      if (input.deviceToken) body.deviceToken = input.deviceToken;
      if (input.challengeToken) body.challengeToken = input.challengeToken;
      const r = await post("/auth/login", body, [200]);
      if (!r.ok) return r;
      const value = parseLogin(r.body);
      return value ? { ok: true, value } : { ok: false, error: { kind: "unknown", status: 200 } };
    },
    async verify(token) {
      return done(await post("/auth/verify", { token }, [200]));
    },
    async resetRequest(email) {
      return done(await post("/auth/reset-request", { email }, [200, 202]));
    },
    async reset(token, password) {
      return done(await post("/auth/reset", { token, password }, [200, 204]));
    },
    async logout(sessionToken) {
      return done(await post("/auth/logout", undefined, [200, 204], sessionToken));
    },
    async logoutAll(sessionToken) {
      return done(await post("/auth/logout-all", undefined, [200, 204], sessionToken));
    },
  };
}
