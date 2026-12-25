import {
  buildDocumentSessionKey,
  sanitizeDocumentSourceUrl,
} from "./fingerprint";
import {
  DOCUMENT_BINARIES_STORE,
  DOCUMENT_SESSION_DB_NAME,
  DOCUMENT_SESSION_DB_VERSION,
  DOCUMENT_SESSIONS_STORE,
  MAX_BINARY_FILE_BYTES,
  MAX_BINARY_FILES,
  MAX_BINARY_TOTAL_BYTES,
  type DocumentKind,
  type DocumentSessionRecord,
  type DocumentSessionStorageStats,
  type DocumentSessionStore,
  type DocumentSessionStoreOptions,
  type DocumentSessionSummary,
  type IncomingMachineBlock,
  type ListRecentDocumentSessionsOptions,
  type MatchBlockRecordOptions,
  type MergeMachineBlocksOptions,
  type PersistResult,
  type SaveDocumentBinaryInput,
  type SaveDocumentSessionInput,
  type SessionBlockRecord,
  type StoredDocumentBinary,
  type UserEditedBlockInput,
} from "./types";

type ExtensionIncognitoGlobal = typeof globalThis & {
  chrome?: {
    extension?: {
      inIncognitoContext?: boolean;
    };
  };
  browser?: {
    extension?: {
      inIncognitoContext?: boolean;
    };
  };
};

const EMPTY_STORAGE_STATS: DocumentSessionStorageStats = {
  sessionCount: 0,
  documentCount: 0,
  editedBlockCount: 0,
  binaryCount: 0,
  binaryTotalBytes: 0,
};

/** Detects whether the current extension runtime is executing in an incognito/private window. */
export function isExtensionIncognitoContext(): boolean {
  const g = globalThis as ExtensionIncognitoGlobal;
  return (
    g.chrome?.extension?.inIncognitoContext === true ||
    g.browser?.extension?.inIncognitoContext === true
  );
}

/** Checks whether an unknown error represents an IndexedDB storage quota failure. */
export function isQuotaExceededError(error: unknown): boolean {
  let current: unknown = error;
  for (
    let depth = 0;
    depth < 4 && typeof current === "object" && current !== null;
    depth += 1
  ) {
    const candidate = current as {
      name?: unknown;
      code?: unknown;
      cause?: unknown;
    };
    if (
      candidate.name === "QuotaExceededError" ||
      candidate.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
      candidate.code === 22 ||
      candidate.code === 1014
    ) {
      return true;
    }
    current = candidate.cause;
  }
  return false;
}

function isStaleConnectionError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  return (error as { name?: unknown }).name === "InvalidStateError";
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (
    typeof error === "object" &&
    error !== null &&
    typeof (error as { message?: unknown }).message === "string"
  ) {
    return (error as { message: string }).message;
  }
  return String(error);
}

function defaultMimeTypeForKind(docType: DocumentKind): string {
  switch (docType) {
    case "pdf":
      return "application/pdf";
    case "epub":
      return "application/epub+zip";
    case "subtitle":
      return "text/plain";
  }
}

function toIsolatedUint8Array(bytes: Uint8Array | ArrayBuffer): Uint8Array {
  if (ArrayBuffer.isView(bytes)) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return copy;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(new Uint8Array(bytes));
  return copy;
}

function cloneBlockRecord(record: SessionBlockRecord): SessionBlockRecord {
  const cloned: SessionBlockRecord = {
    anchorKey: record.anchorKey,
    textHash: record.textHash,
    updatedAt: record.updatedAt,
  };
  if (record.scopeKey !== undefined) cloned.scopeKey = record.scopeKey;
  if (record.machineText !== undefined) cloned.machineText = record.machineText;
  if (record.editedText !== undefined) cloned.editedText = record.editedText;
  if (record.serviceId !== undefined) cloned.serviceId = record.serviceId;
  return cloned;
}

function cloneBlocksMap(
  blocks: Record<string, SessionBlockRecord>,
): Record<string, SessionBlockRecord> {
  const out: Record<string, SessionBlockRecord> = {};
  for (const [key, record] of Object.entries(blocks)) {
    out[key] = cloneBlockRecord(record);
  }
  return out;
}

function cloneSessionRecord(
  record: DocumentSessionRecord,
): DocumentSessionRecord {
  return {
    ...record,
    blocks: cloneBlocksMap(record.blocks),
  };
}

