/**
 * Account e-mails (confirmation, password reset, "already registered") and
 * their configuration. Transport-agnostic: the server package supplies the
 * SMTP implementation (server/src/smtpMailer.ts); tests use a fake.
 */

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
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

const SIGNATURE = "\n\nTetris Studio";

export function verifyMail(to: string, link: string): MailMessage {
  return {
    to,
    subject: "Confirm your Tetris Studio account",
    text:
      "Please confirm your e-mail address to finish creating your account:\n\n" +
      `${link}\n\n` +
      "The link works once and expires in 24 hours. If you did not create an account, ignore this e-mail: " +
      "the unconfirmed account and the address are deleted after 24 hours." +
      SIGNATURE,
  };
}

export function resetMail(to: string, link: string): MailMessage {
  return {
    to,
    subject: "Reset your Tetris Studio password",
    text:
      "Someone asked to reset the password of the Tetris Studio account for this address. " +
      "To choose a new password, open:\n\n" +
      `${link}\n\n` +
      "The link works once and expires in 30 minutes. Setting a new password signs out every device. " +
      "If you did not ask for this, ignore this e-mail; your password stays the same." +
      SIGNATURE,
  };
}

export function alreadyRegisteredMail(to: string, linkBase: string): MailMessage {
  return {
    to,
    subject: "Your Tetris Studio account",
    text:
      "Someone tried to create a Tetris Studio account with this address, but an account already exists. " +
      "If that was you and you cannot sign in, reset your password here:\n\n" +
      `${linkBase}/account/forgot\n\n` +
      "Setting a new password also confirms the address. Confirmation links sent earlier for this address " +
      "no longer work. If it was not you, ignore this e-mail; your password stays the same." +
      SIGNATURE,
  };
}
