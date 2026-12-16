import { describe, expect, it } from "vitest";
import {
  accountLink,
  alreadyRegisteredMail,
  createLogMailer,
  escapeHtml,
  isMailLocale,
  mailConfigFromEnv,
  pickMailLocale,
  resetMail,
  verifyMail,
} from "./accountMail";

const prodSmtp = {
  NODE_ENV: "production",
  SMTP_HOST: "smtp.example.net",
  MAIL_FROM: "Tetris Studio <noreply@example.net>",
  ACCOUNT_LINK_BASE: "https://play.example/",
};

describe("mailConfigFromEnv", () => {
  it("refuses to start in production without SMTP (#18)", () => {
    expect(() => mailConfigFromEnv({ NODE_ENV: "production", ACCOUNT_LINK_BASE: "https://play.example" })).toThrow(/SMTP_HOST must be set in production/);
  });

  it("needs an https link base in production", () => {
    expect(() => mailConfigFromEnv({ ...prodSmtp, ACCOUNT_LINK_BASE: undefined })).toThrow(/ACCOUNT_LINK_BASE must be set/);
    expect(() => mailConfigFromEnv({ ...prodSmtp, ACCOUNT_LINK_BASE: "http://play.example" })).toThrow(/https/);
    for (const bad of ["not a url", "javascript:alert(1)", "https://u:p@play.example", "https://play.example/?a=1", "https://play.example/#x"]) {
      expect(() => mailConfigFromEnv({ ...prodSmtp, ACCOUNT_LINK_BASE: bad })).toThrow();
    }
  });

  it("writes e-mails to the log in development without SMTP", () => {
    expect(mailConfigFromEnv({})).toEqual({ kind: "log", linkBase: "http://localhost:5173" });
  });

  it("parses SMTP settings: STARTTLS on 587 by default, implicit TLS on 465", () => {
    const c = mailConfigFromEnv({ ...prodSmtp, SMTP_USER: "u", SMTP_PASS: "p" });
    expect(c).toEqual({
      kind: "smtp",
      linkBase: "https://play.example",
      smtp: { host: "smtp.example.net", port: 587, secure: false, user: "u", pass: "p", from: "Tetris Studio <noreply@example.net>" },
    });
    const tls = mailConfigFromEnv({ ...prodSmtp, SMTP_PORT: "465" });
    expect(tls.kind === "smtp" && tls.smtp.secure).toBe(true);
    const sub = mailConfigFromEnv({ ...prodSmtp, ACCOUNT_LINK_BASE: "https://example.org/tetris/" });
    expect(sub.linkBase).toBe("https://example.org/tetris");
  });

  it("refuses incomplete or unsafe SMTP settings", () => {
    expect(() => mailConfigFromEnv({ ...prodSmtp, SMTP_PORT: "99999" })).toThrow(/SMTP_PORT/);
    expect(() => mailConfigFromEnv({ ...prodSmtp, SMTP_USER: "u" })).toThrow(/together/);
    expect(() => mailConfigFromEnv({ ...prodSmtp, SMTP_PASS: "p" })).toThrow(/together/);
    for (const from of ["", "no-address", "A <a@b.c>\r\nBcc: x@y.z", "a@b.c\nBcc: x@y.z", "<a@b.c>"]) {
      expect(() => mailConfigFromEnv({ ...prodSmtp, MAIL_FROM: from })).toThrow(/MAIL_FROM/);
    }
    expect(mailConfigFromEnv({ ...prodSmtp, MAIL_FROM: "noreply@example.net" }).kind).toBe("smtp");
  });
});

describe("account e-mails", () => {
  it("puts the token into the fragment, which browsers never send to a server", () => {
    const link = accountLink("https://play.example", "verify", "ab".repeat(32));
    expect(link).toBe(`https://play.example/account/verify#token=${"ab".repeat(32)}`);
    expect(new URL(link).search).toBe("");
  });

  it("contain the link and say how long it works", () => {
    const v = verifyMail("a@b.com", "https://x/account/verify#token=1");
    expect(v).toMatchObject({ to: "a@b.com" });
    expect(v.text).toContain("https://x/account/verify#token=1");
    expect(v.text).toContain("24 hours");
    const r = resetMail("a@b.com", "https://x/account/reset#token=2");
    expect(r.text).toContain("https://x/account/reset#token=2");
    expect(r.text).toContain("30 minutes");
    expect(alreadyRegisteredMail("a@b.com", "https://x").text).not.toContain("#token=");
  });

  it("exist in German and English, as plain text and HTML with the same link", () => {
    const link = "https://x/account/verify#token=1";
    for (const [locale, words] of [
      ["en", ["Confirm", "24 hours"]],
      ["de", ["Bestätige", "24 Stunden"]],
    ] as const) {
      for (const m of [verifyMail("a@b.com", link, locale), resetMail("a@b.com", link, locale), alreadyRegisteredMail("a@b.com", "https://x", locale)]) {
        expect(m.text.length).toBeGreaterThan(50);
        expect(m.html).toContain(`<html lang="${locale}">`);
        expect(m.html).toContain("<title>");
      }
      const v = verifyMail("a@b.com", link, locale);
      for (const w of words) {
        expect(v.subject + v.text).toContain(w);
        expect(v.html).toContain(w);
      }
      expect(v.html).toContain(`href="${link}"`);
    }
    expect(resetMail("a@b.com", "https://x/r", "de").text).toContain("30 Minuten");
    expect(alreadyRegisteredMail("a@b.com", "https://x", "de").html).toContain('href="https://x/account/forgot"');
  });

  it("escape every value inserted into the HTML", () => {
    const m = verifyMail("a@b.com", `https://x/a?"><script>alert(1)</script>&'`, "en");
    expect(m.html).not.toContain("<script>");
    expect(m.html).toContain("&lt;script&gt;");
    expect(m.html).toContain("&quot;&gt;");
    expect(m.html).toContain("&amp;&#39;");
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  });

  it("pick the stored language, else the best Accept-Language match, else English", () => {
    expect(pickMailLocale("de", "en-US")).toBe("de");
    expect(pickMailLocale(null, "de-DE,de;q=0.9,en;q=0.8")).toBe("de");
    expect(pickMailLocale(undefined, "fr-FR, en;q=0.5, de;q=0.7")).toBe("de");
    expect(pickMailLocale(undefined, "fr, it")).toBe("en");
    expect(pickMailLocale(undefined, "de;q=0, en;q=0.1")).toBe("en");
    expect(pickMailLocale(undefined, undefined)).toBe("en");
    expect(pickMailLocale("xx", "DE-at")).toBe("de");
    expect(pickMailLocale(undefined, "de;q=abc")).toBe("de");
    // Huge headers are cut before parsing.
    expect(pickMailLocale(undefined, "fr,".repeat(10_000) + "de")).toBe("en");
    expect(isMailLocale("en")).toBe(true);
    expect(isMailLocale("EN")).toBe(false);
  });

  it("the development mailer writes to the log", async () => {
    const lines: string[] = [];
    await createLogMailer((l) => lines.push(l)).send({ to: "a@b.com", subject: "S", text: "T", html: "<p>T</p>" });
    expect(lines[0]).toContain("a@b.com");
    expect(lines[0]).toContain("T");
  });
});
