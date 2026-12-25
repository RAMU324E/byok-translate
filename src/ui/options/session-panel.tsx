import type { JSX } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";

import {
  clearAllDocumentSessions,
  deleteDocumentHistory,
  getDocumentSessionStorageStats,
  listRecentDocumentSessions,
  type DocumentKind,
  type DocumentSessionStorageStats,
  type DocumentSessionSummary,
} from "../../shared/document-session";
import { Button, Card } from "../shared/components";
import {
  currentUiLocale,
  languageName,
  type UiLocale,
} from "../shared/i18n";

interface SessionPanelCopy {
  title: string;
  subtitle: string;
  refresh: string;
  loading: string;
  loadFailed: string;
  empty: string;
  statsSummary: (docs: number, edits: number, mb: string) => string;
  kindLabels: Record<DocumentKind, string>;
  cachedBadge: string;
  itemMeta: (lang: string, translated: number, total?: number, edited?: number) => string;
  deleteDoc: string;
  confirmDeleteOne: (name: string) => string;
  clearAll: string;
  confirmClearAll: string;
  clearedAll: string;
  deletedOne: string;
  actionFailed: string;
}

const COPY: Record<UiLocale, SessionPanelCopy> = {
  "zh-CN": {
    title: "文档阅读记录与人工校订",
    subtitle:
      "独立保存 PDF、EPUB 与本地字幕的阅读进度、已译内容及手工校订（清除上方翻译缓存不会影响此处数据）",
    refresh: "刷新",
    loading: "正在读取文档记录…",
    loadFailed: "读取文档阅读记录失败",
    empty: "暂无已保存的文档阅读记录与校订",
    statsSummary: (docs, edits, mb) =>
      `已保存 ${docs} 份文档 · 人工校订 ${edits} 处 · 本地文件缓存 ${mb} MB`,
    kindLabels: {
      pdf: "PDF",
      epub: "EPUB",
      subtitle: "字幕",
    },
    cachedBadge: "可一键续读",
    itemMeta: (lang, translated, total, edited) => {
      const progress =
        total !== undefined
          ? `已译 ${translated}/${total}`
          : `已译 ${translated}`;
      const editPart = edited && edited > 0 ? ` · 已校订 ${edited} 处` : "";
      return `${lang} · ${progress}${editPart}`;
    },
    deleteDoc: "删除",
    confirmDeleteOne: (name) =>
      `确定要删除「${name}」的阅读记录、缓存文件及所有语言的人工校订吗？此操作不可撤销。`,
    clearAll: "清空全部阅读记录与校订",
    confirmClearAll:
      "确定要清空全部 PDF、EPUB 与字幕的阅读进度、缓存文件及所有人工校订吗？此操作不可撤销。",
    clearedAll: "已清空全部阅读记录与人工校订",
    deletedOne: "已删除该文档的阅读记录与校订",
    actionFailed: "操作失败，请重试",
  },
  en: {
    title: "Document Reading Sessions & Manual Edits",
    subtitle:
      "Independently stores reading progress, translations, and manual revisions for PDF, EPUB, and subtitle files (isolated from translation cache clearing)",
    refresh: "Refresh",
    loading: "Loading document sessions…",
    loadFailed: "Failed to load document reading sessions",
    empty: "No saved document reading sessions or manual edits",
    statsSummary: (docs, edits, mb) =>
      `${docs} saved documents · ${edits} edited blocks · ${mb} MB cached files`,
    kindLabels: {
      pdf: "PDF",
      epub: "EPUB",
      subtitle: "Subtitle",
    },
    cachedBadge: "1-click resume",
    itemMeta: (lang, translated, total, edited) => {
      const progress =
        total !== undefined
          ? `${translated}/${total} translated`
          : `${translated} translated`;
      const editPart = edited && edited > 0 ? ` · ${edited} edited` : "";
      return `${lang} · ${progress}${editPart}`;
    },
    deleteDoc: "Delete",
    confirmDeleteOne: (name) =>
      `Delete reading history, cached file, and all manual edits across languages for "${name}"? This cannot be undone.`,
    clearAll: "Clear all reading sessions & edits",
    confirmClearAll:
      "Clear all saved PDF, EPUB, and subtitle reading progress, cached files, and manual edits? This cannot be undone.",
    clearedAll: "Cleared all reading sessions and manual edits",
    deletedOne: "Removed document reading history and edits",
    actionFailed: "Operation failed. Please try again.",
  },
  "zh-TW": {
    title: "文件閱讀記錄與人工校訂",
    subtitle:
      "獨立儲存 PDF、EPUB 與本機字幕的閱讀進度、已譯內容及手動校訂（清除上方翻譯快取不會影響此處資料）",
    refresh: "重新整理",
    loading: "正在讀取文件記錄…",
    loadFailed: "讀取文件閱讀記錄失敗",
    empty: "尚無已儲存的文件閱讀記錄與校訂",
    statsSummary: (docs, edits, mb) =>
      `已儲存 ${docs} 份文件 · 人工校訂 ${edits} 處 · 本機檔案快取 ${mb} MB`,
    kindLabels: {
      pdf: "PDF",
      epub: "EPUB",
      subtitle: "字幕",
    },
    cachedBadge: "可一鍵續讀",
    itemMeta: (lang, translated, total, edited) => {
      const progress =
        total !== undefined
          ? `已譯 ${translated}/${total}`
          : `已譯 ${translated}`;
      const editPart = edited && edited > 0 ? ` · 已校訂 ${edited} 處` : "";
      return `${lang} · ${progress}${editPart}`;
    },
    deleteDoc: "刪除",
    confirmDeleteOne: (name) =>
      `確定要刪除「${name}」的閱讀記錄、快取檔案及所有語言的人工校訂嗎？此操作無法復原。`,
    clearAll: "清空全部閱讀記錄與校訂",
    confirmClearAll:
      "確定要清除全部 PDF、EPUB 與字幕的閱讀進度、快取檔案及所有人工校訂嗎？此操作無法復原。",
    clearedAll: "已清空全部閱讀記錄與人工校訂",
    deletedOne: "已刪除該文件的閱讀記錄與校訂",
    actionFailed: "操作失敗，請重試",
  },
  ja: {
    title: "ドキュメント閲覧履歴と手動校訂",
    subtitle:
      "PDF・EPUB・字幕ファイルの閲覧進捗、翻訳結果、手動校訂を翻訳キャッシュとは分離して保存します（上のキャッシュ削除では消去されません）",
    refresh: "更新",
    loading: "ドキュメント履歴を読み込み中…",
    loadFailed: "ドキュメント閲覧履歴の読み込みに失敗しました",
    empty: "保存されたドキュメント閲覧履歴・校訂はありません",
    statsSummary: (docs, edits, mb) =>
      `保存ドキュメント ${docs} 件 · 手動校訂 ${edits} 箇所 · ファイルキャッシュ ${mb} MB`,
    kindLabels: {
      pdf: "PDF",
      epub: "EPUB",
      subtitle: "字幕",
    },
    cachedBadge: "ワンクリック再開",
    itemMeta: (lang, translated, total, edited) => {
      const progress =
        total !== undefined
          ? `${translated}/${total} 翻訳済み`
          : `${translated} 翻訳済み`;
      const editPart = edited && edited > 0 ? ` · 校訂 ${edited} 箇所` : "";
      return `${lang} · ${progress}${editPart}`;
    },
    deleteDoc: "削除",
    confirmDeleteOne: (name) =>
      `「${name}」の閲覧履歴、キャッシュファイル、および全言語の手動校訂を削除しますか？この操作は元に戻せません。`,
    clearAll: "すべての閲覧履歴と校訂を消去",
    confirmClearAll:
      "保存されている PDF・EPUB・字幕の閲覧進捗、キャッシュファイル、手動校訂をすべて消去しますか？この操作は元に戻せません。",
    clearedAll: "すべての閲覧履歴と手動校訂を消去しました",
    deletedOne: "ドキュメントの閲覧履歴と校訂を削除しました",
    actionFailed: "操作に失敗しました。もう一度お試しください。",
  },
};

