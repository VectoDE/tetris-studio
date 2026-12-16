/**
 * Where the account tokens live (issue #18, owner decision d):
 * - session token in sessionStorage: gone with the tab, never shared between
 *   tabs, not readable by other origins;
 * - device token in localStorage: it only marks this device as known for the
 *   login limits, it is no credential on its own.
 * Storage can be missing or throw (private mode, blocked site data, quota);
 * every access is wrapped, and a failure behaves like "nothing stored".
 */

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface Session {
  accountId: string;
  token: string;
  /** Expiry in ms since the epoch, as returned by the server. */
  expiresAt: number;
}

export interface TokenStore {
  getSession(now?: number): Session | null;
  setSession(s: Session): boolean;
  clearSession(): void;
  getDeviceToken(): string | null;
  setDeviceToken(token: string): boolean;
  clearDeviceToken(): void;
}

export const SESSION_KEY = "tetris.account.session";
export const DEVICE_KEY = "tetris.account.device";

/** Storage getter: reading window.sessionStorage itself can throw (blocked site data). */
type StorageSource = () => StorageLike | null | undefined;

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function parseSession(raw: string | null): Session | null {
  if (raw === null) return null;
  const v = safe<unknown>(() => JSON.parse(raw), null);
  if (typeof v !== "object" || v === null) return null;
  const s = v as Record<string, unknown>;
  if (typeof s.accountId !== "string" || typeof s.token !== "string" || typeof s.expiresAt !== "number") return null;
  if (s.token === "" || !Number.isFinite(s.expiresAt)) return null;
  return { accountId: s.accountId, token: s.token, expiresAt: s.expiresAt };
}

export function createTokenStore(session: StorageSource, local: StorageSource): TokenStore {
  const get = (src: StorageSource, key: string) => safe(() => src()?.getItem(key) ?? null, null);
  const set = (src: StorageSource, key: string, value: string) =>
    safe(() => {
      const s = src();
      if (!s) return false;
      s.setItem(key, value);
      return true;
    }, false);
  const remove = (src: StorageSource, key: string) => safe(() => src()?.removeItem(key), undefined);

  return {
    getSession(now = Date.now()) {
      const s = parseSession(get(session, SESSION_KEY));
      if (!s) return null;
      if (s.expiresAt <= now) {
        remove(session, SESSION_KEY);
        return null;
      }
      return s;
    },
    setSession(s) {
      return set(session, SESSION_KEY, JSON.stringify({ accountId: s.accountId, token: s.token, expiresAt: s.expiresAt }));
    },
    clearSession() {
      remove(session, SESSION_KEY);
    },
    getDeviceToken() {
      const t = get(local, DEVICE_KEY);
      return t && t.length <= 4096 ? t : null;
    },
    setDeviceToken(token) {
      return set(local, DEVICE_KEY, token);
    },
    clearDeviceToken() {
      remove(local, DEVICE_KEY);
    },
  };
}

/** The store for the browser: window.sessionStorage and window.localStorage, read lazily. */
export function browserTokenStore(): TokenStore {
  return createTokenStore(
    () => (typeof window === "undefined" ? null : window.sessionStorage),
    () => (typeof window === "undefined" ? null : window.localStorage),
  );
}
