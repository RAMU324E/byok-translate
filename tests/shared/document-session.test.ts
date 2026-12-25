import { afterEach, describe, expect, it } from "vitest";

import { TranslationCache } from "../../src/background/cache";
import {
  clearAllDocumentSessions,
  computeBytesSha256,
  computeStringSha256,
  createDocumentSessionStore,
  deleteDocumentHistory,
  DOCUMENT_SESSION_DB_NAME,
  fnv1aHex,
  getDocumentSessionStorageStats,
  getEffectiveBlockText,
  isBlockEdited,
  listDocumentLanguages,
  listRecentDocumentSessions,
  loadDocumentBinary,
  loadDocumentSession,
  matchBlockRecord,
  MAX_BINARY_FILE_BYTES,
  MAX_BINARY_FILES,
  MAX_BINARY_TOTAL_BYTES,
  mergeMachineBlocks,
  normalizeAnchorText,
  sanitizeDocumentSourceUrl,
  saveDocumentBinary,
  saveDocumentSession,
  setUserEditedBlock,
  type SessionBlockRecord,
} from "../../src/shared/document-session";

interface FakeStoreMeta {
  keyPath: string;
  indexes: Map<string, string>;
  rows: Map<string, Record<string, unknown>>;
}

interface FakeDatabaseState {
  version: number;
  stores: Map<string, FakeStoreMeta>;
  writeLock: Promise<void>;
}

/**
 * In-memory W3C-compatible fake IDBFactory supporting:
 * - Multiple named databases, `onupgradeneeded`, and secondary indexes
 * - Serialized `"readwrite"` transaction locking against committed state
 * - Strict W3C transaction abort semantics: once any request (such as `put`) fails with
 *   `QuotaExceededError`, the transaction marks itself aborted and fails all subsequent
 *   queued or newly-issued requests on the same transaction with `AbortError`, then fires `onabort`
 */