function toSessionSummary(
  record: DocumentSessionRecord,
): DocumentSessionSummary {
  const summary: DocumentSessionSummary = {
    sessionKey: record.sessionKey,
    docType: record.docType,
    docHash: record.docHash,
    targetLanguage: record.targetLanguage,
    fileName: record.fileName,
    translatedCount: record.translatedCount,
    editedCount: record.editedCount,
    hasStoredBinary: record.hasStoredBinary,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
  if (record.fileByteLength !== undefined) {
    summary.fileByteLength = record.fileByteLength;
  }
  if (record.sourceUrl !== undefined) {
    summary.sourceUrl = record.sourceUrl;
  }
  if (record.currentPage !== undefined) {
    summary.currentPage = record.currentPage;
  }
  if (record.selectedChapterIdx !== undefined) {
    summary.selectedChapterIdx = record.selectedChapterIdx;
  }
  if (record.scrollRatio !== undefined) {
    summary.scrollRatio = record.scrollRatio;
  }
  if (record.viewMode !== undefined) {
    summary.viewMode = record.viewMode;
  }
  if (record.fontScale !== undefined) {
    summary.fontScale = record.fontScale;
  }
  if (record.autoFollow !== undefined) {
    summary.autoFollow = record.autoFollow;
  }
  if (record.totalBlocks !== undefined) {
    summary.totalBlocks = record.totalBlocks;
  }
  return summary;
}

function cloneStoredBinary(
  record: StoredDocumentBinary,
): StoredDocumentBinary {
  return {
    ...record,
    bytes: toIsolatedUint8Array(record.bytes),
  };
}

/** Returns user `editedText` when present, falling back to `machineText`. */
export function getEffectiveBlockText(
  record?: SessionBlockRecord | null,
): string | undefined {
  return record?.editedText ?? record?.machineText;
}

/** Returns true when a block carries a user manual revision (`editedText`). */
export function isBlockEdited(record?: SessionBlockRecord | null): boolean {
  return typeof record?.editedText === "string";
}

function isSameAnchorScope(
  targetAnchorKey: string,
  candidateAnchorKey: string,
  targetScopeKey: string,
  knownScopeByAnchor: ReadonlyMap<string, string | undefined>,
): boolean {
  const knownScope = knownScopeByAnchor.get(candidateAnchorKey);
  if (knownScope !== undefined) {
    return knownScope === targetScopeKey;
  }
  const targetSep = targetAnchorKey.indexOf("#");
  const candidateSep = candidateAnchorKey.indexOf("#");
  if (targetSep > 0 && candidateSep > 0) {
    return (
      targetAnchorKey.slice(0, targetSep) ===
      candidateAnchorKey.slice(0, candidateSep)
    );
  }
  return true;
}

function countSameHashInActiveScope(
  activeScopeAnchors: ReadonlySet<string>,
  targetAnchorKey: string,
  targetScopeKey: string,
  textHash: string,
  blocks: Record<string, SessionBlockRecord>,
  incomingByAnchor?: ReadonlyMap<string, IncomingMachineBlock>,
): number {
  const knownScopeByAnchor = new Map<string, string | undefined>();
  for (const [key, rec] of Object.entries(blocks)) {
    if (rec.scopeKey !== undefined) {
      knownScopeByAnchor.set(key, rec.scopeKey);
    }
  }
  if (incomingByAnchor) {
    for (const [key, item] of incomingByAnchor.entries()) {
      if (item.scopeKey !== undefined) {
        knownScopeByAnchor.set(key, item.scopeKey);
      }
    }
  }

  let count = 1;
  const suffix = textHash ? `:${textHash}` : "";
  for (const activeKey of activeScopeAnchors) {
    if (activeKey === targetAnchorKey) {
      continue;
    }
    if (
      !isSameAnchorScope(
        targetAnchorKey,
        activeKey,
        targetScopeKey,
        knownScopeByAnchor,
      )
    ) {
      continue;
    }
    const knownHash =
      incomingByAnchor?.get(activeKey)?.textHash ?? blocks[activeKey]?.textHash;
    const matchesHash =
      knownHash !== undefined
        ? knownHash === textHash
        : suffix.length > 1 && activeKey.endsWith(suffix);
    if (matchesHash) {
      count += 1;
    }
  }
  return count;
}

/**
 * Resolves a stored block record using two-tier matching:
 * 1. Exact `blocks[anchorKey]` lookup.
 * 2. Unique fallback match within the same `scopeKey` having identical `textHash`,
 *    rejecting any candidate whose `anchorKey` is still live in `options.activeAnchors`
 *    and declining fallback whenever `duplicateTextCountInScope > 1`.
 */
export function matchBlockRecord(
  blocks: Record<string, SessionBlockRecord>,
  anchorKey: string,
  textHash: string,
  scopeKey?: string,
  options?: MatchBlockRecordOptions,
): SessionBlockRecord | undefined {
  const exact = blocks[anchorKey];
  if (exact) {
    return exact;
  }
  if (!scopeKey) {
    return undefined;
  }

  const sameHashCount =
    options?.duplicateTextCountInScope ?? options?.scopeSameHashCount;
  if (sameHashCount !== undefined && sameHashCount > 1) {
    return undefined;
  }

  const liveAnchors = options?.activeAnchors ?? options?.activeScopeAnchors;

  let matched: SessionBlockRecord | undefined;
  for (const candidate of Object.values(blocks)) {
    if (candidate.scopeKey === scopeKey && candidate.textHash === textHash) {
      if (liveAnchors?.has(candidate.anchorKey)) {
        // Candidate is still live at its own anchorKey (also proving duplicate textHash in scope).
        return undefined;
      }
      if (matched !== undefined) {
        // Ambiguous duplicate source text within the same scope; decline fallback.
        return undefined;
      }
      matched = candidate;
    }
  }
  return matched;
}

/**
 * Merges incoming machine translation outputs into an existing block map.
 * Updates `machineText` and `serviceId` while strictly preserving any existing `editedText`.
 * Operates strictly by exact `anchorKey` unless `options.activeScopeAnchors` proves an old
 * anchor is orphaned and `textHash` occurs strictly once in that scope.
 */
export function mergeMachineBlocks(
  existing: Record<string, SessionBlockRecord>,
  incoming: ReadonlyArray<IncomingMachineBlock>,
  nowOrOptions?: number | MergeMachineBlocksOptions,
  maybeOptions?: MergeMachineBlocksOptions,
): Record<string, SessionBlockRecord> {
  const timestamp =
    typeof nowOrOptions === "number"
      ? nowOrOptions
      : (nowOrOptions?.now ?? maybeOptions?.now ?? Date.now());
  const options =
    typeof nowOrOptions === "object" && nowOrOptions !== null
      ? nowOrOptions
      : maybeOptions;
  const activeScopeAnchors = options?.activeScopeAnchors;

  const next = cloneBlocksMap(existing);
  const incomingByAnchor = new Map<string, IncomingMachineBlock>();
  const scopedHashCounts = new Map<string, number>();

  for (const item of incoming) {
    incomingByAnchor.set(item.anchorKey, item);
    if (item.scopeKey) {
      const composite = `${item.scopeKey}\u0000${item.textHash}`;
      scopedHashCounts.set(
        composite,
        (scopedHashCounts.get(composite) ?? 0) + 1,
      );
    }
  }

  for (const item of incoming) {
    let prev = next[item.anchorKey];
    if (
      prev === undefined &&
      activeScopeAnchors !== undefined &&
      item.scopeKey &&
      scopedHashCounts.get(`${item.scopeKey}\u0000${item.textHash}`) === 1
    ) {
      const activeSameHashCount = countSameHashInActiveScope(
        activeScopeAnchors,
        item.anchorKey,
        item.scopeKey,
        item.textHash,
        next,
        incomingByAnchor,
      );
      if (activeSameHashCount === 1) {
        const fallback = matchBlockRecord(
          next,
          item.anchorKey,
          item.textHash,
          item.scopeKey,
          {
            activeAnchors: activeScopeAnchors,
            duplicateTextCountInScope: activeSameHashCount,
          },
        );
        if (
          fallback !== undefined &&
          !activeScopeAnchors.has(fallback.anchorKey) &&
          !incomingByAnchor.has(fallback.anchorKey)
        ) {
          delete next[fallback.anchorKey];
          prev = fallback;
        }
      }
    }

    const record: SessionBlockRecord = {
      anchorKey: item.anchorKey,
      textHash: item.textHash,
      machineText: item.machineText,
      updatedAt: timestamp,
    };
    const scopeKey = item.scopeKey ?? prev?.scopeKey;
    if (scopeKey !== undefined) {
      record.scopeKey = scopeKey;
    }
    if (item.serviceId !== undefined) {
      record.serviceId = item.serviceId;
    }
    if (typeof prev?.editedText === "string") {
      record.editedText = prev.editedText;
    }
    next[item.anchorKey] = record;
  }
  return next;
}

/**
 * Sets or clears (`editedText: null`) a user's manual revision on a block.
 * When cleared, restores `machineText`; if neither `machineText` nor `editedText`
 * remains, removes the block entry cleanly.
 * Operates strictly by exact `anchorKey` unless `input.activeScopeAnchors` proves
 * an old anchor is orphaned and `textHash` occurs strictly once in that scope.
 */
export function setUserEditedBlock(
  existing: Record<string, SessionBlockRecord>,
  input: UserEditedBlockInput,
  now = Date.now(),
): Record<string, SessionBlockRecord> {
  const next = cloneBlocksMap(existing);
  let prev = next[input.anchorKey];

  if (
    prev === undefined &&
    input.activeScopeAnchors !== undefined &&
    input.scopeKey
  ) {
    const inferredCount = countSameHashInActiveScope(
      input.activeScopeAnchors,
      input.anchorKey,
      input.scopeKey,
      input.textHash,
      next,
    );
    const sameHashCount = Math.max(
      inferredCount,
      input.duplicateTextCountInScope ?? 1,
    );
    if (sameHashCount === 1) {
      const fallback = matchBlockRecord(
        next,
        input.anchorKey,
        input.textHash,
        input.scopeKey,
        {
          activeAnchors: input.activeScopeAnchors,
          duplicateTextCountInScope: sameHashCount,
        },
      );
      if (
        fallback !== undefined &&
        !input.activeScopeAnchors.has(fallback.anchorKey)
      ) {
        delete next[fallback.anchorKey];
        prev = fallback;
      }
    }
  }

  const machineText = prev?.machineText ?? input.fallbackMachineText;
  const scopeKey = input.scopeKey ?? prev?.scopeKey;

  if (input.editedText === null) {
    if (machineText === undefined) {
      delete next[input.anchorKey];
      return next;
    }
    const restored: SessionBlockRecord = {
      anchorKey: input.anchorKey,
      textHash: input.textHash,
      machineText,
      updatedAt: now,
    };
    if (scopeKey !== undefined) restored.scopeKey = scopeKey;
    if (prev?.serviceId !== undefined) restored.serviceId = prev.serviceId;
    next[input.anchorKey] = restored;
    return next;
  }

  const edited: SessionBlockRecord = {
    anchorKey: input.anchorKey,
    textHash: input.textHash,
    editedText: input.editedText,
    updatedAt: now,
  };
  if (scopeKey !== undefined) edited.scopeKey = scopeKey;
  if (machineText !== undefined) edited.machineText = machineText;
  if (prev?.serviceId !== undefined) edited.serviceId = prev.serviceId;
  next[input.anchorKey] = edited;
  return next;
}

function computeBlockCounts(blocks: Record<string, SessionBlockRecord>): {
  translatedCount: number;
  editedCount: number;
} {
  let translatedCount = 0;
  let editedCount = 0;
  for (const block of Object.values(blocks)) {
    if (getEffectiveBlockText(block) !== undefined) {
      translatedCount += 1;
    }
    if (isBlockEdited(block)) {
      editedCount += 1;
    }
  }
  return { translatedCount, editedCount };
}

function buildNextSessionRecord(
  existing: DocumentSessionRecord | undefined,
  input: SaveDocumentSessionInput,
  hasStoredBinary: boolean,
  timestamp: number,
): DocumentSessionRecord {
  const sessionKey = buildDocumentSessionKey(
    input.docType,
    input.docHash,
    input.targetLanguage,
  );

  let blocks =
    input.blocks !== undefined
      ? cloneBlocksMap(input.blocks)
      : existing
        ? cloneBlocksMap(existing.blocks)
        : {};

  if (input.machineBlocks && input.machineBlocks.length > 0) {
    blocks = mergeMachineBlocks(blocks, input.machineBlocks, timestamp, {
      activeScopeAnchors: input.activeScopeAnchors,
    });
  }
  if (input.userEdit) {
    blocks = setUserEditedBlock(blocks, input.userEdit, timestamp);
  }

  const { translatedCount, editedCount } = computeBlockCounts(blocks);

  const sanitizedUrl =
    input.sourceUrl !== undefined
      ? sanitizeDocumentSourceUrl(input.sourceUrl)
      : existing?.sourceUrl;

  const record: DocumentSessionRecord = {
    sessionKey,
    docType: input.docType,
    docHash: input.docHash,
    targetLanguage: input.targetLanguage,
    fileName: input.fileName ?? existing?.fileName ?? "untitled",
    translatedCount,
    editedCount,
    hasStoredBinary,
    blocks,
    createdAt: existing?.createdAt ?? timestamp,
    updatedAt: timestamp,
  };

  const fileByteLength = input.fileByteLength ?? existing?.fileByteLength;
  if (fileByteLength !== undefined) record.fileByteLength = fileByteLength;

  if (sanitizedUrl !== undefined) record.sourceUrl = sanitizedUrl;

  const currentPage = input.currentPage ?? existing?.currentPage;
  if (currentPage !== undefined) record.currentPage = currentPage;

  const selectedChapterIdx =
    input.selectedChapterIdx ?? existing?.selectedChapterIdx;
  if (selectedChapterIdx !== undefined) {
    record.selectedChapterIdx = selectedChapterIdx;
  }

  const scrollRatio = input.scrollRatio ?? existing?.scrollRatio;
  if (scrollRatio !== undefined) record.scrollRatio = scrollRatio;

  const viewMode = input.viewMode ?? existing?.viewMode;
  if (viewMode !== undefined) record.viewMode = viewMode;

  const fontScale = input.fontScale ?? existing?.fontScale;
  if (fontScale !== undefined) record.fontScale = fontScale;

  const autoFollow = input.autoFollow ?? existing?.autoFollow;
  if (autoFollow !== undefined) record.autoFollow = autoFollow;

  const totalBlocks = input.totalBlocks ?? existing?.totalBlocks;
  if (totalBlocks !== undefined) record.totalBlocks = totalBlocks;

  return record;
}

function selectBinariesToEvict(
  existingBinaries: readonly StoredDocumentBinary[],
  incomingDocHash: string,
  incomingByteLength: number,
  maxFiles: number,
  maxTotalBytes: number,
): string[] {
  const others = existingBinaries
    .filter((entry) => entry.docHash !== incomingDocHash)
    .sort((a, b) => {
      if (a.updatedAt !== b.updatedAt) return a.updatedAt - b.updatedAt;
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
      return a.docHash.localeCompare(b.docHash);
    });

  let otherBytes = 0;
  for (const item of others) {
    otherBytes += item.byteLength;
  }

  const evicted: string[] = [];
  let idx = 0;
  while (
    idx < others.length &&
    (others.length - idx + 1 > maxFiles ||
      otherBytes + incomingByteLength > maxTotalBytes)
  ) {
    const victim = others[idx]!;
    evicted.push(victim.docHash);
    otherBytes -= victim.byteLength;
    idx += 1;
  }

  return evicted;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed."));
  });
}

