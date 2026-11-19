/**
 * Account pages (issue #18): sign in, create account, forgot password, new
 * password, confirm e-mail. Plain DOM like the rest of the client; text only
 * via textContent. Accessibility (WCAG 2.2 AA): visible labels, autocomplete
 * hints, errors in live regions and tied to their fields with
 * aria-describedby, focus on the heading after navigation and on the first
 * error after a failed submit, everything reachable by keyboard.
 */
import type { AccountApi, AccountError } from "./api";
import { formatWait, type Locale, type MessageKey, translator } from "./i18n";
import { accountPath, type AccountPage } from "./routes";
import type { TokenStore } from "./tokenStore";
import { solveChallenge } from "./turnstile";
import { checkConfirm, checkEmail, checkLoginPassword, checkNewPassword, checkUsername } from "./validate";

export interface AccountPagesDeps {
  /** Element the page is rendered into (cleared on every render). */
  root: HTMLElement;
  /** Base path of the app ("/" or "/game/"). */
  base: string;
  api: AccountApi;
  store: TokenStore;
  locale: Locale;
  /** Go to another account page (pushState + render). */
  navigate: (page: AccountPage) => void;
  /** Leave the account pages, back to the game menu. */
  leave: () => void;
}

export interface RenderOptions {
  /** One-time token taken from the link fragment (reset, verify). */
  token?: string | null;
  /** Message shown in the status region after the page is drawn. */
  notice?: MessageKey;
}