function createFakeIndexedDB(options?: {
  shouldFailQuota?: (dbName: string, storeName: string) => boolean;
  useLegacyQuotaCode22?: boolean;
  shouldFailOpen?: () => Error | null;
}) {
  const databases = new Map<string, FakeDatabaseState>();

  function cloneValue<T>(val: T): T {
    if (val instanceof Uint8Array) {
      const copy = new Uint8Array(val.byteLength);
      copy.set(val);
      return copy as unknown as T;
    }
    if (Array.isArray(val)) {
      return val.map((item) => cloneValue(item)) as unknown as T;
    }
    if (typeof val === "object" && val !== null) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val)) {
        out[k] = cloneValue(v);
      }
      return out as T;
    }
    return val;
  }

  function makeQuotaError(): Error {
    if (options?.useLegacyQuotaCode22) {
      const legacy = new Error("Legacy quota error") as Error & { code: number };
      legacy.name = "UnknownError";
      legacy.code = 22;
      return legacy;
    }
    const err = new Error("The quota has been exceeded.");
    err.name = "QuotaExceededError";
    return err;
  }

  function makeAbortError(): Error {
    const err = new Error("The transaction was aborted.");
    err.name = "AbortError";
    return err;
  }

  const factory = {
    databases,
    lastConnection: null as { forceCloseForTest: () => void } | null,
    open(dbName: string, version = 1) {
      const openReq: {
        result?: unknown;
        error?: unknown;
        transaction?: unknown;
        onupgradeneeded?: () => void;
        onsuccess?: () => void;
        onerror?: () => void;
        onblocked?: () => void;
      } = {};

      queueMicrotask(() => {
        const openErr = options?.shouldFailOpen?.() ?? null;
        if (openErr) {
          openReq.error = openErr;
          openReq.onerror?.();
          return;
        }

        let dbState = databases.get(dbName);
        const isUpgrade = !dbState || dbState.version < version;
        if (!dbState) {
          dbState = {
            version,
            stores: new Map(),
            writeLock: Promise.resolve(),
          };
          databases.set(dbName, dbState);
        } else if (isUpgrade) {
          dbState.version = version;
        }

        let connectionClosed = false;

        const makeStoreApi = (
          storeName: string,
          getWorkingRows: () => Map<string, Record<string, unknown>>,
          meta: FakeStoreMeta,
          mode: string,
          onWriteError: (err: unknown) => void,
          trackPending: <T>(fn: () => T) => IDBRequest<T>,
        ) => ({
          indexNames: {
            contains: (indexName: string) => meta.indexes.has(indexName),
          },
          createIndex: (indexName: string, keyPath: string) => {
            meta.indexes.set(indexName, keyPath);
            return {};
          },
          index: (indexName: string) => {
            const indexField = meta.indexes.get(indexName);
            if (!indexField) {
              throw new Error(`Missing index ${indexName}`);
            }
            return {
              getAll: (queryValue?: unknown) =>
                trackPending(() => {
                  const workingRows = getWorkingRows();
                  const all = [...workingRows.values()];
                  const filtered =
                    queryValue === undefined
                      ? all
                      : all.filter((row) => row[indexField] === queryValue);
                  return filtered.map((row) => cloneValue(row));
                }),
              openCursor: () => {
                let ordered: Record<string, unknown>[] | null = null;
                let idx = 0;
                const req: {
                  result: unknown;
                  onsuccess?: () => void;
                  onerror?: () => void;
                } = { result: null };
                const advance = () => {
                  queueMicrotask(() => {
                    const workingRows = getWorkingRows();
                    if (!ordered) {
                      ordered = [...workingRows.values()].sort((a, b) => {
                        const av = Number(a[indexField] ?? 0);
                        const bv = Number(b[indexField] ?? 0);
                        return av - bv;
                      });
                    }
                    if (idx >= ordered.length) {
                      req.result = null;
                      req.onsuccess?.();
                      return;
                    }
                    const current = ordered[idx]!;
                    idx += 1;
                    req.result = {
                      value: cloneValue(current),
                      delete: () => {
                        const pk = String(current[meta.keyPath]);
                        workingRows.delete(pk);
                      },
                      continue: advance,
                    };
                    req.onsuccess?.();
                  });
                };
                advance();
                return req;
              },
            };
          },
          get: (key: string) =>
            trackPending(() => {
              const found = getWorkingRows().get(String(key));
              return found ? cloneValue(found) : undefined;
            }),
          getAll: () =>
            trackPending(() =>
              [...getWorkingRows().values()].map((row) => cloneValue(row)),
            ),
          count: () => trackPending(() => getWorkingRows().size),
          put: (value: Record<string, unknown>) =>
            trackPending(() => {
              if (mode !== "readwrite") {
                throw new Error("Readonly transaction");
              }
              if (options?.shouldFailQuota?.(dbName, storeName)) {
                const quotaErr = makeQuotaError();
                onWriteError(quotaErr);
                throw quotaErr;
              }
              const pk = String(value[meta.keyPath]);
              getWorkingRows().set(pk, cloneValue(value));
              return pk;
            }),
          delete: (key: string) =>
            trackPending(() => {
              if (mode !== "readwrite") {
                throw new Error("Readonly transaction");
              }
              getWorkingRows().delete(String(key));
              return undefined;
            }),
          clear: () =>
            trackPending(() => {
              if (mode !== "readwrite") {
                throw new Error("Readonly transaction");
              }
              getWorkingRows().clear();
              return undefined;
            }),
        });

        const dbApi = {
          objectStoreNames: {
            contains: (name: string) => dbState!.stores.has(name),
          },
          createObjectStore: (name: string, opts: { keyPath: string }) => {
            const meta: FakeStoreMeta = {
              keyPath: opts.keyPath,
              indexes: new Map(),
              rows: new Map(),
            };
            dbState!.stores.set(name, meta);
            return {
              indexNames: {
                contains: (idxName: string) => meta.indexes.has(idxName),
              },
              createIndex: (idxName: string, keyPath: string) => {
                meta.indexes.set(idxName, keyPath);
                return {};
              },
            };
          },
          transaction: (
            storeNamesInput: string | string[],
            mode = "readonly",
          ) => {
            if (connectionClosed) {
              const closedErr = new Error("The database connection is closing.");
              closedErr.name = "InvalidStateError";
              throw closedErr;
            }

            const storeNames = Array.isArray(storeNamesInput)
              ? storeNamesInput
              : [storeNamesInput];
            for (const name of storeNames) {
              if (!dbState!.stores.has(name)) {
                throw new Error(`Object store not found: ${name}`);
              }
            }

            let snapshots: Map<
              string,
              Map<string, Record<string, unknown>>
            > | null = null;
            const ensureSnapshots = () => {
              if (snapshots) return snapshots;
              snapshots = new Map();
              for (const name of storeNames) {
                const meta = dbState!.stores.get(name)!;
                const working = new Map<string, Record<string, unknown>>();
                for (const [k, v] of meta.rows.entries()) {
                  working.set(k, cloneValue(v));
                }
                snapshots.set(name, working);
              }
              return snapshots;
            };

            let pendingRequests = 0;
            let finished = false;
            let aborted = false;
            let failedError: unknown = null;
            let releaseLock!: () => void;

            const prevLock =
              mode === "readwrite" ? dbState!.writeLock : Promise.resolve();
            if (mode === "readwrite") {
              dbState!.writeLock = new Promise<void>((resolve) => {
                releaseLock = resolve;
              });
            }

            let started = false;
            const startGate = prevLock.then(() => {
              started = true;
              ensureSnapshots();
              scheduleCommitCheck();
            });

            const tx: {
              error: unknown;
              oncomplete?: () => void;
              onerror?: (event?: { target?: { error?: unknown } }) => void;
              onabort?: (event?: { target?: { error?: unknown } }) => void;
              objectStore: (name: string) => unknown;
            } = {
              error: null,
              objectStore: (name: string) => {
                const meta = dbState!.stores.get(name);
                if (!meta || !storeNames.includes(name)) {
                  throw new Error(`Store ${name} not in transaction scope`);
                }
                return makeStoreApi(
                  name,
                  () => ensureSnapshots().get(name)!,
                  meta,
                  mode,
                  (err) => {
                    failedError = failedError ?? err;
                    aborted = true;
                  },
                  <T>(fn: () => T): IDBRequest<T> => {
                    if (finished) {
                      const inactive = new Error("Transaction is inactive.");
                      inactive.name = "TransactionInactiveError";
                      throw inactive;
                    }
                    pendingRequests += 1;
                    const req: {
                      result?: T;
                      error?: unknown;
                      onsuccess?: () => void;
                      onerror?: () => void;
                    } = {};

                    const runRequest = () => {
                      queueMicrotask(() => {
                        try {
                          if (aborted) {
                            throw makeAbortError();
                          }
                          req.result = fn();
                          req.onsuccess?.();
                        } catch (err) {
                          req.error = err;
                          failedError = failedError ?? err;
                          aborted = true;
                          tx.onerror?.({ target: { error: err } });
                          req.onerror?.();
                        } finally {
                          pendingRequests -= 1;
                          scheduleCommitCheck();
                        }
                      });
                    };

                    if (started) {
                      runRequest();
                    } else {
                      void startGate.then(runRequest);
                    }

                    return req as unknown as IDBRequest<T>;
                  },
                );
              },
            };

            const scheduleCommitCheck = () => {
              if (!started) return;
              setTimeout(() => {
                if (finished || pendingRequests > 0) return;
                finished = true;
                try {
                  if (aborted || failedError) {
                    // Rollback working snapshots and fire W3C onabort with AbortError / root cause.
                    tx.error = makeAbortError();
                    tx.onabort?.({ target: { error: failedError ?? tx.error } });
                    return;
                  }
                  if (mode === "readwrite" && snapshots) {
                    for (const [name, working] of snapshots.entries()) {
                      dbState!.stores.get(name)!.rows = working;
                    }
                  }
                  tx.oncomplete?.();
                } finally {
                  if (mode === "readwrite") {
                    releaseLock();
                  }
                }
              }, 0);
            };

            return tx;
          },
          onclose: null as (() => void) | null,
          onversionchange: null as (() => void) | null,
          close: () => {
            connectionClosed = true;
          },
          forceCloseForTest: () => {
            connectionClosed = true;
          },
        };

        factory.lastConnection = dbApi;
        openReq.result = dbApi;
        if (isUpgrade) {
          openReq.transaction = {
            objectStore: (name: string) => {
              const meta = dbState!.stores.get(name)!;
              return {
                indexNames: {
                  contains: (idxName: string) => meta.indexes.has(idxName),
                },
                createIndex: (idxName: string, keyPath: string) => {
                  meta.indexes.set(idxName, keyPath);
                },
              };
            },
          };
          openReq.onupgradeneeded?.();
        }
        openReq.onsuccess?.();
      });

      return openReq;
    },
  };

  return factory;
}

afterEach(async () => {
  const g = globalThis as typeof globalThis & {
    chrome?: { extension?: { inIncognitoContext?: boolean } };
  };
  if (g.chrome?.extension) {
    delete g.chrome.extension.inIncognitoContext;
  }
  await clearAllDocumentSessions();
});

