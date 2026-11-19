import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * Account pages against the real gateway (Docker, MySQL). Without SMTP the
 * gateway writes each e-mail, link included, to its log; the tests read the
 * links from `docker logs`.
 */
const CONTAINER = process.env.E2E_GATEWAY_CONTAINER ?? "gateway";
const API = process.env.E2E_API_URL ?? "http://127.0.0.1:8080";
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];
const PASSWORD = "correct horse battery";

const unique = () => randomBytes(4).toString("hex");

/** The newest link of `kind` mailed to `email`, polled from the gateway log. */
async function mailedLink(email: string, kind: "verify" | "reset"): Promise<string> {
  const re = new RegExp(`https?://\\S+/account/${kind}#token=[0-9a-f]{64}`);
  for (let i = 0; i < 40; i++) {
    const out = spawnSync("docker", ["logs", CONTAINER], { encoding: "utf8" });
    const log = `${out.stdout ?? ""}\n${out.stderr ?? ""}`;
    const mails = log.split("[mail] development mode").filter((m) => m.includes(`To: ${email}`));
    for (let j = mails.length - 1; j >= 0; j--) {
      const m = re.exec(mails[j]);
      if (m) return m[0];
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no ${kind} e-mail for ${email} in the gateway log`);
}

async function register(page: Page, email: string, username: string, password = PASSWORD): Promise<void> {
  await page.goto("/account/register");
  await page.getByLabel("E-mail address").fill(email);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Check your inbox");
}

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/account/login");
  await page.getByLabel("E-mail address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function expectNoTokenInUrl(page: Page): Promise<void> {
  expect(page.url()).not.toContain("token");
  expect(await page.evaluate(() => location.href)).not.toContain("token");
  expect(await page.evaluate(() => location.hash)).toBe("");
}

test.describe("account flows", () => {
  test("register, sign-in before confirmation, confirm, sign in, sign out", async ({ page }) => {
    const email = `e2e-${unique()}@example.com`;
    const username = `e2e_${unique()}`;

    // Entry from the game menu.
    await page.goto("/");
    await page.getByRole("button", { name: "Account" }).click();
    await expect(page).toHaveURL(/\/account\/login$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in");
    await page.getByRole("link", { name: "Create an account" }).click();
    await expect(page).toHaveURL(/\/account\/register$/);

    await register(page, email, username);
    await expect(page.getByText(email)).toBeVisible();

    await login(page, email, PASSWORD);
    await expect(page.getByRole("alert")).toContainText("not confirmed yet");

    const link = await mailedLink(email, "verify");
    // R6-L1: opening the link alone sends nothing (mail scanners).
    const verifyCalls: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/auth/verify")) verifyCalls.push(r.url());
    });
    await page.goto(link);
    await expect(page.getByText("Only confirm if you created this account yourself.")).toBeVisible();
    await expectNoTokenInUrl(page);
    await page.waitForTimeout(1000);
    expect(verifyCalls).toEqual([]);
    await login(page, email, PASSWORD);
    await expect(page.getByRole("alert")).toContainText("not confirmed yet");
    await page.goto(link);
    await page.getByRole("button", { name: "Confirm e-mail address" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("E-mail address confirmed");
    expect(verifyCalls).toHaveLength(1);
    await expect(page).toHaveURL(/\/account\/verify$/);
    await expectNoTokenInUrl(page);

    // The link works once.
    await page.goto(link);
    await page.getByRole("button", { name: "Confirm e-mail address" }).click();
    await expect(page.getByRole("alert")).toHaveText("This link is invalid, has expired or was already used.");
    await expectNoTokenInUrl(page);

    await login(page, email, PASSWORD);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your account");
    await expect(page.getByRole("status")).toHaveText("You are signed in.");
    const stored = await page.evaluate(() => ({
      session: sessionStorage.getItem("tetris.account.session"),
      sessionInLocal: localStorage.getItem("tetris.account.session"),
      device: localStorage.getItem("tetris.account.device"),
    }));
    expect(stored.session).toContain('"token"');
    expect(stored.sessionInLocal).toBeNull();
    expect(stored.device).not.toBeNull();

    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in");
    await expect(page.getByRole("status")).toHaveText("You are signed out.");
    expect(await page.evaluate(() => sessionStorage.getItem("tetris.account.session"))).toBeNull();
  });

  test("forgot password, reset link, new password, sign in with it", async ({ page }) => {
    const email = `e2e-${unique()}@example.com`;
    await register(page, email, `e2e_${unique()}`);
    await page.goto(await mailedLink(email, "verify"));
    await page.getByRole("button", { name: "Confirm e-mail address" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("E-mail address confirmed");

    await page.goto("/account/login");
    await page.getByRole("link", { name: "Forgot your password?" }).click();
    await expect(page).toHaveURL(/\/account\/forgot$/);
    await page.getByLabel("E-mail address").fill(email);
    await page.getByRole("button", { name: "Send link" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Check your inbox");

    const link = await mailedLink(email, "reset");
    await page.goto(link);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Choose a new password");
    await expectNoTokenInUrl(page);
    const fresh = "a brand new passphrase";
    await page.getByLabel("New password", { exact: true }).fill(fresh);
    await page.getByLabel("Repeat the new password").fill(fresh);
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Password changed");

    // The used link is refused.
    await page.goto(link);
    await page.getByLabel("New password", { exact: true }).fill("yet another passphrase");
    await page.getByLabel("Repeat the new password").fill("yet another passphrase");
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page.getByRole("alert")).toHaveText("This link is invalid, has expired or was already used.");

    await login(page, email, PASSWORD);
    await expect(page.getByRole("alert")).toHaveText("E-mail address or password is wrong.");
    await login(page, email, fresh);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your account");
  });

  test("invalid and incomplete links show an error and leave no token in the URL", async ({ page }) => {
    const bogus = "0".repeat(64);
    await page.goto(`/account/verify#token=${bogus}`);
    await page.getByRole("button", { name: "Confirm e-mail address" }).click();
    await expect(page.getByRole("alert")).toHaveText("This link is invalid, has expired or was already used.");
    await expectNoTokenInUrl(page);

    await page.goto(`/account/reset#token=${bogus}`);
    await expectNoTokenInUrl(page);
    await page.getByLabel("New password", { exact: true }).fill("whatever passphrase");
    await page.getByLabel("Repeat the new password").fill("whatever passphrase");
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page.getByRole("alert")).toHaveText("This link is invalid, has expired or was already used.");
    await expect(page.getByRole("link", { name: "Request a new link" })).toBeVisible();

    for (const path of ["/account/reset", "/account/verify", "/account/reset#token=not-a-token"]) {
      await page.goto(path);
      await expect(page.getByRole("alert")).toContainText("This link is incomplete.");
      await expectNoTokenInUrl(page);
    }
  });

  test("the registration form works with the keyboard alone", async ({ page }) => {
    const email = `e2e-${unique()}@example.com`;
    await page.goto("/");
    await page.getByRole("button", { name: "Account" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

    await page.goto("/account/register");
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toBeFocused();
    await expect(heading).toHaveText("Create an account");

    await page.keyboard.press("Tab");
    const emailField = page.getByLabel("E-mail address");
    await expect(emailField).toBeFocused();
    // Submitting the empty form: the first faulty field gets the focus, the error is announced.
    await page.keyboard.press("Enter");
    await expect(emailField).toBeFocused();
    await expect(emailField).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("alert")).toHaveText("Please correct the marked fields.");
    const describedBy = (await emailField.getAttribute("aria-describedby")) ?? "";
    await expect(page.locator(`[id="${describedBy.split(" ").pop()}"]`)).toContainText("e-mail address");

    await page.keyboard.type(email);
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Username")).toBeFocused();
    // Letters that are game keys (A, D, S, R, X, Z, C) must reach the field.
    await page.keyboard.type(`kb_adsrxzc_${unique()}`);
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Password")).toBeFocused();
    await page.keyboard.type(PASSWORD);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Create account" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(heading).toHaveText("Check your inbox");
    await expect(heading).toBeFocused();
    await expect(page.locator("#game")).not.toHaveClass(/active/);
  });

  test("throttled sign-in: hint with retry-after, or the Turnstile widget on demand", async ({ page }) => {
    let withSiteKey = false;
    await page.route(`${API}/auth/login`, async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await route.fulfill({
        status: 429,
        headers: {
          "content-type": "application/json",
          "retry-after": "7",
          "access-control-allow-origin": new URL(page.url()).origin,
          "access-control-expose-headers": "retry-after",
        },
        body: JSON.stringify(
          withSiteKey
            ? { ok: false, reason: "rate_limited", challenge: "required", siteKey: "1x00000000000000000000AA" }
            : { ok: false, reason: "rate_limited", challenge: "required" },
        ),
      });
    });
    // The real widget cannot be solved in CI; its script is blocked here.
    await page.route("https://challenges.cloudflare.com/**", (route) => route.abort());

    await login(page, "throttled@example.com", PASSWORD);
    await expect(page.getByRole("alert")).toHaveText("Too many attempts. Please try again in 7 seconds.");
    await expect(page.locator("#account-challenge")).toBeHidden();

    withSiteKey = true;
    const scriptRequest = page.waitForRequest(/^https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js\?render=explicit$/);
    await page.getByRole("button", { name: "Sign in" }).click();
    await scriptRequest;
    await expect(page.locator("#account-challenge")).toBeVisible();
    await expect(page.locator("#account-challenge-hint")).toHaveText(
      "Please confirm that you are human. Sign-in continues automatically afterwards.",
    );
    await expect(page.getByRole("alert")).toContainText("The check could not be loaded. Please try again in 7 seconds");
  });
});

