import { describe, expect, it } from "vitest";
import { allowedOriginsFromEnv, createProxyHint, DEV_ORIGIN, TAURI_ORIGINS } from "./originsConfig";

describe("allowedOriginsFromEnv (R6-M1)", () => {
  it("uses ALLOWED_ORIGINS as given", () => {
    expect([...allowedOriginsFromEnv({ NODE_ENV: "production", ALLOWED_ORIGINS: "https://play.example, tauri://localhost" }).origins]).toEqual([
      "https://play.example",
      "tauri://localhost",
    ]);
  });

  it("allows the dev server outside production only", () => {
    const dev = allowedOriginsFromEnv({});
    expect(dev.origins.has(DEV_ORIGIN)).toBe(true);
    expect(dev.warning).toBeUndefined();
    const prod = allowedOriginsFromEnv({ NODE_ENV: "production", ALLOWED_ORIGINS: "  " });
    expect(prod.origins.has(DEV_ORIGIN)).toBe(false);
    expect([...prod.origins]).toEqual([...TAURI_ORIGINS]);
    expect(prod.warning).toMatch(/ALLOWED_ORIGINS not set in production/);
  });
});

describe("createProxyHint (R6-M1)", () => {
  it("warns once in production when X-Forwarded-For arrives without TRUST_PROXY", () => {
    const hint = createProxyHint(true, 0);
    expect(hint(undefined)).toBeUndefined();
    expect(hint("203.0.113.9")).toMatch(/TRUST_PROXY is 0/);
    expect(hint("203.0.113.9")).toBeUndefined();
  });

  it("stays quiet with a matching TRUST_PROXY or outside production", () => {
    expect(createProxyHint(true, 1)("203.0.113.9")).toBeUndefined();
    expect(createProxyHint(false, 0)("203.0.113.9")).toBeUndefined();
    expect(createProxyHint(false, 1)(undefined)).toBeUndefined();
  });

  it("warns once in production when TRUST_PROXY is set but the header is missing (R7-L1)", () => {
    const hint = createProxyHint(true, 1);
    expect(hint("203.0.113.9")).toBeUndefined();
    expect(hint(undefined)).toMatch(/without X-Forwarded-For/);
    expect(hint(undefined)).toBeUndefined();
  });
});
