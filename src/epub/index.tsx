import { render } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";

import { LANGUAGE_CODES } from "../shared/lang";
import type { Config, LangCode } from "../shared/types";
import { currentUiLocale, setUiLocaleOverride } from "../ui/shared/i18n";
import { getSelectableServiceEntries } from "../ui/shared/service-options";
import { applyUiTheme, type UiTheme } from "../ui/shared/theme";
import { useConfig } from "../ui/shared/use-config";
import { buildTranslatedEpub, translatedEpubFilename } from "./builder";
import {
  epubErrorText,
  epubLanguageName,
  epubServiceName,
  epubSharedLabel,
  epubText as t,
  type EpubI18nKey,
} from "./i18n";
import { parseEpubBuffer } from "./parser";
import { translateEpubBook } from "./translator";
import {
  EpubError,
  type EpubBook,
  type EpubChapter,
  type EpubTranslationMode,
} from "./types";
import "./epub.css";

const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

function isSupportedEpubFile(file: File): boolean {
  return (
    /\.epub$/iu.test(file.name) ||
    file.type.toLowerCase() === "application/epub+zip"
  );
}

async function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === "function") {
    return new Uint8Array(await file.arrayBuffer());
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () =>
      reject(reader.error ?? new Error("Could not read EPUB file"));
    reader.onload = () =>
      resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.readAsArrayBuffer(file);
  });
}

