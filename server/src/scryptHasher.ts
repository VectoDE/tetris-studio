import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { Hasher } from "../../src/server/accountService";

const scryptAsync = promisify(scrypt);
const KEYLEN = 64;

/** Production password hasher using scrypt with a per-password random salt. */
export const scryptHasher: Hasher = {
  async hash(password: string): Promise<string> {
    const salt = randomBytes(16);
    const derived = (await scryptAsync(password, salt, KEYLEN)) as Buffer;
    return `scrypt$${salt.toString("hex")}$${derived.toString("hex")}`;
  },

  async verify(password: string, stored: string): Promise<boolean> {
    const [scheme, saltHex, hashHex] = stored.split("$");
    if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
    const salt = Buffer.from(saltHex, "hex");
    const expected = Buffer.from(hashHex, "hex");
    const derived = (await scryptAsync(password, salt, expected.length)) as Buffer;
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  },
};
