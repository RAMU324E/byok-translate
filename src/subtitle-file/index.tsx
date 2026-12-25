import { render } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";

import { loadConfig, onConfigChange } from "../shared/config";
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
import type {
  BilingualSubtitleCue,
  SubtitleCue,
} from "../shared/subtitle-types";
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
const VALID_TARGET_LANGS = new Set<string>(
  LANGUAGE_CODES.filter((code) => code !== "auto"),
);
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: false });

export function buildSubtitleCueAnchor(
  cue: Pick<SubtitleCue, "start" | "end" | "text">,
  index: number,
): { anchorKey: string; scopeKey: string; textHash: string } {
  const textHash = fnv1aHex(cue.text);
  return {
    anchorKey: `cue#${index}:${Math.round(cue.start * 1000)}-${Math.round(cue.end * 1000)}:${textHash}`,
    scopeKey: "cues",
    textHash,
  };
}

function stripCueTranslation(
  cue: BilingualSubtitleCue,
): BilingualSubtitleCue {
  const base: BilingualSubtitleCue = {
    start: cue.start,
    end: cue.end,
    text: cue.text,
  };
  if (cue.id !== undefined) base.id = cue.id;
  if (cue.settings !== undefined) base.settings = cue.settings;
  return base;
}

export function hydrateSubtitleCuesFromSession(
  cues: readonly BilingualSubtitleCue[],
  session: DocumentSessionRecord | null,
): {
  cues: BilingualSubtitleCue[];
  editedByAnchor: Record<string, string>;
  machineByAnchor: Record<string, string>;
} {
  const editedByAnchor: Record<string, string> = {};
  const machineByAnchor: Record<string, string> = {};

  const activeAnchors = new Set<string>();
  const hashCounts = new Map<string, number>();
  const computedAnchors = cues.map((cue, index) => {
    const anchor = buildSubtitleCueAnchor(cue, index);
    activeAnchors.add(anchor.anchorKey);
    hashCounts.set(anchor.textHash, (hashCounts.get(anchor.textHash) ?? 0) + 1);
    return anchor;
  });

  const hydratedCues: BilingualSubtitleCue[] = cues.map((cue, index) => {
    const { anchorKey, scopeKey, textHash } = computedAnchors[index]!;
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
    const baseCue = stripCueTranslation(cue);
    return effectiveText !== undefined
      ? { ...baseCue, translation: effectiveText }
      : baseCue;
  });

  return {
    cues: hydratedCues,
    editedByAnchor,
    machineByAnchor,
  };
}