function safeRequestResult<T>(request: IDBRequest<T>): Promise<T> {
  const promise = requestResult(request);
  // Attach a no-op handler immediately so sibling request/tx aborts never emit UnhandledPromiseRejection.
  promise.catch(() => undefined);
  return promise;
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  const promise = new Promise<void>((resolve, reject) => {
    let settled = false;
    let requestError: unknown;
    const fail = (err: unknown): void => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    transaction.oncomplete = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    transaction.onabort = (event) => {
      const targetErr = (event?.target as IDBRequest | null)?.error;
      fail(
        transaction.error ??
          requestError ??
          targetErr ??
          new Error("IndexedDB transaction aborted."),
      );
    };
    transaction.onerror = (event) => {
      const targetErr = (event?.target as IDBRequest | null)?.error;
      requestError = transaction.error ?? targetErr;
      fail(
        transaction.error ??
          targetErr ??
          new Error("IndexedDB transaction failed."),
      );
    };
  });
  promise.catch(() => undefined);
  return promise;
}

async function settleTransaction(
  writeRequests: readonly Promise<unknown>[],
  done: Promise<void>,
): Promise<void> {
  const outcomes = await Promise.allSettled([...writeRequests, done]);
  let firstError: unknown;
  for (const outcome of outcomes) {
    if (outcome.status === "rejected") {
      if (isQuotaExceededError(outcome.reason)) {
        throw outcome.reason;
      }
      if (firstError === undefined) {
        firstError = outcome.reason;
      }
    }
  }
  if (firstError !== undefined) {
    throw firstError;
  }
}

