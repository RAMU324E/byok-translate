import { beforeEach, describe, expect, it, vi } from "vitest";

const browserStub = vi.hoisted(() => {
  const noopListener = () => ({ addListener: vi.fn(), removeListener: vi.fn() });
  const stub = {
    runtime: {
      id: "test-ext-id",
      getURL: vi.fn((p: string) => `chrome-extension://test-ext-id/${p}`),
      onMessage: noopListener(),
      onConnect: noopListener(),
      onInstalled: noopListener(),
      onStartup: noopListener(),
      openOptionsPage: vi.fn(),
    },
    storage: {
      local: {
        get: vi.fn().mockResolvedValue({}),
        set: vi.fn().mockResolvedValue(undefined),
      },
      onChanged: noopListener(),
    },
    commands: { onCommand: noopListener() },
    contextMenus: {
      onClicked: noopListener(),
      create: vi.fn(),
      removeAll: vi.fn().mockResolvedValue(undefined),
    },
    tabs: {
      query: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
      sendMessage: vi.fn().mockResolvedValue(undefined),
      create: vi.fn().mockResolvedValue(undefined),
      onRemoved: noopListener(),
      onUpdated: noopListener(),
    },
    windows: { update: vi.fn().mockResolvedValue(undefined) },
    webNavigation: {
      onCommitted: noopListener(),
      onHistoryStateUpdated: noopListener(),
      onBeforeNavigate: noopListener(),
    },
    action: {
      setBadgeText: vi.fn().mockResolvedValue(undefined),
      setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined),
      setTitle: vi.fn().mockResolvedValue(undefined),
    },
    alarms: {
      create: vi.fn(),
      onAlarm: noopListener(),
    },
    i18n: {
      detectLanguage: vi.fn(),
    },
  };
  (globalThis as unknown as { chrome?: unknown }).chrome = stub;
  return stub;
});

vi.mock("webextension-polyfill", () => ({ default: browserStub }));

import { DEFAULT_CONFIG } from "../../src/shared/config";
import { clearByokLogs, getByokLogs } from "../../src/shared/byok-debug";
import type { Config, ServiceConfig } from "../../src/shared/types";
import type { TranslationService } from "../../src/background/services/base";
import {
  clearPageContextCache,
  handleAnalyzePageContext,
  handleDetectLanguage,
  redactConfigForContent,
} from "../../src/background/index";
import { t, type UiLocale } from "../../src/ui/shared/i18n";

beforeEach(() => {
  clearPageContextCache();
  browserStub.i18n.detectLanguage.mockReset();
});

