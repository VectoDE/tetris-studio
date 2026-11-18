// Gateway endpoint for the Content-Security-Policy `connect-src`.
//
// Set GATEWAY_URL at build time (e.g. `wss://play.example.com`). The same value
// is used by the web build (vite.config.ts) and the desktop build (Tauri,
// `--config` merge file printed by `node scripts/gateway-origin.mjs --tauri`).
// Only wss:// is accepted, plus ws:// for localhost during development.

import { pathToFileURL } from "node:url";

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
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (url.protocol !== "wss:" && !(url.protocol === "ws:" && local)) {
    throw new Error("GATEWAY_URL must use wss:// (ws:// only for localhost)");
  }
  if (url.username || url.password) throw new Error("GATEWAY_URL must not contain credentials");
  return url.origin;
}

/** Base connect-src shared by web and desktop builds (ipc: is the Tauri bridge). */
export const BASE_CONNECT_SRC = "'self' ipc: http://ipc.localhost";

/** connect-src value including the configured gateway, if any. */
export function connectSrc(raw) {
  const origin = gatewayOrigin(raw);
  return origin ? `${BASE_CONNECT_SRC} ${origin}` : BASE_CONNECT_SRC;
}

/** connect-src for the current build, from the GATEWAY_URL environment variable. */
export function connectSrcFromEnv() {
  return connectSrc(process.env.GATEWAY_URL);
}

// CLI: print a Tauri config merge patch for `tauri build --config <json>`.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--tauri")) {
    const value = connectSrc(process.env.GATEWAY_URL);
    if (!gatewayOrigin(process.env.GATEWAY_URL)) {
      console.error("warning: GATEWAY_URL is not set; the desktop build cannot reach a multiplayer gateway");
    }
    process.stdout.write(JSON.stringify({ app: { security: { csp: { "connect-src": value } } } }));
  } else {
    process.stdout.write(`${connectSrc(process.env.GATEWAY_URL)}\n`);
  }
}
