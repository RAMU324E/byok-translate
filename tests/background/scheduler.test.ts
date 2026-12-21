import { describe, expect, it, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import { TranslationCache } from "../../src/background/cache";
import {
  TranslationScheduler,
  type TranslateParagraphsRequest,
} from "../../src/background/scheduler";
import {
  TranslateError,
  type ServiceTranslateResult,
  type TranslationService,
} from "../../src/background/services/base";
import { clearByokLogs, getByokLogs } from "../../src/shared/byok-debug";
import type { TranslateRequest } from "../../src/shared/types";

class FakeService implements TranslationService {
  readonly name: string;
  readonly placeholder = { open: "{", close: "}" };
  readonly calls: string[][] = [];
  active = 0;
  maximumActive = 0;
  supportsPair?: TranslationService["supportsPair"];

  constructor(
    readonly id: string,
    readonly maxBatchSize: number,
    readonly maxBatchChars: number,
    readonly rateLimit: { rps: number; concurrency: number },
    private readonly implementation: (
      request: TranslateRequest,
      signal: AbortSignal,
    ) => Promise<ServiceTranslateResult>,
  ) {
    this.name = id;
  }

  async translate(
    request: TranslateRequest,
    signal: AbortSignal,
  ): Promise<ServiceTranslateResult> {
    this.calls.push([...request.texts]);
    this.active += 1;
    this.maximumActive = Math.max(this.maximumActive, this.active);
    try {
      return await this.implementation(request, signal);
    } finally {
      this.active -= 1;
    }
  }
}

function memoryCache(): TranslationCache {
  return new TranslationCache({ indexedDB: null });
}

function request(
  overrides: Partial<TranslateParagraphsRequest> = {},
): TranslateParagraphsRequest {
  return {
    tabId: 1,
    items: [],
    from: "en",
    to: "zh-CN",
    serviceId: "primary",
    onResult: () => undefined,
    ...overrides,
  };
}

describe("TranslationScheduler", () => {
  it("batches by service limits and schedules priority items first", async () => {
    const service = new FakeService(
      "primary",
      2,
      4,
      { rps: 10_000, concurrency: 1 },
      async ({ texts }) => ({ texts: texts.map((text) => `t:${text}`) }),
    );
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [service],
    });
    const results: string[] = [];

    await scheduler.translateParagraphs(
      request({
        items: [
          { id: "a", text: "aa" },
          { id: "b", text: "bb" },
          { id: "p", text: "p", priority: true },
          { id: "c", text: "ccc" },
        ],
        onResult: (batch) => {
          results.push(...batch.map((item) => item.id));
        },
      }),
    );

    expect(service.calls).toEqual([["p", "aa"], ["bb"], ["ccc"]]);
    expect(results).toEqual(["p", "a", "b", "c"]);
  });

  it("does not exceed the service concurrency limit", async () => {
    const service = new FakeService(
      "primary",
      1,
      100,
      { rps: 10_000, concurrency: 2 },
      async ({ texts }) => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return { texts };
      },
    );
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [service],
    });

    await scheduler.translateParagraphs(
      request({
        items: ["a", "b", "c", "d"].map((id) => ({ id, text: id })),
      }),
    );

    expect(service.maximumActive).toBe(2);
  });

  it("returns cache hits without sending them to the service", async () => {
    const cache = memoryCache();
    await cache.set(
      { serviceId: "primary", from: "en", to: "zh-CN", text: "cached" },
      { text: "已缓存", ts: Date.now() },
    );
    const service = new FakeService(
      "primary",
      10,
      100,
      { rps: 10_000, concurrency: 2 },
      async ({ texts }) => ({ texts: texts.map(() => "新译文") }),
    );
    const scheduler = new TranslationScheduler({ cache, services: [service] });
    const batches: Array<Array<{ id: string; text?: string }>> = [];

    await scheduler.translateParagraphs(
      request({
        items: [
          { id: "hit", text: "cached" },
          { id: "miss", text: "new" },
        ],
        onResult: (batch) => {
          batches.push(batch);
        },
      }),
    );

    expect(service.calls).toEqual([["new"]]);
    expect(batches.flat()).toEqual([
      { id: "hit", text: "已缓存" },
      { id: "miss", text: "新译文" },
    ]);
  });

  it("does not reuse a cached translation across glossary variants", async () => {
    const service = new FakeService(
      "primary",
      10,
      100,
      { rps: 10_000, concurrency: 2 },
      async ({ texts, glossary }) => ({
        texts: texts.map(() => glossary?.[0]?.v ?? "missing"),
      }),
    );
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [service],
    });
    const output: string[] = [];

    for (const term of ["术语甲", "术语乙"]) {
      await scheduler.translateParagraphs(
        request({
          items: [{ id: term, text: "shared source" }],
          glossary: [{ k: "source", v: term }],
          onResult: (batch) => {
            output.push(batch[0]?.text ?? "");
          },
        }),
      );
    }

    expect(service.calls).toHaveLength(2);
    expect(output).toEqual(["术语甲", "术语乙"]);
  });

  it("retries a network failure twice and then uses the fallback service", async () => {
    const primary = new FakeService(
      "primary",
      10,
      100,
      { rps: 10_000, concurrency: 1 },
      async () => {
        throw new TranslateError("network", "offline", {
          serviceId: "primary",
        });
      },
    );
    const fallback = new FakeService(
      "fallback",
      10,
      100,
      { rps: 10_000, concurrency: 1 },
      async ({ texts }) => ({
        texts: texts.map((text) => `fallback:${text}`),
      }),
    );
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [primary, fallback],
      fallbackServices: { primary: "fallback" },
      retryDelayMs: 5,
    });
    const output: Array<{ id: string; text?: string }> = [];

    await scheduler.translateParagraphs(
      request({
        items: [{ id: "a", text: "source" }],
        onResult: (batch) => {
          output.push(...batch);
        },
      }),
    );

    expect(primary.calls).toHaveLength(3);
    expect(fallback.calls).toHaveLength(1);
    expect(output).toEqual([{ id: "a", text: "fallback:source" }]);
  });

  it("skips an unsupported primary service and uses its fallback", async () => {
    const primary = new FakeService(
      "primary",
      10,
      100,
      { rps: 10_000, concurrency: 1 },
      async ({ texts }) => ({ texts }),
    );
    primary.supportsPair = vi.fn(() => false);
    const fallback = new FakeService(
      "fallback",
      10,
      100,
      { rps: 10_000, concurrency: 1 },
      async ({ texts }) => ({
        texts: texts.map((text) => `fallback:${text}`),
      }),
    );
    fallback.supportsPair = vi.fn(() => true);
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [primary, fallback],
      fallbackServices: { primary: "fallback" },
    });
    const output: Array<{ id: string; text?: string }> = [];

    await scheduler.translateParagraphs(
      request({
        items: [{ id: "a", text: "source" }],
        onResult: (batch) => {
          output.push(...batch);
        },
      }),
    );

    expect(primary.calls).toHaveLength(0);
    expect(fallback.calls).toEqual([["source"]]);
    expect(output).toEqual([{ id: "a", text: "fallback:source" }]);
  });

  it("reports a clear error when no configured service supports the pair", async () => {
    const primary = new FakeService(
      "primary",
      10,
      100,
      { rps: 10_000, concurrency: 1 },
      async ({ texts }) => ({ texts }),
    );
    primary.supportsPair = vi.fn(() => false);
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [primary],
    });

    await expect(
      scheduler.translateParagraphs(
        request({ items: [{ id: "a", text: "source" }] }),
      ),
    ).rejects.toMatchObject({
      code: "INVALID_CONFIG",
      message: "No configured service supports en to zh-CN.",
    });
  });

  it("cancelTab aborts active work for that tab", async () => {
    let markStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const service = new FakeService(
      "primary",
      1,
      100,
      { rps: 10_000, concurrency: 1 },
      async (_request, signal) => {
        markStarted?.();
        return await new Promise<ServiceTranslateResult>((_resolve, reject) => {
          signal.addEventListener(
            "abort",
            () => reject(new TranslateError("aborted", "cancelled")),
            { once: true },
          );
        });
      },
    );
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [service],
    });

    const pending = scheduler.translateParagraphs(
      request({
        tabId: 42,
        items: [{ id: "a", text: "source" }],
      }),
    );
    await started;
    scheduler.cancelTab(42);

    await expect(pending).rejects.toMatchObject({ code: "ABORTED" });
  });

  it("bypasses cache reads and writes when config.cache.enabled is false", async () => {
    const cache = memoryCache();
    await cache.set(
      { serviceId: "primary", from: "en", to: "zh-CN", text: "cached" },
      { text: "旧缓存", ts: Date.now() },
    );
    const service = new FakeService(
      "primary",
      10,
      100,
      { rps: 10_000, concurrency: 1 },
      async ({ texts }) => ({ texts: texts.map((text) => `fresh:${text}`) }),
    );
    const scheduler = new TranslationScheduler({
      cache,
      services: [service],
      configProvider: async () =>
        ({
          cache: { enabled: false, maxAgeDays: 30 },
        }) as never,
    });
    const output: Array<{ id: string; text?: string }> = [];

    await scheduler.translateParagraphs(
      request({
        items: [
          { id: "a", text: "cached" },
          { id: "b", text: "new-item" },
        ],
        onResult: (batch) => {
          output.push(...batch);
        },
      }),
    );

    expect(service.calls).toEqual([["cached", "new-item"]]);
    expect(output).toEqual([
      { id: "a", text: "fresh:cached" },
      { id: "b", text: "fresh:new-item" },
    ]);
    expect(
      await cache.get({
        serviceId: "primary",
        from: "en",
        to: "zh-CN",
        text: "new-item",
      }),
    ).toBeUndefined();
  });

  it("hot-updates service queue concurrency when rateLimit changes in config", async () => {
    let currentConcurrency = 1;
    let active = 0;
    let peakActive = 0;
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      configProvider: async () =>
        ({
          cache: { enabled: false, maxAgeDays: 30 },
          services: {
            mock: {
              kind: "mock",
              enabled: true,
              maxBatchSize: 1,
              rateLimit: { concurrency: currentConcurrency, rps: 10_000 },
            },
          },
        }) as never,
    });

    // Warm the queue at concurrency=1
    await scheduler.translateParagraphs(
      request({
        serviceId: "mock",
        items: [{ id: "w", text: "warm" }],
      }),
    );

    // Increase concurrency to 4 without recreating scheduler
    currentConcurrency = 4;
    const origMock = (await import("../../src/background/services/mock")).MockService.prototype.translate;
    const spy = vi
      .spyOn(
        (await import("../../src/background/services/mock")).MockService.prototype,
        "translate",
      )
      .mockImplementation(async function (this: unknown, req) {
        active += 1;
        peakActive = Math.max(peakActive, active);
        await new Promise((r) => setTimeout(r, 25));
        active -= 1;
        return origMock.call(this, req, new AbortController().signal);
      });

    try {
      await scheduler.translateParagraphs(
        request({
          serviceId: "mock",
          items: [
            { id: "1", text: "one" },
            { id: "2", text: "two" },
            { id: "3", text: "three" },
            { id: "4", text: "four" },
          ],
        }),
      );
      expect(peakActive).toBe(4);
    } finally {
      spy.mockRestore();
    }
  });

  it("retries TIMEOUT/retryable errors, skips retrying non-retryable errors, re-chunks fallback, caches under fallback id, and deduplicates batch strings", async () => {
    const cache = memoryCache();
    const timeoutService = new FakeService(
      "primary",
      10,
      1000,
      { rps: 10_000, concurrency: 2 },
      async () => {
        throw new TranslateError("timeout", "timed out", {
          serviceId: "primary",
          retryable: true,
        });
      },
    );
    const fallback = new FakeService(
      "fallback",
      1, // Smaller maxBatchSize than primary!
      1000,
      { rps: 10_000, concurrency: 2 },
      async ({ texts }) => ({
        texts: texts.map((t) => `fb:${t}`),
      }),
    );
    const scheduler = new TranslationScheduler({
      cache,
      services: [timeoutService, fallback],
      fallbackServices: { primary: "fallback" },
      retryDelayMs: 5,
    });

    const output: Array<{ id: string; text?: string }> = [];
    await scheduler.translateParagraphs(
      request({
        items: [
          { id: "1", text: "dup" },
          { id: "2", text: "dup" },
          { id: "3", text: "unique" },
        ],
        onResult: (batch) => {
          output.push(...batch);
        },
      }),
    );

    // Primary deduplicated ["dup", "dup", "unique"] -> ["dup", "unique"], retried twice on TIMEOUT,
    // then bisected unique texts into ["dup"] and ["unique"] without duplicating "dup" calls.
    expect(timeoutService.calls).toEqual([
      ["dup", "unique"],
      ["dup", "unique"],
      ["dup", "unique"],
      ["dup"],
      ["unique"],
    ]);
    // Fallback re-chunked to maxBatchSize=1
    expect(fallback.calls.every((chunk) => chunk.length === 1)).toBe(true);
    expect(output).toEqual([
      { id: "1", text: "fb:dup" },
      { id: "2", text: "fb:dup" },
      { id: "3", text: "fb:unique" },
    ]);
    // Cached under fallback.id, NOT primary.id!
    expect(
      await cache.get({
        serviceId: "primary",
        from: "en",
        to: "zh-CN",
        text: "unique",
      }),
    ).toBeUndefined();
    expect(
      (
        await cache.get({
          serviceId: "fallback",
          from: "en",
          to: "zh-CN",
          text: "unique",
        })
      )?.text,
    ).toBe("fb:unique");

    // Non-retryable error (e.g. 400 / invalid_config) must NOT retry
    const permanentFail = new FakeService(
      "perm",
      10,
      1000,
      { rps: 10_000, concurrency: 1 },
      async () => {
        throw new TranslateError("invalid_config", "Bad request 400", {
          serviceId: "perm",
          retryable: false,
        });
      },
    );
    const scheduler2 = new TranslationScheduler({
      cache: memoryCache(),
      services: [permanentFail],
    });
    await scheduler2.translateParagraphs(
      request({
        serviceId: "perm",
        items: [{ id: "x", text: "hello" }],
      }),
    );
    expect(permanentFail.calls).toHaveLength(1);
  });

  it("evicts oldest entries in TranslationCache when maxEntries cap is exceeded", async () => {
    const cache = new TranslationCache({ indexedDB: null, maxEntries: 2 });
    const k1 = { serviceId: "s", from: "en" as const, to: "zh-CN" as const, text: "a" };
    const k2 = { serviceId: "s", from: "en" as const, to: "zh-CN" as const, text: "b" };
    const k3 = { serviceId: "s", from: "en" as const, to: "zh-CN" as const, text: "c" };

    await cache.set(k1, { text: "甲", ts: 1 });
    await cache.set(k2, { text: "乙", ts: 2 });
    // Touch k1 so k2 becomes least-recently-used
    expect((await cache.get(k1))?.text).toBe("甲");
    await cache.set(k3, { text: "丙", ts: 3 });

    expect(await cache.count()).toBe(2);
    expect((await cache.get(k1))?.text).toBe("甲");
    expect(await cache.get(k2)).toBeUndefined();
    expect((await cache.get(k3))?.text).toBe("丙");
  });

  it("creates missing ts index during IndexedDB v2 upgrade on an existing objectStore", async () => {
    const createIndex = vi.fn();
    const existingStore = {
      indexNames: { contains: vi.fn(() => false) },
      createIndex,
      count: vi.fn(() => {
        const req: { result?: number; onsuccess?: () => void } = {};
        queueMicrotask(() => {
          req.result = 0;
          req.onsuccess?.();
        });
        return req;
      }),
    };
    const fakeDb = {
      objectStoreNames: { contains: vi.fn(() => true) },
      transaction: vi.fn(() => ({
        objectStore: () => existingStore,
      })),
      onclose: null as (() => void) | null,
      onversionchange: null as (() => void) | null,
      close: vi.fn(),
    };
    const fakeFactory = {
      open: vi.fn((_name: string, version?: number) => {
        expect(version).toBe(2);
        const req: {
          result?: unknown;
          transaction?: unknown;
          onupgradeneeded?: () => void;
          onsuccess?: () => void;
        } = {};
        queueMicrotask(() => {
          req.result = fakeDb;
          req.transaction = { objectStore: () => existingStore };
          req.onupgradeneeded?.();
          req.onsuccess?.();
        });
        return req;
      }),
    };

    const cache = new TranslationCache({
      indexedDB: fakeFactory as unknown as IDBFactory,
    });
    expect(await cache.count()).toBe(0);
    expect(createIndex).toHaveBeenCalledWith("ts", "ts");
  });

  it("delivers valid items immediately and recovers missing/corrupted items via recursive bisection", async () => {
    const deliveries: Array<Array<{ id: string; text?: string }>> = [];
    const primary = new FakeService(
      "primary",
      10,
      1000,
      { rps: 10_000, concurrency: 2 },
      async ({ texts }) => {
        if (texts.length === 4) {
          return {
            texts: ["译1", "", "译3", ""],
            errors: [
              undefined,
              new TranslateError("parse", "missing 2", { serviceId: "primary" }),
              undefined,
              new TranslateError("parse", "missing 4", { serviceId: "primary" }),
            ],
          };
        }
        if (texts.length === 2) {
          return {
            texts: ["", ""],
            errors: [
              new TranslateError("parse", "corrupted 2", { serviceId: "primary" }),
              new TranslateError("parse", "corrupted 4", { serviceId: "primary" }),
            ],
          };
        }
        return { texts: texts.map((text) => `单条:${text}`) };
      },
    );
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [primary],
      retryDelayMs: 5,
    });

    await scheduler.translateParagraphs(
      request({
        items: [
          { id: "p1", text: "one" },
          { id: "p2", text: "two" },
          { id: "p3", text: "three" },
          { id: "p4", text: "four" },
        ],
        onResult: (batch) => {
          deliveries.push(batch);
        },
      }),
    );

    // First delivery immediately streams the 2 valid items from the initial batch!
    expect(deliveries[0]).toEqual([
      { id: "p1", text: "译1" },
      { id: "p3", text: "译3" },
    ]);
    const byId = new Map(deliveries.flat().map((r) => [r.id, r.text]));
    expect(byId.get("p2")).toBe("单条:two");
    expect(byId.get("p4")).toBe("单条:four");
    expect(primary.calls).toContainEqual(["two"]);
    expect(primary.calls).toContainEqual(["four"]);
  });

  it("isolates a single CONTENT_BLOCKED paragraph via bisection and routes only that item to fallback", async () => {
    const primary = new FakeService(
      "primary",
      10,
      1000,
      { rps: 10_000, concurrency: 2 },
      async ({ texts }) => {
        if (texts.includes("blocked-item")) {
          throw new TranslateError("refused", "content_filter", {
            serviceId: "primary",
            retryable: false,
          });
        }
        return { texts: texts.map((text) => `ok:${text}`) };
      },
    );
    const fallback = new FakeService(
      "fallback",
      10,
      1000,
      { rps: 10_000, concurrency: 2 },
      async ({ texts }) => ({
        texts: texts.map((text) => `fb:${text}`),
      }),
    );
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [primary, fallback],
      fallbackServices: { primary: "fallback" },
      retryDelayMs: 5,
    });

    const delivered: Array<{ id: string; text?: string; error?: unknown }> = [];
    await scheduler.translateParagraphs(
      request({
        items: [
          { id: "1", text: "safe-1" },
          { id: "2", text: "safe-2" },
          { id: "3", text: "blocked-item" },
          { id: "4", text: "safe-4" },
        ],
        onResult: (batch) => {
          delivered.push(...batch);
        },
      }),
    );

    expect(fallback.calls).toEqual([["blocked-item"]]);
    const byId = new Map(delivered.map((r) => [r.id, r.text]));
    expect(byId.get("1")).toBe("ok:safe-1");
    expect(byId.get("2")).toBe("ok:safe-2");
    expect(byId.get("3")).toBe("fb:blocked-item");
    expect(byId.get("4")).toBe("ok:safe-4");
  });

  it("isolates single same_text item to fallback without penalizing the rest of the batch", async () => {
    const primary = new FakeService(
      "primary",
      10,
      1000,
      { rps: 10_000, concurrency: 2 },
      async ({ texts }) => ({
        texts: texts.map((t) => (t === "Untranslated phrase" ? t : `译:${t}`)),
      }),
    );
    const fallback = new FakeService(
      "fallback",
      10,
      1000,
      { rps: 10_000, concurrency: 2 },
      async ({ texts }) => ({
        texts: texts.map((t) => `回退:${t}`),
      }),
    );
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [primary, fallback],
      fallbackServices: { primary: "fallback" },
      retryDelayMs: 5,
    });

    const delivered: Array<{ id: string; text?: string }> = [];
    await scheduler.translateParagraphs(
      request({
        items: [
          { id: "1", text: "Hello world" },
          { id: "2", text: "Untranslated phrase" },
        ],
        onResult: (batch) => {
          delivered.push(...batch);
        },
      }),
    );

    expect(fallback.calls).toEqual([["Untranslated phrase"]]);
    const byId = new Map(delivered.map((r) => [r.id, r.text]));
    expect(byId.get("1")).toBe("译:Hello world");
    expect(byId.get("2")).toBe("回退:Untranslated phrase");
  });

  it("filters glossary entries per batch and decouples cache keys from page context unless aiContextEnhancement is enabled", async () => {
    const receivedGlossaries: Array<Array<{ k: string; v: string }> | undefined> = [];
    const primary = new FakeService(
      "primary",
      10,
      1000,
      { rps: 10_000, concurrency: 2 },
      async ({ texts, glossary }) => {
        receivedGlossaries.push(glossary);
        return { texts: texts.map((t) => `译:${t}`) };
      },
    );
    const cache = memoryCache();
    const scheduler = new TranslationScheduler({
      cache,
      services: [primary],
      configProvider: async () =>
        ({
          cache: { enabled: true, maxAgeDays: 30 },
          aiContextEnhancement: false,
        }) as never,
    });

    const bigGlossary = [
      { k: "Kubernetes", v: "Kubernetes" },
      { k: "Transformer", v: "变换器" },
      { k: "UnrelatedTerm1", v: "无关1" },
      { k: "UnrelatedTerm2", v: "无关2" },
    ];

    // Page A: only "Transformer" appears in text.
    await scheduler.translateParagraphs(
      request({
        items: [{ id: "1", text: "The Transformer architecture scales well." }],
        glossary: bigGlossary,
        context: { title: "Page A", summary: "Summary from Page A about ML" },
      }),
    );
    expect(receivedGlossaries[0]).toEqual([{ k: "Transformer", v: "变换器" }]);

    // Page B with different title/summary hits the local cache when aiContextEnhancement is off!
    const hitsOnPageB: Array<{ id: string; text?: string }> = [];
    await scheduler.translateParagraphs(
      request({
        items: [{ id: "2", text: "The Transformer architecture scales well." }],
        glossary: bigGlossary,
        context: { title: "Page B", summary: "Completely different page summary" },
        onResult: (batch) => {
          hitsOnPageB.push(...batch);
        },
      }),
    );
    expect(primary.calls).toHaveLength(1);
    expect(hitsOnPageB).toEqual([
      { id: "2", text: "译:The Transformer architecture scales well." },
    ]);

    // When aiContextEnhancement is explicitly active, different context uses a separate cache key.
    await scheduler.translateParagraphs(
      request({
        items: [{ id: "3", text: "The Transformer architecture scales well." }],
        glossary: bigGlossary,
        context: { title: "Page C", summary: "Enhanced page context" },
        aiContextEnhancement: true,
      }),
    );
    expect(primary.calls).toHaveLength(2);
  });

  it("propagates verified newTerms on TranslateResultMessage", async () => {
    const primary = new FakeService(
      "primary",
      10,
      1000,
      { rps: 10_000, concurrency: 1 },
      async ({ texts }) =>
        ({
          texts: texts.map(() => "注意力机制很强"),
          newTerms: [{ k: "Attention", v: "注意力机制" }],
        }) as ServiceTranslateResult,
    );
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [primary],
    });
    const messages: Array<{ newTerms?: Array<{ k: string; v: string }> }> = [];

    await scheduler.translate(
      {
        type: "translate",
        requestId: "req-terms",
        tabId: 1,
        paragraphs: [{ id: "p1", text: "Attention is strong" }],
        from: "en",
        to: "zh-CN",
        service: "primary",
      },
      (msg) => {
        messages.push(msg);
      },
    );

    expect(messages[0]?.newTerms).toEqual([{ k: "Attention", v: "注意力机制" }]);
  });

  it("logs sanitized batch timings, retry, bisection, and fallback without leaking source text", async () => {
    await clearByokLogs();
    const secretSourceA = "PRIVATE_TWEET_ALPHA_DO_NOT_LOG";
    const secretSourceB = "PRIVATE_TWEET_BETA_DO_NOT_LOG";
    let callCount = 0;

    const primary = new FakeService(
      "primary-ai",
      10,
      1000,
      { rps: 10_000, concurrency: 2 },
      async ({ texts }) => {
        callCount += 1;
        // 1st attempt: transient rate limit -> triggers retry
        if (callCount === 1) {
          throw new TranslateError("rate_limit", "429 Too Many Requests", {
            serviceId: "primary-ai",
            retryable: true,
          });
        }
        // 2nd attempt (2 items): malformed batch -> triggers bisection
        if (texts.length === 2) {
          throw new TranslateError("parse", "Missing [[p1]] marker", {
            serviceId: "primary-ai",
            retryable: false,
          });
        }
        // Isolated single-item calls: A succeeds, B fails non-retryable -> triggers fallback
        if (texts[0] === secretSourceA) {
          return {
            texts: ["译文A"],
            usage: { inputTokens: 120, outputTokens: 45 },
          };
        }
        throw new TranslateError("refused", "Safety filter", {
          serviceId: "primary-ai",
          retryable: false,
        });
      },
    );
    const fallback = new FakeService(
      "fallback-mt",
      10,
      1000,
      { rps: 10_000, concurrency: 2 },
      async ({ texts }) => ({
        texts: texts.map(() => "兜底译文B"),
      }),
    );

    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [primary, fallback],
      fallbackServices: { "primary-ai": "fallback-mt" },
      retryDelayMs: 1,
    });

    await scheduler.translateParagraphs(
      request({
        serviceId: "primary-ai",
        items: [
          { id: "1", text: secretSourceA },
          { id: "2", text: secretSourceB },
        ],
      }),
    );
    await new Promise((r) => setTimeout(r, 20));
    const afterFirst = await getByokLogs();
    const translateEntries = afterFirst.entries.filter(
      (entry) => entry.tag === "translate",
    );
    const combined = translateEntries.map((entry) => entry.msg).join("\n");

    expect(combined).toContain("batch scene=web service=primary-ai");
    expect(combined).toContain("queue=");
    expect(combined).toContain("api=");
    expect(combined).toContain("tok=120/45");
    expect(combined).toContain("retry scene=web service=primary-ai");
    expect(combined).toContain("bisect scene=web service=primary-ai depth=1");
    expect(combined).toContain("fallback scene=web from=primary-ai to=fallback-mt");
    expect(combined).toContain("fallback=1");
    expect(combined).not.toContain(secretSourceA);
    expect(combined).not.toContain(secretSourceB);
    expect(combined).not.toContain("译文A");

    // Cache-only translation must NOT emit new network timing logs.
    await clearByokLogs();
    await scheduler.translateParagraphs(
      request({
        serviceId: "primary-ai",
        items: [{ id: "3", text: secretSourceA }],
      }),
    );
    await new Promise((r) => setTimeout(r, 20));
    const afterCacheHit = await getByokLogs();
    expect(
      afterCacheHit.entries.filter((entry) => entry.tag === "translate"),
    ).toHaveLength(0);

    // Same-text suspect fallback reports SAME_TEXT, and unsupported-pair promotion marks fallback=1.
    await clearByokLogs();
    const sameTextPrimary = new FakeService(
      "same-primary",
      10,
      1000,
      { rps: 10_000, concurrency: 1 },
      async ({ texts }) => ({ texts }),
    );
    const sameTextFallback = new FakeService(
      "same-fallback",
      10,
      1000,
      { rps: 10_000, concurrency: 1 },
      async ({ texts }) => ({ texts: texts.map(() => "真正翻译") }),
    );
    const sameScheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [sameTextPrimary, sameTextFallback],
      fallbackServices: { "same-primary": "same-fallback" },
    });
    await sameScheduler.translateParagraphs(
      request({
        serviceId: "same-primary",
        items: [{ id: "s1", text: "Unchanged English paragraph" }],
      }),
    );

    const unsupportedPrimary = new FakeService(
      "pair-primary",
      10,
      1000,
      { rps: 10_000, concurrency: 1 },
      async ({ texts }) => ({ texts }),
    );
    unsupportedPrimary.supportsPair = () => false;
    const promotedFallback = new FakeService(
      "pair-fallback",
      10,
      1000,
      { rps: 10_000, concurrency: 1 },
      async ({ texts }) => ({ texts: texts.map(() => "语种兜底译文") }),
    );
    const pairScheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [unsupportedPrimary, promotedFallback],
      fallbackServices: { "pair-primary": "pair-fallback" },
    });
    await pairScheduler.translateParagraphs(
      request({
        serviceId: "pair-primary",
        items: [{ id: "p1", text: "Unsupported pair text" }],
      }),
    );

    await new Promise((r) => setTimeout(r, 20));
    const extraLogs = (await getByokLogs()).entries
      .filter((entry) => entry.tag === "translate")
      .map((entry) => entry.msg)
      .join("\n");
    expect(extraLogs).toContain(
      "fallback scene=web from=same-primary to=same-fallback items=1 codes=SAME_TEXT",
    );
    expect(extraLogs).toContain(
      "fallback scene=web from=pair-primary to=pair-fallback items=1 codes=UNSUPPORTED_PAIR",
    );
    expect(extraLogs).toContain("batch scene=web service=pair-fallback");
    expect(extraLogs).toContain("fallback=1");
  });
});
