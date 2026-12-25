import {
  currentUiLocale,
  languageName,
  serviceName,
  t,
  type I18nKey,
  type UiLocale,
} from "../ui/shared/i18n";

type SharedSubtitleFileI18nKey =
  | "title"
  | "description"
  | "chooseFile"
  | "changeFile"
  | "dropHint"
  | "formatsHint"
  | "cueStats"
  | "translate"
  | "translating"
  | "downloadBilingual"
  | "downloadTranslation"
  | "time"
  | "source"
  | "translation"
  | "empty"
  | "noCues"
  | "loadFailed"
  | "configFailed"
  | "translateFailed";

const localZhCN = {
  recentSubtitlesTitle: "最近字幕",
  recentResume: "继续编辑",
  recentReselectHint: "重新选择同名文件即可恢复翻译与校订",
  recentDelete: "删除记录",
  recentDeleteConfirm:
    "确定要删除「{name}」的字幕翻译记录、缓存文件及所有语言的人工校订吗？此操作不可撤销。",
  recentDeleteFailed: "删除字幕记录失败，请稍后重试。",
  recentProgressMeta: "已译 {done}/{total} 条",
  recentProgressCount: "已译 {done} 条",
  recentEditedMeta: "已校订 {count} 处",
  editedBadge: "已校订",
  editCue: "编辑",
  saveEdit: "保存",
  cancelEdit: "取消",
  restoreMachine: "恢复原译",
  editPlaceholder: "输入校订字幕（Ctrl+Enter 保存，Esc 取消）…",
  quotaExceededWarning:
    "本地存储空间已满，当前字幕校订仅保存在本页内存中，下载字幕不受影响。可在扩展设置中清理旧文档记录。",
  recentBinaryMissing:
    "缓存的字幕文件已被清理，请重新选择原字幕文件以恢复进度与校订。",
} as const;

type LocalSubtitleFileI18nKey = keyof typeof localZhCN;

export type SubtitleFileI18nKey =
  | SharedSubtitleFileI18nKey
  | LocalSubtitleFileI18nKey;

const localEn: Record<LocalSubtitleFileI18nKey, string> = {
  recentSubtitlesTitle: "Recent Subtitles",
  recentResume: "Resume",
  recentReselectHint: "Re-select file to restore translations & edits",
  recentDelete: "Remove from history",
  recentDeleteConfirm:
    'Delete subtitle history, cached file, and all manual edits across languages for "{name}"? This cannot be undone.',
  recentDeleteFailed: "Failed to remove subtitle history. Please try again.",
  recentProgressMeta: "{done}/{total} cues",
  recentProgressCount: "{done} translated",
  recentEditedMeta: "{count} edited",
  editedBadge: "Edited",
  editCue: "Edit",
  saveEdit: "Save",
  cancelEdit: "Cancel",
  restoreMachine: "Restore",
  editPlaceholder: "Enter revised subtitle (Ctrl+Enter to save, Esc to cancel)…",
  quotaExceededWarning:
    "Local storage quota exceeded. Subtitle edits remain active in memory and downloads still work. You can free space in Options.",
  recentBinaryMissing:
    "Cached subtitle file is no longer stored. Please re-select the original file to restore translations and edits.",
};

const localZhTW: Record<LocalSubtitleFileI18nKey, string> = {
  recentSubtitlesTitle: "最近字幕",
  recentResume: "繼續編輯",
  recentReselectHint: "重新選擇同名檔案即可恢復翻譯與校訂",
  recentDelete: "刪除記錄",
  recentDeleteConfirm:
    "確定要刪除「{name}」的字幕翻譯記錄、快取檔案及所有語言的人工校訂嗎？此操作無法復原。",
  recentDeleteFailed: "刪除字幕記錄失敗，請稍後重試。",
  recentProgressMeta: "已譯 {done}/{total} 條",
  recentProgressCount: "已譯 {done} 條",
  recentEditedMeta: "已校訂 {count} 處",
  editedBadge: "已校訂",
  editCue: "編輯",
  saveEdit: "儲存",
  cancelEdit: "取消",
  restoreMachine: "恢復原譯",
  editPlaceholder: "輸入校訂字幕（Ctrl+Enter 儲存，Esc 取消）…",
  quotaExceededWarning:
    "本機儲存空間已滿，目前字幕校訂僅保留於本頁記憶體中，下載字幕不受影響。可於擴充功能設定清理舊文件記錄。",
  recentBinaryMissing:
    "快取的字幕檔案已被清理，請重新選擇原字幕檔案以恢復進度與校訂。",
};

const localJa: Record<LocalSubtitleFileI18nKey, string> = {
  recentSubtitlesTitle: "最近の字幕",
  recentResume: "再開",
  recentReselectHint: "ファイルを再選択すると翻訳と校訂を復元できます",
  recentDelete: "履歴から削除",
  recentDeleteConfirm:
    "「{name}」の字幕履歴、キャッシュファイル、および全言語の手動校訂を削除しますか？この操作は元に戻せません。",
  recentDeleteFailed: "字幕履歴の削除に失敗しました。もう一度お試しください。",
  recentProgressMeta: "{done}/{total} 件を翻訳済み",
  recentProgressCount: "{done} 件を翻訳済み",
  recentEditedMeta: "校訂 {count} 箇所",
  editedBadge: "校訂済み",
  editCue: "編集",
  saveEdit: "保存",
  cancelEdit: "キャンセル",
  restoreMachine: "元の訳に戻す",
  editPlaceholder: "校訂字幕を入力（Ctrl+Enter で保存、Esc でキャンセル）…",
  quotaExceededWarning:
    "ローカルストレージの上限に達しました。現在の字幕校訂はこのタブのメモリ内で保持され、ダウンロードには影響しません。設定画面から古い履歴を削除できます。",
  recentBinaryMissing:
    "キャッシュされた字幕ファイルが見つかりません。元のファイルを再選択すると翻訳と校訂を復元できます。",
};

const LOCAL_TABLES: Record<
  UiLocale,
  Record<LocalSubtitleFileI18nKey, string>
> = {
  "zh-CN": localZhCN,
  en: localEn,
  "zh-TW": localZhTW,
  ja: localJa,
};

export function detectSubtitleFileLocale(): UiLocale {
  return currentUiLocale();
}

export function subtitleFileText(
  key: SubtitleFileI18nKey,
  locale: UiLocale = detectSubtitleFileLocale(),
  values: Record<string, string | number> = {},
): string {
  if (Object.prototype.hasOwnProperty.call(localZhCN, key)) {
    const localKey = key as LocalSubtitleFileI18nKey;
    const template = LOCAL_TABLES[locale]?.[localKey] ?? localEn[localKey];
    return Object.entries(values).reduce(
      (msg, [name, value]) => msg.replaceAll(`{${name}}`, String(value)),
      template,
    );
  }
  return t(`subtitleFile.${key}` as I18nKey, values, locale);
}

export function subtitleSharedLabel(
  key: I18nKey,
  locale: UiLocale = detectSubtitleFileLocale(),
): string {
  return t(key, {}, locale);
}

export function subtitleServiceName(
  id: string,
  locale: UiLocale = detectSubtitleFileLocale(),
): string {
  return serviceName(id, locale);
}

export function subtitleLanguageName(
  code: string,
  locale: UiLocale = detectSubtitleFileLocale(),
): string {
  return languageName(code, locale);
}