interface GroupedDocumentItem {
  docHash: string;
  docType: DocumentKind;
  fileName: string;
  languages: string[];
  translatedCount: number;
  totalBlocks?: number;
  editedCount: number;
  hasStoredBinary: boolean;
}

function groupRecentByDocHash(
  sessions: readonly DocumentSessionSummary[],
): GroupedDocumentItem[] {
  const byHash = new Map<string, GroupedDocumentItem>();
  for (const item of sessions) {
    const existing = byHash.get(item.docHash);
    if (!existing) {
      byHash.set(item.docHash, {
        docHash: item.docHash,
        docType: item.docType,
        fileName: item.fileName,
        languages: [item.targetLanguage],
        translatedCount: item.translatedCount,
        totalBlocks: item.totalBlocks,
        editedCount: item.editedCount,
        hasStoredBinary: item.hasStoredBinary,
      });
    } else {
      if (!existing.languages.includes(item.targetLanguage)) {
        existing.languages.push(item.targetLanguage);
      }
      existing.translatedCount = Math.max(
        existing.translatedCount,
        item.translatedCount,
      );
      if (existing.totalBlocks === undefined && item.totalBlocks !== undefined) {
        existing.totalBlocks = item.totalBlocks;
      }
      existing.editedCount += item.editedCount;
      existing.hasStoredBinary =
        existing.hasStoredBinary || item.hasStoredBinary;
    }
  }
  return [...byHash.values()];
}