describe("fingerprint & URL sanitization utilities", () => {
  it("computes identical SHA-256 for ArrayBuffer, Uint8Array, and non-zero byteOffset subarray views without leaking surrounding bytes", async () => {
    const payload = new TextEncoder().encode("attention-is-all-you-need.pdf");
    const expectedHex = await computeStringSha256(
      "attention-is-all-you-need.pdf",
    );
    expect(expectedHex).toMatch(/^[0-9a-f]{64}$/);

    const exactBuffer = payload.buffer.slice(
      payload.byteOffset,
      payload.byteOffset + payload.byteLength,
    );
    expect(await computeBytesSha256(exactBuffer)).toBe(expectedHex);

    const padded = new Uint8Array(payload.byteLength + 19);
    padded.fill(0xfe);
    padded.set(payload, 7);
    const slicedView = padded.subarray(7, 7 + payload.byteLength);
    expect(slicedView.byteOffset).toBe(7);
    expect(slicedView.byteLength).toBe(payload.byteLength);

    expect(await computeBytesSha256(slicedView)).toBe(expectedHex);
  });

  it("computes known SHA-256 and FNV-1a vectors and normalizes anchor whitespace", async () => {
    expect(await computeBytesSha256(new Uint8Array(0))).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(normalizeAnchorText("  Hello   \n\t  world  ")).toBe("Hello world");
    expect(fnv1aHex("")).toBe("811c9dc5");
    expect(fnv1aHex("foobar")).toBe("bf9cf968");
    expect(fnv1aHex("  Hello \n world ")).toBe(fnv1aHex("Hello world"));
    expect(fnv1aHex("第一章：引言")).toMatch(/^[0-9a-f]{8}$/);
  });

  it("strips presigned query tokens, hashes, and credentials from http(s) URLs and drops non-http(s) URLs", () => {
    expect(
      sanitizeDocumentSourceUrl(
        "https://bucket.s3.amazonaws.com/papers/arxiv-2401.pdf?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=secret123#page=5",
      ),
    ).toBe("https://bucket.s3.amazonaws.com/papers/arxiv-2401.pdf");

    expect(
      sanitizeDocumentSourceUrl(
        "http://user:token@cdn.example.org:8080/books/novel.epub?sig=abc#ch3",
      ),
    ).toBe("http://cdn.example.org:8080/books/novel.epub");

    expect(sanitizeDocumentSourceUrl(undefined)).toBeUndefined();
    expect(sanitizeDocumentSourceUrl("   ")).toBeUndefined();
    expect(sanitizeDocumentSourceUrl("not-a-valid-url")).toBeUndefined();
    expect(
      sanitizeDocumentSourceUrl("blob:chrome-extension://id/uuid-123"),
    ).toBeUndefined();
    expect(
      sanitizeDocumentSourceUrl("file:///C:/Users/Admin/secret.pdf?token=1"),
    ).toBeUndefined();
    expect(
      sanitizeDocumentSourceUrl("chrome-extension://abcdef/pdf.html?file=x"),
    ).toBeUndefined();
    expect(
      sanitizeDocumentSourceUrl("data:application/pdf;base64,JVBERi0="),
    ).toBeUndefined();
  });
});

