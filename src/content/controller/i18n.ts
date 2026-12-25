import { currentUiLocale, setUiLocaleOverride, t } from "../i18n-content";

const messages = {
  "zh-CN": {
    selectionTranslating: "正在翻译…",
    translationFailed: "翻译失败",
    invalidTranslation: "译文格式错误",
  },
  "zh-TW": {
    selectionTranslating: "正在翻譯…",
    translationFailed: "翻譯失敗",
    invalidTranslation: "譯文格式錯誤",
  },
  ja: {
    selectionTranslating: "翻訳中…",
    translationFailed: "翻訳に失敗しました",
    invalidTranslation: "翻訳形式が正しくありません",
  },
  en: {
    selectionTranslating: "Translating…",
    translationFailed: "Translation failed",
    invalidTranslation: "Invalid translation format",
  },
} as const;

export type ControllerI18nKey = keyof (typeof messages)["zh-CN"] | "loading";

export { setUiLocaleOverride };

/** Resolve controller strings through the shared UI locale setting with local fallbacks. */
export function controllerT(key: ControllerI18nKey): string {
  const selected = currentUiLocale();
  if (key === "loading") return t("common.loading", {}, selected);
  return messages[selected]?.[key] ?? messages.en[key];
}
