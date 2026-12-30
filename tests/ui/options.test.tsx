import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const browserMock = vi.hoisted(() => ({
  runtime: {
    sendMessage: vi.fn(),
    getURL: vi.fn((path: string) => `chrome-extension://test/${path}`),
    getManifest: vi.fn(() => ({ version: "0.2.4" })),
  },
  tabs: {
    create: vi.fn(),
  },
  storage: {
    local: {
      get: vi.fn(),
      set: vi.fn(),
    },
    onChanged: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
  },
  commands: {
    getAll: vi.fn(),
  },
}));

vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import { DEFAULT_CONFIG } from "../../src/shared/config";
import { EXTENSION_COMMAND_IDS } from "../../src/background/commands";
import type { Config } from "../../src/shared/types";
import { Options, sanitizeCustomFontFamily } from "../../src/ui/options/index";

let stored: Config;

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  stored = structuredClone(DEFAULT_CONFIG);
  browserMock.runtime.sendMessage.mockReset();
  browserMock.runtime.getURL.mockClear();
  browserMock.tabs.create.mockReset().mockResolvedValue(undefined);
  browserMock.storage.local.get.mockReset();
  browserMock.storage.local.set.mockReset();
  browserMock.storage.onChanged.addListener.mockReset();
  browserMock.storage.onChanged.removeListener.mockReset();
  browserMock.commands.getAll.mockReset().mockResolvedValue(
    EXTENSION_COMMAND_IDS.map((name, index) => ({
      name,
      description: `${name} action`,
      shortcut: index === 0 ? "Alt+A" : "",
    })),
  );
  browserMock.runtime.sendMessage.mockResolvedValue(undefined);
  browserMock.storage.local.get.mockImplementation(async () => ({
    config: stored,
  }));
  browserMock.storage.local.set.mockImplementation(async (value) => {
    stored = value.config;
  });
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Options", () => {
  it("saves local manga CPU threads independently of concurrent images", async () => {
    stored.manga.concurrency = 7;
    render(<Options />);
    fireEvent.click(await screen.findByRole("tab", { name: "漫画 / 图片" }));
    const threads = (await screen.findByLabelText("本地 CPU 线程数")) as HTMLSelectElement;
    expect(threads.value).toBe("0");
    for (const count of [4, 2, 1, 0]) {
      fireEvent.change(threads, { target: { value: String(count) } });
      await waitFor(() =>
        expect(stored.manga).toMatchObject({ cpuThreads: count, concurrency: 7 }),
      );
    }
  });

  it("renders tabs and persists general and service settings", async () => {
    render(<Options />);

    await screen.findByRole("heading", { name: "基本", level: 2 });
    expect(screen.getByText("v0.2.4")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "悬浮球" }));
    await waitFor(() => expect(stored.floatBall.enabled).toBe(false));

    fireEvent.click(screen.getByRole("tab", { name: "翻译服务" }));
    expect(window.location.hash).toBe("#services");
    await screen.findByRole("heading", { name: "OpenAI 兼容", level: 2 });
    fireEvent.input(screen.getAllByLabelText("模型")[0]!, {
      target: { value: "gpt-test" },
    });

    await waitFor(() =>
      expect(stored.services["openai-compatible"]?.model).toBe("gpt-test"),
    );
  });

  it("sends service connection tests and displays the result", async () => {
    browserMock.runtime.sendMessage.mockResolvedValue({
      ok: true,
      latencyMs: 18,
      sample: "你好",
    });
    render(<Options />);

    await screen.findByRole("heading", { name: "基本", level: 2 });
    fireEvent.click(screen.getByRole("tab", { name: "翻译服务" }));
    fireEvent.click(screen.getAllByRole("button", { name: "测试连接" })[0]!);

    await screen.findByText("连接成功（18 ms）：你好");
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "testService",
        serviceId: "openai-compatible",
      }),
    );
  });

  it("lists the 8 clean manifest commands with live Chrome bindings", async () => {
    render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });

    fireEvent.click(screen.getByRole("tab", { name: "快捷键" }));

    await waitFor(() => expect(browserMock.commands.getAll).toHaveBeenCalled());
    expect(document.querySelectorAll(".shortcut-list > div")).toHaveLength(8);
    expect(screen.getByText("Alt+A")).toBeTruthy();
    expect(screen.getByText("打开 / 关闭侧边栏")).toBeTruthy();
    expect(screen.getByText("翻译当前页漫画")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "在 Chrome 中管理快捷键" }),
    );
    expect(browserMock.tabs.create).toHaveBeenCalledWith({
      url: "chrome://extensions/shortcuts",
    });
  });

  it("opens the import/export panel from the popup shortcut hash", async () => {
    window.history.replaceState(null, "", "#data");

    render(<Options />);

    await screen.findByRole("heading", {
      name: "缓存 / 导入导出",
      level: 2,
    });
    expect(screen.getByRole("heading", { name: "翻译缓存" })).toBeTruthy();
  });

  it("warns when the service card does not support the selected pair", async () => {
    stored.sourceLanguage = "de";
    stored.targetLanguage = "it";
    stored.services.caiyun = { kind: "caiyun", enabled: false };
    render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });

    fireEvent.click(screen.getByRole("tab", { name: "翻译服务" }));
    fireEvent.change(screen.getByLabelText("选择服务"), {
      target: { value: "caiyun" },
    });

    const warning = await screen.findByRole("alert");
    expect(warning.textContent).toContain("不支持 de → it");
  });

  it("rejects a malformed import before confirmation or storage writes", async () => {
    render(<Options />);

    await screen.findByRole("heading", { name: "基本", level: 2 });
    fireEvent.click(screen.getByRole("tab", { name: "缓存 / 导入导出" }));
    const file = new File(["not json"], "bad.json", {
      type: "application/json",
    });
    Object.defineProperty(file, "text", {
      value: async () => "not json",
    });
    fireEvent.change(screen.getByLabelText("选择 JSON 文件"), {
      target: { files: [file] },
    });

    await screen.findByRole("alert");
    expect(screen.getByRole("alert").textContent).toContain(
      "文件不是有效 JSON",
    );
    expect(window.confirm).not.toHaveBeenCalled();
    expect(browserMock.storage.local.set).not.toHaveBeenCalled();
  });

  it("persists input, selection, language-rule, and global CSS settings", async () => {
    render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });

    fireEvent.click(screen.getByRole("tab", { name: "交互与工具" }));
    expect(
      screen.queryByRole("checkbox", { name: "中英自动目标语言" }),
    ).toBeNull();
    fireEvent.change(screen.getByLabelText("输入框目标语言"), {
      target: { value: "auto" },
    });
    fireEvent.change(screen.getByLabelText("划词触发方式"), {
      target: { value: "direct" },
    });
    await waitFor(() => {
      expect(
        (stored as unknown as { input: { targetLanguage?: string } }).input
          .targetLanguage,
      ).toBe("auto");
      expect(
        (stored as unknown as { selection: { triggerMode: string } }).selection
          .triggerMode,
      ).toBe("direct");
    });

    fireEvent.click(screen.getByRole("tab", { name: "站点规则" }));
    fireEvent.input(screen.getByLabelText("总是翻译语言"), {
      target: { value: "en, ja" },
    });
    fireEvent.input(screen.getByLabelText("始终自动翻译的网站（每行一个域名）"), {
      target: { value: "github.com\nnews.ycombinator.com" },
    });
    fireEvent.input(screen.getByLabelText("全局 CSS"), {
      target: { value: ".imt-target { color: red; }" },
    });
    await waitFor(() => {
      expect(stored.alwaysTranslateLangs).toEqual(["en", "ja"]);
      expect(stored.alwaysTranslateSites).toEqual([
        "github.com",
        "news.ycombinator.com",
      ]);
      expect(stored.globalCustomCss).toContain("red");
    });
  });

  it("persists phase-three feature, remote-rule, and cache settings", async () => {
    render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });

    fireEvent.click(screen.getByRole("tab", { name: "视频字幕" }));
    const autoScale = screen.getByLabelText("字号随播放器大小调整") as HTMLInputElement;
    expect(autoScale.checked).toBe(true);
    fireEvent.click(autoScale);
    await waitFor(() => expect(stored.subtitle.autoScaleFont).toBe(false));
    fireEvent.input(screen.getByLabelText("字号"), {
      target: { value: "30" },
    });

    fireEvent.click(screen.getByRole("tab", { name: "交互与工具" }));
    fireEvent.change(screen.getByLabelText("输入框目标语言"), {
      target: { value: "ja" },
    });
    fireEvent.change(screen.getByLabelText("PDF 显示模式"), {
      target: { value: "translation" },
    });
    fireEvent.change(screen.getByLabelText("侧边栏目标语言"), {
      target: { value: "fr" },
    });
    fireEvent.change(screen.getByLabelText("AI 写作目标语言"), {
      target: { value: "de" },
    });
    fireEvent.input(screen.getByLabelText("总结提示词"), {
      target: { value: "请压缩为三句话" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "启用搜索增强" }));

    await waitFor(() => {
      expect(stored.input.targetLanguage).toBe("ja");
      expect(stored.subtitle.fontSize).toBe(30);
      expect(stored.subtitle.autoScaleFont).toBe(false);
      expect(stored.pdf.mode).toBe("translation");
      expect(stored.sidePanel.targetLanguage).toBe("fr");
      expect(stored.aiWriting.targetLanguage).toBe("de");
      expect(stored.aiWriting.prompts.summarize).toBe("请压缩为三句话");
      expect(stored.searchEnhancement.enabled).toBe(true);
    });

    fireEvent.click(screen.getByRole("tab", { name: "站点规则" }));
    fireEvent.click(screen.getByRole("button", { name: "添加订阅" }));
    fireEvent.input(screen.getByLabelText("规则 URL 1"), {
      target: { value: "https://example.com/rules.json" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存订阅" }));
    await waitFor(() =>
      expect(stored.remoteRules).toEqual([
        { url: "https://example.com/rules.json", enabled: true },
      ]),
    );

    fireEvent.click(screen.getByRole("tab", { name: "缓存 / 导入导出" }));
    expect(screen.getAllByText("启用译文缓存")).toHaveLength(1);
    fireEvent.click(screen.getByRole("checkbox", { name: "启用译文缓存" }));
    fireEvent.input(screen.getByLabelText("缓存保留天数"), {
      target: { value: "14" },
    });
    await waitFor(() => {
      expect(stored.cache.enabled).toBe(false);
      expect(stored.cache.maxAgeDays).toBe(14);
    });
  });

  it("writes reasoningEffort settings for OpenAI-compatible services", async () => {
    render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });
    fireEvent.click(screen.getByRole("tab", { name: "翻译服务" }));

    const effortSelect = await screen.findByLabelText("翻译思考强度");
    fireEvent.change(effortSelect, { target: { value: "medium" } });
    await waitFor(() => {
      expect(stored.services["openai-compatible"]?.reasoningEffort).toBe(
        "medium",
      );
    });
  });

  it("supports creating custom OpenAI-compatible profiles and switching UI themes", async () => {
    render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });

    const themeGroup = screen.getByRole("group", { name: "界面主题" });
    fireEvent.click(within(themeGroup).getByRole("button", { name: "浅色" }));
    await waitFor(() => {
      expect((stored as unknown as { uiTheme?: string }).uiTheme).toBe("light");
      expect(document.documentElement.dataset.theme).toBe("light");
    });

    fireEvent.click(within(themeGroup).getByRole("button", { name: "深色" }));
    await waitFor(() => {
      expect((stored as unknown as { uiTheme?: string }).uiTheme).toBe("dark");
      expect(document.documentElement.dataset.theme).toBe("dark");
    });

    fireEvent.click(screen.getByRole("tab", { name: "翻译服务" }));
    fireEvent.click(screen.getByRole("button", { name: "+ 新建自定义配置" }));
    await waitFor(() => {
      const customKey = Object.keys(stored.services).find((k) =>
        k.startsWith("custom-openai-"),
      );
      expect(customKey).toBeTruthy();
      expect(stored.services[customKey!]?.kind).toBe("openai-compatible");
    });
  });

  it("preserves Enter newlines and avoids save errors on partial URLs or language codes", async () => {
    render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });

    fireEvent.click(screen.getByRole("tab", { name: "站点规则" }));
    const alwaysSites = screen.getByLabelText(
      "始终自动翻译的网站（每行一个域名）",
    ) as HTMLTextAreaElement;
    fireEvent.focus(alwaysSites);
    fireEvent.input(alwaysSites, { target: { value: "github.com\n" } });
    await waitFor(() =>
      expect(stored.alwaysTranslateSites).toEqual(["github.com"]),
    );
    expect(alwaysSites.value).toBe("github.com\n");

    const alwaysLangs = screen.getByLabelText(
      "总是翻译语言",
    ) as HTMLInputElement;
    fireEvent.focus(alwaysLangs);
    fireEvent.input(alwaysLangs, { target: { value: "e" } });
    expect(alwaysLangs.value).toBe("e");
    expect(screen.queryByText("保存失败")).toBeNull();
    fireEvent.input(alwaysLangs, { target: { value: "en, " } });
    await waitFor(() => expect(stored.alwaysTranslateLangs).toEqual(["en"]));
    expect(alwaysLangs.value).toBe("en, ");

    fireEvent.click(screen.getByRole("tab", { name: "翻译服务" }));
    const baseUrlInput = screen.getByLabelText("接口地址") as HTMLInputElement;
    fireEvent.focus(baseUrlInput);
    fireEvent.input(baseUrlInput, { target: { value: "https://" } });
    expect(baseUrlInput.value).toBe("https://");
    expect(screen.queryByText("保存失败")).toBeNull();
    fireEvent.input(baseUrlInput, {
      target: { value: "https://relay.example.com/v1" },
    });
    await waitFor(() =>
      expect(stored.services["openai-compatible"]?.baseUrl).toBe(
        "https://relay.example.com/v1",
      ),
    );
  });

  it("clears both webpage and manga caches from the Data tab", async () => {
    browserMock.runtime.sendMessage.mockImplementation(
      async (message: { type?: string }) => {
        if (message.type === "getCacheStats") return { count: 3 };
        if (message.type === "clearCache") return { cleared: 3 };
        if (message.type === "byok_purge_manga_cache")
          return { ok: true, removed: 2 };
        return undefined;
      },
    );
    render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });

    fireEvent.click(screen.getByRole("tab", { name: "缓存 / 导入导出" }));
    fireEvent.click(screen.getByRole("button", { name: "清空缓存" }));

    await screen.findByText(/已清空 3 条缓存.*2 页漫画缓存/);
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "clearCache",
    });
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "byok_purge_manga_cache",
      maxAgeMs: 0,
    });
  });

  it.each([
    {
      label: "web succeeds, manga fails",
      web: { cleared: 3 } as { cleared: number } | Error,
      manga: { ok: false } as { ok?: boolean; removed?: number } | Error,
      expected: "漫画缓存清除失败，网页已清除 3 条",
      expectedCountText: "缓存条目：0",
    },
    {
      label: "web rejects, manga succeeds",
      web: new Error("web clear failed") as { cleared: number } | Error,
      manga: { ok: true, removed: 2 } as { ok?: boolean; removed?: number } | Error,
      expected: "网页缓存清除失败，漫画已清除 2 页",
      expectedCountText: "缓存条目：3",
    },
    {
      label: "both fail",
      web: new Error("web clear failed") as { cleared: number } | Error,
      manga: { ok: false } as { ok?: boolean; removed?: number } | Error,
      expected: "无法清空缓存",
      expectedCountText: "缓存条目：3",
    },
  ])(
    "reports partial and total failures accurately when clearing cache from Data tab ($label)",
    async ({ web, manga, expected, expectedCountText }) => {
      browserMock.runtime.sendMessage.mockImplementation(
        async (message: { type?: string }) => {
          if (message.type === "getCacheStats") return { count: 3 };
          if (message.type === "clearCache") {
            if (web instanceof Error) throw web;
            return web;
          }
          if (message.type === "byok_purge_manga_cache") {
            if (manga instanceof Error) throw manga;
            return manga;
          }
          return undefined;
        },
      );
      render(<Options />);
      await screen.findByRole("heading", { name: "基本", level: 2 });

      fireEvent.click(screen.getByRole("tab", { name: "缓存 / 导入导出" }));
      await screen.findByText("缓存条目：3");
      fireEvent.click(screen.getByRole("button", { name: "清空缓存" }));

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toBe(expected);
      expect(alert.className).toContain("ui-status-error");
      expect(screen.getByText(expectedCountText)).toBeTruthy();
    },
  );

  it("toggles between Chinese and English UI with the header language button", async () => {
    render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });
    expect(document.title).toBe("译 BYOK 设置");
    expect(document.documentElement.lang).toBe("zh-CN");

    fireEvent.click(screen.getByRole("button", { name: "切换中 / 英文界面" }));

    await screen.findByRole("heading", { name: "General", level: 2 });
    await waitFor(() => expect(stored.uiLanguage).toBe("en"));
    expect(document.title).toBe("BYOK Translate Settings");
    expect(document.documentElement.lang).toBe("en");
    expect(screen.getByRole("tab", { name: "Services" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Shortcuts" })).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Switch Chinese / English UI" }),
    );
    await screen.findByRole("heading", { name: "基本", level: 2 });
    await waitFor(() => expect(stored.uiLanguage).toBe("zh-CN"));
    expect(document.title).toBe("译 BYOK 设置");
    expect(document.documentElement.lang).toBe("zh-CN");
  });

  it("uses English service field labels for ja locale, preserves API keys on redacted v2 import, and styles manga purge errors", async () => {
    stored.uiLanguage = "ja";
    stored.services["openai-compatible"] = {
      ...stored.services["openai-compatible"]!,
      enabled: true,
      apiKey: "sk-keep-my-key",
    };

    const view = render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });
    fireEvent.click(screen.getByRole("tab", { name: "翻訳サービス" }));
    expect(screen.getByLabelText("Base URL")).toBeTruthy();
    expect(screen.queryByLabelText("接口地址")).toBeNull();

    // Manga purge error renders with ui-status-error
    browserMock.runtime.sendMessage.mockImplementation(
      async (message: { type?: string }) => {
        if (message.type === "byok_purge_manga_cache") {
          return { ok: false, error: "IndexedDB locked" };
        }
        return undefined;
      },
    );
    fireEvent.click(screen.getByRole("tab", { name: "マンガ / 画像" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    const purgeAlert = await screen.findByRole("alert");
    expect(purgeAlert.textContent).toContain("IndexedDB locked");
    expect(purgeAlert.className).toContain("ui-status-error");

    // Export defers URL.revokeObjectURL by 30s
    const createObjectUrlSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:mock-config");
    const revokeObjectUrlSpy = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {});
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    // Importing a redacted v2 backup preserves existing API key
    fireEvent.click(
      screen.getByRole("tab", { name: "キャッシュ / インポート・エクスポート" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "設定 JSON をダウンロード" }),
    );
    expect(createObjectUrlSpy).toHaveBeenCalledOnce();
    expect(anchorClickSpy).toHaveBeenCalledOnce();
    expect(revokeObjectUrlSpy).not.toHaveBeenCalled();

    const redactedBackup = JSON.stringify({
      ...DEFAULT_CONFIG,
      targetLanguage: "ja",
      services: {
        ...DEFAULT_CONFIG.services,
        "openai-compatible": {
          ...DEFAULT_CONFIG.services["openai-compatible"]!,
          enabled: true,
        },
      },
    });
    const file = new File([redactedBackup], "backup.json", {
      type: "application/json",
    });
    Object.defineProperty(file, "text", {
      value: async () => redactedBackup,
    });
    fireEvent.change(screen.getByLabelText("JSON ファイルを選択"), {
      target: { files: [file] },
    });
    await waitFor(() => {
      expect(stored.targetLanguage).toBe("ja");
      expect(stored.services["openai-compatible"]?.apiKey).toBe(
        "sk-keep-my-key",
      );
    });
    view.unmount();
  });

  it("handles A -> B -> A preset switches, flushes on pagehide, skips untouched blur saves, cancels invalid hex saves, and guards deleted custom services", async () => {
    render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });

    // 1. A -> B -> A external config update sync (Groq -> OpenAI -> Groq)
    fireEvent.click(screen.getByRole("tab", { name: "视频字幕" }));
    const asrUrlInput = screen.getByLabelText(
      "ASR 接口地址 (Whisper 兼容)",
    ) as HTMLInputElement;
    const asrModelInput = screen.getByLabelText("ASR 模型") as HTMLInputElement;

    fireEvent.click(screen.getByRole("button", { name: "填充 Groq 免费高速预设" }));
    await waitFor(() => {
      expect(asrUrlInput.value).toBe(
        "https://api.groq.com/openai/v1/audio/transcriptions",
      );
      expect(asrModelInput.value).toBe("whisper-large-v3-turbo");
    });

    fireEvent.click(screen.getByRole("button", { name: "填充 OpenAI 官方预设" }));
    await waitFor(() => {
      expect(asrUrlInput.value).toBe(
        "https://api.openai.com/v1/audio/transcriptions",
      );
      expect(asrModelInput.value).toBe("whisper-1");
    });

    fireEvent.click(screen.getByRole("button", { name: "填充 Groq 免费高速预设" }));
    await waitFor(() => {
      expect(asrUrlInput.value).toBe(
        "https://api.groq.com/openai/v1/audio/transcriptions",
      );
      expect(asrModelInput.value).toBe("whisper-large-v3-turbo");
    });

    // 2. HexColorField cancels pending valid save when immediately edited to invalid hex
    const bgHexInput = screen.getByLabelText("背景颜色") as HTMLInputElement;
    const beforeHex = stored.subtitle.backgroundColor;
    fireEvent.focus(bgHexInput);
    fireEvent.input(bgHexInput, { target: { value: "#112233" } });
    fireEvent.input(bgHexInput, { target: { value: "#11" } });
    fireEvent.blur(bgHexInput);
    expect(stored.subtitle.backgroundColor).toBe(beforeHex);

    // 3. pagehide flushes pending debounced edits immediately (before 250ms)
    fireEvent.focus(asrModelInput);
    fireEvent.input(asrModelInput, { target: { value: "whisper-custom-fast" } });
    window.dispatchEvent(new Event("pagehide"));
    await waitFor(() =>
      expect(stored.subtitle.asrModel).toBe("whisper-custom-fast"),
    );

    // 4. Focusing & blurring untouched fields does not trigger storage writes
    fireEvent.click(screen.getByRole("tab", { name: "站点规则" }));
    browserMock.storage.local.set.mockClear();
    const alwaysSites = screen.getByLabelText("始终自动翻译的网站（每行一个域名）");
    const alwaysLangs = screen.getByLabelText("总是翻译语言");
    fireEvent.focus(alwaysSites);
    fireEvent.blur(alwaysSites);
    fireEvent.focus(alwaysLangs);
    fireEvent.blur(alwaysLangs);
    expect(browserMock.storage.local.set).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("tab", { name: "翻译服务" }));
    browserMock.storage.local.set.mockClear();
    const baseUrlInput = screen.getByLabelText("接口地址");
    fireEvent.focus(baseUrlInput);
    fireEvent.blur(baseUrlInput);
    expect(browserMock.storage.local.set).not.toHaveBeenCalled();

    // 5. Deleting a custom service while an edit is pending never re-inserts it on unmount
    fireEvent.click(screen.getByRole("button", { name: "+ 新建自定义配置" }));
    let customId = "";
    await waitFor(() => {
      customId =
        Object.keys(stored.services).find((k) =>
          k.startsWith("custom-openai-"),
        ) ?? "";
      expect(customId).toBeTruthy();
    });
    const customNameInput = screen.getByLabelText("配置名称");
    fireEvent.focus(customNameInput);
    fireEvent.input(customNameInput, { target: { value: "Pending Rename" } });
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    await waitFor(() => {
      expect(stored.services[customId]).toBeUndefined();
    });
  });

  it("requests optional nativeMessaging permission on click in Video Subtitles and Debug Log Center", async () => {
    const originalChrome = (globalThis as { chrome?: unknown }).chrome;
    const contains = vi.fn().mockResolvedValue(false);
    const request = vi.fn();
    (globalThis as { chrome?: unknown }).chrome = {
      permissions: { contains, request },
    };

    try {
      browserMock.runtime.sendMessage.mockImplementation(
        async (message: { type?: string; enabled?: boolean }) => {
          if (message.type === "byok_debug_get") {
            return { ok: true, text: "", fileSinkEnabled: false };
          }
          if (message.type === "byok_debug_file_toggle") {
            return {
              ok: true,
              fileSinkEnabled: Boolean(message.enabled),
              logPath: "C:\\logs\\debug.log",
            };
          }
          return undefined;
        },
      );

      render(<Options />);
      await screen.findByRole("heading", { name: "基本", level: 2 });

      // 1. Video Subtitles Whisper ASR nativeMessaging authorization flow (deny -> grant)
      fireEvent.click(screen.getByRole("tab", { name: "视频字幕" }));
      const authBtn = (await screen.findByRole("button", {
        name: "授权本地音频工具",
      })) as HTMLButtonElement;

      request.mockResolvedValueOnce(false);
      fireEvent.click(authBtn);
      await waitFor(() =>
        expect(request).toHaveBeenCalledWith({
          permissions: ["nativeMessaging"],
        }),
      );
      expect((await screen.findByRole("alert")).textContent).toContain(
        "未授予 Native Messaging 权限",
      );
      expect(authBtn.disabled).toBe(false);

      // Transient rejection keeps the Authorize button visible & clickable
      request.mockRejectedValueOnce(new Error("User gesture expired"));
      fireEvent.click(authBtn);
      await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
      expect(
        screen.getByRole("button", { name: "授权本地音频工具" }),
      ).toBeTruthy();
      expect(authBtn.disabled).toBe(false);

      request.mockResolvedValueOnce(true);
      fireEvent.click(authBtn);
      const grantedBtn = (await screen.findByRole("button", {
        name: "已授权本地音频工具",
      })) as HTMLButtonElement;
      expect(grantedBtn.disabled).toBe(true);
      expect(screen.getByRole("status").textContent).toContain(
        "已授权本地 Native Messaging 权限",
      );

      // 2. Manga / Debug Log Center local debug.log toggle requests permission first
      fireEvent.click(screen.getByRole("tab", { name: "漫画 / 图片" }));
      const fileSinkCheckbox = (await screen.findByRole("checkbox", {
        name: /同步写入本地 debug\.log 文件/,
      })) as HTMLInputElement;

      request.mockResolvedValueOnce(false);
      browserMock.runtime.sendMessage.mockClear();
      fireEvent.click(fileSinkCheckbox);
      await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
      expect((await screen.findByRole("alert")).textContent).toContain(
        "未授予本地 Native Messaging 权限",
      );
      expect(fileSinkCheckbox.checked).toBe(false);
      expect(browserMock.runtime.sendMessage).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: "byok_debug_file_toggle" }),
      );

      request.mockResolvedValueOnce(true);
      fireEvent.click(fileSinkCheckbox);
      await waitFor(() =>
        expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
          type: "byok_debug_file_toggle",
          enabled: true,
        }),
      );
      await waitFor(() => expect(fileSinkCheckbox.checked).toBe(true));
      expect(screen.getByRole("status").textContent).toContain(
        "C:\\logs\\debug.log",
      );
    } finally {
      (globalThis as { chrome?: unknown }).chrome = originalChrome;
    }
  });

  it.each([["weakening", "0.56"], ["grey", "0.72"]])(
    "previews %s with the custom text color and renderer opacity",
    async (theme, opacity) => {
      stored.theme = theme;
      stored.translationColor = "#123456";
      const style = document.createElement("style");
      style.textContent = readFileSync("src/ui/options/options.css", "utf8");
      document.head.append(style);
      try {
        render(<Options />);
        await screen.findByLabelText("原文与译文间距");
        const sample = document.querySelector(`.theme-preview > .theme-${theme}`)!;
        expect(getComputedStyle(sample).opacity).toBe(opacity);
        expect(getComputedStyle(sample).color).toBe("rgb(18, 52, 86)");
        fireEvent.input(document.querySelector("#translation-color")!, {
          target: { value: "#336699" },
        });
        expect(getComputedStyle(sample).color).toBe("rgb(51, 102, 153)");
      } finally {
        style.remove();
      }
    },
  );

  it("previews valid bilingual gaps immediately, rejects invalid input and resets on clear", async () => {
    render(<Options />);
    const input = await screen.findByLabelText("原文与译文间距");
    const preview = document.querySelector<HTMLElement>(".theme-preview")!;
    expect(preview.style.marginTop).toBe("0.45em");
    fireEvent.input(input, { target: { value: "0" } });
    expect(preview.style.marginTop).toBe("0px");
    fireEvent.blur(input);
    await waitFor(() => expect(stored.translationGap).toBe("0"));

    fireEvent.input(input, { target: { value: "6px; color: red" } });
    fireEvent.blur(input);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(preview.style.marginTop).toBe("0px");
    expect(stored.translationGap).toBe("0");

    fireEvent.input(input, { target: { value: "0.8rem" } });
    expect(preview.style.marginTop).toBe("0.8rem");
    fireEvent.blur(input);
    await waitFor(() => expect(stored.translationGap).toBe("0.8rem"));
    fireEvent.input(input, { target: { value: "" } });
    expect(preview.style.marginTop).toBe("0.45em");
    fireEvent.blur(input);
    await waitFor(() => expect(stored.translationGap).toBeUndefined());
  });

  it("supports custom web translation font input with immediate live preview and preset switching", async () => {
    render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });

    const fontSelect = screen.getByLabelText("译文字体") as HTMLSelectElement;
    expect(fontSelect.value).toBe("");
    expect(screen.queryByLabelText("自定义译文字体")).toBeNull();

    // Selecting "__custom__" reveals #translation-custom-font without wiping config
    fireEvent.change(fontSelect, { target: { value: "__custom__" } });
    const customInput = (await screen.findByLabelText(
      "自定义译文字体",
    )) as HTMLInputElement;
    expect(customInput.id).toBe("translation-custom-font");
    expect(document.activeElement).toBe(customInput);

    // Typing updates .theme-preview immediately before debounce completes, then persists sanitized font
    const preview = document.querySelector(".theme-preview") as HTMLElement;
    expect(preview).toBeTruthy();

    fireEvent.focus(customInput);
    fireEvent.input(customInput, { target: { value: "LXGW WenKai, serif" } });
    expect(preview.style.fontFamily).toBe('"LXGW WenKai", serif');

    await waitFor(() => {
      expect(stored.font).toBe('"LXGW WenKai", serif');
    });

    // Switching back to a preset hides #translation-custom-font and persists the preset
    const kaiPreset = '"LXGW WenKai", "Kaiti SC", "KaiTi", "STKaiti", serif';
    fireEvent.change(fontSelect, { target: { value: kaiPreset } });
    await waitFor(() => {
      expect(screen.queryByLabelText("自定义译文字体")).toBeNull();
      expect(stored.font).toBe(kaiPreset);
    });
    expect(fontSelect.value).toBe(kaiPreset);
    expect(preview.style.fontFamily).toBe(kaiPreset);
  });

  it("initializes #translation-font to __custom__ when a saved custom font is loaded", async () => {
    stored.font = '"LXGW WenKai", serif';

    render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });

    const fontSelect = screen.getByLabelText("译文字体") as HTMLSelectElement;
    const customInput = screen.getByLabelText(
      "自定义译文字体",
    ) as HTMLInputElement;
    const preview = document.querySelector(".theme-preview") as HTMLElement;

    expect(fontSelect.value).toBe("__custom__");
    expect(customInput.value).toBe('"LXGW WenKai", serif');
    expect(preview.style.fontFamily).toBe('"LXGW WenKai", serif');

    // Switching to Follow page hides custom input and clears config.font
    fireEvent.change(fontSelect, { target: { value: "" } });
    await waitFor(() => {
      expect(screen.queryByLabelText("自定义译文字体")).toBeNull();
      expect(stored.font).toBeUndefined();
    });
  });

  it("sanitizes custom font-family strings and strips CSS injection characters", () => {
    expect(sanitizeCustomFontFamily("LXGW WenKai, serif")).toBe(
      '"LXGW WenKai", serif',
    );
    expect(
      sanitizeCustomFontFamily('Inter, "Noto Sans SC", sans-serif, system-ui'),
    ).toBe('Inter, "Noto Sans SC", sans-serif, system-ui');
    expect(sanitizeCustomFontFamily("'PingFang SC', monospace")).toBe(
      '"PingFang SC", monospace',
    );
    expect(sanitizeCustomFontFamily("   , ;{}\r\n  ")).toBe("");

    const injected = sanitizeCustomFontFamily(
      "LXGW WenKai; color: red; }\nbody { display: none, sans-serif",
    );
    expect(injected).not.toMatch(/[;{}\r\n]/);
    expect(injected.endsWith(", sans-serif")).toBe(true);

    // Non-identifier font names, CSS-wide reserved keywords, CSS functions, and CJK idents
    expect(
      sanitizeCustomFontFamily(
        "霞鹜文楷, Source-Han-Sans-SC, M+1c, 3270, inherit, initial, unset, revert, revert-layer, default, url(https://evil.test/x.woff2), var(--evil)",
      ),
    ).toBe(
      '霞鹜文楷, Source-Han-Sans-SC, "M+1c", "3270", "inherit", "initial", "unset", "revert", "revert-layer", "default", "url(https://evil.test/x.woff2)", "var(--evil)"',
    );

    // Idempotency across all forms
    const samples = [
      "LXGW WenKai, serif",
      "霞鹜文楷, M+1c, 3270, inherit, initial, url(https://evil.test/x), var(--x), sans-serif",
      'Inter, "Noto Sans SC", system-ui',
    ];
    for (const sample of samples) {
      const once = sanitizeCustomFontFamily(sample);
      expect(sanitizeCustomFontFamily(once)).toBe(once);
    }
  });

  it("keeps #translation-custom-font mounted when typing preset names or clearing input", async () => {
    render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });

    const fontSelect = screen.getByLabelText("译文字体") as HTMLSelectElement;
    fireEvent.change(fontSelect, { target: { value: "__custom__" } });
    const customInput = (await screen.findByLabelText(
      "自定义译文字体",
    )) as HTMLInputElement;

    // Typing "serif" and waiting past debounce persists "serif" without unmounting input
    fireEvent.focus(customInput);
    fireEvent.input(customInput, { target: { value: "serif" } });
    await waitFor(() => expect(stored.font).toBe("serif"));
    expect(screen.getByLabelText("自定义译文字体")).toBe(customInput);
    expect(fontSelect.value).toBe("__custom__");

    // Typing "system-ui" and waiting past debounce also keeps input mounted
    fireEvent.input(customInput, { target: { value: "system-ui" } });
    await waitFor(() => expect(stored.font).toBe("system-ui"));
    expect(screen.getByLabelText("自定义译文字体")).toBe(customInput);
    expect(fontSelect.value).toBe("__custom__");

    // Clearing the input to "" persists font === undefined while keeping input visible
    fireEvent.input(customInput, { target: { value: "" } });
    await waitFor(() => expect(stored.font).toBeUndefined());
    expect(screen.getByLabelText("自定义译文字体")).toBe(customInput);
    expect(fontSelect.value).toBe("__custom__");
  });

  it("cancels pending custom-font debounce and clears stale draft when switching to a preset", async () => {
    render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });

    const fontSelect = screen.getByLabelText("译文字体") as HTMLSelectElement;
    fireEvent.change(fontSelect, { target: { value: "__custom__" } });
    const customInput = (await screen.findByLabelText(
      "自定义译文字体",
    )) as HTMLInputElement;

    // Type a custom font, then immediately switch to a preset BEFORE the 250ms debounce fires
    fireEvent.focus(customInput);
    fireEvent.input(customInput, { target: { value: "LXGW WenKai" } });
    fireEvent.change(fontSelect, { target: { value: "monospace" } });

    await waitFor(() => {
      expect(screen.queryByLabelText("自定义译文字体")).toBeNull();
      expect(stored.font).toBe("monospace");
    });

    // Wait past the 250ms debounce window to confirm the canceled custom font never commits
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(stored.font).toBe("monospace");

    // Switching back to "__custom__" opens an empty input rather than resurrecting the stale draft
    fireEvent.change(fontSelect, { target: { value: "__custom__" } });
    const reopenedInput = (await screen.findByLabelText(
      "自定义译文字体",
    )) as HTMLInputElement;
    expect(reopenedInput.value).toBe("");
    expect(stored.font).toBe("monospace");
  });

  it("syncs #translation-font and hides #translation-custom-font when external storage resets font to undefined", async () => {
    stored.font = '"LXGW WenKai", serif';

    render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });

    const fontSelect = screen.getByLabelText("译文字体") as HTMLSelectElement;
    expect(fontSelect.value).toBe("__custom__");
    expect(screen.getByLabelText("自定义译文字体")).toBeTruthy();

    const listener = browserMock.storage.onChanged.addListener.mock
      .calls[0]?.[0] as
      | ((
          changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
          areaName: string,
        ) => void)
      | undefined;
    expect(listener).toBeTypeOf("function");

    const oldConfig = structuredClone(stored);
    const resetConfig = structuredClone(stored);
    delete resetConfig.font;
    stored = resetConfig;
    listener!(
      { config: { oldValue: oldConfig, newValue: resetConfig } },
      "local",
    );

    await waitFor(() => {
      expect(fontSelect.value).toBe("");
      expect(screen.queryByLabelText("自定义译文字体")).toBeNull();
    });
  });

  it("imports an Immersive Translate JSON glossary file in GlossaryPanel and deduplicates on re-import", async () => {
    stored.glossaries = [{ k: "Existing", v: "已有术语" }];

    render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });

    fireEvent.click(screen.getByRole("tab", { name: "术语表" }));
    const fileInput = screen.getByLabelText("导入术语表") as HTMLInputElement;

    const termsJson = JSON.stringify({
      version: 1,
      exportedAt: "2026-04-01T00:00:00.000Z",
      data: [
        {
          id: "g1",
          name: "AI",
          matches: ["https://docs.python.org/*"],
          active: true,
          glossaries: [
            { k: "LLM", v: "大语言模型" },
            { k: "RAG", v: "检索增强生成" },
          ],
        },
      ],
    });

    const makeFile = () => {
      const f = new File([termsJson], "immersive-terms.json", {
        type: "application/json",
      });
      Object.defineProperty(f, "text", {
        value: async () => termsJson,
      });
      return f;
    };

    fireEvent.change(fileInput, { target: { files: [makeFile()] } });

    await screen.findByText("已导入 2 条术语");
    await waitFor(() => {
      expect(stored.glossaries).toEqual([
        { k: "Existing", v: "已有术语" },
        { k: "LLM", v: "大语言模型", domain: "docs.python.org" },
        { k: "RAG", v: "检索增强生成", domain: "docs.python.org" },
      ]);
    });

    // Re-importing the same file reports all terms already exist without duplicating
    fireEvent.change(fileInput, { target: { files: [makeFile()] } });
    await screen.findByText("文件中的术语均已存在");
    expect(stored.glossaries).toHaveLength(3);
  });

  it("renders optional float-ball quick button toggles, persists them, and disables them when floatBall is off", async () => {
    render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });

    const floatBallToggle = screen.getByRole("checkbox", {
      name: "悬浮球",
    }) as HTMLInputElement;
    const menuButtonToggle = screen.getByRole("checkbox", {
      name: "悬浮球菜单按钮（···）",
    }) as HTMLInputElement;
    const upscaleButtonToggle = screen.getByRole("checkbox", {
      name: "漫画 2× 超分快捷按钮",
    }) as HTMLInputElement;

    expect(floatBallToggle.checked).toBe(true);
    expect(menuButtonToggle.checked).toBe(false);
    expect(menuButtonToggle.disabled).toBe(false);
    expect(upscaleButtonToggle.checked).toBe(false);
    expect(upscaleButtonToggle.disabled).toBe(false);

    fireEvent.click(menuButtonToggle);
    await waitFor(() => {
      expect(stored.floatBall.showMenuButton).toBe(true);
      expect(menuButtonToggle.checked).toBe(true);
    });

    fireEvent.click(upscaleButtonToggle);
    await waitFor(() => {
      expect(stored.floatBall.showUpscaleButton).toBe(true);
      expect(upscaleButtonToggle.checked).toBe(true);
    });

    fireEvent.click(floatBallToggle);
    await waitFor(() => {
      expect(stored.floatBall.enabled).toBe(false);
      expect(menuButtonToggle.disabled).toBe(true);
      expect(upscaleButtonToggle.disabled).toBe(true);
    });
  });

  it("keeps compact Toggle controls visible and unmatched by sr-only CSS rules across Options tabs", async () => {
    const optionsCss = readFileSync(
      resolve(process.cwd(), "src/ui/options/options.css"),
      "utf8",
    );
    expect(optionsCss).not.toMatch(
      /\.setting-row-control-compact\s+\.ui-toggle\s*>\s*span:first-child/,
    );
    expect(optionsCss).toMatch(
      /\.setting-row-control-compact\s+\.ui-toggle\s*>\s*\.ui-toggle-label/,
    );

    const srOnlySelectors = Array.from(
      optionsCss.matchAll(/([^{}]+)\{[^{}]*clip-path:\s*inset\(50%\)[^{}]*\}/g),
      (match) => match[1]!.trim(),
    );
    expect(srOnlySelectors.length).toBeGreaterThan(0);

    const { container } = render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });

    const assertCompactTogglesVisible = (): number => {
      const controls = container.querySelectorAll(
        ".setting-row-control-compact .ui-toggle-control",
      );
      for (const control of controls) {
        expect(control.querySelector('input[type="checkbox"]')).toBeTruthy();
        expect(control.querySelector(".ui-toggle-track")).toBeTruthy();
        for (const selector of srOnlySelectors) {
          expect(control.matches(selector)).toBe(false);
        }
      }
      return controls.length;
    };

    expect(assertCompactTogglesVisible()).toBeGreaterThanOrEqual(8);

    for (const tabName of ["漫画 / 图片", "视频字幕", "交互与工具", "缓存 / 导入导出"]) {
      fireEvent.click(screen.getByRole("tab", { name: tabName }));
      expect(assertCompactTogglesVisible()).toBeGreaterThan(0);
    }
  });

  it("falls back active service when disabling it in Services tab and resets all settings to defaults in Data tab", async () => {
    stored.service = "claude";
    stored.services.claude = {
      kind: "claude",
      enabled: true,
      apiKey: "sk-ant-secret",
    };
    stored.services["custom-relay-1"] = {
      kind: "openai-compatible",
      name: "Imported Relay",
      enabled: true,
      apiKey: "sk-relay",
    };
    stored.sidePanel = { ...stored.sidePanel, service: "claude" };
    stored.manga = { ...stored.manga, visionService: "claude" };
    stored.alwaysTranslateSites = ["example.com"];
    stored.glossaries = [{ k: "LLM", v: "大语言模型" }];

    render(<Options />);
    await screen.findByRole("heading", { name: "基本", level: 2 });

    // 1. Disabling active Claude service auto-falls back to enabled Google and clears sidePanel/manga refs
    fireEvent.click(screen.getByRole("tab", { name: "翻译服务" }));
    fireEvent.click(await screen.findByRole("button", { name: /Claude/ }));
    const claudeEnableToggle = (await screen.findByRole("checkbox", {
      name: /Claude/,
    })) as HTMLInputElement;
    expect(claudeEnableToggle.checked).toBe(true);
    fireEvent.click(claudeEnableToggle);
    await waitFor(() => {
      expect(stored.services.claude?.enabled).toBe(false);
      expect(stored.service).toBe("google");
      expect(stored.sidePanel.service).toBeUndefined();
      expect(stored.manga.visionService).toBe("");
    });

    // 2. Reset all settings in Data tab (cancel first, then confirm — including clearing stale invalid cacheMaxAge draft)
    fireEvent.click(screen.getByRole("tab", { name: "缓存 / 导入导出" }));
    const cacheMaxAgeInput = (await screen.findByLabelText(
      "缓存保留天数",
    )) as HTMLInputElement;
    fireEvent.focus(cacheMaxAgeInput);
    fireEvent.input(cacheMaxAgeInput, { target: { value: "0" } });
    fireEvent.blur(cacheMaxAgeInput);
    expect(cacheMaxAgeInput.value).toBe("0");

    const resetBtn = await screen.findByRole("button", { name: "恢复默认设置" });

    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    fireEvent.click(resetBtn);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(stored.services["custom-relay-1"]).toBeDefined();
    expect(stored.alwaysTranslateSites).toEqual(["example.com"]);

    confirmSpy.mockReturnValueOnce(true);
    fireEvent.click(resetBtn);
    await screen.findByText("已恢复所有默认设置");
    expect(stored.service).toBe("google");
    expect(stored.services["custom-relay-1"]).toBeUndefined();
    expect(stored.services.claude?.apiKey).toBeUndefined();
    expect(stored.services.claude?.enabled).toBe(false);
    expect(stored.alwaysTranslateSites).toEqual([]);
    expect(stored.glossaries).toEqual([]);
    expect(cacheMaxAgeInput.value).toBe(String(DEFAULT_CONFIG.cache.maxAgeDays));
    expect(stored.services.google).not.toBe(DEFAULT_CONFIG.services.google);
  });
});