export function DocumentSessionManagerCard(): JSX.Element {
  const locale = currentUiLocale();
  const copy = COPY[locale] ?? COPY.en;

  const [stats, setStats] = useState<DocumentSessionStorageStats | null>(null);
  const [recentItems, setRecentItems] = useState<GroupedDocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; message: string }>();

  const reload = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const [nextStats, nextSessions] = await Promise.all([
        getDocumentSessionStorageStats(),
        listRecentDocumentSessions(),
      ]);
      setStats(nextStats);
      setRecentItems(groupRecentByDocHash(nextSessions).slice(0, 10));
      setStatus(undefined);
    } catch {
      setStatus({ ok: false, message: copy.loadFailed });
    } finally {
      setLoading(false);
    }
  }, [copy.loadFailed]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const handleDeleteOne = async (item: GroupedDocumentItem): Promise<void> => {
    if (busy) return;
    if (!window.confirm(copy.confirmDeleteOne(item.fileName))) return;
    setBusy(true);
    setStatus(undefined);
    try {
      await deleteDocumentHistory(item.docHash);
      await reload();
      setStatus({ ok: true, message: copy.deletedOne });
    } catch {
      setStatus({ ok: false, message: copy.actionFailed });
    } finally {
      setBusy(false);
    }
  };

  const handleClearAll = async (): Promise<void> => {
    if (busy) return;
    if (!window.confirm(copy.confirmClearAll)) return;
    setBusy(true);
    setStatus(undefined);
    try {
      await clearAllDocumentSessions();
      await reload();
      setStatus({ ok: true, message: copy.clearedAll });
    } catch {
      setStatus({ ok: false, message: copy.actionFailed });
    } finally {
      setBusy(false);
    }
  };

  const cachedMb = stats
    ? (stats.binaryTotalBytes / (1024 * 1024)).toFixed(2)
    : "0.00";
  const hasAnyData =
    (stats?.documentCount ?? 0) > 0 ||
    (stats?.sessionCount ?? 0) > 0 ||
    recentItems.length > 0;

  return (
    <Card
      title={copy.title}
      subtitle={copy.subtitle}
      actions={
        <Button
          variant="quiet"
          disabled={loading || busy}
          onClick={() => void reload()}
        >
          {copy.refresh}
        </Button>
      }
    >
      <div class="form-stack">
        {loading && !stats ? (
          <p class="ui-status">{copy.loading}</p>
        ) : (
          stats && (
            <p class="ui-status">
              {copy.statsSummary(
                stats.documentCount,
                stats.editedBlockCount,
                cachedMb,
              )}
            </p>
          )
        )}

        {recentItems.length === 0 ? (
          !loading && <p class="ui-status">{copy.empty}</p>
        ) : (
          <div class="setting-rows">
            {recentItems.map((item) => {
              const langLabel = item.languages
                .map((code) => languageName(code, locale))
                .join(" / ");
              return (
                <div key={item.docHash} class="setting-row">
                  <div class="setting-row-label">
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: "6px",
                      }}
                    >
                      <span
                        style={{
                          display: "inline-block",
                          padding: "1px 6px",
                          borderRadius: "4px",
                          fontSize: "11px",
                          fontWeight: 600,
                          background: "var(--ui-accent-soft)",
                          color: "var(--ui-accent)",
                        }}
                      >
                        {copy.kindLabels[item.docType]}
                      </span>
                      <span style={{ wordBreak: "break-all" }}>
                        {item.fileName}
                      </span>
                      {item.hasStoredBinary && (
                        <span
                          style={{
                            display: "inline-block",
                            padding: "1px 6px",
                            borderRadius: "999px",
                            fontSize: "11px",
                            background: "var(--ui-surface-subtle)",
                            color: "var(--ui-text-secondary)",
                          }}
                        >
                          {copy.cachedBadge}
                        </span>
                      )}
                    </span>
                    <small>
                      {copy.itemMeta(
                        langLabel,
                        item.translatedCount,
                        item.totalBlocks,
                        item.editedCount,
                      )}
                    </small>
                  </div>
                  <div class="setting-row-control-compact">
                    <Button
                      variant="secondary"
                      disabled={busy}
                      aria-label={`${copy.deleteDoc}: ${item.fileName}`}
                      onClick={() => void handleDeleteOne(item)}
                    >
                      {copy.deleteDoc}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div class="data-row">
          <div>
            {status && (
              <p
                role={status.ok ? "status" : "alert"}
                class={`ui-status ${
                  status.ok ? "ui-status-success" : "ui-status-error"
                }`}
              >
                {status.message}
              </p>
            )}
          </div>
          <Button
            variant="danger"
            disabled={busy || !hasAnyData}
            onClick={() => void handleClearAll()}
          >
            {copy.clearAll}
          </Button>
        </div>
      </div>
    </Card>
  );
}
