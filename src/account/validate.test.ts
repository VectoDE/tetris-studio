import { describe, expect, it } from "vitest";
import { checkConfirm, checkEmail, checkLoginPassword, checkNewPassword, checkUsername } from "./validate";

describe("account form checks", () => {
  it("checks e-mail addresses", () => {
    expect(checkEmail("name@example.com")).toBeNull();
    expect(checkEmail("  name@example.com ")).toBeNull();
    const bad = ["", "name", "name@", "@example.com", "a b@example.com", "name@example", `${"a".repeat(250)}@x.de`];
    for (const v of bad) expect(checkEmail(v)).toBe("error.email");
  });

  it("checks usernames like the server (length and characters)", () => {
    expect(checkUsername("abc")).toBeNull();
    expect(checkUsername("Jörg_2.-")).toBeNull();
    expect(checkUsername("a".repeat(32))).toBeNull();
    for (const v of ["ab", "a".repeat(33), "has space", "semi;colon", ""]) expect(checkUsername(v)).toBe("error.username");
  });

  it("checks passwords (8 to 256 characters)", () => {
    expect(checkNewPassword("1234567")).toBe("error.password");
    expect(checkNewPassword("12345678")).toBeNull();
    expect(checkNewPassword("x".repeat(256))).toBeNull();
    expect(checkNewPassword("x".repeat(257))).toBe("error.passwordLong");
    expect(checkLoginPassword("")).toBe("error.passwordRequired");
    expect(checkLoginPassword("short")).toBeNull();
    expect(checkLoginPassword("x".repeat(257))).toBe("error.passwordLong");
    expect(checkConfirm("abcdefgh", "abcdefgh")).toBeNull();
    expect(checkConfirm("abcdefgh", "abcdefgH")).toBe("error.confirm");
  });
});
