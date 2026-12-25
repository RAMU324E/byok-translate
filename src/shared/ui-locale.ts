export type UiLocale = "zh-CN" | "zh-TW" | "ja" | "en";
export type UiLocaleSetting = UiLocale | "auto";

let localeOverride: UiLocaleSetting = "auto";

export function normalizeUiLocale(value: string | undefined): UiLocale {
  if (!value) return "zh-CN";
  const locale = value.replace("_", "-").toLowerCase();
  if (locale.startsWith("zh-tw") || locale.startsWith("zh-hk")) {
    return "zh-TW";
  }
  if (locale.startsWith("zh")) return "zh-CN";
  if (locale.startsWith("ja")) return "ja";
  return "en";
}

export function setUiLocaleOverride(
  locale: UiLocaleSetting | "zh_CN" | "zh_TW" | undefined,
): void {
  if (!locale || locale === "auto") {
    localeOverride = "auto";
    return;
  }
  localeOverride = normalizeUiLocale(locale);
}

export function currentUiLocale(): UiLocale {
  if (localeOverride !== "auto") return localeOverride;
  const chromeLanguage = (
    globalThis as unknown as {
      chrome?: { i18n?: { getUILanguage?(): string } };
    }
  ).chrome?.i18n?.getUILanguage?.();
  return normalizeUiLocale(chromeLanguage);
}
