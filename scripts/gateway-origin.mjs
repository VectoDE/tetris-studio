// Gateway and account-API endpoints for the Content-Security-Policy.
//
// Set GATEWAY_URL at build time (e.g. `wss://play.example.com`). The same value
// is used by the web build (vite.config.ts) and the desktop build (Tauri,
// `--config` merge file printed by `node scripts/gateway-origin.mjs --tauri`).
// Only wss:// is accepted, plus ws:// for localhost during development.
//
// The HTTP API (accounts, issue #18) runs on the same server as the gateway,
// so its address is derived from GATEWAY_URL (wss -> https, ws -> http for
// localhost). API_URL overrides it when the API sits elsewhere (https://, or
// http:// for localhost only). Both origins end up in connect-src.
//
// Cloudflare Turnstile (human check on throttled logins) needs exactly
// script-src and frame-src for https://challenges.cloudflare.com, nothing more.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const isLocal = (url) => url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";

/**
 * @param {string | undefined} raw
 * @returns {string | null} the origin (scheme://host[:port]) or null when unset
 */
export function gatewayOrigin(raw) {
  if (raw === undefined || raw.trim() === "") return null;
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error(`GATEWAY_URL is not a valid URL: ${raw}`);
  }
  if (url.protocol !== "wss:" && !(url.protocol === "ws:" && isLocal(url))) {
    throw new Error("GATEWAY_URL must use wss:// (ws:// only for localhost)");
  }
  if (url.username || url.password) throw new Error("GATEWAY_URL must not contain credentials");
  return url.origin;
}

/**
 * Base URL of the HTTP API (no trailing slash): API_URL if set, otherwise
 * derived from GATEWAY_URL. Null when neither is set.
 * @param {string | undefined} gatewayRaw
 * @param {string | undefined} apiRaw
 * @returns {string | null}
 */
export function apiBaseUrl(gatewayRaw, apiRaw) {
  if (apiRaw !== undefined && apiRaw.trim() !== "") {
    let url;
    try {
      url = new URL(apiRaw.trim());
    } catch {
      throw new Error(`API_URL is not a valid URL: ${apiRaw}`);
    }
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal(url))) {
      throw new Error("API_URL must use https:// (http:// only for localhost)");
    }
    if (url.username || url.password) throw new Error("API_URL must not contain credentials");
    if (url.search || url.hash) throw new Error("API_URL must not contain a query or a fragment");
    return url.origin + url.pathname.replace(/\/+$/, "");
  }
  const gateway = gatewayOrigin(gatewayRaw);
  if (!gateway) return null;
  // gatewayOrigin only lets ws:// through for localhost.
  return gateway.replace(/^wss:/, "https:").replace(/^ws:/, "http:");
}

/**
 * @param {string | undefined} gatewayRaw
 * @param {string | undefined} apiRaw
 * @returns {string | null} origin of the HTTP API, or null when unset
 */
export function apiOrigin(gatewayRaw, apiRaw) {
  const base = apiBaseUrl(gatewayRaw, apiRaw);
  return base ? new URL(base).origin : null;
}

/** Base connect-src shared by web and desktop builds (ipc: is the Tauri bridge). */
export const BASE_CONNECT_SRC = "'self' ipc: http://ipc.localhost";

/** Origin of Cloudflare Turnstile (script and widget frame). */
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";
/** script-src: own scripts plus the Turnstile loader; no inline, no eval. */
export const SCRIPT_SRC = `'self' ${TURNSTILE_ORIGIN}`;
/** frame-src: only the Turnstile widget. */
export const FRAME_SRC = TURNSTILE_ORIGIN;

/** connect-src value including the configured gateway and API, if any. */
export function connectSrc(gatewayRaw, apiRaw) {
  const parts = [BASE_CONNECT_SRC];
  const gateway = gatewayOrigin(gatewayRaw);
  if (gateway) parts.push(gateway);
  const api = apiOrigin(gatewayRaw, apiRaw);
  if (api) parts.push(api);
  return parts.join(" ");
}

/** connect-src for the current build, from GATEWAY_URL and API_URL. */
export function connectSrcFromEnv(env = process.env) {
  return connectSrc(env.GATEWAY_URL, env.API_URL);
}

/** API base URL for the current build, from GATEWAY_URL and API_URL ("" when unset). */
export function apiBaseUrlFromEnv(env = process.env) {
  return apiBaseUrl(env.GATEWAY_URL, env.API_URL) ?? "";
}

/** Tauri config merge patch (`tauri build --config <json>`). */
export function tauriCspPatch(env = process.env) {
  return {
    app: {
      security: {
        csp: { "connect-src": connectSrcFromEnv(env), "script-src": SCRIPT_SRC, "frame-src": FRAME_SRC },
      },
    },
  };
}

/** The CSP checked into src-tauri/tauri.conf.json (used by the tests). */
export function tauriConfCsp() {
  const conf = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  return conf.app.security.csp;
}

/**
 * Public path of the web build (BASE_PATH, default "/"). Absolute on purpose:
 * the account pages live at <base>account/..., and relative asset URLs would
 * resolve below /account/ there. Hosting under a sub-path: BASE_PATH=/game/
 * (and ACCOUNT_LINK_BASE=https://host/game on the server).
 */
export function basePath(raw) {
  const value = raw === undefined || raw.trim() === "" ? "/" : raw.trim();
  const dotSegment = value.split("/").some((seg) => seg === "." || seg === "..");
  if (!/^\/(?:[A-Za-z0-9._~-]+\/)*$/.test(value) || dotSegment) throw new Error('BASE_PATH must start and end with "/", e.g. /game/');
  return value;
}

export function basePathFromEnv(env = process.env) {
  return basePath(env.BASE_PATH);
}

// CLI: print a Tauri config merge patch for `tauri build --config <json>`.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--tauri")) {
    if (!gatewayOrigin(process.env.GATEWAY_URL)) {
      console.error("warning: GATEWAY_URL is not set; the desktop build cannot reach a multiplayer gateway");
    }
    process.stdout.write(JSON.stringify(tauriCspPatch()));
  } else {
    process.stdout.write(`${connectSrcFromEnv()}\n`);
  }
}