function readAllRecords<T>(store: IDBObjectStore): Promise<T[]> {
  if (typeof store.getAll === "function") {
    return safeRequestResult(store.getAll() as IDBRequest<T[]>);
  }
  return new Promise<T[]>((resolve, reject) => {
    const items: T[] = [];
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(items);
        return;
      }
      items.push(cursor.value as T);
      cursor.continue();
    };
    req.onerror = () =>
      reject(req.error ?? new Error("IndexedDB cursor scan failed."));
  });
}

async function readSessionsByDocHash(
  store: IDBObjectStore,
  docHash: string,
): Promise<DocumentSessionRecord[]> {
  if (
    store.indexNames &&
    typeof store.indexNames.contains === "function" &&
    store.indexNames.contains("docHash") &&
    typeof store.index === "function"
  ) {
    const idx = store.index("docHash");
    if (typeof idx.getAll === "function") {
      return safeRequestResult(
        idx.getAll(docHash) as IDBRequest<DocumentSessionRecord[]>,
      );
    }
  }
  const all = await readAllRecords<DocumentSessionRecord>(store);
  return all.filter((session) => session.docHash === docHash);
}

class DocumentSessionStoreImpl implements DocumentSessionStore {
  private readonly databaseFactory: IDBFactory | null;
  private readonly databaseName: string;
  private readonly isIncognitoOption?: boolean | (() => boolean);
  private readonly simulateQuotaOption?: boolean | (() => boolean);
  private readonly maxBinaryFileBytes: number;
  private readonly maxBinaryFiles: number;
  private readonly maxBinaryTotalBytes: number;
  private readonly nowFn: () => number;

  private databasePromise?: Promise<IDBDatabase>;
  private writeChain: Promise<void> = Promise.resolve();
  private readonly memorySessions = new Map<string, DocumentSessionRecord>();
  private readonly memoryBinaries = new Map<string, StoredDocumentBinary>();

