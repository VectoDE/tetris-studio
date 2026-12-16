import type { Database } from "./db";

/** Password hashing strategy (real scrypt impl lives in the server package). */
export interface Hasher {
  hash(password: string): Promise<string>;
  verify(password: string, hash: string): Promise<boolean>;
  /** True if `hash` uses outdated parameters and should be re-hashed after a good login. */
  needsRehash?(hash: string): boolean;
}

export interface RegisterInput {
  id: string;
  email: unknown;
  username: unknown;
  password: unknown;
  /** Registration time (epoch ms); defaults to now. */
  createdAt?: number;
  /** Language of the account e-mails, already validated by the caller. */
  locale?: string | null;
}

/**
 * Registration never reveals whether an e-mail is already registered: a known
 * e-mail gets the same `{ ok: true }` as a new one (the legitimate owner simply
 * logs in). Usernames are public display names, so a clash may be reported.
 */
export type RegisterResult =
  /**
   * `created`: a new, still unconfirmed account (the caller sends the
   * confirmation e-mail); false: the e-mail was already registered. For the
   * caller only, never part of an API answer.
   */
  | { ok: true; email: string; created: boolean; accountId: string | null }
  | { ok: false; reason: "invalid" | "username_taken" };

/**
 * No whitespace and no "other" code points (\p{C}: control, format such as
 * zero-width space or soft hyphen, private use, unassigned). Invisible
 * characters would let one address be written in many ways that look alike
 * but are different keys for the per-account login limits.
 */
/*
 * Also no RFC 5322 specials (< > , ; : " ( ) [ ] \): a mail library reads the
 * recipient as an address list, so "victim<attacker@evil.example>" would be
 * delivered to the attacker while the stored address says "victim" (R5-L2).
 */
const EMAIL_PART = String.raw`[^\s@\p{C}<>,;:"()[\]\\]+`;
const EMAIL_RE = new RegExp(String.raw`^${EMAIL_PART}@${EMAIL_PART}\.${EMAIL_PART}$`, "u");
const USERNAME_RE = /^[\p{L}\p{N}_.-]{3,32}$/u;

/**
 * Usernames are public display names, so look-alikes such as "pаypal" (with a
 * Cyrillic "а") must not pass. Every letter and digit of a name has to belong
 * to one script (Script_Extensions, so shared marks like the Japanese "ー"
 * count for their scripts), plus the ASCII digits and "_", ".", "-". As in
 * UTS #39 "Highly Restrictive", Japanese may mix Han, Hiragana and Katakana,
 * Korean Han and Hangul, Chinese Han and Bopomofo. Letters of scripts not
 * listed here are refused (fail-closed).
 *
 * Chosen over a UTS #39 skeleton check: the skeleton needs Unicode's
 * confusables.txt (thousands of mappings, a vendored file or a dependency
 * that must follow every Unicode release) and a stored, uniquely indexed
 * skeleton per name with a data migration. The script rule uses only the
 * regex engine's own Unicode tables. Not covered: whole-script confusables
 * (a name written entirely in Cyrillic letters that resemble Latin ones).
 */
const USERNAME_SCRIPTS = [
  "Latin", "Greek", "Cyrillic", "Armenian", "Georgian", "Hebrew", "Arabic", "Syriac", "Thaana",
  "Devanagari", "Bengali", "Gurmukhi", "Gujarati", "Oriya", "Tamil", "Telugu", "Kannada", "Malayalam",
  "Sinhala", "Thai", "Lao", "Tibetan", "Myanmar", "Khmer", "Mongolian", "Ethiopic",
  "Hangul", "Hiragana", "Katakana", "Bopomofo", "Han",
];
const USERNAME_SCRIPT_SETS = [
  ...USERNAME_SCRIPTS.map((s) => [s]),
  ["Han", "Hiragana", "Katakana"],
  ["Han", "Hangul"],
  ["Han", "Bopomofo"],
];
const USERNAME_SCRIPT_RES = USERNAME_SCRIPT_SETS.map(
  (set) => new RegExp(`^[0-9_.\\-${set.map((s) => String.raw`\p{Script_Extensions=${s}}`).join("")}]+$`, "u"),
);

/** True if `name` is a valid username: allowed characters, length and a single script (see above). */
export function validUsername(name: string): boolean {
  return USERNAME_RE.test(name) && USERNAME_SCRIPT_RES.some((re) => re.test(name));
}

export const MIN_PASSWORD_LENGTH = 8;
/** Upper bound keeps a single hash computation cheap and bounded. */
export const MAX_PASSWORD_LENGTH = 256;
const MAX_EMAIL_LENGTH = 254;

/** Canonical form used for storage and lookup (case-insensitive, NFKC). */
export function normalizeEmail(email: string): string {
  return email.normalize("NFKC").trim().toLowerCase();
}

