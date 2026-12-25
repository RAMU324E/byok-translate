/** Dedicated IndexedDB database name, isolated from translation LRU cache. */
export const DOCUMENT_SESSION_DB_NAME = "byok-document-sessions";

/** Schema version for the document session IndexedDB database. */
export const DOCUMENT_SESSION_DB_VERSION = 1;

/** Object store holding reading sessions and dual-layer block translations. */
export const DOCUMENT_SESSIONS_STORE = "sessions";

/** Object store holding optional small-file binaries for bookshelf reopen. */
export const DOCUMENT_BINARIES_STORE = "binaries";

/** Maximum single-file byte size eligible for IndexedDB binary caching (20 MB). */
export const MAX_BINARY_FILE_BYTES = 20 * 1024 * 1024;

/** Maximum number of document binaries retained in the bookshelf LRU cache. */
export const MAX_BINARY_FILES = 5;

/** Maximum aggregate byte size across all cached document binaries (80 MB). */
export const MAX_BINARY_TOTAL_BYTES = 80 * 1024 * 1024;

/** Supported document kinds managed by the document session engine. */
export type DocumentKind = "pdf" | "epub" | "subtitle";

/** Known reader view modes while remaining open to viewer-specific strings. */
export type DocumentViewMode =
  | "dual"
  | "translation"
  | "bilingual"
  | "translation-only"
  | (string & {});

/**
 * Dual-layer translation state for a single extracted document block/cue.
 * `editedText` represents a user's manual revision and is never overwritten
 * by subsequent machine translation passes.
 */
export interface SessionBlockRecord {
  /** Stable block key, e.g. "p2#0:a1b2c3d4", "ch1.xhtml#3:a1b2c3d4", or "cue#5:0-2500:a1b2c3d4". */
  anchorKey: string;
  /** Optional page/chapter scope (e.g. "p2" or "ch1.xhtml") for fallback matching when indices shift. */
  scopeKey?: string;
  /** Deterministic 8-char hex FNV-1a hash of normalized source text. */
  textHash: string;
  /** Latest machine translation output. */
  machineText?: string;
  /** User manual revision; strictly preserved across machine re-translations. */
  editedText?: string;
  /** Identifier of the translation service that produced `machineText`. */
  serviceId?: string;
  /** Epoch milliseconds of the last update to this block. */
  updatedAt: number;
}

/** Optional disambiguation context for scoped fallback block matching. */
export interface MatchBlockRecordOptions {
  /**
   * Live anchor keys currently present in the extracted scope/document.
   * Any stored candidate whose `anchorKey` is still live here will never be
   * claimed as a shifted-index fallback for a different `anchorKey`.
   */
  activeAnchors?: ReadonlySet<string>;
  /** Alias for `activeAnchors`. */
  activeScopeAnchors?: ReadonlySet<string>;
  /**
   * Number of blocks in the current `scopeKey` sharing `textHash`.
   * When `> 1`, scoped fallback is declined as non-unique.
   */
  duplicateTextCountInScope?: number;
  /** Alias for `duplicateTextCountInScope`. */
  scopeSameHashCount?: number;
}

/** Optional context enabling safe shifted-anchor migration during machine block merges. */
export interface MergeMachineBlocksOptions {
  /**
   * Full set of live anchor keys in the active scope. When omitted,
   * `mergeMachineBlocks` operates strictly by exact `anchorKey` and never
   * deletes or migrates other anchor keys.
   */
  activeScopeAnchors?: ReadonlySet<string>;
  /** Optional override timestamp (epoch ms) when options are passed as the 3rd argument. */
  now?: number;
}

/** Input item for merging newly translated machine outputs into session blocks. */
export interface IncomingMachineBlock {
  anchorKey: string;
  scopeKey?: string;
  textHash: string;
  machineText: string;
  serviceId?: string;
}

/** Input payload for setting or clearing a user's manual revision on a block. */
export interface UserEditedBlockInput {
  anchorKey: string;
  scopeKey?: string;
  textHash: string;
  /** Pass a string to save manual revision, or `null` to clear revision and restore `machineText`. */
  editedText: string | null;
  /** Optional machine translation to seed if the block was not previously recorded. */
  fallbackMachineText?: string;
  /**
   * Full set of live anchor keys in `scopeKey`. When omitted, `setUserEditedBlock`
   * operates strictly by exact `anchorKey` and never deletes or migrates other anchors.
   */
  activeScopeAnchors?: ReadonlySet<string>;
  /** Optional count of blocks sharing `textHash` in `scopeKey`. */
  duplicateTextCountInScope?: number;
}

