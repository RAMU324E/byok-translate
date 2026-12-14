import { render } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";

import { loadConfig, onConfigChange } from "../shared/config";
import { LANGUAGE_CODES } from "../shared/lang";
import type { Config, LangCode } from "../shared/types";
import { currentUiLocale, setUiLocaleOverride } from "../ui/shared/i18n";
import { getSelectableServiceEntries } from "../ui/shared/service-options";
import { applyUiTheme, type UiTheme } from "../ui/shared/theme";
import {
  parseSubtitleFile,
  serializeSubtitleFile,
  translatedFilename,
  type SubtitleFileDocument,
} from "./file-formats";
import {
  subtitleFileText as t,
  subtitleLanguageName,
  subtitleServiceName,
  subtitleSharedLabel,
  type SubtitleFileI18nKey,
} from "./i18n";
import { translateSubtitleFileCues } from "./translator";
import "./subtitle-file.css";

const SUPPORTED_SUBTITLE_RE = /\.(srt|vtt|ass|ssa)$/iu;

function isSupportedSubtitleFile(file: File): boolean {
  return (
    SUPPORTED_SUBTITLE_RE.test(file.name) ||
    file.type.toLowerCase() === "text/vtt"
  );
}

async function readSubtitleText(file: File): Promise<string> {
  if (typeof file.text === "function") {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () =>
      reject(reader.error ?? new Error("Could not read subtitle file"));
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsText(file);
  });
}

function cueTime(value: number): string {
  const safe = Math.max(0, Number.isFinite(value) ? value : 0);
  const totalSeconds = Math.floor(safe);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = safe - hours * 3600 - minutes * 60;
  const mmss = `${String(minutes).padStart(2, "0")}:${seconds.toFixed(3).padStart(6, "0")}`;
  return hours > 0 ? `${String(hours).padStart(2, "0")}:${mmss}` : mmss;
}

