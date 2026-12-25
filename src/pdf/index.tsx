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
import browser from "webextension-polyfill";

import { loadConfig, onConfigChange } from "../shared/config";
import {
  computeBytesSha256,
  deleteDocumentHistory,
  getEffectiveBlockText,
  isBlockEdited,
  listRecentDocumentSessions,
  loadDocumentBinary,
  loadDocumentSession,
  matchBlockRecord,
  mergeMachineBlocks,
  saveDocumentBinary,
  saveDocumentSession,
  setUserEditedBlock,
  type DocumentSessionSummary,
  type IncomingMachineBlock,
  type PersistResult,
  type SessionBlockRecord,
} from "../shared/document-session";
import { LANGUAGE_CODES } from "../shared/lang";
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
import {
  loadPdfOutline,
  type PdfOutlineDocumentLike,
  type PdfOutlineNode,
} from "./outline";
import { extractPdfPage1x, PdfPageView } from "./page";
import { PdfTranslationClient } from "./translation";
import type {
  PdfBoundingBox,
  PdfExportReport,
  PdfTranslationState,
  PositionedPdfParagraph,
} from "./types";
import { normalizePdfUrl, pdfUrlFromLocation } from "./url";
import "../content/render/themes.css";
import "./styles.css";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const VIEWPORT_SETTLE_DEBOUNCE_MS = 300;
const SESSION_PREF_SAVE_DEBOUNCE_MS = 400;
const CANCEL_JUMP_PAGE_THRESHOLD = 5;
const INSTANT_SCROLL_PAGE_THRESHOLD = 4;

interface ReaderStatus {
  kind: "info" | "warning" | "error" | "success";
  text: string;
}

interface TranslationSettings {
  config: Config;
  service: string;
  target: LangCode;
}

interface ActiveParagraphEdit {
  paragraph: PositionedPdfParagraph;
  draft: string;
  targetLanguage: LangCode;
  docHash: string;
}

