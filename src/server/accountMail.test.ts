import { describe, expect, it } from "vitest";
import { accountLink, alreadyRegisteredMail, createLogMailer, mailConfigFromEnv, resetMail, verifyMail } from "./accountMail";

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

  it("the development mailer writes to the log", async () => {
    const lines: string[] = [];
    await createLogMailer((l) => lines.push(l)).send({ to: "a@b.com", subject: "S", text: "T" });
    expect(lines[0]).toContain("a@b.com");
    expect(lines[0]).toContain("T");
  });
});
