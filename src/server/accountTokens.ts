import type { AccountTokenPurpose, Database } from "./db";
import type { TokenCrypto } from "./sessionService";

/**
 * One-time tokens for e-mail confirmation and password reset (issue #18).
 *
 * - The token is 32 random bytes (64 hex characters, {@link TokenCrypto.randomToken});
 *   only its SHA-256 is stored, so a database leak hands out no usable link.
 * - It expires (confirmation 24 h, reset 30 min) and works once: using it
 *   deletes it, and a new token of the same purpose replaces the old one.
 * - Unconfirmed accounts are deleted 24 h after registration, which frees
 *   the e-mail address and the username again.
 */
export const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60_000;
export const RESET_TOKEN_TTL_MS = 30 * 60_000;
export const UNVERIFIED_ACCOUNT_TTL_MS = 24 * 60 * 60_000;

const TOKEN_RE = /^[0-9a-f]{64}$/;

const TTL: Record<AccountTokenPurpose, number> = { verify: VERIFY_TOKEN_TTL_MS, reset: RESET_TOKEN_TTL_MS };

/** Create a token for `accountId` and return it in plain text (for the e-mail only). */
export async function issueAccountToken(
  db: Database,
  tokens: TokenCrypto,
  accountId: string,
  purpose: AccountTokenPurpose,
  now: number,
): Promise<string> {
  const token = tokens.randomToken();
  if (!TOKEN_RE.test(token)) throw new Error("token generator must return 64 hex chars");
  await db.replaceAccountToken({
    tokenHash: await tokens.hashToken(token),
    accountId,
    purpose,
    createdAt: now,
    expiresAt: now + TTL[purpose],
  });
  return token;
}

/** Use a token up. Returns its account id, or null for malformed, unknown, used or expired tokens. */
export async function consumeAccountToken(
  db: Database,
  tokens: TokenCrypto,
  token: unknown,
  purpose: AccountTokenPurpose,
  now: number,
): Promise<string | null> {
  if (typeof token !== "string" || !TOKEN_RE.test(token)) return null;
  return db.consumeAccountToken(await tokens.hashToken(token), purpose, now);
}

/** Hourly housekeeping: expired tokens and unconfirmed accounts past their 24 h. */
export async function purgeAccountTokens(db: Database, now: number): Promise<{ tokens: number; accounts: number }> {
  const tokensRemoved = await db.purgeExpiredAccountTokens(now);
  const accounts = await db.purgeUnverifiedAccounts(now - UNVERIFIED_ACCOUNT_TTL_MS);
  return { tokens: tokensRemoved, accounts };
}
