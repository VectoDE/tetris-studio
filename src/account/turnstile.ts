/**
 * Cloudflare Turnstile for throttled logins (issue #18, part 4). The script
 * is loaded only when the server asks for a challenge, rendered explicitly
 * with action "login" (the server checks it), and its token goes back with
 * the next login request. CSP: script-src and frame-src allow
 * https://challenges.cloudflare.com, nothing else.
 */

export const TURNSTILE_SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
export const TURNSTILE_ACTION = "login";

interface TurnstileRenderOptions {
  sitekey: string;
  action: string;
  language?: string;
  theme?: "auto" | "light" | "dark";
  callback: (token: string) => void;
  "error-callback"?: () => void;
  "expired-callback"?: () => void;
  "timeout-callback"?: () => void;
}

export interface TurnstileApi {
  render(container: HTMLElement, opts: TurnstileRenderOptions): string | undefined;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | null = null;

/** Load the Turnstile script once; rejects on a load error or after `timeoutMs`. */
export function loadTurnstile(timeoutMs = 15_000): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (loading) return loading;
  loading = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT;
    script.async = true;
    script.referrerPolicy = "no-referrer";
    const fail = (e: Error) => {
      clearTimeout(timer);
      script.remove();
      loading = null;
      reject(e);
    };
    const timer = setTimeout(() => fail(new Error("turnstile timeout")), timeoutMs);
    script.addEventListener("load", () => {
      clearTimeout(timer);
      if (window.turnstile) resolve(window.turnstile);
      else fail(new Error("turnstile missing"));
    });
    script.addEventListener("error", () => fail(new Error("turnstile failed to load")));
    document.head.appendChild(script);
  });
  return loading;
}

/**
 * Show the widget in `container` and resolve with its token. Rejects when the
 * script cannot be loaded or the widget reports an error.
 */
export async function solveChallenge(container: HTMLElement, siteKey: string, language: string): Promise<string> {
  const api = await loadTurnstile();
  container.replaceChildren();
  return new Promise<string>((resolve, reject) => {
    // Holder instead of a const: a callback may fire before render() returns.
    const widget: { id?: string } = {};
    const cleanup = () => {
      if (widget.id !== undefined) {
        try {
          api.remove(widget.id);
        } catch {
          /* widget already gone */
        }
      }
    };
    widget.id = api.render(container, {
      sitekey: siteKey,
      action: TURNSTILE_ACTION,
      language,
      theme: "dark",
      callback: (token) => {
        resolve(token);
        // Removed after the token is taken; a new attempt renders a fresh widget.
        setTimeout(cleanup, 0);
      },
      "error-callback": () => {
        cleanup();
        reject(new Error("turnstile error"));
      },
      "timeout-callback": () => {
        cleanup();
        reject(new Error("turnstile timeout"));
      },
    });
  });
}
