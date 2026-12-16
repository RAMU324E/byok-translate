import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const browserMock = vi.hoisted(() => ({
  runtime: {
    openOptionsPage: vi.fn(),
    sendMessage: vi.fn(),
    getURL: vi.fn((path: string) => `chrome-extension://test/${path}`),
  },
  tabs: {
    query: vi.fn(),
    sendMessage: vi.fn(),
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
import { Popup } from "../../src/ui/popup/index";
import type { Config } from "../../src/shared/types";

let stored: Config;

beforeEach(() => {
  stored = structuredClone(DEFAULT_CONFIG);
  browserMock.runtime.openOptionsPage.mockReset();
  browserMock.runtime.sendMessage
    .mockReset()
    .mockImplementation(async (message: { type?: string }) => {
      if (message.type === "getCacheStats") return { count: 4 };
      if (message.type === "clearCache") return { cleared: 4 };
      if (message.type === "byok_purge_manga_cache")
        return { ok: true, removed: 0 };
      return undefined;
    });
  browserMock.runtime.getURL.mockClear();
  browserMock.tabs.query.mockReset();
  browserMock.tabs.sendMessage.mockReset();
  browserMock.tabs.create.mockReset().mockResolvedValue(undefined);
  browserMock.storage.local.get.mockReset();
  browserMock.storage.local.set.mockReset();
  browserMock.storage.onChanged.addListener.mockReset();
  browserMock.storage.onChanged.removeListener.mockReset();
  browserMock.commands.getAll.mockReset().mockResolvedValue([]);

  browserMock.tabs.query.mockResolvedValue([
    { id: 42, url: "https://example.com/article" },
  ]);
  browserMock.tabs.sendMessage.mockResolvedValue(undefined);
  browserMock.storage.local.get.mockImplementation(async () => ({
    config: stored,
  }));
  browserMock.storage.local.set.mockImplementation(async (value) => {
    stored = value.config;
  });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "close").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Popup", () => {
  it("renders controls, sends the tab toggle, and persists selections", async () => {
    stored.services["openai-compatible"] = {
      kind: "openai-compatible",
      enabled: true,
      apiKey: "sk-test",
    };
    render(<Popup />);

    const toggle = await screen.findByRole("button", { name: "翻译" });
    expect(document.title).toBe("译 BYOK");
    expect(document.documentElement.lang).toBe("zh-CN");
    await screen.findByText("example.com");
    expect((screen.getByLabelText("翻译服务") as HTMLSelectElement).value).toBe(
      "google",
    );
    expect(stored.services.google).toMatchObject({
      kind: "google",
      enabled: true,
    });
    expect(stored.services.google?.apiKey).toBeUndefined();
    fireEvent.click(toggle);

    await waitFor(() =>
      expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(42, {
        type: "toggleTranslate",
        tabId: 42,
      }),
    );
    expect(screen.getByRole("button", { name: "显示原文" })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("翻译服务"), {
      target: { value: "openai-compatible" },
    });
    await waitFor(() => expect(stored.service).toBe("openai-compatible"));

    fireEvent.change(screen.getByLabelText("目标语言"), {
      target: { value: "ja" },
    });
    await waitFor(() => expect(stored.targetLanguage).toBe("ja"));
  });

  it("writes mutually exclusive rules for the current hostname", async () => {
    stored.neverTranslateSites = ["example.com"];
    render(<Popup />);

    const always = await screen.findByRole("checkbox", {
      name: "总是翻译",
    });
    fireEvent.click(always);

    await waitFor(() => {
      expect(stored.alwaysTranslateSites).toEqual(["example.com"]);
      expect(stored.neverTranslateSites).toEqual([]);
    });
  });

  it("dispatches every more-menu action, closes menu after actions, and confirms cache clearing inline", async () => {
    render(<Popup />);
    await screen.findByRole("button", { name: "翻译" });
    const moreBtn = screen.getByRole("button", { name: "更多" });

    // Inline two-step confirm without window.confirm()
    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "清除缓存" }));
    await screen.findByText("确认清除 4 条缓存吗？");
    expect(window.confirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await screen.findByText("已清除 4 条缓存");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "getCacheStats",
    });
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "clearCache",
    });

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "设置" }));
    expect(browserMock.runtime.openOptionsPage).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "快捷键" }));
    expect(browserMock.tabs.create).toHaveBeenCalledWith({
      url: "chrome://extensions/shortcuts",
    });
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "反馈" }));
    expect(browserMock.tabs.create).toHaveBeenCalledWith({
      url: "https://github.com/RAMU324E/byok-translate/issues",
    });

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "翻译本地 PDF" }));
    expect(browserMock.tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://test/src/pdf/index.html",
    });

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "翻译字幕文件" }));
    expect(browserMock.tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://test/src/subtitle-file/index.html",
    });

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "打开侧边栏" }));
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "openSidePanel",
      tabId: 42,
    });

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "导出/导入配置" }));
    expect(browserMock.tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://test/options.html#data",
    });

    // Outside click and Escape close the menu
    fireEvent.click(moreBtn);
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(moreBtn);
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("does not clear the cache when inline confirmation is cancelled", async () => {
    render(<Popup />);
    await screen.findByRole("button", { name: "翻译" });
    fireEvent.click(screen.getByRole("button", { name: "更多" }));

    fireEvent.click(screen.getByRole("menuitem", { name: "清除缓存" }));
    await screen.findByText("确认清除 4 条缓存吗？");
    fireEvent.click(screen.getByRole("button", { name: "取消" }));

    expect(window.confirm).not.toHaveBeenCalled();
    expect(browserMock.runtime.sendMessage).not.toHaveBeenCalledWith({
      type: "clearCache",
    });
  });

  it("excludes legacy chatgpt OAuth from service selector", async () => {
    render(<Popup />);

    const select = (await screen.findByLabelText(
      "翻译服务",
    )) as HTMLSelectElement;
    expect(
      Array.from(select.options).map((option) => option.value),
    ).not.toContain("chatgpt");
  });

  it("syncs initial translated state from active tab getPageState", async () => {
    browserMock.tabs.sendMessage.mockImplementation(
      async (_tabId: number, message: { type?: string }) => {
        if (message.type === "getPageState") {
          return { translated: true };
        }
        return undefined;
      },
    );
    render(<Popup />);

    await screen.findByRole("button", { name: "显示原文" });
    expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(42, {
      type: "getPageState",
    });
  });

  it("hides disabled services even with credentials, guards enabled keyless services, and clears 30m cache", async () => {
    stored.sidePanel = { ...stored.sidePanel, enabled: false };
    stored.services["openai-compatible"] = {
      kind: "openai-compatible",
      enabled: true,
    };
    stored.services.claude = {
      kind: "claude",
      enabled: true,
      apiKey: "sk-ant-valid",
    };
    stored.services.gemini = {
      kind: "gemini",
      enabled: false,
      apiKey: "AIza-disabled-key",
    };
    stored.services["custom-imported-1"] = {
      kind: "openai-compatible",
      name: "Imported Disabled Relay",
      enabled: false,
      apiKey: "sk-imported",
      baseUrl: "https://relay.example.com/v1",
    };
    stored.services.baidu = {
      kind: "baidu",
      enabled: true,
      appId: "baidu-app",
      secret: "baidu-secret",
    };
    stored.services.deeplx = {
      kind: "deeplx",
      enabled: true,
      baseUrl: "https://deeplx.example.com/translate",
    };
    browserMock.runtime.sendMessage.mockImplementation(
      async (message: { type?: string; maxAgeMs?: number }) => {
        if (message.type === "clearCache") return { cleared: 2 };
        if (message.type === "byok_purge_manga_cache")
          return { ok: true, removed: 1 };
        return undefined;
      },
    );

    render(<Popup />);
    await screen.findByRole("button", { name: "翻译" });
    expect(screen.queryByRole("button", { name: "文本" })).toBeNull();

    const serviceSelect = screen.getByLabelText("翻译服务") as HTMLSelectElement;
    const optionValues = Array.from(serviceSelect.options).map((o) => o.value);
    expect(optionValues).toContain("google");
    expect(optionValues).not.toContain("bing");
    expect(optionValues).toContain("openai-compatible");
    expect(optionValues).toContain("claude");
    expect(optionValues).not.toContain("gemini");
    expect(optionValues).not.toContain("custom-imported-1");

    fireEvent.change(serviceSelect, {
      target: { value: "openai-compatible" },
    });
    await screen.findByText("需先在设置中填写 API Key");
    expect(stored.service).toBe("google");
    expect(serviceSelect.value).toBe("google");

    fireEvent.change(screen.getByLabelText("翻译服务"), {
      target: { value: "baidu" },
    });
    await waitFor(() => {
      expect(stored.service).toBe("baidu");
    });

    fireEvent.change(screen.getByLabelText("翻译服务"), {
      target: { value: "deeplx" },
    });
    await waitFor(() => {
      expect(stored.service).toBe("deeplx");
    });

    fireEvent.change(screen.getByLabelText("翻译服务"), {
      target: { value: "claude" },
    });
    await waitFor(() => {
      expect(stored.service).toBe("claude");
      expect(stored.services.claude?.enabled).toBe(true);
    });

    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    expect(screen.queryByRole("menuitem", { name: "打开侧边栏" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "清30分缓存" }));
    await screen.findByText("已清近30分缓存（网页 2 条，漫画 1 页）");
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "clearCache",
      maxAgeMs: 30 * 60 * 1000,
    });
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "byok_purge_manga_cache",
      maxAgeMs: 30 * 60 * 1000,
    });
  });

  it.each([
    { web: { cleared: 0 }, manga: { ok: false }, expected: "漫画缓存清除失败，网页已清除 0 条" },
    { web: undefined, manga: { ok: true, removed: 2 }, expected: "网页缓存清除失败，漫画已清除 2 页" },
    { web: { cleared: 3 }, manga: { ok: true }, expected: "漫画缓存清除失败，网页已清除 3 条" },
    { web: undefined, manga: { ok: false }, expected: "清除近期缓存失败" },
  ])("reports 30m cache failures accurately: $expected", async ({ web, manga, expected }) => {
    browserMock.runtime.sendMessage.mockImplementation(async ({ type }) => {
      if (type === "byok_purge_manga_cache") return manga;
      if (type === "clearCache") {
        if (!web) throw new Error("No response");
        return web;
      }
    });
    render(<Popup />);
    fireEvent.click(await screen.findByRole("button", { name: "清30分缓存" }));
    const result = await screen.findByRole("alert");
    expect(result.textContent).toBe(expected);
  });

  it("reports an empty 30m cache only when both clears return zero", async () => {
    browserMock.runtime.sendMessage.mockImplementation(async ({ type }) => {
      if (type === "clearCache") return { cleared: 0 };
      if (type === "byok_purge_manga_cache") return { ok: true, removed: 0 };
    });
    render(<Popup />);
    fireEvent.click(await screen.findByRole("button", { name: "清30分缓存" }));
    const result = await screen.findByRole("status");
    expect(result.textContent).toBe("近30分钟无翻译缓存");
  });

  it("renders top quick Text button to open the side panel and falls back to windowId when tabId is unavailable", async () => {
    render(<Popup />);

    const textBtn = await screen.findByRole("button", { name: "文本" });
    expect(textBtn.getAttribute("title")).toBe(
      "打开侧边栏文本快译与 AI 追问",
    );
    fireEvent.click(textBtn);

    await waitFor(() =>
      expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
        type: "openSidePanel",
        tabId: 42,
      }),
    );
    expect(window.close).toHaveBeenCalledOnce();

    cleanup();
    browserMock.tabs.query.mockResolvedValue([{}]);
    const sidePanelOpen = vi.fn().mockResolvedValue(undefined);
    const getCurrentWindow = vi.fn().mockResolvedValue({ id: 7 });
    (globalThis as Record<string, unknown>).chrome = {
      sidePanel: { open: sidePanelOpen },
      windows: { getCurrent: getCurrentWindow },
    };

    try {
      render(<Popup />);
      const fallbackBtn = await screen.findByRole("button", { name: "文本" });
      fireEvent.click(fallbackBtn);
      await waitFor(() =>
        expect(sidePanelOpen).toHaveBeenCalledWith({ windowId: 7 }),
      );
    } finally {
      delete (globalThis as Record<string, unknown>).chrome;
    }
  });

  it("renders 100% English labels when uiLanguage is en", async () => {
    stored.uiLanguage = "en";
    render(<Popup />);

    await screen.findByRole("button", { name: "Translate" });
    expect(document.title).toBe("BYOK Translate");
    expect(document.documentElement.lang).toBe("en");
    expect(screen.getByRole("button", { name: "Manga" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Text" })).toBeTruthy();
    expect(screen.getByLabelText("Style preset")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear 30m cache" })).toBeTruthy();
  });

  it("reads live shortcuts from browser.commands, guards disabled manga, and passes sourceTabId on fallback", async () => {
    stored.manga = { ...stored.manga, enabled: false };
    browserMock.commands.getAll.mockResolvedValue([
      { name: "toggleTranslatePage", description: "Toggle", shortcut: "Ctrl+Shift+Y" },
    ]);
    browserMock.runtime.sendMessage.mockImplementation(
      async (message: { type?: string }) => {
        if (message.type === "openSidePanel") return { opened: false };
        return undefined;
      },
    );

    render(<Popup />);
    await screen.findByText("快捷键：Ctrl+Shift+Y");

    fireEvent.click(screen.getByRole("button", { name: "漫画" }));
    const alert = await screen.findByRole("alert");
    expect(alert.className).toContain("ui-status-error");
    expect(browserMock.tabs.sendMessage).not.toHaveBeenCalledWith(42, {
      type: "byok_manga_toggle_chapter",
    });

    fireEvent.click(screen.getByRole("button", { name: "文本" }));
    await waitFor(() =>
      expect(browserMock.tabs.create).toHaveBeenCalledWith({
        url: "chrome-extension://test/src/ui/sidepanel/index.html?sourceTabId=42",
      }),
    );
  });

  it("closes more-menu on pick-image even when activeTab.id is unavailable", async () => {
    browserMock.tabs.query.mockResolvedValue([{}]);
    render(<Popup />);
    await screen.findByRole("button", { name: "翻译" });

    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "点选翻译图片" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("renders long more-menu items with popup-more-item wrapping rules and dispatches studio/epub entries", async () => {
    render(<Popup />);
    await screen.findByRole("button", { name: "翻译" });
    const moreBtn = screen.getByRole("button", { name: "更多" });

    fireEvent.click(moreBtn);
    const items = screen.getAllByRole("menuitem");
    expect(items.length).toBeGreaterThanOrEqual(10);
    for (const item of items) {
      expect(item.classList.contains("popup-more-item")).toBe(true);
    }

    fireEvent.click(
      screen.getByRole("menuitem", { name: "本地漫画 / 扫描 PDF 工作台" }),
    );
    expect(browserMock.tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://test/src/manga-studio/index.html",
    });
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "翻译本地 EPUB" }));
    expect(browserMock.tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://test/src/epub/index.html",
    });

    const css = readFileSync(
      resolve(__dirname, "../../src/ui/popup/popup.css"),
      "utf8",
    );
    const coarseIdx = css.indexOf("@media (pointer: coarse)");
    expect(coarseIdx).toBeGreaterThan(-1);
    const baseCss = css.slice(0, coarseIdx);
    const coarseCss = css.slice(coarseIdx);

    const baseItemBlock = baseCss.match(
      /\.popup-more-menu\s*>\s*\.popup-more-item\s*\{([^}]*)\}/,
    )?.[1];
    expect(baseItemBlock).toBeTruthy();
    expect(baseItemBlock).toMatch(/flex-shrink:\s*0\s*;/);
    expect(baseItemBlock).toMatch(/height:\s*auto\s*;/);
    expect(baseItemBlock).toMatch(/white-space:\s*normal\s*;/);
    expect(baseItemBlock).toMatch(/line-height:\s*1\.38\s*;/);

    const coarseItemBlock = coarseCss.match(
      /\.popup-more-menu\s*>\s*\.popup-more-item\s*\{([^}]*)\}/,
    )?.[1];
    expect(coarseItemBlock).toBeTruthy();
    expect(coarseItemBlock).toMatch(/min-height:\s*40px\s*;/);
    expect(coarseItemBlock).toMatch(/padding:\s*9px\s+12px\s*;/);
    expect(coarseItemBlock).toMatch(/line-height:\s*1\.4\s*;/);
  });

  it("toggles floating ball visibility, persists floatBall.enabled, restores page float ball on re-enable, and stays visible on restricted pages", async () => {
    render(<Popup />);

    const floatBallToggle = (await screen.findByRole("checkbox", {
      name: "显示悬浮球",
    })) as HTMLInputElement;
    expect(floatBallToggle.checked).toBe(true);

    fireEvent.click(floatBallToggle);
    await waitFor(() => expect(stored.floatBall.enabled).toBe(false));
    expect(browserMock.tabs.sendMessage).not.toHaveBeenCalledWith(42, {
      type: "byok_float_ball_restore_page",
    });

    fireEvent.click(floatBallToggle);
    await waitFor(() => expect(stored.floatBall.enabled).toBe(true));
    await waitFor(() =>
      expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(42, {
        type: "byok_float_ball_restore_page",
      }),
    );

    cleanup();
    browserMock.tabs.query.mockResolvedValue([
      { id: 99, url: "chrome://extensions" },
    ]);
    render(<Popup />);
    await screen.findByText("当前页面不能设置站点规则");
    expect(
      screen.getByRole("checkbox", { name: "显示悬浮球" }),
    ).toBeTruthy();
  });

  it("does not render contextual manga controls on normal pages or when manga state query fails", async () => {
    browserMock.tabs.sendMessage.mockImplementation(
      async (_tabId: number, message: { type?: string }) => {
        if (message.type === "byok_manga_get_state") {
          return {
            isMangaPage: false,
            chapterActive: false,
            chapterDone: 0,
            chapterTotal: 0,
            exportCount: 0,
            activeUpscaleModel: "off",
            standaloneUpscaleActive: false,
            upscaleDone: 0,
            upscaleTotal: 0,
            upscaleBusy: false,
          };
        }
        return undefined;
      },
    );

    render(<Popup />);
    await screen.findByRole("button", { name: "翻译" });
    await waitFor(() =>
      expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(42, {
        type: "byok_manga_get_state",
      }),
    );
    expect(screen.queryByRole("group", { name: "漫画 2× 超分" })).toBeNull();
    expect(screen.queryByRole("button", { name: "点选单图" })).toBeNull();

    cleanup();
    browserMock.tabs.sendMessage.mockImplementation(
      async (_tabId: number, message: { type?: string }) => {
        if (message.type === "byok_manga_get_state") {
          throw new Error("Receiving end does not exist");
        }
        return undefined;
      },
    );

    render(<Popup />);
    await screen.findByRole("button", { name: "翻译" });
    expect(screen.queryByRole("group", { name: "漫画 2× 超分" })).toBeNull();
    expect(screen.queryByRole("button", { name: "点选单图" })).toBeNull();
  });

  it("renders contextual manga upscale, live progress polling, pick-image, export, and active manga button state on manga pages", async () => {
    let mangaStateResponse = {
      isMangaPage: true,
      chapterActive: false,
      chapterDone: 0,
      chapterTotal: 0,
      exportCount: 5,
      activeUpscaleModel: "off",
      standaloneUpscaleActive: false,
      upscaleDone: 0,
      upscaleTotal: 0,
      upscaleBusy: false,
    };

    browserMock.tabs.sendMessage.mockImplementation(
      async (
        _tabId: number,
        message: { type?: string; model?: string; format?: string },
      ) => {
        if (message.type === "byok_manga_get_state") {
          return { ...mangaStateResponse };
        }
        if (message.type === "byok_manga_set_upscale") {
          mangaStateResponse = {
            ...mangaStateResponse,
            activeUpscaleModel: message.model ?? "off",
            standaloneUpscaleActive: message.model !== "off",
            upscaleDone: 2,
            upscaleTotal: 8,
            upscaleBusy: true,
          };
          // Next poll settles at 8/8 complete
          setTimeout(() => {
            mangaStateResponse = {
              ...mangaStateResponse,
              upscaleDone: 8,
              upscaleTotal: 8,
              upscaleBusy: false,
            };
          }, 150);
          return { ok: true, state: { ...mangaStateResponse } };
        }
        if (message.type === "byok_manga_toggle_chapter") {
          mangaStateResponse = {
            ...mangaStateResponse,
            chapterActive: true,
            chapterDone: 6,
            chapterTotal: 6,
          };
          return { ok: true, state: { ...mangaStateResponse } };
        }
        if (message.type === "byok_manga_export") {
          return { ok: true };
        }
        return undefined;
      },
    );

    render(<Popup />);
    await screen.findByRole("group", { name: "漫画 2× 超分" });

    expect(
      screen.getByRole("button", { name: "关" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(screen.getByRole("button", { name: "点选单图" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "导出 PDF (5)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "导出 ZIP (5)" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "去噪" }));
    await waitFor(() =>
      expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(42, {
        type: "byok_manga_set_upscale",
        model: "waifu2x-upconv7",
      }),
    );
    await screen.findByText("漫画 2× 超分 · 2/8");
    await screen.findByText("漫画 2× 超分 · 已超分 8 页", undefined, {
      timeout: 2000,
    });

    fireEvent.click(screen.getByRole("button", { name: "导出 PDF (5)" }));
    await waitFor(() =>
      expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(42, {
        type: "byok_manga_export",
        format: "pdf",
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "漫画" }));
    const restoreBtn = await screen.findByRole("button", { name: "还原漫画" });
    expect(restoreBtn.getAttribute("aria-pressed")).toBe("true");
    expect(restoreBtn.className).toContain("popup-manga-active");
  });

  it("reverts optimistic upscale highlight when byok_manga_set_upscale returns started:false state or undefined", async () => {
    const initialState = {
      isMangaPage: true,
      chapterActive: false,
      chapterDone: 0,
      chapterTotal: 0,
      exportCount: 0,
      activeUpscaleModel: "off",
      standaloneUpscaleActive: false,
      upscaleDone: 0,
      upscaleTotal: 0,
      upscaleBusy: false,
    };

    let mode: "started-false" | "undefined" = "started-false";
    browserMock.tabs.sendMessage.mockImplementation(
      async (_tabId: number, message: { type?: string }) => {
        if (message.type === "byok_manga_get_state") {
          return { ...initialState };
        }
        if (message.type === "byok_manga_set_upscale") {
          if (mode === "started-false") {
            return { ok: true, started: false, state: { ...initialState } };
          }
          return undefined;
        }
        return undefined;
      },
    );

    render(<Popup />);
    await screen.findByRole("group", { name: "漫画 2× 超分" });

    // Case 1: { ok: true, started: false, state } reverts highlight to "off"
    fireEvent.click(screen.getByRole("button", { name: "去噪" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "关" }).getAttribute("aria-pressed"),
      ).toBe("true"),
    );
    expect(
      screen.getByRole("button", { name: "去噪" }).getAttribute("aria-pressed"),
    ).toBe("false");

    // Case 2: undefined response reverts optimistic highlight and stops busy polling
    mode = "undefined";
    fireEvent.click(screen.getByRole("button", { name: "彩漫" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "关" }).getAttribute("aria-pressed"),
      ).toBe("true"),
    );
    expect(
      screen.getByRole("button", { name: "彩漫" }).getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("ignores stale in-flight 600ms poll responses that resolve after a fresh upscale tier click", async () => {
    let pollCallCount = 0;
    let resolveStalePoll: ((value: unknown) => void) | undefined;

    browserMock.tabs.sendMessage.mockImplementation(
      async (_tabId: number, message: { type?: string; model?: string }) => {
        if (message.type === "byok_manga_get_state") {
          pollCallCount += 1;
          if (pollCallCount === 1) {
            return {
              isMangaPage: true,
              chapterActive: false,
              chapterDone: 0,
              chapterTotal: 0,
              exportCount: 0,
              activeUpscaleModel: "artcnn-c4f32",
              standaloneUpscaleActive: true,
              upscaleDone: 1,
              upscaleTotal: 8,
              upscaleBusy: true,
            };
          }
          if (pollCallCount === 2) {
            // In-flight 600ms poll that will resolve AFTER the user switches tier
            return await new Promise((resolve) => {
              resolveStalePoll = resolve;
            });
          }
          return {
            isMangaPage: true,
            chapterActive: false,
            chapterDone: 0,
            chapterTotal: 0,
            exportCount: 0,
            activeUpscaleModel: "span-ludvae",
            standaloneUpscaleActive: true,
            upscaleDone: 3,
            upscaleTotal: 8,
            upscaleBusy: true,
          };
        }
        if (message.type === "byok_manga_set_upscale") {
          return {
            ok: true,
            state: {
              isMangaPage: true,
              chapterActive: false,
              chapterDone: 0,
              chapterTotal: 0,
              exportCount: 0,
              activeUpscaleModel: message.model ?? "span-ludvae",
              standaloneUpscaleActive: true,
              upscaleDone: 3,
              upscaleTotal: 8,
              upscaleBusy: true,
            },
          };
        }
        return undefined;
      },
    );

    render(<Popup />);
    await screen.findByText("漫画 2× 超分 · 1/8");

    // Wait for the 600ms poll to go in-flight
    await waitFor(() => expect(resolveStalePoll).toBeDefined(), {
      timeout: 1500,
    });

    // User clicks a new tier while the poll is still in-flight (shouldPollManga stays true!)
    fireEvent.click(screen.getByRole("button", { name: "彩漫" }));
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "彩漫" })
          .getAttribute("aria-pressed"),
      ).toBe("true"),
    );

    // Now the stale poll resolves with the old "artcnn-c4f32" tier
    resolveStalePoll!({
      isMangaPage: true,
      chapterActive: false,
      chapterDone: 0,
      chapterTotal: 0,
      exportCount: 0,
      activeUpscaleModel: "artcnn-c4f32",
      standaloneUpscaleActive: true,
      upscaleDone: 2,
      upscaleTotal: 8,
      upscaleBusy: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 40));

    // Fresh tier selection must NOT be overwritten by the stale poll
    expect(
      screen.getByRole("button", { name: "彩漫" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen.getByRole("button", { name: "轻量" }).getAttribute("aria-pressed"),
    ).toBe("false");
    expect(screen.getByText("漫画 2× 超分 · 3/8")).toBeTruthy();
  });

  it("restores chapter back to inactive without displaying mangaTriggered status when clicking 还原漫画", async () => {
    let chapterActive = true;
    browserMock.tabs.sendMessage.mockImplementation(
      async (_tabId: number, message: { type?: string }) => {
        if (message.type === "byok_manga_get_state") {
          return {
            isMangaPage: true,
            chapterActive,
            chapterDone: chapterActive ? 6 : 0,
            chapterTotal: chapterActive ? 6 : 0,
            exportCount: chapterActive ? 6 : 0,
            activeUpscaleModel: "off",
            standaloneUpscaleActive: false,
            upscaleDone: 0,
            upscaleTotal: 0,
            upscaleBusy: false,
          };
        }
        if (message.type === "byok_manga_toggle_chapter") {
          chapterActive = !chapterActive;
          return {
            ok: true,
            state: {
              isMangaPage: true,
              chapterActive,
              chapterDone: chapterActive ? 6 : 0,
              chapterTotal: chapterActive ? 6 : 0,
              exportCount: chapterActive ? 6 : 0,
              activeUpscaleModel: "off",
              standaloneUpscaleActive: false,
              upscaleDone: 0,
              upscaleTotal: 0,
              upscaleBusy: false,
            },
          };
        }
        return undefined;
      },
    );

    render(<Popup />);
    const restoreBtn = await screen.findByRole("button", { name: "还原漫画" });
    expect(restoreBtn.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(restoreBtn);
    const mangaBtn = await screen.findByRole("button", { name: "漫画" });
    expect(mangaBtn.getAttribute("aria-pressed")).toBeNull();
    expect(screen.queryByText("已触发当前页漫画翻译")).toBeNull();
  });

  it.each([
    {
      label: "web succeeds, manga returns ok:false",
      web: { cleared: 4 } as { cleared: number } | Error,
      manga: { ok: false } as { ok?: boolean; removed?: number } | Error,
      expected: "漫画缓存清除失败，网页已清除 4 条",
    },
    {
      label: "web rejects, manga succeeds",
      web: new Error("web clear failed") as { cleared: number } | Error,
      manga: { ok: true, removed: 2 } as { ok?: boolean; removed?: number } | Error,
      expected: "网页缓存清除失败，漫画已清除 2 页",
    },
    {
      label: "both fail",
      web: new Error("web clear failed") as { cleared: number } | Error,
      manga: { ok: false } as { ok?: boolean; removed?: number } | Error,
      expected: "无法清空缓存",
    },
  ])("reports full cache clear partial and total failures accurately ($label)", async ({ web, manga, expected }) => {
    browserMock.runtime.sendMessage.mockImplementation(async ({ type }) => {
      if (type === "getCacheStats") return { count: 4 };
      if (type === "clearCache") {
        if (web instanceof Error) throw web;
        return web;
      }
      if (type === "byok_purge_manga_cache") {
        if (manga instanceof Error) throw manga;
        return manga;
      }
      return undefined;
    });

    render(<Popup />);
    await screen.findByRole("button", { name: "翻译" });
    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "清除缓存" }));
    await screen.findByText("确认清除 4 条缓存吗？");
    fireEvent.click(screen.getByRole("button", { name: "确认" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(expected);
  });

  it("displays upscaleSucceeded (including 0) rather than upscaleDone when standalone upscale finishes", async () => {
    browserMock.tabs.sendMessage.mockImplementation(
      async (_tabId: number, message: { type?: string }) => {
        if (message.type === "byok_manga_get_state") {
          return {
            isMangaPage: true,
            chapterActive: false,
            chapterDone: 0,
            chapterTotal: 0,
            exportCount: 0,
            activeUpscaleModel: "waifu2x-upconv7",
            standaloneUpscaleActive: true,
            upscaleDone: 8,
            upscaleSucceeded: 0,
            upscaleTotal: 8,
            upscaleBusy: false,
          };
        }
        return undefined;
      },
    );

    render(<Popup />);
    expect(await screen.findByText(/已超分\s*0\s*页/)).not.toBeNull();
    expect(screen.queryByText(/已超分\s*8\s*页/)).toBeNull();
  });

  it("opens Firefox native sidebarAction synchronously when available", async () => {
    const sidebarOpen = vi.fn(async () => undefined);
    (browserMock as Record<string, unknown>).sidebarAction = { open: sidebarOpen };
    try {
      render(<Popup />);
      const textBtn = await screen.findByRole("button", { name: "文本" });
      fireEvent.click(textBtn);
      await vi.waitFor(() => {
        expect(sidebarOpen).toHaveBeenCalledTimes(1);
      });
      expect(browserMock.tabs.create).not.toHaveBeenCalled();
    } finally {
      delete (browserMock as Record<string, unknown>).sidebarAction;
    }
  });
});
