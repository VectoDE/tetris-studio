/** Types for gateway-origin.mjs (imported by vite.config.ts and its tests). */
type Env = Record<string, string | undefined>;
export function gatewayOrigin(raw: string | undefined): string | null;
export function apiBaseUrl(gatewayRaw: string | undefined, apiRaw: string | undefined): string | null;
export function apiOrigin(gatewayRaw: string | undefined, apiRaw: string | undefined): string | null;
export const BASE_CONNECT_SRC: string;
export const TURNSTILE_ORIGIN: string;
export const SCRIPT_SRC: string;
export const FRAME_SRC: string;
export function connectSrc(gatewayRaw: string | undefined, apiRaw?: string | undefined): string;
export function connectSrcFromEnv(env?: Env): string;
export function apiBaseUrlFromEnv(env?: Env): string;
export function tauriCspPatch(env?: Env): {
  app: { security: { csp: { "connect-src": string; "script-src": string; "frame-src": string } } };
};
export function tauriConfCsp(): Record<string, string>;
export function basePath(raw: string | undefined): string;
export function basePathFromEnv(env?: Env): string;