describe("dual-layer block helpers & scoped anchor matching", () => {
  it("never overwrites editedText during mergeMachineBlocks and restores machineText when editedText is cleared", () => {
    const hashA = fnv1aHex("Abstract paragraph one.");
    const hashB = fnv1aHex("Abstract paragraph two.");

    let blocks = mergeMachineBlocks(
      {},
      [
        {
          anchorKey: `p1#0:${hashA}`,
          scopeKey: "p1",
          textHash: hashA,
          machineText: "摘要第一段（初版机翻）。",
          serviceId: "google",
        },
        {
          anchorKey: `p1#1:${hashB}`,
          scopeKey: "p1",
          textHash: hashB,
          machineText: "摘要第二段（初版机翻）。",
          serviceId: "google",
        },
      ],
      1000,
    );

    expect(isBlockEdited(blocks[`p1#0:${hashA}`])).toBe(false);
    expect(getEffectiveBlockText(blocks[`p1#0:${hashA}`])).toBe(
      "摘要第一段（初版机翻）。",
    );

    blocks = setUserEditedBlock(
      blocks,
      {
        anchorKey: `p1#0:${hashA}`,
        scopeKey: "p1",
        textHash: hashA,
        editedText: "摘要第一段（人工精修定稿）。",
      },
      1500,
    );

    expect(isBlockEdited(blocks[`p1#0:${hashA}`])).toBe(true);
    expect(getEffectiveBlockText(blocks[`p1#0:${hashA}`])).toBe(
      "摘要第一段（人工精修定稿）。",
    );

    blocks = mergeMachineBlocks(
      blocks,
      [
        {
          anchorKey: `p1#0:${hashA}`,
          scopeKey: "p1",
          textHash: hashA,
          machineText: "摘要第一段（Claude 重译机翻）。",
          serviceId: "claude",
        },
        {
          anchorKey: `p1#1:${hashB}`,
          scopeKey: "p1",
          textHash: hashB,
          machineText: "摘要第二段（Claude 重译机翻）。",
          serviceId: "claude",
        },
      ],
      2000,
    );

    expect(blocks[`p1#0:${hashA}`]?.editedText).toBe(
      "摘要第一段（人工精修定稿）。",
    );
    expect(blocks[`p1#0:${hashA}`]?.machineText).toBe(
      "摘要第一段（Claude 重译机翻）。",
    );
    expect(blocks[`p1#0:${hashA}`]?.serviceId).toBe("claude");
    expect(getEffectiveBlockText(blocks[`p1#0:${hashA}`])).toBe(
      "摘要第一段（人工精修定稿）。",
    );
    expect(getEffectiveBlockText(blocks[`p1#1:${hashB}`])).toBe(
      "摘要第二段（Claude 重译机翻）。",
    );

    blocks = setUserEditedBlock(
      blocks,
      {
        anchorKey: `p1#0:${hashA}`,
        scopeKey: "p1",
        textHash: hashA,
        editedText: null,
      },
      2500,
    );
    expect(isBlockEdited(blocks[`p1#0:${hashA}`])).toBe(false);
    expect(getEffectiveBlockText(blocks[`p1#0:${hashA}`])).toBe(
      "摘要第一段（Claude 重译机翻）。",
    );

    const hashC = fnv1aHex("Manual note");
    blocks = setUserEditedBlock(
      blocks,
      {
        anchorKey: `p1#2:${hashC}`,
        scopeKey: "p1",
        textHash: hashC,
        editedText: "纯手写译注",
      },
      3000,
    );
    expect(getEffectiveBlockText(blocks[`p1#2:${hashC}`])).toBe("纯手写译注");

    blocks = setUserEditedBlock(
      blocks,
      {
        anchorKey: `p1#2:${hashC}`,
        scopeKey: "p1",
        textHash: hashC,
        editedText: null,
      },
      3100,
    );
    expect(blocks[`p1#2:${hashC}`]).toBeUndefined();
  });

  it("matches shifted paragraph indices within the same scopeKey via textHash while rejecting ambiguous duplicates", () => {
    const uniqueHash = fnv1aHex("Theorem 1. Let G be a compact Lie group.");
    const dupHash = fnv1aHex("Proof.");

    const blocks: Record<string, SessionBlockRecord> = {
      [`p4#2:${uniqueHash}`]: {
        anchorKey: `p4#2:${uniqueHash}`,
        scopeKey: "p4",
        textHash: uniqueHash,
        machineText: "定理 1（机翻）",
        editedText: "定理 1：设 G 为紧李群。",
        updatedAt: 100,
      },
      [`p4#3:${dupHash}`]: {
        anchorKey: `p4#3:${dupHash}`,
        scopeKey: "p4",
        textHash: dupHash,
        editedText: "证明（一）。",
        updatedAt: 100,
      },
      [`p4#8:${dupHash}`]: {
        anchorKey: `p4#8:${dupHash}`,
        scopeKey: "p4",
        textHash: dupHash,
        editedText: "证明（二）。",
        updatedAt: 100,
      },
    };

    expect(
      matchBlockRecord(blocks, `p4#8:${dupHash}`, dupHash, "p4")?.editedText,
    ).toBe("证明（二）。");

    const shiftedMatch = matchBlockRecord(
      blocks,
      `p4#3:${uniqueHash}`,
      uniqueHash,
      "p4",
    );
    expect(shiftedMatch?.editedText).toBe("定理 1：设 G 为紧李群。");

    expect(
      matchBlockRecord(blocks, `p5#3:${uniqueHash}`, uniqueHash, "p5"),
    ).toBeUndefined();

    expect(
      matchBlockRecord(blocks, `p4#9:${dupHash}`, dupHash, "p4"),
    ).toBeUndefined();
  });

  it("never clobbers or migrates duplicate source-text blocks in the same scope during separate edits, resets, or incremental machine batches", async () => {
    const yesHash = fnv1aHex("Yes.");
    const cue1 = `cue#1:1000-2000:${yesHash}`;
    const cue5 = `cue#5:8000-9000:${yesHash}`;
    const liveCueAnchors = new Set([cue1, cue5]);

    const fakeIdb = createFakeIndexedDB();
    const store = createDocumentSessionStore({
      indexedDB: fakeIdb as unknown as IDBFactory,
    });
    const docHash = "8".repeat(64);

    // 1. User manually edits cue 1 ("Yes.") before cue 5 has any record
    await store.saveDocumentSession({
      docType: "subtitle",
      docHash,
      targetLanguage: "zh-CN",
      fileName: "dialogue.srt",
      userEdit: {
        anchorKey: cue1,
        scopeKey: "cues",
        textHash: yesHash,
        editedText: "是的。",
        fallbackMachineText: "是",
      },
      now: 100,
    });

    // Matching cue 5 with activeAnchors / duplicateTextCountInScope rejects live cue 1
    const afterCue1 = await store.loadDocumentSession(
      "subtitle",
      docHash,
      "zh-CN",
    );
    expect(
      matchBlockRecord(afterCue1!.blocks, cue5, yesHash, "cues", {
        activeAnchors: liveCueAnchors,
        duplicateTextCountInScope: 2,
      }),
    ).toBeUndefined();
    expect(
      matchBlockRecord(afterCue1!.blocks, cue5, yesHash, "cues", {
        activeAnchors: liveCueAnchors,
      }),
    ).toBeUndefined();

    // 2. Incremental machine translation arrives ONLY for cue 5 -> must NOT steal or delete cue 1!
    await store.saveDocumentSession({
      docType: "subtitle",
      docHash,
      targetLanguage: "zh-CN",
      fileName: "dialogue.srt",
      machineBlocks: [
        {
          anchorKey: cue5,
          scopeKey: "cues",
          textHash: yesHash,
          machineText: "没错（机翻）",
          serviceId: "openai",
        },
      ],
      now: 200,
    });

    const afterMachineCue5 = await store.loadDocumentSession(
      "subtitle",
      docHash,
      "zh-CN",
    );
    expect(afterMachineCue5?.blocks[cue1]?.editedText).toBe("是的。");
    expect(afterMachineCue5?.blocks[cue5]?.editedText).toBeUndefined();
    expect(afterMachineCue5?.blocks[cue5]?.machineText).toBe("没错（机翻）");

    // 3. User edits cue 5 with a distinct contextual translation (even if activeScopeAnchors is passed!)
    await store.saveDocumentSession({
      docType: "subtitle",
      docHash,
      targetLanguage: "zh-CN",
      fileName: "dialogue.srt",
      userEdit: {
        anchorKey: cue5,
        scopeKey: "cues",
        textHash: yesHash,
        editedText: "那当然！",
        activeScopeAnchors: liveCueAnchors,
      },
      now: 300,
    });

    const bothEdited = await store.loadDocumentSession(
      "subtitle",
      docHash,
      "zh-CN",
    );
    expect(bothEdited?.editedCount).toBe(2);
    expect(bothEdited?.translatedCount).toBe(2);
    expect(getEffectiveBlockText(bothEdited?.blocks[cue1])).toBe("是的。");
    expect(getEffectiveBlockText(bothEdited?.blocks[cue5])).toBe("那当然！");

    // 4. Resetting cue 5 (editedText: null) restores cue 5's machineText without touching cue 1!
    await store.saveDocumentSession({
      docType: "subtitle",
      docHash,
      targetLanguage: "zh-CN",
      fileName: "dialogue.srt",
      userEdit: {
        anchorKey: cue5,
        scopeKey: "cues",
        textHash: yesHash,
        editedText: null,
      },
      now: 400,
    });

    const afterResetCue5 = await store.loadDocumentSession(
      "subtitle",
      docHash,
      "zh-CN",
    );
    expect(afterResetCue5?.editedCount).toBe(1);
    expect(getEffectiveBlockText(afterResetCue5?.blocks[cue1])).toBe("是的。");
    expect(isBlockEdited(afterResetCue5?.blocks[cue5])).toBe(false);
    expect(getEffectiveBlockText(afterResetCue5?.blocks[cue5])).toBe(
      "没错（机翻）",
    );
  });

  it("migrates editedText on shifted paragraph indices ONLY when activeScopeAnchors proves the old anchor is orphaned and textHash is unique in scope", () => {
    const uniqueHash = fnv1aHex(
      "Lemma 2. Every bounded sequence has a convergent subsequence.",
    );

    // Initially stored at index #2 on page 4 with user edit
    let blocks: Record<string, SessionBlockRecord> = {
      [`p4#2:${uniqueHash}`]: {
        anchorKey: `p4#2:${uniqueHash}`,
        scopeKey: "p4",
        textHash: uniqueHash,
        machineText: "引理 2（初版机翻）",
        editedText: "引理 2：每个有界数列必有收敛子列。",
        serviceId: "google",
        updatedAt: 100,
      },
    };

    // Without activeScopeAnchors, incremental mergeMachineBlocks operates strictly by exact anchorKey
    const withoutScopeProof = mergeMachineBlocks(
      blocks,
      [
        {
          anchorKey: `p4#3:${uniqueHash}`,
          scopeKey: "p4",
          textHash: uniqueHash,
          machineText: "引理 2（增量机翻）",
          serviceId: "claude",
        },
      ],
      150,
    );
    expect(withoutScopeProof[`p4#2:${uniqueHash}`]?.editedText).toBe(
      "引理 2：每个有界数列必有收敛子列。",
    );
    expect(withoutScopeProof[`p4#3:${uniqueHash}`]?.editedText).toBeUndefined();

    // With activeScopeAnchors proving p4#2 is orphaned and uniqueHash occurs once on p4,
    // mergeMachineBlocks migrates editedText cleanly to p4#3 without orphan duplicates
    const livePage4AfterFirstShift = new Set([
      "p4#0:11111111",
      `p4#3:${uniqueHash}`,
    ]);
    blocks = mergeMachineBlocks(
      blocks,
      [
        {
          anchorKey: `p4#3:${uniqueHash}`,
          scopeKey: "p4",
          textHash: uniqueHash,
          machineText: "引理 2（重译机翻）",
          serviceId: "claude",
        },
      ],
      200,
      { activeScopeAnchors: livePage4AfterFirstShift },
    );

    expect(blocks[`p4#2:${uniqueHash}`]).toBeUndefined();
    expect(Object.keys(blocks)).toEqual([`p4#3:${uniqueHash}`]);
    expect(blocks[`p4#3:${uniqueHash}`]?.editedText).toBe(
      "引理 2：每个有界数列必有收敛子列。",
    );
    expect(blocks[`p4#3:${uniqueHash}`]?.machineText).toBe(
      "引理 2（重译机翻）",
    );
    expect(
      getEffectiveBlockText(
        matchBlockRecord(blocks, `p4#3:${uniqueHash}`, uniqueHash, "p4", {
          activeAnchors: livePage4AfterFirstShift,
          duplicateTextCountInScope: 1,
        }),
      ),
    ).toBe("引理 2：每个有界数列必有收敛子列。");

    // If paragraph shifts again (#3 -> #4) and user resets edit (editedText: null) with activeScopeAnchors,
    // setUserEditedBlock deletes orphaned #3 and restores machineText at #4
    const livePage4AfterSecondShift = new Set([
      "p4#0:11111111",
      `p4#4:${uniqueHash}`,
    ]);
    blocks = setUserEditedBlock(
      blocks,
      {
        anchorKey: `p4#4:${uniqueHash}`,
        scopeKey: "p4",
        textHash: uniqueHash,
        editedText: null,
        activeScopeAnchors: livePage4AfterSecondShift,
      },
      300,
    );
    expect(blocks[`p4#3:${uniqueHash}`]).toBeUndefined();
    expect(Object.keys(blocks)).toEqual([`p4#4:${uniqueHash}`]);
    expect(isBlockEdited(blocks[`p4#4:${uniqueHash}`])).toBe(false);
    expect(getEffectiveBlockText(blocks[`p4#4:${uniqueHash}`])).toBe(
      "引理 2（重译机翻）",
    );
  });
});

