import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { render } from "preact";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";

import { LANGUAGE_CODES } from "../shared/lang";
import { loadConfig, onConfigChange } from "../shared/config";
import { resolvePromptPreset } from "../shared/prompt-presets";
import type { Config, LangCode, TranslationMode } from "../shared/types";
import { setUiLocaleOverride } from "../ui/shared/i18n";
import { getSelectableServiceEntries } from "../ui/shared/service-options";
import { applyUiTheme, type UiTheme } from "../ui/shared/theme";
import { readPdfConfig } from "./config";
import { fetchPdfFile, isPdfFile, readPdfFile } from "./file";
import {
  currentPdfLocale,
  pdfLanguageName,
  pdfServiceName,
  pdfT,
  sharedLabel,
} from "./i18n";
import { PdfPageView } from "./page";
import { PdfTranslationClient } from "./translation";
import type {
  PdfBoundingBox,
  PdfTranslationState,
  PositionedPdfParagraph,
} from "./types";
import { normalizePdfUrl, pdfUrlFromLocation } from "./url";
import "../content/render/themes.css";
import "./styles.css";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface ReaderStatus {
  kind: "info" | "error" | "success";
  text: string;
}

interface TranslationSettings {
  config: Config;
  service: string;
  target: LangCode;
}

export function PdfReader(): preact.JSX.Element {
  const [config, setConfig] = useState<Config>();
  const [document, setDocument] = useState<PDFDocumentProxy>();
  const documentRef = useRef<PDFDocumentProxy>();
  const loadingTaskRef = useRef<PDFDocumentLoadingTask>();
  const [documentId, setDocumentId] = useState(0);
  const [originalBytes, setOriginalBytes] = useState<Uint8Array>();
  const [filename, setFilename] = useState("document.pdf");
  const [service, setService] = useState("google");
  const [target, setTarget] = useState<LangCode>("zh-CN");
  const [mode, setMode] = useState<TranslationMode>("dual");
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [theme, setTheme] = useState("none");
  const [zoom, setZoom] = useState(1);
  const manualZoomRef = useRef(false);
  const [defaultPageSize, setDefaultPageSize] = useState<{
    width: number;
    height: number;
  }>({ width: 612, height: 792 });
  const basePageWidthRef = useRef<number>();
  const [fontScale, setFontScale] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const [eager, setEager] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [openingUrl, setOpeningUrl] = useState(false);
  const [status, setStatus] = useState<ReaderStatus>();
  const [pageParagraphs, setPageParagraphs] = useState(
    new Map<number, PositionedPdfParagraph[]>(),
  );
  const pageParagraphsRef = useRef(pageParagraphs);
  const pageObstaclesRef = useRef(new Map<number, PdfBoundingBox[]>());
  const [translations, setTranslations] = useState(
    new Map<string, PdfTranslationState>(),
  );
  const translatorRef = useRef<PdfTranslationClient>();
  const requestedRef = useRef(new Set<string>());
  const settingsRef = useRef<TranslationSettings>();
  const loadSequence = useRef(0);

  useEffect(() => {
    let active = true;
    const unsubscribe = onConfigChange((next) => {
      if (!active) return;
      setConfig(next);
      applyUiTheme((next as { uiTheme?: UiTheme }).uiTheme);
      setTheme(readPdfConfig(next).theme);
    });
    void loadConfig()
      .then((next) => {
        if (!active) return;
        const pdf = readPdfConfig(next);
        setConfig(next);
        applyUiTheme((next as { uiTheme?: UiTheme }).uiTheme);
        setService(next.service);
        setTarget(next.targetLanguage);
        setMode(pdf.mode);
        setTheme(pdf.theme);
      })
      .catch((cause: unknown) => {
        if (active) setStatus({ kind: "error", text: errorMessage(cause) });
      });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  if (config) {
    setUiLocaleOverride(config.uiLanguage);
  }
  const locale = currentPdfLocale();
  if (typeof globalThis.document !== "undefined") {
    globalThis.document.title = pdfT("title", {}, locale);
    globalThis.document.documentElement.lang = locale;
  }

  const uiTheme = (config as { uiTheme?: UiTheme } | undefined)?.uiTheme;
  useEffect(() => {
    applyUiTheme(uiTheme);
  }, [uiTheme]);

  useEffect(() => {
    if (!config) return;
    settingsRef.current = { config, service, target };
  }, [config, service, target]);

  const configLoaded = Boolean(config);
  const sourceLanguage = config?.sourceLanguage;
  const promptPreset = config?.promptPreset;
  useEffect(() => {
    if (!configLoaded || !settingsRef.current) return;
    translatorRef.current?.dispose();
    requestedRef.current.clear();
    setTranslations(new Map());
    const client = new PdfTranslationClient((results) => {
      setTranslations((current) => {
        const next = new Map(current);
        for (const result of results) {
          next.set(result.id, {
            text: result.text,
            error: result.error?.message,
            loading: false,
          });
        }
        return next;
      });
    });
    translatorRef.current = client;
    for (const paragraphs of pageParagraphsRef.current.values()) {
      requestTranslations(
        client,
        paragraphs,
        settingsRef.current,
        requestedRef.current,
        setTranslations,
      );
    }
    return () => {
      if (translatorRef.current === client) translatorRef.current = undefined;
      client.dispose();
    };
  }, [configLoaded, documentId, promptPreset, service, sourceLanguage, target]);

  useEffect(() => {
    const sourceUrl = pdfUrlFromLocation(window.location);
    if (!sourceUrl) return;
    setStatus({ kind: "info", text: pdfT("loading") });
    void fetchPdfFile(sourceUrl)
      .then((bytes) => openPdf(bytes, filenameFromUrl(sourceUrl)))
      .catch((cause: unknown) => {
        setStatus({
          kind: "error",
          text: pdfT("loadFailed", { message: errorMessage(cause) }),
        });
      });
  }, []);

  useEffect(
    () => () => {
      translatorRef.current?.dispose();
      void loadingTaskRef.current?.destroy();
    },
    [],
  );

  const openPdf = useCallback(async (bytes: Uint8Array, name: string) => {
    const sequence = ++loadSequence.current;
    setStatus({ kind: "info", text: pdfT("loading") });
    setEager(false);
    setCurrentPage(1);
    setPageParagraphs(new Map());
    pageParagraphsRef.current = new Map();
    pageObstaclesRef.current = new Map();
    setTranslations(new Map());
    requestedRef.current.clear();
    translatorRef.current?.cancelAll();
    try {
      await loadingTaskRef.current?.destroy();
      const loadingTask = getDocument({ data: bytes.slice() });
      loadingTaskRef.current = loadingTask;
      const nextDocument = await loadingTask.promise;
      if (sequence !== loadSequence.current) {
        await loadingTask.destroy();
        return;
      }
      documentRef.current = nextDocument;
      setDocument(nextDocument);
      setOriginalBytes(bytes.slice());
      setFilename(name.toLowerCase().endsWith(".pdf") ? name : `${name}.pdf`);
      setDocumentId((value) => value + 1);
      setStatus(undefined);

      // Fit initial zoom to the active display mode and seed placeholders from page 1 dimensions.
      if (typeof window !== "undefined") {
        try {
          const firstPage = await nextDocument.getPage(1);
          const unitVp = firstPage.getViewport({ scale: 1 });
          const baseWidth = unitVp.width;
          if (baseWidth > 0 && unitVp.height > 0) {
            basePageWidthRef.current = baseWidth;
            setDefaultPageSize({ width: baseWidth, height: unitVp.height });
            if (!manualZoomRef.current) {
              setZoom(computeAutoZoom(baseWidth, window.innerWidth, modeRef.current));
            }
          }
        } catch {
          // Keep current zoom if page 1 sizing fails.
        }
      }
    } catch (cause) {
      if (sequence !== loadSequence.current) return;
      setDocument(undefined);
      setStatus({
        kind: "error",
        text: pdfT("loadFailed", { message: errorMessage(cause) }),
      });
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const handleResize = (): void => {
      if (manualZoomRef.current || !basePageWidthRef.current) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (!manualZoomRef.current && basePageWidthRef.current) {
          setZoom(
            computeAutoZoom(
              basePageWidthRef.current,
              window.innerWidth,
              modeRef.current,
            ),
          );
        }
      }, 120);
    };
    window.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
      if (timer) clearTimeout(timer);
    };
  }, []);

  const onPageReady = useCallback(
    (
      pageNumber: number,
      paragraphs: PositionedPdfParagraph[],
      obstacles: PdfBoundingBox[],
    ) => {
      pageParagraphsRef.current = new Map(pageParagraphsRef.current).set(
        pageNumber,
        paragraphs,
      );
      pageObstaclesRef.current = new Map(pageObstaclesRef.current).set(
        pageNumber,
        obstacles,
      );
      setPageParagraphs(pageParagraphsRef.current);
      const settings = settingsRef.current;
      const client = translatorRef.current;
      if (client && settings) {
        requestTranslations(
          client,
          paragraphs,
          settings,
          requestedRef.current,
          setTranslations,
        );
      }
    },
    [],
  );

  const onVisible = useCallback((pageNumber: number) => {
    setCurrentPage(pageNumber);
  }, []);

  const serviceOptions = useMemo(() => {
    if (!config) return [];
    return getSelectableServiceEntries(config.services, [
      service,
      config.service,
    ]).map(([id, svc]) => ({
      id,
      label: svc.name || pdfServiceName(id, locale),
    }));
  }, [config, locale, service]);

  const totalParagraphs = Array.from(pageParagraphs.values()).reduce(
    (count, paragraphs) => count + paragraphs.length,
    0,
  );
  const translatedParagraphs = Array.from(translations.values()).filter(
    ({ text }) => Boolean(text),
  ).length;

  const selectFile = async (file: File): Promise<void> => {
    if (!isPdfFile(file)) return;
    try {
      await openPdf(await readPdfFile(file), file.name);
    } catch (cause) {
      setStatus({
        kind: "error",
        text: pdfT("loadFailed", { message: errorMessage(cause) }),
      });
    }
  };

  const openOnlineUrl = (event: Event): void => {
    event.preventDefault();
    const trimmedUrl = urlInput.trim();
    const normalized = /^https?:\/\/\S+/iu.test(trimmedUrl)
      ? normalizePdfUrl(trimmedUrl)
      : undefined;
    if (!normalized) {
      setStatus({ kind: "error", text: pdfT("invalidUrl") });
      return;
    }
    setOpeningUrl(true);
    setStatus({ kind: "info", text: pdfT("loading") });
    void fetchPdfFile(normalized)
      .then((bytes) => openPdf(bytes, filenameFromUrl(normalized)))
      .catch((cause: unknown) => {
        setStatus({
          kind: "error",
          text: pdfT("loadFailed", { message: errorMessage(cause) }),
        });
      })
      .finally(() => {
        setOpeningUrl(false);
      });
  };

  const translateAll = (): void => {
    setEager(true);
    const client = translatorRef.current;
    const settings = settingsRef.current;
    if (!client || !settings) return;
    for (const paragraphs of pageParagraphs.values()) {
      requestTranslations(
        client,
        paragraphs,
        settings,
        requestedRef.current,
        setTranslations,
      );
    }
  };

  const download = async (): Promise<void> => {
    if (!document || !originalBytes) return;
    setEager(true);
    const allParagraphs = Array.from(pageParagraphs.values()).flat();
    // Pass all paragraphs (even untranslated ones) so export collision avoidance preserves their space.
    const exportEntries = allParagraphs.map((paragraph) => ({
      ...paragraph,
      translation: translations.get(paragraph.id)?.text ?? "",
    }));
    const hasAnyTranslated = exportEntries.some(
      (entry) => entry.translation.trim().length > 0,
    );
    if (!hasAnyTranslated) {
      translateAll();
      setStatus({ kind: "info", text: pdfT("exportWait") });
      return;
    }

    const isTranslationOnly = mode === "translation";
    setStatus({
      kind: "info",
      text: pdfT(isTranslationOnly ? "exportingTranslated" : "exporting"),
    });
    try {
      const { downloadPdf, exportBilingualPdf } = await import("./export");
      const bytes = await exportBilingualPdf(
        originalBytes,
        exportEntries,
        undefined,
        { mode, fontScale, obstaclesByPage: pageObstaclesRef.current },
      );
      downloadPdf(bytes, bilingualFilename(filename, mode));
      setStatus({
        kind: "success",
        text: pdfT(isTranslationOnly ? "exportReadyTranslated" : "exportReady"),
      });
    } catch (cause) {
      setStatus({
        kind: "error",
        text: pdfT(
          isTranslationOnly ? "exportFailedTranslated" : "exportFailed",
          { message: errorMessage(cause) },
        ),
      });
    }
  };

  const goToPage = (page: number): void => {
    if (!document || !Number.isFinite(page) || page < 1) return;
    const next = Math.min(document.numPages, Math.max(1, Math.round(page)));
    setCurrentPage(next);
    const element = documentRef.current
      ? globalThis.document.getElementById(`pdf-page-${next}`)
      : undefined;
    element?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const showStatusBanner = Boolean(status || document);

  return (
    <main
      class={`pdf-reader${dragging ? " pdf-reader-dragging" : ""}`}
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
        if (file) void selectFile(file);
      }}
    >
      <header class="pdf-toolbar">
        <div class="pdf-toolbar-left">
          <div class="pdf-brand">
            <img
              src="../../icons/icon-32.png"
              alt=""
              width="22"
              height="22"
              class="pdf-brand-icon"
            />
            <h1>{pdfT("title")}</h1>
          </div>
          <label class="pdf-file-button" htmlFor="pdf-open-file">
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
              <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
            </svg>
            <span>{pdfT("openFile")}</span>
            <input
              id="pdf-open-file"
              name="pdfFile"
              type="file"
              aria-label={pdfT("openFile")}
              accept="application/pdf,.pdf"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                if (file) void selectFile(file);
                event.currentTarget.value = "";
              }}
            />
          </label>
        </div>

        <div class="pdf-toolbar-center">
          <div class="pdf-pill-group pdf-page-pill">
            <button
              type="button"
              class="pdf-pill-btn"
              aria-label={pdfT("previousPage")}
              disabled={!document || currentPage <= 1}
              onClick={() => goToPage(currentPage - 1)}
            >
              ‹
            </button>
            <input
              id="pdf-page-number"
              name="pageNumber"
              class="pdf-page-input"
              type="number"
              min="1"
              max={document?.numPages ?? 1}
              aria-label={pdfT("page")}
              value={currentPage}
              disabled={!document}
              onChange={(event) => {
                const raw = event.currentTarget.value.trim();
                if (!raw) return;
                const parsed = Number(raw);
                if (Number.isFinite(parsed)) goToPage(parsed);
              }}
            />
            <span class="pdf-page-total">/ {document?.numPages ?? 0}</span>
            <button
              type="button"
              class="pdf-pill-btn"
              aria-label={pdfT("nextPage")}
              disabled={!document || currentPage >= document.numPages}
              onClick={() => goToPage(currentPage + 1)}
            >
              ›
            </button>
          </div>

          <div class="pdf-pill-group pdf-zoom-pill">
            <button
              type="button"
              class="pdf-pill-btn"
              aria-label={pdfT("zoomOut")}
              disabled={!document || zoom <= 0.2}
              onClick={() => {
                manualZoomRef.current = true;
                setZoom((value) =>
                  Math.max(0.2, Math.round((value - 0.1) * 100) / 100),
                );
              }}
            >
              −
            </button>
            <span class="pdf-zoom-value">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              class="pdf-pill-btn"
              aria-label={pdfT("zoomIn")}
              disabled={!document || zoom >= 2.5}
              onClick={() => {
                manualZoomRef.current = true;
                setZoom((value) =>
                  Math.min(2.5, Math.round((value + 0.1) * 100) / 100),
                );
              }}
            >
              +
            </button>
          </div>

          <div class="pdf-pill-group pdf-font-pill">
            <button
              type="button"
              class="pdf-pill-btn pdf-font-btn"
              aria-label={pdfT("fontSmaller")}
              title={pdfT("fontSmaller")}
              disabled={!document || fontScale <= 0.8}
              onClick={() =>
                setFontScale((value) =>
                  Math.max(0.8, Math.round((value - 0.1) * 100) / 100),
                )
              }
            >
              A−
            </button>
            <span class="pdf-zoom-value">{Math.round(fontScale * 100)}%</span>
            <button
              type="button"
              class="pdf-pill-btn pdf-font-btn"
              aria-label={pdfT("fontLarger")}
              title={pdfT("fontLarger")}
              disabled={!document || fontScale >= 1.4}
              onClick={() =>
                setFontScale((value) =>
                  Math.min(1.4, Math.round((value + 0.1) * 100) / 100),
                )
              }
            >
              A+
            </button>
          </div>

          <div
            class="pdf-segmented"
            role="group"
            aria-label={sharedLabel("popup.mode", locale)}
          >
            {(["dual", "translation"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={mode === value}
                onClick={() => setMode(value)}
              >
                {sharedLabel(
                  value === "dual" ? "mode.dual" : "mode.translation",
                  locale,
                )}
              </button>
            ))}
          </div>
        </div>

        <div class="pdf-toolbar-right">
          <select
            id="pdf-service"
            name="service"
            class="pdf-select"
            aria-label={pdfT("service")}
            title={pdfT("service")}
            value={service}
            onChange={(event) => setService(event.currentTarget.value)}
          >
            {serviceOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
          <select
            id="pdf-target-language"
            name="targetLanguage"
            class="pdf-select pdf-select-lang"
            aria-label={pdfT("targetLanguage")}
            title={pdfT("targetLanguage")}
            value={target}
            onChange={(event) =>
              setTarget(event.currentTarget.value as LangCode)
            }
          >
            {LANGUAGE_CODES.filter((code) => code !== "auto").map((code) => (
              <option key={code} value={code}>
                {pdfLanguageName(code, locale)}
              </option>
            ))}
          </select>
          <button
            type="button"
            class="pdf-btn-primary"
            disabled={!document}
            onClick={translateAll}
          >
            {pdfT("translateAll")}
          </button>
          <button
            type="button"
            class="pdf-btn-secondary"
            disabled={!document}
            onClick={() => void download()}
          >
            {pdfT(mode === "translation" ? "downloadTranslated" : "download")}
          </button>
        </div>
      </header>

      {showStatusBanner && (
        <div
          class={`pdf-progress${status ? ` pdf-progress-${status.kind}` : ""}`}
          role="status"
        >
          {status?.text ??
            (document
              ? pdfT("progress", {
                  loaded: pageParagraphs.size,
                  pages: document.numPages,
                  translated: translatedParagraphs,
                  paragraphs: totalParagraphs,
                })
              : "")}
        </div>
      )}

      <div
        class={`pdf-viewport${!document ? " pdf-viewport-empty" : ""}${showStatusBanner ? " pdf-viewport-with-status" : ""}`}
      >
        {document ? (
          Array.from({ length: document.numPages }, (_, index) => (
            <PdfPageView
              key={`${documentId}-${index + 1}`}
              document={document}
              documentId={documentId}
              pageNumber={index + 1}
              defaultSize={defaultPageSize}
              zoom={zoom}
              fontScale={fontScale}
              fontFamily={sanitizePdfFontFamily(config?.font)}
              eager={eager}
              mode={mode}
              theme={theme}
              translations={translations}
              onReady={onPageReady}
              onVisible={onVisible}
            />
          ))
        ) : (
          <section class="pdf-onboarding-card">
            <label class="pdf-empty-drop" htmlFor="pdf-drop-file">
              <span class="pdf-empty-icon-badge" aria-hidden="true">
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
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <polyline points="14 2 14 8 20 8" />
                  <path d="M9 15h6" />
                  <path d="M9 11h3" />
                </svg>
              </span>
              <h2 class="pdf-empty-title">{pdfT("emptyTitle")}</h2>
              <p class="pdf-empty-subtitle">{pdfT("emptySubtitle")}</p>
              <span class="pdf-empty-cta">
                {dragging ? pdfT("dragActive") : pdfT("chooseLocal")}
              </span>
              <span class="pdf-empty-hint">{pdfT("dropFile")}</span>
              <input
                id="pdf-drop-file"
                name="pdfDropFile"
                type="file"
                accept="application/pdf,.pdf"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  if (file) void selectFile(file);
                  event.currentTarget.value = "";
                }}
              />
            </label>

            <div class="pdf-divider">
              <span>{pdfT("orOpenUrl")}</span>
            </div>

            <form
              class="pdf-url-form"
              noValidate
              onSubmit={openOnlineUrl}
            >
              <input
                id="pdf-url-input"
                name="pdfUrl"
                type="url"
                aria-label={pdfT("orOpenUrl")}
                placeholder={pdfT("urlPlaceholder")}
                value={urlInput}
                onInput={(event) => setUrlInput(event.currentTarget.value)}
              />
              <button
                type="submit"
                class="pdf-url-submit"
                disabled={openingUrl}
              >
                {pdfT("openUrl")}
              </button>
            </form>
          </section>
        )}
      </div>
    </main>
  );
}