  constructor(options: DocumentSessionStoreOptions = {}) {
    this.databaseFactory =
      options.indexedDB === undefined
        ? typeof globalThis.indexedDB === "undefined"
          ? null
          : globalThis.indexedDB
        : options.indexedDB;
    this.databaseName = options.databaseName ?? DOCUMENT_SESSION_DB_NAME;
    this.isIncognitoOption = options.isIncognito;
    this.simulateQuotaOption = options.simulateQuotaExceeded;
    this.maxBinaryFileBytes = Math.max(
      0,
      Math.floor(options.maxBinaryFileBytes ?? MAX_BINARY_FILE_BYTES),
    );
    this.maxBinaryFiles = Math.max(
      0,
      Math.floor(options.maxBinaryFiles ?? MAX_BINARY_FILES),
    );
    this.maxBinaryTotalBytes = Math.max(
      0,
      Math.floor(options.maxBinaryTotalBytes ?? MAX_BINARY_TOTAL_BYTES),
    );
    this.nowFn = options.now ?? (() => Date.now());
  }

  private enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writeChain.then(task, task);
    this.writeChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private checkIncognito(): boolean {
    if (typeof this.isIncognitoOption === "function") {
      return this.isIncognitoOption();
    }
    if (typeof this.isIncognitoOption === "boolean") {
      return this.isIncognitoOption;
    }
    return isExtensionIncognitoContext();
  }

  private checkSimulatedQuota(): boolean {
    if (typeof this.simulateQuotaOption === "function") {
      return this.simulateQuotaOption();
    }
    return this.simulateQuotaOption === true;
  }

  private makeSimulatedQuotaError(): Error {
    const err = new Error("Simulated storage quota exceeded.");
    err.name = "QuotaExceededError";
    return err;
  }

