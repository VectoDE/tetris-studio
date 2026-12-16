import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";
import type { Hasher } from "../../src/server/accountService";
import { ConcurrencyGate } from "../../src/server/concurrency";
import { deriveForVerify } from "../../src/server/passwordCost";

const KEYLEN = 64;

/**
 * OWASP Password Storage Cheat Sheet, scrypt option "N=2^15, r=8, p=3"
 * (32 MiB per hash). Parameters are stored in the hash string, so they can be
 * raised later; `needsRehash` upgrades old hashes on the next good login.
 */
export const SCRYPT_PARAMS = { N: 2 ** 15, r: 8, p: 3 } as const;
/** Must exceed 128 * N * r of the largest accepted parameters (N=2^16, r=8 = 64 MiB). */
const MAXMEM = 128 * 1024 * 1024;

/**
 * At most 4 hashes run at once (memory: 4 x 32 MiB) and at most 32 wait for a
 * slot. Beyond that `OverloadedError` is thrown and the API answers 503, so a
 * login flood cannot build an unbounded queue (memory, latency for everyone).
 */
export const HASH_GATE = new ConcurrencyGate(4, 32, "password hashing");

/** Raw scrypt (no gate); callers take exactly one HASH_GATE slot per hash/verify. */
function derive(password: string, salt: Buffer, keylen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, keylen, { ...opts, maxmem: MAXMEM }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

interface Parsed {
  N: number;
  r: number;
  p: number;
  salt: Buffer;
  hash: Buffer;
}

/**
 * Formats:
 * - current: `scrypt$N=32768,r=8,p=3$<salt hex>$<hash hex>`
 * - legacy (Node defaults N=16384, r=8, p=1): `scrypt$<salt hex>$<hash hex>`
 */
function parse(stored: string): Parsed | null {
  const parts = stored.split("$");
  if (parts[0] !== "scrypt") return null;
  if (parts.length === 3) {
    return { N: 16384, r: 8, p: 1, salt: Buffer.from(parts[1], "hex"), hash: Buffer.from(parts[2], "hex") };
  }
  if (parts.length !== 4) return null;
  const m = /^N=(\d+),r=(\d+),p=(\d+)$/.exec(parts[1]);
  if (!m) return null;
  const [N, r, p] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // Refuse parameters that would exceed the memory cap or be absurdly weak.
  if (N < 2 ** 14 || N > 2 ** 16 || r < 1 || r > 8 || p < 1 || p > 16) return null;
  return { N, r, p, salt: Buffer.from(parts[2], "hex"), hash: Buffer.from(parts[3], "hex") };
}

/** Production password hasher using scrypt with a per-password random salt. */
export const scryptHasher: Hasher = {
  async hash(password: string): Promise<string> {
    const salt = randomBytes(16);
    const { N, r, p } = SCRYPT_PARAMS;
    const derived = await HASH_GATE.run(() => derive(password, salt, KEYLEN, { N, r, p }));
    return `scrypt$N=${N},r=${r},p=${p}$${salt.toString("hex")}$${derived.toString("hex")}`;
  },

  async verify(password: string, stored: string): Promise<boolean> {
    const parsed = parse(stored);
    if (!parsed || parsed.salt.length < 16 || parsed.hash.length < 32 || parsed.hash.length > 128) return false;
    // Legacy hashes are topped up to the current cost (timing), real and
    // padding derivation share one gate slot (load shedding), see deriveForVerify.
    const padSalt = randomBytes(16);
    let first = true;
    const derived = await deriveForVerify(
      HASH_GATE,
      (c) => {
        const salt = first ? parsed.salt : padSalt;
        first = false;
        return derive(password, salt, parsed.hash.length, c);
      },
      { N: parsed.N, r: parsed.r, p: parsed.p },
      SCRYPT_PARAMS,
    );
    return derived.length === parsed.hash.length && timingSafeEqual(derived, parsed.hash);
  },

  needsRehash(stored: string): boolean {
    const parsed = parse(stored);
    if (!parsed) return true;
    return parsed.N !== SCRYPT_PARAMS.N || parsed.r !== SCRYPT_PARAMS.r || parsed.p !== SCRYPT_PARAMS.p;
  },
};