describe("document session persistence, concurrency, multi-language slots & physical isolation", () => {
  it("isolates multiple targetLanguage sessions for the same docHash and omits blocks in recent summaries", async () => {
    const fakeIdb = createFakeIndexedDB();
    const store = createDocumentSessionStore({
      indexedDB: fakeIdb as unknown as IDBFactory,
    });

    const docHash = "a".repeat(64);
    const h0 = fnv1aHex("Chapter 1");

    const zhRes = await store.saveDocumentSession({
      docType: "epub",
      docHash,
      targetLanguage: "zh-CN",
      fileName: "distributed-systems.epub",
      fileByteLength: 512_000,
      sourceUrl:
        "https://library.example.com/books/distributed-systems.epub?token=temp999#epubcfi(/6/4)",
      selectedChapterIdx: 3,
      scrollRatio: 0.65,
      viewMode: "bilingual",
      fontScale: 1.15,
      totalBlocks: 40,
      machineBlocks: [
        {
          anchorKey: `ch3.xhtml#0:${h0}`,
          scopeKey: "ch3.xhtml",
          textHash: h0,
          machineText: "第一章",
          serviceId: "openai",
        },
      ],
      userEdit: {
        anchorKey: `ch3.xhtml#0:${h0}`,
        scopeKey: "ch3.xhtml",
        textHash: h0,
        editedText: "第 1 章：导论",
      },
      now: 10_000,
    });
    expect(zhRes).toEqual({ persisted: true });

    const jaRes = await store.saveDocumentSession({
      docType: "epub",
      docHash,
      targetLanguage: "ja",
      fileName: "distributed-systems.epub",
      selectedChapterIdx: 1,
      scrollRatio: 0.2,
      viewMode: "translation-only",
      machineBlocks: [
        {
          anchorKey: `ch1.xhtml#0:${h0}`,
          scopeKey: "ch1.xhtml",
          textHash: h0,
          machineText: "第1章",
          serviceId: "deepl",
        },
      ],
      now: 20_000,
    });
    expect(jaRes).toEqual({ persisted: true });

    expect(fakeIdb.databases.has(DOCUMENT_SESSION_DB_NAME)).toBe(true);

    const zhSession = await store.loadDocumentSession("epub", docHash, "zh-CN");
    const jaSession = await store.loadDocumentSession("epub", docHash, "ja");

    expect(zhSession).not.toBeNull();
    expect(zhSession?.sourceUrl).toBe(
      "https://library.example.com/books/distributed-systems.epub",
    );
    expect(zhSession?.selectedChapterIdx).toBe(3);
    expect(zhSession?.scrollRatio).toBe(0.65);
    expect(zhSession?.translatedCount).toBe(1);
    expect(zhSession?.editedCount).toBe(1);
    expect(
      getEffectiveBlockText(zhSession?.blocks[`ch3.xhtml#0:${h0}`]),
    ).toBe("第 1 章：导论");

    expect(jaSession).not.toBeNull();
    expect(jaSession?.selectedChapterIdx).toBe(1);
    expect(jaSession?.translatedCount).toBe(1);
    expect(jaSession?.editedCount).toBe(0);
    expect(
      getEffectiveBlockText(jaSession?.blocks[`ch1.xhtml#0:${h0}`]),
    ).toBe("第1章");

    await store.saveDocumentSession({
      docType: "epub",
      docHash,
      targetLanguage: "zh-CN",
      selectedChapterIdx: 4,
      scrollRatio: 0.12,
      now: 30_000,
    });
    const zhUpdated = await store.loadDocumentSession("epub", docHash, "zh-CN");
    expect(zhUpdated?.createdAt).toBe(10_000);
    expect(zhUpdated?.updatedAt).toBe(30_000);
    expect(zhUpdated?.selectedChapterIdx).toBe(4);
    expect(zhUpdated?.editedCount).toBe(1);
    expect(
      getEffectiveBlockText(zhUpdated?.blocks[`ch3.xhtml#0:${h0}`]),
    ).toBe("第 1 章：导论");

    expect(await store.listDocumentLanguages("epub", docHash)).toEqual([
      "zh-CN",
      "ja",
    ]);

    const recent = await store.listRecentDocumentSessions({
      docType: "epub",
      limit: 10,
    });
    expect(recent).toHaveLength(2);
    expect(recent[0]?.targetLanguage).toBe("zh-CN");
    expect(recent[1]?.targetLanguage).toBe("ja");
    expect("blocks" in recent[0]!).toBe(false);

    const translationCache = new TranslationCache({
      indexedDB: fakeIdb as unknown as IDBFactory,
    });
    await translationCache.set(
      { serviceId: "openai", from: "en", to: "zh-CN", text: "hello" },
      { text: "你好", ts: Date.now() },
    );
    await translationCache.clear();
    expect(await translationCache.count()).toBe(0);
    expect(
      await store.loadDocumentSession("epub", docHash, "zh-CN"),
    ).not.toBeNull();
  });

  it("serializes concurrent Promise.all saveDocumentSession calls without lost updates or out-of-order timestamps", async () => {
    let clock = 1_000;
    const fakeIdb = createFakeIndexedDB();
    const store = createDocumentSessionStore({
      indexedDB: fakeIdb as unknown as IDBFactory,
      now: () => {
        clock += 100;
        return clock;
      },
    });

    const docHash = "f".repeat(64);
    const h1 = fnv1aHex("First paragraph");
    const h2 = fnv1aHex("Second paragraph");

    const results = await Promise.all([
      store.saveDocumentSession({
        docType: "pdf",
        docHash,
        targetLanguage: "zh-CN",
        fileName: "concurrent.pdf",
        machineBlocks: [
          {
            anchorKey: `p1#0:${h1}`,
            scopeKey: "p1",
            textHash: h1,
            machineText: "第一段机翻",
            serviceId: "openai",
          },
          {
            anchorKey: `p1#1:${h2}`,
            scopeKey: "p1",
            textHash: h2,
            machineText: "第二段机翻",
            serviceId: "openai",
          },
        ],
      }),
      store.saveDocumentSession({
        docType: "pdf",
        docHash,
        targetLanguage: "zh-CN",
        userEdit: {
          anchorKey: `p1#0:${h1}`,
          scopeKey: "p1",
          textHash: h1,
          editedText: "第一段人工校订",
        },
      }),
      store.saveDocumentSession({
        docType: "pdf",
        docHash,
        targetLanguage: "zh-CN",
        currentPage: 7,
        scrollRatio: 0.42,
      }),
    ]);

    expect(results).toEqual([
      { persisted: true },
      { persisted: true },
      { persisted: true },
    ]);

    const finalSession = await store.loadDocumentSession(
      "pdf",
      docHash,
      "zh-CN",
    );
    expect(finalSession).not.toBeNull();
    expect(finalSession?.fileName).toBe("concurrent.pdf");
    expect(finalSession?.currentPage).toBe(7);
    expect(finalSession?.scrollRatio).toBe(0.42);
    expect(finalSession?.translatedCount).toBe(2);
    expect(finalSession?.editedCount).toBe(1);
    expect(finalSession?.createdAt).toBe(1_100);
    expect(finalSession?.updatedAt).toBe(1_300);
    expect(
      getEffectiveBlockText(finalSession?.blocks[`p1#0:${h1}`]),
    ).toBe("第一段人工校订");
    expect(finalSession?.blocks[`p1#0:${h1}`]?.machineText).toBe("第一段机翻");
    expect(
      getEffectiveBlockText(finalSession?.blocks[`p1#1:${h2}`]),
    ).toBe("第二段机翻");
  });

  it("works out-of-the-box via default singleton memory fallback when IndexedDB is unavailable", async () => {
    const docHash = "b".repeat(64);
    expect(
      await saveDocumentSession({
        docType: "subtitle",
        docHash,
        targetLanguage: "zh-CN",
        fileName: "lecture-01.srt",
        autoFollow: true,
        machineBlocks: [
          {
            anchorKey: "cue#0:0-2000:12345678",
            textHash: "12345678",
            machineText: "欢迎来到第一讲。",
          },
        ],
      }),
    ).toEqual({ persisted: true });

    const binaryRes = await saveDocumentBinary({
      docHash,
      docType: "subtitle",
      fileName: "lecture-01.srt",
      bytes: new TextEncoder().encode("1\n00:00:00,000 --> 00:00:02,000\nWelcome\n"),
    });
    expect(binaryRes).toEqual({ persisted: true });

    const loaded = await loadDocumentSession("subtitle", docHash, "zh-CN");
    expect(loaded?.hasStoredBinary).toBe(true);
    expect(loaded?.autoFollow).toBe(true);
    expect(await listDocumentLanguages("subtitle", docHash)).toEqual(["zh-CN"]);
    expect(await listRecentDocumentSessions()).toHaveLength(1);
    expect((await loadDocumentBinary(docHash))?.fileName).toBe("lecture-01.srt");
    expect((await getDocumentSessionStorageStats()).sessionCount).toBe(1);

    await deleteDocumentHistory(docHash);
    expect(await loadDocumentSession("subtitle", docHash, "zh-CN")).toBeNull();
  });
});

