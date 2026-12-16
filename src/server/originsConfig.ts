import { parseOrigins } from "./cors";

/** Origins of the desktop app (Tauri), allowed in every environment. */
export const TAURI_ORIGINS = ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"] as const;
/** The Vite dev server; allowed by default outside production only. */
export const DEV_ORIGIN = "http://localhost:5173";

/**
 * Browser origins allowed to open a WebSocket and to call the HTTP API
 * cross-origin. ALLOWED_ORIGINS replaces the default completely. Without it,
 * production allows only the desktop app (no localhost dev server) and
 * returns a warning, because the web client then cannot use the API from
 * another origin (fail-closed, R6-M1).
 */
export function allowedOriginsFromEnv(env: Record<string, string | undefined>): { origins: Set<string>; warning?: string } {
  const raw = env.ALLOWED_ORIGINS?.trim();
  if (raw) return { origins: parseOrigins(raw) };
  if (env.NODE_ENV === "production") {
    return {
      origins: new Set(TAURI_ORIGINS),
      warning:
        "[cors] ALLOWED_ORIGINS not set in production: only the desktop app may connect; set it to the web client's origin (see server/README.md)",
    };
  }
  return { origins: new Set([DEV_ORIGIN, ...TAURI_ORIGINS]) };
}

/**
 * Production warnings about a TRUST_PROXY that does not match the traffic,
 * each returned once, then undefined:
 * - TRUST_PROXY is 0 but requests carry X-Forwarded-For: every client counts
 *   as the proxy's address and the per-IP limits act globally (R6-M1).
 * - TRUST_PROXY is above 0 but a request arrives without the header: the
 *   gateway is reachable without the proxy, or the proxy does not set the
 *   header, so clients may forge their address (R7-L1). Requests from the
 *   loopback interface (the container's own health check) never count, so
 *   they cannot use up this one-time warning (R8-L1).
 */
export function isLoopback(remote: string | undefined): boolean {
  if (!remote) return false;
  const a = remote.toLowerCase();
  return a === "::1" || /^(::ffff:)?127\./.test(a);
}

export function createProxyHint(
  production: boolean,
  trustProxyHops: number,
): (xff: unknown, remote?: string) => string | undefined {
  let warnedMissing = !production || trustProxyHops > 0;
  let warnedUnused = !production || trustProxyHops === 0;
  return (xff, remote) => {
    if (!warnedMissing && xff !== undefined) {
      warnedMissing = true;
      return "[net] requests carry X-Forwarded-For but TRUST_PROXY is 0: all clients share the proxy's address and the per-IP limits act globally; set TRUST_PROXY to the number of proxies (see server/README.md)";
    }
    if (!warnedUnused && xff === undefined && !isLoopback(remote)) {
      warnedUnused = true;
      return "[net] TRUST_PROXY is set but a request arrived without X-Forwarded-For: the gateway is reachable around the proxy, or the proxy does not set the header; then clients can forge their address (see server/README.md, reverse proxy)";
    }
    return undefined;
  };
}
