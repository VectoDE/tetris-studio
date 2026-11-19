import { describe, expect, it } from "vitest";
import { CORS_MAX_AGE_S, createCors, parseOrigins } from "./cors";

const ORIGIN = "https://play.example";
const make = (now = () => 0, limit = 120) =>
  createCors({ allowedOrigins: [ORIGIN, "tauri://localhost"], now, preflightLimit: { limit, windowMs: 60_000 } });

describe("cors", () => {
  it("answers a preflight from an allowed origin with exactly that origin", () => {
    const out = make()({
      method: "OPTIONS",
      origin: ORIGIN,
      requestMethod: "POST",
      requestHeaders: "Content-Type, Authorization",
      ip: "203.0.113.1",
    });
    expect(out).toEqual({
      kind: "preflight",
      status: 204,
      headers: {
        vary: "Origin",
        "access-control-allow-origin": ORIGIN,
        "access-control-allow-methods": "GET, POST",
        "access-control-allow-headers": "content-type, authorization",
        "access-control-max-age": String(CORS_MAX_AGE_S),
      },
    });
    expect(CORS_MAX_AGE_S).toBe(600);
  });

  it("never sends credentials or a wildcard", () => {
    const cors = make();
    const pre = cors({ method: "OPTIONS", origin: ORIGIN, requestMethod: "GET", ip: "203.0.113.1" });
    const act = cors({ method: "POST", origin: ORIGIN, ip: "203.0.113.1" });
    for (const r of [pre, act]) {
      expect(r.headers).not.toHaveProperty("access-control-allow-credentials");
      expect(r.headers["access-control-allow-origin"]).toBe(ORIGIN);
    }
    const wild = createCors({ allowedOrigins: ["*", "null"] });
    expect(wild({ method: "GET", origin: "null", ip: "203.0.113.1" }).headers).toEqual({ vary: "Origin" });
    expect(wild({ method: "GET", origin: "https://evil.example", ip: "203.0.113.1" }).headers).toEqual({ vary: "Origin" });
  });

  it("gives unknown origins no CORS headers", () => {
    const cors = make();
    const pre = cors({ method: "OPTIONS", origin: "https://evil.example", requestMethod: "POST", ip: "203.0.113.1" });
    expect(pre).toEqual({ kind: "preflight", status: 204, headers: { vary: "Origin" } });
    const act = cors({ method: "POST", origin: "https://evil.example", ip: "203.0.113.1" });
    expect(act).toEqual({ kind: "actual", headers: { vary: "Origin" } });
    // Look-alikes: scheme, port, trailing slash and case are part of the origin.
    for (const o of ["http://play.example", "https://play.example:8443", "https://play.example/", "HTTPS://PLAY.EXAMPLE"]) {
      expect(cors({ method: "GET", origin: o, ip: "203.0.113.1" }).headers).toEqual({ vary: "Origin" });
    }
  });

  it("requests without Origin (native clients, curl) get only Vary", () => {
    expect(make()({ method: "POST", ip: "203.0.113.1" })).toEqual({ kind: "actual", headers: { vary: "Origin" } });
  });

  it("allows only GET and POST with content-type and authorization in a preflight", () => {
    const cors = make();
    const pre = (requestMethod: string | undefined, requestHeaders?: string) =>
      cors({ method: "OPTIONS", origin: ORIGIN, requestMethod, requestHeaders, ip: "203.0.113.1" });
    expect(pre("GET").headers["access-control-allow-origin"]).toBe(ORIGIN);
    expect(pre("POST", "content-type").headers["access-control-allow-origin"]).toBe(ORIGIN);
    expect(pre("DELETE").headers).toEqual({ vary: "Origin" });
    expect(pre("PUT", "content-type").headers).toEqual({ vary: "Origin" });
    expect(pre(undefined).headers).toEqual({ vary: "Origin" });
    expect(pre("POST", "content-type, x-custom").headers).toEqual({ vary: "Origin" });
    expect(pre("POST", "cookie").headers).toEqual({ vary: "Origin" });
  });

  it("exposes retry-after on real answers to allowed origins", () => {
    const out = make()({ method: "POST", origin: "tauri://localhost", ip: "203.0.113.1" });
    expect(out).toEqual({
      kind: "actual",
      headers: {
        vary: "Origin",
        "access-control-allow-origin": "tauri://localhost",
        "access-control-expose-headers": "retry-after",
      },
    });
  });

  it("limits preflights per IP (IPv6 per /64) and recovers after the window", () => {
    let t = 0;
    const cors = make(() => t, 2);
    const pre = (ip: string) => {
      const r = cors({ method: "OPTIONS", origin: ORIGIN, requestMethod: "POST", ip });
      if (r.kind !== "preflight") throw new Error("expected a preflight answer");
      return r;
    };
    expect(pre("2001:db8:1:2::1").status).toBe(204);
    expect(pre("2001:db8:1:2::ffff").status).toBe(204);
    const limited = pre("2001:db8:1:2::abcd");
    expect(limited).toEqual({ kind: "preflight", status: 429, headers: { vary: "Origin", "retry-after": "60" } });
    // Another network is not affected, real requests are not counted.
    expect(pre("2001:db8:1:3::1").status).toBe(204);
    expect(cors({ method: "POST", origin: ORIGIN, ip: "2001:db8:1:2::1" }).kind).toBe("actual");
    t = 60_000;
    expect(pre("2001:db8:1:2::1").status).toBe(204);
  });

  it("parses the origin list like ALLOWED_ORIGINS", () => {
    expect([...parseOrigins(" https://a.example, ,tauri://localhost,")]).toEqual(["https://a.example", "tauri://localhost"]);
  });
});
