/**
 * Client-side checks before a request, mirroring the server rules in
 * src/server/accountService.ts (the server stays the authority; e.g. the
 * one-alphabet rule for usernames is only checked there).
 */
import type { MessageKey } from "./i18n";

export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 256;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const USERNAME_RE = /^[\p{L}\p{N}_.-]{3,32}$/u;

export function checkEmail(v: string): MessageKey | null {
  const e = v.trim();
  return e.length > 0 && e.length <= 254 && EMAIL_RE.test(e) ? null : "error.email";
}

export function checkUsername(v: string): MessageKey | null {
  return USERNAME_RE.test(v.trim()) ? null : "error.username";
}

/** New password (registration, reset). */
export function checkNewPassword(v: string): MessageKey | null {
  if (v.length < MIN_PASSWORD) return "error.password";
  if (v.length > MAX_PASSWORD) return "error.passwordLong";
  return null;
}

/** Password at sign-in: only present and not absurdly long. */
export function checkLoginPassword(v: string): MessageKey | null {
  if (v.length === 0) return "error.passwordRequired";
  if (v.length > MAX_PASSWORD) return "error.passwordLong";
  return null;
}

export function checkConfirm(password: string, confirm: string): MessageKey | null {
  return password === confirm ? null : "error.confirm";
}