function downloadEpub(
  book: EpubBook,
  mode: EpubTranslationMode,
  targetLang: string,
): void {
  const blob = buildTranslatedEpub(book, mode, targetLang);
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement("a");
  anchor.href = url;
  anchor.download = translatedEpubFilename(book.fileName, mode, targetLang);
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function chapterTranslatedCount(chapter: EpubChapter): number {
  let count = 0;
  for (const para of chapter.paragraphs) {
    if (para.translation?.trim()) count += 1;
  }
  return count;
}

export function EpubTranslatorPage(): preact.JSX.Element {
  const { config, error: configError } = useConfig();
  const [selectedService, setSelectedService] = useState("google");
  const [selectedTarget, setSelectedTarget] = useState<LangCode>("zh-CN");
  const [mode, setMode] = useState<EpubTranslationMode>("dual");
  const serviceOverriddenRef = useRef(false);
  const targetOverriddenRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const runIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const translationScopeRef = useRef<{
    service: string;
    targetLanguage: LangCode;
  } | null>(null);

  const [book, setBook] = useState<EpubBook>();
  const [selectedChapterIdx, setSelectedChapterIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [errorKey, setErrorKey] = useState<EpubI18nKey | "">("");
  const [errorDetail, setErrorDetail] = useState("");

  useEffect(() => {
    if (!config) return;
    applyUiTheme((config as { uiTheme?: UiTheme }).uiTheme);
    if (busy) return;

    const nextService = serviceOverriddenRef.current
      ? selectedService
      : config.service;
    const nextTarget = targetOverriddenRef.current
      ? selectedTarget
      : config.targetLanguage;

    if (!serviceOverriddenRef.current && nextService !== selectedService) {
      setSelectedService(nextService);
    }
    if (!targetOverriddenRef.current && nextTarget !== selectedTarget) {
      setSelectedTarget(nextTarget);
    }

    const scope = translationScopeRef.current;
    if (
      scope &&
      (scope.service !== nextService || scope.targetLanguage !== nextTarget)
    ) {
      clearBookTranslations();
    }
  }, [config, busy, selectedService, selectedTarget]);

  if (config) {
    setUiLocaleOverride(config.uiLanguage);
  }
  const locale = currentUiLocale();
  if (typeof globalThis.document !== "undefined") {
    globalThis.document.title = t("title", locale);
    globalThis.document.documentElement.lang = locale;
  }

  const uiTheme = (config as { uiTheme?: UiTheme } | undefined)?.uiTheme;
  useEffect(() => {
    applyUiTheme(uiTheme);
  }, [uiTheme]);

  useEffect(
    () => () => {
      runIdRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    },
    [],
  );

  const serviceOptions = useMemo(() => {
    if (!config) return [];
    return getSelectableServiceEntries(config.services, [
      selectedService,
      config.service,
    ]).map(([id, svc]) => ({
      id,
      label: svc.name || epubServiceName(id, locale),
    }));
  }, [config, locale, selectedService]);

  const clearBookTranslations = (): void => {
    runIdRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    translationScopeRef.current = null;
    setBusy(false);
    setErrorKey("");
    setErrorDetail("");
    setBook((current) =>
      current
        ? {
            ...current,
            chapters: current.chapters.map((ch) => ({
              ...ch,
              status: ch.paragraphs.length === 0 ? "done" : "pending",
              error: undefined,
              paragraphs: ch.paragraphs.map(
                ({ translation: _unused, ...para }) => para,
              ),
            })),
          }
        : current,
    );
  };

  const loadFile = async (file: File): Promise<void> => {
    const runId = ++runIdRef.current;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    translationScopeRef.current = null;
    setBusy(false);
    setErrorKey("");
    setErrorDetail("");

    if (!isSupportedEpubFile(file)) {
      setBook(undefined);
      setErrorKey("loadFailed");
      return;
    }

    try {
      const bytes = await readFileBytes(file);
      if (runId !== runIdRef.current) return;
      const parsed = await parseEpubBuffer(bytes, file.name);
      if (runId !== runIdRef.current) return;
      setBook(parsed);
      const firstNonEmpty = parsed.chapters.findIndex(
        (ch) => ch.paragraphs.length > 0,
      );
      setSelectedChapterIdx(firstNonEmpty >= 0 ? firstNonEmpty : 0);
    } catch (cause) {
      if (runId !== runIdRef.current) return;
      setBook(undefined);
      if (cause instanceof EpubError) {
        setErrorDetail(epubErrorText(cause.code, locale));
        setErrorKey("");
      } else {
        setErrorKey("loadFailed");
      }
    }
  };

  const chooseFile = async (event: Event): Promise<void> => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    await loadFile(file);
    input.value = "";
  };

  const cancelTranslation = (): void => {
    runIdRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setBusy(false);
    setBook((current) =>
      current
        ? {
            ...current,
            chapters: current.chapters.map((ch) =>
              ch.status === "translating"
                ? {
                    ...ch,
                    status:
                      ch.paragraphs.length === 0 ||
                      ch.paragraphs.every((p) => Boolean(p.translation?.trim()))
                        ? "done"
                        : "pending",
                  }
                : ch,
            ),
          }
        : current,
    );
  };

  const translateAll = async (): Promise<void> => {
    if (!book || !config || busy) return;
    const runId = ++runIdRef.current;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setBusy(true);
    setErrorKey("");
    setErrorDetail("");

    try {
      const effectiveService = selectedService || config.service;
      const effectiveTarget = selectedTarget || config.targetLanguage;
      const effectiveConfig: Config = {
        ...config,
        service: effectiveService,
        targetLanguage: effectiveTarget,
      };

      const scopeChanged =
        translationScopeRef.current !== null &&
        (translationScopeRef.current.service !== effectiveService ||
          translationScopeRef.current.targetLanguage !== effectiveTarget);

      const allTranslated =
        book.totalParagraphs > 0 &&
        book.chapters.every((ch) =>
          ch.paragraphs.every((p) => Boolean(p.translation?.trim())),
        );
      const forceRetranslate = scopeChanged || allTranslated;

      if (forceRetranslate) {
        setBook((current) =>
          current
            ? {
                ...current,
                chapters: current.chapters.map((ch) => ({
                  ...ch,
                  status: ch.paragraphs.length === 0 ? "done" : "pending",
                  error: undefined,
                  paragraphs: ch.paragraphs.map(
                    ({ translation: _unused, ...para }) => para,
                  ),
                })),
              }
            : current,
        );
      }

      translationScopeRef.current = {
        service: effectiveService,
        targetLanguage: effectiveTarget,
      };

      const updated = await translateEpubBook(book, effectiveConfig, {
        mode,
        signal: controller.signal,
        forceRetranslate,
        onProgress: (progress) => {
          if (runId !== runIdRef.current) return;
          setBook((current) => {
            if (!current) return current;
            const nextChapters = current.chapters.slice();
            nextChapters[progress.chapterIndex] = progress.chapter;
            return { ...current, chapters: nextChapters };
          });
        },
      });

      if (runId !== runIdRef.current) return;
      setBook(updated);
    } catch (cause) {
      if (runId !== runIdRef.current) return;
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      const detail = cause instanceof Error ? cause.message.trim() : "";
      setErrorDetail(detail);
      setErrorKey("translateFailed");
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      if (runId === runIdRef.current) setBusy(false);
    }
  };

  const translatedParagraphs = useMemo(() => {
    if (!book) return 0;
    let total = 0;
    for (const ch of book.chapters) {
      total += chapterTranslatedCount(ch);
    }
    return total;
  }, [book]);

  const totalParagraphs = book?.totalParagraphs ?? 0;
  const percent =
    totalParagraphs > 0
      ? Math.min(100, Math.round((translatedParagraphs / totalParagraphs) * 100))
      : 0;
  const hasAnyTranslation = translatedParagraphs > 0;
  const isPartiallyTranslated =
    hasAnyTranslation && translatedParagraphs < totalParagraphs;
  const isFullyTranslated =
    totalParagraphs > 0 && translatedParagraphs >= totalParagraphs;

  const selectedChapter = book?.chapters[selectedChapterIdx] ?? book?.chapters[0];

  const errorMessage =
    errorDetail ||
    (errorKey ? t(errorKey, locale) : "") ||
    (configError ? t("configFailed", locale) : "");

  const translateButtonLabel = busy
    ? t("translating", locale)
    : isPartiallyTranslated
      ? t("resumeTranslate", locale)
      : isFullyTranslated
        ? t("retranslateAll", locale)
        : t("translateAll", locale);

  const effectiveTarget = selectedTarget || config?.targetLanguage || "zh-CN";

  return (
    <main
      class={`epub-page${dragging ? " epub-page-dragging" : ""}`}
      onDragEnter={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => {
        const related = event.relatedTarget as Node | null;
        if (
          event.currentTarget === event.target ||
          (related && !event.currentTarget.contains(related))
        ) {
          setDragging(false);
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const file = event.dataTransfer?.files[0];
        if (file) void loadFile(file);
      }}
    >
      <header class="epub-header">
        <div class="epub-brand">
          <img
            src="../../icons/icon-32.png"
            alt=""
            width="28"
            height="28"
            class="epub-brand-icon"
          />
          <div class="epub-header-text">
            <h1>{t("title", locale)}</h1>
            <p>{t("description", locale)}</p>
          </div>
        </div>
      </header>

      <section class="epub-toolbar" aria-label={t("title", locale)}>
        <div class="epub-toolbar-left">
          <label class="epub-file-button" htmlFor="epub-file-input">
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            <span>
              {book ? t("changeFile", locale) : t("chooseFile", locale)}
            </span>
            <input
              ref={fileInputRef}
              id="epub-file-input"
              name="epubFile"
              type="file"
              aria-label={t("chooseFile", locale)}
              accept=".epub,application/epub+zip"
              onChange={(event) => void chooseFile(event)}
            />
          </label>

          <select
            id="epub-service"
            name="service"
            class="epub-select"
            aria-label={epubSharedLabel("popup.service", locale)}
            title={epubSharedLabel("popup.service", locale)}
            value={selectedService}
            disabled={busy}
            onChange={(event) => {
              serviceOverriddenRef.current = true;
              setSelectedService(event.currentTarget.value);
              clearBookTranslations();
            }}
          >
            {serviceOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>

          <select
            id="epub-target-language"
            name="targetLanguage"
            class="epub-select epub-select-lang"
            aria-label={epubSharedLabel("popup.targetLanguage", locale)}
            title={epubSharedLabel("popup.targetLanguage", locale)}
            value={selectedTarget}
            disabled={busy}
            onChange={(event) => {
              targetOverriddenRef.current = true;
              setSelectedTarget(event.currentTarget.value as LangCode);
              clearBookTranslations();
            }}
          >
            {LANGUAGE_CODES.filter((code) => code !== "auto").map((code) => (
              <option key={code} value={code}>
                {epubLanguageName(code, locale)}
              </option>
            ))}
          </select>

          <select
            id="epub-mode"
            name="mode"
            class="epub-select epub-select-mode"
            aria-label={t("modeLabel", locale)}
            title={t("modeLabel", locale)}
            value={mode}
            onChange={(event) =>
              setMode(event.currentTarget.value as EpubTranslationMode)
            }
          >
            <option value="dual">{t("modeDual", locale)}</option>
            <option value="translation">{t("modeTranslation", locale)}</option>
          </select>
        </div>

        <div class="epub-toolbar-actions">
          {busy ? (
            <button
              type="button"
              class="btn-danger"
              onClick={cancelTranslation}
            >
              {t("cancel", locale)}
            </button>
          ) : (
            <button
              type="button"
              class="btn-primary"
              disabled={!book || !totalParagraphs || !config}
              onClick={() => void translateAll()}
            >
              {translateButtonLabel}
            </button>
          )}

          <button
            type="button"
            disabled={!book || !hasAnyTranslation || busy}
            onClick={() => book && downloadEpub(book, "dual", effectiveTarget)}
          >
            {t("downloadBilingual", locale)}
          </button>

          <button
            type="button"
            disabled={!book || !hasAnyTranslation || busy}
            onClick={() =>
              book && downloadEpub(book, "translation", effectiveTarget)
            }
          >
            {t("downloadTranslation", locale)}
          </button>
        </div>
      </section>

      {errorMessage && (
        <p class="epub-error" role="alert">
          {errorMessage}
        </p>
      )}

      {!book ? (
        <div
          class={`epub-dropzone${dragging ? " epub-dropzone-active" : ""}`}
          role="button"
          tabIndex={0}
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              fileInputRef.current?.click();
            }
          }}
        >
          <span class="epub-dropzone-badge" aria-hidden="true">
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
              <line x1="9" y1="7" x2="16" y2="7" />
              <line x1="9" y1="11" x2="14" y2="11" />
            </svg>
          </span>
          <p class="epub-dropzone-title">{t("dropHint", locale)}</p>
          <p class="epub-dropzone-formats">{t("formatsHint", locale)}</p>
          {!errorMessage && (
            <p class="epub-empty-note">{t("empty", locale)}</p>
          )}
        </div>
      ) : (
        <>
          <section class="epub-meta-card" aria-label={book.metadata.title}>
            <div class="epub-meta-top">
              <div class="epub-meta-title-group">
                <h2 class="epub-book-title">{book.metadata.title}</h2>
                <span class="epub-book-author">
                  {book.metadata.creator || t("authorUnknown", locale)}
                </span>
              </div>
              <div class="epub-meta-pills">
                <span class="epub-pill epub-pill-accent">EPUB</span>
                {book.metadata.language && (
                  <span class="epub-pill">{book.metadata.language}</span>
                )}
                <span class="epub-pill">
                  {t("chaptersCount", locale, { count: book.chapters.length })}
                </span>
                <span class="epub-pill">
                  {t("paragraphsCount", locale, { count: totalParagraphs })}
                </span>
              </div>
            </div>

            <div class="epub-progress-row">
              <div
                class="epub-progress-track"
                role="progressbar"
                aria-valuenow={percent}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  class="epub-progress-fill"
                  style={{ width: `${percent}%` }}
                />
              </div>
              <span class="epub-progress-text">
                {t("progressSummary", locale, {
                  done: translatedParagraphs,
                  total: totalParagraphs,
                  percent,
                })}
              </span>
            </div>
          </section>

          <section class="epub-workspace">
            <aside class="epub-panel" aria-label={t("chapterListTitle", locale)}>
              <div class="epub-panel-header">
                <h2>{t("chapterListTitle", locale)}</h2>
                <span class="epub-pill">{book.chapters.length}</span>
              </div>
              <ul class="epub-chapter-list">
                {book.chapters.map((chapter, idx) => {
                  const doneCount = chapterTranslatedCount(chapter);
                  const total = chapter.paragraphs.length;
                  const active = idx === selectedChapterIdx;
                  const statusLabel =
                    chapter.status === "translating"
                      ? t("statusTranslating", locale)
                      : chapter.status === "done"
                        ? t("statusDone", locale)
                        : chapter.status === "error"
                          ? t("statusError", locale)
                          : t("statusPending", locale);
                  return (
                    <li key={chapter.path}>
                      <button
                        type="button"
                        class={`epub-chapter-item${active ? " epub-chapter-item-active" : ""}`}
                        onClick={() => setSelectedChapterIdx(idx)}
                      >
                        <div class="epub-chapter-row">
                          <span class="epub-chapter-name">
                            {chapter.title ||
                              t("chapterFallback", locale, { index: idx + 1 })}
                          </span>
                          {chapter.isVertical && (
                            <span class="epub-pill epub-pill-accent">
                              {t("verticalBadge", locale)}
                            </span>
                          )}
                        </div>
                        <div class="epub-chapter-meta">
                          <span>
                            {total > 0
                              ? t("chapterProgress", locale, {
                                  done: doneCount,
                                  total,
                                })
                              : t("chapterEmpty", locale)}
                          </span>
                          <span
                            class={`epub-status-badge epub-status-${chapter.status}`}
                          >
                            {statusLabel}
                          </span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </aside>

            <div class="epub-panel" aria-label={t("previewTitle", locale)}>
              <div class="epub-panel-header">
                <h2>
                  {selectedChapter?.title || t("previewTitle", locale)}
                </h2>
                <div class="epub-meta-pills">
                  {selectedChapter?.isVertical && (
                    <span class="epub-pill epub-pill-accent">
                      {t("verticalBadge", locale)}
                    </span>
                  )}
                  <span class="epub-pill">
                    {mode === "dual"
                      ? t("modeDual", locale)
                      : t("modeTranslation", locale)}
                  </span>
                </div>
              </div>

              <div class="epub-preview-body">
                {!selectedChapter || selectedChapter.paragraphs.length === 0 ? (
                  <p class="epub-preview-empty">
                    {t("previewEmptyChapter", locale)}
                  </p>
                ) : (
                  selectedChapter.paragraphs.map((para) => {
                    const isHeading = HEADING_TAGS.has(para.tagName);
                    const hasTrans = Boolean(para.translation?.trim());
                    return (
                      <article
                        key={para.id}
                        class={`epub-para-card${isHeading ? " epub-para-heading" : ""}`}
                      >
                        {(mode === "dual" || !hasTrans) && (
                          <p class="epub-para-source">{para.text}</p>
                        )}
                        {hasTrans ? (
                          <p
                            class={`epub-para-trans${mode === "translation" ? " epub-para-trans-only" : ""}`}
                            lang={effectiveTarget}
                          >
                            {para.translation}
                          </p>
                        ) : (
                          <p class="epub-para-pending">
                            {t("previewPending", locale)}
                          </p>
                        )}
                      </article>
                    );
                  })
                )}
              </div>
            </div>
          </section>
        </>
      )}
    </main>
  );
}

const root = document.querySelector("#app");
if (root) render(<EpubTranslatorPage />, root);