export function PdfReader(): preact.JSX.Element {
  const [config, setConfig] = useState<Config>();
  const configRef = useRef<Config>();
  configRef.current = config;

  const [document, setDocument] = useState<PDFDocumentProxy>();
  const documentRef = useRef<PDFDocumentProxy>();
  const loadingTaskRef = useRef<PDFDocumentLoadingTask>();
  const [documentId, setDocumentId] = useState(0);
  const [originalBytes, setOriginalBytes] = useState<Uint8Array>();
  const [filename, setFilename] = useState("document.pdf");
  const filenameRef = useRef(filename);
  filenameRef.current = filename;

  const [docTitle, setDocTitle] = useState("");
  const docTitleRef = useRef("");
  const [docHash, setDocHash] = useState("");
  const docHashRef = useRef("");
  const sourceUrlRef = useRef<string | undefined>();

  const [service, setService] = useState("google");
  const serviceRef = useRef(service);
  serviceRef.current = service;
  const serviceOverriddenRef = useRef(false);

  const [target, setTarget] = useState<LangCode>("zh-CN");
  const targetRef = useRef<LangCode>(target);
  targetRef.current = target;
  const targetOverriddenRef = useRef(false);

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
  const fontScaleRef = useRef(fontScale);
  fontScaleRef.current = fontScale;

  const [currentPage, setCurrentPage] = useState(1);
  const currentPageRef = useRef(1);
  currentPageRef.current = currentPage;

  const [settledPage, setSettledPage] = useState(1);
  const settledPageRef = useRef(1);
  settledPageRef.current = settledPage;

  const [autoFollow, setAutoFollow] = useState(true);
  const autoFollowRef = useRef(true);
  autoFollowRef.current = autoFollow;

  const [eager, setEager] = useState(false);
  const eagerRef = useRef(false);
  eagerRef.current = eager;

  const [outline, setOutline] = useState<PdfOutlineNode[]>([]);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [scannedDismissed, setScannedDismissed] = useState(false);
  const [recentSessions, setRecentSessions] = useState<
    DocumentSessionSummary[]
  >([]);

  const [editingParagraph, setEditingParagraph] =
    useState<ActiveParagraphEdit>();
  const editTextareaRef = useRef<HTMLTextAreaElement>(null);

  const [hydratingSession, setHydratingSession] = useState(false);

  const [dragging, setDragging] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [openingUrl, setOpeningUrl] = useState(false);
  const [status, setStatus] = useState<ReaderStatus>();

  const [pageParagraphs, setPageParagraphs] = useState(
    new Map<number, PositionedPdfParagraph[]>(),
  );
  const pageParagraphsRef = useRef(pageParagraphs);
  const pageObstaclesRef = useRef(new Map<number, PdfBoundingBox[]>());
  const paragraphLookupRef = useRef(new Map<string, PositionedPdfParagraph>());

  const [translations, setTranslations] = useState(
    new Map<string, PdfTranslationState>(),
  );
  const translationsRef = useRef(translations);
  translationsRef.current = translations;

  const [editedIds, setEditedIds] = useState<Set<string>>(() => new Set());
  const editedIdsRef = useRef<Set<string>>(new Set());
  const sessionBlocksRef = useRef<Record<string, SessionBlockRecord>>({});

  const translatorRef = useRef<PdfTranslationClient>();
  const requestedRef = useRef(new Set<string>());
  const hydratingSessionRef = useRef(false);
  const settingsRef = useRef<TranslationSettings>();
  const loadSequence = useRef(0);
  const targetSwitchSeqRef = useRef(0);
  const serviceSwitchSeqRef = useRef(0);
  const hiddenFileInputRef = useRef<HTMLInputElement>(null);

  const updateHydratingSession = useCallback((value: boolean) => {
    hydratingSessionRef.current = value;
    setHydratingSession(value);
  }, []);

  const handlePersistResult = useCallback((result: PersistResult) => {
    if (!result.persisted && result.reason === "quota_exceeded") {
      setStatus({ kind: "warning", text: pdfT("storageQuotaWarning") });
    }
  }, []);

  const refreshRecentSessions = useCallback(async () => {
    try {
      const items = await listRecentDocumentSessions({
        docType: "pdf",
      });
      setRecentSessions(deduplicateRecentByDocHash(items).slice(0, 5));
    } catch {
      // Ignore IndexedDB unavailability in restricted environments.
    }
  }, []);

  useEffect(() => {
    void refreshRecentSessions();
  }, [refreshRecentSessions]);

  const ensureTranslator = useCallback((): PdfTranslationClient => {
    if (translatorRef.current) return translatorRef.current;
    const client = new PdfTranslationClient((results) => {
      const machineIncoming: IncomingMachineBlock[] = [];
      const activeService = serviceRef.current;

      setTranslations((current) => {
        const next = new Map(current);
        for (const result of results) {
          const hasValidText =
            result.text !== undefined && result.text.trim().length > 0;

          if (result.error && !hasValidText) {
            requestedRef.current.delete(result.id);
            // Never clobber a locked user-edited paragraph with a transient machine error.
            if (editedIdsRef.current.has(result.id)) continue;
            next.set(result.id, {
              error: result.error.message,
              loading: false,
            });
            continue;
          }

          if (!hasValidText) {
            requestedRef.current.delete(result.id);
            if (editedIdsRef.current.has(result.id)) continue;
            const prev = next.get(result.id);
            if (prev?.text && prev.text.trim().length > 0) {
              next.set(result.id, { ...prev, loading: false });
            } else {
              next.delete(result.id);
            }
            continue;
          }

          const validText = result.text!;
          const para = paragraphLookupRef.current.get(result.id);
          const anchorKey = para?.anchorKey ?? result.id;
          const textHash = para?.textHash ?? "";
          const scopeKey = para ? `p${para.pageNumber}` : undefined;
          machineIncoming.push({
            anchorKey,
            scopeKey,
            textHash,
            machineText: validText,
            serviceId: activeService,
          });

          if (editedIdsRef.current.has(result.id)) {
            const existingBlock = sessionBlocksRef.current[anchorKey];
            if (existingBlock?.editedText !== undefined) {
              next.set(result.id, {
                text: existingBlock.editedText,
                loading: false,
              });
              continue;
            }
          }

          next.set(result.id, {
            text: validText,
            loading: false,
          });
        }
        translationsRef.current = next;
        return next;
      });

      if (machineIncoming.length > 0) {
        sessionBlocksRef.current = mergeMachineBlocks(
          sessionBlocksRef.current,
          machineIncoming,
        );
        const activeHash = docHashRef.current;
        if (activeHash) {
          void saveDocumentSession({
            docType: "pdf",
            docHash: activeHash,
            targetLanguage: targetRef.current,
            fileName: filenameRef.current,
            sourceUrl: sourceUrlRef.current,
            currentPage: currentPageRef.current,
            viewMode: modeRef.current,
            fontScale: fontScaleRef.current,
            autoFollow: autoFollowRef.current,
            machineBlocks: machineIncoming,
          }).then(handlePersistResult);
        }
      }
    });
    translatorRef.current = client;
    return client;
  }, [handlePersistResult]);

  const schedulePageParagraphs = useCallback(
    (
      pageNumber: number,
      paragraphs: readonly PositionedPdfParagraph[],
      priority: "viewport" | "normal",
    ) => {
      if (hydratingSessionRef.current) return;
      const settings = settingsRef.current;
      if (!settings || !paragraphs.length) return;
      const pending = paragraphs.filter((paragraph) => {
        if (requestedRef.current.has(paragraph.id)) return false;
        if (editedIdsRef.current.has(paragraph.id)) return false;
        const existing = translationsRef.current.get(paragraph.id);
        if (existing?.text && existing.text.trim().length > 0) {
          requestedRef.current.add(paragraph.id);
          return false;
        }
        return true;
      });
      if (!pending.length) return;

      for (const paragraph of pending) {
        requestedRef.current.add(paragraph.id);
      }
      setTranslations((current) => {
        const next = new Map(current);
        for (const paragraph of pending) {
          next.set(paragraph.id, { loading: true });
        }
        translationsRef.current = next;
        return next;
      });

      const client = ensureTranslator();
      const contextTitle =
        docTitleRef.current ||
        filenameRef.current.replace(/\.pdf$/iu, "").trim() ||
        "document";
      client.translate({
        paragraphs: pending.map(({ id, text }) => ({
          id,
          text,
          priority,
        })),
        from: settings.config.sourceLanguage,
        to: settings.target,
        service: settings.service,
        glossary: settings.config.glossaries,
        context: { title: contextTitle },
        promptPreset: resolvePromptPreset(settings.config.promptPreset),
        pageNumber,
        priority,
      });
    },
    [ensureTranslator],
  );

  const scheduleActiveWindow = useCallback(() => {
    if (!settingsRef.current) return;
    const anchorPage = settledPageRef.current;
    if (eagerRef.current) {
      for (const [pageNumber, paragraphs] of pageParagraphsRef.current) {
        const priority = pageNumber === anchorPage ? "viewport" : "normal";
        schedulePageParagraphs(pageNumber, paragraphs, priority);
      }
      return;
    }
    if (!autoFollowRef.current) return;
    const liveCurrent = currentPageRef.current;
    const isUnsettled = liveCurrent !== anchorPage;
    const targetPages = [anchorPage, anchorPage + 1, anchorPage + 2];
    for (const pageNumber of targetPages) {
      if (
        isUnsettled &&
        (pageNumber < liveCurrent || pageNumber > liveCurrent + 2)
      ) {
        continue;
      }
      const paragraphs = pageParagraphsRef.current.get(pageNumber);
      if (!paragraphs?.length) continue;
      const priority = pageNumber === anchorPage ? "viewport" : "normal";
      schedulePageParagraphs(pageNumber, paragraphs, priority);
    }
  }, [schedulePageParagraphs]);

  const cancelOutsideWindow = useCallback((keepPages: ReadonlySet<number>) => {
    const cancelledIds =
      translatorRef.current?.cancelOutsidePages(keepPages) ?? [];
    if (!cancelledIds.length) return;
    for (const id of cancelledIds) {
      requestedRef.current.delete(id);
    }
    setTranslations((current) => {
      const next = new Map(current);
      for (const id of cancelledIds) {
        const existing = next.get(id);
        if (existing?.loading && !existing.text) {
          next.delete(id);
        }
      }
      translationsRef.current = next;
      return next;
    });
  }, []);

  if (config) {
    setUiLocaleOverride(config.uiLanguage);
  }
  const locale = currentPdfLocale();
  if (typeof globalThis.document !== "undefined") {
    const baseTitle = pdfT("title", {}, locale);
    globalThis.document.title =
      document && docTitle ? `${docTitle} — ${baseTitle}` : baseTitle;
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

  // Debounce rapid scrolling into `settledPage` (300ms) while keeping initial open at 0ms.
  useEffect(() => {
    if (!document) return;
    if (currentPage === settledPageRef.current) {
      if (config) scheduleActiveWindow();
      return;
    }
    const timer = setTimeout(() => {
      settledPageRef.current = currentPage;
      if (!eagerRef.current) {
        cancelOutsideWindow(
          new Set([currentPage, currentPage + 1, currentPage + 2]),
        );
      }
      setSettledPage(currentPage);
    }, VIEWPORT_SETTLE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [cancelOutsideWindow, config, currentPage, document, scheduleActiveWindow]);

  // Schedule translations whenever settledPage, autoFollow, eager, or config readiness changes.
  useEffect(() => {
    if (!config || !document) return;
    scheduleActiveWindow();
  }, [autoFollow, config, document, documentId, eager, scheduleActiveWindow, settledPage]);

  // Persist reading position and view preferences (debounced).
  useEffect(() => {
    if (!document || !docHash) return;
    const timer = setTimeout(() => {
      if (!docHashRef.current) return;
      void saveDocumentSession({
        docType: "pdf",
        docHash: docHashRef.current,
        targetLanguage: targetRef.current,
        fileName: filenameRef.current,
        sourceUrl: sourceUrlRef.current,
        currentPage,
        viewMode: mode,
        fontScale,
        autoFollow,
      }).then(handlePersistResult);
    }, SESSION_PREF_SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [autoFollow, currentPage, docHash, document, fontScale, handlePersistResult, mode]);

  const hydrateParagraphsFromSession = useCallback(
    (
      pageNumber: number,
      paragraphs: readonly PositionedPdfParagraph[],
    ): void => {
      const blocks = sessionBlocksRef.current;
      const hydratedEntries: Array<{
        id: string;
        text: string;
        edited: boolean;
      }> = [];

      for (const paragraph of paragraphs) {
        paragraphLookupRef.current.set(paragraph.id, paragraph);
        const anchorKey = paragraph.anchorKey ?? paragraph.id;
        const matched = matchParagraphBlockOnPage(
          blocks,
          paragraph,
          paragraphs,
        );
        if (!matched) continue;
        if (!blocks[anchorKey]) {
          blocks[anchorKey] = { ...matched, anchorKey };
        }
        const effective = getEffectiveBlockText(matched);
        if (effective !== undefined && effective.trim().length > 0) {
          hydratedEntries.push({
            id: paragraph.id,
            text: effective,
            edited: isBlockEdited(matched),
          });
        }
      }

      if (!hydratedEntries.length) return;

      const nextEdited = new Set(editedIdsRef.current);
      let editedChanged = false;
      for (const item of hydratedEntries) {
        requestedRef.current.add(item.id);
        if (item.edited && !nextEdited.has(item.id)) {
          nextEdited.add(item.id);
          editedChanged = true;
        }
      }
      if (editedChanged) {
        editedIdsRef.current = nextEdited;
        setEditedIds(nextEdited);
      }

      setTranslations((current) => {
        const next = new Map(current);
        for (const item of hydratedEntries) {
          next.set(item.id, { text: item.text, loading: false });
        }
        translationsRef.current = next;
        return next;
      });
    },
    [],
  );

  const goToPage = useCallback(
    (page: number, topRatio?: number | null): void => {
      const activeDoc = documentRef.current;
      if (!activeDoc || !Number.isFinite(page) || page < 1) return;
      const next = Math.min(activeDoc.numPages, Math.max(1, Math.round(page)));
      const jumpFromCurrent = Math.abs(next - currentPageRef.current);
      const jumpFromSettled = Math.abs(next - settledPageRef.current);

      if (
        !eagerRef.current &&
        (jumpFromCurrent > CANCEL_JUMP_PAGE_THRESHOLD ||
          jumpFromSettled > CANCEL_JUMP_PAGE_THRESHOLD)
      ) {
        cancelOutsideWindow(new Set([next, next + 1, next + 2]));
      }

      currentPageRef.current = next;
      setCurrentPage(next);

      const element = globalThis.document?.getElementById(`pdf-page-${next}`);
      if (!element || typeof element.scrollIntoView !== "function") return;
      const behavior: ScrollBehavior =
        jumpFromCurrent > INSTANT_SCROLL_PAGE_THRESHOLD
          ? ("instant" as ScrollBehavior)
          : "smooth";
      const hasTopOffset =
        typeof topRatio === "number" &&
        Number.isFinite(topRatio) &&
        topRatio > 0 &&
        topRatio <= 1;

      element.scrollIntoView({
        behavior: hasTopOffset ? ("instant" as ScrollBehavior) : behavior,
        block: "start",
      });

      if (
        hasTopOffset &&
        typeof window !== "undefined" &&
        typeof window.scrollBy === "function"
      ) {
        const singlePageEl =
          (element.querySelector(".pdf-page") as HTMLElement | null) ?? element;
        const pageHeight =
          singlePageEl.getBoundingClientRect().height ||
          Number.parseFloat(singlePageEl.style.height) ||
          0;
        if (pageHeight > 0) {
          window.scrollBy({
            top: pageHeight * topRatio,
            behavior,
          });
        }
      }
    },
    [cancelOutsideWindow],
  );

  const openPdf = useCallback(
    async (bytes: Uint8Array, name: string, sourceUrl?: string) => {
      const sequence = ++loadSequence.current;
      targetSwitchSeqRef.current += 1;
      updateHydratingSession(false);
      const normalizedName = name.toLowerCase().endsWith(".pdf")
        ? name
        : `${name}.pdf`;
      const cleanFilenameWithoutExt =
        normalizedName.replace(/\.pdf$/iu, "").trim() || "document";

      setStatus({ kind: "info", text: pdfT("loading") });
      setEager(false);
      eagerRef.current = false;
      setOutline([]);
      setOutlineOpen(false);
      setScannedDismissed(false);
      setEditingParagraph(undefined);
      setPageParagraphs(new Map());
      pageParagraphsRef.current = new Map();
      pageObstaclesRef.current = new Map();
      paragraphLookupRef.current = new Map();
      setTranslations(new Map());
      translationsRef.current = new Map();
      editedIdsRef.current = new Set();
      setEditedIds(new Set());
      sessionBlocksRef.current = {};
      requestedRef.current.clear();
      translatorRef.current?.cancelAll();

      try {
        await loadingTaskRef.current?.destroy();
        const hashPromise = computeBytesSha256(bytes).catch(() => "");
        const loadingTask = getDocument({ data: bytes.slice() });
        loadingTaskRef.current = loadingTask;

        const [nextDocument, computedHash] = await Promise.all([
          loadingTask.promise,
          hashPromise,
        ]);
        if (sequence !== loadSequence.current) {
          await loadingTask.destroy();
          return;
        }

        const meta =
          typeof nextDocument.getMetadata === "function"
            ? await nextDocument.getMetadata().catch(() => null)
            : null;
        const rawMetaTitle = (meta?.info as { Title?: unknown } | undefined)
          ?.Title;
        const resolvedDocTitle =
          (typeof rawMetaTitle === "string" && rawMetaTitle.trim()) ||
          cleanFilenameWithoutExt;

        let quotaWarning = false;
        let restoredSession = null;
        let serviceChangedDuringHydration = false;
        if (computedHash) {
          updateHydratingSession(true);
          const serviceSeqAtStart = serviceSwitchSeqRef.current;
          const hydrationTarget = targetRef.current;
          const [binaryRes, loadedSession] = await Promise.all([
            saveDocumentBinary({
              docHash: computedHash,
              docType: "pdf",
              fileName: normalizedName,
              mimeType: "application/pdf",
              bytes,
            }),
            loadDocumentSession("pdf", computedHash, hydrationTarget),
          ]);
          if (!binaryRes.persisted && binaryRes.reason === "quota_exceeded") {
            quotaWarning = true;
          }
          let loadedTarget = hydrationTarget;
          restoredSession = loadedSession;
          while (
            sequence === loadSequence.current &&
            targetRef.current !== loadedTarget
          ) {
            loadedTarget = targetRef.current;
            restoredSession = await loadDocumentSession(
              "pdf",
              computedHash,
              loadedTarget,
            ).catch(() => null);
          }
          serviceChangedDuringHydration =
            serviceSwitchSeqRef.current !== serviceSeqAtStart;
        }

        if (sequence !== loadSequence.current) {
          await loadingTask.destroy();
          return;
        }
        updateHydratingSession(false);

        docTitleRef.current = resolvedDocTitle;
        setDocTitle(resolvedDocTitle);
        docHashRef.current = computedHash;
        setDocHash(computedHash);
        sourceUrlRef.current = sourceUrl;
        filenameRef.current = normalizedName;
        setFilename(normalizedName);

        const rawRestoredBlocks = restoredSession?.blocks
          ? { ...restoredSession.blocks }
          : {};
        sessionBlocksRef.current = serviceChangedDuringHydration
          ? stripUneditedMachineBlocks(rawRestoredBlocks)
          : rawRestoredBlocks;

        let activeMode = modeRef.current;
        const restoredViewMode: string | undefined = restoredSession?.viewMode;
        if (restoredViewMode === "dual" || restoredViewMode === "translation") {
          activeMode = restoredViewMode;
          modeRef.current = activeMode;
          setMode(activeMode);
        }

        let activeFontScale = fontScaleRef.current;
        if (
          typeof restoredSession?.fontScale === "number" &&
          Number.isFinite(restoredSession.fontScale)
        ) {
          activeFontScale = Math.min(
            1.4,
            Math.max(0.8, restoredSession.fontScale),
          );
          fontScaleRef.current = activeFontScale;
          setFontScale(activeFontScale);
        }

        let activeAutoFollow = autoFollowRef.current;
        if (typeof restoredSession?.autoFollow === "boolean") {
          activeAutoFollow = restoredSession.autoFollow;
          autoFollowRef.current = activeAutoFollow;
          setAutoFollow(activeAutoFollow);
        }

        const initialPage =
          restoredSession?.currentPage && restoredSession.currentPage > 1
            ? Math.min(
                nextDocument.numPages,
                Math.max(1, Math.round(restoredSession.currentPage)),
              )
            : 1;
        currentPageRef.current = initialPage;
        setCurrentPage(initialPage);
        settledPageRef.current = initialPage;
        setSettledPage(initialPage);

        documentRef.current = nextDocument;
        setDocument(nextDocument);
        setOriginalBytes(bytes);
        setDocumentId((value) => value + 1);
        setStatus(
          quotaWarning
            ? { kind: "warning", text: pdfT("storageQuotaWarning") }
            : undefined,
        );

        if (computedHash) {
          void saveDocumentSession({
            docType: "pdf",
            docHash: computedHash,
            targetLanguage: targetRef.current,
            fileName: normalizedName,
            fileByteLength: bytes.byteLength,
            sourceUrl,
            currentPage: initialPage,
            viewMode: activeMode,
            fontScale: activeFontScale,
            autoFollow: activeAutoFollow,
          })
            .then((res) => {
              handlePersistResult(res);
              return refreshRecentSessions();
            })
            .catch(() => undefined);
        }

        void loadPdfOutline(
          nextDocument as unknown as PdfOutlineDocumentLike,
        )
          .then((nodes) => {
            if (sequence === loadSequence.current) {
              setOutline(nodes);
            }
          })
          .catch(() => undefined);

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
                setZoom(
                  computeAutoZoom(baseWidth, window.innerWidth, activeMode),
                );
              }
            }
          } catch {
            // Keep current zoom if page 1 sizing fails.
          }
        }

        if (initialPage > 1) {
          setTimeout(() => {
            if (sequence === loadSequence.current) {
              const targetEl = globalThis.document?.getElementById(
                `pdf-page-${initialPage}`,
              );
              targetEl?.scrollIntoView?.({
                behavior: "instant" as ScrollBehavior,
                block: "start",
              });
            }
          }, 0);
        }
      } catch (cause) {
        if (sequence !== loadSequence.current) return;
        updateHydratingSession(false);
        documentRef.current = undefined;
        setDocument(undefined);
        setDocTitle("");
        docTitleRef.current = "";
        setStatus({
          kind: "error",
          text: pdfT("loadFailed", { message: errorMessage(cause) }),
        });
      }
    },
    [handlePersistResult, refreshRecentSessions, updateHydratingSession],
  );

  useEffect(() => {
    const sourceUrl = pdfUrlFromLocation(window.location);
    if (!sourceUrl) return;
    setStatus({ kind: "info", text: pdfT("loading") });
    void fetchPdfFile(sourceUrl)
      .then((bytes) => openPdf(bytes, filenameFromUrl(sourceUrl), sourceUrl))
      .catch((cause: unknown) => {
        setStatus({
          kind: "error",
          text: pdfT("loadFailed", { message: errorMessage(cause) }),
        });
      });
  }, [openPdf]);

  useEffect(
    () => () => {
      translatorRef.current?.dispose();
      translatorRef.current = undefined;
      void loadingTaskRef.current?.destroy();
    },
    [],
  );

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

      hydrateParagraphsFromSession(pageNumber, paragraphs);

      const anchorPage = settledPageRef.current;
      const liveCurrent = currentPageRef.current;
      if (eagerRef.current) {
        const priority = pageNumber === anchorPage ? "viewport" : "normal";
        schedulePageParagraphs(pageNumber, paragraphs, priority);
      } else if (
        autoFollowRef.current &&
        pageNumber >= anchorPage &&
        pageNumber <= anchorPage + 2 &&
        (liveCurrent === anchorPage ||
          (pageNumber >= liveCurrent && pageNumber <= liveCurrent + 2))
      ) {
        const priority = pageNumber === anchorPage ? "viewport" : "normal";
        schedulePageParagraphs(pageNumber, paragraphs, priority);
      }
    },
    [hydrateParagraphsFromSession, schedulePageParagraphs],
  );

  const onVisible = useCallback(
    (pageNumber: number) => {
      const prevPage = currentPageRef.current;
      if (
        !eagerRef.current &&
        (Math.abs(pageNumber - prevPage) > CANCEL_JUMP_PAGE_THRESHOLD ||
          Math.abs(pageNumber - settledPageRef.current) >
            CANCEL_JUMP_PAGE_THRESHOLD)
      ) {
        cancelOutsideWindow(
          new Set([pageNumber, pageNumber + 1, pageNumber + 2]),
        );
      }
      currentPageRef.current = pageNumber;
      setCurrentPage(pageNumber);
    },
    [cancelOutsideWindow],
  );

  const handleServiceChange = useCallback(
    (nextService: string) => {
      serviceSwitchSeqRef.current += 1;
      serviceRef.current = nextService;
      setService(nextService);
      if (configRef.current) {
        settingsRef.current = {
          config: configRef.current,
          service: nextService,
          target: targetRef.current,
        };
      }
      translatorRef.current?.cancelAll();

      // Keep all user-edited blocks locked and strip stale machineText from unedited session blocks.
      sessionBlocksRef.current = stripUneditedMachineBlocks(
        sessionBlocksRef.current,
      );

      const lockedRequested = new Set<string>();
      const lockedTranslations = new Map<string, PdfTranslationState>();
      for (const id of editedIdsRef.current) {
        const existing = translationsRef.current.get(id);
        if (existing?.text) {
          lockedRequested.add(id);
          lockedTranslations.set(id, { text: existing.text, loading: false });
        }
      }
      requestedRef.current = lockedRequested;
      translationsRef.current = lockedTranslations;
      setTranslations(lockedTranslations);

      scheduleActiveWindow();
    },
    [scheduleActiveWindow],
  );

  const handleTargetChange = useCallback(
    async (nextTarget: LangCode) => {
      const switchSeq = ++targetSwitchSeqRef.current;
      const activeHash = docHashRef.current;
      setEditingParagraph(undefined);
      updateHydratingSession(Boolean(activeHash));
      targetRef.current = nextTarget;
      setTarget(nextTarget);
      if (configRef.current) {
        settingsRef.current = {
          config: configRef.current,
          service: serviceRef.current,
          target: nextTarget,
        };
      }
      translatorRef.current?.cancelAll();
      requestedRef.current.clear();
      editedIdsRef.current = new Set();
      setEditedIds(new Set());
      translationsRef.current = new Map();
      setTranslations(new Map());
      sessionBlocksRef.current = {};

      if (activeHash) {
        const serviceSeqAtStart = serviceSwitchSeqRef.current;
        const loaded = await loadDocumentSession(
          "pdf",
          activeHash,
          nextTarget,
        ).catch(() => null);
        if (switchSeq !== targetSwitchSeqRef.current) return;
        updateHydratingSession(false);
        const rawBlocks = loaded?.blocks ? { ...loaded.blocks } : {};
        sessionBlocksRef.current =
          serviceSwitchSeqRef.current !== serviceSeqAtStart
            ? stripUneditedMachineBlocks(rawBlocks)
            : rawBlocks;
        for (const [pageNumber, paragraphs] of pageParagraphsRef.current) {
          hydrateParagraphsFromSession(pageNumber, paragraphs);
        }
      } else {
        updateHydratingSession(false);
      }
      if (switchSeq !== targetSwitchSeqRef.current) return;
      scheduleActiveWindow();
    },
    [hydrateParagraphsFromSession, scheduleActiveWindow, updateHydratingSession],
  );

  useEffect(() => {
    let active = true;
    const applyIncomingConfig = (
      next: Config,
      isInitialLoad: boolean,
    ): void => {
      const pdf = readPdfConfig(next);
      setConfig(next);
      configRef.current = next;
      applyUiTheme((next as { uiTheme?: UiTheme }).uiTheme);
      setTheme(pdf.theme);

      if (isInitialLoad && !documentRef.current && !docHashRef.current) {
        setMode(pdf.mode);
        modeRef.current = pdf.mode;
      }

      const nextService = serviceOverriddenRef.current
        ? serviceRef.current
        : next.service;
      const nextTarget = targetOverriddenRef.current
        ? targetRef.current
        : next.targetLanguage;

      const serviceChanged = nextService !== serviceRef.current;
      const targetChanged = nextTarget !== targetRef.current;
      const hasOpenDoc = Boolean(documentRef.current || docHashRef.current);

      settingsRef.current = {
        config: next,
        service: nextService,
        target: nextTarget,
      };

      if (hasOpenDoc) {
        if (targetChanged) {
          if (serviceChanged) {
            serviceSwitchSeqRef.current += 1;
            serviceRef.current = nextService;
            setService(nextService);
          }
          void handleTargetChange(nextTarget);
          return;
        }
        if (serviceChanged) {
          handleServiceChange(nextService);
          return;
        }
        if (isInitialLoad) {
          scheduleActiveWindow();
        }
        return;
      }

      if (serviceChanged) {
        if (!isInitialLoad) {
          serviceSwitchSeqRef.current += 1;
        }
        serviceRef.current = nextService;
        setService(nextService);
      }
      if (targetChanged) {
        targetRef.current = nextTarget;
        setTarget(nextTarget);
      }
      if (isInitialLoad) {
        scheduleActiveWindow();
      }
    };

    const unsubscribe = onConfigChange((next) => {
      if (!active) return;
      applyIncomingConfig(next, false);
    });
    void loadConfig()
      .then((next) => {
        if (!active) return;
        applyIncomingConfig(next, true);
      })
      .catch((cause: unknown) => {
        if (active) setStatus({ kind: "error", text: errorMessage(cause) });
      });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [handleServiceChange, handleTargetChange, scheduleActiveWindow]);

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

  const stats = useMemo(() => {
    let totalParagraphs = 0;
    let loadedChars = 0;
    let untranslatedLoadedChars = 0;
    let translatedCount = 0;
    let pendingCount = 0;

    for (const paragraphs of pageParagraphs.values()) {
      totalParagraphs += paragraphs.length;
      for (const paragraph of paragraphs) {
        loadedChars += paragraph.text.length;
        const state = translations.get(paragraph.id);
        if (state?.text && state.text.trim().length > 0) {
          translatedCount += 1;
        } else {
          untranslatedLoadedChars += paragraph.text.length;
          if (state?.loading) {
            pendingCount += 1;
          }
        }
      }
    }

    let estimatedRemainingChars = untranslatedLoadedChars;
    if (
      document &&
      pageParagraphs.size > 0 &&
      pageParagraphs.size < document.numPages
    ) {
      const avgCharsPerPage = loadedChars / pageParagraphs.size;
      const unvisitedPages = document.numPages - pageParagraphs.size;
      estimatedRemainingChars = Math.round(
        untranslatedLoadedChars + unvisitedPages * avgCharsPerPage,
      );
    }

    return {
      totalParagraphs,
      translatedParagraphs: translatedCount,
      pendingParagraphs: pendingCount,
      estimatedRemainingChars,
    };
  }, [document, pageParagraphs, translations]);

  const isScannedPdfDetected = Boolean(
    document &&
      !scannedDismissed &&
      document.numPages > 0 &&
      pageParagraphs.size >= Math.min(3, document.numPages) &&
      stats.totalParagraphs === 0,
  );

  const openScannedStudio = useCallback(() => {
    const studioUrl =
      browser.runtime?.getURL?.("src/manga-studio/index.html") ??
      "../manga-studio/index.html";
    window.open(studioUrl, "_blank", "noopener,noreferrer");
  }, []);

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
      .then((bytes) =>
        openPdf(bytes, filenameFromUrl(normalized), normalized),
      )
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

  const handleOpenRecent = useCallback(
    async (item: DocumentSessionSummary) => {
      if (
        item.targetLanguage &&
        LANGUAGE_CODES.includes(item.targetLanguage as LangCode) &&
        item.targetLanguage !== "auto" &&
        item.targetLanguage !== targetRef.current
      ) {
        const nextLang = item.targetLanguage as LangCode;
        targetOverriddenRef.current = true;
        targetRef.current = nextLang;
        setTarget(nextLang);
        if (configRef.current) {
          settingsRef.current = {
            config: configRef.current,
            service: serviceRef.current,
            target: nextLang,
          };
        }
      }

      if (item.hasStoredBinary) {
        const stored = await loadDocumentBinary(item.docHash).catch(
          () => null,
        );
        if (stored?.bytes) {
          await openPdf(
            stored.bytes,
            stored.fileName || item.fileName,
            item.sourceUrl,
          );
          return;
        }
      }

      setStatus({
        kind: "info",
        text: pdfT("recentNeedReselect", { name: item.fileName }),
      });
      hiddenFileInputRef.current?.click();
    },
    [openPdf],
  );

  const handleDeleteRecent = useCallback(
    async (event: Event, item: DocumentSessionSummary) => {
      event.stopPropagation();
      event.preventDefault();
      if (
        typeof window !== "undefined" &&
        typeof window.confirm === "function" &&
        !window.confirm(
          pdfT("recentDeleteConfirm", { name: item.fileName }),
        )
      ) {
        return;
      }
      try {
        await deleteDocumentHistory(item.docHash);
        await refreshRecentSessions();
      } catch (cause) {
        setStatus({
          kind: "error",
          text: pdfT("recentDeleteFailed", { message: errorMessage(cause) }),
        });
      }
    },
    [refreshRecentSessions],
  );

  const toggleAutoFollow = useCallback(() => {
    const next = !autoFollowRef.current;
    autoFollowRef.current = next;
    setAutoFollow(next);

    if (!next) {
      if (eagerRef.current) {
        eagerRef.current = false;
        setEager(false);
      }
      translatorRef.current?.cancelAll();
      const updated = new Map(translationsRef.current);
      for (const [id, state] of updated) {
        if (state.loading && !state.text) {
          updated.delete(id);
          requestedRef.current.delete(id);
        }
      }
      translationsRef.current = updated;
      setTranslations(updated);
    }
  }, []);

  const translateAll = (): void => {
    eagerRef.current = true;
    setEager(true);
    scheduleActiveWindow();
  };

  const download = async (): Promise<void> => {
    if (!document || !originalBytes) return;
    const activeDoc = document;
    const activeBytes = originalBytes;
    const activeFilename = filename;
    const activeMode = mode;
    const activeFontScale = fontScale;

    // Never trigger new translation API requests on download!
    const savedTranslatedPages = new Set<number>();
    for (const block of Object.values(sessionBlocksRef.current)) {
      if (!getEffectiveBlockText(block)?.trim()) continue;
      const scopeMatch =
        block.scopeKey?.match(/^p(\d+)$/u) ??
        block.anchorKey.match(/^p(\d+)#/u);
      if (scopeMatch) {
        const parsedPage = Number(scopeMatch[1]);
        if (
          Number.isInteger(parsedPage) &&
          parsedPage >= 1 &&
          parsedPage <= activeDoc.numPages
        ) {
          savedTranslatedPages.add(parsedPage);
        }
      }
    }

    const hasLiveTranslation = Array.from(
      translationsRef.current.values(),
    ).some((entry) => Boolean(entry.text?.trim()));
    if (!hasLiveTranslation && savedTranslatedPages.size === 0) {
      setStatus({ kind: "info", text: pdfT("exportNoTranslations") });
      return;
    }

    const isTranslationOnly = activeMode === "translation";
    setStatus({
      kind: "info",
      text: pdfT(isTranslationOnly ? "exportingTranslated" : "exporting"),
    });

    try {
      // Extract any unvisited pages with saved translations without clobbering concurrent onPageReady updates.
      const newlyExtractedParagraphs = new Map<
        number,
        PositionedPdfParagraph[]
      >();
      const newlyExtractedObstacles = new Map<number, PdfBoundingBox[]>();

      for (const savedPage of savedTranslatedPages) {
        if (!pageParagraphsRef.current.has(savedPage)) {
          const extracted = await extractPdfPage1x(activeDoc, savedPage);
          if (documentRef.current !== activeDoc) return;
          newlyExtractedParagraphs.set(savedPage, extracted.paragraphs);
          newlyExtractedObstacles.set(savedPage, extracted.obstacles);
          hydrateParagraphsFromSession(savedPage, extracted.paragraphs);
        }
      }

      let workingParagraphs = pageParagraphsRef.current;
      let workingObstacles = pageObstaclesRef.current;
      if (newlyExtractedParagraphs.size > 0) {
        const mergedParagraphs = new Map(pageParagraphsRef.current);
        const mergedObstacles = new Map(pageObstaclesRef.current);
        for (const [savedPage, paras] of newlyExtractedParagraphs) {
          if (!mergedParagraphs.has(savedPage)) {
            mergedParagraphs.set(savedPage, paras);
          }
          const obs = newlyExtractedObstacles.get(savedPage);
          if (obs && !mergedObstacles.has(savedPage)) {
            mergedObstacles.set(savedPage, obs);
          }
        }
        pageParagraphsRef.current = mergedParagraphs;
        pageObstaclesRef.current = mergedObstacles;
        setPageParagraphs(mergedParagraphs);
        workingParagraphs = mergedParagraphs;
        workingObstacles = mergedObstacles;
      }

      const sortedPageNumbers = Array.from(workingParagraphs.keys()).sort(
        (a, b) => a - b,
      );
      const allParagraphs = sortedPageNumbers.flatMap(
        (p) => workingParagraphs.get(p) ?? [],
      );

      // Pass all extracted paragraphs (including untranslated ones) for collision avoidance.
      const exportEntries = allParagraphs.map((paragraph) => {
        const liveText = translationsRef.current.get(paragraph.id)?.text;
        const pageSiblings = workingParagraphs.get(paragraph.pageNumber);
        const matched = matchParagraphBlockOnPage(
          sessionBlocksRef.current,
          paragraph,
          pageSiblings,
        );
        const resolved = liveText ?? getEffectiveBlockText(matched) ?? "";
        return {
          ...paragraph,
          translation: resolved,
        };
      });

      const hasAnyTranslated = exportEntries.some(
        (entry) => entry.translation.trim().length > 0,
      );
      if (!hasAnyTranslated) {
        setStatus({ kind: "info", text: pdfT("exportNoTranslations") });
        return;
      }

      const { downloadPdf, exportBilingualPdf } = await import("./export");
      if (documentRef.current !== activeDoc) return;

      let exportReport: PdfExportReport | undefined;
      const bytes = await exportBilingualPdf(
        activeBytes,
        exportEntries,
        undefined,
        {
          mode: activeMode,
          fontScale: activeFontScale,
          obstaclesByPage: workingObstacles,
          onReport: (report) => {
            exportReport = report;
          },
        },
      );
      if (documentRef.current !== activeDoc) return;

      downloadPdf(bytes, bilingualFilename(activeFilename, activeMode));

      if (
        exportReport &&
        (exportReport.skippedGlyphBlocks > 0 ||
          exportReport.failedPages.length > 0)
      ) {
        setStatus({
          kind: "warning",
          text: pdfT("exportWarningReport", {
            translated: exportReport.translatedBlocks,
            skipped: exportReport.skippedGlyphBlocks,
            failed: exportReport.failedPages.length,
          }),
        });
      } else {
        setStatus({
          kind: "success",
          text: pdfT(
            isTranslationOnly ? "exportReadyTranslated" : "exportReady",
          ),
        });
      }
    } catch (cause) {
      if (documentRef.current !== activeDoc) return;
      setStatus({
        kind: "error",
        text: pdfT(
          isTranslationOnly ? "exportFailedTranslated" : "exportFailed",
          { message: errorMessage(cause) },
        ),
      });
    }
  };

  const openInlineEditor = useCallback(
    (paragraph: PositionedPdfParagraph) => {
      const pageSiblings = pageParagraphsRef.current.get(paragraph.pageNumber);
      const matched = matchParagraphBlockOnPage(
        sessionBlocksRef.current,
        paragraph,
        pageSiblings,
      );
      const currentText =
        translationsRef.current.get(paragraph.id)?.text ??
        getEffectiveBlockText(matched) ??
        "";
      setEditingParagraph({
        paragraph,
        draft: currentText,
        targetLanguage: targetRef.current,
        docHash: docHashRef.current,
      });
      setTimeout(() => {
        editTextareaRef.current?.focus();
      }, 0);
    },
    [],
  );

  const closeInlineEditor = useCallback(() => {
    setEditingParagraph(undefined);
  }, []);

  const saveInlineEdit = useCallback(() => {
    if (!editingParagraph) return;
    if (
      editingParagraph.targetLanguage !== targetRef.current ||
      editingParagraph.docHash !== docHashRef.current
    ) {
      setEditingParagraph(undefined);
      return;
    }
    const nextText = editingParagraph.draft.trim();
    if (!nextText) return;

    const targetParagraph = editingParagraph.paragraph;
    const anchorKey = targetParagraph.anchorKey ?? targetParagraph.id;
    const textHash = targetParagraph.textHash ?? "";
    const scopeKey = `p${targetParagraph.pageNumber}`;
    const pageSiblings = pageParagraphsRef.current.get(
      targetParagraph.pageNumber,
    );
    const prevBlock = matchParagraphBlockOnPage(
      sessionBlocksRef.current,
      targetParagraph,
      pageSiblings,
    );
    const fallbackMachineText =
      prevBlock?.machineText ??
      (!editedIdsRef.current.has(targetParagraph.id)
        ? translationsRef.current.get(targetParagraph.id)?.text
        : undefined);

    const userEdit = {
      anchorKey,
      scopeKey,
      textHash,
      editedText: nextText,
      fallbackMachineText,
    };

    sessionBlocksRef.current = setUserEditedBlock(
      sessionBlocksRef.current,
      userEdit,
    );
    const nextEdited = new Set(editedIdsRef.current);
    nextEdited.add(targetParagraph.id);
    editedIdsRef.current = nextEdited;
    setEditedIds(nextEdited);
    requestedRef.current.add(targetParagraph.id);

    setTranslations((current) => {
      const next = new Map(current);
      next.set(targetParagraph.id, { text: nextText, loading: false });
      translationsRef.current = next;
      return next;
    });

    if (editingParagraph.docHash) {
      void saveDocumentSession({
        docType: "pdf",
        docHash: editingParagraph.docHash,
        targetLanguage: editingParagraph.targetLanguage,
        fileName: filenameRef.current,
        sourceUrl: sourceUrlRef.current,
        currentPage: currentPageRef.current,
        viewMode: modeRef.current,
        fontScale: fontScaleRef.current,
        autoFollow: autoFollowRef.current,
        userEdit,
      }).then(handlePersistResult);
    }

    closeInlineEditor();
  }, [closeInlineEditor, editingParagraph, handlePersistResult]);

  const resetInlineEdit = useCallback(() => {
    if (!editingParagraph) return;
    if (
      editingParagraph.targetLanguage !== targetRef.current ||
      editingParagraph.docHash !== docHashRef.current
    ) {
      setEditingParagraph(undefined);
      return;
    }
    const targetParagraph = editingParagraph.paragraph;
    const anchorKey = targetParagraph.anchorKey ?? targetParagraph.id;
    const textHash = targetParagraph.textHash ?? "";
    const scopeKey = `p${targetParagraph.pageNumber}`;

    const userEdit = {
      anchorKey,
      scopeKey,
      textHash,
      editedText: null,
    };
    sessionBlocksRef.current = setUserEditedBlock(
      sessionBlocksRef.current,
      userEdit,
    );

    const nextEdited = new Set(editedIdsRef.current);
    nextEdited.delete(targetParagraph.id);
    editedIdsRef.current = nextEdited;
    setEditedIds(nextEdited);

    const restoredMachine = sessionBlocksRef.current[anchorKey]?.machineText;
    setTranslations((current) => {
      const next = new Map(current);
      if (restoredMachine !== undefined) {
        next.set(targetParagraph.id, {
          text: restoredMachine,
          loading: false,
        });
      } else {
        next.delete(targetParagraph.id);
        requestedRef.current.delete(targetParagraph.id);
      }
      translationsRef.current = next;
      return next;
    });

    if (editingParagraph.docHash) {
      void saveDocumentSession({
        docType: "pdf",
        docHash: editingParagraph.docHash,
        targetLanguage: editingParagraph.targetLanguage,
        fileName: filenameRef.current,
        sourceUrl: sourceUrlRef.current,
        currentPage: currentPageRef.current,
        viewMode: modeRef.current,
        fontScale: fontScaleRef.current,
        autoFollow: autoFollowRef.current,
        userEdit,
      }).then(handlePersistResult);
    }

    closeInlineEditor();
    if (restoredMachine === undefined) {
      scheduleActiveWindow();
    }
  }, [
    closeInlineEditor,
    editingParagraph,
    handlePersistResult,
    scheduleActiveWindow,
  ]);

  const renderOutlineNodes = (
    nodes: readonly PdfOutlineNode[],
    depth = 0,
  ): preact.JSX.Element => (
    <ul
      class={`pdf-outline-list${depth > 0 ? " pdf-outline-sublist" : ""}`}
    >
      {nodes.map((node, idx) => {
        const isCurrent =
          node.pageNumber !== null && node.pageNumber === currentPage;
        return (
          <li key={`${depth}-${idx}-${node.title}`} class="pdf-outline-item">
            {node.pageNumber !== null ? (
              <button
                type="button"
                class={`pdf-outline-link${isCurrent ? " pdf-outline-link-active" : ""}${node.bold ? " pdf-outline-bold" : ""}${node.italic ? " pdf-outline-italic" : ""}`}
                onClick={() => {
                  goToPage(node.pageNumber!, node.topRatio);
                  if (
                    typeof window !== "undefined" &&
                    window.innerWidth <= 900
                  ) {
                    setOutlineOpen(false);
                  }
                }}
              >
                <span class="pdf-outline-title">
                  {node.title || `${pdfT("page")} ${node.pageNumber}`}
                </span>
                <span class="pdf-outline-page">{node.pageNumber}</span>
              </button>
            ) : node.externalUrl ? (
              <a
                class="pdf-outline-link pdf-outline-external"
                href={node.externalUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <span class="pdf-outline-title">
                  {node.title || node.externalUrl}
                </span>
                <span class="pdf-outline-page" aria-hidden="true">
                  ↗
                </span>
              </a>
            ) : (
              <span class="pdf-outline-label">{node.title}</span>
            )}
            {node.children.length > 0 &&
              renderOutlineNodes(node.children, depth + 1)}
          </li>
        );
      })}
    </ul>
  );

  const progressBannerText = useMemo(() => {
    if (!document) return "";
    let text = pdfT("progressDetailed", {
      loaded: pageParagraphs.size,
      pages: document.numPages,
      translated: stats.translatedParagraphs,
      paragraphs: stats.totalParagraphs,
    });
    if (stats.pendingParagraphs > 0) {
      text += pdfT("progressPendingPart", {
        pending: stats.pendingParagraphs,
      });
    }
    if (stats.estimatedRemainingChars > 0) {
      text += pdfT("progressRemainingCharsPart", {
        chars: stats.estimatedRemainingChars,
      });
    }
    return text;
  }, [
    document,
    locale,
    pageParagraphs.size,
    stats.estimatedRemainingChars,
    stats.pendingParagraphs,
    stats.totalParagraphs,
    stats.translatedParagraphs,
  ]);

  const showStatusBanner = Boolean(status || document);
  const editingIsEdited = Boolean(
    editingParagraph && editedIds.has(editingParagraph.paragraph.id),
  );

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
          {document && outline.length > 0 && (
            <button
              type="button"
              class="pdf-toc-toggle"
              aria-expanded={outlineOpen}
              aria-controls="pdf-outline-drawer"
              aria-label={pdfT("outlineToggle")}
              title={pdfT("outlineToggle")}
              onClick={() => setOutlineOpen((prev) => !prev)}
            >
              <span aria-hidden="true">☰</span>
              <span>{pdfT("outlineShort")}</span>
            </button>
          )}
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
              ref={hiddenFileInputRef}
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

          <button
            type="button"
            class="pdf-autofollow-btn"
            aria-pressed={autoFollow}
            title={pdfT("autoFollowTitle")}
            onClick={toggleAutoFollow}
          >
            <span class="pdf-autofollow-dot" aria-hidden="true" />
            <span>
              {pdfT(autoFollow ? "autoFollowOn" : "autoFollowOff")}
            </span>
          </button>
        </div>

        <div class="pdf-toolbar-right">
          <select
            id="pdf-service"
            name="service"
            class="pdf-select"
            aria-label={pdfT("service")}
            title={pdfT("service")}
            value={service}
            disabled={hydratingSession}
            onChange={(event) => {
              serviceOverriddenRef.current = true;
              handleServiceChange(event.currentTarget.value);
            }}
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
            disabled={hydratingSession}
            onChange={(event) => {
              targetOverriddenRef.current = true;
              void handleTargetChange(event.currentTarget.value as LangCode);
            }}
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
          {status?.text ?? progressBannerText}
        </div>
      )}

      {document && outlineOpen && outline.length > 0 && (
        <>
          <div
            class="pdf-outline-backdrop"
            onClick={() => setOutlineOpen(false)}
          />
          <aside
            id="pdf-outline-drawer"
            class="pdf-outline-drawer"
            aria-label={pdfT("outlineShort")}
          >
            <div class="pdf-outline-header">
              <strong>{pdfT("outlineShort")}</strong>
              <button
                type="button"
                class="pdf-outline-close"
                aria-label={pdfT("outlineClose")}
                onClick={() => setOutlineOpen(false)}
              >
                ×
              </button>
            </div>
            <nav class="pdf-outline-nav">{renderOutlineNodes(outline)}</nav>
          </aside>
        </>
      )}

      <div
        class={`pdf-viewport${!document ? " pdf-viewport-empty" : ""}${showStatusBanner ? " pdf-viewport-with-status" : ""}${document && outlineOpen && outline.length > 0 ? " pdf-viewport-with-outline" : ""}`}
      >
        {isScannedPdfDetected && (
          <div class="pdf-scanned-banner" role="region">
            <p class="pdf-scanned-banner-text">{pdfT("scannedBannerText")}</p>
            <div class="pdf-scanned-banner-actions">
              <button
                type="button"
                class="pdf-btn-primary pdf-scanned-studio-btn"
                onClick={openScannedStudio}
              >
                {pdfT("openScannedStudio")}
              </button>
              <button
                type="button"
                class="pdf-btn-secondary pdf-scanned-dismiss-btn"
                onClick={() => setScannedDismissed(true)}
              >
                {pdfT("dismissBanner")}
              </button>
            </div>
          </div>
        )}

        {document ? (
          Array.from({ length: document.numPages }, (_, index) => {
            const pageNumber = index + 1;
            const preloadForScanCheck =
              pageParagraphs.size < Math.min(3, document.numPages) &&
              pageNumber <= Math.min(3, document.numPages);
            const preloadExtract =
              eager ||
              preloadForScanCheck ||
              (autoFollow &&
                pageNumber >= currentPage &&
                pageNumber <= currentPage + 2);

            return (
              <PdfPageView
                key={`${documentId}-${pageNumber}`}
                document={document}
                documentId={documentId}
                pageNumber={pageNumber}
                defaultSize={defaultPageSize}
                zoom={zoom}
                fontScale={fontScale}
                fontFamily={sanitizePdfFontFamily(config?.font)}
                eager={eager}
                preloadExtract={preloadExtract}
                mode={mode}
                theme={theme}
                translations={translations}
                editedIds={editedIds}
                onReady={onPageReady}
                onVisible={onVisible}
                onJumpToPage={goToPage}
                onEditParagraph={openInlineEditor}
              />
            );
          })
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

            <form class="pdf-url-form" noValidate onSubmit={openOnlineUrl}>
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

            {recentSessions.length > 0 && (
              <div class="pdf-recent-section">
                <h3 class="pdf-recent-heading">{pdfT("recentTitle")}</h3>
                <ul class="pdf-recent-list">
                  {recentSessions.map((item) => (
                    <li key={item.docHash} class="pdf-recent-item">
                      <button
                        type="button"
                        class="pdf-recent-open"
                        onClick={() => void handleOpenRecent(item)}
                      >
                        <span class="pdf-recent-name">{item.fileName}</span>
                        <span class="pdf-recent-meta">
                          <span>
                            {pdfT("recentMeta", {
                              page: item.currentPage ?? 1,
                              translated: item.translatedCount,
                            })}
                          </span>
                          {item.editedCount > 0 && (
                            <span class="pdf-recent-badge">
                              {pdfT("recentEditedBadge", {
                                edited: item.editedCount,
                              })}
                            </span>
                          )}
                          {!item.hasStoredBinary && (
                            <span class="pdf-recent-badge pdf-recent-badge-muted">
                              {pdfT("recentReselectHint")}
                            </span>
                          )}
                        </span>
                      </button>
                      <button
                        type="button"
                        class="pdf-recent-delete"
                        aria-label={`${pdfT("recentDelete")}: ${item.fileName}`}
                        title={pdfT("recentDelete")}
                        onClick={(event) =>
                          void handleDeleteRecent(event, item)
                        }
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}
      </div>

      {editingParagraph && (
        <div
          class="pdf-edit-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeInlineEditor();
          }}
        >
          <div
            class="pdf-edit-modal"
            role="dialog"
            aria-modal="true"
            aria-label={pdfT("editModalTitle")}
          >
            <div class="pdf-edit-header">
              <strong>{pdfT("editModalTitle")}</strong>
              <button
                type="button"
                class="pdf-outline-close"
                aria-label={pdfT("editCancel")}
                onClick={closeInlineEditor}
              >
                ×
              </button>
            </div>
            <div class="pdf-edit-body">
              <span class="pdf-edit-label">{pdfT("editSourceLabel")}</span>
              <div class="pdf-edit-source">
                {editingParagraph.paragraph.text}
              </div>
              <label class="pdf-edit-label" htmlFor="pdf-edit-textarea">
                {pdfT("editTranslationLabel")}
              </label>
              <textarea
                ref={editTextareaRef}
                id="pdf-edit-textarea"
                class="pdf-edit-textarea"
                rows={4}
                value={editingParagraph.draft}
                onInput={(event) => {
                  const nextDraft = event.currentTarget.value;
                  setEditingParagraph((prev) =>
                    prev ? { ...prev, draft: nextDraft } : prev,
                  );
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    closeInlineEditor();
                  } else if (
                    event.key === "Enter" &&
                    (event.ctrlKey || event.metaKey)
                  ) {
                    event.preventDefault();
                    saveInlineEdit();
                  }
                }}
              />
            </div>
            <div class="pdf-edit-actions">
              <div class="pdf-edit-actions-left">
                {editingIsEdited && (
                  <button
                    type="button"
                    class="pdf-btn-secondary"
                    onClick={resetInlineEdit}
                  >
                    {pdfT("editResetMachine")}
                  </button>
                )}
              </div>
              <div class="pdf-edit-actions-right">
                <button
                  type="button"
                  class="pdf-btn-secondary"
                  onClick={closeInlineEditor}
                >
                  {pdfT("editCancel")}
                </button>
                <button
                  type="button"
                  class="pdf-btn-primary"
                  disabled={!editingParagraph.draft.trim()}
                  onClick={saveInlineEdit}
                >
                  {pdfT("editSave")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

export function initPdfReader(root = document.getElementById("app")): void {
  if (root) render(<PdfReader />, root);
}

export const init = initPdfReader;

initPdfReader();

function filenameFromUrl(value: string): string {
  const pathname = new URL(value).pathname;
  return decodeURIComponent(
    pathname.split("/").filter(Boolean).at(-1) ?? "document.pdf",
  );
}

function bilingualFilename(
  value: string,
  mode: TranslationMode = "dual",
): string {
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

function stripUneditedMachineBlocks(
  blocks: Readonly<Record<string, SessionBlockRecord>>,
): Record<string, SessionBlockRecord> {
  const out: Record<string, SessionBlockRecord> = {};
  for (const [key, record] of Object.entries(blocks)) {
    if (isBlockEdited(record)) {
      out[key] = {
        anchorKey: record.anchorKey,
        ...(record.scopeKey !== undefined
          ? { scopeKey: record.scopeKey }
          : {}),
        textHash: record.textHash,
        editedText: record.editedText,
        updatedAt: record.updatedAt,
      };
    }
  }
  return out;
}

function deduplicateRecentByDocHash(
  items: readonly DocumentSessionSummary[],
): DocumentSessionSummary[] {
  const seen = new Set<string>();
  const out: DocumentSessionSummary[] = [];
  for (const item of items) {
    if (seen.has(item.docHash)) continue;
    seen.add(item.docHash);
    out.push(item);
  }
  return out;
}

function matchParagraphBlockOnPage(
  blocks: Record<string, SessionBlockRecord>,
  paragraph: PositionedPdfParagraph,
  pageParagraphs?: readonly PositionedPdfParagraph[],
): SessionBlockRecord | undefined {
  const anchorKey = paragraph.anchorKey ?? paragraph.id;
  const exact = blocks[anchorKey];
  if (exact) return exact;

  const textHash = paragraph.textHash ?? "";
  if (!textHash) return undefined;

  if (pageParagraphs && pageParagraphs.length > 1) {
    let sameHashCount = 0;
    const pageAnchors = new Set<string>();
    for (const sibling of pageParagraphs) {
      pageAnchors.add(sibling.anchorKey ?? sibling.id);
      if ((sibling.textHash ?? "") === textHash) {
        sameHashCount += 1;
      }
    }
    if (sameHashCount > 1) return undefined;

    const fallback = matchBlockRecord(
      blocks,
      anchorKey,
      textHash,
      `p${paragraph.pageNumber}`,
    );
    if (fallback && pageAnchors.has(fallback.anchorKey)) {
      return undefined;
    }
    return fallback;
  }

  return matchBlockRecord(
    blocks,
    anchorKey,
    textHash,
    `p${paragraph.pageNumber}`,
  );
}

function errorMessage(value: unknown): string {
  return value instanceof Error ? value.message : String(value);
}