describe("binary bookshelf LRU caps (20 MB per file, 5 files max, 80 MB total)", () => {
  it("rejects binaries > 20 MB with reason 'too_large' and ensures hasStoredBinary is false", async () => {
    expect(MAX_BINARY_FILE_BYTES).toBe(20 * 1024 * 1024);
    expect(MAX_BINARY_FILES).toBe(5);
    expect(MAX_BINARY_TOTAL_BYTES).toBe(80 * 1024 * 1024);

    const fakeIdb = createFakeIndexedDB();
    const store = createDocumentSessionStore({
      indexedDB: fakeIdb as unknown as IDBFactory,
    });
    const docHash = "c".repeat(64);

    await store.saveDocumentBinary({
      docHash,
      docType: "pdf",
      fileName: "big-scan.pdf",
      bytes: new Uint8Array(1024),
      now: 100,
    });
    await store.saveDocumentSession({
      docType: "pdf",
      docHash,
      targetLanguage: "zh-CN",
      fileName: "big-scan.pdf",
      currentPage: 2,
      now: 200,
    });
    expect(
      (await store.loadDocumentSession("pdf", docHash, "zh-CN"))
        ?.hasStoredBinary,
    ).toBe(true);

    const oversized = new Uint8Array(MAX_BINARY_FILE_BYTES + 1);
    const res = await store.saveDocumentBinary({
      docHash,
      docType: "pdf",
      fileName: "big-scan.pdf",
      bytes: oversized,
      now: 300,
    });
    expect(res).toEqual({ persisted: false, reason: "too_large" });
    expect(await store.loadDocumentBinary(docHash)).toBeNull();
    expect(
      (await store.loadDocumentSession("pdf", docHash, "zh-CN"))
        ?.hasStoredBinary,
    ).toBe(false);
  });

  it("evicts oldest binary when file count exceeds 5 and refreshes LRU recency on loadDocumentBinary", async () => {
    let clock = 1_000;
    const fakeIdb = createFakeIndexedDB();
    const store = createDocumentSessionStore({
      indexedDB: fakeIdb as unknown as IDBFactory,
      now: () => clock,
    });

    for (let i = 1; i <= 5; i += 1) {
      clock = i * 1_000;
      const docHash = `doc-${i}`;
      await store.saveDocumentSession({
        docType: "pdf",
        docHash,
        targetLanguage: "zh-CN",
        fileName: `paper-${i}.pdf`,
      });
      const res = await store.saveDocumentBinary({
        docHash,
        docType: "pdf",
        fileName: `paper-${i}.pdf`,
        bytes: new Uint8Array([i, i + 1, i + 2]),
      });
      expect(res).toEqual({ persisted: true });
    }

    clock = 6_000;
    const doc1Loaded = await store.loadDocumentBinary("doc-1");
    expect(Array.from(doc1Loaded?.bytes ?? [])).toEqual([1, 2, 3]);

    clock = 7_000;
    await store.saveDocumentSession({
      docType: "pdf",
      docHash: "doc-6",
      targetLanguage: "zh-CN",
      fileName: "paper-6.pdf",
    });
    await store.saveDocumentBinary({
      docHash: "doc-6",
      docType: "pdf",
      fileName: "paper-6.pdf",
      bytes: new Uint8Array([6, 7, 8]),
    });

    expect(await store.loadDocumentBinary("doc-2")).toBeNull();
    expect(await store.loadDocumentBinary("doc-1")).not.toBeNull();
    expect(await store.loadDocumentBinary("doc-6")).not.toBeNull();

    const evictedSession = await store.loadDocumentSession(
      "pdf",
      "doc-2",
      "zh-CN",
    );
    expect(evictedSession).not.toBeNull();
    expect(evictedSession?.hasStoredBinary).toBe(false);

    const activeSession = await store.loadDocumentSession(
      "pdf",
      "doc-6",
      "zh-CN",
    );
    expect(activeSession?.hasStoredBinary).toBe(true);

    const stats = await store.getDocumentSessionStorageStats();
    expect(stats.binaryCount).toBe(5);
    expect(stats.sessionCount).toBe(6);
  });

  it("evicts oldest binaries until total bytes <= 80 MB and flips evicted sessions hasStoredBinary to false", async () => {
    const fakeIdb = createFakeIndexedDB();
    const store = createDocumentSessionStore({
      indexedDB: fakeIdb as unknown as IDBFactory,
    });

    const nineteenMb = 19 * 1024 * 1024;
    for (let i = 1; i <= 4; i += 1) {
      const docHash = `heavy-${i}`;
      await store.saveDocumentSession({
        docType: "pdf",
        docHash,
        targetLanguage: "zh-CN",
        fileName: `heavy-${i}.pdf`,
        now: i * 100,
      });
      await store.saveDocumentSession({
        docType: "pdf",
        docHash,
        targetLanguage: "ja",
        fileName: `heavy-${i}.pdf`,
        now: i * 100 + 1,
      });
      const res = await store.saveDocumentBinary({
        docHash,
        docType: "pdf",
        fileName: `heavy-${i}.pdf`,
        bytes: new Uint8Array(nineteenMb),
        now: i * 100,
      });
      expect(res).toEqual({ persisted: true });
    }

    await store.saveDocumentSession({
      docType: "pdf",
      docHash: "heavy-5",
      targetLanguage: "zh-CN",
      fileName: "heavy-5.pdf",
      now: 500,
    });
    const fifthRes = await store.saveDocumentBinary({
      docHash: "heavy-5",
      docType: "pdf",
      fileName: "heavy-5.pdf",
      bytes: new Uint8Array(nineteenMb),
      now: 500,
    });
    expect(fifthRes).toEqual({ persisted: true });

    expect(await store.loadDocumentBinary("heavy-1")).toBeNull();
    expect(
      (await store.loadDocumentSession("pdf", "heavy-1", "zh-CN"))
        ?.hasStoredBinary,
    ).toBe(false);
    expect(
      (await store.loadDocumentSession("pdf", "heavy-1", "ja"))
        ?.hasStoredBinary,
    ).toBe(false);
    expect(
      (await store.loadDocumentSession("pdf", "heavy-5", "zh-CN"))
        ?.hasStoredBinary,
    ).toBe(true);

    const stats = await store.getDocumentSessionStorageStats();
    expect(stats.binaryCount).toBe(4);
    expect(stats.binaryTotalBytes).toBe(4 * nineteenMb);
    expect(stats.binaryTotalBytes).toBeLessThanOrEqual(MAX_BINARY_TOTAL_BYTES);
  });
});

