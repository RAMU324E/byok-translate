import {
  currentUiLocale,
  languageName,
  serviceName,
  t,
  type I18nKey,
  type UiLocale,
} from "../ui/shared/i18n";

export type PdfI18nKey =
  | "title"
  | "openFile"
  | "dropFile"
  | "previousPage"
  | "nextPage"
  | "page"
  | "pageCount"
  | "zoomOut"
  | "zoomIn"
  | "fontSmaller"
  | "fontLarger"
  | "service"
  | "targetLanguage"
  | "translateAll"
  | "download"
  | "downloadTranslated"
  | "loading"
  | "loadFailed"
  | "empty"
  | "rendering"
  | "pageFailed"
  | "exporting"
  | "exportingTranslated"
  | "exportReady"
  | "exportReadyTranslated"
  | "exportWait"
  | "exportFailed"
  | "exportFailedTranslated"
  | "progress"
  | "dragActive"
  | "emptyTitle"
  | "emptySubtitle"
  | "chooseLocal"
  | "orOpenUrl"
  | "urlPlaceholder"
  | "openUrl"
  | "invalidUrl";

export function currentPdfLocale(): UiLocale {
  return currentUiLocale();
}

export function pdfT(
  key: PdfI18nKey,
  values: Record<string, string | number> = {},
  locale: UiLocale = currentPdfLocale(),
): string {
  return t(`pdf.${key}` as I18nKey, values, locale);
}

export function sharedLabel(
  key: I18nKey,
  locale: UiLocale = currentPdfLocale(),
): string {
  return t(key, {}, locale);
}

export function pdfServiceName(
  id: string,
  locale: UiLocale = currentPdfLocale(),
): string {
  return serviceName(id, locale);
}

export function pdfLanguageName(
  code: string,
  locale: UiLocale = currentPdfLocale(),
): string {
  return languageName(code, locale);
}
