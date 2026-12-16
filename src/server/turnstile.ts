/**
 * Cloudflare Turnstile server-side validation (Siteverify), used as the human
 * check for throttled logins (`verifyChallenge` in httpApi.ts).
 *
 * https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
 * Tokens are at most 2048 characters, valid for 300 s and single use; the
 * widget's token alone proves nothing until Siteverify says `success: true`.
 * Every error (network, timeout, unexpected answer) counts as "not solved":
 * the check fails closed.
 */
export const TURNSTILE_SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const MAX_TURNSTILE_TOKEN_LENGTH = 2048;
const DEFAULT_TIMEOUT_MS = 5000;

export interface TurnstileOptions {
  secretKey: string;
  /** If set, the token must have been issued for this hostname. */
  expectedHostname?: string;
  /** If set, the widget's `action` must match (e.g. "login"). */
  expectedAction?: string;
  timeoutMs?: number;
  /** Injectable for tests; defaults to the global fetch (Node >= 18). */
  fetch?: typeof fetch;
  log?: (msg: string) => void;
}

/** Returns a `verifyChallenge` implementation for {@link createApi}. */
export function createTurnstileVerifier(opts: TurnstileOptions): (token: string, ip: string) => Promise<boolean> {
  const doFetch = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const log = opts.log ?? ((m: string) => console.warn(m));
  return async (token, ip) => {
    if (typeof token !== "string" || token.length === 0 || token.length > MAX_TURNSTILE_TOKEN_LENGTH) return false;
    const form = new URLSearchParams({ secret: opts.secretKey, response: token });
    if (ip && ip !== "unknown") form.set("remoteip", ip);
    try {
      const res = await doFetch(TURNSTILE_SITEVERIFY_URL, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        log(`[turnstile] siteverify answered HTTP ${res.status}`);
        return false;
      }
      const out = (await res.json()) as { success?: unknown; hostname?: unknown; action?: unknown; "error-codes"?: unknown };
      if (out.success !== true) return false;
      if (opts.expectedHostname !== undefined && out.hostname !== opts.expectedHostname) return false;
      if (opts.expectedAction !== undefined && out.action !== opts.expectedAction) return false;
      return true;
    } catch (e) {
      log(`[turnstile] siteverify failed: ${e instanceof Error ? e.name : "error"}`);
      return false;
    }
  };
}

export interface ChallengeConfig {
  verifyChallenge?: (token: string, ip: string) => Promise<boolean>;
  siteKey?: string;
  /** Human-readable warning to log at start-up, if any. */
  warning?: string;
}

/**
 * Reads TURNSTILE_SECRET_KEY / TURNSTILE_SITE_KEY (and the optional
 * TURNSTILE_EXPECTED_HOSTNAME) from the environment. Without a secret the
 * server still starts, but in production it warns loudly: throttled accounts
 * then fall back to the hourly hard cap for unknown devices (see LOGIN_LIMITS),
 * and an owner on a new device can be locked out for up to an hour.
 */
export function challengeConfigFromEnv(env: Record<string, string | undefined>, opts: Pick<TurnstileOptions, "fetch" | "log"> = {}): ChallengeConfig {
  const secretKey = env.TURNSTILE_SECRET_KEY?.trim();
  const siteKey = env.TURNSTILE_SITE_KEY?.trim() || undefined;
  const production = env.NODE_ENV === "production";
  if (!secretKey) {
    return production
      ? {
          warning:
            "[auth] WARNING: TURNSTILE_SECRET_KEY is not set. Throttled accounts fall back to a hard hourly cap for " +
            "unknown devices, so a stranger can lock the owner out of new devices for up to an hour. Set " +
            "TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY (see server/README.md).",
        }
      : {};
  }
  return {
    verifyChallenge: createTurnstileVerifier({
      secretKey,
      expectedHostname: env.TURNSTILE_EXPECTED_HOSTNAME?.trim() || undefined,
      expectedAction: "login",
      ...opts,
    }),
    siteKey,
    warning: siteKey ? undefined : "[auth] WARNING: TURNSTILE_SITE_KEY is not set, clients cannot render the challenge widget.",
  };
}
