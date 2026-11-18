/**
 * Per-account login protection (OWASP Authentication Cheat Sheet: account
 * lockout without letting third parties lock the owner out).
 *
 * Two classes of login attempts per account (normalised e-mail):
 * - known device: presents a device token the server signed after an earlier
 *   successful login of this very account (HMAC, see {@link issueDeviceToken});
 * - unknown device: everything else. A client-chosen string or the IP address
 *   alone never makes a device known.
 *
 * All limits are in-memory per process (see server/README.md, issue #11 for a
 * shared store with several gateway instances).
 */
export const LOGIN_LIMITS = {
  /** Unknown-device failures within `thresholdWindowMs` after which the account is throttled. */
  threshold: 10,
  thresholdWindowMs: 15 * 60_000,
  /**
   * Throttled, no challenge configured: unknown devices are serialised per
   * account (one password check at a time) with a minimum pause of
   * pauseBaseMs * 2^(failures - threshold), capped at pauseMaxMs.
   */
  pauseBaseMs: 1000,
  pauseMaxMs: 30_000,
  /** Throttled, no challenge configured: unknown-device failures per hour before a hard 429. */
  unknownHardCapPerHour: 100,
  /** Requests of unknown devices waiting per throttled account; beyond that 429. */
  maxQueuedPerAccount: 8,
  /** Known-device failures per hour before 429 (separate, higher budget). */
  knownCapPerHour: 50,
  /** Accounts tracked at most (least recently used dropped first). */
  maxAccounts: 50_000,
  /** Failure timestamps kept per account and class (bounds memory with a challenge, where there is no hourly cap). */
  maxEntriesPerAccount: 1000,
} as const;

export type LoginLimits = { readonly [K in keyof typeof LOGIN_LIMITS]: number };

/** Lifetime of a device token. */
export const DEVICE_TOKEN_TTL_MS = 90 * 24 * 60 * 60_000;

const HOUR_MS = 60 * 60_000;

export type DeviceClass = "known" | "unknown";

export class LoginQueueFullError extends Error {
  constructor() {
    super("too many queued login attempts for this account");
    this.name = "LoginQueueFullError";
  }
}

interface AccountState {
  unknown: number[];
  known: number[];
  tail: Promise<void>;
  queued: number;
  nextCheckAt: number;
}

/** A failure booked before the password check; taken back on success. */
export interface Reservation {
  key: string;
  kind: DeviceClass;
  at: number;
}

export class AccountLoginGuard {
  private state = new Map<string, AccountState>();

  constructor(
    private readonly now: () => number,
    private readonly sleep: (ms: number) => Promise<void>,
    private readonly limits: LoginLimits = LOGIN_LIMITS,
  ) {}

  private get(key: string): AccountState {
    let s = this.state.get(key);
    if (s) {
      // LRU: an account under attack stays tracked even if many other
      // e-mails are sprayed to push it out.
      this.state.delete(key);
      this.state.set(key, s);
    } else {
      s = { unknown: [], known: [], tail: Promise.resolve(), queued: 0, nextCheckAt: 0 };
      this.state.set(key, s);
      while (this.state.size > this.limits.maxAccounts) {
        const first = this.state.keys().next();
        if (first.done) break;
        this.state.delete(first.value);
      }
    }
    const cutoff = this.now() - HOUR_MS;
    while (s.unknown.length > 0 && s.unknown[0] <= cutoff) s.unknown.shift();
    while (s.known.length > 0 && s.known[0] <= cutoff) s.known.shift();
    return s;
  }

  private recentUnknown(s: AccountState): number {
    const cutoff = this.now() - this.limits.thresholdWindowMs;
    let n = 0;
    for (let i = s.unknown.length - 1; i >= 0 && s.unknown[i] > cutoff; i--) n++;
    return n;
  }

  /** Unknown devices are throttled once the threshold is reached (reservations included). */
  throttled(key: string): boolean {
    return this.recentUnknown(this.get(key)) >= this.limits.threshold;
  }

