import { describe, expect, it } from "vitest";

import {
  TranslationCache,
  type TranslationCacheKey,
} from "../../src/background/cache";

const firstKey: TranslationCacheKey = {
  serviceId: "service-a",
  from: "en",
  to: "zh-CN",
  text: "hello",
};

describe("TranslationCache", () => {
  it("reports failed persistent clears even after falling back to memory and allows a retry", async () => {
    let abort = true;
    const db = {
      transaction() {
        const tx = {
          error: new Error("transaction failed"),
          objectStore: () => ({
            indexNames: { contains: () => false },
            openCursor: () => ({}),
            clear: () => undefined,
          }),
          onabort: undefined as (() => void) | undefined,
          oncomplete: undefined as (() => void) | undefined,
        };
        queueMicrotask(() => abort ? tx.onabort?.() : tx.oncomplete?.());
        return tx;
      },
    };
    const factory = {
      open() {
        const req = { result: db, onsuccess: undefined as (() => void) | undefined };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    };
    const cache = new TranslationCache({ indexedDB: factory as unknown as IDBFactory });
    await expect(cache.clearRecent(30 * 60_000)).rejects.toThrow("transaction failed");
    await cache.set(firstKey, { text: "fallback", ts: Date.now() });
    expect(await cache.get(firstKey)).toMatchObject({ text: "fallback" });
    await expect(cache.clear()).rejects.toThrow("transaction failed");
    expect(await cache.get(firstKey)).toBeUndefined();
    abort = false;
    await expect(cache.clear()).resolves.toBeUndefined();
  });

  it("round-trips single and bulk values in the memory fallback", async () => {
    const cache = new TranslationCache({ indexedDB: null });
    await cache.set(firstKey, { text: "你好", ts: 100 });
    expect(await cache.get(firstKey)).toEqual({ text: "你好", ts: 100 });

    const secondKey = { ...firstKey, text: "world" };
    await cache.setMany([{ key: secondKey, value: { text: "世界", ts: 200 } }]);
    expect(await cache.getMany([firstKey, secondKey])).toEqual([
      { text: "你好", ts: 100 },
      { text: "世界", ts: 200 },
    ]);
  });

  it("purges expired values and clears retained values", async () => {
    const cache = new TranslationCache({ indexedDB: null });
    const oldKey = { ...firstKey, text: "old" };
    const freshKey = { ...firstKey, text: "fresh" };
    await cache.set(oldKey, {
      text: "old translation",
      ts: Date.now() - 2 * 86_400_000,
    });
    await cache.set(freshKey, { text: "fresh translation", ts: Date.now() });

    await cache.purge(1);
    expect(await cache.get(oldKey)).toBeUndefined();
    expect(await cache.get(freshKey)).toBeDefined();
    await cache.clear();
    expect(await cache.get(freshKey)).toBeUndefined();
  });

  it("enforces maxAgeDays expiry on get/getMany and supports clearRecent", async () => {
    const cache = new TranslationCache({ indexedDB: null });
    const now = Date.now();
    const expiredKey = { ...firstKey, text: "expired" };
    const oldValidKey = { ...firstKey, text: "old-valid" };
    const recentKey = { ...firstKey, text: "recent" };

    await cache.set(expiredKey, {
      text: "过期",
      ts: now - 10 * 86_400_000,
    });
    await cache.set(oldValidKey, {
      text: "两小时前",
      ts: now - 2 * 3_600_000,
    });
    await cache.set(recentKey, {
      text: "五分钟前",
      ts: now - 5 * 60_000,
    });

    expect(await cache.get(expiredKey, 7)).toBeUndefined();
    expect(await cache.get(oldValidKey, 7)).toMatchObject({ text: "两小时前" });
    expect(
      await cache.getMany([expiredKey, oldValidKey, recentKey], 7),
    ).toEqual([
      undefined,
      expect.objectContaining({ text: "两小时前" }),
      expect.objectContaining({ text: "五分钟前" }),
    ]);

    const removed = await cache.clearRecent(30 * 60_000);
    expect(removed).toBe(1);
    expect(await cache.get(recentKey)).toBeUndefined();
    expect(await cache.get(oldValidKey)).toMatchObject({ text: "两小时前" });
  });

  it("evicts oldest 20% via ts index and retries write on IndexedDB QuotaExceededError", async () => {
    const rows = new Map<string, { key: string; text: string; ts: number }>();
    for (let i = 1; i <= 10; i += 1) {
      rows.set(`old-${i}`, { key: `old-${i}`, text: `v${i}`, ts: i * 100 });
    }

    let quotaFailuresRemaining = 1;
    let openCursorIndexCalls = 0;

    const makeRequest = <T>(fn: () => T): IDBRequest<T> => {
      const req: {
        result?: T;
        error?: unknown;
        onsuccess?: () => void;
        onerror?: () => void;
      } = {};
      queueMicrotask(() => {
        try {
          req.result = fn();
          req.onsuccess?.();
        } catch (err) {
          req.error = err;
          req.onerror?.();
        }
      });
      return req as unknown as IDBRequest<T>;
    };

    const makeCursorRequest = (): IDBRequest<IDBCursorWithValue | null> => {
      openCursorIndexCalls += 1;
      const ordered = [...rows.values()].sort((a, b) => a.ts - b.ts);
      let idx = 0;
      const req: {
        result: IDBCursorWithValue | null;
        onsuccess?: () => void;
        onerror?: () => void;
      } = { result: null };

      const advance = (): void => {
        queueMicrotask(() => {
          if (idx >= ordered.length) {
            req.result = null;
            req.onsuccess?.();
            return;
          }
          const current = ordered[idx]!;
          idx += 1;
          req.result = {
            value: current,
            delete: () => {
              rows.delete(current.key);
            },
            continue: () => {
              advance();
            },
          } as unknown as IDBCursorWithValue;
          req.onsuccess?.();
        });
      };
      advance();
      return req as unknown as IDBRequest<IDBCursorWithValue | null>;
    };

    const fakeDb = {
      objectStoreNames: { contains: () => true },
      transaction: (_storeName: string, mode: string) => {
        let txError: unknown = null;
        const tx: {
          error?: unknown;
          oncomplete?: () => void;
          onerror?: (event?: { target?: { error?: unknown } }) => void;
          onabort?: (event?: { target?: { error?: unknown } }) => void;
          objectStore: () => unknown;
        } = {
          error: null,
          objectStore: () => ({
            indexNames: { contains: (name: string) => name === "ts" },
            index: () => ({ openCursor: makeCursorRequest }),
            openCursor: makeCursorRequest,
            count: () => makeRequest(() => rows.size),
            get: (key: string) => makeRequest(() => rows.get(key)),
            put: (record: { key: string; text: string; ts: number }) => {
              if (mode === "readwrite" && quotaFailuresRemaining > 0) {
                quotaFailuresRemaining -= 1;
                const err = new Error("Storage quota exceeded");
                err.name = "QuotaExceededError";
                txError = err;
                return;
              }
              rows.set(record.key, record);
            },
          }),
        };
        setTimeout(() => {
          if (txError) {
            // Simulate real W3C IndexedDB behavior: tx.error is still null during tx.onerror,
            // while event.target.error carries the QuotaExceededError from store.put().
            tx.error = null;
            tx.onerror?.({ target: { error: txError } });
          } else {
            tx.oncomplete?.();
          }
        }, 0);
        return tx;
      },
      onclose: null as (() => void) | null,
      onversionchange: null as (() => void) | null,
      close: () => undefined,
    };

    const fakeFactory = {
      open: () => {
        const req: { result?: unknown; onsuccess?: () => void } = {};
        queueMicrotask(() => {
          req.result = fakeDb;
          req.onsuccess?.();
        });
        return req;
      },
    };

    const cache = new TranslationCache({
      indexedDB: fakeFactory as unknown as IDBFactory,
      maxEntries: 100,
    });

    await cache.set(firstKey, { text: "配额恢复成功", ts: 2000 });

    // Oldest 20% (2 of 10 entries: old-1 and old-2) were evicted via ts index.
    expect(openCursorIndexCalls).toBe(1);
    expect(rows.has("old-1")).toBe(false);
    expect(rows.has("old-2")).toBe(false);
    expect(rows.has("old-3")).toBe(true);
    // IndexedDB remained active and persisted the new entry!
    expect(await cache.get(firstKey)).toEqual({ text: "配额恢复成功", ts: 2000 });
    expect(await cache.count()).toBe(9);
  });
});
