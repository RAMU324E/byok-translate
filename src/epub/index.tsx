import { render } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";

import {
  computeBytesSha256,
  deleteDocumentHistory,
  fnv1aHex,
  listRecentDocumentSessions,
  loadDocumentBinary,
  loadDocumentSession,
  matchBlockRecord,
  saveDocumentBinary,
  saveDocumentSession,
  type DocumentSessionRecord,
  type DocumentSessionSummary,
  type IncomingMachineBlock,
  type PersistResult,
  type SaveDocumentSessionInput,
  type UserEditedBlockInput,
} from "../shared/document-session";
import { LANGUAGE_CODES } from "../shared/lang";
import type { ContentTranslatePort } from "../shared/messages";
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
  type EpubParagraph,
  type EpubTranslationMode,
} from "./types";
import "./epub.css";

const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const VALID_TARGET_LANGS = new Set<string>(
  LANGUAGE_CODES.filter((code) => code !== "auto"),
);

export function buildEpubParagraphAnchor(
  chapter: Pick<EpubChapter, "id" | "href">,
  index: number,
  text: string,
): { anchorKey: string; scopeKey: string; textHash: string } {
  const scopeKey = chapter.id || chapter.href;
  const textHash = fnv1aHex(text);
  return {
    anchorKey: `${scopeKey}#${index}:${textHash}`,
    scopeKey,
    textHash,
  };
}

function computeChapterStatus(
  paragraphs: readonly EpubParagraph[],
): EpubChapter["status"] {
  return paragraphs.length === 0 ||
    paragraphs.every((p) => Boolean(p.translation?.trim()))
    ? "done"
    : "pending";
}

export function hydrateEpubBookFromSession(
  book: EpubBook,
  session: DocumentSessionRecord | null,
): {
  book: EpubBook;
  editedByAnchor: Record<string, string>;
  machineByAnchor: Record<string, string>;
  selectedChapterIdx: number;
  viewMode?: EpubTranslationMode;
} {
  const editedByAnchor: Record<string, string> = {};
  const machineByAnchor: Record<string, string> = {};

  const chapters: EpubChapter[] = book.chapters.map((chapter) => {
    const activeAnchors = new Set<string>();
    const hashCounts = new Map<string, number>();
    const computedAnchors = chapter.paragraphs.map((para) => {
      const anchor = buildEpubParagraphAnchor(chapter, para.index, para.text);
      activeAnchors.add(anchor.anchorKey);
      hashCounts.set(
        anchor.textHash,
        (hashCounts.get(anchor.textHash) ?? 0) + 1,
      );
      return anchor;
    });

    const paragraphs: EpubParagraph[] = chapter.paragraphs.map((para, idx) => {
      const { anchorKey, scopeKey, textHash } = computedAnchors[idx]!;
      let matched = session?.blocks[anchorKey];
      if (!matched && session && (hashCounts.get(textHash) ?? 0) === 1) {
        const fallback = matchBlockRecord(
          session.blocks,
          anchorKey,
          textHash,
          scopeKey,
        );
        if (fallback && !activeAnchors.has(fallback.anchorKey)) {
          matched = fallback;
        }
      }
      if (matched?.machineText !== undefined) {
        machineByAnchor[anchorKey] = matched.machineText;
      }
      const validEditedText =
        typeof matched?.editedText === "string" &&
        matched.editedText.trim().length > 0
          ? matched.editedText
          : undefined;
      if (validEditedText !== undefined) {
        editedByAnchor[anchorKey] = validEditedText;
      }
      const effectiveText = validEditedText ?? matched?.machineText;
      if (effectiveText !== undefined) {
        return {
          id: para.id,
          index: para.index,
          tagName: para.tagName,
          text: para.text,
          translation: effectiveText,
        };
      }
      return {
        id: para.id,
        index: para.index,
        tagName: para.tagName,
        text: para.text,
      };
    });

    return {
      ...chapter,
      error: undefined,
      paragraphs,
      status: computeChapterStatus(paragraphs),
    };
  });

  const firstNonEmpty = chapters.findIndex((ch) => ch.paragraphs.length > 0);
  const fallbackChapterIdx = firstNonEmpty >= 0 ? firstNonEmpty : 0;
  const selectedChapterIdx =
    session &&
    typeof session.selectedChapterIdx === "number" &&
    Number.isFinite(session.selectedChapterIdx) &&
    chapters.length > 0
      ? Math.max(
          0,
          Math.min(chapters.length - 1, Math.floor(session.selectedChapterIdx)),
        )
      : fallbackChapterIdx;

  const rawViewMode = session?.viewMode;
  const viewMode: EpubTranslationMode | undefined =
    rawViewMode === "dual"
      ? "dual"
      : rawViewMode === "translation"
        ? "translation"
        : undefined;

  return {
    book: { ...book, chapters },
    editedByAnchor,
    machineByAnchor,
    selectedChapterIdx,
    viewMode,
  };
}

