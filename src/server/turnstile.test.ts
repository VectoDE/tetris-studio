import { describe, expect, it } from "vitest";
import { challengeConfigFromEnv, createTurnstileVerifier, TURNSTILE_SITEVERIFY_URL } from "./turnstile";

type Call = { url: string; body: URLSearchParams };

function fakeFetch(answer: unknown, status = 200) {
  const calls: Call[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: init?.body as URLSearchParams });
    if (answer instanceof Error) throw answer;
    return new Response(JSON.stringify(answer), { status });
  }) as typeof fetch;
  return { f, calls };
}

const quiet = () => undefined;

describe("createTurnstileVerifier", () => {
  it("accepts a token that siteverify confirms and sends secret, token and client IP", async () => {
    const { f, calls } = fakeFetch({ success: true, hostname: "play.example", action: "login" });
    const verify = createTurnstileVerifier({ secretKey: "s3cret", fetch: f, log: quiet });
    expect(await verify("tok", "203.0.113.7")).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(TURNSTILE_SITEVERIFY_URL);
    expect(calls[0].body.get("secret")).toBe("s3cret");
    expect(calls[0].body.get("response")).toBe("tok");
    expect(calls[0].body.get("remoteip")).toBe("203.0.113.7");
  });

  it("refuses unsuccessful answers, HTTP errors and network errors (fail-closed)", async () => {
    for (const [answer, status] of [
      [{ success: false, "error-codes": ["invalid-input-response"] }, 200],
      [{ success: "true" }, 200],
      [{ success: true }, 500],
      [new Error("ECONNRESET"), 200],
    ] as const) {
      const { f } = fakeFetch(answer, status);
      expect(await createTurnstileVerifier({ secretKey: "s", fetch: f, log: quiet })("tok", "1.2.3.4")).toBe(false);
    }
  });

  it("refuses empty or oversized tokens without calling siteverify", async () => {
    const { f, calls } = fakeFetch({ success: true });
    const verify = createTurnstileVerifier({ secretKey: "s", fetch: f, log: quiet });
    expect(await verify("", "1.2.3.4")).toBe(false);
    expect(await verify("x".repeat(2049), "1.2.3.4")).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("checks hostname and action when configured", async () => {
    const { f } = fakeFetch({ success: true, hostname: "evil.example", action: "login" });
    expect(await createTurnstileVerifier({ secretKey: "s", expectedHostname: "play.example", fetch: f, log: quiet })("t", "1.2.3.4")).toBe(false);
    const { f: f2 } = fakeFetch({ success: true, hostname: "play.example", action: "signup" });
    expect(await createTurnstileVerifier({ secretKey: "s", expectedAction: "login", fetch: f2, log: quiet })("t", "1.2.3.4")).toBe(false);
  });

  it("does not send a placeholder address as remoteip", async () => {
    const { f, calls } = fakeFetch({ success: true });
    await createTurnstileVerifier({ secretKey: "s", fetch: f, log: quiet })("t", "unknown");
    expect(calls[0].body.has("remoteip")).toBe(false);
  });
});

describe("challengeConfigFromEnv", () => {
  it("warns in production when no secret is configured, and wires nothing", () => {
    const c = challengeConfigFromEnv({ NODE_ENV: "production" });
    expect(c.verifyChallenge).toBeUndefined();
    expect(c.warning).toMatch(/TURNSTILE_SECRET_KEY is not set/);
  });

  it("stays silent in development without keys", () => {
    expect(challengeConfigFromEnv({})).toEqual({});
  });

  it("wires the verifier and the site key when both are set", async () => {
    const { f } = fakeFetch({ success: true, action: "login" });
    const c = challengeConfigFromEnv(
      { NODE_ENV: "production", TURNSTILE_SECRET_KEY: "sec", TURNSTILE_SITE_KEY: "site" },
      { fetch: f, log: quiet },
    );
    expect(c.siteKey).toBe("site");
    expect(c.warning).toBeUndefined();
    expect(await c.verifyChallenge?.("t", "1.2.3.4")).toBe(true);
  });

  it("requires the login action from the widget", async () => {
    const { f } = fakeFetch({ success: true, action: "other" });
    const c = challengeConfigFromEnv({ TURNSTILE_SECRET_KEY: "sec", TURNSTILE_SITE_KEY: "site" }, { fetch: f, log: quiet });
    expect(await c.verifyChallenge?.("t", "1.2.3.4")).toBe(false);
  });
});
