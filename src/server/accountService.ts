import type { Database } from "./db";

/** Password hashing strategy (real scrypt impl lives in the server package). */
export interface Hasher {
  hash(password: string): Promise<string>;
  verify(password: string, hash: string): Promise<boolean>;
}

export interface RegisterInput {
  id: string;
  email: string;
  username: string;
  password: string;
}

export type RegisterResult =
  | { ok: true; accountId: string }
  | { ok: false; reason: "invalid" | "email_taken" };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Register a new account with a hashed password and a default profile. */
export async function registerAccount(db: Database, hasher: Hasher, input: RegisterInput): Promise<RegisterResult> {
  if (!EMAIL_RE.test(input.email) || input.username.trim().length < 3 || input.password.length < 8) {
    return { ok: false, reason: "invalid" };
  }
  if (await db.getAccountByEmail(input.email)) {
    return { ok: false, reason: "email_taken" };
  }
  const passwordHash = await hasher.hash(input.password);
  await db.createAccount({
    id: input.id,
    email: input.email,
    username: input.username,
    passwordHash,
    createdAt: Date.now(),
  });
  await db.upsertProfile({
    accountId: input.id,
    displayName: input.username,
    country: null,
    avatar: null,
    level: 1,
    xp: 0,
  });
  return { ok: true, accountId: input.id };
}

export type LoginResult =
  | { ok: true; accountId: string }
  | { ok: false; reason: "not_found" | "bad_password" };

/** Verify credentials and return the account id on success. */
export async function login(db: Database, hasher: Hasher, email: string, password: string): Promise<LoginResult> {
  const account = await db.getAccountByEmail(email);
  if (!account) return { ok: false, reason: "not_found" };
  const ok = await hasher.verify(password, account.passwordHash);
  return ok ? { ok: true, accountId: account.id } : { ok: false, reason: "bad_password" };
}