  private openDatabase(): Promise<IDBDatabase> {
    if (!this.databaseFactory) {
      return Promise.reject(new Error("IndexedDB unavailable."));
    }
    if (this.databasePromise) {
      return this.databasePromise;
    }

    const databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = this.databaseFactory?.open(
        this.databaseName,
        DOCUMENT_SESSION_DB_VERSION,
      );
      if (!request) {
        reject(new Error("IndexedDB unavailable."));
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DOCUMENT_SESSIONS_STORE)) {
          const sessionStore = db.createObjectStore(DOCUMENT_SESSIONS_STORE, {
            keyPath: "sessionKey",
          });
          sessionStore.createIndex("docHash", "docHash", { unique: false });
          sessionStore.createIndex("updatedAt", "updatedAt", { unique: false });
          sessionStore.createIndex("docType", "docType", { unique: false });
        }
        if (!db.objectStoreNames.contains(DOCUMENT_BINARIES_STORE)) {
          const binaryStore = db.createObjectStore(DOCUMENT_BINARIES_STORE, {
            keyPath: "docHash",
          });
          binaryStore.createIndex("updatedAt", "updatedAt", { unique: false });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onclose = () => {
          if (this.databasePromise === databasePromise) {
            this.databasePromise = undefined;
          }
        };
        db.onversionchange = () => {
          db.close();
          if (this.databasePromise === databasePromise) {
            this.databasePromise = undefined;
          }
        };
        resolve(db);
      };
      request.onerror = () =>
        reject(
          request.error ??
            new Error("Could not open document session database."),
        );
      request.onblocked = () =>
        reject(new Error("Document session database upgrade was blocked."));
    }).catch((error) => {
      if (this.databasePromise === databasePromise) {
        this.databasePromise = undefined;
      }
      throw error;
    });

    this.databasePromise = databasePromise;
    return databasePromise;
  }

  private async withDatabase<T>(
    operation: (database: IDBDatabase) => Promise<T>,
  ): Promise<T> {
    let database: IDBDatabase | undefined;
    try {
      database = await this.openDatabase();
      return await operation(database);
    } catch (error) {
      if (
        this.databaseFactory &&
        database !== undefined &&
        !isQuotaExceededError(error) &&
        isStaleConnectionError(error)
      ) {
        try {
          database.close();
        } catch {
          // Ignore errors when closing a stale or already-closed IDB handle.
        }
        this.databasePromise = undefined;
        const reopened = await this.openDatabase();
        return await operation(reopened);
      }
      throw error;
    }
  }

  private handleWriteError(error: unknown): PersistResult {
    if (isQuotaExceededError(error)) {
      return {
        persisted: false,
        reason: "quota_exceeded",
        errorMessage: getErrorMessage(error),
      };
    }
    return {
      persisted: false,
      reason: "storage_error",
      errorMessage: getErrorMessage(error),
    };
  }

  async saveDocumentSession(
    input: SaveDocumentSessionInput,
  ): Promise<PersistResult> {
    if (this.checkIncognito()) {
      return { persisted: false, reason: "incognito" };
    }

    return this.enqueueWrite(async () => {
      if (this.checkIncognito()) {
        return { persisted: false, reason: "incognito" };
      }
      if (this.checkSimulatedQuota()) {
        return this.handleWriteError(this.makeSimulatedQuotaError());
      }

      const timestamp = input.now ?? this.nowFn();
      const sessionKey = buildDocumentSessionKey(
        input.docType,
        input.docHash,
        input.targetLanguage,
      );

      if (!this.databaseFactory) {
        const existing = this.memorySessions.get(sessionKey);
        const hasStoredBinary = this.memoryBinaries.has(input.docHash);
        const next = buildNextSessionRecord(
          existing,
          input,
          hasStoredBinary,
          timestamp,
        );
        this.memorySessions.set(sessionKey, next);
        return { persisted: true };
      }

      try {
        await this.withDatabase(async (database) => {
          const tx = database.transaction(
            [DOCUMENT_SESSIONS_STORE, DOCUMENT_BINARIES_STORE],
            "readwrite",
          );
          const done = transactionDone(tx);

          const sessionsStore = tx.objectStore(DOCUMENT_SESSIONS_STORE);
          const binariesStore = tx.objectStore(DOCUMENT_BINARIES_STORE);

          const [existing, binary] = await Promise.all([
            safeRequestResult(
              sessionsStore.get(sessionKey) as IDBRequest<
                DocumentSessionRecord | undefined
              >,
            ),
            safeRequestResult(
              binariesStore.get(input.docHash) as IDBRequest<
                StoredDocumentBinary | undefined
              >,
            ),
          ]);

          const next = buildNextSessionRecord(
            existing,
            input,
            binary !== undefined,
            timestamp,
          );
          const putReq = safeRequestResult(sessionsStore.put(next));
          await settleTransaction([putReq], done);
        });
        return { persisted: true };
      } catch (error) {
        return this.handleWriteError(error);
      }
    });
  }

  async loadDocumentSession(
    docType: DocumentKind,
    docHash: string,
    targetLanguage: string,
  ): Promise<DocumentSessionRecord | null> {
    if (this.checkIncognito()) {
      return null;
    }
    const sessionKey = buildDocumentSessionKey(
      docType,
      docHash,
      targetLanguage,
    );

    if (!this.databaseFactory) {
      const found = this.memorySessions.get(sessionKey);
      return found ? cloneSessionRecord(found) : null;
    }

    try {
      const found = await this.withDatabase(async (database) => {
        const tx = database.transaction(DOCUMENT_SESSIONS_STORE, "readonly");
        const store = tx.objectStore(DOCUMENT_SESSIONS_STORE);
        return safeRequestResult(
          store.get(sessionKey) as IDBRequest<
            DocumentSessionRecord | undefined
          >,
        );
      });
      return found ? cloneSessionRecord(found) : null;
    } catch {
      return null;
    }
  }

  async listDocumentLanguages(
    docType: DocumentKind,
    docHash: string,
  ): Promise<string[]> {
    if (this.checkIncognito()) {
      return [];
    }

    let matching: DocumentSessionRecord[];
    if (!this.databaseFactory) {
      matching = [...this.memorySessions.values()].filter(
        (record) => record.docType === docType && record.docHash === docHash,
      );
    } else {
      try {
        matching = await this.withDatabase(async (database) => {
          const tx = database.transaction(DOCUMENT_SESSIONS_STORE, "readonly");
          const store = tx.objectStore(DOCUMENT_SESSIONS_STORE);
          const byHash = await readSessionsByDocHash(store, docHash);
          return byHash.filter((record) => record.docType === docType);
        });
      } catch {
        return [];
      }
    }

    matching.sort((a, b) => {
      if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
      return a.targetLanguage.localeCompare(b.targetLanguage);
    });

    const seen = new Set<string>();
    const languages: string[] = [];
    for (const session of matching) {
      if (!seen.has(session.targetLanguage)) {
        seen.add(session.targetLanguage);
        languages.push(session.targetLanguage);
      }
    }
    return languages;
  }

  async listRecentDocumentSessions(
    options: ListRecentDocumentSessionsOptions = {},
  ): Promise<DocumentSessionSummary[]> {
    if (this.checkIncognito()) {
      return [];
    }
    if (options.limit !== undefined && options.limit <= 0) {
      return [];
    }

    let records: DocumentSessionRecord[];
    if (!this.databaseFactory) {
      records = [...this.memorySessions.values()];
    } else {
      try {
        records = await this.withDatabase(async (database) => {
          const tx = database.transaction(DOCUMENT_SESSIONS_STORE, "readonly");
          return readAllRecords<DocumentSessionRecord>(
            tx.objectStore(DOCUMENT_SESSIONS_STORE),
          );
        });
      } catch {
        return [];
      }
    }

    const filtered =
      options.docType !== undefined
        ? records.filter((record) => record.docType === options.docType)
        : records;

    filtered.sort((a, b) => {
      if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
      return a.sessionKey.localeCompare(b.sessionKey);
    });

    const sliced =
      options.limit !== undefined
        ? filtered.slice(0, Math.floor(options.limit))
        : filtered;

    return sliced.map(toSessionSummary);
  }

  /** Must be called from inside `enqueueWrite`. */
  private async clearStoredBinaryFlagForDocUnlocked(
    docHash: string,
  ): Promise<void> {
    if (!this.databaseFactory) {
      this.memoryBinaries.delete(docHash);
      for (const [key, session] of this.memorySessions.entries()) {
        if (session.docHash === docHash && session.hasStoredBinary) {
          this.memorySessions.set(key, { ...session, hasStoredBinary: false });
        }
      }
      return;
    }

    try {
      await this.withDatabase(async (database) => {
        const tx = database.transaction(
          [DOCUMENT_SESSIONS_STORE, DOCUMENT_BINARIES_STORE],
          "readwrite",
        );
        const done = transactionDone(tx);

        const sessionsStore = tx.objectStore(DOCUMENT_SESSIONS_STORE);
        const binariesStore = tx.objectStore(DOCUMENT_BINARIES_STORE);

        // Perform all reads before issuing writes so a write abort never turns reads into AbortError.
        const sessions = await readSessionsByDocHash(sessionsStore, docHash);
        const writeRequests: Promise<unknown>[] = [
          safeRequestResult(binariesStore.delete(docHash)),
        ];
        for (const session of sessions) {
          if (session.hasStoredBinary) {
            writeRequests.push(
              safeRequestResult(
                sessionsStore.put({ ...session, hasStoredBinary: false }),
              ),
            );
          }
        }
        await settleTransaction(writeRequests, done);
      });
    } catch {
      // Ignore secondary cleanup failure when rejecting an oversized binary.
    }
  }

  async saveDocumentBinary(
    input: SaveDocumentBinaryInput,
  ): Promise<PersistResult> {
    if (this.checkIncognito()) {
      return { persisted: false, reason: "incognito" };
    }

    const byteLength = input.bytes.byteLength;
    const isolatedBytes =
      byteLength <= this.maxBinaryFileBytes &&
      byteLength <= this.maxBinaryTotalBytes &&
      this.maxBinaryFiles >= 1
        ? toIsolatedUint8Array(input.bytes)
        : null;

    return this.enqueueWrite(async () => {
      if (this.checkIncognito()) {
        return { persisted: false, reason: "incognito" };
      }

      if (!isolatedBytes) {
        await this.clearStoredBinaryFlagForDocUnlocked(input.docHash);
        return { persisted: false, reason: "too_large" };
      }

      if (this.checkSimulatedQuota()) {
        return this.handleWriteError(this.makeSimulatedQuotaError());
      }

      const timestamp = input.now ?? this.nowFn();
      const mimeType = input.mimeType ?? defaultMimeTypeForKind(input.docType);

      if (!this.databaseFactory) {
        const existingBinaries = [...this.memoryBinaries.values()];
        const evictedHashes = selectBinariesToEvict(
          existingBinaries,
          input.docHash,
          byteLength,
          this.maxBinaryFiles,
          this.maxBinaryTotalBytes,
        );

        for (const victimHash of evictedHashes) {
          this.memoryBinaries.delete(victimHash);
        }

        const prevBinary = this.memoryBinaries.get(input.docHash);
        this.memoryBinaries.set(input.docHash, {
          docHash: input.docHash,
          docType: input.docType,
          fileName: input.fileName,
          mimeType,
          byteLength,
          bytes: isolatedBytes,
          createdAt: prevBinary?.createdAt ?? timestamp,
          updatedAt: timestamp,
        });

        const evictedSet = new Set(evictedHashes);
        for (const [key, session] of this.memorySessions.entries()) {
          if (session.docHash === input.docHash && !session.hasStoredBinary) {
            this.memorySessions.set(key, { ...session, hasStoredBinary: true });
          } else if (
            evictedSet.has(session.docHash) &&
            session.hasStoredBinary
          ) {
            this.memorySessions.set(key, {
              ...session,
              hasStoredBinary: false,
            });
          }
        }

        return { persisted: true };
      }

      try {
        await this.withDatabase(async (database) => {
          const tx = database.transaction(
            [DOCUMENT_SESSIONS_STORE, DOCUMENT_BINARIES_STORE],
            "readwrite",
          );
          const done = transactionDone(tx);

          const sessionsStore = tx.objectStore(DOCUMENT_SESSIONS_STORE);
          const binariesStore = tx.objectStore(DOCUMENT_BINARIES_STORE);

          // Phase 1: complete ALL reads before enqueueing ANY writes.
          const allBinaries =
            await readAllRecords<StoredDocumentBinary>(binariesStore);
          const evictedHashes = selectBinariesToEvict(
            allBinaries,
            input.docHash,
            byteLength,
            this.maxBinaryFiles,
            this.maxBinaryTotalBytes,
          );
          const affectedDocHashes = [input.docHash, ...evictedHashes];
          const sessionGroups = await Promise.all(
            affectedDocHashes.map((hash) =>
              readSessionsByDocHash(sessionsStore, hash),
            ),
          );

          // Phase 2: issue ALL writes synchronously and settle atomically without leaked rejections.
          const prevBinary = allBinaries.find(
            (entry) => entry.docHash === input.docHash,
          );
          const record: StoredDocumentBinary = {
            docHash: input.docHash,
            docType: input.docType,
            fileName: input.fileName,
            mimeType,
            byteLength,
            bytes: isolatedBytes,
            createdAt: prevBinary?.createdAt ?? timestamp,
            updatedAt: timestamp,
          };

          const writeRequests: Promise<unknown>[] = [];
          for (const victimHash of evictedHashes) {
            writeRequests.push(
              safeRequestResult(binariesStore.delete(victimHash)),
            );
          }
          writeRequests.push(safeRequestResult(binariesStore.put(record)));

          for (let i = 0; i < affectedDocHashes.length; i += 1) {
            const targetHash = affectedDocHashes[i]!;
            const shouldHaveBinary = targetHash === input.docHash;
            for (const session of sessionGroups[i]!) {
              if (session.hasStoredBinary !== shouldHaveBinary) {
                writeRequests.push(
                  safeRequestResult(
                    sessionsStore.put({
                      ...session,
                      hasStoredBinary: shouldHaveBinary,
                    }),
                  ),
                );
              }
            }
          }

          await settleTransaction(writeRequests, done);
        });
        return { persisted: true };
      } catch (error) {
        return this.handleWriteError(error);
      }
    });
  }

  async loadDocumentBinary(
    docHash: string,
  ): Promise<StoredDocumentBinary | null> {
    if (this.checkIncognito()) {
      return null;
    }

    if (!this.databaseFactory) {
      const existing = this.memoryBinaries.get(docHash);
      if (!existing) return null;
      const touched: StoredDocumentBinary = {
        ...existing,
        updatedAt: this.nowFn(),
      };
      this.memoryBinaries.set(docHash, touched);
      return cloneStoredBinary(touched);
    }

    // Step 1: non-mutating readonly fetch so near-full quota never blocks reading a cached binary.
    let existing: StoredDocumentBinary | undefined;
    try {
      existing = await this.withDatabase(async (database) => {
        const tx = database.transaction(DOCUMENT_BINARIES_STORE, "readonly");
        const store = tx.objectStore(DOCUMENT_BINARIES_STORE);
        return safeRequestResult(
          store.get(docHash) as IDBRequest<StoredDocumentBinary | undefined>,
        );
      });
    } catch {
      return null;
    }

    if (!existing) {
      return null;
    }

    // Step 2: best-effort LRU `updatedAt` touch in a separate readwrite transaction.
    let resultRecord: StoredDocumentBinary = existing;
    try {
      await this.enqueueWrite(async () => {
        if (this.checkSimulatedQuota()) {
          throw this.makeSimulatedQuotaError();
        }
        const touchTimestamp = this.nowFn();
        await this.withDatabase(async (database) => {
          const tx = database.transaction(DOCUMENT_BINARIES_STORE, "readwrite");
          const done = transactionDone(tx);
          const store = tx.objectStore(DOCUMENT_BINARIES_STORE);
          const latest = await safeRequestResult(
            store.get(docHash) as IDBRequest<StoredDocumentBinary | undefined>,
          );
          if (!latest) {
            await done;
            return;
          }
          const touched: StoredDocumentBinary = {
            ...latest,
            updatedAt: touchTimestamp,
          };
          const putReq = safeRequestResult(store.put(touched));
          await settleTransaction([putReq], done);
          resultRecord = touched;
        });
      });
    } catch {
      // Ignore quota or write failures during best-effort LRU timestamp refresh.
    }

    return cloneStoredBinary(resultRecord);
  }

  async deleteDocumentHistory(docHash: string): Promise<void> {
    if (this.checkIncognito()) {
      return;
    }

    return this.enqueueWrite(async () => {
      if (this.checkIncognito()) {
        return;
      }

      if (!this.databaseFactory) {
        this.memoryBinaries.delete(docHash);
        for (const [key, session] of this.memorySessions.entries()) {
          if (session.docHash === docHash) {
            this.memorySessions.delete(key);
          }
        }
        return;
      }

      await this.withDatabase(async (database) => {
        const tx = database.transaction(
          [DOCUMENT_SESSIONS_STORE, DOCUMENT_BINARIES_STORE],
          "readwrite",
        );
        const done = transactionDone(tx);

        const sessionsStore = tx.objectStore(DOCUMENT_SESSIONS_STORE);
        const binariesStore = tx.objectStore(DOCUMENT_BINARIES_STORE);

        // Complete reads before issuing deletes.
        const sessions = await readSessionsByDocHash(sessionsStore, docHash);
        const writeRequests: Promise<unknown>[] = [
          safeRequestResult(binariesStore.delete(docHash)),
        ];
        for (const session of sessions) {
          writeRequests.push(
            safeRequestResult(sessionsStore.delete(session.sessionKey)),
          );
        }
        await settleTransaction(writeRequests, done);
      });
    });
  }

  async clearAllDocumentSessions(): Promise<void> {
    if (this.checkIncognito()) {
      return;
    }

    return this.enqueueWrite(async () => {
      if (this.checkIncognito()) {
        return;
      }

      this.memorySessions.clear();
      this.memoryBinaries.clear();

      if (!this.databaseFactory) {
        return;
      }

      await this.withDatabase(async (database) => {
        const tx = database.transaction(
          [DOCUMENT_SESSIONS_STORE, DOCUMENT_BINARIES_STORE],
          "readwrite",
        );
        const done = transactionDone(tx);

        const clearSessions = safeRequestResult(
          tx.objectStore(DOCUMENT_SESSIONS_STORE).clear(),
        );
        const clearBinaries = safeRequestResult(
          tx.objectStore(DOCUMENT_BINARIES_STORE).clear(),
        );
        await settleTransaction([clearSessions, clearBinaries], done);
      });
    });
  }

  async getDocumentSessionStorageStats(): Promise<DocumentSessionStorageStats> {
    if (this.checkIncognito()) {
      return { ...EMPTY_STORAGE_STATS };
    }

    let sessions: DocumentSessionRecord[];
    let binaries: StoredDocumentBinary[];

    if (!this.databaseFactory) {
      sessions = [...this.memorySessions.values()];
      binaries = [...this.memoryBinaries.values()];
    } else {
      try {
        [sessions, binaries] = await this.withDatabase(async (database) => {
          const tx = database.transaction(
            [DOCUMENT_SESSIONS_STORE, DOCUMENT_BINARIES_STORE],
            "readonly",
          );
          return Promise.all([
            readAllRecords<DocumentSessionRecord>(
              tx.objectStore(DOCUMENT_SESSIONS_STORE),
            ),
            readAllRecords<StoredDocumentBinary>(
              tx.objectStore(DOCUMENT_BINARIES_STORE),
            ),
          ]);
        });
      } catch {
        return { ...EMPTY_STORAGE_STATS };
      }
    }

    const docHashes = new Set<string>();
    let editedBlockCount = 0;

    for (const session of sessions) {
      docHashes.add(session.docHash);
      for (const block of Object.values(session.blocks)) {
        if (isBlockEdited(block)) {
          editedBlockCount += 1;
        }
      }
    }

    let binaryTotalBytes = 0;
    for (const binary of binaries) {
      docHashes.add(binary.docHash);
      binaryTotalBytes += binary.byteLength;
    }

    return {
      sessionCount: sessions.length,
      documentCount: docHashes.size,
      editedBlockCount,
      binaryCount: binaries.length,
      binaryTotalBytes,
    };
  }
}

