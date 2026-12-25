import {
  currentUiLocale,
  languageName,
  serviceName,
  t,
  type I18nKey,
  type UiLocale,
} from "../ui/shared/i18n";

export type PdfLocalI18nKey =
  | "autoFollowOn"
  | "autoFollowOff"
  | "autoFollowTitle"
  | "progressDetailed"
  | "progressPendingPart"
  | "progressRemainingCharsPart"
  | "exportNoTranslations"
  | "exportWarningReport"
  | "outlineToggle"
  | "outlineShort"
  | "outlineClose"
  | "jumpToPage"
  | "scannedBannerText"
  | "openScannedStudio"
  | "dismissBanner"
  | "recentTitle"
  | "recentMeta"
  | "recentEditedBadge"
  | "recentReselectHint"
  | "recentNeedReselect"
  | "recentDelete"
  | "recentDeleteConfirm"
  | "recentDeleteFailed"
  | "storageQuotaWarning"
  | "editParagraph"
  | "editModalTitle"
  | "editSourceLabel"
  | "editTranslationLabel"
  | "editSave"
  | "editCancel"
  | "editResetMachine";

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
  | "invalidUrl"
  | PdfLocalI18nKey;

const LOCAL_PDF_STRINGS: Record<
  UiLocale,
  Record<PdfLocalI18nKey, string>