describe("floating menu settings", () => {
  const url = "chrome-extension://test-ext-id/options.html";
  beforeEach(() => {
    browserStub.tabs.create.mockClear();
    browserStub.tabs.update.mockClear();
    browserStub.runtime.openOptionsPage.mockClear();
  });
  const open = () => {
    for (const [listener] of browserStub.runtime.onMessage.addListener.mock.calls) {
      const result = listener({ type: "openOptions" }, { tab: { windowId: 5 } });
      if (result) return result;
    }
    throw new Error("missing openOptions handler");
  };

  it("activates the settings tab without resetting its selected section", async () => {
    browserStub.tabs.query.mockResolvedValueOnce([{ id: 7, windowId: 5, url: url + "#manga" }]);
    browserStub.tabs.update.mockResolvedValueOnce({ windowId: 5 });
    await expect(open()).resolves.toEqual({ opened: true });
    expect(browserStub.tabs.query).toHaveBeenCalledWith(expect.objectContaining({ url }));
    expect(browserStub.tabs.update).toHaveBeenCalledWith(7, { active: true });
    expect(browserStub.tabs.create).not.toHaveBeenCalled();
  });

  it("brings the destination window forward when Chrome redirects a popup's new tab", async () => {
    browserStub.tabs.create.mockResolvedValueOnce({ windowId: 9 });
    await expect(open()).resolves.toEqual({ opened: true });
    expect(browserStub.tabs.create).toHaveBeenCalledWith({ url, active: true, windowId: 5 });
    expect(browserStub.windows.update).toHaveBeenCalledWith(9, { focused: true });
  });

  it("keeps settings in the current window when the browser cannot focus another one", async () => {
    const windows = browserStub.windows;
    try {
      Reflect.deleteProperty(browserStub, "windows");
      browserStub.tabs.query.mockResolvedValueOnce([{ id: 7, windowId: 9, url }]);
      browserStub.tabs.create.mockResolvedValueOnce({ windowId: 5 });
      await expect(open()).resolves.toEqual({ opened: true });
      expect(browserStub.tabs.create).toHaveBeenCalledWith({ url, active: true, windowId: 5 });
      expect(browserStub.tabs.update).not.toHaveBeenCalled();
    } finally {
      browserStub.windows = windows;
    }
  });

  it("uses the native options command if the browser refuses to create a tab", async () => {
    browserStub.tabs.create.mockRejectedValueOnce(new Error("Tab creation denied"));
    browserStub.runtime.openOptionsPage.mockResolvedValueOnce(undefined);
    await expect(open()).resolves.toEqual({ opened: true });
    expect(browserStub.runtime.openOptionsPage).toHaveBeenCalledOnce();
  });

  it("does not open a duplicate options page when browser.windows is absent or windows.update rejects", async () => {
    const windows = browserStub.windows;
    try {
      Reflect.deleteProperty(browserStub, "windows");
      browserStub.tabs.query.mockResolvedValueOnce([]);
      browserStub.tabs.create.mockResolvedValueOnce({ id: 12, windowId: 9 });
      await expect(open()).resolves.toEqual({ opened: true });
      expect(browserStub.tabs.create).toHaveBeenCalledWith({ url, active: true, windowId: 5 });
      expect(browserStub.runtime.openOptionsPage).not.toHaveBeenCalled();
    } finally {
      browserStub.windows = windows;
    }

    browserStub.tabs.query.mockResolvedValueOnce([{ id: 7, windowId: 9, url }]);
    browserStub.tabs.update.mockResolvedValueOnce({ id: 7, windowId: 9 });
    browserStub.windows.update.mockRejectedValueOnce(new Error("Window focus denied"));
    await expect(open()).resolves.toEqual({ opened: true });
    expect(browserStub.tabs.update).toHaveBeenCalledWith(7, { active: true });
    expect(browserStub.windows.update).toHaveBeenCalledWith(9, { focused: true });
    expect(browserStub.runtime.openOptionsPage).not.toHaveBeenCalled();
  });
});

