import { describe, expect, it } from "vitest";
import { DEVICE_KEY, SESSION_KEY, createTokenStore, type StorageLike } from "./tokenStore";

class MemoryStorage implements StorageLike {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

const throwing: StorageLike = {
  getItem() {
    throw new Error("SecurityError");
  },
  setItem() {
    throw new Error("QuotaExceededError");
  },
  removeItem() {
    throw new Error("SecurityError");
  },
};

const SESSION = { accountId: "acc-1", token: "t".repeat(64), expiresAt: 10_000 };

describe("token store", () => {
  it("keeps the session token in sessionStorage and the device token in localStorage", () => {
    const session = new MemoryStorage();
    const local = new MemoryStorage();
    const store = createTokenStore(
      () => session,
      () => local,
    );
    expect(store.setSession(SESSION)).toBe(true);
    expect(store.setDeviceToken("device-1")).toBe(true);
    expect(session.data.has(SESSION_KEY)).toBe(true);
    expect(session.data.has(DEVICE_KEY)).toBe(false);
    expect(local.data.get(DEVICE_KEY)).toBe("device-1");
    expect(local.data.has(SESSION_KEY)).toBe(false);
    expect(store.getSession(5_000)).toEqual(SESSION);
    expect(store.getDeviceToken()).toBe("device-1");
    store.clearSession();
    store.clearDeviceToken();
    expect(store.getSession(5_000)).toBeNull();
    expect(store.getDeviceToken()).toBeNull();
  });

  it("drops an expired session", () => {
    const session = new MemoryStorage();
    const store = createTokenStore(
      () => session,
      () => new MemoryStorage(),
    );
    store.setSession(SESSION);
    expect(store.getSession(10_000)).toBeNull();
    expect(session.data.has(SESSION_KEY)).toBe(false);
  });

  it("treats damaged entries as missing", () => {
    const session = new MemoryStorage();
    const local = new MemoryStorage();
    const store = createTokenStore(
      () => session,
      () => local,
    );
    const damaged = [
      "{",
      "null",
      "[]",
      '{"token":"x"}',
      '{"accountId":"a","token":"","expiresAt":1e9}',
      '{"accountId":"a","token":"t","expiresAt":"9"}',
    ];
    for (const raw of damaged) {
      session.data.set(SESSION_KEY, raw);
      expect(store.getSession(0)).toBeNull();
    }
    local.data.set(DEVICE_KEY, "x".repeat(5000));
    expect(store.getDeviceToken()).toBeNull();
  });

  it("never throws when storage throws or is missing", () => {
    const sources: Array<() => StorageLike | null> = [
      () => throwing,
      () => null,
      () => {
        throw new Error("blocked");
      },
    ];
    for (const src of sources) {
      const store = createTokenStore(src, src);
      expect(store.setSession(SESSION)).toBe(false);
      expect(store.getSession(0)).toBeNull();
      expect(store.setDeviceToken("d")).toBe(false);
      expect(store.getDeviceToken()).toBeNull();
      expect(() => store.clearSession()).not.toThrow();
      expect(() => store.clearDeviceToken()).not.toThrow();
    }
  });
});