function download(
  document: SubtitleFileDocument,
  mode: "bilingual" | "translation-only",
): void {
  const blob = new Blob(["\uFEFF", serializeSubtitleFile(document, mode)], {
    type: "text/plain;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement("a");
  anchor.href = url;
  anchor.download = translatedFilename(document, mode);
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function SubtitleFilePage(): preact.JSX.Element {
  const [config, setConfig] = useState<Config>();
  const [selectedService, setSelectedService] = useState("google");
  const [selectedTarget, setSelectedTarget] = useState<LangCode>("zh-CN");
  const serviceOverriddenRef = useRef(false);
  const targetOverriddenRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileRunIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const translationScopeRef = useRef<{
    service: string;
    targetLanguage: LangCode;
  } | null>(null);
  const [document, setDocument] = useState<SubtitleFileDocument>();
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [errorKey, setErrorKey] = useState<SubtitleFileI18nKey | "">("");
  const [errorDetail, setErrorDetail] = useState("");

  useEffect(() => {
    let active = true;
    const unsubscribe = onConfigChange((next) => {
      if (!active) return;
      setConfig(next);
      if (!serviceOverriddenRef.current) setSelectedService(next.service);
      if (!targetOverriddenRef.current) setSelectedTarget(next.targetLanguage);
      applyUiTheme((next as { uiTheme?: UiTheme }).uiTheme);
    });
    void loadConfig()
      .then((next) => {
        if (!active) return;
        setConfig(next);
        if (!serviceOverriddenRef.current) setSelectedService(next.service);
        if (!targetOverriddenRef.current) setSelectedTarget(next.targetLanguage);
        applyUiTheme((next as { uiTheme?: UiTheme }).uiTheme);
      })
      .catch(() => {
        if (active) setErrorKey("configFailed");
      });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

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

  const serviceOptions = useMemo(() => {
    if (!config) return [];
    return getSelectableServiceEntries(config.services, [
      selectedService,
      config.service,
    ]).map(([id, svc]) => ({
      id,
      label: svc.name || subtitleServiceName(id, locale),
    }));
  }, [config, locale, selectedService]);

  useEffect(
    () => () => {
      fileRunIdRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    },
    [],
  );

  const clearDocumentTranslations = (): void => {
    fileRunIdRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    translationScopeRef.current = null;
    setBusy(false);
    setErrorKey("");
    setErrorDetail("");
    setDocument((current) =>
      current
        ? {
            ...current,
            cues: current.cues.map(({ translation: _unused, ...cue }) => cue),
          }
        : current,
    );
  };

  const loadFile = async (file: File): Promise<void> => {
    const runId = ++fileRunIdRef.current;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    translationScopeRef.current = null;
    setBusy(false);
    setErrorDetail("");
    if (!isSupportedSubtitleFile(file)) {
      setDocument(undefined);
      setErrorKey("loadFailed");
      return;
    }
    try {
      const text = await readSubtitleText(file);
      if (runId !== fileRunIdRef.current) return;
      const next = parseSubtitleFile(file.name, text);
      setDocument(next);
      setErrorKey(next.cues.length ? "" : "noCues");
    } catch {
      if (runId !== fileRunIdRef.current) return;
      setDocument(undefined);
      setErrorKey("loadFailed");
    }
  };

  const chooseFile = async (event: Event): Promise<void> => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    await loadFile(file);
    input.value = "";
  };

  const translateAll = async (): Promise<void> => {
    if (!document || !config || busy) return;
    const runId = fileRunIdRef.current;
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
        document.cues.length > 0 &&
        document.cues.every((cue) => Boolean(cue.translation?.trim()));
      const shouldReset = scopeChanged || allTranslated;
      const inputCues = shouldReset
        ? document.cues.map(({ translation: _unused, ...cue }) => cue)
        : document.cues;
      if (shouldReset) {
        setDocument((current) =>
          current ? { ...current, cues: inputCues } : current,
        );
      }
      translationScopeRef.current = {
        service: effectiveService,
        targetLanguage: effectiveTarget,
      };
      const cues = await translateSubtitleFileCues(
        inputCues,
        effectiveConfig,
        undefined,
        (partial) => {
          if (runId !== fileRunIdRef.current) return;
          setDocument((current) =>
            current
              ? {
                  ...current,
                  cues: current.cues.map((cue, index) => partial[index] ?? cue),
                }
              : current,
          );
        },
        controller.signal,
      );
      if (runId !== fileRunIdRef.current) return;
      setDocument((current) =>
        current ? { ...current, cues } : { ...document, cues },
      );
    } catch (cause) {
      if (runId !== fileRunIdRef.current) return;
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      const detail = cause instanceof Error ? cause.message.trim() : "";
      setErrorDetail(detail);
      setErrorKey("translateFailed");
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      if (runId === fileRunIdRef.current) setBusy(false);
    }
  };

  const error = errorDetail || (errorKey ? t(errorKey, locale) : "");
  const translatedCount =
    document?.cues.filter((cue) => cue.translation !== undefined).length ?? 0;
  const translated = translatedCount > 0;

  return (
    <main
      class={`sub-page${dragging ? " sub-page-dragging" : ""}`}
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
      <header class="sub-header">
        <div class="sub-brand">
          <img
            src="../../icons/icon-32.png"
            alt=""
            width="24"
            height="24"
            class="sub-brand-icon"
          />
          <div class="sub-header-text">
            <h1>{t("title", locale)}</h1>
            <p>{t("description", locale)}</p>
          </div>
        </div>
      </header>

      <section class="toolbar" aria-label={t("title", locale)}>
        <div class="toolbar-left">
          <label class="file-button" htmlFor="subtitle-file-input">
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
              {document ? t("changeFile", locale) : t("chooseFile", locale)}
            </span>
            <input
              ref={fileInputRef}
              id="subtitle-file-input"
              name="subtitleFile"
              type="file"
              aria-label={t("chooseFile", locale)}
              accept=".srt,.vtt,.ass,.ssa,text/vtt"
              onChange={(event) => void chooseFile(event)}
            />
          </label>

          <select
            id="subtitle-service"
            name="service"
            class="sub-select"
            aria-label={subtitleSharedLabel("popup.service", locale)}
            title={subtitleSharedLabel("popup.service", locale)}
            value={selectedService}
            onChange={(event) => {
              serviceOverriddenRef.current = true;
              setSelectedService(event.currentTarget.value);
              clearDocumentTranslations();
            }}
          >
            {serviceOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>

          <select
            id="subtitle-target-language"
            name="targetLanguage"
            class="sub-select sub-select-lang"
            aria-label={subtitleSharedLabel("popup.targetLanguage", locale)}
            title={subtitleSharedLabel("popup.targetLanguage", locale)}
            value={selectedTarget}
            onChange={(event) => {
              targetOverriddenRef.current = true;
              setSelectedTarget(event.currentTarget.value as LangCode);
              clearDocumentTranslations();
            }}
          >
            {LANGUAGE_CODES.filter((code) => code !== "auto").map((code) => (
              <option key={code} value={code}>
                {subtitleLanguageName(code, locale)}
              </option>
            ))}
          </select>
        </div>

        <div class="toolbar-actions">
          <button
            type="button"
            class="btn-primary"
            disabled={!document?.cues.length || !config || busy}
            onClick={() => void translateAll()}
          >
            {busy ? t("translating", locale) : t("translate", locale)}
          </button>
          <button
            type="button"
            disabled={!document || !translated}
            onClick={() => document && download(document, "bilingual")}
          >
            {t("downloadBilingual", locale)}
          </button>
          <button
            type="button"
            disabled={!document || !translated}
            onClick={() => document && download(document, "translation-only")}
          >
            {t("downloadTranslation", locale)}
          </button>
        </div>
      </section>

      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}

      {!document ? (
        <div
          class={`sub-dropzone${dragging ? " sub-dropzone-active" : ""}`}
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
          <span class="sub-dropzone-badge" aria-hidden="true">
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
              <rect x="2" y="4" width="20" height="16" rx="3" />
              <path d="M6 12h4" />
              <path d="M14 12h4" />
              <path d="M6 16h8" />
              <path d="M16 16h2" />
            </svg>
          </span>
          <p class="sub-dropzone-title">{t("dropHint", locale)}</p>
          <p class="sub-dropzone-formats">{t("formatsHint", locale)}</p>
          {!error && <p class="empty">{t("empty", locale)}</p>}
        </div>
      ) : (
        <section class="sub-workspace">
          <div class="sub-summary-strip">
            <div class="sub-file-chip">
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
              </svg>
              <span class="sub-file-name">{document.name}</span>
              <span class="sub-format-pill">{document.format.toUpperCase()}</span>
            </div>
            <span class="sub-cue-stats">
              {t("cueStats", locale, {
                total: document.cues.length,
                translated: translatedCount,
              })}
            </span>
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th class="col-time">{t("time", locale)}</th>
                  <th class="col-source">{t("source", locale)}</th>
                  <th class="col-translation">{t("translation", locale)}</th>
                </tr>
              </thead>
              <tbody>
                {document.cues.map((cue, index) => (
                  <tr key={`${cue.start}-${index}`}>
                    <td class="cell-time">
                      <span>{cueTime(cue.start)}</span>
                      <span class="cell-time-end">{cueTime(cue.end)}</span>
                    </td>
                    <td class="cell-source">{cue.text}</td>
                    <td
                      class={`cell-translation${cue.translation ? " cell-translation-filled" : ""}`}
                    >
                      {cue.translation ?? ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}

const root = document.querySelector("#app");
if (root) render(<SubtitleFilePage />, root);
