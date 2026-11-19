import { defineConfig } from "vitest/config";
import type { Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import {
  FRAME_SRC,
  SCRIPT_SRC,
  apiBaseUrlFromEnv,
  basePathFromEnv,
  connectSrcFromEnv,
} from "./scripts/gateway-origin.mjs";

/** Public path of the build (BASE_PATH, default "/"; see scripts/gateway-origin.mjs). */
const BASE = basePathFromEnv();
/** basePath() allows only [A-Za-z0-9._~-/], so "." is the only regex character to escape. */
const escapeRe = (s: string) => s.replace(/\./g, "\\.");

/**
 * Content-Security-Policy for the production build (no 'unsafe-inline' /
 * 'unsafe-eval'). Injected only at build time because the Vite dev server
 * injects inline <style> tags for HMR. frame-ancestors cannot be set via
 * <meta>; the hosting layer must send it as a header.
 */
const CSP = [
  "default-src 'self'",
  // Turnstile (human check on throttled logins): loader script and widget
  // frame from https://challenges.cloudflare.com only, no inline or eval.
  `script-src ${SCRIPT_SRC}`,
  `frame-src ${FRAME_SRC}`,
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  // ipc: is the Tauri desktop bridge; harmless in browsers. The multiplayer
  // gateway (wss://) and the HTTP API (https://, derived from GATEWAY_URL or
  // set with API_URL) come from the environment at build time.
  `connect-src ${connectSrcFromEnv()}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");

function cspMeta(): Plugin {
  return {
    name: "csp-meta",
    apply: "build",
    transformIndexHtml(html) {
      return html.replace("<head>", `<head>
    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`);
    },
  };
}

export default defineConfig({
  base: BASE,
  // Unknown paths (the /account/* pages) get index.html in dev and preview.
  appType: "spa",
  define: {
    // Base URL of the account API ("" = not configured in this build).
    __API_BASE__: JSON.stringify(apiBaseUrlFromEnv()),
  },
  build: {
    target: "es2022",
    outDir: "dist",
  },
  plugins: [
    cspMeta(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.svg", "apple-touch-icon.png"],
      manifest: {
        name: "Tetris Studio Release",
        short_name: "Tetris Studio",
        description: "A modern, deterministic Tetris with retro aesthetics, online versus and live-service progression.",
        theme_color: "#0b0d1a",
        background_color: "#0b0d1a",
        display: "standalone",
        orientation: "any",
        start_url: "./",
        scope: "./",
        icons: [
          { src: "pwa-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa-512x512.png", sizes: "512x512", type: "image/png" },
          { src: "maskable-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,png,svg,woff2}"],
        cleanupOutdatedCaches: true,
        // Offline and installed app: the account pages are served from the
        // cached index.html (the client routes them itself).
        navigateFallback: "index.html",
        navigateFallbackAllowlist: [new RegExp(`^${escapeRe(BASE)}account(?:/|$)`)],
      },
    }),
  ],
  test: {
    globals: true,
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