  /**
   * Milliseconds until another attempt of this class is allowed by the hourly
   * caps, 0 if allowed. `hardCap` applies to unknown devices only when no
   * challenge is configured.
   */
  capWaitMs(key: string, kind: DeviceClass, hardCap: boolean): number {
    const s = this.get(key);
    const list = kind === "known" ? s.known : s.unknown;
    const cap = kind === "known" ? this.limits.knownCapPerHour : hardCap ? this.limits.unknownHardCapPerHour : Infinity;
    if (list.length < cap) return 0;
    return Math.max(1, list[list.length - cap] + HOUR_MS - this.now());
  }

  /** Book the attempt as a failure before any await (parallel requests see it). */
  reserve(key: string, kind: DeviceClass): Reservation {
    const s = this.get(key);
    const at = this.now();
    const list = kind === "known" ? s.known : s.unknown;
    list.push(at);
    if (list.length > this.limits.maxEntriesPerAccount) list.shift();
    return { key, kind, at };
  }

  /** Take the booking back (successful login, or no password check happened). */
  release(r: Reservation): void {
    const s = this.state.get(r.key);
    if (!s) return;
    const list = r.kind === "known" ? s.known : s.unknown;
    const i = list.lastIndexOf(r.at);
    if (i >= 0) list.splice(i, 1);
  }

  private pauseMs(s: AccountState): number {
    const over = this.recentUnknown(s) - this.limits.threshold;
    if (over < 0) return 0;
    return Math.min(this.limits.pauseMaxMs, this.limits.pauseBaseMs * 2 ** Math.min(over, 30));
  }

  /**
   * Run `check` (the password check) for an unknown device on a throttled
   * account: one at a time per account, with the minimum pause between two
   * checks. Throws {@link LoginQueueFullError} when too many are waiting.
   */
  async serialize<T>(key: string, check: () => Promise<T>): Promise<T> {
    const s = this.get(key);
    if (s.queued >= this.limits.maxQueuedPerAccount) throw new LoginQueueFullError();
    s.queued++;
    const previous = s.tail;
    let done!: () => void;
    s.tail = new Promise<void>((r) => (done = r));
    try {
      await previous;
      const wait = s.nextCheckAt - this.now();
      if (wait > 0) await this.sleep(wait);
      return await check();
    } finally {
      s.nextCheckAt = this.now() + this.pauseMs(s);
      s.queued--;
      done();
    }
  }
}

/** HMAC-SHA256 (hex) with the server's device-token secret. */
export type DeviceSigner = (data: string) => Promise<string>;

const ACCOUNT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const NONCE_RE = /^[0-9a-f]{32}$/;

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const signedPart = (accountId: string, emailKey: string, nonce: string, exp: number) =>
  `tetris-device-v1|${accountId}|${emailKey}|${nonce}|${exp}`;

/**
 * Device token `<accountId>.<nonce>.<expiry>.<hmac>`; the MAC also covers the
 * normalised e-mail, so a token only fits the account it was issued for.
 */
export async function issueDeviceToken(
  sign: DeviceSigner,
  accountId: string,
  emailKey: string,
  nonce: string,
  now: number,
): Promise<string | null> {
  if (!ACCOUNT_ID_RE.test(accountId) || !NONCE_RE.test(nonce)) return null;
  const exp = now + DEVICE_TOKEN_TTL_MS;
  return `${accountId}.${nonce}.${exp}.${await sign(signedPart(accountId, emailKey, nonce, exp))}`;
}

/** True only for an unexpired token signed by this server for exactly this account. */
export async function verifyDeviceToken(
  sign: DeviceSigner,
  token: unknown,
  emailKey: string,
  now: number,
): Promise<boolean> {
  if (typeof token !== "string" || token.length > 512) return false;
  const parts = token.split(".");
  if (parts.length !== 4) return false;
  const [accountId, nonce, expRaw, mac] = parts;
  if (!ACCOUNT_ID_RE.test(accountId) || !NONCE_RE.test(nonce) || !/^\d{1,15}$/.test(expRaw)) return false;
  const exp = Number(expRaw);
  if (exp <= now || exp > now + DEVICE_TOKEN_TTL_MS) return false;
  return constantTimeEqual(mac, await sign(signedPart(accountId, emailKey, nonce, exp)));
}
