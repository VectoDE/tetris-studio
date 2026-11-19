/**
 * Client address handling for rate limits and connection caps.
 *
 * - {@link clientAddress} picks the client IP, honouring X-Forwarded-For only
 *   for a configured number of trusted proxy hops.
 * - {@link rateLimitKey} groups IPv6 addresses by their /64 prefix. A single
 *   subscriber usually gets a whole /64 (2^64 addresses), so per-address limits
 *   would be trivial to bypass by rotating the interface identifier.
 */

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
/** Longest textual IPv6 address with an embedded IPv4 tail. */
const MAX_IP_LENGTH = 45;

/**
 * True for a syntactically valid IPv4 or IPv6 address (no port, no zone).
 * Header values are checked with this before they become rate-limit keys, so
 * a forged X-Forwarded-For cannot create arbitrary or huge keys (R7-L2).
 */
export function isIpAddress(a: string): boolean {
  if (a.length === 0 || a.length > MAX_IP_LENGTH) return false;
  if (IPV4.test(a)) return true;
  return a.includes(":") && expandIpv6(a) !== null;
}

/** Parse `TRUST_PROXY`: number of reverse-proxy hops in front of the server (0 = none). */
export function parseTrustProxy(value: string | undefined): number {
  if (value === undefined || value.trim() === "") return 0;
  const v = value.trim().toLowerCase();
  if (v === "true") return 1;
  if (v === "false") return 0;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 10 ? n : 0;
}

function stripAddress(raw: string): string {
  let a = raw.trim();
  // "[2001:db8::1]:443" or "[2001:db8::1]"
  const bracket = /^\[([^\]]+)\](?::\d+)?$/.exec(a);
  if (bracket) a = bracket[1];
  // "1.2.3.4:5678" (IPv4 with port)
  else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(a)) a = a.slice(0, a.lastIndexOf(":"));
  // Zone id ("fe80::1%eth0")
  const pct = a.indexOf("%");
  if (pct >= 0) a = a.slice(0, pct);
  return a;
}

/**
 * Client IP for a request. With `trustedHops = N`, the address N entries from
 * the right of X-Forwarded-For is used (each trusted proxy appends the address
 * it received the request from); with 0 the socket address is used and the
 * header is ignored. Mirrors Express' numeric `trust proxy` setting.
 */
export function clientAddress(
  remoteAddress: string | undefined,
  forwardedFor: string | string[] | undefined,
  trustedHops: number,
): string {
  const remote = remoteAddress ? stripAddress(remoteAddress) : "unknown";
  if (trustedHops <= 0 || forwardedFor === undefined) return remote;
  const header = Array.isArray(forwardedFor) ? forwardedFor.join(",") : forwardedFor;
  const hops = header
    .split(",")
    .map((h) => stripAddress(h))
    .filter((h) => h.length > 0);
  if (hops.length === 0) return remote;
  // Fewer entries than trusted proxies: the leftmost one is the furthest we know.
  const candidate = hops[Math.max(0, hops.length - trustedHops)];
  return isIpAddress(candidate) ? candidate : remote;
}

function expandIpv6(addr: string): number[] | null {
  let a = addr.toLowerCase();
  // Embedded IPv4 tail ("::ffff:1.2.3.4", "64:ff9b::1.2.3.4").
  const v4 = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a);
  if (v4) {
    const o = v4.slice(1).map(Number);
    if (o.some((x) => x > 255)) return null;
    a = a.slice(0, v4.index) + `${((o[0] << 8) | o[1]).toString(16)}:${((o[2] << 8) | o[3]).toString(16)}`;
  }
  const parts = a.split("::");
  if (parts.length > 2) return null;
  const head = parts[0] ? parts[0].split(":") : [];
  const tail = parts.length === 2 && parts[1] ? parts[1].split(":") : [];
  const fill = parts.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (parts.length === 1 && head.length !== 8)) return null;
  const groups = [...head, ...Array<string>(fill).fill("0"), ...tail];
  if (groups.length !== 8) return null;
  const out: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    out.push(parseInt(g, 16));
  }
  return out;
}

/**
 * Key used for every per-IP limit. IPv4 (including IPv4-mapped IPv6) stays a
 * single address; IPv6 collapses to its /64 network.
 */
export function rateLimitKey(ip: string): string {
  const a = stripAddress(ip);
  if (!a.includes(":")) return a;
  const g = expandIpv6(a);
  if (!g) return a.toLowerCase();
  // ::ffff:a.b.c.d is an IPv4 client on a dual-stack socket.
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff].join(".");
  }
  return `${g.slice(0, 4).map((x) => x.toString(16)).join(":")}::/64`;
}
