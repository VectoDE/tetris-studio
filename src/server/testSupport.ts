/**
 * Shared helpers for server unit tests (not used at runtime). Web Crypto keeps
 * these free of Node-only imports.
 */
import type { Hasher } from "./accountService";
import type { TokenCrypto } from "./sessionService";

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

export const testTokens: TokenCrypto = {
  randomToken: () => hex(crypto.getRandomValues(new Uint8Array(32))),
  hashToken: async (t) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))),
};

/** Deterministic fake hasher that also counts verify calls (timing-equalisation checks). */
export function fakeHasher(): Hasher & { verifyCalls: number } {
  const h = {
    verifyCalls: 0,
    async hash(pw: string) {
      return `fake:${pw}`;
    },
    async verify(pw: string, hash: string) {
      h.verifyCalls++;
      return hash === `fake:${pw}`;
    },
  };
  return h;
}
