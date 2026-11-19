import { describe, expect, it } from "vitest";
import { MESSAGES, formatWait, pickLocale, translate } from "./i18n";

describe("account i18n", () => {
  it("picks the first supported language, English otherwise", () => {
    expect(pickLocale(["de-DE", "en-US"])).toBe("de");
    expect(pickLocale(["de-AT"])).toBe("de");
    expect(pickLocale(["fr-FR", "de"])).toBe("de");
    expect(pickLocale(["en-GB", "de"])).toBe("en");
    expect(pickLocale(["fr", "es"])).toBe("en");
    expect(pickLocale(["DE_ch"])).toBe("de");
    expect(pickLocale([])).toBe("en");
    expect(pickLocale(undefined)).toBe("en");
  });

  it("has every text in both languages, none empty, same placeholders", () => {
    const keys = Object.keys(MESSAGES.en).sort();
    expect(Object.keys(MESSAGES.de).sort()).toEqual(keys);
    const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const k of keys as Array<keyof typeof MESSAGES.en>) {
      expect(MESSAGES.en[k].trim()).not.toBe("");
      expect(MESSAGES.de[k].trim()).not.toBe("");
      expect(placeholders(MESSAGES.de[k])).toEqual(placeholders(MESSAGES.en[k]));
    }
  });

  it("fills placeholders and leaves unknown ones visible", () => {
    expect(translate("en", "register.done", { email: "a@b.example" })).toContain("a@b.example");
    expect(translate("de", "error.unknown", { status: 418 })).toContain("418");
    expect(translate("en", "error.unknown")).toContain("{status}");
  });

  it("formats waits with singular, plural and minutes", () => {
    expect(formatWait("de", 1)).toBe("1 Sekunde");
    expect(formatWait("de", 0)).toBe("1 Sekunde");
    expect(formatWait("de", 30)).toBe("30 Sekunden");
    expect(formatWait("en", 1)).toBe("1 second");
    expect(formatWait("en", 59.2)).toBe("60 seconds");
    expect(formatWait("en", 120)).toBe("2 minutes");
    expect(formatWait("de", 900)).toBe("15 Minuten");
    expect(translate("de", "error.rateLimited", { wait: formatWait("de", 5) })).toBe(
      "Zu viele Versuche. Bitte versuch es in 5 Sekunden erneut.",
    );
  });
});