describe("incognito protection, strict W3C QuotaExceededError handling, resilient reads & lifecycle cleanup", () => {
  it("refuses writes with reason 'incognito' and reads empty in incognito context", async () => {
    const g = globalThis as typeof globalThis & {
      chrome?: { extension?: { inIncognitoContext?: boolean } };
    };
    g.chrome = {
      ...(g.chrome ?? {}),
      extension: { inIncognitoContext: true },
    };

    const fakeIdb = createFakeIndexedDB();
    const store = createDocumentSessionStore({
      indexedDB: fakeIdb as unknown as IDBFactory,
    });
    const docHash = "d".repeat(64);

    expect(
      await store.saveDocumentSession({
        docType: "pdf",
        docHash,
        targetLanguage: "zh-CN",
        fileName: "private.pdf",
        currentPage: 1,
      }),
    ).toEqual({ persisted: false, reason: "incognito" });

    expect(
      await store.saveDocumentBinary({
        docHash,
        docType: "pdf",
        fileName: "private.pdf",
        bytes: new Uint8Array([1, 2, 3]),
      }),
    ).toEqual({ persisted: false, reason: "incognito" });

    expect(
      await store.loadDocumentSession("pdf", docHash, "zh-CN"),
    ).toBeNull();
    expect(await store.loadDocumentBinary(docHash)).toBeNull();
    expect(await store.listDocumentLanguages("pdf", docHash)).toEqual([]);
    expect(await store.listRecentDocumentSessions()).toEqual([]);
    expect(await store.getDocumentSessionStorageStats()).toEqual({
      sessionCount: 0,
      documentCount: 0,
      editedBlockCount: 0,
      binaryCount: 0,
      binaryTotalBytes: 0,
    });

    expect(fakeIdb.databases.size).toBe(0);
  });

  it("returns reason 'quota_exceeded' with zero unhandled rejections when saveDocumentBinary aborts mid-transaction (including eviction + session sync)", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      let failBinaryQuota = false;
      const fakeIdb = createFakeIndexedDB({
        shouldFailQuota: (_dbName, storeName) =>
          failBinaryQuota && storeName === "binaries",
      });
      const store = createDocumentSessionStore({
        indexedDB: fakeIdb as unknown as IDBFactory,
        maxBinaryFiles: 1,
      });

      // Seed doc-old with a session and binary so the next saveDocumentBinary must evict doc-old
      // AND update sessions for both doc-old and doc-new inside the same transaction.
      await store.saveDocumentSession({
        docType: "pdf",
        docHash: "doc-old",
        targetLanguage: "zh-CN",
        fileName: "old.pdf",
        now: 100,
      });
      expect(
        await store.saveDocumentBinary({
          docHash: "doc-old",
          docType: "pdf",
          fileName: "old.pdf",
          bytes: new Uint8Array([10, 20, 30]),
          now: 100,
        }),
      ).toEqual({ persisted: true });

      await store.saveDocumentSession({
        docType: "pdf",
        docHash: "doc-new",
        targetLanguage: "zh-CN",
        fileName: "new.pdf",
        now: 200,
      });

      // Trigger strict W3C QuotaExceededError on binaries.put -> subsequent requests in tx get AbortError
      failBinaryQuota = true;
      const binaryRes = await store.saveDocumentBinary({
        docHash: "doc-new",
        docType: "pdf",
        fileName: "new.pdf",
        bytes: new Uint8Array([40, 50, 60, 70]),
        now: 200,
      });
      expect(binaryRes).toMatchObject({
        persisted: false,
        reason: "quota_exceeded",
      });

      // Transaction rolled back cleanly: doc-old binary and hasStoredBinary remain intact!
      expect(await store.loadDocumentBinary("doc-old")).not.toBeNull();
      expect(
        (await store.loadDocumentSession("pdf", "doc-old", "zh-CN"))
          ?.hasStoredBinary,
      ).toBe(true);
      expect(
        (await store.loadDocumentSession("pdf", "doc-new", "zh-CN"))
          ?.hasStoredBinary,
      ).toBe(false);

      // Legacy code 22 quota error on session write is also classified as quota_exceeded
      const legacyIdb = createFakeIndexedDB({
        shouldFailQuota: () => true,
        useLegacyQuotaCode22: true,
      });
      const legacyStore = createDocumentSessionStore({
        indexedDB: legacyIdb as unknown as IDBFactory,
      });
      expect(
        await legacyStore.saveDocumentSession({
          docType: "epub",
          docHash: "e".repeat(64),
          targetLanguage: "zh-CN",
          fileName: "legacy.epub",
        }),
      ).toMatchObject({
        persisted: false,
        reason: "quota_exceeded",
      });

      // Give event loop a turn to surface any stray unhandled rejections
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("still returns cached binary from loadDocumentBinary when QuotaExceededError occurs during best-effort LRU touch", async () => {
    let failQuotaOnWrite = false;
    const fakeIdb = createFakeIndexedDB({
      shouldFailQuota: () => failQuotaOnWrite,
    });
    const store = createDocumentSessionStore({
      indexedDB: fakeIdb as unknown as IDBFactory,
    });
    const docHash = "9".repeat(64);
    const payload = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);

    expect(
      await store.saveDocumentBinary({
        docHash,
        docType: "pdf",
        fileName: "cached-near-full.pdf",
        bytes: payload,
        now: 500,
      }),
    ).toEqual({ persisted: true });

    // Origin quota is now full: readonly get succeeds, best-effort readwrite LRU touch throws QuotaExceededError
    failQuotaOnWrite = true;
    const loaded = await store.loadDocumentBinary(docHash);
    expect(loaded).not.toBeNull();
    expect(loaded?.fileName).toBe("cached-near-full.pdf");
    expect(Array.from(loaded?.bytes ?? [])).toEqual([
      0x25, 0x50, 0x44, 0x46, 0x2d,
    ]);
  });

  it("degrades all read APIs gracefully to null / [] / zero stats on IDB open failures and reopens stale InvalidStateError connections", async () => {
    let failOpen = true;
    const brokenIdb = createFakeIndexedDB({
      shouldFailOpen: () =>
        failOpen ? new Error("Firefox IndexedDB disabled in profile") : null,
    });
    const store = createDocumentSessionStore({
      indexedDB: brokenIdb as unknown as IDBFactory,
    });
    const docHash = "7".repeat(64);

    await expect(
      store.loadDocumentSession("pdf", docHash, "zh-CN"),
    ).resolves.toBeNull();
    await expect(
      store.listDocumentLanguages("pdf", docHash),
    ).resolves.toEqual([]);
    await expect(store.listRecentDocumentSessions()).resolves.toEqual([]);
    await expect(store.loadDocumentBinary(docHash)).resolves.toBeNull();
    await expect(store.getDocumentSessionStorageStats()).resolves.toEqual({
      sessionCount: 0,
      documentCount: 0,
      editedBlockCount: 0,
      binaryCount: 0,
      binaryTotalBytes: 0,
    });

    // Once DB becomes available, writes succeed, and a force-closed stale connection reopens transparently
    failOpen = false;
    expect(
      await store.saveDocumentSession({
        docType: "pdf",
        docHash,
        targetLanguage: "zh-CN",
        fileName: "recovered.pdf",
        currentPage: 3,
      }),
    ).toEqual({ persisted: true });

    // Force-close active cached handle without firing onclose to simulate stale IDB InvalidStateError
    brokenIdb.lastConnection?.forceCloseForTest();
    expect(
      await store.saveDocumentSession({
        docType: "pdf",
        docHash,
        targetLanguage: "zh-CN",
        currentPage: 9,
      }),
    ).toEqual({ persisted: true });
    brokenIdb.lastConnection?.forceCloseForTest();
    expect(
      (await store.loadDocumentSession("pdf", docHash, "zh-CN"))?.currentPage,
    ).toBe(9);
  });

  it("computes accurate stats and deletes per-document history or clears all sessions cleanly", async () => {
    const fakeIdb = createFakeIndexedDB();
    const store = createDocumentSessionStore({
      indexedDB: fakeIdb as unknown as IDBFactory,
    });

    const docA = "1".repeat(64);
    const docB = "2".repeat(64);

    await store.saveDocumentBinary({
      docHash: docA,
      docType: "pdf",
      fileName: "a.pdf",
      bytes: new Uint8Array(1000),
    });
    await store.saveDocumentSession({
      docType: "pdf",
      docHash: docA,
      targetLanguage: "zh-CN",
      fileName: "a.pdf",
      userEdit: {
        anchorKey: "p1#0:aaaaaaaa",
        scopeKey: "p1",
        textHash: "aaaaaaaa",
        editedText: "编辑一",
        fallbackMachineText: "机翻一",
      },
    });
    await store.saveDocumentSession({
      docType: "pdf",
      docHash: docA,
      targetLanguage: "ja",
      fileName: "a.pdf",
      userEdit: {
        anchorKey: "p1#0:aaaaaaaa",
        scopeKey: "p1",
        textHash: "aaaaaaaa",
        editedText: "編集一",
        fallbackMachineText: "機械一",
      },
    });

    await store.saveDocumentBinary({
      docHash: docB,
      docType: "epub",
      fileName: "b.epub",
      bytes: new Uint8Array(2500),
    });
    await store.saveDocumentSession({
      docType: "epub",
      docHash: docB,
      targetLanguage: "zh-CN",
      fileName: "b.epub",
      machineBlocks: [
        {
          anchorKey: "ch1#0:bbbbbbbb",
          scopeKey: "ch1",
          textHash: "bbbbbbbb",
          machineText: "仅机翻无编辑",
        },
      ],
    });

    expect(await store.getDocumentSessionStorageStats()).toEqual({
      sessionCount: 3,
      documentCount: 2,
      editedBlockCount: 2,
      binaryCount: 2,
      binaryTotalBytes: 3500,
    });

    await store.deleteDocumentHistory(docA);
    expect(await store.loadDocumentSession("pdf", docA, "zh-CN")).toBeNull();
    expect(await store.loadDocumentSession("pdf", docA, "ja")).toBeNull();
    expect(await store.loadDocumentBinary(docA)).toBeNull();
    expect(
      await store.loadDocumentSession("epub", docB, "zh-CN"),
    ).not.toBeNull();

    expect(await store.getDocumentSessionStorageStats()).toEqual({
      sessionCount: 1,
      documentCount: 1,
      editedBlockCount: 0,
      binaryCount: 1,
      binaryTotalBytes: 2500,
    });

    await store.clearAllDocumentSessions();
    expect(await store.getDocumentSessionStorageStats()).toEqual({
      sessionCount: 0,
      documentCount: 0,
      editedBlockCount: 0,
      binaryCount: 0,
      binaryTotalBytes: 0,
    });
  });
});
