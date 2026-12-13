import type { LangCode } from "../shared/types";

const DATABASE_NAME = "bilingual-translator-cache";
const STORE_NAME = "translations";
const DATABASE_VERSION = 2;
const DEFAULT_MAX_ENTRIES = 10_000;
const QUOTA_EVICT_FRACTION = 0.2;
const MAX_QUOTA_EVICTION_ATTEMPTS = 2;

/** Inputs that uniquely identify a cached paragraph translation. */
export interface TranslationCacheKey {
  serviceId: string;
  from: LangCode;
  to: LangCode;
  text: string;
  /** Prompt-affecting glossary/context data; omitted for legacy plain requests. */
  variant?: string;
}

/** Persisted translation cache value. */
export interface CachedTranslation {
  text: string;
  createdAt: number;
}

/** IndexedDB representation required by the translation cache design. */
export interface TranslationCacheValue {
  text: string;
  ts: number;
}

interface CacheRecord extends TranslationCacheValue {
  key: string;
}

export interface TranslationCacheOptions {
  indexedDB?: IDBFactory | null;
  databaseName?: string;
  maxEntries?: number;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed."));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    let requestError: unknown;
    transaction.oncomplete = () => resolve();
    transaction.onabort = (event) => {
      const targetErr = (event?.target as IDBRequest | null)?.error;
      reject(
        transaction.error ??
          requestError ??
          targetErr ??
          new Error("IndexedDB transaction aborted."),
      );
    };
    transaction.onerror = (event) => {
      const targetErr = (event?.target as IDBRequest | null)?.error;
      requestError = transaction.error ?? targetErr;
      reject(
        transaction.error ??
          targetErr ??
          new Error("IndexedDB transaction failed."),
      );
    };
  });
}

async function cacheHash(key: TranslationCacheKey): Promise<string> {
  const variant = key.variant === undefined ? "" : `|${key.variant}`;
  const value = `${key.serviceId}|${key.from}|${key.to}|${key.text}${variant}`;
  const digest = await crypto.subtle.digest(
    "SHA-1",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function isExpired(
  value: TranslationCacheValue | undefined,
  maxAgeDays: number | undefined,
  now: number,
): boolean {
  if (!value || maxAgeDays === undefined || maxAgeDays <= 0) return false;
  return now - value.ts > maxAgeDays * 86_400_000;
}

function isTransientIdbError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return (
    name === "InvalidStateError" ||
    name === "TransactionInactiveError" ||
    name === "AbortError"
  );
}

function isQuotaExceededError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 3 && typeof current === "object" && current !== null; depth += 1) {
    const candidate = current as { name?: unknown; code?: unknown; cause?: unknown };
    if (candidate.name === "QuotaExceededError" || candidate.code === 22) {
      return true;
    }
    current = candidate.cause;
  }
  return false;
}

/** IndexedDB cache with an automatic in-memory fallback and LRU/oldest eviction. */
export class TranslationCache {
  private databaseFactory: IDBFactory | null;
  private readonly databaseName: string;
  private readonly maxEntries: number;
  private databasePromise?: Promise<IDBDatabase>;
  private readonly memory = new Map<string, TranslationCacheValue>();

