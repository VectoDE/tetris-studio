/**
 * Texts of the account pages in German and English (issue #18). Deliberately
 * small: only these pages are translated so far, the rest of the client is
 * English. The language comes from navigator.languages; anything that is not
 * German falls back to English.
 */

export type Locale = "de" | "en";

const en = {
  "menu.account": "Account",
  "nav.back": "Back to the game",
  "nav.login": "Sign in",
  "nav.register": "Create an account",
  "nav.forgot": "Forgot your password?",
  "nav.requestNew": "Request a new link",
  "title.suffix": "Tetris Studio",

  "field.email": "E-mail address",
  "field.username": "Username",
  "field.password": "Password",
  "field.newPassword": "New password",
  "field.confirmPassword": "Repeat the new password",
  "hint.username": "3 to 32 characters: letters, digits, _ . -, all from one alphabet.",
  "hint.password": "At least 8 characters.",

  "error.summary": "Please correct the marked fields.",
  "error.email": "Enter your e-mail address, for example name@example.com.",
  "error.username": "The username needs 3 to 32 characters: letters, digits, _ . - from one alphabet.",
  "error.usernameTaken": "This username is taken. Please choose another one.",
  "error.password": "The password needs at least 8 characters.",
  "error.passwordLong": "The password may have at most 256 characters.",
  "error.passwordRequired": "Enter your password.",
  "error.confirm": "The two passwords do not match.",
  "error.invalid": "The server did not accept these details. Check the e-mail address and the username.",
  "error.credentials": "E-mail address or password is wrong.",
  "error.unverified":
    "Your e-mail address is not confirmed yet. Open the link in the e-mail we sent you, then sign in. The link is valid for 24 hours.",
  "error.rateLimited": "Too many attempts. Please try again in {wait}.",
  "error.rateLimitedNoTime": "Too many attempts. Please try again later.",
  "error.busy": "The server is busy right now. Please try again in a moment.",
  "error.network": "The server cannot be reached. Check your connection and try again.",
  "error.timeout": "The server did not answer in time. Please try again.",
  "error.notConfigured": "Accounts are not available in this build (no server address configured).",
  "error.unknown": "Something went wrong (status {status}). Please try again later.",
  "error.invalidToken": "This link is invalid, has expired or was already used.",
  "error.missingToken": "This link is incomplete. Open it again from the e-mail, or request a new one.",

  "login.title": "Sign in",
  "login.intro": "Sign in with your e-mail address and password.",
  "login.submit": "Sign in",
  "login.challenge": "Please confirm that you are human. Sign-in continues automatically afterwards.",
  "login.challengeFailed":
    "The check could not be loaded. Please try again in {wait} or reload the page.",

  "account.title": "Your account",
  "account.signedIn": "You are signed in.",
  "account.logout": "Sign out",
  "account.logoutAll": "Sign out on all devices",
  "account.loggedOut": "You are signed out.",
  "account.loggedOutAll": "You are signed out on all devices.",

  "register.title": "Create an account",
  "register.intro": "We send you a link to confirm your e-mail address.",
  "register.submit": "Create account",
  "register.doneTitle": "Check your inbox",
  "register.done":
    "We sent an e-mail to {email}. Open the link in it within 24 hours to confirm your address. If the address already has an account, the e-mail explains how to reset the password instead.",

  "forgot.title": "Forgot your password",
  "forgot.intro": "Enter your e-mail address. We send you a link to choose a new password.",
  "forgot.submit": "Send link",
  "forgot.doneTitle": "Check your inbox",
  "forgot.done":
    "If an account exists for {email}, we sent a link to it. It is valid for 30 minutes and works once.",

  "reset.title": "Choose a new password",
  "reset.intro": "Setting a new password signs you out on every device.",
  "reset.submit": "Save password",
  "reset.doneTitle": "Password changed",
  "reset.done": "Your new password is saved. You can sign in now.",

  "verify.title": "Confirm your e-mail address",
  "verify.working": "Confirming your e-mail address …",
  "verify.intro": "Only confirm if you created this account yourself.",
  "verify.submit": "Confirm e-mail address",
  "verify.doneTitle": "E-mail address confirmed",
  "verify.done": "Thank you. Your account is ready, you can sign in now.",

  "busy.sending": "Sending …",
} as const;

export type MessageKey = keyof typeof en;