export function prepareSubtitleCuesForRetranslate(
  cues: readonly BilingualSubtitleCue[],
  editedByAnchor: Readonly<Record<string, string>>,
): BilingualSubtitleCue[] {
  return cues.map((cue, index) => {
    const { anchorKey } = buildSubtitleCueAnchor(cue, index);
    const lockedEdit = editedByAnchor[anchorKey];
    const baseCue = stripCueTranslation(cue);
    if (typeof lockedEdit === "string" && lockedEdit.trim().length > 0) {
      return { ...baseCue, translation: lockedEdit };
    }
    return baseCue;
  });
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
  const configRef = useRef<Config>();
  configRef.current = config;

  const [selectedService, setSelectedService] = useState("google");
  const selectedServiceRef = useRef("google");
  selectedServiceRef.current = selectedService;

  const [selectedTarget, setSelectedTarget] = useState<LangCode>("zh-CN");
  const selectedTargetRef = useRef<LangCode>("zh-CN");
  selectedTargetRef.current = selectedTarget;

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
  const documentRef = useRef<SubtitleFileDocument>();
  documentRef.current = document;

  const [docHash, setDocHash] = useState<string>();
  const docHashRef = useRef<string>();
  docHashRef.current = docHash;

  const fileByteLengthRef = useRef<number>(0);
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

  const [editingCueIndex, setEditingCueIndex] = useState<number | null>(null);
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
  const [errorKey, setErrorKey] = useState<SubtitleFileI18nKey | "">("");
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
        sessionKey: `subtitle:${hash}:${targetLang}`,
        docType: "subtitle",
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
          docType: "subtitle",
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
        docType: "subtitle",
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
        docType: "subtitle",
      });
      setRecentSessions(deduplicateRecentByDocHash(list).slice(0, 5));
    } catch {
      setRecentSessions([]);
    }
  }, []);

  useEffect(() => {
    if (!document) {
      void refreshRecentSessions();
    }
  }, [document, refreshRecentSessions]);

  const hydrateForTargetLanguage = useCallback(
    (hash: string, nextTarget: LangCode, runId: number): Promise<void> => {
      editDraftRef.current = "";
      setEditingCueIndex(null);
      setEditDraft("");
      hydratingRef.current = true;
      setHydrating(true);

      const job = (async () => {
        const rawSession = await loadDocumentSession(
          "subtitle",
          hash,
          nextTarget,
        );
        if (runId !== fileRunIdRef.current) return;
        const current = documentRef.current;
        if (!current || docHashRef.current !== hash) return;
        const session = overlayPendingEditsOnSession(
          hash,
          nextTarget,
          rawSession,
        );
        const hydrated = hydrateSubtitleCuesFromSession(current.cues, session);
        editedByAnchorRef.current = hydrated.editedByAnchor;
        setEditedByAnchor(hydrated.editedByAnchor);
        machineByAnchorRef.current = hydrated.machineByAnchor;
        setMachineByAnchor(hydrated.machineByAnchor);
        const nextDoc: SubtitleFileDocument = {
          ...current,
          cues: hydrated.cues,
        };
        documentRef.current = nextDoc;
        setDocument(nextDoc);
        hydratedTargetRef.current = nextTarget;
        if (session) {
          enqueueSessionSave(() =>
            saveDocumentSession({
              docType: "subtitle",
              docHash: hash,
              targetLanguage: nextTarget,
              fileName: current.name,
              fileByteLength: fileByteLengthRef.current || undefined,
              totalBlocks: current.cues.length,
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
    fileRunIdRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    translationScopeRef.current = null;
    pendingHydrateRef.current = null;
    hydratingRef.current = false;
    setHydrating(false);
    busyRef.current = false;
    setBusy(false);
    editDraftRef.current = "";
    setEditingCueIndex(null);
    setEditDraft("");
    setErrorKey("");
    setErrorDetail("");
    setDocument((current) => {
      if (!current) return current;
      const next: SubtitleFileDocument = {
        ...current,
        cues: prepareSubtitleCuesForRetranslate(
          current.cues,
          editedByAnchorRef.current,
        ),
      };
      documentRef.current = next;
      return next;
    });
  }, []);

  const switchTargetLanguage = useCallback(
    (nextTarget: LangCode, markOverridden: boolean): void => {
      const runId = ++fileRunIdRef.current;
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
      setEditingCueIndex(null);
      setEditDraft("");
      setErrorKey("");
      setErrorDetail("");

      editedByAnchorRef.current = {};
      setEditedByAnchor({});
      machineByAnchorRef.current = {};
      setMachineByAnchor({});
      setSessionPersistFailed(pendingUnsavedEditsRef.current.size > 0);
      hydratedTargetRef.current = nextTarget;

      setDocument((current) => {
        if (!current) return current;
        const cleared: SubtitleFileDocument = {
          ...current,
          cues: prepareSubtitleCuesForRetranslate(current.cues, {}),
        };
        documentRef.current = cleared;
        return cleared;
      });

      const hash = docHashRef.current;
      if (hash && documentRef.current) {
        void hydrateForTargetLanguage(hash, nextTarget, runId);
      }
    },
    [hydrateForTargetLanguage],
  );

  useEffect(() => {
    let active = true;
    const applyLoadedConfig = (next: Config): void => {
      if (!active) return;
      configRef.current = next;
      setConfig(next);
      applyUiTheme((next as { uiTheme?: UiTheme }).uiTheme);
    };

    const unsubscribe = onConfigChange(applyLoadedConfig);
    void loadConfig()
      .then(applyLoadedConfig)
      .catch(() => {
        if (active) setErrorKey("configFailed");
      });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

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
        documentRef.current &&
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

  const effectiveTarget: LangCode =
    selectedTarget || config?.targetLanguage || "zh-CN";

  const openSubtitleText = async (
    rawText: string,
    fileName: string,
    options?: {
      knownDocHash?: string;
      skipSaveBinary?: boolean;
      targetLanguageOverride?: LangCode;
    },
  ): Promise<void> => {
    const runId = ++fileRunIdRef.current;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    translationScopeRef.current = null;
    pendingHydrateRef.current = null;
    hydratingRef.current = false;
    setHydrating(false);
    busyRef.current = false;
    setBusy(false);
    editDraftRef.current = "";
    setEditingCueIndex(null);
    setEditDraft("");
    setErrorDetail("");
    setBinaryPersistFailed(false);
    setSessionPersistFailed(pendingUnsavedEditsRef.current.size > 0);

    const parsed = parseSubtitleFile(fileName, rawText);
    if (!parsed.cues.length) {
      docHashRef.current = undefined;
      setDocHash(undefined);
      editedByAnchorRef.current = {};
      setEditedByAnchor({});
      machineByAnchorRef.current = {};
      setMachineByAnchor({});
      documentRef.current = parsed;
      setDocument(parsed);
      setErrorKey("noCues");
      return;
    }

    const bytes = utf8Encoder.encode(rawText);
    const hash = options?.knownDocHash ?? (await computeBytesSha256(bytes));
    if (runId !== fileRunIdRef.current) return;

    if (!options?.skipSaveBinary) {
      const binaryRes = await saveDocumentBinary({
        docHash: hash,
        docType: "subtitle",
        fileName,
        mimeType: "text/plain;charset=utf-8",
        bytes,
        now: nextPersistNow(),
      });
      if (runId !== fileRunIdRef.current) return;
      handleBinaryPersistResult(binaryRes);
    }

    const targetLang =
      options?.targetLanguageOverride ??
      (targetOverriddenRef.current
        ? selectedTargetRef.current
        : configRef.current?.targetLanguage ?? selectedTargetRef.current);

    const rawSession = await loadDocumentSession("subtitle", hash, targetLang);
    if (runId !== fileRunIdRef.current) return;
    const session = overlayPendingEditsOnSession(hash, targetLang, rawSession);

    const hydrated = hydrateSubtitleCuesFromSession(parsed.cues, session);
    const nextDoc: SubtitleFileDocument = {
      ...parsed,
      cues: hydrated.cues,
    };

    fileByteLengthRef.current = bytes.byteLength;
    docHashRef.current = hash;
    setDocHash(hash);
    hydratedTargetRef.current = targetLang;
    editedByAnchorRef.current = hydrated.editedByAnchor;
    setEditedByAnchor(hydrated.editedByAnchor);
    machineByAnchorRef.current = hydrated.machineByAnchor;
    setMachineByAnchor(hydrated.machineByAnchor);
    documentRef.current = nextDoc;
    setDocument(nextDoc);
    setErrorKey("");

    enqueueSessionSave(() =>
      saveDocumentSession({
        docType: "subtitle",
        docHash: hash,
        targetLanguage: targetLang,
        fileName,
        fileByteLength: bytes.byteLength,
        totalBlocks: parsed.cues.length,
        now: nextPersistNow(),
      }),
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
      docHashRef.current = undefined;
      setDocHash(undefined);
      documentRef.current = undefined;
      setDocument(undefined);
      setErrorKey("loadFailed");
      return;
    }
    try {
      const text = await readSubtitleText(file);
      if (runId !== fileRunIdRef.current) return;
      await openSubtitleText(text, file.name);
    } catch {
      if (runId !== fileRunIdRef.current) return;
      docHashRef.current = undefined;
      setDocHash(undefined);
      documentRef.current = undefined;
      setDocument(undefined);
      setErrorKey("loadFailed");
    }
  };

  const resumeRecentSubtitle = async (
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
    const rawText = utf8Decoder.decode(stored.bytes);
    await openSubtitleText(rawText, stored.fileName, {
      knownDocHash: stored.docHash,
      skipSaveBinary: true,
      targetLanguageOverride: resumeTarget,
    });
  };

  const removeRecentSubtitle = async (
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

  const startEditingCue = (index: number, currentTranslation?: string): void => {
    if (busyRef.current || hydratingRef.current) return;
    const initial = currentTranslation ?? "";
    editDraftRef.current = initial;
    setEditingCueIndex(index);
    setEditDraft(initial);
  };

  const cancelEditingCue = (): void => {
    editDraftRef.current = "";
    setEditingCueIndex(null);
    setEditDraft("");
  };

  const saveCueEdit = (index: number): void => {
    if (busyRef.current || hydratingRef.current) return;
    const nextText = editDraftRef.current.trim();
    if (!nextText) return;
    const currentDoc = documentRef.current;
    const cue = currentDoc?.cues[index];
    if (!currentDoc || !cue) return;

    const { anchorKey, scopeKey, textHash } = buildSubtitleCueAnchor(
      cue,
      index,
    );

    const nextEdited = {
      ...editedByAnchorRef.current,
      [anchorKey]: nextText,
    };
    editedByAnchorRef.current = nextEdited;
    setEditedByAnchor(nextEdited);

    const nextCues = currentDoc.cues.slice();
    nextCues[index] = { ...cue, translation: nextText };
    const nextDoc: SubtitleFileDocument = { ...currentDoc, cues: nextCues };
    documentRef.current = nextDoc;
    setDocument(nextDoc);

    setEditingCueIndex(null);
    setEditDraft("");

    const hash = docHashRef.current;
    if (hash) {
      const fallbackMachineText = machineByAnchorRef.current[anchorKey];
      enqueueBlockSave(
        {
          docHash: hash,
          targetLanguage: effectiveTarget,
          fileName: nextDoc.name,
          fileByteLength: fileByteLengthRef.current || undefined,
          totalBlocks: nextDoc.cues.length,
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

  const resetCueToMachine = (index: number): void => {
    if (busyRef.current || hydratingRef.current) return;
    const currentDoc = documentRef.current;
    const cue = currentDoc?.cues[index];
    if (!currentDoc || !cue) return;

    const { anchorKey, scopeKey, textHash } = buildSubtitleCueAnchor(
      cue,
      index,
    );
    const fallbackMachineText = machineByAnchorRef.current[anchorKey];

    const nextEdited = { ...editedByAnchorRef.current };
    delete nextEdited[anchorKey];
    editedByAnchorRef.current = nextEdited;
    setEditedByAnchor(nextEdited);

    const nextCues = currentDoc.cues.slice();
    const baseCue = stripCueTranslation(cue);
    nextCues[index] =
      fallbackMachineText !== undefined
        ? { ...baseCue, translation: fallbackMachineText }
        : baseCue;
    const nextDoc: SubtitleFileDocument = { ...currentDoc, cues: nextCues };
    documentRef.current = nextDoc;
    setDocument(nextDoc);

    if (editingCueIndex === index) {
      setEditingCueIndex(null);
      setEditDraft("");
    }

    const hash = docHashRef.current;
    if (hash) {
      enqueueBlockSave(
        {
          docHash: hash,
          targetLanguage: effectiveTarget,
          fileName: nextDoc.name,
          fileByteLength: fileByteLengthRef.current || undefined,
          totalBlocks: nextDoc.cues.length,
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

  const translateAll = async (): Promise<void> => {
    if (!documentRef.current || !configRef.current || busyRef.current) return;
    const expectedRunId = fileRunIdRef.current;
    if (pendingHydrateRef.current) {
      await pendingHydrateRef.current;
      if (expectedRunId !== fileRunIdRef.current || busyRef.current) return;
    }
    const initialDoc = documentRef.current;
    const latestConfig = configRef.current;
    if (!initialDoc || !initialDoc.cues.length || !latestConfig) return;

    const runId = ++fileRunIdRef.current;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    busyRef.current = true;
    setBusy(true);
    editDraftRef.current = "";
    setEditingCueIndex(null);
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
        initialDoc.cues.length > 0 &&
        initialDoc.cues.every((cue) => Boolean(cue.translation?.trim()));
      const shouldReset = scopeChanged || allTranslated;

      const inputCues: BilingualSubtitleCue[] = shouldReset
        ? prepareSubtitleCuesForRetranslate(
            initialDoc.cues,
            editedByAnchorRef.current,
          )
        : initialDoc.cues.map((cue, index) => {
            const { anchorKey } = buildSubtitleCueAnchor(cue, index);
            const lockedEdit = editedByAnchorRef.current[anchorKey];
            return typeof lockedEdit === "string"
              ? { ...cue, translation: lockedEdit }
              : { ...cue };
          });

      if (shouldReset) {
        const resetDoc: SubtitleFileDocument = {
          ...initialDoc,
          cues: inputCues,
        };
        documentRef.current = resetDoc;
        setDocument(resetDoc);
      }

      const prePopulatedAnchors = new Set<string>();
      inputCues.forEach((cue, index) => {
        if (cue.translation?.trim()) {
          prePopulatedAnchors.add(buildSubtitleCueAnchor(cue, index).anchorKey);
        }
      });

      translationScopeRef.current = {
        service: effectiveService,
        targetLanguage: targetLang,
      };

      const activeHash = docHashRef.current;
      const persistedMachineTexts = new Map<string, string>();

      const applyCueUpdatesAndPersist = (
        baseCues: readonly BilingualSubtitleCue[],
        incomingPartial: readonly BilingualSubtitleCue[],
      ): BilingualSubtitleCue[] => {
        const machineBlocks: IncomingMachineBlock[] = [];
        let machineMapChanged = false;
        const nextMachineMap = { ...machineByAnchorRef.current };

        const merged = baseCues.map((cue, index) => {
          const candidate = incomingPartial[index] ?? cue;
          const { anchorKey, scopeKey, textHash } = buildSubtitleCueAnchor(
            candidate,
            index,
          );
          if (
            !prePopulatedAnchors.has(anchorKey) &&
            candidate.translation !== undefined &&
            candidate.translation.trim().length > 0
          ) {
            if (nextMachineMap[anchorKey] !== candidate.translation) {
              nextMachineMap[anchorKey] = candidate.translation;
              machineMapChanged = true;
            }
            if (persistedMachineTexts.get(anchorKey) !== candidate.translation) {
              persistedMachineTexts.set(anchorKey, candidate.translation);
              machineBlocks.push({
                anchorKey,
                scopeKey,
                textHash,
                machineText: candidate.translation,
                serviceId: effectiveService,
              });
            }
          }
          const lockedEdit = editedByAnchorRef.current[anchorKey];
          if (typeof lockedEdit === "string") {
            return { ...candidate, translation: lockedEdit };
          }
          return candidate;
        });

        if (machineMapChanged) {
          machineByAnchorRef.current = nextMachineMap;
          setMachineByAnchor(nextMachineMap);
        }

        if (activeHash && machineBlocks.length > 0) {
          enqueueBlockSave(
            {
              docHash: activeHash,
              targetLanguage: targetLang,
              fileName: initialDoc.name,
              fileByteLength: fileByteLengthRef.current || undefined,
              totalBlocks: initialDoc.cues.length,
            },
            { machineBlocks },
          );
        }

        return merged;
      };

      const cues = await translateSubtitleFileCues(
        inputCues,
        effectiveConfig,
        undefined,
        (partial) => {
          if (runId !== fileRunIdRef.current) return;
          setDocument((current) => {
            if (!current) return current;
            const nextCues = applyCueUpdatesAndPersist(current.cues, partial);
            const nextDoc = { ...current, cues: nextCues };
            documentRef.current = nextDoc;
            return nextDoc;
          });
        },
        controller.signal,
      );

      if (runId !== fileRunIdRef.current) return;
      setDocument((current) => {
        const baseDoc = current ?? initialDoc;
        const nextCues = applyCueUpdatesAndPersist(baseDoc.cues, cues);
        const nextDoc = { ...baseDoc, cues: nextCues };
        documentRef.current = nextDoc;
        return nextDoc;
      });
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
      if (runId === fileRunIdRef.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  };

  const error = errorDetail || (errorKey ? t(errorKey, locale) : "");
  const translatedCount =
    document?.cues.filter((cue) => Boolean(cue.translation?.trim())).length ??
    0;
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
              disabled={busy || hydrating}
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
            id="subtitle-target-language"
            name="targetLanguage"
            class="sub-select sub-select-lang"
            aria-label={subtitleSharedLabel("popup.targetLanguage", locale)}
            title={subtitleSharedLabel("popup.targetLanguage", locale)}
            value={selectedTarget}
            disabled={busy || hydrating}
            onChange={(event) => {
              switchTargetLanguage(event.currentTarget.value as LangCode, true);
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
            disabled={!document?.cues.length || !config || busy || hydrating}
            onClick={() => void translateAll()}
          >
            {busy ? t("translating", locale) : t("translate", locale)}
          </button>
          <button
            type="button"
            disabled={!document || !translated || busy || hydrating}
            onClick={() => document && download(document, "bilingual")}
          >
            {t("downloadBilingual", locale)}
          </button>
          <button
            type="button"
            disabled={!document || !translated || busy || hydrating}
            onClick={() => document && download(document, "translation-only")}
          >
            {t("downloadTranslation", locale)}
          </button>
        </div>
      </section>

      {quotaWarning && (
        <p class="sub-warning" role="status">
          {t("quotaExceededWarning", locale)}
        </p>
      )}

      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}

      {!document ? (
        <>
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

          {recentSessions.length > 0 && (
            <section
              class="sub-recent-card"
              aria-label={t("recentSubtitlesTitle", locale)}
            >
              <div class="sub-recent-header">
                <h2>{t("recentSubtitlesTitle", locale)}</h2>
                <span class="sub-pill">{recentSessions.length}</span>
              </div>
              <ul class="sub-recent-list">
                {recentSessions.map((item) => (
                  <li key={item.docHash} class="sub-recent-item">
                    <div class="sub-recent-info">
                      <span class="sub-recent-name" title={item.fileName}>
                        {item.fileName}
                      </span>
                      <span class="sub-pill">
                        {subtitleLanguageName(item.targetLanguage, locale)}
                      </span>
                      <span class="sub-pill">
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
                        <span class="sub-edited-badge">
                          {t("recentEditedMeta", locale, {
                            count: item.editedCount,
                          })}
                        </span>
                      )}
                    </div>
                    <div class="sub-recent-actions">
                      {item.hasStoredBinary ? (
                        <button
                          type="button"
                          class="btn-primary sub-btn-sm"
                          onClick={() => void resumeRecentSubtitle(item)}
                        >
                          {t("recentResume", locale)}
                        </button>
                      ) : (
                        <span class="sub-recent-hint">
                          {t("recentReselectHint", locale)}
                        </span>
                      )}
                      <button
                        type="button"
                        class="sub-icon-delete"
                        aria-label={`${t("recentDelete", locale)}: ${item.fileName}`}
                        title={t("recentDelete", locale)}
                        onClick={() => void removeRecentSubtitle(item)}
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
              <span class="sub-format-pill">
                {document.format.toUpperCase()}
              </span>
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
                {document.cues.map((cue, index) => {
                  const { anchorKey } = buildSubtitleCueAnchor(cue, index);
                  const isEdited = Object.prototype.hasOwnProperty.call(
                    editedByAnchor,
                    anchorKey,
                  );
                  const isEditing = editingCueIndex === index;

                  return (
                    <tr key={`${cue.start}-${index}`}>
                      <td class="cell-time">
                        <span>{cueTime(cue.start)}</span>
                        <span class="cell-time-end">{cueTime(cue.end)}</span>
                      </td>
                      <td class="cell-source">{cue.text}</td>
                      <td
                        class={`cell-translation${cue.translation ? " cell-translation-filled" : ""}`}
                      >
                        {isEditing ? (
                          <div class="sub-inline-editor">
                            <textarea
                              class="sub-edit-textarea"
                              value={editDraft}
                              aria-label={t("editCue", locale)}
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
                                  saveCueEdit(index);
                                } else if (event.key === "Escape") {
                                  event.preventDefault();
                                  cancelEditingCue();
                                }
                              }}
                            />
                            <div class="sub-edit-actions">
                              <button
                                type="button"
                                class="btn-primary sub-btn-sm"
                                disabled={!editDraft.trim()}
                                onClick={() => saveCueEdit(index)}
                              >
                                {t("saveEdit", locale)}
                              </button>
                              <button
                                type="button"
                                class="sub-btn-sm"
                                onClick={cancelEditingCue}
                              >
                                {t("cancelEdit", locale)}
                              </button>
                              {isEdited && (
                                <button
                                  type="button"
                                  class="sub-btn-sm"
                                  onClick={() => resetCueToMachine(index)}
                                >
                                  {t("restoreMachine", locale)}
                                </button>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div class="sub-cue-trans-row">
                            <span
                              class="sub-cue-trans-text"
                              style={
                                busy || hydrating
                                  ? { cursor: "default" }
                                  : undefined
                              }
                              onClick={() => {
                                if (!busy && !hydrating) {
                                  startEditingCue(index, cue.translation);
                                }
                              }}
                            >
                              {cue.translation ?? ""}
                            </span>
                            <div class="sub-cue-controls">
                              {isEdited && (
                                <>
                                  <span class="sub-edited-badge">
                                    {t("editedBadge", locale)}
                                  </span>
                                  <button
                                    type="button"
                                    class="sub-cue-action-btn"
                                    disabled={busy || hydrating}
                                    onClick={() => resetCueToMachine(index)}
                                  >
                                    {t("restoreMachine", locale)}
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                class="sub-cue-action-btn"
                                disabled={busy || hydrating}
                                onClick={() =>
                                  startEditingCue(index, cue.translation)
                                }
                              >
                                {t("editCue", locale)}
                              </button>
                            </div>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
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