  constructor(options: TranslationCacheOptions = {}) {
    this.databaseFactory =
      options.indexedDB === undefined
        ? typeof globalThis.indexedDB === "undefined"
          ? null
          : globalThis.indexedDB
        : options.indexedDB;
    this.databaseName = options.databaseName ?? DATABASE_NAME;
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries ?? DEFAULT_MAX_ENTRIES));
  }

  private openDatabase(): Promise<IDBDatabase> {
    if (!this.databaseFactory)
      return Promise.reject(new Error("IndexedDB unavailable."));
    if (this.databasePromise) return this.databasePromise;

    const databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = this.databaseFactory?.open(
        this.databaseName,
        DATABASE_VERSION,
      );
      if (!request) {
        reject(new Error("IndexedDB unavailable."));
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        const store = db.objectStoreNames.contains(STORE_NAME)
          ? request.transaction!.objectStore(STORE_NAME)
          : db.createObjectStore(STORE_NAME, { keyPath: "key" });
        if (!store.indexNames.contains("ts")) {
          store.createIndex("ts", "ts");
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
        reject(request.error ?? new Error("Could not open translation cache."));
      request.onblocked = () =>
        reject(new Error("Translation cache upgrade was blocked."));
    }).catch((error) => {
      if (this.databasePromise === databasePromise) {
        this.databasePromise = undefined;
      }
      if (!isTransientIdbError(error)) {
        this.useMemory();
      }
      throw error;
    });
    this.databasePromise = databasePromise;
    return databasePromise;
  }

  private useMemory(): void {
    this.databaseFactory = null;
    this.databasePromise = undefined;
  }

  private async withDatabase<T>(
    operation: (database: IDBDatabase) => Promise<T>,
  ): Promise<T> {
    try {
      const database = await this.openDatabase();
      return await operation(database);
    } catch (error) {
      if (this.databaseFactory && isTransientIdbError(error)) {
        this.databasePromise = undefined;
        const database = await this.openDatabase();
        return await operation(database);
      }
      throw error;
    }
  }

  private memoryGet(
    hash: string,
    maxAgeDays: number | undefined,
    now: number,
  ): TranslationCacheValue | undefined {
    const value = this.memory.get(hash);
    if (!value) return undefined;
    if (isExpired(value, maxAgeDays, now)) {
      this.memory.delete(hash);
      return undefined;
    }
    // Refresh recency for LRU eviction.
    this.memory.delete(hash);
    this.memory.set(hash, value);
    return value;
  }

  private memorySet(hash: string, value: TranslationCacheValue): void {
    if (this.memory.has(hash)) {
      this.memory.delete(hash);
    }
    this.memory.set(hash, value);
    while (this.memory.size > this.maxEntries) {
      const oldestKey = this.memory.keys().next().value;
      if (oldestKey === undefined) break;
      this.memory.delete(oldestKey);
    }
  }

  private async evictOldestFractionIdbEntries(
    database: IDBDatabase,
    fraction = QUOTA_EVICT_FRACTION,
  ): Promise<number> {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    const done = transactionDone(transaction);
    done.catch(() => undefined);
    const store = transaction.objectStore(STORE_NAME);
    const total = await requestResult(store.count());
    if (total <= 0) {
      await done;
      return 0;
    }

    let toEvict = Math.max(1, Math.ceil(total * fraction));
    let evicted = 0;
    const source = store.indexNames.contains("ts") ? store.index("ts") : store;
    await new Promise<void>((resolve, reject) => {
      const request = source.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor || toEvict <= 0) {
          resolve();
          return;
        }
        cursor.delete();
        toEvict -= 1;
        evicted += 1;
        cursor.continue();
      };
      request.onerror = () =>
        reject(request.error ?? new Error("Quota cache eviction failed."));
    });
    await done;
    return evicted;
  }

  private async writeWithQuotaRecovery(
    operation: (database: IDBDatabase) => Promise<void>,
  ): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await this.withDatabase(operation);
        return;
      } catch (error) {
        if (
          !isQuotaExceededError(error) ||
          attempt >= MAX_QUOTA_EVICTION_ATTEMPTS ||
          !this.databaseFactory
        ) {
          throw error;
        }
        const evicted = await this.withDatabase((database) =>
          this.evictOldestFractionIdbEntries(database, QUOTA_EVICT_FRACTION),
        );
        if (evicted <= 0) {
          throw error;
        }
      }
    }
  }

  private async evictExcessIdbEntries(database: IDBDatabase): Promise<void> {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    const done = transactionDone(transaction);
    done.catch(() => undefined);
    const store = transaction.objectStore(STORE_NAME);
    const total = await requestResult(store.count());
    let toEvict = total - this.maxEntries;
    if (toEvict <= 0) {
      await done;
      return;
    }

    const source = store.indexNames.contains("ts") ? store.index("ts") : store;
    await new Promise<void>((resolve, reject) => {
      const request = source.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor || toEvict <= 0) {
          resolve();
          return;
        }
        cursor.delete();
        toEvict -= 1;
        cursor.continue();
      };
      request.onerror = () =>
        reject(request.error ?? new Error("Cache eviction failed."));
    });
    await done;
  }

  async get(
    key: TranslationCacheKey,
    maxAgeDays?: number,
  ): Promise<TranslationCacheValue | undefined> {
    const hash = await cacheHash(key);
    const now = Date.now();
    if (!this.databaseFactory) {
      return this.memoryGet(hash, maxAgeDays, now);
    }

    try {
      return await this.withDatabase(async (database) => {
        const transaction = database.transaction(STORE_NAME, "readonly");
        const record = await requestResult(
          transaction.objectStore(STORE_NAME).get(hash) as IDBRequest<
            CacheRecord | undefined
          >,
        );
        const value = record ? { text: record.text, ts: record.ts } : undefined;
        return isExpired(value, maxAgeDays, now) ? undefined : value;
      });
    } catch {
      this.useMemory();
      return this.memoryGet(hash, maxAgeDays, now);
    }
  }

  async set(
    key: TranslationCacheKey,
    value: TranslationCacheValue,
  ): Promise<void> {
    const hash = await cacheHash(key);
    if (!this.databaseFactory) {
      this.memorySet(hash, value);
      return;
    }

    try {
      await this.writeWithQuotaRecovery(async (database) => {
        const transaction = database.transaction(STORE_NAME, "readwrite");
        const done = transactionDone(transaction);
        done.catch(() => undefined);
        transaction
          .objectStore(STORE_NAME)
          .put({ key: hash, ...value } satisfies CacheRecord);
        await done;
        await this.evictExcessIdbEntries(database);
      });
    } catch {
      this.useMemory();
      this.memorySet(hash, value);
    }
  }

  async getMany(
    keys: readonly TranslationCacheKey[],
    maxAgeDays?: number,
  ): Promise<Array<TranslationCacheValue | undefined>> {
    const hashes = await Promise.all(keys.map(cacheHash));
    const now = Date.now();
    if (!this.databaseFactory) {
      return hashes.map((hash) => this.memoryGet(hash, maxAgeDays, now));
    }

    try {
      return await this.withDatabase(async (database) => {
        const transaction = database.transaction(STORE_NAME, "readonly");
        const store = transaction.objectStore(STORE_NAME);
        const records = await Promise.all(
          hashes.map((hash) =>
            requestResult(store.get(hash) as IDBRequest<CacheRecord | undefined>),
          ),
        );
        return records.map((record) => {
          const value = record ? { text: record.text, ts: record.ts } : undefined;
          return isExpired(value, maxAgeDays, now) ? undefined : value;
        });
      });
    } catch {
      this.useMemory();
      return hashes.map((hash) => this.memoryGet(hash, maxAgeDays, now));
    }
  }

  async setMany(
    entries: readonly {
      key: TranslationCacheKey;
      value: TranslationCacheValue;
    }[],
  ): Promise<void> {
    const records = await Promise.all(
      entries.map(async ({ key, value }) => ({
        key: await cacheHash(key),
        ...value,
      })),
    );
    if (!this.databaseFactory) {
      for (const { key, text, ts } of records)
        this.memorySet(key, { text, ts });
      return;
    }

    try {
      await this.writeWithQuotaRecovery(async (database) => {
        const transaction = database.transaction(STORE_NAME, "readwrite");
        const done = transactionDone(transaction);
        done.catch(() => undefined);
        const store = transaction.objectStore(STORE_NAME);
        for (const record of records) store.put(record satisfies CacheRecord);
        await done;
        await this.evictExcessIdbEntries(database);
      });
    } catch {
      this.useMemory();
      for (const { key, text, ts } of records)
        this.memorySet(key, { text, ts });
    }
  }

  async purge(maxAgeDays: number): Promise<void> {
    const cutoff = Date.now() - maxAgeDays * 86_400_000;
    if (!this.databaseFactory) {
      for (const [key, value] of this.memory) {
        if (value.ts < cutoff) this.memory.delete(key);
      }
      return;
    }

    try {
      await this.withDatabase(async (database) => {
        const transaction = database.transaction(STORE_NAME, "readwrite");
        const store = transaction.objectStore(STORE_NAME);
        const useTsIndex =
          store.indexNames.contains("ts") &&
          typeof globalThis.IDBKeyRange !== "undefined";
        const source = useTsIndex ? store.index("ts") : store;
        const range = useTsIndex
          ? globalThis.IDBKeyRange.upperBound(cutoff, true)
          : undefined;
        await new Promise<void>((resolve, reject) => {
          const request = source.openCursor(range);
          request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) {
              resolve();
              return;
            }
            const record = cursor.value as CacheRecord;
            if (useTsIndex || record.ts < cutoff) cursor.delete();
            cursor.continue();
          };
          request.onerror = () =>
            reject(request.error ?? new Error("Cache purge failed."));
        });
        await transactionDone(transaction);
      });
    } catch {
      this.useMemory();
      for (const [key, value] of this.memory) {
        if (value.ts < cutoff) this.memory.delete(key);
      }
    }
  }

  async clearRecent(maxAgeMs: number): Promise<number> {
    if (!(maxAgeMs > 0)) return 0;
    const cutoff = Date.now() - maxAgeMs;
    const clearMemoryRecent = (): number => {
      let removed = 0;
      for (const [key, value] of this.memory) {
        if (value.ts >= cutoff) {
          this.memory.delete(key);
          removed += 1;
        }
      }
      return removed;
    };

    if (!this.databaseFactory) {
      return clearMemoryRecent();
    }

    try {
      return await this.withDatabase(async (database) => {
        const transaction = database.transaction(STORE_NAME, "readwrite");
        const store = transaction.objectStore(STORE_NAME);
        const useTsIndex =
          store.indexNames.contains("ts") &&
          typeof globalThis.IDBKeyRange !== "undefined";
        const source = useTsIndex ? store.index("ts") : store;
        const range = useTsIndex
          ? globalThis.IDBKeyRange.lowerBound(cutoff, false)
          : undefined;
        let removed = 0;
        await new Promise<void>((resolve, reject) => {
          const request = source.openCursor(range);
          request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) {
              resolve();
              return;
            }
            const record = cursor.value as CacheRecord;
            if (useTsIndex || record.ts >= cutoff) {
              cursor.delete();
              removed += 1;
            }
            cursor.continue();
          };
          request.onerror = () =>
            reject(request.error ?? new Error("Recent cache clear failed."));
        });
        await transactionDone(transaction);
        return removed;
      });
    } catch {
      this.useMemory();
      return clearMemoryRecent();
    }
  }

  async clear(): Promise<void> {
    this.memory.clear();
    if (!this.databaseFactory) return;

    try {
      await this.withDatabase(async (database) => {
        const transaction = database.transaction(STORE_NAME, "readwrite");
        transaction.objectStore(STORE_NAME).clear();
        await transactionDone(transaction);
      });
    } catch {
      this.useMemory();
    }
  }

  async count(): Promise<number> {
    if (!this.databaseFactory) return this.memory.size;

    try {
      return await this.withDatabase(async (database) => {
        const transaction = database.transaction(STORE_NAME, "readonly");
        return await requestResult(transaction.objectStore(STORE_NAME).count());
      });
    } catch {
      this.useMemory();
      return this.memory.size;
    }
  }
}

export const translationCache = new TranslationCache();

/** Look up a translation in IndexedDB. */
export async function getCachedTranslation(
  key: TranslationCacheKey,
  maxAgeDays?: number,
): Promise<CachedTranslation | undefined> {
  const value = await translationCache.get(key, maxAgeDays);
  return value ? { text: value.text, createdAt: value.ts } : undefined;
}

/** Store a translation in IndexedDB. */
export async function setCachedTranslation(
  key: TranslationCacheKey,
  value: CachedTranslation,
): Promise<void> {
  await translationCache.set(key, { text: value.text, ts: value.createdAt });
}

/** Delete entries older than the supplied retention period. */
export async function cleanupTranslationCache(
  maxAgeDays: number,
): Promise<void> {
  await translationCache.purge(maxAgeDays);
}

export async function clearTranslationCache(): Promise<void> {
  await translationCache.clear();
}

export async function clearRecentTranslationCache(
  maxAgeMs: number,
): Promise<number> {
  return translationCache.clearRecent(maxAgeMs);
}

export async function getTranslationCacheCount(): Promise<number> {
  return translationCache.count();
}
