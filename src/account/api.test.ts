import { describe, expect, it, vi } from "vitest";
import { createAccountApi, mapError, parseLogin, parseRetryAfter, type FetchLike } from "./api";

function reply(status: number, body?: unknown, headers: Record<string, string> = {}): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
}

describe("account API error mapping", () => {
  it("maps every documented answer", () => {
    expect(mapError(401, { reason: "invalid_credentials" }, null)).toEqual({ kind: "invalid_credentials" });
    expect(mapError(401, { reason: "unauthorized" }, null)).toEqual({ kind: "unauthorized" });
    expect(mapError(403, { reason: "email_unverified" }, null)).toEqual({ kind: "email_unverified" });
    expect(mapError(409, { reason: "username_taken" }, null)).toEqual({ kind: "username_taken" });
    expect(mapError(422, { reason: "invalid" }, null)).toEqual({ kind: "invalid" });
    expect(mapError(422, { reason: "invalid_password" }, null)).toEqual({ kind: "invalid_password" });
    expect(mapError(400, { reason: "invalid_token" }, null)).toEqual({ kind: "invalid_token" });
    expect(mapError(503, { reason: "busy" }, "1")).toEqual({ kind: "busy", retryAfterS: 1 });
    expect(mapError(429, { reason: "rate_limited" }, "42")).toEqual({ kind: "rate_limited", retryAfterS: 42 });
  });

  it("maps the challenge answer, with and without site key", () => {
    expect(mapError(429, { reason: "rate_limited", challenge: "required", siteKey: "0x4AAA-b_c" }, "1")).toEqual({
      kind: "rate_limited",
      retryAfterS: 1,
      challenge: { siteKey: "0x4AAA-b_c" },
    });
    expect(mapError(429, { reason: "rate_limited", challenge: "required" }, "1")).toEqual({
      kind: "rate_limited",
      retryAfterS: 1,
      challenge: { siteKey: null },
    });
    // A site key that is not a plain token is ignored.
    expect(mapError(429, { challenge: "required", siteKey: "x\"><script>" }, null)).toEqual({
      kind: "rate_limited",
      retryAfterS: null,
      challenge: { siteKey: null },
    });
  });

  it("falls back to unknown for anything else", () => {
    expect(mapError(500, { reason: "internal_error" }, null)).toEqual({ kind: "unknown", status: 500 });
    expect(mapError(400, { reason: "bad_request" }, null)).toEqual({ kind: "unknown", status: 400 });
    expect(mapError(403, null, null)).toEqual({ kind: "unknown", status: 403 });
    expect(mapError(409, "text", null)).toEqual({ kind: "unknown", status: 409 });
  });

  it("parses retry-after as delta seconds only", () => {
    expect(parseRetryAfter("5")).toBe(5);
    expect(parseRetryAfter(" 120 ")).toBe(120);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter("-1")).toBeNull();
    expect(parseRetryAfter("1.5")).toBeNull();
    expect(parseRetryAfter("Wed, 21 Oct 2026 07:28:00 GMT")).toBeNull();
  });

  it("parses the login body", () => {
    expect(parseLogin({ ok: true, accountId: "a", token: "t", expiresAt: 5, deviceToken: "d" })).toEqual({
      accountId: "a",
      token: "t",
      expiresAt: 5,
      deviceToken: "d",
    });
    expect(parseLogin({ accountId: "a", token: "t", expiresAt: 5 })?.deviceToken).toBeNull();
    expect(parseLogin({ accountId: "a", token: "t" })).toBeNull();
    expect(parseLogin(null)).toBeNull();
  });
});

describe("account API requests", () => {
  it("posts JSON without cookies or referrer and maps the result", async () => {
    const fetch = vi.fn<FetchLike>(async () => reply(200, { ok: true, accountId: "a", token: "t", expiresAt: 9 }));
    const api = createAccountApi({ baseUrl: "https://api.example/", fetch });
    const r = await api.login({ email: "a@b.example", password: "pw", deviceToken: "dev", challengeToken: null });
    expect(r).toEqual({ ok: true, value: { accountId: "a", token: "t", expiresAt: 9, deviceToken: null } });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://api.example/auth/login");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("omit");
    expect(init.referrerPolicy).toBe("no-referrer");
    expect(JSON.parse(String(init.body))).toEqual({ email: "a@b.example", password: "pw", deviceToken: "dev" });
  });

  it("sends the challenge token and the bearer token where needed", async () => {
    const fetch = vi.fn<FetchLike>(async () => reply(204));
    const api = createAccountApi({ baseUrl: "https://api.example", fetch });
    await api.logoutAll("sess");
    const init = fetch.mock.calls[0][1];
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer sess");
    fetch.mockImplementationOnce(async () => reply(429, { reason: "rate_limited" }, { "retry-after": "3" }));
    const r = await api.login({ email: "a@b.example", password: "pw", challengeToken: "cf-token" });
    expect(JSON.parse(String(fetch.mock.calls[1][1].body)).challengeToken).toBe("cf-token");
    expect(r).toEqual({ ok: false, error: { kind: "rate_limited", retryAfterS: 3 } });
  });

  it("accepts the documented success codes", async () => {
    const fetch = vi.fn<FetchLike>();
    const api = createAccountApi({ baseUrl: "https://api.example", fetch });
    fetch.mockResolvedValueOnce(reply(202, { ok: true }));
    expect((await api.register({ email: "a@b.example", username: "abc", password: "12345678", locale: "de" })).ok).toBe(true);
    expect(JSON.parse(String(fetch.mock.calls[0][1].body)).locale).toBe("de");
    fetch.mockResolvedValueOnce(reply(200, { ok: true }));
    expect((await api.verify("t")).ok).toBe(true);
    fetch.mockResolvedValueOnce(reply(202, { ok: true }));
    expect((await api.resetRequest("a@b.example")).ok).toBe(true);
    fetch.mockResolvedValueOnce(reply(204));
    expect((await api.reset("t", "12345678")).ok).toBe(true);
    fetch.mockResolvedValueOnce(reply(400, { ok: false, reason: "invalid_token" }));
    expect(await api.reset("t", "12345678")).toEqual({ ok: false, error: { kind: "invalid_token" } });
  });

  it("reports network errors, timeouts and a missing configuration", async () => {
    const failing = createAccountApi({ baseUrl: "https://api.example", fetch: async () => Promise.reject(new TypeError("offline")) });
    expect(await failing.verify("t")).toEqual({ ok: false, error: { kind: "network" } });

    const hanging: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    const slow = createAccountApi({ baseUrl: "https://api.example", fetch: hanging, timeoutMs: 10 });
    expect(await slow.verify("t")).toEqual({ ok: false, error: { kind: "timeout" } });

    const fetch = vi.fn<FetchLike>();
    const none = createAccountApi({ baseUrl: "", fetch });
    expect(await none.verify("t")).toEqual({ ok: false, error: { kind: "not_configured" } });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("treats a malformed success body as an unknown error", async () => {
    const api = createAccountApi({ baseUrl: "https://api.example", fetch: async () => new Response("not json", { status: 200 }) });
    expect(await api.login({ email: "a@b.example", password: "pw" })).toEqual({ ok: false, error: { kind: "unknown", status: 200 } });
  });
});
