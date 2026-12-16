import nodemailer from "nodemailer";
import type { Mailer, SmtpConfig } from "../../src/server/accountMail";

/**
 * SMTP transport for the account e-mails. TLS is mandatory: implicit TLS on
 * port 465 (`secure`), otherwise STARTTLS is required (`requireTLS`), with
 * certificate checks always on and TLS 1.2 as the minimum. Short timeouts, so
 * a slow mail server never piles up open connections. Nodemailer's own
 * logging stays off (it would print addresses and message bodies).
 */
export function createSmtpMailer(cfg: SmtpConfig): Mailer {
  const transport = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    requireTLS: !cfg.secure,
    auth: cfg.user !== undefined && cfg.pass !== undefined ? { user: cfg.user, pass: cfg.pass } : undefined,
    tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    pool: true,
    maxConnections: 2,
    logger: false,
    debug: false,
  });
  return {
    async send(m) {
      // Address object, not a string: no address-list parsing of the recipient (R5-L2).
      await transport.sendMail({ from: cfg.from, to: { name: "", address: m.to }, subject: m.subject, text: m.text, html: m.html });
    },
  };
}