export function prepareEpubBookForRetranslate(
  book: EpubBook,
  editedByAnchor: Readonly<Record<string, string>>,
): EpubBook {
  const chapters: EpubChapter[] = book.chapters.map((chapter) => {
    const paragraphs: EpubParagraph[] = chapter.paragraphs.map((para) => {
      const { anchorKey } = buildEpubParagraphAnchor(
        chapter,
        para.index,
        para.text,
      );
      const lockedEdit = editedByAnchor[anchorKey];
      if (typeof lockedEdit === "string" && lockedEdit.trim().length > 0) {
        return {
          id: para.id,
          index: para.index,
          tagName: para.tagName,
          text: para.text,
          translation: lockedEdit,
        };
      }
      return {
        id: para.id,
        index: para.index,
        tagName: para.tagName,
        text: para.text,
      };
    });
    return {
      ...chapter,
      error: undefined,
      paragraphs,
      status: computeChapterStatus(paragraphs),
    };
  });
  return { ...book, chapters };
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

function isStoragePersistFailure(result: PersistResult): boolean {
  return (
    !result.persisted &&
    (result.reason === "quota_exceeded" || result.reason === "storage_error")
  );
}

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

export interface EpubTranslatorPageProps {
  openPort?: () => ContentTranslatePort;
}

export function EpubTranslatorPage({
  openPort,
}: EpubTranslatorPageProps = {}): preact.JSX.Element {
  const { config, error: configError } = useConfig();
  const configRef = useRef<Config | undefined>(config);
  configRef.current = config;

  const [selectedService, setSelectedService] = useState("google");
  const selectedServiceRef = useRef("google");
  selectedServiceRef.current = selectedService;

  const [selectedTarget, setSelectedTarget] = useState<LangCode>("zh-CN");
  const selectedTargetRef = useRef<LangCode>("zh-CN");
  selectedTargetRef.current = selectedTarget;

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
  const bookRef = useRef<EpubBook>();
  bookRef.current = book;

  const [docHash, setDocHash] = useState<string>();
  const docHashRef = useRef<string>();
  docHashRef.current = docHash;

  const hydratedTargetRef = useRef<LangCode | null>(null);
  const pendingHydrateRef = useRef<Promise<void> | null>(null);
  const pendingUnsavedEditsRef = useRef<
    Map<
      string,
      {
        queueKey: string;
        baseMeta: Omit<
          SaveDocumentSessionInput,
          "docType" | "userEdit" | "machineBlocks" | "now"
        >;
        editInput: UserEditedBlockInput;
      }
    >
  >(new Map());
  const lastPersistTsRef = useRef(0);

  const nextPersistNow = useCallback((): number => {
    const now = Date.now();
    const next =
      now > lastPersistTsRef.current ? now : lastPersistTsRef.current + 1;
    lastPersistTsRef.current = next;
    return next;
  }, []);

  const [selectedChapterIdx, setSelectedChapterIdx] = useState(0);
  const selectedChapterIdxRef = useRef(0);
  selectedChapterIdxRef.current = selectedChapterIdx;

  const modeRef = useRef<EpubTranslationMode>("dual");
  modeRef.current = mode;

  const [editedByAnchor, setEditedByAnchor] = useState<Record<string, string>>(
    {},
  );
  const editedByAnchorRef = useRef<Record<string, string>>({});
  editedByAnchorRef.current = editedByAnchor;

  const [machineByAnchor, setMachineByAnchor] = useState<
    Record<string, string>
  >({});
  const machineByAnchorRef = useRef<Record<string, string>>({});
  machineByAnchorRef.current = machineByAnchor;

  const [editingParagraphId, setEditingParagraphId] = useState<string | null>(
    null,
  );
  const [editDraft, setEditDraft] = useState("");
  const editDraftRef = useRef("");
  const [recentSessions, setRecentSessions] = useState<
    DocumentSessionSummary[]
  >([]);
  const [binaryPersistFailed, setBinaryPersistFailed] = useState(false);
  const [sessionPersistFailed, setSessionPersistFailed] = useState(false);
  const quotaWarning = binaryPersistFailed || sessionPersistFailed;

  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  busyRef.current = busy;

  const [hydrating, setHydrating] = useState(false);
  const hydratingRef = useRef(false);
  hydratingRef.current = hydrating;

  const [dragging, setDragging] = useState(false);
  const [errorKey, setErrorKey] = useState<EpubI18nKey | "">("");
  const [errorDetail, setErrorDetail] = useState("");

  const handleBinaryPersistResult = useCallback(
    (result: PersistResult): void => {
      if (isStoragePersistFailure(result)) {
        setBinaryPersistFailed(true);
      } else if (result.persisted) {
        setBinaryPersistFailed(false);
      }
    },
    [],
  );

  const handleMetadataPersistResult = useCallback((result: PersistResult): void => {
    if (isStoragePersistFailure(result)) {
      setSessionPersistFailed(true);
    }
  }, []);

  const enqueueSessionSave = useCallback(
    (task: () => Promise<PersistResult>): void => {
      void task()
        .then((res) => {
          handleMetadataPersistResult(res);
        })
        .catch(() => {
          setSessionPersistFailed(true);
        });
    },
    [handleMetadataPersistResult],
  );

  const overlayPendingEditsOnSession = useCallback(
    (
      hash: string,
      targetLang: LangCode,
      session: DocumentSessionRecord | null,
    ): DocumentSessionRecord | null => {
      const matching = [...pendingUnsavedEditsRef.current.values()].filter(
        (entry) =>
          entry.baseMeta.docHash === hash &&
          entry.baseMeta.targetLanguage === targetLang,
      );
      if (matching.length === 0) return session;
      const baseBlocks = session?.blocks ? { ...session.blocks } : {};
      const now = Date.now();
      for (const { editInput } of matching) {
        const existing = baseBlocks[editInput.anchorKey];
        if (editInput.editedText === null) {
          const machineText =
            existing?.machineText ?? editInput.fallbackMachineText;
          if (machineText !== undefined) {
            baseBlocks[editInput.anchorKey] = {
              anchorKey: editInput.anchorKey,
              ...(editInput.scopeKey ? { scopeKey: editInput.scopeKey } : {}),
              textHash: editInput.textHash,
              machineText,
              ...(existing?.serviceId ? { serviceId: existing.serviceId } : {}),
              updatedAt: now,
            };
          } else {
            delete baseBlocks[editInput.anchorKey];
          }
        } else {
          const machineText =
            existing?.machineText ?? editInput.fallbackMachineText;
          baseBlocks[editInput.anchorKey] = {
            anchorKey: editInput.anchorKey,
            ...(editInput.scopeKey ? { scopeKey: editInput.scopeKey } : {}),
            textHash: editInput.textHash,
            ...(machineText !== undefined ? { machineText } : {}),
            ...(existing?.serviceId ? { serviceId: existing.serviceId } : {}),
            editedText: editInput.editedText,
            updatedAt: now,
          };
        }
      }
      if (session) {
        return { ...session, blocks: baseBlocks };
      }
      const firstMeta = matching[0]!.baseMeta;
      return {
        sessionKey: `epub:${hash}:${targetLang}`,
        docType: "epub",
        docHash: hash,
        targetLanguage: targetLang,
        fileName: firstMeta.fileName ?? "",
        ...(firstMeta.totalBlocks !== undefined
          ? { totalBlocks: firstMeta.totalBlocks }
          : {}),
        translatedCount: Object.keys(baseBlocks).length,
        editedCount: matching.filter((m) => m.editInput.editedText !== null)
          .length,
        hasStoredBinary: false,
        createdAt: now,
        updatedAt: now,
        blocks: baseBlocks,
      };
    },
    [],
  );

  const enqueueBlockSave = useCallback(
    (
      baseMeta: Omit<
        SaveDocumentSessionInput,
        "docType" | "userEdit" | "machineBlocks" | "now"
      >,
      payload: {
        userEdit?: UserEditedBlockInput;
        machineBlocks?: ReadonlyArray<IncomingMachineBlock>;
      },
    ): void => {
      const mainQueueKey = payload.userEdit
        ? `${baseMeta.docHash}\u0000${baseMeta.targetLanguage}\u0000${payload.userEdit.anchorKey}`
        : null;
      const replayEntries = [
        ...pendingUnsavedEditsRef.current.values(),
      ].filter((entry) => entry.queueKey !== mainQueueKey);

      if (payload.userEdit && mainQueueKey) {
        pendingUnsavedEditsRef.current.set(mainQueueKey, {
          queueKey: mainQueueKey,
          baseMeta,
          editInput: payload.userEdit,
        });
      }

      const replayPromises = replayEntries.map((entry) =>
        saveDocumentSession({
          docType: "epub",
          docHash: entry.baseMeta.docHash,
          targetLanguage: entry.baseMeta.targetLanguage,
          ...(entry.baseMeta.fileName !== undefined
            ? { fileName: entry.baseMeta.fileName }
            : {}),
          ...(entry.baseMeta.fileByteLength !== undefined
            ? { fileByteLength: entry.baseMeta.fileByteLength }
            : {}),
          ...(entry.baseMeta.totalBlocks !== undefined
            ? { totalBlocks: entry.baseMeta.totalBlocks }
            : {}),
          userEdit: entry.editInput,
          now: nextPersistNow(),
        }).then(
          (res) => ({ entry, res }),
          (): {
            entry: (typeof replayEntries)[number];
            res: PersistResult;
          } => ({
            entry,
            res: { persisted: false, reason: "storage_error" },
          }),
        ),
      );

      const mainEdit = payload.userEdit;
      const mainPromise = saveDocumentSession({
        docType: "epub",
        ...baseMeta,
        ...(payload.machineBlocks
          ? { machineBlocks: payload.machineBlocks }
          : {}),
        ...(mainEdit ? { userEdit: mainEdit } : {}),
        now: nextPersistNow(),
      }).then(
        (res) => res,
        (): PersistResult => ({
          persisted: false,
          reason: "storage_error",
        }),
      );

      void Promise.all([...replayPromises, mainPromise]).then((results) => {
        const mainRes = results[results.length - 1] as PersistResult;
        const replayResults = results.slice(0, -1) as Array<{
          entry: (typeof replayEntries)[number];
          res: PersistResult;
        }>;

        let sawFailure = false;
        for (const item of replayResults) {
          if (item.res.persisted || item.res.reason === "incognito") {
            if (
              pendingUnsavedEditsRef.current.get(item.entry.queueKey)
                ?.editInput === item.entry.editInput
            ) {
              pendingUnsavedEditsRef.current.delete(item.entry.queueKey);
            }
          } else if (isStoragePersistFailure(item.res)) {
            sawFailure = true;
          }
        }

        if (mainEdit && mainQueueKey) {
          if (mainRes.persisted || mainRes.reason === "incognito") {
            if (
              pendingUnsavedEditsRef.current.get(mainQueueKey)?.editInput ===
              mainEdit
            ) {
              pendingUnsavedEditsRef.current.delete(mainQueueKey);
            }
          } else if (isStoragePersistFailure(mainRes)) {
            sawFailure = true;
          }
        } else if (isStoragePersistFailure(mainRes)) {
          sawFailure = true;
        }

        if (sawFailure || pendingUnsavedEditsRef.current.size > 0) {
          setSessionPersistFailed(true);
        } else if (mainRes.persisted) {
          setSessionPersistFailed(false);
        }
      });
    },
    [nextPersistNow],
  );

  const refreshRecentSessions = useCallback(async (): Promise<void> => {
    try {
      const list = await listRecentDocumentSessions({
        docType: "epub",
      });
      setRecentSessions(deduplicateRecentByDocHash(list).slice(0, 5));
    } catch {
      setRecentSessions([]);
    }
  }, []);

  useEffect(() => {
    if (!book) {
      void refreshRecentSessions();
    }
  }, [book, refreshRecentSessions]);

  const hydrateForTargetLanguage = useCallback(
    (hash: string, nextTarget: LangCode, runId: number): Promise<void> => {
      editDraftRef.current = "";
      setEditingParagraphId(null);
      setEditDraft("");
      hydratingRef.current = true;
      setHydrating(true);

      const job = (async () => {
        const rawSession = await loadDocumentSession("epub", hash, nextTarget);
        if (runId !== runIdRef.current) return;
        const current = bookRef.current;
        if (!current || docHashRef.current !== hash) return;
        const session = overlayPendingEditsOnSession(
          hash,
          nextTarget,
          rawSession,
        );
        const hydrated = hydrateEpubBookFromSession(current, session);
        editedByAnchorRef.current = hydrated.editedByAnchor;
        setEditedByAnchor(hydrated.editedByAnchor);
        machineByAnchorRef.current = hydrated.machineByAnchor;
        setMachineByAnchor(hydrated.machineByAnchor);
        bookRef.current = hydrated.book;
        setBook(hydrated.book);
        hydratedTargetRef.current = nextTarget;
        if (session) {
          enqueueSessionSave(() =>
            saveDocumentSession({
              docType: "epub",
              docHash: hash,
              targetLanguage: nextTarget,
              fileName: current.fileName,
              fileByteLength: current.fileSize,
              totalBlocks: current.totalParagraphs,
              now: nextPersistNow(),
            }),
          );
        }
      })().catch(() => undefined);

      pendingHydrateRef.current = job;
      void job.finally(() => {
        if (pendingHydrateRef.current === job) {
          pendingHydrateRef.current = null;
          hydratingRef.current = false;
          setHydrating(false);
        }
      });
      return job;
    },
    [enqueueSessionSave, nextPersistNow, overlayPendingEditsOnSession],
  );

  const clearUneditedTranslations = useCallback((): void => {
    runIdRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    translationScopeRef.current = null;
    pendingHydrateRef.current = null;
    hydratingRef.current = false;
    setHydrating(false);
    busyRef.current = false;
    setBusy(false);
    editDraftRef.current = "";
    setEditingParagraphId(null);
    setEditDraft("");
    setErrorKey("");
    setErrorDetail("");
    setBook((current) => {
      if (!current) return current;
      const next = prepareEpubBookForRetranslate(
        current,
        editedByAnchorRef.current,
      );
      bookRef.current = next;
      return next;
    });
  }, []);

  const switchTargetLanguage = useCallback(
    (nextTarget: LangCode, markOverridden: boolean): void => {
      const runId = ++runIdRef.current;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      translationScopeRef.current = null;
      pendingHydrateRef.current = null;
      hydratingRef.current = false;
      setHydrating(false);
      if (markOverridden) {
        targetOverriddenRef.current = true;
      }
      selectedTargetRef.current = nextTarget;
      setSelectedTarget(nextTarget);
      busyRef.current = false;
      setBusy(false);
      editDraftRef.current = "";
      setEditingParagraphId(null);
      setEditDraft("");
      setErrorKey("");
      setErrorDetail("");

      editedByAnchorRef.current = {};
      setEditedByAnchor({});
      machineByAnchorRef.current = {};
      setMachineByAnchor({});
      setSessionPersistFailed(pendingUnsavedEditsRef.current.size > 0);
      hydratedTargetRef.current = nextTarget;

      setBook((current) => {
        if (!current) return current;
        const cleared = prepareEpubBookForRetranslate(current, {});
        bookRef.current = cleared;
        return cleared;
      });

      const hash = docHashRef.current;
      if (hash && bookRef.current) {
        void hydrateForTargetLanguage(hash, nextTarget, runId);
      }
    },
    [hydrateForTargetLanguage],
  );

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
      selectedServiceRef.current = nextService;
      setSelectedService(nextService);
      if (
        translationScopeRef.current &&
        translationScopeRef.current.service !== nextService
      ) {
        clearUneditedTranslations();
      }
    }
    if (!targetOverriddenRef.current && nextTarget !== selectedTarget) {
      if (
        docHashRef.current &&
        bookRef.current &&
        hydratedTargetRef.current !== nextTarget
      ) {
        switchTargetLanguage(nextTarget, false);
      } else {
        selectedTargetRef.current = nextTarget;
        setSelectedTarget(nextTarget);
      }
    }
  }, [
    config,
    busy,
    selectedService,
    selectedTarget,
    clearUneditedTranslations,
    switchTargetLanguage,
  ]);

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

  const effectiveTarget: LangCode =
    selectedTarget || config?.targetLanguage || "zh-CN";

  const openEpubBytes = async (
    bytes: Uint8Array,
    fileName: string,
    options?: {
      knownDocHash?: string;
      skipSaveBinary?: boolean;
      targetLanguageOverride?: LangCode;
    },
  ): Promise<void> => {
    const runId = ++runIdRef.current;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    translationScopeRef.current = null;
    pendingHydrateRef.current = null;
    hydratingRef.current = false;
    setHydrating(false);
    busyRef.current = false;
    setBusy(false);
    editDraftRef.current = "";
    setEditingParagraphId(null);
    setEditDraft("");
    setErrorKey("");
    setErrorDetail("");
    setBinaryPersistFailed(false);
    setSessionPersistFailed(pendingUnsavedEditsRef.current.size > 0);

    try {
      const parsed = await parseEpubBuffer(bytes, fileName);
      if (runId !== runIdRef.current) return;

      const hash =
        options?.knownDocHash ?? (await computeBytesSha256(bytes));
      if (runId !== runIdRef.current) return;

      if (!options?.skipSaveBinary) {
        const binaryRes = await saveDocumentBinary({
          docHash: hash,
          docType: "epub",
          fileName,
          mimeType: "application/epub+zip",
          bytes,
          now: nextPersistNow(),
        });
        if (runId !== runIdRef.current) return;
        handleBinaryPersistResult(binaryRes);
      }

      const targetLang =
        options?.targetLanguageOverride ??
        (targetOverriddenRef.current
          ? selectedTargetRef.current
          : configRef.current?.targetLanguage ?? selectedTargetRef.current);

      const rawSession = await loadDocumentSession("epub", hash, targetLang);
      if (runId !== runIdRef.current) return;
      const session = overlayPendingEditsOnSession(
        hash,
        targetLang,
        rawSession,
      );

      const hydrated = hydrateEpubBookFromSession(parsed, session);
      const resolvedMode = hydrated.viewMode ?? modeRef.current;

      docHashRef.current = hash;
      setDocHash(hash);
      hydratedTargetRef.current = targetLang;
      editedByAnchorRef.current = hydrated.editedByAnchor;
      setEditedByAnchor(hydrated.editedByAnchor);
      machineByAnchorRef.current = hydrated.machineByAnchor;
      setMachineByAnchor(hydrated.machineByAnchor);
      bookRef.current = hydrated.book;
      setBook(hydrated.book);
      selectedChapterIdxRef.current = hydrated.selectedChapterIdx;
      setSelectedChapterIdx(hydrated.selectedChapterIdx);
      if (hydrated.viewMode) {
        modeRef.current = hydrated.viewMode;
        setMode(hydrated.viewMode);
      }

      enqueueSessionSave(() =>
        saveDocumentSession({
          docType: "epub",
          docHash: hash,
          targetLanguage: targetLang,
          fileName,
          fileByteLength: bytes.byteLength,
          selectedChapterIdx: hydrated.selectedChapterIdx,
          viewMode: resolvedMode,
          totalBlocks: parsed.totalParagraphs,
          now: nextPersistNow(),
        }),
      );
    } catch (cause) {
      if (runId !== runIdRef.current) return;
      docHashRef.current = undefined;
      setDocHash(undefined);
      bookRef.current = undefined;
      setBook(undefined);
      if (cause instanceof EpubError) {
        setErrorDetail(epubErrorText(cause.code, locale));
        setErrorKey("");
      } else {
        setErrorKey("loadFailed");
      }
    }
  };

  const loadFile = async (file: File): Promise<void> => {
    if (!isSupportedEpubFile(file)) {
      runIdRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      translationScopeRef.current = null;
      setBusy(false);
      setBook(undefined);
      setDocHash(undefined);
      setErrorDetail("");
      setErrorKey("loadFailed");
      return;
    }

    try {
      const bytes = await readFileBytes(file);
      await openEpubBytes(bytes, file.name);
    } catch {
      setBook(undefined);
      setDocHash(undefined);
      setErrorDetail("");
      setErrorKey("loadFailed");
    }
  };

  const resumeRecentBook = async (
    item: DocumentSessionSummary,
  ): Promise<void> => {
    setErrorKey("");
    setErrorDetail("");
    const stored = await loadDocumentBinary(item.docHash);
    if (!stored) {
      setErrorKey("recentBinaryMissing");
      await refreshRecentSessions();
      return;
    }
    let resumeTarget = effectiveTarget;
    if (VALID_TARGET_LANGS.has(item.targetLanguage)) {
      resumeTarget = item.targetLanguage as LangCode;
      targetOverriddenRef.current = true;
      selectedTargetRef.current = resumeTarget;
      setSelectedTarget(resumeTarget);
    }
    await openEpubBytes(stored.bytes, stored.fileName, {
      knownDocHash: stored.docHash,
      skipSaveBinary: true,
      targetLanguageOverride: resumeTarget,
    });
  };

  const removeRecentBook = async (
    item: DocumentSessionSummary,
  ): Promise<void> => {
    if (
      !window.confirm(
        t("recentDeleteConfirm", locale, { name: item.fileName }),
      )
    ) {
      return;
    }
    setErrorKey("");
    setErrorDetail("");
    try {
      await deleteDocumentHistory(item.docHash);
      for (const [k, entry] of pendingUnsavedEditsRef.current.entries()) {
        if (entry.baseMeta.docHash === item.docHash) {
          pendingUnsavedEditsRef.current.delete(k);
        }
      }
      setSessionPersistFailed(pendingUnsavedEditsRef.current.size > 0);
      await refreshRecentSessions();
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message.trim() : "";
      setErrorDetail(detail);
      setErrorKey("recentDeleteFailed");
    }
  };

  const chooseFile = async (event: Event): Promise<void> => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    await loadFile(file);
    input.value = "";
  };

  const selectChapter = (idx: number): void => {
    selectedChapterIdxRef.current = idx;
    setSelectedChapterIdx(idx);
    setEditingParagraphId(null);
    setEditDraft("");
    const hash = docHashRef.current;
    const currentBook = bookRef.current;
    if (hash && currentBook) {
      enqueueSessionSave(() =>
        saveDocumentSession({
          docType: "epub",
          docHash: hash,
          targetLanguage: effectiveTarget,
          fileName: currentBook.fileName,
          fileByteLength: currentBook.fileSize,
          selectedChapterIdx: idx,
          viewMode: modeRef.current,
          totalBlocks: currentBook.totalParagraphs,
          now: nextPersistNow(),
        }),
      );
    }
  };

  const changeMode = (nextMode: EpubTranslationMode): void => {
    modeRef.current = nextMode;
    setMode(nextMode);
    const hash = docHashRef.current;
    const currentBook = bookRef.current;
    if (hash && currentBook) {
      enqueueSessionSave(() =>
        saveDocumentSession({
          docType: "epub",
          docHash: hash,
          targetLanguage: effectiveTarget,
          fileName: currentBook.fileName,
          fileByteLength: currentBook.fileSize,
          selectedChapterIdx: selectedChapterIdxRef.current,
          viewMode: nextMode,
          totalBlocks: currentBook.totalParagraphs,
          now: nextPersistNow(),
        }),
      );
    }
  };

  const startEditingParagraph = (para: EpubParagraph): void => {
    if (busyRef.current || hydratingRef.current) return;
    const initial = para.translation ?? "";
    editDraftRef.current = initial;
    setEditingParagraphId(para.id);
    setEditDraft(initial);
  };

  const cancelEditingParagraph = (): void => {
    editDraftRef.current = "";
    setEditingParagraphId(null);
    setEditDraft("");
  };

  const saveParagraphEdit = (chapterIdx: number, paragraphIdx: number): void => {
    if (busyRef.current || hydratingRef.current) return;
    const nextText = editDraftRef.current.trim();
    if (!nextText) return;
    const currentBook = bookRef.current;
    const chapter = currentBook?.chapters[chapterIdx];
    const para = chapter?.paragraphs[paragraphIdx];
    if (!currentBook || !chapter || !para) return;

    const { anchorKey, scopeKey, textHash } = buildEpubParagraphAnchor(
      chapter,
      para.index,
      para.text,
    );

    const nextEdited = {
      ...editedByAnchorRef.current,
      [anchorKey]: nextText,
    };
    editedByAnchorRef.current = nextEdited;
    setEditedByAnchor(nextEdited);

    // Strictly preserve 1:1 positional paragraph invariants for rewriteChapterXhtml.
    const nextParagraphs = chapter.paragraphs.slice();
    nextParagraphs[paragraphIdx] = {
      ...para,
      translation: nextText,
    };
    const nextChapter: EpubChapter = {
      ...chapter,
      paragraphs: nextParagraphs,
      status:
        chapter.status === "translating"
          ? "translating"
          : computeChapterStatus(nextParagraphs),
    };
    const nextChapters = currentBook.chapters.slice();
    nextChapters[chapterIdx] = nextChapter;
    const nextBook: EpubBook = { ...currentBook, chapters: nextChapters };
    bookRef.current = nextBook;
    setBook(nextBook);

    setEditingParagraphId(null);
    setEditDraft("");

    const hash = docHashRef.current;
    if (hash) {
      const fallbackMachineText = machineByAnchorRef.current[anchorKey];
      enqueueBlockSave(
        {
          docHash: hash,
          targetLanguage: effectiveTarget,
          fileName: nextBook.fileName,
          fileByteLength: nextBook.fileSize,
          selectedChapterIdx: selectedChapterIdxRef.current,
          viewMode: modeRef.current,
          totalBlocks: nextBook.totalParagraphs,
        },
        {
          userEdit: {
            anchorKey,
            scopeKey,
            textHash,
            editedText: nextText,
            fallbackMachineText,
          },
        },
      );
    }
  };

  const resetParagraphToMachine = (
    chapterIdx: number,
    paragraphIdx: number,
  ): void => {
    if (busyRef.current || hydratingRef.current) return;
    const currentBook = bookRef.current;
    const chapter = currentBook?.chapters[chapterIdx];
    const para = chapter?.paragraphs[paragraphIdx];
    if (!currentBook || !chapter || !para) return;

    const { anchorKey, scopeKey, textHash } = buildEpubParagraphAnchor(
      chapter,
      para.index,
      para.text,
    );
    const fallbackMachineText = machineByAnchorRef.current[anchorKey];

    const nextEdited = { ...editedByAnchorRef.current };
    delete nextEdited[anchorKey];
    editedByAnchorRef.current = nextEdited;
    setEditedByAnchor(nextEdited);

    const nextParagraphs = chapter.paragraphs.slice();
    if (fallbackMachineText !== undefined) {
      nextParagraphs[paragraphIdx] = {
        ...para,
        translation: fallbackMachineText,
      };
    } else {
      nextParagraphs[paragraphIdx] = {
        id: para.id,
        index: para.index,
        tagName: para.tagName,
        text: para.text,
      };
    }
    const nextChapter: EpubChapter = {
      ...chapter,
      paragraphs: nextParagraphs,
      status:
        chapter.status === "translating"
          ? "translating"
          : computeChapterStatus(nextParagraphs),
    };
    const nextChapters = currentBook.chapters.slice();
    nextChapters[chapterIdx] = nextChapter;
    const nextBook: EpubBook = { ...currentBook, chapters: nextChapters };
    bookRef.current = nextBook;
    setBook(nextBook);

    if (editingParagraphId === para.id) {
      setEditingParagraphId(null);
      setEditDraft("");
    }

    const hash = docHashRef.current;
    if (hash) {
      enqueueBlockSave(
        {
          docHash: hash,
          targetLanguage: effectiveTarget,
          fileName: nextBook.fileName,
          fileByteLength: nextBook.fileSize,
          selectedChapterIdx: selectedChapterIdxRef.current,
          viewMode: modeRef.current,
          totalBlocks: nextBook.totalParagraphs,
        },
        {
          userEdit: {
            anchorKey,
            scopeKey,
            textHash,
            editedText: null,
            fallbackMachineText,
          },
        },
      );
    }
  };

  const cancelTranslation = (): void => {
    runIdRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    busyRef.current = false;
    setBusy(false);
    setBook((current) => {
      if (!current) return current;
      const next: EpubBook = {
        ...current,
        chapters: current.chapters.map((ch) =>
          ch.status === "translating"
            ? {
                ...ch,
                status: computeChapterStatus(ch.paragraphs),
              }
            : ch,
        ),
      };
      bookRef.current = next;
      return next;
    });
  };

  const translateAll = async (): Promise<void> => {
    if (!bookRef.current || !configRef.current || busyRef.current) return;
    const expectedRunId = runIdRef.current;
    if (pendingHydrateRef.current) {
      await pendingHydrateRef.current;
      if (expectedRunId !== runIdRef.current || busyRef.current) return;
    }
    const initialBook = bookRef.current;
    const latestConfig = configRef.current;
    if (!initialBook || !latestConfig) return;

    const runId = ++runIdRef.current;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    busyRef.current = true;
    setBusy(true);
    editDraftRef.current = "";
    setEditingParagraphId(null);
    setEditDraft("");
    setErrorKey("");
    setErrorDetail("");

    try {
      const effectiveService =
        selectedServiceRef.current || latestConfig.service;
      const targetLang =
        selectedTargetRef.current || latestConfig.targetLanguage;
      const effectiveConfig: Config = {
        ...latestConfig,
        service: effectiveService,
        targetLanguage: targetLang,
      };

      const scopeChanged =
        translationScopeRef.current !== null &&
        (translationScopeRef.current.service !== effectiveService ||
          translationScopeRef.current.targetLanguage !== targetLang);

      const allTranslated =
        initialBook.totalParagraphs > 0 &&
        initialBook.chapters.every((ch) =>
          ch.paragraphs.every((p) => Boolean(p.translation?.trim())),
        );
      const shouldRetranslateUnedited = scopeChanged || allTranslated;

      const workingBook: EpubBook = shouldRetranslateUnedited
        ? prepareEpubBookForRetranslate(initialBook, editedByAnchorRef.current)
        : {
            ...initialBook,
            chapters: initialBook.chapters.map((ch) => ({
              ...ch,
              paragraphs: ch.paragraphs.map((para) => {
                const { anchorKey } = buildEpubParagraphAnchor(
                  ch,
                  para.index,
                  para.text,
                );
                const locked = editedByAnchorRef.current[anchorKey];
                return typeof locked === "string"
                  ? { ...para, translation: locked }
                  : { ...para };
              }),
            })),
          };

      if (shouldRetranslateUnedited) {
        bookRef.current = workingBook;
        setBook(workingBook);
      }

      // Record paragraphs that were already populated before translation started
      // so locked user edits are never misrecorded as fresh machine outputs.
      const prePopulatedAnchors = new Set<string>();
      for (const ch of workingBook.chapters) {
        for (const para of ch.paragraphs) {
          if (para.translation?.trim()) {
            const { anchorKey } = buildEpubParagraphAnchor(
              ch,
              para.index,
              para.text,
            );
            prePopulatedAnchors.add(anchorKey);
          }
        }
      }

      translationScopeRef.current = {
        service: effectiveService,
        targetLanguage: targetLang,
      };

      const activeHash = docHashRef.current;
      const persistedMachineTexts = new Map<string, string>();

      const applyChapterUpdateAndCollectMachineBlocks = (
        chapter: EpubChapter,
      ): {
        guardedChapter: EpubChapter;
        machineBlocks: IncomingMachineBlock[];
      } => {
        const machineBlocks: IncomingMachineBlock[] = [];
        let machineMapChanged = false;
        const nextMachineMap = { ...machineByAnchorRef.current };

        const guardedParagraphs = chapter.paragraphs.map((para) => {
          const { anchorKey, scopeKey, textHash } = buildEpubParagraphAnchor(
            chapter,
            para.index,
            para.text,
          );
          if (
            !prePopulatedAnchors.has(anchorKey) &&
            para.translation !== undefined &&
            para.translation.trim().length > 0
          ) {
            if (nextMachineMap[anchorKey] !== para.translation) {
              nextMachineMap[anchorKey] = para.translation;
              machineMapChanged = true;
            }
            if (persistedMachineTexts.get(anchorKey) !== para.translation) {
              persistedMachineTexts.set(anchorKey, para.translation);
              machineBlocks.push({
                anchorKey,
                scopeKey,
                textHash,
                machineText: para.translation,
                serviceId: effectiveService,
              });
            }
          }
          const lockedEdit = editedByAnchorRef.current[anchorKey];
          if (typeof lockedEdit === "string") {
            return { ...para, translation: lockedEdit };
          }
          return para;
        });

        if (machineMapChanged) {
          machineByAnchorRef.current = nextMachineMap;
          setMachineByAnchor(nextMachineMap);
        }

        const guardedChapter: EpubChapter = {
          ...chapter,
          paragraphs: guardedParagraphs,
          status:
            chapter.status === "translating" || chapter.status === "error"
              ? chapter.status
              : computeChapterStatus(guardedParagraphs),
        };
        return { guardedChapter, machineBlocks };
      };

      const updated = await translateEpubBook(workingBook, effectiveConfig, {
        mode: modeRef.current,
        openPort,
        signal: controller.signal,
        forceRetranslate: false,
        onProgress: (progress) => {
          if (runId !== runIdRef.current) return;
          const { guardedChapter, machineBlocks } =
            applyChapterUpdateAndCollectMachineBlocks(progress.chapter);

          setBook((current) => {
            if (!current) return current;
            const nextChapters = current.chapters.slice();
            nextChapters[progress.chapterIndex] = guardedChapter;
            const nextBook = { ...current, chapters: nextChapters };
            bookRef.current = nextBook;
            return nextBook;
          });

          if (activeHash && machineBlocks.length > 0) {
            enqueueBlockSave(
              {
                docHash: activeHash,
                targetLanguage: targetLang,
                fileName: workingBook.fileName,
                fileByteLength: workingBook.fileSize,
                selectedChapterIdx: selectedChapterIdxRef.current,
                viewMode: modeRef.current,
                totalBlocks: workingBook.totalParagraphs,
              },
              { machineBlocks },
            );
          }
        },
      });

      if (runId !== runIdRef.current) return;
      const finalRemainingBlocks: IncomingMachineBlock[] = [];
      const guardedFinalChapters = updated.chapters.map((ch) => {
        const res = applyChapterUpdateAndCollectMachineBlocks(ch);
        finalRemainingBlocks.push(...res.machineBlocks);
        return res.guardedChapter;
      });
      if (activeHash && finalRemainingBlocks.length > 0) {
        enqueueBlockSave(
          {
            docHash: activeHash,
            targetLanguage: targetLang,
            fileName: workingBook.fileName,
            fileByteLength: workingBook.fileSize,
            selectedChapterIdx: selectedChapterIdxRef.current,
            viewMode: modeRef.current,
            totalBlocks: workingBook.totalParagraphs,
          },
          { machineBlocks: finalRemainingBlocks },
        );
      }
      const finalBook: EpubBook = { ...updated, chapters: guardedFinalChapters };
      bookRef.current = finalBook;
      setBook(finalBook);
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
      if (runId === runIdRef.current) {
        busyRef.current = false;
        setBusy(false);
      }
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

  const activeChapterIdx = book
    ? Math.max(0, Math.min(book.chapters.length - 1, selectedChapterIdx))
    : 0;
  const selectedChapter = book?.chapters[activeChapterIdx];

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
              disabled={busy || hydrating}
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
            disabled={busy || hydrating}
            onChange={(event) => {
              serviceOverriddenRef.current = true;
              selectedServiceRef.current = event.currentTarget.value;
              setSelectedService(event.currentTarget.value);
              clearUneditedTranslations();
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
            disabled={busy || hydrating}
            onChange={(event) => {
              switchTargetLanguage(event.currentTarget.value as LangCode, true);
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
              changeMode(event.currentTarget.value as EpubTranslationMode)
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
              disabled={!book || !totalParagraphs || !config || busy || hydrating}
              onClick={() => void translateAll()}
            >
              {translateButtonLabel}
            </button>
          )}

          <button
            type="button"
            disabled={!book || !hasAnyTranslation || busy || hydrating}
            onClick={() => book && downloadEpub(book, "dual", effectiveTarget)}
          >
            {t("downloadBilingual", locale)}
          </button>

          <button
            type="button"
            disabled={!book || !hasAnyTranslation || busy || hydrating}
            onClick={() =>
              book && downloadEpub(book, "translation", effectiveTarget)
            }
          >
            {t("downloadTranslation", locale)}
          </button>
        </div>
      </section>

      {quotaWarning && (
        <p class="epub-warning" role="status">
          {t("quotaExceededWarning", locale)}
        </p>
      )}

      {errorMessage && (
        <p class="epub-error" role="alert">
          {errorMessage}
        </p>
      )}

      {!book ? (
        <>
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

          {recentSessions.length > 0 && (
            <section
              class="epub-recent-card"
              aria-label={t("recentBooksTitle", locale)}
            >
              <div class="epub-recent-header">
                <h2>{t("recentBooksTitle", locale)}</h2>
                <span class="epub-pill">{recentSessions.length}</span>
              </div>
              <ul class="epub-recent-list">
                {recentSessions.map((item) => (
                  <li key={item.docHash} class="epub-recent-item">
                    <div class="epub-recent-info">
                      <span class="epub-recent-name" title={item.fileName}>
                        {item.fileName}
                      </span>
                      <span class="epub-pill">
                        {epubLanguageName(item.targetLanguage, locale)}
                      </span>
                      <span class="epub-pill">
                        {item.totalBlocks !== undefined
                          ? t("recentProgressMeta", locale, {
                              done: item.translatedCount,
                              total: item.totalBlocks,
                            })
                          : t("recentProgressCount", locale, {
                              done: item.translatedCount,
                            })}
                      </span>
                      {item.editedCount > 0 && (
                        <span class="epub-edited-badge">
                          {t("recentEditedMeta", locale, {
                            count: item.editedCount,
                          })}
                        </span>
                      )}
                    </div>
                    <div class="epub-recent-actions">
                      {item.hasStoredBinary ? (
                        <button
                          type="button"
                          class="btn-primary epub-btn-sm"
                          onClick={() => void resumeRecentBook(item)}
                        >
                          {t("recentResume", locale)}
                        </button>
                      ) : (
                        <span class="epub-recent-hint">
                          {t("recentReselectHint", locale)}
                        </span>
                      )}
                      <button
                        type="button"
                        class="epub-icon-delete"
                        aria-label={`${t("recentDelete", locale)}: ${item.fileName}`}
                        title={t("recentDelete", locale)}
                        onClick={() => void removeRecentBook(item)}
                      >
                        ×
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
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
                  const active = idx === activeChapterIdx;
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
                        onClick={() => selectChapter(idx)}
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
                  selectedChapter.paragraphs.map((para, pIdx) => {
                    const isHeading = HEADING_TAGS.has(para.tagName);
                    const hasTrans = Boolean(para.translation?.trim());
                    const { anchorKey } = buildEpubParagraphAnchor(
                      selectedChapter,
                      para.index,
                      para.text,
                    );
                    const isEdited = Object.prototype.hasOwnProperty.call(
                      editedByAnchor,
                      anchorKey,
                    );
                    const isEditing = editingParagraphId === para.id;

                    return (
                      <article
                        key={para.id}
                        class={`epub-para-card${isHeading ? " epub-para-heading" : ""}`}
                      >
                        {(mode === "dual" || !hasTrans) && (
                          <p class="epub-para-source">{para.text}</p>
                        )}

                        {isEditing ? (
                          <div class="epub-inline-editor">
                            <textarea
                              class="epub-edit-textarea"
                              value={editDraft}
                              aria-label={t("editParagraph", locale)}
                              placeholder={t("editPlaceholder", locale)}
                              onInput={(event) => {
                                editDraftRef.current = event.currentTarget.value;
                                setEditDraft(event.currentTarget.value);
                              }}
                              onKeyDown={(event) => {
                                if (
                                  (event.ctrlKey || event.metaKey) &&
                                  event.key === "Enter"
                                ) {
                                  event.preventDefault();
                                  saveParagraphEdit(activeChapterIdx, pIdx);
                                } else if (event.key === "Escape") {
                                  event.preventDefault();
                                  cancelEditingParagraph();
                                }
                              }}
                            />
                            <div class="epub-edit-actions">
                              <button
                                type="button"
                                class="btn-primary epub-btn-sm"
                                disabled={!editDraft.trim()}
                                onClick={() =>
                                  saveParagraphEdit(activeChapterIdx, pIdx)
                                }
                              >
                                {t("saveEdit", locale)}
                              </button>
                              <button
                                type="button"
                                class="epub-btn-sm"
                                onClick={cancelEditingParagraph}
                              >
                                {t("cancelEdit", locale)}
                              </button>
                              {isEdited && (
                                <button
                                  type="button"
                                  class="epub-btn-sm"
                                  onClick={() =>
                                    resetParagraphToMachine(
                                      activeChapterIdx,
                                      pIdx,
                                    )
                                  }
                                >
                                  {t("restoreMachine", locale)}
                                </button>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div class="epub-para-trans-row">
                            {hasTrans ? (
                              <p
                                class={`epub-para-trans${!busy && !hydrating ? " epub-para-trans-editable" : ""}${mode === "translation" ? " epub-para-trans-only" : ""}`}
                                lang={effectiveTarget}
                                onDblClick={() => {
                                  if (!busy && !hydrating) {
                                    startEditingParagraph(para);
                                  }
                                }}
                              >
                                {para.translation}
                              </p>
                            ) : (
                              <p class="epub-para-pending">
                                {t("previewPending", locale)}
                              </p>
                            )}
                            <div class="epub-para-controls">
                              {isEdited && (
                                <>
                                  <span class="epub-edited-badge">
                                    {t("editedBadge", locale)}
                                  </span>
                                  <button
                                    type="button"
                                    class="epub-para-action-btn"
                                    disabled={busy || hydrating}
                                    onClick={() =>
                                      resetParagraphToMachine(
                                        activeChapterIdx,
                                        pIdx,
                                      )
                                    }
                                  >
                                    {t("restoreMachine", locale)}
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                class="epub-para-action-btn"
                                disabled={busy || hydrating}
                                onClick={() => startEditingParagraph(para)}
                              >
                                {t("editParagraph", locale)}
                              </button>
                            </div>
                          </div>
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
