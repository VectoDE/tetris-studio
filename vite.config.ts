import { defineConfig } from "vitest/config";
import type { Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { connectSrcFromEnv } from "./scripts/gateway-origin.mjs";

/**
 * Content-Security-Policy for the production build (no 'unsafe-inline' /
 * 'unsafe-eval'). Injected only at build time because the Vite dev server
 * injects inline <style> tags for HMR. frame-ancestors cannot be set via
 * <meta>; the hosting layer must send it as a header.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  // ipc: is the Tauri desktop bridge; harmless in browsers. The multiplayer
  // gateway (wss://) comes from GATEWAY_URL at build time.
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
  base: "./",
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
      },
    }),
  ],
  test: {
    globals: true,
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
