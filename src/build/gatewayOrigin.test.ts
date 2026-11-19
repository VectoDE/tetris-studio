import { describe, expect, it } from "vitest";
import {
  BASE_CONNECT_SRC,
  FRAME_SRC,
  SCRIPT_SRC,
  apiBaseUrl,
  apiBaseUrlFromEnv,
  apiOrigin,
  basePath,
  connectSrc,
  connectSrcFromEnv,
  gatewayOrigin,
  tauriConfCsp,
  tauriCspPatch,
} from "../../scripts/gateway-origin.mjs";

describe("gateway-origin (CSP for web and desktop builds)", () => {
  it("accepts wss:// and ws:// for localhost only", () => {
    expect(gatewayOrigin("wss://play.example.com/ws")).toBe("wss://play.example.com");
    expect(gatewayOrigin("ws://localhost:8080")).toBe("ws://localhost:8080");
    expect(gatewayOrigin(undefined)).toBeNull();
    expect(gatewayOrigin("  ")).toBeNull();
    expect(() => gatewayOrigin("ws://play.example.com")).toThrow(/wss/);
    expect(() => gatewayOrigin("https://play.example.com")).toThrow(/wss/);
    expect(() => gatewayOrigin("wss://u:p@play.example.com")).toThrow(/credentials/);
    expect(() => gatewayOrigin("not a url")).toThrow(/valid URL/);
  });

  it("derives the API from the gateway: wss -> https, ws -> http (localhost)", () => {
    expect(apiBaseUrl("wss://play.example.com/ws", undefined)).toBe("https://play.example.com");
    expect(apiBaseUrl("wss://play.example.com:8443", "")).toBe("https://play.example.com:8443");
    expect(apiBaseUrl("ws://localhost:8080", undefined)).toBe("http://localhost:8080");
    expect(apiBaseUrl("ws://127.0.0.1:8080", undefined)).toBe("http://127.0.0.1:8080");
    expect(apiBaseUrl(undefined, undefined)).toBeNull();
  });

  it("lets API_URL override the derived address", () => {
    expect(apiBaseUrl("wss://play.example.com", "https://api.example.com/v1/")).toBe("https://api.example.com/v1");
    expect(apiOrigin("wss://play.example.com", "https://api.example.com/v1/")).toBe("https://api.example.com");
    expect(apiBaseUrl(undefined, "http://localhost:8080")).toBe("http://localhost:8080");
    expect(() => apiBaseUrl(undefined, "http://api.example.com")).toThrow(/https/);
    expect(() => apiBaseUrl(undefined, "ftp://api.example.com")).toThrow(/https/);
    expect(() => apiBaseUrl(undefined, "https://u:p@api.example.com")).toThrow(/credentials/);
    expect(() => apiBaseUrl(undefined, "https://api.example.com/?a=1")).toThrow(/query/);
    expect(() => apiBaseUrl(undefined, "https://api.example.com/#x")).toThrow(/fragment/);
    expect(() => apiBaseUrl(undefined, "::")).toThrow(/valid URL/);
  });

  it("puts gateway and API origins into connect-src", () => {
    expect(connectSrc(undefined)).toBe(BASE_CONNECT_SRC);
    expect(connectSrc("wss://play.example.com")).toBe(`${BASE_CONNECT_SRC} wss://play.example.com https://play.example.com`);
    expect(connectSrc("wss://play.example.com", "https://api.example.com/v1")).toBe(
      `${BASE_CONNECT_SRC} wss://play.example.com https://api.example.com`,
    );
    expect(connectSrc(undefined, "https://api.example.com")).toBe(`${BASE_CONNECT_SRC} https://api.example.com`);
    expect(connectSrcFromEnv({ GATEWAY_URL: "ws://localhost:8080" })).toBe(
      `${BASE_CONNECT_SRC} ws://localhost:8080 http://localhost:8080`,
    );
    expect(apiBaseUrlFromEnv({})).toBe("");
    expect(apiBaseUrlFromEnv({ GATEWAY_URL: "wss://play.example.com" })).toBe("https://play.example.com");
  });

  it("allows Turnstile only as script and frame source, without inline or eval", () => {
    expect(SCRIPT_SRC).toBe("'self' https://challenges.cloudflare.com");
    expect(FRAME_SRC).toBe("https://challenges.cloudflare.com");
    for (const v of [SCRIPT_SRC, FRAME_SRC]) expect(v).not.toMatch(/unsafe|data:|\*/);
    expect(connectSrc("wss://play.example.com")).not.toContain("challenges.cloudflare.com");
  });

  it("builds the Tauri merge patch, and tauri.conf.json carries the same Turnstile sources", () => {
    expect(tauriCspPatch({ GATEWAY_URL: "wss://play.example.com" })).toEqual({
      app: {
        security: {
          csp: {
            "connect-src": `${BASE_CONNECT_SRC} wss://play.example.com https://play.example.com`,
            "script-src": SCRIPT_SRC,
            "frame-src": FRAME_SRC,
          },
        },
      },
    });
    const csp = tauriConfCsp();
    expect(csp["script-src"]).toBe(SCRIPT_SRC);
    expect(csp["frame-src"]).toBe(FRAME_SRC);
    expect(csp["connect-src"]).toBe(BASE_CONNECT_SRC);
    expect(Object.values(csp).join(" ")).not.toMatch(/unsafe-inline|unsafe-eval/);
  });

  it("accepts an absolute BASE_PATH only", () => {
    expect(basePath(undefined)).toBe("/");
    expect(basePath(" ")).toBe("/");
    expect(basePath("/game/")).toBe("/game/");
    expect(basePath("/a/b-c/")).toBe("/a/b-c/");
    for (const bad of ["./", "game/", "/game", "https://x/", "/a b/", "//evil.example/", "/../", "/a/./"]) {
      expect(() => basePath(bad)).toThrow(/BASE_PATH/);
    }
  });
});