describe("background detectLanguage & analyzePageContext handlers", () => {
  it("maps CLD3 zh-Hant/zh-TW/zh-HK to zh-TW and zh-Hans/zh-CN/zh to zh-CN", async () => {
    const trad = await handleDetectLanguage("這是一段繁體中文測試文字", {
      detectLanguage: async () => ({
        isReliable: true,
        languages: [{ language: "zh-Hant", percentage: 98 }],
      }),
    });
    expect(trad).toEqual({ lang: "zh-TW", reliable: true });

    const hk = await handleDetectLanguage("香港繁體", {
      detectLanguage: async () => ({
        isReliable: true,
        languages: [{ language: "zh-HK", percentage: 90 }],
      }),
    });
    expect(hk).toEqual({ lang: "zh-TW", reliable: true });

    const simp = await handleDetectLanguage("这是一段简体中文测试文字", {
      detectLanguage: async () => ({
        isReliable: true,
        languages: [{ language: "zh-Hans", percentage: 96 }],
      }),
    });
    expect(simp).toEqual({ lang: "zh-CN", reliable: true });

    const plainZh = await handleDetectLanguage("中文测试", {
      detectLanguage: async () => ({
        isReliable: false,
        languages: [{ language: "zh", percentage: 80 }],
      }),
    });
    expect(plainZh).toEqual({ lang: "zh-CN", reliable: false });

    const hantRegional = await handleDetectLanguage("臺灣正體中文", {
      detectLanguage: async () => ({
        isReliable: true,
        languages: [{ language: "zh-Hant-TW", percentage: 97 }],
      }),
    });
    expect(hantRegional).toEqual({ lang: "zh-TW", reliable: true });

    const romanized = await handleDetectLanguage("konnichiwa sekai", {
      detectLanguage: async () => ({
        isReliable: true,
        languages: [{ language: "ja-Latn", percentage: 99 }],
      }),
    });
    expect(romanized).toEqual({ lang: "auto", reliable: false });

    const nonString = await handleDetectLanguage(null as unknown as string);
    expect(nonString).toEqual({ lang: "auto", reliable: false });
  });

  it("falls back to local heuristic when CLD3 is unavailable, throws, or returns und/empty", async () => {
    const res = await handleDetectLanguage("これは日本語の文章です", {
      detectLanguage: async () => {
        throw new Error("CLD3 unavailable");
      },
    });
    expect(res).toEqual({ lang: "ja", reliable: false });

    const fromUnd = await handleDetectLanguage("これは日本語の文章です", {
      detectLanguage: async () => ({
        isReliable: false,
        languages: [{ language: "und", percentage: 100 }],
      }),
    });
    expect(fromUnd).toEqual({ lang: "ja", reliable: false });
  });

  it("analyzes page context via active AI service with thinking disabled and caches by title+sample+to", async () => {
    const capturedConfigs: ServiceConfig[] = [];
    const completePrompt = vi.fn().mockResolvedValue(
      [
        "```json",
        JSON.stringify({
          summary: "Technical deep dive on transformer attention kernels.",
          styleGuide: "Concise Chinese technical prose preserving API names.",
          terms: [
            { k: "FlashAttention", v: "FlashAttention 注意力算法" },
            { k: "Same", v: "Same" },
            { k: "KV Cache", v: "KV 缓存" },
          ],
        }),
        "```",
      ].join("\n"),
    );

    const mockConfig: Config = {
      ...DEFAULT_CONFIG,
      service: "gemini",
      services: {
        ...DEFAULT_CONFIG.services,
        gemini: {
          kind: "gemini",
          enabled: true,
          apiKey: "test-key",
          model: "gemini-2.5-flash",
          reasoningEffort: "high",
          stream: true,
        },
      },
    };

    const fakeService = {
      id: "gemini",
      name: "Gemini",
      maxBatchSize: 20,
      maxBatchChars: 12000,
      rateLimit: { rps: 2, concurrency: 2 },
      placeholder: { open: "{", close: "}" },
      translate: vi.fn(),
      completePrompt,
    } as unknown as TranslationService;

    const deps = {
      loadConfig: async () => mockConfig,
      createService: (_id: string, cfg: ServiceConfig) => {
        capturedConfigs.push(cfg);
        return fakeService;
      },
    };

    const first = await handleAnalyzePageContext(
      {
        title: "FlashAttention v3",
        sample: "FlashAttention optimizes KV Cache throughput on modern GPUs.",
        to: "zh-CN",
      },
      deps,
    );

    expect(first).toEqual({
      summary: "Technical deep dive on transformer attention kernels.",
      styleGuide: "Concise Chinese technical prose preserving API names.",
      terms: [
        { k: "FlashAttention", v: "FlashAttention 注意力算法" },
        { k: "KV Cache", v: "KV 缓存" },
      ],
    });
    expect(capturedConfigs[0]?.reasoningEffort).toBe("none");
    expect(capturedConfigs[0]?.stream).toBe(false);

    // Second call with identical title+sample+to hits the in-memory cache without calling LLM again.
    const second = await handleAnalyzePageContext(
      {
        title: "FlashAttention v3",
        sample: "FlashAttention optimizes KV Cache throughput on modern GPUs.",
        to: "zh-CN",
      },
      deps,
    );
    expect(second).toEqual(first);
    expect(completePrompt).toHaveBeenCalledTimes(1);
  });

  it("gracefully returns {} for non-AI services or when the pre-analysis call fails", async () => {
    const nonAi = await handleAnalyzePageContext(
      {
        title: "Example",
        sample: "Some page text",
        to: "zh-CN",
        service: "google",
      },
      {
        loadConfig: async () => ({ ...DEFAULT_CONFIG, service: "google" }),
      },
    );
    expect(nonAi).toEqual({});

    const failingAi = await handleAnalyzePageContext(
      {
        title: "Broken",
        sample: "Some page text",
        to: "zh-CN",
        service: "claude",
      },
      {
        loadConfig: async () => ({
          ...DEFAULT_CONFIG,
          service: "claude",
          services: {
            ...DEFAULT_CONFIG.services,
            claude: { kind: "claude", enabled: true, apiKey: "k" },
          },
        }),
        createService: () =>
          ({
            id: "claude",
            completePrompt: async () => {
              throw new Error("timeout");
            },
          }) as unknown as TranslationService,
      },
    );
    expect(failingAi).toEqual({});

    // Disabled / unenabled service (enabled !== true) returns {}
    const unenabled = await handleAnalyzePageContext(
      {
        title: "Disabled",
        sample: "Sample",
        to: "zh-CN",
        service: "claude",
      },
      {
        loadConfig: async () => ({
          ...DEFAULT_CONFIG,
          service: "claude",
          services: {
            ...DEFAULT_CONFIG.services,
            claude: { kind: "claude", apiKey: "k" },
          },
        }),
      },
    );
    expect(unenabled).toEqual({});

    // Malformed JSON is NOT cached, and openai-responses uses reasoningEffort: "low"
    const capturedConfigs: ServiceConfig[] = [];
    let attempt = 0;
    const responsesDeps = {
      loadConfig: async () => ({
        ...DEFAULT_CONFIG,
        service: "openai-responses",
        services: {
          ...DEFAULT_CONFIG.services,
          "openai-responses": {
            kind: "openai-responses" as const,
            enabled: true,
            apiKey: "k",
            model: "o3",
            reasoningEffort: "high" as const,
          },
        },
      }),
      createService: (_id: string, cfg: ServiceConfig) => {
        capturedConfigs.push(cfg);
        return {
          id: "openai-responses",
          completePrompt: async () => {
            attempt += 1;
            if (attempt === 1) return "not valid json at all";
            return JSON.stringify({
              summary: "Recovered summary",
              terms: [
                { k: 123, v: "invalid-non-string" },
                { k: "Spec", v: "规范" },
              ],
            });
          },
        } as unknown as TranslationService;
      },
    };
    const badRes = await handleAnalyzePageContext(
      { title: "RetryDoc", sample: "Spec sample", to: "zh-CN" },
      responsesDeps,
    );
    expect(badRes).toEqual({});
    expect(capturedConfigs[0]?.reasoningEffort).toBe("low");

    const goodRes = await handleAnalyzePageContext(
      { title: "RetryDoc", sample: "Spec sample", to: "zh-CN" },
      responsesDeps,
    );
    expect(goodRes).toEqual({
      summary: "Recovered summary",
      terms: [{ k: "Spec", v: "规范" }],
    });
  });

  it("provides localized strings across zh-CN, zh-TW, en, and ja for retryFailed and aiContextEnhancement", () => {
    const locales: UiLocale[] = ["zh-CN", "zh-TW", "en", "ja"];
    for (const locale of locales) {
      expect(t("floatBall.retryFailed", {}, locale).trim().length).toBeGreaterThan(0);
      expect(
        t("options.aiContextEnhancement", {}, locale).trim().length,
      ).toBeGreaterThan(0);
      expect(
        t("options.aiContextEnhancementDesc", {}, locale).trim().length,
      ).toBeGreaterThan(0);
    }
    expect(t("floatBall.retryFailed", {}, "zh-CN")).toBe("重试失败段");
    expect(t("floatBall.retryFailed", {}, "en")).toBe("Retry failed");
  });

  it("redactConfigForContent strips subtitle.asrApiKey while populating non-secret subtitle.asrConfigured", () => {
    const configured = redactConfigForContent({
      ...DEFAULT_CONFIG,
      subtitle: {
        ...DEFAULT_CONFIG.subtitle,
        asrApiUrl: "https://api.groq.com/openai/v1/audio/transcriptions",
        asrApiKey: "gsk-secret-key",
      },
    });
    expect(configured.subtitle.asrApiKey).toBe("");
    expect(configured.subtitle.asrConfigured).toBe(true);

    const missingKey = redactConfigForContent({
      ...DEFAULT_CONFIG,
      subtitle: {
        ...DEFAULT_CONFIG.subtitle,
        asrApiUrl: "https://api.groq.com/openai/v1/audio/transcriptions",
        asrApiKey: "   ",
      },
    });
    expect(missingKey.subtitle.asrApiKey).toBe("");
    expect(missingKey.subtitle.asrConfigured).toBe(false);

    const missingUrl = redactConfigForContent({
      ...DEFAULT_CONFIG,
      subtitle: {
        ...DEFAULT_CONFIG.subtitle,
        asrApiUrl: "",
        asrApiKey: "gsk-secret-key",
      },
    });
    expect(missingUrl.subtitle.asrApiKey).toBe("");
    expect(missingUrl.subtitle.asrConfigured).toBe(false);
  });

  it("logs sanitized context pre-analysis timing and timeout without leaking page title or sample", async () => {
    await clearByokLogs();
    const secretTitle = "SECRET_PRIVATE_PAGE_TITLE";
    const secretSample = "SECRET_PRIVATE_SAMPLE_CONTENT ActionMesh";

    await handleAnalyzePageContext(
      { title: secretTitle, sample: secretSample, to: "zh-CN" },
      {
        loadConfig: async () => ({
          ...DEFAULT_CONFIG,
          service: "openai",
          services: {
            ...DEFAULT_CONFIG.services,
            openai: {
              kind: "openai-compatible",
              enabled: true,
              apiKey: "sk-test-secret-1234567890abcdef",
              model: "deepseek-chat",
            },
          },
        }),
        createService: () =>
          ({
            id: "openai",
            completePrompt: async () =>
              JSON.stringify({
                summary: "Technical docs",
                terms: [{ k: "ActionMesh", v: "动作网格" }],
              }),
          }) as unknown as TranslationService,
      },
    );

    await handleAnalyzePageContext(
      { title: `${secretTitle}_2`, sample: secretSample, to: "zh-CN" },
      {
        timeoutMs: 15,
        loadConfig: async () => ({
          ...DEFAULT_CONFIG,
          service: "openai",
          services: {
            ...DEFAULT_CONFIG.services,
            openai: {
              kind: "openai-compatible",
              enabled: true,
              apiKey: "sk-test-secret-1234567890abcdef",
              model: "deepseek-chat",
            },
          },
        }),
        createService: () =>
          ({
            id: "openai",
            completePrompt: (_req: unknown, signal: AbortSignal) =>
              new Promise<string>((_resolve, reject) => {
                signal.addEventListener("abort", () =>
                  reject(new Error("aborted")),
                );
              }),
          }) as unknown as TranslationService,
      },
    );

    await new Promise((r) => setTimeout(r, 20));
    const logs = await getByokLogs();
    const ctxEntries = logs.entries.filter((entry) => entry.tag === "context");
    expect(ctxEntries).toHaveLength(2);
    expect(ctxEntries[0]?.level).toBe("info");
    expect(ctxEntries[0]?.msg).toContain(
      "preanalyze service=openai model=deepseek-chat",
    );
    expect(ctxEntries[0]?.msg).toContain("terms=1 ok=1");
    expect(ctxEntries[1]?.level).toBe("warn");
    expect(ctxEntries[1]?.msg).toContain("err=TIMEOUT");
    const joined = ctxEntries.map((e) => e.msg).join("\n");
    expect(joined).not.toContain(secretTitle);
    expect(joined).not.toContain(secretSample);
    expect(joined).not.toContain("sk-test-secret");
  });
});
