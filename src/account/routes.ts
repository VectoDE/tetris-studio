/**
 * Path routing for the account pages (issue #18). The e-mail links point to
 * <base>account/verify#token=…, <base>account/reset#token=… and
 * <base>account/forgot; the hosting layer serves index.html for these paths
 * (SPA fallback), and the client picks the page from the path.
 */

export const ACCOUNT_PAGES = ["login", "register", "forgot", "reset", "verify"] as const;
export type AccountPage = (typeof ACCOUNT_PAGES)[number];

/** Normalise a base path ("/", "/game/") to start and end with "/". */
function normaliseBase(base: string): string {
  let b = base.startsWith("/") ? base : `/${base}`;
  if (!b.endsWith("/")) b += "/";
  return b;
}

/**
 * The account page for `pathname`, or null when the path is not an account
 * page. `<base>account` and `<base>account/` open the sign-in page. A
 * trailing slash is accepted; anything else below /account/ is not a page.
 */
export function parseAccountPath(pathname: string, base = "/"): AccountPage | null {
  const prefix = `${normaliseBase(base)}account`;
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length).replace(/\/+$/, "");
  if (rest === "") return "login";
  if (!rest.startsWith("/")) return null;
  const page = rest.slice(1);
  return (ACCOUNT_PAGES as readonly string[]).includes(page) ? (page as AccountPage) : null;
}

/** Path of an account page below `base`. */
export function accountPath(page: AccountPage, base = "/"): string {
  return `${normaliseBase(base)}account/${page}`;
}

/** One-time tokens are 32 random bytes as 64 lower-case hex characters. */
const TOKEN_RE = /^[0-9a-f]{64}$/;

/**
 * The one-time token from a link fragment ("#token=<64 hex>"), or null if
 * there is none or it has the wrong shape. Never sent anywhere but the API.
 */
export function tokenFromHash(hash: string): string | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (raw === "") return null;
  const token = new URLSearchParams(raw).get("token");
  return token !== null && TOKEN_RE.test(token) ? token : null;
}

/**
 * Read the token from the current URL and remove the fragment right away
 * (history.replaceState), so it is neither kept in the address bar and the
 * history nor visible to anything that reads the URL later.
 */
export function takeTokenFromLocation(loc: Pick<Location, "hash" | "pathname" | "search">, history: Pick<History, "replaceState" | "state">): string | null {
  if (loc.hash === "") return null;
  const token = tokenFromHash(loc.hash);
  history.replaceState(history.state, "", loc.pathname + loc.search);
  return token;
}