/** Creates an isolated document session store instance (supports test injection of `indexedDB`, limits, and incognito). */
export function createDocumentSessionStore(
  options?: DocumentSessionStoreOptions,
): DocumentSessionStore {
  return new DocumentSessionStoreImpl(options);
}

/** Default singleton document session store backed by `"byok-document-sessions"`. */
export const documentSessionStore: DocumentSessionStore =
  createDocumentSessionStore();

export function saveDocumentSession(
  input: SaveDocumentSessionInput,
): Promise<PersistResult> {
  return documentSessionStore.saveDocumentSession(input);
}

export function loadDocumentSession(
  docType: DocumentKind,
  docHash: string,
  targetLanguage: string,
): Promise<DocumentSessionRecord | null> {
  return documentSessionStore.loadDocumentSession(
    docType,
    docHash,
    targetLanguage,
  );
}

export function listDocumentLanguages(
  docType: DocumentKind,
  docHash: string,
): Promise<string[]> {
  return documentSessionStore.listDocumentLanguages(docType, docHash);
}

export function listRecentDocumentSessions(
  options?: ListRecentDocumentSessionsOptions,
): Promise<DocumentSessionSummary[]> {
  return documentSessionStore.listRecentDocumentSessions(options);
}

export function saveDocumentBinary(
  input: SaveDocumentBinaryInput,
): Promise<PersistResult> {
  return documentSessionStore.saveDocumentBinary(input);
}

export function loadDocumentBinary(
  docHash: string,
): Promise<StoredDocumentBinary | null> {
  return documentSessionStore.loadDocumentBinary(docHash);
}

export function deleteDocumentHistory(docHash: string): Promise<void> {
  return documentSessionStore.deleteDocumentHistory(docHash);
}

export function clearAllDocumentSessions(): Promise<void> {
  return documentSessionStore.clearAllDocumentSessions();
}

export function getDocumentSessionStorageStats(): Promise<DocumentSessionStorageStats> {
  return documentSessionStore.getDocumentSessionStorageStats();
}
