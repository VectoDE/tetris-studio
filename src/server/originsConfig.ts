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
 * Warning for production without TRUST_PROXY while requests arrive with
 * X-Forwarded-For: then every client counts as the proxy's address and the
 * per-IP limits act globally (R6-M1). Returns the text once, then undefined.
 */
export function createProxyHint(production: boolean, trustProxyHops: number): (xff: unknown) => string | undefined {
  let warned = !production || trustProxyHops > 0;
  return (xff) => {
    if (warned || xff === undefined) return undefined;
    warned = true;
    return "[net] requests carry X-Forwarded-For but TRUST_PROXY is 0: all clients share the proxy's address and the per-IP limits act globally; set TRUST_PROXY to the number of proxies (see server/README.md)";
  };
}
