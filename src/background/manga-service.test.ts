import { beforeEach, describe, expect, it, vi } from "vitest";
import browser from "webextension-polyfill";
import { DEFAULT_CONFIG } from "../shared/config";

const mockConfig = structuredClone(DEFAULT_CONFIG);
mockConfig.manga.enabled = true;
mockConfig.services["openai-compatible"].apiKey = "test-key";
mockConfig.services["openai-compatible"].model = "gpt-4o-mini";

vi.mock("../shared/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../shared/config")>();
  return {
    ...actual,
    loadConfig: vi.fn(async () => mockConfig),
  };
});

vi.mock("../shared/byok-debug", () => ({
  appendByokLog: vi.fn(async () => undefined),
  clearByokLogs: vi.fn(async () => undefined),
  getByokLogs: vi.fn(async () => ({ logs: [] })),
  probeByokFileSink: vi.fn(async () => ({ ok: false })),
  setByokFileSink: vi.fn(async () => ({ ok: false })),
}));

vi.mock("webextension-polyfill", () => ({
  default: {
    tabs: { query: vi.fn(async () => []), sendMessage: vi.fn(async () => undefined) },
  },
}));

describe("manga-service background cache & in-flight deduplication", () => {
  let listener: (
    msg: unknown,
    sender: { tab?: { id?: number; url?: string; incognito?: boolean } },
    sendResponse: (res: unknown) => void,
  ) => boolean;
  let offscreenSendMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.resetModules();
    offscreenSendMock = vi.fn();
    (globalThis as unknown as { chrome: unknown }).chrome = {
      contextMenus: {
        create: vi.fn(),
        onClicked: { addListener: vi.fn() },
      },
      offscreen: {
        createDocument: vi.fn(async () => undefined),
      },
      runtime: {
        getURL: (p: string) => `chrome-extension://test/${p}`,
        getContexts: vi.fn(async () => [{ contextType: "OFFSCREEN_DOCUMENT" }]),
        sendMessage: offscreenSendMock,
        onMessage: {
          addListener: vi.fn((fn) => {
            listener = fn;
          }),
        },
      },
    };
    const mod = await import("./manga-service");
    mod.purgeBgMangaMemoryCache(0);
    mod.registerMangaBackgroundHandlers();
  });

  const dispatch = (
    msg: Record<string, unknown>,
    sender: { tab?: { id?: number; url?: string; incognito?: boolean } } = {},
  ) =>
    new Promise<Record<string, unknown>>((resolve) => {
      listener(msg, sender, (res) => resolve(res as Record<string, unknown>));
    });

  it("does not report a successful purge after repeated empty replies", async () => {
    offscreenSendMock.mockResolvedValue(undefined);
    const result = await dispatch({ type: "byok_purge_manga_cache", maxAgeMs: 30 * 60_000 });
    expect(offscreenSendMock).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ ok: false, error: expect.any(String) });
  });

  it("reports failed purges but still invalidates the page cache", async () => {
    const { appendByokLog } = await import("../shared/byok-debug");
    vi.mocked(appendByokLog).mockClear();
    vi.mocked(browser.tabs.query).mockResolvedValueOnce([{ id: 41 } as browser.Tabs.Tab]);
    offscreenSendMock.mockResolvedValueOnce({ ok: false, error: "transaction aborted" });
    const result = await dispatch({ type: "byok_purge_manga_cache", maxAgeMs: 30 * 60_000 });
    expect(result).toEqual({ ok: false, error: "transaction aborted" });
    expect(browser.tabs.sendMessage).toHaveBeenCalledWith(41, {
      type: "byok_manga_cache_purged", maxAgeMs: 30 * 60_000,
    });
    expect(appendByokLog).not.toHaveBeenCalledWith("info", "manga:cache", expect.any(String));
  });

  it("forwards CPU settings and only retires the runtime once active jobs finish", async () => {
    const { onMangaThreadsChanged } = await import("./manga-service");
    const closeDocument = vi.fn(async () => undefined);
    Object.assign(chrome.offscreen, { closeDocument });
    const original = mockConfig.manga.cpuThreads;
    let finish!: (value: unknown) => void;
    try {
      mockConfig.manga.cpuThreads = 2;
      offscreenSendMock.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
      const pending = dispatch({
        type: "byok_translate_manga_image",
        imageDataUrl: "data:image/png;base64,AAA",
      }, { tab: { incognito: true } });
      await vi.waitFor(() => expect(offscreenSendMock).toHaveBeenCalledOnce());
      expect(offscreenSendMock.mock.calls[0]?.[0]).toMatchObject({ cpuThreads: 2, incognito: true });
      mockConfig.manga.cpuThreads = 4;
      onMangaThreadsChanged(4);
      expect(closeDocument).not.toHaveBeenCalled();
      finish({ ok: true, dataUrl: "finished", translatedCount: 2 });
      expect((await pending).dataUrl).toBe("finished");
      expect(closeDocument).toHaveBeenCalledOnce();
      offscreenSendMock.mockResolvedValueOnce({ ok: true });
      await dispatch({ type: "byok_translate_manga_image", imageDataUrl: "data:image/png;base64,BBB" });
      expect(offscreenSendMock.mock.calls[1]?.[0]).toMatchObject({ cpuThreads: 4 });
    } finally {
      mockConfig.manga.cpuThreads = original;
    }
  });

  it("uses a preference changed while a page was being downloaded", async () => {
    const { onMangaThreadsChanged } = await import("./manga-service");
    const fetchImage = vi.spyOn(globalThis, "fetch").mockImplementationOnce(async () => {
      onMangaThreadsChanged(4);
      const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
      return {
        ok: true,
        headers: new Headers({ "content-type": "image/png" }),
        blob: async () => ({ size: bytes.length, type: "image/png", arrayBuffer: async () => bytes.buffer }),
      } as unknown as Response;
    });
    try {
      offscreenSendMock.mockResolvedValueOnce({ ok: true });
      await dispatch({ type: "byok_translate_manga_image", imageUrl: "https://cdn.test/delayed.png" });
      expect(offscreenSendMock.mock.calls[0]?.[0]).toMatchObject({ cpuThreads: 4 });
    } finally {
      fetchImage.mockRestore();
    }
  });

  it("keeps same-model service profiles separate in the rendered image cache", async () => {
    const msg = {
      type: "byok_translate_manga_image", imageUrl: "https://cdn.test/profiles.jpg",
      imageDataUrl: "data:image/png;base64,AAA", pageUrl: "https://cdn.test/1",
    };
    const previous = mockConfig.manga.visionService;
    mockConfig.services["second-profile"] = { ...mockConfig.services["openai-compatible"] };
    try {
      offscreenSendMock
        .mockResolvedValueOnce({ ok: true, dataUrl: "first", translatedCount: 1 })
        .mockResolvedValueOnce({ ok: true, dataUrl: "second", translatedCount: 1 });
      mockConfig.manga.visionService = "openai-compatible";
      expect((await dispatch(msg)).dataUrl).toBe("first");
      mockConfig.manga.visionService = "second-profile";
      expect((await dispatch(msg)).dataUrl).toBe("second");
    } finally {
      mockConfig.manga.visionService = previous;
      delete mockConfig.services["second-profile"];
    }
  });

  it("returns partially translated pages without reusing them for later requests", async () => {
    const msg = {
      type: "byok_translate_manga_image", imageUrl: "https://cdn.test/partial.jpg",
      imageDataUrl: "data:image/png;base64,AAA", pageUrl: "https://cdn.test/1",
    };
    offscreenSendMock
      .mockResolvedValueOnce({ ok: true, dataUrl: "partial", translatedCount: 11, incomplete: true })
      .mockResolvedValueOnce({ ok: true, dataUrl: "complete", translatedCount: 12 });
    expect((await dispatch(msg)).dataUrl).toBe("partial");
    expect((await dispatch(msg)).dataUrl).toBe("complete");
  });

  it("deduplicates concurrent in-flight translations, serves cached results, bypasses cache in Incognito, and respects purge", async () => {
    let resolveFirst!: (val: unknown) => void;
    offscreenSendMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );

    const p1 = dispatch({
      type: "byok_translate_manga_image",
      imageUrl: "https://cdn.test/page-1.jpg",
      imageDataUrl: "data:image/png;base64,AAA",
      pageUrl: "https://cdn.test/1",
      pageOrder: 1,
    });
    const p2 = dispatch({
      type: "byok_translate_manga_image",
      imageUrl: "https://cdn.test/page-1.jpg",
      imageDataUrl: "data:image/png;base64,AAA",
      pageUrl: "https://cdn.test/1",
      pageOrder: 1,
    });

    await vi.waitFor(() => expect(offscreenSendMock).toHaveBeenCalledTimes(1));
    resolveFirst({ ok: true, dataUrl: "data:image/webp;base64,DONE1", translatedCount: 2 });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.dataUrl).toBe("data:image/webp;base64,DONE1");
    expect(r2.dataUrl).toBe("data:image/webp;base64,DONE1");
    expect(offscreenSendMock).toHaveBeenCalledTimes(1);

    // Subsequent normal request hits memory cache without calling offscreen
    const r3 = await dispatch({
      type: "byok_translate_manga_image",
      imageUrl: "https://cdn.test/page-1.jpg",
      imageDataUrl: "data:image/png;base64,AAA",
      pageUrl: "https://cdn.test/1",
      pageOrder: 1,
    });
    expect(r3.dataUrl).toBe("data:image/webp;base64,DONE1");
    expect(offscreenSendMock).toHaveBeenCalledTimes(1);

    // Incognito tab must bypass shared memory cache
    offscreenSendMock.mockResolvedValueOnce({
      ok: true,
      dataUrl: "data:image/webp;base64,INCOG",
      translatedCount: 1,
    });
    const rIncog = await dispatch(
      {
        type: "byok_translate_manga_image",
        imageUrl: "https://cdn.test/page-1.jpg",
        imageDataUrl: "data:image/png;base64,AAA",
        pageUrl: "https://cdn.test/1",
        pageOrder: 1,
      },
      { tab: { incognito: true } },
    );
    expect(rIncog.dataUrl).toBe("data:image/webp;base64,INCOG");
    expect(offscreenSendMock).toHaveBeenCalledTimes(2);

    // Purge invalidates memory cache
    offscreenSendMock.mockResolvedValueOnce({ ok: true, removed: 1 });
    await dispatch({ type: "byok_purge_manga_cache", maxAgeMs: 0 });
    offscreenSendMock.mockResolvedValueOnce({
      ok: true,
      dataUrl: "data:image/webp;base64,FRESH",
      translatedCount: 1,
    });
    const rAfterPurge = await dispatch({
      type: "byok_translate_manga_image",
      imageUrl: "https://cdn.test/page-1.jpg",
      imageDataUrl: "data:image/png;base64,AAA",
      pageUrl: "https://cdn.test/1",
      pageOrder: 1,
    });
    expect(rAfterPurge.dataUrl).toBe("data:image/webp;base64,FRESH");
  });

  it("validates image URL protocols, rejects HTML error pages, scopes DNR rules to extension initiatorDomains, and gates byok_debug_* to extension pages", async () => {
    const updateSessionRules = vi.fn<
      (opts: {
        removeRuleIds?: number[];
        addRules?: Array<{ condition?: { initiatorDomains?: string[] } }>;
      }) => Promise<void>
    >(async () => undefined);
    (globalThis as unknown as { chrome: Record<string, unknown> }).chrome = {
      ...(globalThis as unknown as { chrome: Record<string, unknown> }).chrome,
      runtime: {
        ...((globalThis as unknown as { chrome: { runtime: Record<string, unknown> } }).chrome
          .runtime),
        id: "ext-test-id-123",
      },
      declarativeNetRequest: {
        updateSessionRules,
        RuleActionType: { MODIFY_HEADERS: "modifyHeaders" },
        HeaderOperation: { SET: "set" },
        ResourceType: {
          XMLHTTPREQUEST: "xmlhttprequest",
          IMAGE: "image",
          OTHER: "other",
        },
      },
    };

    const mod = await import("./manga-service");

    // Reject non-http/https protocols
    await expect(mod.fetchImageWithAntiHotlink("file:///etc/passwd")).rejects.toThrow(
      /Unsupported image URL protocol/i,
    );
    await expect(mod.fetchImageWithAntiHotlink("chrome://settings")).rejects.toThrow(
      /Unsupported image URL protocol/i,
    );
    await expect(mod.fetchImageWithAntiHotlink("javascript:alert(1)")).rejects.toThrow(
      /Unsupported image URL protocol/i,
    );

    // Reject HTML error pages instead of coercing to image/jpeg
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "text/html; charset=utf-8" }),
      blob: async () => new Blob(["<html>403 Forbidden</html>"], { type: "text/html" }),
    } as unknown as Response);
    await expect(
      mod.fetchImageWithAntiHotlink("https://cdn.test/blocked.jpg"),
    ).rejects.toThrow(/Non-image response/i);

    // 403 triggers DNR rule scoped with initiatorDomains: [chrome.runtime.id]
    fetchSpy
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        headers: new Headers(),
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "image/png" }),
        blob: async () => {
          const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
          return {
            size: bytes.length,
            type: "image/png",
            arrayBuffer: async () => bytes.buffer,
          };
        },
      } as unknown as Response);

    const dataUrl = await mod.fetchImageWithAntiHotlink(
      "https://hotlink.test/p1.png",
      "https://reader.test/ch/1",
    );
    expect(dataUrl).toMatch(/^data:image\/png;base64,/);
    expect(updateSessionRules).toHaveBeenCalledTimes(1);
    const addedRule = updateSessionRules.mock.calls[0]?.[0]?.addRules?.[0];
    expect(addedRule?.condition?.initiatorDomains).toEqual(["ext-test-id-123"]);

    // byok_debug_* messages must reject non-extension senders and accept extension page senders
    const blocked = await dispatch(
      { type: "byok_debug_get" },
      { url: "https://evil.example/page" } as never,
    );
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toBe("Forbidden");

    const allowed = await dispatch(
      { type: "byok_debug_get" },
      { url: "chrome-extension://test/options.html" } as never,
    );
    expect(allowed.ok).toBe(true);

    fetchSpy.mockRestore();
  });

  it("retries initial message to a freshly created offscreen document and auto-closes it after 3 minutes idle", async () => {
    vi.useFakeTimers();
    try {
      const closeDocument = vi.fn<() => Promise<void>>(async () => undefined);
      const createDocument = vi.fn(async () => undefined);
      const getContexts = vi
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValue([{ contextType: "OFFSCREEN_DOCUMENT" }]);
      offscreenSendMock
        .mockRejectedValueOnce(new Error("Could not establish connection. Receiving end does not exist."))
        .mockResolvedValueOnce({
          ok: true,
          dataUrl: "data:image/webp;base64,RETRY_OK",
          translatedCount: 1,
        });

      (globalThis as unknown as { chrome: Record<string, unknown> }).chrome = {
        ...(globalThis as unknown as { chrome: Record<string, unknown> }).chrome,
        offscreen: { createDocument, closeDocument },
        runtime: {
          ...((globalThis as unknown as { chrome: { runtime: Record<string, unknown> } }).chrome
            .runtime),
          getContexts,
          sendMessage: offscreenSendMock,
        },
      };

      const p = dispatch({
        type: "byok_translate_manga_image",
        imageUrl: "https://cdn.test/fresh-offscreen.jpg",
        imageDataUrl: "data:image/png;base64,AAA",
        pageUrl: "https://cdn.test/1",
        pageOrder: 1,
      });

      await vi.advanceTimersByTimeAsync(300);
      const res = await p;
      expect(res.ok).toBe(true);
      expect(res.dataUrl).toBe("data:image/webp;base64,RETRY_OK");
      expect(offscreenSendMock).toHaveBeenCalledTimes(2);

      // Idle 3 minutes -> closeDocument called; an overlapping ensureOffscreenDocument waits for closeDocument to finish first
      let resolveClose!: () => void;
      closeDocument.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveClose = resolve;
          }),
      );
      expect(closeDocument).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(3 * 60 * 1000 + 50);
      expect(closeDocument).toHaveBeenCalledTimes(1);

      const mod = await import("./manga-service");
      getContexts.mockResolvedValueOnce([]);
      let ensureDone = false;
      const ensurePromise = mod.ensureOffscreenDocument().then(() => {
        ensureDone = true;
      });
      await Promise.resolve();
      expect(ensureDone).toBe(false);
      resolveClose();
      await ensurePromise;
      expect(ensureDone).toBe(true);

      // Undefined response on an already-open offscreen doc still retries once cleanly
      offscreenSendMock
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({
          ok: true,
          dataUrl: "data:image/webp;base64,AFTER_TEARDOWN_RACE",
          translatedCount: 1,
        });
      const raceP = dispatch({
        type: "byok_translate_manga_image",
        imageUrl: "https://cdn.test/teardown-race.jpg",
        imageDataUrl: "data:image/png;base64,AAA",
        pageUrl: "https://cdn.test/1",
        pageOrder: 2,
      });
      await vi.advanceTimersByTimeAsync(300);
      const raceRes = await raceP;
      expect(raceRes.ok).toBe(true);
      expect(raceRes.dataUrl).toBe("data:image/webp;base64,AFTER_TEARDOWN_RACE");
    } finally {
      vi.useRealTimers();
    }
  });

  it("bypasses background cache and non-bypass in-flight dedup when bypassCache is true, forwards bypassCache to offscreen, overwrites cache, and routes force-retranslate context menu", async () => {
    const createMock = (
      globalThis as unknown as {
        chrome: {
          contextMenus: {
            create: ReturnType<typeof vi.fn>;
            onClicked: { addListener: ReturnType<typeof vi.fn> };
          };
        };
      }
    ).chrome.contextMenus.create;
    const onClickedAdd = (
      globalThis as unknown as {
        chrome: {
          contextMenus: {
            onClicked: { addListener: ReturnType<typeof vi.fn> };
          };
        };
      }
    ).chrome.contextMenus.onClicked.addListener;

    await vi.waitFor(() => expect(createMock).toHaveBeenCalledTimes(2));
    expect(
      createMock.mock.calls.some(
        (call) => call[0]?.id === "byok_force_retranslate_manga_image",
      ),
    ).toBe(true);

    const onClickedHandler = onClickedAdd.mock.calls[0]?.[0] as (
      info: { menuItemId: string; srcUrl?: string; frameId?: number },
      tab?: { id?: number },
    ) => void;
    const polyfill = (await import("webextension-polyfill")).default;
    const tabsSend = polyfill.tabs.sendMessage as ReturnType<typeof vi.fn>;
    tabsSend.mockClear();
    onClickedHandler(
      {
        menuItemId: "byok_force_retranslate_manga_image",
        srcUrl: "https://cdn.test/force-p1.jpg",
        frameId: 0,
      },
      { id: 77 },
    );
    await vi.waitFor(() => expect(tabsSend).toHaveBeenCalledTimes(1));
    expect(tabsSend).toHaveBeenCalledWith(
      77,
      {
        type: "byok_context_translate_image",
        srcUrl: "https://cdn.test/force-p1.jpg",
        bypassCache: true,
      },
      { frameId: 0 },
    );

    // 1. Seed background cache via normal request
    offscreenSendMock.mockResolvedValueOnce({
      ok: true,
      dataUrl: "data:image/webp;base64,CACHED_V1",
      translatedCount: 2,
    });
    const r1 = await dispatch({
      type: "byok_translate_manga_image",
      imageUrl: "https://cdn.test/bypass-page.jpg",
      imageDataUrl: "data:image/png;base64,ORIG",
      pageUrl: "https://cdn.test/ch1",
      pageOrder: 1,
    });
    expect(r1.dataUrl).toBe("data:image/webp;base64,CACHED_V1");
    expect(offscreenSendMock).toHaveBeenCalledTimes(1);

    // 2. Normal request hits cache
    const r2 = await dispatch({
      type: "byok_translate_manga_image",
      imageUrl: "https://cdn.test/bypass-page.jpg",
      imageDataUrl: "data:image/png;base64,ORIG",
      pageUrl: "https://cdn.test/ch1",
      pageOrder: 1,
    });
    expect(r2.dataUrl).toBe("data:image/webp;base64,CACHED_V1");
    expect(offscreenSendMock).toHaveBeenCalledTimes(1);

    // 3. bypassCache: true skips bg cache, forwards bypassCache: true to offscreen, and overwrites cache
    offscreenSendMock.mockResolvedValueOnce({
      ok: true,
      dataUrl: "data:image/webp;base64,FRESH_V2",
      translatedCount: 3,
    });
    const rForce = await dispatch({
      type: "byok_translate_manga_image",
      imageUrl: "https://cdn.test/bypass-page.jpg",
      imageDataUrl: "data:image/png;base64,ORIG",
      pageUrl: "https://cdn.test/ch1",
      pageOrder: -1,
      bypassCache: true,
    });
    expect(rForce.dataUrl).toBe("data:image/webp;base64,FRESH_V2");
    expect(offscreenSendMock).toHaveBeenCalledTimes(2);
    expect(offscreenSendMock.mock.calls[1]?.[0]).toMatchObject({
      type: "byok_offscreen_translate_manga",
      bypassCache: true,
      meta: { bypassCache: true },
    });

    // 4. Subsequent normal request receives the overwritten FRESH_V2 without calling offscreen
    const r3 = await dispatch({
      type: "byok_translate_manga_image",
      imageUrl: "https://cdn.test/bypass-page.jpg",
      imageDataUrl: "data:image/png;base64,ORIG",
      pageUrl: "https://cdn.test/ch1",
      pageOrder: 1,
    });
    expect(r3.dataUrl).toBe("data:image/webp;base64,FRESH_V2");
    expect(offscreenSendMock).toHaveBeenCalledTimes(2);

    // 5. bypassCache: true does NOT coalesce onto an existing non-bypass in-flight job
    let resolveInFlight!: (v: unknown) => void;
    offscreenSendMock
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveInFlight = resolve;
          }),
      )
      .mockResolvedValueOnce({
        ok: true,
        dataUrl: "data:image/webp;base64,BYPASS_INDEPENDENT",
        translatedCount: 2,
      });

    const pNormal = dispatch({
      type: "byok_translate_manga_image",
      imageUrl: "https://cdn.test/inflight-page.jpg",
      imageDataUrl: "data:image/png;base64,ORIG2",
      pageUrl: "https://cdn.test/ch1",
      pageOrder: 2,
    });
    await vi.waitFor(() => expect(offscreenSendMock).toHaveBeenCalledTimes(3));

    const rBypassInflight = await dispatch({
      type: "byok_translate_manga_image",
      imageUrl: "https://cdn.test/inflight-page.jpg",
      imageDataUrl: "data:image/png;base64,ORIG2",
      pageUrl: "https://cdn.test/ch1",
      pageOrder: -1,
      bypassCache: true,
    });
    expect(rBypassInflight.dataUrl).toBe("data:image/webp;base64,BYPASS_INDEPENDENT");
    expect(offscreenSendMock).toHaveBeenCalledTimes(4);

    resolveInFlight({
      ok: true,
      dataUrl: "data:image/webp;base64,NORMAL_DONE",
      translatedCount: 1,
    });
    const rNormal = await pNormal;
    expect(rNormal.dataUrl).toBe("data:image/webp;base64,NORMAL_DONE");
  });

  it("runs manga translate, upscale, probe, purge, and deferred idle retirement via in-process runtime without chrome.offscreen", async () => {
    const createDocument = vi.fn(async () => undefined);
    (globalThis as unknown as { chrome: Record<string, unknown> }).chrome = {
      ...(globalThis as unknown as { chrome: Record<string, unknown> }).chrome,
      offscreen: undefined,
    };

    const mod = await import("./manga-service");
    let resolveInFlight!: (res: unknown) => void;
    const retireInProcessMangaRuntime = vi.fn(async () => undefined);
    const dispatchMangaRuntimeMessage = vi.fn((msg: unknown) => {
      const typed = msg as { type?: string };
      if (typed.type === "byok_offscreen_translate_manga") {
        return new Promise((resolve) => {
          resolveInFlight = resolve;
        });
      }
      if (typed.type === "byok_offscreen_probe_upscale") {
        return Promise.resolve({ ok: true, webgpuAvailable: false, autoThreads: 2 });
      }
      if (typed.type === "byok_offscreen_upscale_manga") {
        return Promise.resolve({
          ok: true,
          upscaled: true,
          scale: 2,
          dataUrl: "data:image/webp;base64,FF_UPSCALED",
          effectiveModel: "artcnn-c4f32",
          backend: "wasm",
        });
      }
      if (typed.type === "byok_offscreen_purge_manga_cache") {
        return Promise.resolve({ ok: true, removed: 4 });
      }
      return null;
    });

    mod.__setInProcessMangaRuntimeForTest(async () => ({
      dispatchMangaRuntimeMessage,
      retireInProcessMangaRuntime,
    }));

    try {
      // 1. Translate runs in-process and defers thread-change retirement until idle
      const pendingTranslate = dispatch({
        type: "byok_translate_manga_image",
        imageUrl: "https://ff.test/p1.jpg",
        imageDataUrl: "data:image/png;base64,FF_ORIG",
        pageUrl: "https://ff.test/ch1",
        pageOrder: 1,
      });
      await vi.waitFor(() =>
        expect(dispatchMangaRuntimeMessage).toHaveBeenCalledTimes(1),
      );
      mod.onMangaThreadsChanged(2);
      expect(retireInProcessMangaRuntime).not.toHaveBeenCalled();

      resolveInFlight({
        ok: true,
        dataUrl: "data:image/webp;base64,FF_DONE",
        translatedCount: 3,
      });
      const trRes = await pendingTranslate;
      expect(trRes).toMatchObject({
        ok: true,
        dataUrl: "data:image/webp;base64,FF_DONE",
      });
      await vi.waitFor(() =>
        expect(retireInProcessMangaRuntime).toHaveBeenCalledTimes(1),
      );

      // 2. Probe, upscale, and purge all route through in-process runtime without chrome.offscreen
      const extSender = {
        url: "chrome-extension://test/options.html",
      } as unknown as { tab?: { id?: number; url?: string; incognito?: boolean } };
      const probeRes = await dispatch(
        { type: "byok_probe_upscale_runtime" },
        extSender,
      );
      expect(probeRes).toMatchObject({ ok: true, webgpuAvailable: false, autoThreads: 2 });

      const upRes = await dispatch(
        {
          type: "byok_upscale_manga_image",
          imageUrl: "https://ff.test/p2.jpg",
          imageDataUrl: "data:image/png;base64,FF_ORIG2",
          upscaleModel: "artcnn-c4f32",
        },
        extSender,
      );
      expect(upRes).toMatchObject({
        ok: true,
        upscaled: true,
        dataUrl: "data:image/webp;base64,FF_UPSCALED",
      });

      const purgeRes = await dispatch({ type: "byok_purge_manga_cache", maxAgeMs: 0 });
      expect(purgeRes).toMatchObject({ ok: true, removed: 4 });

      expect(createDocument).not.toHaveBeenCalled();
      expect(offscreenSendMock).not.toHaveBeenCalled();

      // 3. Direct in-process log sink routes manga-vision logs to appendByokLog
      const { appendByokLog } = await import("../shared/byok-debug");
      vi.mocked(appendByokLog).mockClear();
      const sink = (
        globalThis as unknown as {
          __byokDirectLogSink?: (level: string, tag: string, msg: string) => void;
        }
      ).__byokDirectLogSink;
      expect(typeof sink).toBe("function");
      sink?.("warn", "manga:vlm", "firefox in-process retry");
      expect(appendByokLog).toHaveBeenCalledWith(
        "warn",
        "manga:vlm",
        "firefox in-process retry",
      );
    } finally {
      mod.__setInProcessMangaRuntimeForTest(null);
      delete (globalThis as unknown as { __byokDirectLogSink?: unknown })
        .__byokDirectLogSink;
    }
  });

  it("uses Firefox moz-extension UUID hostname and string DNR literals without Chrome enum constants", async () => {
    const updateSessionRules = vi.fn<
      (opts: {
        removeRuleIds?: number[];
        addRules?: Array<{
          action?: {
            type?: string;
            requestHeaders?: Array<{ header?: string; operation?: string; value?: string }>;
          };
          condition?: { initiatorDomains?: string[]; resourceTypes?: string[] };
        }>;
      }) => Promise<void>
    >(async () => undefined);

    (globalThis as unknown as { chrome: Record<string, unknown> }).chrome = {
      ...(globalThis as unknown as { chrome: Record<string, unknown> }).chrome,
      runtime: {
        ...((globalThis as unknown as { chrome: { runtime: Record<string, unknown> } }).chrome
          .runtime),
        id: "byok-translate@ramu324e.github.io",
        getURL: (p: string) =>
          `moz-extension://12345678-aaaa-bbbb-cccc-1234567890ab/${p.replace(/^\/+/, "")}`,
      },
      // Firefox exposes updateSessionRules without Chrome's RuleActionType/HeaderOperation enum objects
      declarativeNetRequest: {
        updateSessionRules,
      },
    };

    const mod = await import("./manga-service");
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        headers: new Headers(),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "image/jpeg" }),
        blob: async () =>
          ({
            type: "image/jpeg",
            size: 3,
            arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff]).buffer,
          }) as unknown as Blob,
      } as Response);

    try {
      const dataUrl = await mod.fetchImageWithAntiHotlink(
        "https://hotlink-ff.test/page1.jpg",
        "https://reader-ff.test/chapter/1",
      );
      expect(dataUrl).toMatch(/^data:image\/jpeg;base64,/);
      expect(updateSessionRules).toHaveBeenCalledTimes(1);
      const rule = updateSessionRules.mock.calls[0]?.[0]?.addRules?.[0];
      expect(rule?.action?.type).toBe("modifyHeaders");
      expect(rule?.action?.requestHeaders?.[0]).toEqual({
        header: "Referer",
        operation: "set",
        value: "https://reader-ff.test/",
      });
      expect(rule?.condition?.initiatorDomains).toEqual([
        "12345678-aaaa-bbbb-cccc-1234567890ab",
      ]);
      expect(rule?.condition?.resourceTypes).toEqual([
        "xmlhttprequest",
        "image",
        "other",
      ]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("schedules a backup MV3 alarm for offscreen idle close and only retires when no jobs are in flight", async () => {
    vi.resetModules();
    let alarmCallback: ((alarm: { name?: string }) => void) | undefined;
    const alarmCreate = vi.fn();
    const alarmClear = vi.fn();
    const closeDocument = vi.fn(async () => undefined);
    const localOffscreenSend = vi.fn();

    (globalThis as unknown as { chrome: unknown }).chrome = {
      alarms: {
        create: alarmCreate,
        clear: alarmClear,
        onAlarm: {
          addListener: vi.fn((cb) => {
            alarmCallback = cb;
          }),
        },
      },
      contextMenus: {
        create: vi.fn(),
        onClicked: { addListener: vi.fn() },
      },
      offscreen: {
        createDocument: vi.fn(async () => undefined),
        closeDocument,
      },
      runtime: {
        getURL: (p: string) => `chrome-extension://test/${p}`,
        getContexts: vi.fn(async () => [{ contextType: "OFFSCREEN_DOCUMENT" }]),
        sendMessage: localOffscreenSend,
        onMessage: {
          addListener: vi.fn((fn) => {
            listener = fn;
          }),
        },
      },
    };

    const mod = await import("./manga-service");
    mod.registerMangaBackgroundHandlers();
    expect(alarmCallback).toBeTypeOf("function");

    // 1. Complete a request -> schedules backup alarm with delayInMinutes: 3
    localOffscreenSend.mockResolvedValueOnce({ ok: true, removed: 1 });
    await dispatch({ type: "byok_purge_manga_cache", maxAgeMs: 0 });
    expect(alarmCreate).toHaveBeenCalledWith(mod.OFFSCREEN_IDLE_ALARM_NAME, {
      delayInMinutes: 3,
    });

    // 2. While a new request is actively in flight, firing the alarm must NOT close offscreen
    let resolveInFlight!: (val: unknown) => void;
    localOffscreenSend.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveInFlight = resolve;
      }),
    );
    const activeJob = dispatch(
      {
        type: "byok_translate_manga_image",
        imageDataUrl: "data:image/png;base64,AAA",
      },
      { tab: { incognito: true } },
    );
    await vi.waitFor(() => expect(localOffscreenSend).toHaveBeenCalledTimes(2));

    alarmCallback!({ name: mod.OFFSCREEN_IDLE_ALARM_NAME });
    expect(closeDocument).not.toHaveBeenCalled();

    // 3. Once the job finishes and idle state resumes, firing the backup alarm closes offscreen
    resolveInFlight({ ok: true, dataUrl: "data:image/webp;base64,BBB", translatedCount: 1 });
    await activeJob;
    alarmCallback!({ name: "unrelated-alarm" });
    expect(closeDocument).not.toHaveBeenCalled();

    alarmCallback!({ name: mod.OFFSCREEN_IDLE_ALARM_NAME });
    expect(closeDocument).toHaveBeenCalledTimes(1);
  });
});