test.describe("accessibility (axe, WCAG 2.2 A/AA)", () => {
  const pages = ["login", "register", "forgot", "reset", "verify"] as const;
  for (const locale of ["de-DE", "en-US"] as const) {
    test.describe(locale, () => {
      test.use({ locale });
      for (const name of pages) {
        test(`/account/${name}`, async ({ page }) => {
          await page.goto(`/account/${name}`);
          await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
          await expect(page.locator("html")).toHaveAttribute("lang", locale.slice(0, 2));
          const results = await new AxeBuilder({ page }).withTags(WCAG).analyze();
          test.info().annotations.push({
            type: "axe",
            description: `${results.violations.length} violations, ${results.passes.length} passed rules, ${results.incomplete.length} incomplete`,
          });
          expect(results.violations).toEqual([]);
        });
      }

      test("form with errors shown", async ({ page }) => {
        await page.goto("/account/register");
        await page.locator("form button[type=submit]").click();
        await expect(page.getByRole("alert")).not.toBeEmpty();
        const results = await new AxeBuilder({ page }).withTags(WCAG).analyze();
        expect(results.violations).toEqual([]);
      });
    });
  }

  test("German texts on the German pages", async ({ browser }) => {
    const context = await browser.newContext({ locale: "de-DE", serviceWorkers: "block" });
    const page = await context.newPage();
    await page.goto("/account/login");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Anmelden");
    await expect(page.getByLabel("E-Mail-Adresse")).toHaveAttribute("autocomplete", "email");
    await expect(page.getByLabel("Passwort")).toHaveAttribute("autocomplete", "current-password");
    await page.goto("/account/register");
    await expect(page.getByLabel("Benutzername")).toHaveAttribute("autocomplete", "username");
    await expect(page.getByLabel("Passwort")).toHaveAttribute("autocomplete", "new-password");
    await expect(page).toHaveTitle("Konto erstellen – Tetris Studio");
    await context.close();
  });
});