type Child = Node | string | null | undefined | false;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | boolean | undefined> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === "class") node.className = String(v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    node.append(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return node;
}

interface Field {
  wrap: HTMLElement;
  input: HTMLInputElement;
  setError(text: string | null): void;
}

let fieldSeq = 0;

function field(opts: {
  name: string;
  label: string;
  type: "email" | "text" | "password";
  autocomplete: string;
  hint?: string;
}): Field {
  const id = `acc-${opts.name}-${++fieldSeq}`;
  const hintId = opts.hint ? `${id}-hint` : undefined;
  const errorId = `${id}-error`;
  const input = h("input", {
    id,
    name: opts.name,
    type: opts.type,
    autocomplete: opts.autocomplete,
    required: true,
    "aria-describedby": hintId,
    spellcheck: opts.type === "password" ? undefined : "false",
    autocapitalize: opts.type === "password" ? undefined : "none",
    inputmode: opts.type === "email" ? "email" : undefined,
  });
  const error = h("p", { id: errorId, class: "field-error" });
  const wrap = h(
    "div",
    { class: "field" },
    h("label", { for: id }, opts.label),
    opts.hint ? h("p", { id: hintId, class: "field-hint" }, opts.hint) : null,
    input,
    error,
  );
  return {
    wrap,
    input,
    setError(text) {
      error.textContent = text ?? "";
      const described = [hintId, text ? errorId : undefined].filter(Boolean).join(" ");
      if (described) input.setAttribute("aria-describedby", described);
      else input.removeAttribute("aria-describedby");
      if (text) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    },
  };
}

export function createAccountPages(deps: AccountPagesDeps): { render(page: AccountPage, opts?: RenderOptions): void } {
  const t = translator(deps.locale);

  /** Message for an API outcome that is not tied to one field. */
  function errorText(e: AccountError): string {
    switch (e.kind) {
      case "invalid_credentials":
        return t("error.credentials");
      case "email_unverified":
        return t("error.unverified");
      case "username_taken":
        return t("error.usernameTaken");
      case "invalid":
        return t("error.invalid");
      case "invalid_password":
        return t("error.password");
      case "invalid_token":
        return t("error.invalidToken");
      case "rate_limited":
        return e.retryAfterS !== null
          ? t("error.rateLimited", { wait: formatWait(deps.locale, e.retryAfterS) })
          : t("error.rateLimitedNoTime");
      case "busy":
        return t("error.busy");
      case "network":
        return t("error.network");
      case "timeout":
        return t("error.timeout");
      case "not_configured":
        return t("error.notConfigured");
      case "unauthorized":
        return t("account.loggedOut");
      case "unknown":
        return t("error.unknown", { status: e.status });
    }
  }

  /** In-app link: a real <a href>, so it works with keyboard, middle click and "open in new tab". */
  function pageLink(page: AccountPage, key: MessageKey): HTMLAnchorElement {
    const a = h("a", { href: accountPath(page, deps.base) }, t(key));
    a.addEventListener("click", (ev) => {
      if (ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      ev.preventDefault();
      deps.navigate(page);
    });
    return a;
  }

  function backLink(): HTMLAnchorElement {
    const a = h("a", { href: deps.base, class: "account-back" }, `← ${t("nav.back")}`);
    a.addEventListener("click", (ev) => {
      if (ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      ev.preventDefault();
      deps.leave();
    });
    return a;
  }

  /** Common frame: back link, heading, intro, live regions, then the page body. */
  function frame(titleKey: MessageKey, introKey: MessageKey | null) {
    const heading = h("h1", { id: "account-heading", class: "account-title", tabindex: "-1" }, t(titleKey));
    const intro = introKey ? h("p", { class: "account-intro" }, t(introKey)) : null;
    // Errors: assertive (role=alert). Progress and results: polite (role=status).
    const alert = h("div", { id: "account-alert", class: "account-alert", role: "alert", tabindex: "-1" });
    const status = h("div", { id: "account-status", class: "account-status", role: "status", "aria-live": "polite" });
    const body = h("div", { class: "account-body" });
    const links = h("nav", { class: "account-links", "aria-label": t("menu.account") });
    deps.root.replaceChildren(backLink(), heading, intro ?? "", alert, status, body, links);
    document.title = `${t(titleKey)} – ${t("title.suffix")}`;
    return {
      heading,
      alert,
      status,
      body,
      links,
      setTitle(key: MessageKey) {
        heading.textContent = t(key);
        document.title = `${t(key)} – ${t("title.suffix")}`;
        intro?.remove();
      },
      showError(text: string, focus = true) {
        status.textContent = "";
        alert.textContent = text;
        if (focus) alert.focus();
      },
      clearMessages() {
        alert.textContent = "";
        status.textContent = "";
      },
      setLinks(...items: HTMLAnchorElement[]) {
        links.replaceChildren(...items.map((a) => h("p", {}, a)));
      },
    };
  }

  type Frame = ReturnType<typeof frame>;

  function form(f: Frame, fields: Field[], submitKey: MessageKey, onSubmit: (form: HTMLFormElement) => Promise<void>) {
    const button = h("button", { type: "submit", class: "primary" }, t(submitKey));
    const el = h("form", { class: "account-form", novalidate: true }, ...fields.map((x) => x.wrap), button);
    let pending = false;
    el.addEventListener("submit", (ev) => {
      ev.preventDefault();
      if (pending) return;
      pending = true;
      button.disabled = true;
      el.setAttribute("aria-busy", "true");
      f.clearMessages();
      f.status.textContent = t("busy.sending");
      onSubmit(el).finally(() => {
        pending = false;
        button.disabled = false;
        el.removeAttribute("aria-busy");
        if (f.status.textContent === t("busy.sending")) f.status.textContent = "";
      });
    });
    f.body.append(el);
    return { el, button };
  }

  /**
   * Run the checks; mark every failing field, announce a summary and focus
   * the first failing field. True when all passed.
   */
  function validate(f: Frame, checks: Array<[Field, MessageKey | null]>): boolean {
    let first: Field | null = null;
    for (const [fld, err] of checks) {
      fld.setError(err ? t(err) : null);
      if (err && !first) first = fld;
    }
    if (!first) return true;
    f.status.textContent = "";
    f.alert.textContent = t("error.summary");
    first.input.focus();
    return false;
  }

  /** Replace the form with a result text (success pages). */
  function done(f: Frame, titleKey: MessageKey, text: string, ...links: HTMLAnchorElement[]) {
    f.setTitle(titleKey);
    f.clearMessages();
    f.body.replaceChildren(h("p", { class: "account-done" }, text));
    f.setLinks(...links);
    f.heading.focus();
  }

  /* ---------------- Pages ---------------- */

  function signedIn(f: Frame, session: { token: string }) {
    f.setTitle("account.title");
    f.status.textContent = t("account.signedIn");
    const logout = h("button", { type: "button", class: "primary" }, t("account.logout"));
    const logoutAll = h("button", { type: "button" }, t("account.logoutAll"));
    const run = async (all: boolean) => {
      logout.disabled = true;
      logoutAll.disabled = true;
      const r = all ? await deps.api.logoutAll(session.token) : await deps.api.logout(session.token);
      if (!r.ok && r.error.kind !== "unauthorized") {
        // Not reached the server: the session stays, so the user can retry.
        logout.disabled = false;
        logoutAll.disabled = false;
        f.showError(errorText(r.error));
        return;
      }
      deps.store.clearSession();
      if (all) deps.store.clearDeviceToken();
      render("login", { notice: all ? "account.loggedOutAll" : "account.loggedOut" });
    };
    logout.addEventListener("click", () => void run(false));
    logoutAll.addEventListener("click", () => void run(true));
    f.body.replaceChildren(h("div", { class: "account-actions" }, logout, logoutAll));
    f.links.replaceChildren();
  }

  function loginPage(f: Frame) {
    const session = deps.store.getSession();
    if (session) {
      signedIn(f, session);
      return;
    }
    const email = field({ name: "email", label: t("field.email"), type: "email", autocomplete: "email" });
    const password = field({ name: "password", label: t("field.password"), type: "password", autocomplete: "current-password" });
    const challengeHint = h("p", { id: "account-challenge-hint", class: "field-hint", hidden: true }, t("login.challenge"));
    const challenge = h("div", {
      id: "account-challenge",
      class: "account-challenge",
      hidden: true,
      "aria-describedby": "account-challenge-hint",
    });
    const { el } = form(f, [email, password], "login.submit", async () => {
      if (!validate(f, [[email, checkEmail(email.input.value)], [password, checkLoginPassword(password.input.value)]])) {
        return;
      }
      await attempt(null);
    });
    el.insertBefore(challengeHint, el.lastElementChild);
    el.insertBefore(challenge, el.lastElementChild);

    async function attempt(challengeToken: string | null): Promise<void> {
      const r = await deps.api.login({
        email: email.input.value.trim(),
        password: password.input.value,
        deviceToken: deps.store.getDeviceToken(),
        challengeToken,
      });
      if (r.ok) {
        deps.store.setSession({ accountId: r.value.accountId, token: r.value.token, expiresAt: r.value.expiresAt });
        if (r.value.deviceToken) deps.store.setDeviceToken(r.value.deviceToken);
        password.input.value = "";
        signedIn(f, r.value);
        f.heading.focus();
        return;
      }
      const e = r.error;
      if (e.kind === "rate_limited" && e.challenge && e.challenge.siteKey && challengeToken === null) {
        // Human check: load Turnstile on demand, then send the login again with its token.
        challengeHint.hidden = false;
        challenge.hidden = false;
        f.status.textContent = t("login.challenge");
        let token: string;
        try {
          token = await solveChallenge(challenge, e.challenge.siteKey, deps.locale);
        } catch {
          f.showError(t("login.challengeFailed", { wait: formatWait(deps.locale, e.retryAfterS ?? 1) }));
          return;
        }
        challengeHint.hidden = true;
        challenge.hidden = true;
        f.status.textContent = t("busy.sending");
        await attempt(token);
        return;
      }
      if (e.kind === "invalid_credentials") {
        password.input.value = "";
      }
      f.showError(errorText(e));
    }

    f.setLinks(pageLink("forgot", "nav.forgot"), pageLink("register", "nav.register"));
  }

  function registerPage(f: Frame) {
    const email = field({ name: "email", label: t("field.email"), type: "email", autocomplete: "email" });
    const username = field({
      name: "username",
      label: t("field.username"),
      type: "text",
      autocomplete: "username",
      hint: t("hint.username"),
    });
    const password = field({
      name: "password",
      label: t("field.password"),
      type: "password",
      autocomplete: "new-password",
      hint: t("hint.password"),
    });
    form(f, [email, username, password], "register.submit", async () => {
      const ok = validate(f, [
        [email, checkEmail(email.input.value)],
        [username, checkUsername(username.input.value)],
        [password, checkNewPassword(password.input.value)],
      ]);
      if (!ok) return;
      const address = email.input.value.trim();
      const r = await deps.api.register({
        email: address,
        username: username.input.value.trim(),
        password: password.input.value,
        // Language of the confirmation e-mail.
        locale: deps.locale,
      });
      if (r.ok) {
        done(f, "register.doneTitle", t("register.done", { email: address }), pageLink("login", "nav.login"));
        return;
      }
      if (r.error.kind === "username_taken") {
        username.setError(t("error.usernameTaken"));
        f.showError(t("error.usernameTaken"), false);
        username.input.focus();
        return;
      }
      if (r.error.kind === "invalid_password") {
        password.setError(t("error.password"));
        f.showError(t("error.password"), false);
        password.input.focus();
        return;
      }
      f.showError(errorText(r.error));
    });
    f.setLinks(pageLink("login", "nav.login"));
  }

  function forgotPage(f: Frame) {
    const email = field({ name: "email", label: t("field.email"), type: "email", autocomplete: "email" });
    form(f, [email], "forgot.submit", async () => {
      if (!validate(f, [[email, checkEmail(email.input.value)]])) return;
      const address = email.input.value.trim();
      const r = await deps.api.resetRequest(address);
      if (r.ok) {
        done(f, "forgot.doneTitle", t("forgot.done", { email: address }), pageLink("login", "nav.login"));
        return;
      }
      f.showError(errorText(r.error));
    });
    f.setLinks(pageLink("login", "nav.login"));
  }

  function resetPage(f: Frame, token: string | null) {
    if (!token) {
      f.showError(t("error.missingToken"), false);
      f.setLinks(pageLink("forgot", "nav.requestNew"));
      return;
    }
    const password = field({
      name: "new-password",
      label: t("field.newPassword"),
      type: "password",
      autocomplete: "new-password",
      hint: t("hint.password"),
    });
    const confirm = field({
      name: "confirm-password",
      label: t("field.confirmPassword"),
      type: "password",
      autocomplete: "new-password",
    });
    form(f, [password, confirm], "reset.submit", async () => {
      const ok = validate(f, [
        [password, checkNewPassword(password.input.value)],
        [confirm, checkNewPassword(password.input.value) ? null : checkConfirm(password.input.value, confirm.input.value)],
      ]);
      if (!ok) return;
      const r = await deps.api.reset(token, password.input.value);
      if (r.ok) {
        // A reset ends every session, this one included.
        deps.store.clearSession();
        done(f, "reset.doneTitle", t("reset.done"), pageLink("login", "nav.login"));
        return;
      }
      if (r.error.kind === "invalid_password") {
        password.setError(t("error.password"));
        f.showError(t("error.password"), false);
        password.input.focus();
        return;
      }
      if (r.error.kind === "invalid_token") {
        f.body.replaceChildren();
        f.showError(t("error.invalidToken"));
        f.setLinks(pageLink("forgot", "nav.requestNew"));
        return;
      }
      f.showError(errorText(r.error));
    });
    f.setLinks(pageLink("login", "nav.login"));
  }

  function verifyPage(f: Frame, token: string | null) {
    if (!token) {
      f.showError(t("error.missingToken"), false);
      f.setLinks(pageLink("login", "nav.login"), pageLink("register", "nav.register"));
      return;
    }
    // R6-L1: nothing is sent on load. Mail scanners that open links with
    // JavaScript would otherwise confirm an account a stranger registered
    // with this address. The token stays in memory (the fragment is already
    // gone from the URL) until the owner clicks.
    const button = h("button", { type: "submit", class: "primary" }, t("verify.submit"));
    const el = h("form", { class: "account-form" }, h("p", { class: "account-intro" }, t("verify.intro")), button);
    let pending = false;
    el.addEventListener("submit", (ev) => {
      ev.preventDefault();
      if (pending) return;
      pending = true;
      button.disabled = true;
      f.clearMessages();
      f.status.textContent = t("verify.working");
      void deps.api.verify(token).then((r) => {
        if (r.ok) {
          done(f, "verify.doneTitle", t("verify.done"), pageLink("login", "nav.login"));
          return;
        }
        if (r.error.kind === "invalid_token") el.remove();
        else {
          pending = false;
          button.disabled = false;
        }
        f.showError(errorText(r.error));
        f.setLinks(pageLink("login", "nav.login"), pageLink("register", "nav.register"));
      });
    });
    f.body.append(el);
  }

  const TITLES: Record<AccountPage, [MessageKey, MessageKey | null]> = {
    login: ["login.title", "login.intro"],
    register: ["register.title", "register.intro"],
    forgot: ["forgot.title", "forgot.intro"],
    reset: ["reset.title", "reset.intro"],
    verify: ["verify.title", null],
  };

  function render(page: AccountPage, opts: RenderOptions = {}): void {
    const [title, intro] = TITLES[page];
    const f = frame(title, intro);
    switch (page) {
      case "login":
        loginPage(f);
        break;
      case "register":
        registerPage(f);
        break;
      case "forgot":
        forgotPage(f);
        break;
      case "reset":
        resetPage(f, opts.token ?? null);
        break;
      case "verify":
        verifyPage(f, opts.token ?? null);
        break;
    }
    if (opts.notice) f.status.textContent = t(opts.notice);
    // Errors shown while drawing keep their own focus target.
    if (document.activeElement === document.body || !deps.root.contains(document.activeElement)) f.heading.focus();
  }

  return { render };
}