> = {
  "zh-CN": {
    autoFollowOn: "自动跟随",
    autoFollowOff: "仅浏览",
    autoFollowTitle: "滚动时自动翻译当前页及后续 2 页（点击切换仅浏览）",
    progressDetailed: "已载入 {loaded}/{pages} 页 · 已译 {translated}/{paragraphs} 段",
    progressPendingPart: " · 翻译中 {pending} 段",
    progressRemainingCharsPart: " · 待译约 {chars} 字",
    exportNoTranslations:
      "当前尚无已译段落，请先阅读自动翻译或点击「翻译全部」后再导出",
    exportWarningReport:
      "PDF 已导出（已写入 {translated} 段译文；跳过字体不支持的 {skipped} 段，失败 {failed} 页）",
    outlineToggle: "切换文档目录",
    outlineShort: "目录",
    outlineClose: "关闭目录",
    jumpToPage: "跳转到第 {page} 页",
    scannedBannerText:
      "未检测到可提取的文本层，这似乎是扫描版或纯图片 PDF。可使用本地视觉 OCR + 多模态引擎翻译。",
    openScannedStudio: "打开扫描版 PDF 工作台",
    dismissBanner: "忽略",
    recentTitle: "最近阅读",
    recentMeta: "第 {page} 页 · 已译 {translated} 段",
    recentEditedBadge: "含精修 {edited} 段",
    recentReselectHint: "需重选文件",
    recentNeedReselect:
      "「{name}」超过 20 MB 或未缓存原文件，请重新选择该本地 PDF，已译段落与精修记录将自动恢复",
    recentDelete: "删除历史记录",
    recentDeleteConfirm:
      "确定删除「{name}」的所有本地阅读进度、译文与精修记录吗？",
    recentDeleteFailed: "删除历史记录失败：{message}",
    storageQuotaWarning: "本地存储空间不足，部分阅读进度或译文未能写入磁盘",
    editParagraph: "编辑译文",
    editModalTitle: "精修段落译文",
    editSourceLabel: "原文参考",
    editTranslationLabel: "译文内容（Ctrl+Enter 保存）",
    editSave: "保存",
    editCancel: "取消",
    editResetMachine: "恢复原译",
  },
  en: {
    autoFollowOn: "Auto",
    autoFollowOff: "Browse",
    autoFollowTitle:
      "Auto-translate current page + next 2 pages on scroll (click to switch to browse-only)",
    progressDetailed:
      "Loaded {loaded}/{pages} pages · Translated {translated}/{paragraphs} paragraphs",
    progressPendingPart: " · Translating {pending}",
    progressRemainingCharsPart: " · ~{chars} chars remaining",
    exportNoTranslations:
      "No translated paragraphs yet; translate at least one page before exporting",
    exportWarningReport:
      "PDF exported ({translated} translated blocks written; {skipped} unsupported-glyph blocks skipped, {failed} failed pages)",
    outlineToggle: "Toggle document outline",
    outlineShort: "Outline",
    outlineClose: "Close outline",
    jumpToPage: "Jump to page {page}",
    scannedBannerText:
      "No extractable text layer detected — this appears to be a scanned or image-only PDF. Use local OCR + VLM translation instead.",
    openScannedStudio: "Open Scanned PDF Studio",
    dismissBanner: "Dismiss",
    recentTitle: "Recent PDFs",
    recentMeta: "Page {page} · {translated} translated",
    recentEditedBadge: "{edited} edited",
    recentReselectHint: "Re-select file",
    recentNeedReselect:
      "\"{name}\" exceeds 20 MB or its binary is not cached; re-select the local PDF to automatically restore saved translations and edits",
    recentDelete: "Delete history",
    recentDeleteConfirm:
      "Delete all local reading progress, translations, and manual edits for \"{name}\"?",
    recentDeleteFailed: "Could not delete history: {message}",
    storageQuotaWarning:
      "Local storage quota exceeded; some reading progress or translations could not be persisted",
    editParagraph: "Edit translation",
    editModalTitle: "Edit paragraph translation",
    editSourceLabel: "Original text",
    editTranslationLabel: "Translation (Ctrl+Enter to save)",
    editSave: "Save",
    editCancel: "Cancel",
    editResetMachine: "Reset to machine",
  },
  "zh-TW": {
    autoFollowOn: "自動跟隨",
    autoFollowOff: "僅瀏覽",
    autoFollowTitle: "捲動時自動翻譯目前頁面及後續 2 頁（點擊切換僅瀏覽）",
    progressDetailed: "已載入 {loaded}/{pages} 頁 · 已譯 {translated}/{paragraphs} 段",
    progressPendingPart: " · 翻譯中 {pending} 段",
    progressRemainingCharsPart: " · 待譯約 {chars} 字",
    exportNoTranslations:
      "目前尚無已譯段落，請先閱讀自動翻譯或點擊「翻譯全部」後再匯出",
    exportWarningReport:
      "PDF 已匯出（已寫入 {translated} 段譯文；略過字型不支援的 {skipped} 段，失敗 {failed} 頁）",
    outlineToggle: "切換文件目錄",
    outlineShort: "目錄",
    outlineClose: "關閉目錄",
    jumpToPage: "跳轉至第 {page} 頁",
    scannedBannerText:
      "未偵測到可擷取的文字層，這似乎是掃描版或純圖片 PDF。可使用本機視覺 OCR + 多模態引擎翻譯。",
    openScannedStudio: "開啟掃描版 PDF 工作台",
    dismissBanner: "忽略",
    recentTitle: "最近閱讀",
    recentMeta: "第 {page} 頁 · 已譯 {translated} 段",
    recentEditedBadge: "含精修 {edited} 段",
    recentReselectHint: "需重選檔案",
    recentNeedReselect:
      "「{name}」超過 20 MB 或未快取原檔案，請重新選擇該本機 PDF，已譯段落與精修紀錄將自動恢復",
    recentDelete: "刪除歷史紀錄",
    recentDeleteConfirm:
      "確定刪除「{name}」的所有本機閱讀進度、譯文與精修紀錄嗎？",
    recentDeleteFailed: "刪除歷史紀錄失敗：{message}",
    storageQuotaWarning: "本機儲存空間不足，部分閱讀進度或譯文未能寫入磁碟",
    editParagraph: "編輯譯文",
    editModalTitle: "精修段落譯文",
    editSourceLabel: "原文參考",
    editTranslationLabel: "譯文內容（Ctrl+Enter 儲存）",
    editSave: "儲存",
    editCancel: "取消",
    editResetMachine: "恢復原譯",
  },
  ja: {
    autoFollowOn: "自動追従",
    autoFollowOff: "閲覧のみ",
    autoFollowTitle:
      "スクロール時に現在ページと続く2ページを自動翻訳（クリックで閲覧のみに切替）",
    progressDetailed:
      "{loaded}/{pages} ページ読込済 · {translated}/{paragraphs} 段落翻訳済",
    progressPendingPart: " · 翻訳中 {pending} 段落",
    progressRemainingCharsPart: " · 未翻訳 約 {chars} 文字",
    exportNoTranslations:
      "翻訳済みの段落がありません。自動翻訳で読み進めるか「すべて翻訳」を実行してから書き出してください",
    exportWarningReport:
      "PDF を書き出しました（翻訳 {translated} 段落を反映・未対応字形 {skipped} 段落をスキップ・失敗 {failed} ページ）",
    outlineToggle: "目次を開閉",
    outlineShort: "目次",
    outlineClose: "目次を閉じる",
    jumpToPage: "{page} ページへ移動",
    scannedBannerText:
      "テキスト層が検出されませんでした。スキャン版または画像のみの PDF の可能性があります。ローカル OCR スタジオで翻訳できます。",
    openScannedStudio: "スキャン PDF スタジオを開く",
    dismissBanner: "閉じる",
    recentTitle: "最近開いた PDF",
    recentMeta: "{page} ページ · {translated} 段落翻訳済",
    recentEditedBadge: "手動修正 {edited} 件",
    recentReselectHint: "再選択が必要",
    recentNeedReselect:
      "「{name}」は 20 MB 超または原本未キャッシュのため、ローカル PDF を再選択してください（翻訳と修正内容は自動復元されます）",
    recentDelete: "履歴を削除",
    recentDeleteConfirm:
      "「{name}」の閲覧進捗・翻訳・手動修正の履歴をすべて削除しますか？",
    recentDeleteFailed: "履歴の削除に失敗しました：{message}",
    storageQuotaWarning:
      "ローカルストレージの空き容量が不足しているため、一部の進捗または訳文を保存できませんでした",
    editParagraph: "訳文を編集",
    editModalTitle: "段落の訳文を編集",
    editSourceLabel: "原文（参照）",
    editTranslationLabel: "訳文（Ctrl+Enter で保存）",
    editSave: "保存",
    editCancel: "キャンセル",
    editResetMachine: "機械翻訳に戻す",
  },
};

export function currentPdfLocale(): UiLocale {
  return currentUiLocale();
}

export function pdfT(
  key: PdfI18nKey,
  values: Record<string, string | number> = {},
  locale: UiLocale = currentPdfLocale(),
): string {
  const localTable = LOCAL_PDF_STRINGS[locale] ?? LOCAL_PDF_STRINGS.en;
  if (key in localTable) {
    const template =
      localTable[key as PdfLocalI18nKey] ??
      LOCAL_PDF_STRINGS.en[key as PdfLocalI18nKey];
    return Object.entries(values).reduce(
      (message, [name, value]) =>
        message.replaceAll(`{${name}}`, String(value)),
      template,
    );
  }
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
