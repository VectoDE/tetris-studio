import type { Database } from "./db";

/**
 * Crypto primitives for bearer tokens. Injected so this module stays free of
 * Node-only imports (the server package supplies node:crypto, tests can use
 * Web Crypto).
 */
export interface TokenCrypto {
  /** At least 128 bits of CSPRNG output, hex encoded. */
  randomToken(): string;
  /** SHA-256 of the token, hex encoded. */
  hashToken(token: string): Promise<string>;
}

/** Sessions expire after 7 days; a new login always issues a fresh token. */
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Concurrent sessions per account; the oldest ones are revoked beyond this. */
export const MAX_SESSIONS_PER_ACCOUNT = 10;

/** Tokens are 32 random bytes as lowercase hex. Anything else is rejected early. */
const TOKEN_RE = /^[0-9a-f]{64}$/;

export interface IssuedSession {
  token: string;
  expiresAt: number;
  /** Token hashes of older sessions revoked to stay within the per-account cap. */
  evicted: string[];
}

/** An authenticated session: account, opaque session id (token hash) and expiry. */
export interface SessionIdentity {
  accountId: string;
  sessionId: string;
  expiresAt: number;
}

/** Issue a new session for an account (called after a successful login). */
export async function issueSession(
  db: Database,
  tokens: TokenCrypto,
  accountId: string,
  now: number,
): Promise<IssuedSession> {
  const token = tokens.randomToken();
  if (!TOKEN_RE.test(token)) throw new Error("token generator must return 64 hex chars");
  const expiresAt = now + SESSION_TTL_MS;
  await db.createSession({ tokenHash: await tokens.hashToken(token), accountId, createdAt: now, expiresAt });
  const evicted = await db.trimSessions(accountId, MAX_SESSIONS_PER_ACCOUNT);
  return { token, expiresAt, evicted };
}

/**
 * Resolve a bearer token to its account id. Returns null for malformed,
 * unknown or expired tokens (expired sessions are deleted on sight).
 */
export async function authenticateSession(
  db: Database,
  tokens: TokenCrypto,
  token: unknown,
  now: number,
): Promise<SessionIdentity | null> {
  if (typeof token !== "string" || !TOKEN_RE.test(token)) return null;
  const tokenHash = await tokens.hashToken(token);
  const session = await db.getSession(tokenHash);
  if (!session) return null;
  if (session.expiresAt <= now) {
    await db.deleteSession(tokenHash);
    return null;
  }
  return { accountId: session.accountId, sessionId: tokenHash, expiresAt: session.expiresAt };
}

/** Like {@link authenticateSession}, returning only the account id. */
export async function authenticate(
  db: Database,
  tokens: TokenCrypto,
  token: unknown,
  now: number,
): Promise<string | null> {
  return (await authenticateSession(db, tokens, token, now))?.accountId ?? null;
}

/**
 * Revoke a session (logout). Returns the revoked session id, or null when no
 * session existed for the token (nothing to report to the runtime).
 */
export async function revokeSession(db: Database, tokens: TokenCrypto, token: unknown): Promise<string | null> {
  if (typeof token !== "string" || !TOKEN_RE.test(token)) return null;
  const tokenHash = await tokens.hashToken(token);
  return (await db.deleteSession(tokenHash)) >= 1 ? tokenHash : null;
}

/** Revoke every session of an account ("sign out everywhere"). Returns the revoked session ids. */
export function revokeAllSessions(db: Database, accountId: string): Promise<string[]> {
  return db.deleteSessionsForAccount(accountId);
}

/** Housekeeping: delete expired sessions (run periodically). */
export function purgeExpiredSessions(db: Database, now: number): Promise<number> {
  return db.purgeExpiredSessions(now);
}

/** Extract the token from an `Authorization: Bearer <token>` header value. */
export function bearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer ([0-9a-f]{64})$/.exec(header.trim());
  return m ? m[1] : null;
}
