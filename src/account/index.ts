/**
 * Entry point of the account pages: picks the language, wires API, token
 * store and pages, and routes /account/* paths (initial load, in-app links,
 * back/forward).
 */
import { createAccountApi } from "./api";
import { pickLocale, translate, type Locale } from "./i18n";
import { createAccountPages } from "./pages";
import { accountPath, parseAccountPath, takeTokenFromLocation, type AccountPage } from "./routes";
import { browserTokenStore } from "./tokenStore";

export interface AccountSetup {
  /** Element the pages render into. */
  root: HTMLElement;
  /** App base path (import.meta.env.BASE_URL). */
  base: string;
  /** API base URL from the build ("" = not configured). */
  apiBase: string;
  /** Show the account screen. */
  onShow: () => void;
  /** Back to the game menu. */
  onLeave: () => void;
}

export interface AccountController {
  locale: Locale;
  /** Route the current location; true if it is an account page (and it is now shown). */
  route(): boolean;
  /** Open an account page from inside the app. */
  open(page: AccountPage): void;
  isActive(): boolean;
}

export function setupAccount(s: AccountSetup): AccountController {
  const locale = pickLocale(typeof navigator === "undefined" ? [] : (navigator.languages ?? [navigator.language]));
  const appLang = document.documentElement.lang || "en";
  const appTitle = document.title;
  let active = false;

  const show = (page: AccountPage, token: string | null) => {
    active = true;
    document.documentElement.lang = locale;
    s.onShow();
    pages.render(page, { token });
  };

  const exit = () => {
    if (!active) return;
    active = false;
    document.documentElement.lang = appLang;
    document.title = appTitle;
    s.onLeave();
  };

  const pages = createAccountPages({
    root: s.root,
    base: s.base,
    api: createAccountApi({ baseUrl: s.apiBase }),
    store: browserTokenStore(),
    locale,
    navigate: (page) => open(page),
    leave: () => {
      history.pushState(null, "", s.base);
      exit();
    },
  });

  function open(page: AccountPage): void {
    history.pushState(null, "", accountPath(page, s.base));
    show(page, null);
    window.scrollTo(0, 0);
  }

  function route(): boolean {
    const page = parseAccountPath(location.pathname, s.base);
    if (!page) {
      exit();
      return false;
    }
    // Any fragment goes from the URL at once; only reset and verify use the token.
    const token = takeTokenFromLocation(location, history);
    show(page, page === "reset" || page === "verify" ? token : null);
    return true;
  }

  window.addEventListener("popstate", () => {
    route();
  });
  // A link opened while its page is already shown only changes the fragment.
  window.addEventListener("hashchange", () => {
    if (parseAccountPath(location.pathname, s.base) && location.hash !== "") route();
  });

  return { locale, route, open, isActive: () => active };
}

/** Label of the menu entry in the chosen language. */
export function accountMenuLabel(locale: Locale): string {
  return translate(locale, "menu.account");
}