const de: Record<MessageKey, string> = {
  "menu.account": "Konto",
  "nav.back": "Zurück zum Spiel",
  "nav.login": "Anmelden",
  "nav.register": "Konto erstellen",
  "nav.forgot": "Passwort vergessen?",
  "nav.requestNew": "Neuen Link anfordern",
  "title.suffix": "Tetris Studio",

  "field.email": "E-Mail-Adresse",
  "field.username": "Benutzername",
  "field.password": "Passwort",
  "field.newPassword": "Neues Passwort",
  "field.confirmPassword": "Neues Passwort wiederholen",
  "hint.username": "3 bis 32 Zeichen: Buchstaben, Ziffern, _ . -, alle aus einem Alphabet.",
  "hint.password": "Mindestens 8 Zeichen.",

  "error.summary": "Bitte korrigiere die markierten Felder.",
  "error.email": "Gib deine E-Mail-Adresse ein, zum Beispiel name@example.com.",
  "error.username": "Der Benutzername braucht 3 bis 32 Zeichen: Buchstaben, Ziffern, _ . - aus einem Alphabet.",
  "error.usernameTaken": "Dieser Benutzername ist vergeben. Bitte wähle einen anderen.",
  "error.password": "Das Passwort braucht mindestens 8 Zeichen.",
  "error.passwordLong": "Das Passwort darf höchstens 256 Zeichen haben.",
  "error.passwordRequired": "Gib dein Passwort ein.",
  "error.confirm": "Die beiden Passwörter stimmen nicht überein.",
  "error.invalid": "Der Server hat die Angaben nicht angenommen. Prüfe E-Mail-Adresse und Benutzernamen.",
  "error.credentials": "E-Mail-Adresse oder Passwort stimmt nicht.",
  "error.unverified":
    "Deine E-Mail-Adresse ist noch nicht bestätigt. Öffne den Link aus der E-Mail, die wir dir geschickt haben, und melde dich dann an. Der Link gilt 24 Stunden.",
  "error.rateLimited": "Zu viele Versuche. Bitte versuch es in {wait} erneut.",
  "error.rateLimitedNoTime": "Zu viele Versuche. Bitte versuch es später erneut.",
  "error.busy": "Der Server ist gerade ausgelastet. Bitte versuch es gleich noch einmal.",
  "error.network": "Der Server ist nicht erreichbar. Prüfe deine Verbindung und versuch es erneut.",
  "error.timeout": "Der Server hat nicht rechtzeitig geantwortet. Bitte versuch es erneut.",
  "error.notConfigured": "Konten gibt es in diesem Build nicht (keine Serveradresse eingestellt).",
  "error.unknown": "Etwas ist schiefgegangen (Status {status}). Bitte versuch es später erneut.",
  "error.invalidToken": "Dieser Link ist ungültig, abgelaufen oder wurde schon benutzt.",
  "error.missingToken": "Dieser Link ist unvollständig. Öffne ihn noch einmal aus der E-Mail oder fordere einen neuen an.",

  "login.title": "Anmelden",
  "login.intro": "Melde dich mit deiner E-Mail-Adresse und deinem Passwort an.",
  "login.submit": "Anmelden",
  "login.challenge": "Bitte bestätige kurz, dass du ein Mensch bist. Danach geht die Anmeldung von selbst weiter.",
  "login.challengeFailed":
    "Die Prüfung konnte nicht geladen werden. Bitte versuch es in {wait} erneut oder lade die Seite neu.",

  "account.title": "Dein Konto",
  "account.signedIn": "Du bist angemeldet.",
  "account.logout": "Abmelden",
  "account.logoutAll": "Auf allen Geräten abmelden",
  "account.loggedOut": "Du bist abgemeldet.",
  "account.loggedOutAll": "Du bist auf allen Geräten abgemeldet.",

  "register.title": "Konto erstellen",
  "register.intro": "Wir schicken dir einen Link, mit dem du deine E-Mail-Adresse bestätigst.",
  "register.submit": "Konto erstellen",
  "register.doneTitle": "Schau in dein Postfach",
  "register.done":
    "Wir haben eine E-Mail an {email} geschickt. Öffne den Link darin innerhalb von 24 Stunden, um die Adresse zu bestätigen. Gibt es zu der Adresse schon ein Konto, steht in der E-Mail stattdessen, wie du das Passwort zurücksetzt.",

  "forgot.title": "Passwort vergessen",
  "forgot.intro": "Gib deine E-Mail-Adresse ein. Wir schicken dir einen Link, mit dem du ein neues Passwort festlegst.",
  "forgot.submit": "Link senden",
  "forgot.doneTitle": "Schau in dein Postfach",
  "forgot.done":
    "Falls es zu {email} ein Konto gibt, haben wir einen Link dorthin geschickt. Er gilt 30 Minuten und funktioniert einmal.",

  "reset.title": "Neues Passwort festlegen",
  "reset.intro": "Mit dem neuen Passwort wirst du auf allen Geräten abgemeldet.",
  "reset.submit": "Passwort speichern",
  "reset.doneTitle": "Passwort geändert",
  "reset.done": "Dein neues Passwort ist gespeichert. Du kannst dich jetzt anmelden.",

  "verify.title": "E-Mail-Adresse bestätigen",
  "verify.working": "Deine E-Mail-Adresse wird bestätigt …",
  "verify.intro": "Nur bestätigen, wenn du dieses Konto selbst angelegt hast.",
  "verify.submit": "E-Mail-Adresse bestätigen",
  "verify.doneTitle": "E-Mail-Adresse bestätigt",
  "verify.done": "Danke. Dein Konto ist bereit, du kannst dich jetzt anmelden.",

  "busy.sending": "Wird gesendet …",
};

export const MESSAGES: Record<Locale, Record<MessageKey, string>> = { en, de };

/**
 * First supported language in the user's preference list ("de-AT" counts as
 * German); English otherwise.
 */
export function pickLocale(languages: readonly string[] | undefined): Locale {
  for (const tag of languages ?? []) {
    const primary = tag.trim().toLowerCase().split(/[-_]/)[0];
    if (primary === "de") return "de";
    if (primary === "en") return "en";
  }
  return "en";
}

/** Text for `key` with {placeholders} filled in; unknown placeholders stay visible. */
export function translate(locale: Locale, key: MessageKey, params: Record<string, string | number> = {}): string {
  const text = MESSAGES[locale][key] ?? MESSAGES.en[key];
  return text.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
}

/** Translator bound to one locale. */
export function translator(locale: Locale): (key: MessageKey, params?: Record<string, string | number>) => string {
  return (key, params) => translate(locale, key, params);
}

/**
 * A wait as words: "1 second", "30 seconds", "2 minutes" (from 120 s on,
 * rounded up to whole minutes).
 */
export function formatWait(locale: Locale, seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds));
  if (s >= 120) {
    const m = Math.ceil(s / 60);
    return locale === "de" ? `${m} Minuten` : `${m} minutes`;
  }
  if (locale === "de") return s === 1 ? "1 Sekunde" : `${s} Sekunden`;
  return s === 1 ? "1 second" : `${s} seconds`;
}