export function initPdfReader(root = document.getElementById("app")): void {
  if (root) render(<PdfReader />, root);
}

export const init = initPdfReader;

initPdfReader();

function requestTranslations(
  client: PdfTranslationClient,
  paragraphs: PositionedPdfParagraph[],
  settings: TranslationSettings,
  requested: Set<string>,
  setTranslations: (
    value: (
      current: Map<string, PdfTranslationState>,
    ) => Map<string, PdfTranslationState>,
  ) => void,
): void {
  const pending = paragraphs.filter(({ id }) => !requested.has(id));
  if (!pending.length) return;
  for (const paragraph of pending) requested.add(paragraph.id);
  setTranslations((current) => {
    const next = new Map(current);
    for (const paragraph of pending) {
      next.set(paragraph.id, { loading: true });
    }
    return next;
  });
  client.translate({
    paragraphs: pending.map(({ id, text }) => ({
      id,
      text,
      priority: "viewport",
    })),
    from: settings.config.sourceLanguage,
    to: settings.target,
    service: settings.service,
    glossary: settings.config.glossaries,
    context: { title: globalThis.document.title },
    promptPreset: resolvePromptPreset(settings.config.promptPreset),
  });
}

function filenameFromUrl(value: string): string {
  const pathname = new URL(value).pathname;
  return decodeURIComponent(
    pathname.split("/").filter(Boolean).at(-1) ?? "document.pdf",
  );
}

function bilingualFilename(value: string, mode: TranslationMode = "dual"): string {
  const suffix = mode === "translation" ? ".translated.pdf" : ".bilingual.pdf";
  return value.replace(/\.pdf$/iu, "") + suffix;
}

function computeAutoZoom(
  baseWidth: number,
  viewportWidth: number,
  activeMode: TranslationMode,
): number {
  const horizontalMargin = viewportWidth <= 680 ? 16 : 72;
  const available = Math.max(240, viewportWidth - horizontalMargin);
  const isDualDesktop = activeMode === "dual" && viewportWidth > 980;
  const targetWidth = isDualDesktop ? baseWidth * 2 + 18 : baseWidth;
  const fitted = Math.min(1, available / targetWidth);
  return Math.max(0.2, Math.floor(fitted * 20) / 20);
}

function sanitizePdfFontFamily(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[;{}\r\n\\]/gu, "").trim();
  return cleaned || undefined;
}

function errorMessage(value: unknown): string {
  return value instanceof Error ? value.message : String(value);
}
