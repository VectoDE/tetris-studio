/**
 * CORS for the HTTP API (issue #18). Transport-agnostic: the server package
 * passes method, the relevant request headers and the client address, and
 * merges the returned headers into its answer.
 *
 * Rules:
 * - Only origins on the allowlist (ALLOWED_ORIGINS, the same list as for
 *   WebSockets) get `Access-Control-Allow-Origin`, always with exactly that
 *   origin, never `*`. `null` (sandboxed frames, file:) is never allowed.
 * - No `Access-Control-Allow-Credentials`: the API uses bearer tokens in the
 *   `authorization` header, never cookies.
 * - Preflight (`OPTIONS`): `204` with GET/POST, `content-type, authorization`
 *   and a 10 min cache. A preflight asking for anything else gets no CORS
 *   headers, so the browser refuses the real request. Preflights count
 *   against a per-IP limit (IPv6 per /64).
 * - `retry-after` is exposed, so the web client can show when to retry.
 * - Every answer carries `Vary: Origin`, because the CORS headers depend on it.
 */
import { rateLimitKey } from "./clientAddress";
import { RateLimiter } from "./rateLimit";

export const CORS_ALLOWED_METHODS = ["GET", "POST"] as const;
export const CORS_ALLOWED_HEADERS = ["content-type", "authorization"] as const;
export const CORS_EXPOSED_HEADERS = ["retry-after"] as const;
/** Seconds a browser may cache a preflight answer. */
export const CORS_MAX_AGE_S = 600;
/** Preflights per IPv4 address / IPv6 /64 and minute. */
export const PREFLIGHT_LIMIT: { limit: number; windowMs: number } = { limit: 120, windowMs: 60_000 };

export interface CorsRequest {
  method: string;
  /** `Origin` request header, if any. */
  origin?: string;
  /** `Access-Control-Request-Method` (preflight only). */
  requestMethod?: string;
  /** `Access-Control-Request-Headers` (preflight only), comma-separated. */
  requestHeaders?: string;
  /** Client address (already proxy-resolved). */
  ip: string;
}

export type CorsResult =
  /** Answer the request directly (preflight) with this status and these headers. */
  | { kind: "preflight"; status: number; headers: Record<string, string> }
  /** Pass the request on and add these headers to its answer. */
  | { kind: "actual"; headers: Record<string, string> };

export interface CorsOptions {
  allowedOrigins: Iterable<string>;
  now?: () => number;
  preflightLimit?: { limit: number; windowMs: number };
}

/** Parse a comma-separated origin list (as in ALLOWED_ORIGINS); empty entries are dropped. */
export function parseOrigins(raw: string): Set<string> {
  return new Set(
    raw
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean),
  );
}

export function createCors(opts: CorsOptions): (req: CorsRequest) => CorsResult {
  const allowed = new Set([...opts.allowedOrigins].filter((o) => o !== "null" && o !== "*"));
  const preflights = new RateLimiter(opts.preflightLimit ?? PREFLIGHT_LIMIT, opts.now);
  const vary = { vary: "Origin" };

  const isAllowed = (origin: string | undefined): origin is string => origin !== undefined && allowed.has(origin);

  return (req) => {
    if (req.method === "OPTIONS") {
      const key = rateLimitKey(req.ip);
      if (!preflights.hit(key)) {
        const retry = Math.max(1, Math.ceil(preflights.retryAfterMs(key) / 1000));
        return { kind: "preflight", status: 429, headers: { ...vary, "retry-after": String(retry) } };
      }
      if (!isAllowed(req.origin) || !preflightAcceptable(req.requestMethod, req.requestHeaders)) {
        return { kind: "preflight", status: 204, headers: { ...vary } };
      }
      return {
        kind: "preflight",
        status: 204,
        headers: {
          ...vary,
          "access-control-allow-origin": req.origin,
          "access-control-allow-methods": CORS_ALLOWED_METHODS.join(", "),
          "access-control-allow-headers": CORS_ALLOWED_HEADERS.join(", "),
          "access-control-max-age": String(CORS_MAX_AGE_S),
        },
      };
    }
    if (!isAllowed(req.origin)) return { kind: "actual", headers: { ...vary } };
    return {
      kind: "actual",
      headers: {
        ...vary,
        "access-control-allow-origin": req.origin,
        "access-control-expose-headers": CORS_EXPOSED_HEADERS.join(", "),
      },
    };
  };
}

function preflightAcceptable(method: string | undefined, headers: string | undefined): boolean {
  if (method === undefined || !(CORS_ALLOWED_METHODS as readonly string[]).includes(method.trim())) return false;
  if (headers === undefined || headers.trim() === "") return true;
  return headers
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
    .every((h) => (CORS_ALLOWED_HEADERS as readonly string[]).includes(h));
}