/** Persisted reading progress, view preferences, and dual-layer blocks for one (docType, docHash, targetLanguage). */
export interface DocumentSessionRecord {
  /** Composite primary key: `${docType}:${docHash}:${targetLanguage}`. */
  sessionKey: string;
  docType: DocumentKind;
  docHash: string;
  targetLanguage: string;
  fileName: string;
  fileByteLength?: number;
  /** Sanitized http/https origin + pathname without query parameters or hash fragments. */
  sourceUrl?: string;
  currentPage?: number;
  selectedChapterIdx?: number;
  scrollRatio?: number;
  viewMode?: DocumentViewMode;
  fontScale?: number;
  autoFollow?: boolean;
  totalBlocks?: number;
  translatedCount: number;
  editedCount: number;
  hasStoredBinary: boolean;
  blocks: Record<string, SessionBlockRecord>;
  createdAt: number;
  updatedAt: number;
}

/** Lightweight session metadata without the heavy `blocks` dictionary, used for recent bookshelf lists. */
export type DocumentSessionSummary = Omit<DocumentSessionRecord, "blocks">;

/** Input accepted by `saveDocumentSession`; supports full writes and incremental updates. */
export interface SaveDocumentSessionInput {
  docType: DocumentKind;
  docHash: string;
  targetLanguage: string;
  fileName?: string;
  fileByteLength?: number;
  sourceUrl?: string;
  currentPage?: number;
  selectedChapterIdx?: number;
  scrollRatio?: number;
  viewMode?: DocumentViewMode;
  fontScale?: number;
  autoFollow?: boolean;
  totalBlocks?: number;
  /** Optional full block map replacing existing blocks before applying `machineBlocks`/`userEdit`. */
  blocks?: Record<string, SessionBlockRecord>;
  /** Optional machine translation batch merged onto existing/provided blocks without clobbering `editedText`. */
  machineBlocks?: ReadonlyArray<IncomingMachineBlock>;
  /** Optional single manual block edit or reset applied atomically during save. */
  userEdit?: UserEditedBlockInput;
  /** Optional live anchor set enabling safe shifted-anchor migration for `machineBlocks`. */
  activeScopeAnchors?: ReadonlySet<string>;
  now?: number;
}

/** Filter options when listing recent document session summaries. */
export interface ListRecentDocumentSessionsOptions {
  docType?: DocumentKind;
  limit?: number;
}

/** Input accepted by `saveDocumentBinary`. */
export interface SaveDocumentBinaryInput {
  docHash: string;
  docType: DocumentKind;
  fileName: string;
  mimeType?: string;
  bytes: Uint8Array | ArrayBuffer;
  now?: number;
}

/** Cached small-file binary stored in the `"binaries"` object store. */
export interface StoredDocumentBinary {
  docHash: string;
  docType: DocumentKind;
  fileName: string;
  mimeType: string;
  byteLength: number;
  bytes: Uint8Array;
  createdAt: number;
  updatedAt: number;
}

/** Structured non-throwing reason codes when persistence is skipped or rejected. */
export type PersistFailureReason =
  | "incognito"
  | "too_large"
  | "quota_exceeded"
  | "storage_error";

/** Result returned by session and binary write operations. */
export type PersistResult =
  | { persisted: true }
  | {
      persisted: false;
      reason: PersistFailureReason;
      errorMessage?: string;
    };

/** Aggregate storage telemetry for the document session database. */
export interface DocumentSessionStorageStats {
  sessionCount: number;
  documentCount: number;
  editedBlockCount: number;
  binaryCount: number;
  binaryTotalBytes: number;
}

/** Configuration options for creating an isolated or test-injected document session store. */
export interface DocumentSessionStoreOptions {
  indexedDB?: IDBFactory | null;
  databaseName?: string;
  isIncognito?: boolean | (() => boolean);
  maxBinaryFileBytes?: number;
  maxBinaryFiles?: number;
  maxBinaryTotalBytes?: number;
  now?: () => number;
  simulateQuotaExceeded?: boolean | (() => boolean);
}

/** Public API of a document session persistence store instance. */
export interface DocumentSessionStore {
  saveDocumentSession(input: SaveDocumentSessionInput): Promise<PersistResult>;
  loadDocumentSession(
    docType: DocumentKind,
    docHash: string,
    targetLanguage: string,
  ): Promise<DocumentSessionRecord | null>;
  listDocumentLanguages(
    docType: DocumentKind,
    docHash: string,
  ): Promise<string[]>;
  listRecentDocumentSessions(
    options?: ListRecentDocumentSessionsOptions,
  ): Promise<DocumentSessionSummary[]>;
  saveDocumentBinary(input: SaveDocumentBinaryInput): Promise<PersistResult>;
  loadDocumentBinary(docHash: string): Promise<StoredDocumentBinary | null>;
  deleteDocumentHistory(docHash: string): Promise<void>;
  clearAllDocumentSessions(): Promise<void>;
  getDocumentSessionStorageStats(): Promise<DocumentSessionStorageStats>;
}