export function validPassword(p: unknown): p is string {
  return typeof p === "string" && p.length >= MIN_PASSWORD_LENGTH && p.length <= MAX_PASSWORD_LENGTH;
}

/** Register a new account with a hashed password and a default profile. */
export async function registerAccount(db: Database, hasher: Hasher, input: RegisterInput): Promise<RegisterResult> {
  if (typeof input.email !== "string" || typeof input.username !== "string" || !validPassword(input.password)) {
    return { ok: false, reason: "invalid" };
  }
  const email = normalizeEmail(input.email);
  const username = input.username.normalize("NFKC").trim();
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_RE.test(email) || !validUsername(username)) {
    return { ok: false, reason: "invalid" };
  }
  // Hash before the lookup so both branches cost the same time.
  const passwordHash = await hasher.hash(input.password);
  const known: RegisterResult = { ok: true, email, created: false, accountId: null };
  if (await db.getAccountByEmail(email)) return known;
  try {
    // Unconfirmed until the owner opens the link (no login before that).
    await db.createAccount({ id: input.id, email, username, passwordHash, createdAt: input.createdAt ?? Date.now(), emailVerifiedAt: null, locale: input.locale ?? null });
  } catch {
    // The e-mail was checked above, so a unique-key clash here is the username
    // (or a concurrent registration of the same e-mail, which stays silent).
    if (await db.getAccountByEmail(email)) return known;
    return { ok: false, reason: "username_taken" };
  }
  await db.upsertProfile({
    accountId: input.id,
    displayName: username,
    country: null,
    avatar: null,
    level: 1,
    xp: 0,
  });
  return { ok: true, email, created: true, accountId: input.id };
}

/**
 * Synchronous shape check of login input: returns the normalised e-mail, or
 * null when the input cannot belong to any account (no string, bad e-mail
 * format, empty or oversized password). Lets the API answer 401 without
 * touching any per-account state.
 */
export function loginEmailKey(email: unknown, password: unknown): string | null {
  if (typeof password !== "string" || password.length === 0 || password.length > MAX_PASSWORD_LENGTH) return null;
  return emailKey(email);
}

/**
 * Normalised e-mail if it can belong to an account, else null. The length is
 * checked before and after NFKC: normalisation can grow a string up to 18
 * times, and the result is used as a key in in-memory tables (R5-M1).
 */
export function emailKey(email: unknown): string | null {
  if (typeof email !== "string" || email.length > 4 * MAX_EMAIL_LENGTH) return null;
  const normalized = normalizeEmail(email);
  if (normalized.length > MAX_EMAIL_LENGTH || !EMAIL_RE.test(normalized)) return null;
  return normalized;
}

/** Login never says whether the e-mail or the password was wrong. */
export type LoginResult = { ok: true; accountId: string } | { ok: false; reason: "invalid_credentials" };

/**
 * Verify credentials and return the account id on success. For unknown
 * e-mails a dummy hash is still verified so response time does not leak
 * whether an account exists.
 */
export async function login(db: Database, hasher: Hasher, email: unknown, password: unknown): Promise<LoginResult> {
  const fail: LoginResult = { ok: false, reason: "invalid_credentials" };
  const normalized = loginEmailKey(email, password);
  if (normalized === null || typeof password !== "string") return fail;

  const account = await db.getAccountByEmail(normalized);
  if (!account) {
    await hasher.verify(password, await dummyHash(hasher));
    return fail;
  }
  const ok = await hasher.verify(password, account.passwordHash);
  if (!ok) return fail;
  if (hasher.needsRehash?.(account.passwordHash)) {
    await db.updatePasswordHash(account.id, await hasher.hash(password));
  }
  return { ok: true, accountId: account.id };
}

/**
 * Set a new password (for a password change or reset flow). Raises the
 * device-token generation and revokes every session, so neither old sessions
 * nor old device tokens survive. Returns the revoked session ids, or null if
 * the password is invalid.
 */
export async function setAccountPassword(
  db: Database,
  hasher: Hasher,
  accountId: string,
  password: unknown,
): Promise<string[] | null> {
  if (!validPassword(password)) return null;
  await db.setPassword(accountId, await hasher.hash(password));
  return db.deleteSessionsForAccount(accountId);
}

const dummyHashes = new WeakMap<Hasher, Promise<string>>();

/** One cached hash per hasher, computed lazily with the hasher's current parameters. */
function dummyHash(hasher: Hasher): Promise<string> {
  let h = dummyHashes.get(hasher);
  if (!h) {
    h = hasher.hash("dummy-password-for-timing-equalisation");
    dummyHashes.set(hasher, h);
  }
  return h;
}
