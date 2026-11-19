/**
 * Account e-mails (confirmation, password reset, "already registered") and
 * their configuration. Transport-agnostic: the server package supplies the
 * SMTP implementation (server/src/smtpMailer.ts); tests use a fake.
 */

export interface MailMessage {
  to: string;
  subject: string;
  /** Plain-text body. */
  text: string;
  /** HTML body with the same content; every inserted value is escaped. */
  html: string;
}

export interface Mailer {
  send(m: MailMessage): Promise<void>;
}

export interface SmtpConfig {
  host: string;
  port: number;
  /** Implicit TLS (port 465). Otherwise STARTTLS is required. */
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
}

export type MailConfig =
  | { kind: "smtp"; smtp: SmtpConfig; linkBase: string }
  /** Development only: the e-mail, link included, goes to the log. */
  | { kind: "log"; linkBase: string };

const DEV_LINK_BASE = "http://localhost:5173";
const ADDRESS = /^[^\s@<>"\p{C}]+@[^\s@<>"\p{C}]+\.[^\s@<>"\p{C}]+$/u;
/** "Name <a@b.c>" or "a@b.c"; no line breaks (header injection). */
const FROM_RE = /^(?:[^\r\n<>"\p{C}]{1,64} <([^\s<>]+)>|([^\s<>]+))$/u;

function linkBaseFromEnv(env: Record<string, string | undefined>, production: boolean): string {
  const raw = env.ACCOUNT_LINK_BASE?.trim();
  if (!raw) {
    if (production) throw new Error("ACCOUNT_LINK_BASE must be set in production (base URL of the links in account e-mails)");
    return DEV_LINK_BASE;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("ACCOUNT_LINK_BASE is not a valid URL");
  }
  if (production && url.protocol !== "https:") throw new Error("ACCOUNT_LINK_BASE must use https in production");
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("ACCOUNT_LINK_BASE must be an http(s) URL");
  if (url.search || url.hash || url.username || url.password) {
    throw new Error("ACCOUNT_LINK_BASE must not contain credentials, a query or a fragment");
  }
  return url.origin + url.pathname.replace(/\/+$/, "");
}

/**
 * Reads SMTP_HOST, SMTP_PORT (default 587), SMTP_SECURE, SMTP_USER,
 * SMTP_PASS, MAIL_FROM and ACCOUNT_LINK_BASE. Throws on a missing or invalid
 * setting. In production SMTP is mandatory; without SMTP_HOST outside
 * production the e-mails go to the log.
 */
export function mailConfigFromEnv(env: Record<string, string | undefined>): MailConfig {
  const production = env.NODE_ENV === "production";
  const linkBase = linkBaseFromEnv(env, production);
  const host = env.SMTP_HOST?.trim();
  if (!host) {
    if (production) {
      throw new Error(
        "SMTP_HOST must be set in production: registration and password reset send e-mails (see server/README.md)",
      );
    }
    return { kind: "log", linkBase };
  }
  const port = env.SMTP_PORT?.trim() ? Number(env.SMTP_PORT) : 587;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("SMTP_PORT must be a port number");
  const secureRaw = env.SMTP_SECURE?.trim().toLowerCase();
  const secure = secureRaw === undefined || secureRaw === "" ? port === 465 : secureRaw === "true";
  const user = env.SMTP_USER?.trim() || undefined;
  const pass = env.SMTP_PASS || undefined;
  if ((user === undefined) !== (pass === undefined)) throw new Error("set SMTP_USER and SMTP_PASS together");
  const from = env.MAIL_FROM?.trim() ?? "";
  const m = FROM_RE.exec(from);
  if (!m || !ADDRESS.test(m[1] ?? m[2] ?? "")) throw new Error('MAIL_FROM must be "Name <address>" or an address');
  return { kind: "smtp", smtp: { host, port, secure, user, pass, from }, linkBase };
}

/** Development mailer: writes the e-mail, link included, to the log. */
export function createLogMailer(log: (msg: string) => void = (m) => console.log(m)): Mailer {
  return {
    async send(m) {
      log(`[mail] development mode, no SMTP configured. To: ${m.to}\nSubject: ${m.subject}\n\n${m.text}`);
    },
  };
}

/**
 * Links carry the token in the fragment ("#token=..."): browsers never send
 * the fragment to the web server, so it stays out of access logs and Referer
 * headers. The client page reads it and posts it to the API.
 */
export function accountLink(linkBase: string, kind: "verify" | "reset", token: string): string {
  return `${linkBase}/account/${kind}#token=${token}`;
}

/** Languages of the account e-mails. English is the fallback. */
export const MAIL_LOCALES = ["en", "de"] as const;
export type MailLocale = (typeof MAIL_LOCALES)[number];

export function isMailLocale(v: unknown): v is MailLocale {
  return typeof v === "string" && (MAIL_LOCALES as readonly string[]).includes(v);
}

/**
 * Language of an account e-mail: the account's stored language if there is
 * one, else the best supported match of an Accept-Language header (RFC 9110
 * quality values; only the primary subtag counts), else English. The header
 * is bounded before parsing.
 */
export function pickMailLocale(stored: unknown, acceptLanguage: string | undefined): MailLocale {
  if (isMailLocale(stored)) return stored;
  if (!acceptLanguage) return "en";
  let best: MailLocale = "en";
  let bestQ = 0;
  for (const part of acceptLanguage.slice(0, 512).split(",").slice(0, 20)) {
    const [tag, ...params] = part.trim().split(";");
    const primary = tag.trim().toLowerCase().split("-")[0];
    let q = 1;
    for (const p of params) {
      const m = /^\s*q\s*=\s*([01](?:\.\d{0,3})?)\s*$/i.exec(p);
      if (m) q = Number(m[1]);
    }
    if (isMailLocale(primary) && q > bestQ) {
      best = primary;
      bestQ = q;
    }
  }
  return best;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

/** One e-mail: paragraphs of text and one link, rendered as plain text and HTML. */
interface MailBody {
  subject: string;
  intro: string;
  link: string;
  linkLabel: string;
  outro: string[];
}

const SIGNATURE = "Tetris Studio";

function render(to: string, locale: MailLocale, b: MailBody): MailMessage {
  const text = [b.intro, b.link, ...b.outro, SIGNATURE].join("\n\n");
  const p = (t: string) => `<p style="margin:0 0 16px">${escapeHtml(t)}</p>`;
  const href = escapeHtml(b.link);
  const html =
    `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(b.subject)}</title></head>` +
    `<body style="margin:0;padding:24px;background:#ffffff;color:#1a1a1a;font:16px/1.5 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif">` +
    `<div style="max-width:560px;margin:0 auto">` +
    p(b.intro) +
    `<p style="margin:0 0 16px"><a href="${href}" style="display:inline-block;padding:12px 20px;background:#1d4ed8;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600">${escapeHtml(b.linkLabel)}</a></p>` +
    `<p style="margin:0 0 16px;font-size:14px;color:#4a4a4a;word-break:break-all">${href}</p>` +
    b.outro.map(p).join("") +
    p(SIGNATURE) +
    `</div></body></html>`;
  return { to, subject: b.subject, text, html };
}

const TEXTS = {
  en: {
    verify: (link: string): MailBody => ({
      subject: "Confirm your Tetris Studio account",
      intro: "Please confirm your e-mail address to finish creating your account:",
      link,
      linkLabel: "Confirm e-mail address",
      outro: [
        "The link works once and expires in 24 hours. If you did not create an account, ignore this e-mail: " +
          "the unconfirmed account and the address are deleted after 24 hours.",
      ],
    }),
    reset: (link: string): MailBody => ({
      subject: "Reset your Tetris Studio password",
      intro:
        "Someone asked to reset the password of the Tetris Studio account for this address. To choose a new password, open:",
      link,
      linkLabel: "Choose a new password",
      outro: [
        "The link works once and expires in 30 minutes. Setting a new password signs out every device. " +
          "If you did not ask for this, ignore this e-mail; your password stays the same.",
      ],
    }),
    registered: (link: string): MailBody => ({
      subject: "Your Tetris Studio account",
      intro:
        "Someone tried to create a Tetris Studio account with this address, but an account already exists. " +
        "If that was you and you cannot sign in, reset your password here:",
      link,
      linkLabel: "Reset password",
      outro: [
        "Setting a new password also confirms the address. Confirmation links sent earlier for this address " +
          "no longer work. If it was not you, ignore this e-mail; your password stays the same.",
      ],
    }),
  },
  de: {
    verify: (link: string): MailBody => ({
      subject: "Bestätige dein Tetris-Studio-Konto",
      intro: "Bitte bestätige deine E-Mail-Adresse, damit dein Konto fertig angelegt wird:",
      link,
      linkLabel: "E-Mail-Adresse bestätigen",
      outro: [
        "Der Link funktioniert einmal und ist 24 Stunden gültig. Hast du kein Konto angelegt, ignoriere diese E-Mail: " +
          "Das unbestätigte Konto und die Adresse werden nach 24 Stunden gelöscht.",
      ],
    }),
    reset: (link: string): MailBody => ({
      subject: "Passwort für Tetris Studio zurücksetzen",
      intro:
        "Für das Tetris-Studio-Konto mit dieser Adresse wurde ein neues Passwort angefordert. Hier kannst du es festlegen:",
      link,
      linkLabel: "Neues Passwort festlegen",
      outro: [
        "Der Link funktioniert einmal und ist 30 Minuten gültig. Mit dem neuen Passwort werden alle Geräte abgemeldet. " +
          "Hast du das nicht angefordert, ignoriere diese E-Mail. Dein Passwort bleibt dann unverändert.",
      ],
    }),
    registered: (link: string): MailBody => ({
      subject: "Dein Tetris-Studio-Konto",
      intro:
        "Jemand wollte mit dieser Adresse ein Tetris-Studio-Konto anlegen, es gibt aber schon eines. " +
        "Warst du das und kommst nicht mehr hinein, setz hier dein Passwort zurück:",
      link,
      linkLabel: "Passwort zurücksetzen",
      outro: [
        "Mit dem neuen Passwort ist die Adresse auch bestätigt. Früher verschickte Bestätigungslinks für diese Adresse " +
          "gelten nicht mehr. Warst du es nicht, ignoriere diese E-Mail. Dein Passwort bleibt unverändert.",
      ],
    }),
  },
} satisfies Record<MailLocale, Record<"verify" | "reset" | "registered", (link: string) => MailBody>>;

export function verifyMail(to: string, link: string, locale: MailLocale = "en"): MailMessage {
  return render(to, locale, TEXTS[locale].verify(link));
}

export function resetMail(to: string, link: string, locale: MailLocale = "en"): MailMessage {
  return render(to, locale, TEXTS[locale].reset(link));
}

export function alreadyRegisteredMail(to: string, linkBase: string, locale: MailLocale = "en"): MailMessage {
  return render(to, locale, TEXTS[locale].registered(`${linkBase}/account/forgot`));
}
