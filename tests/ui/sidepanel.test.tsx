import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const browserMock = vi.hoisted(() => {
  const messageListeners = new Set<(message: unknown) => void>();
  const activatedListeners = new Set<
    (info: { tabId: number; windowId?: number }) => void
  >();
  const updatedListeners = new Set<
    (
      tabId: number,
      changeInfo: { status?: string; url?: string; title?: string },
      tab: { id?: number; title?: string; url?: string },
    ) => void
  >();
  return {
    messageListeners,
    activatedListeners,
    updatedListeners,
    runtime: {
      openOptionsPage: vi.fn(),
      onMessage: {
        addListener: vi.fn((listener: (message: unknown) => void) =>
          messageListeners.add(listener),
        ),
        removeListener: vi.fn((listener: (message: unknown) => void) =>
          messageListeners.delete(listener),
        ),
      },
    },
    tabs: {
      query: vi.fn(),
      get: vi.fn(),
      getCurrent: vi.fn(),
      sendMessage: vi.fn(),
      onActivated: {
        addListener: vi.fn(
          (listener: (info: { tabId: number; windowId?: number }) => void) =>
            activatedListeners.add(listener),
        ),
        removeListener: vi.fn(
          (listener: (info: { tabId: number; windowId?: number }) => void) =>
            activatedListeners.delete(listener),
        ),
      },
      onUpdated: {
        addListener: vi.fn(
          (
            listener: (
              tabId: number,
              changeInfo: { status?: string; url?: string; title?: string },
              tab: { id?: number; title?: string; url?: string },
            ) => void,
          ) => updatedListeners.add(listener),
        ),
        removeListener: vi.fn(
          (
            listener: (
              tabId: number,
              changeInfo: { status?: string; url?: string; title?: string },
              tab: { id?: number; title?: string; url?: string },
            ) => void,
          ) => updatedListeners.delete(listener),
        ),
      },
    },
    storage: {
      local: { get: vi.fn(), set: vi.fn() },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  };
});

vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import { DEFAULT_CONFIG } from "../../src/shared/config";
import type { AssistantClient } from "../../src/shared/k-assistant";
import { withKDefaults } from "../../src/shared/k-types";
import { SidePanel } from "../../src/ui/sidepanel/index";

let storage: Record<string, unknown>;
let writeTextMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  storage = { config: withKDefaults(DEFAULT_CONFIG), kSidePanelHistory: [] };
  browserMock.messageListeners.clear();
  browserMock.activatedListeners.clear();
  browserMock.updatedListeners.clear();
  browserMock.runtime.openOptionsPage.mockReset();
  browserMock.tabs.getCurrent.mockReset().mockResolvedValue(undefined);
  browserMock.tabs.query
    .mockReset()
    .mockResolvedValue([
      { id: 8, windowId: 1, title: "Article", url: "https://example.com/article" },
    ]);
  browserMock.tabs.get
    .mockReset()
    .mockResolvedValue({
      id: 8,
      title: "Article",
      url: "https://example.com/article",
    });
  browserMock.tabs.sendMessage
    .mockReset()
    .mockImplementation(async (_id, message) => {
      if (message.type === "getSelectionText") {
        return { text: "selected sentence" };
      }
      return undefined;
    });
  browserMock.storage.local.get.mockReset().mockImplementation(async (key) => ({
    [key]: storage[key],
  }));
  browserMock.storage.local.set
    .mockReset()
    .mockImplementation(async (value) => {
      Object.assign(storage, value);
    });
  browserMock.storage.onChanged.addListener.mockReset();
  browserMock.storage.onChanged.removeListener.mockReset();

  writeTextMock = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: writeTextMock },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("SidePanel", () => {
  it.each(["source", "language"] as const)("keeps an old stream in history without overwriting a changed %s", async (change) => {
    let finish!: () => void;
    const assistant: AssistantClient = {
      complete: vi.fn(),
      supportsStreaming: async () => true,
      stream: async (_request, onPartial) => {
        onPartial("今天");
        await new Promise<void>((resolve) => { finish = resolve; });
        onPartial("今天晴天");
        return "今天晴天";
      },
    };
    const { container } = render(<SidePanel assistant={assistant} />);
    const source = await screen.findByLabelText("输入要翻译的文字");
    fireEvent.input(source, { target: { value: "Sunny today" } });
    fireEvent.keyDown(source, { key: "Enter", ctrlKey: true });
    await screen.findByText("今天");
    if (change === "source") {
      fireEvent.input(source, { target: { value: "Rain tomorrow" } });
    } else {
      fireEvent.change(container.querySelector("#side-language")!, { target: { value: "ja" } });
    }
    await waitFor(() => expect(container.querySelector(".side-output")).toBeNull());
    finish();
    await waitFor(() => expect(storage.kSidePanelHistory).toEqual([
      expect.objectContaining({ source: "Sunny today", translation: "今天晴天", to: DEFAULT_CONFIG.targetLanguage }),
    ]));
    expect(container.querySelector(".side-output")).toBeNull();
  });

  it("renders 2 tabs only, translates via Ctrl+Enter, copies output with feedback, and clears history", async () => {
    const assistant: AssistantClient = {
      complete: vi.fn().mockResolvedValue("fallback"),
      supportsStreaming: vi.fn().mockResolvedValue(true),
      stream: vi.fn().mockImplementation(async (request, onPartial) => {
        const response =
          request.kind === "translate" ? "你好，世界" : "解释结果";
        onPartial(response.slice(0, 2));
        onPartial(response);
        return response;
      }),
    };
    const { container } = render(<SidePanel assistant={assistant} />);

    const source = await screen.findByLabelText("输入要翻译的文字");
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "文本快译",
      "AI 追问",
    ]);
    expect(screen.queryByRole("tab", { name: "页面" })).toBeNull();

    // Settings icon opens options page
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    expect(browserMock.runtime.openOptionsPage).toHaveBeenCalledOnce();

    // Ctrl+Enter submits translation
    fireEvent.input(source, { target: { value: "hello world" } });
    fireEvent.keyDown(source, { key: "Enter", ctrlKey: true });

    await waitFor(() =>
      expect(container.querySelector(".side-output")?.textContent).toBe(
        "你好，世界",
      ),
    );
    await waitFor(() =>
      expect(storage.kSidePanelHistory).toEqual([
        expect.objectContaining({
          source: "hello world",
          translation: "你好，世界",
        }),
      ]),
    );

    // Copy output feedback
    const copyBtn = screen.getByRole("button", { name: "复制" });
    fireEvent.click(copyBtn);
    await waitFor(() =>
      expect(writeTextMock).toHaveBeenCalledWith("你好，世界"),
    );
    expect(screen.getByRole("button", { name: "已复制" })).toBeTruthy();

    // Clear input resets composer and output card
    fireEvent.click(screen.getByRole("button", { name: "清空输入" }));
    expect((source as HTMLTextAreaElement).value).toBe("");
    expect(container.querySelector(".side-output-card")).toBeNull();

    // Clear history removes saved items
    fireEvent.click(screen.getByRole("button", { name: "清空记录" }));
    await screen.findByText("暂无翻译历史");
    await waitFor(() => expect(storage.kSidePanelHistory).toEqual([]));
  });

  it("switches to AI Ask on Explain selection, supports quick summarize & Ctrl+Enter chat, and tracks active tab changes", async () => {
    const assistant: AssistantClient = {
      complete: vi.fn().mockImplementation(async (request) => {
        if (request.text.includes("总结")) return "要点总结结果";
        if (request.text.includes("追问一句")) return "追问回答";
        return "选中段落解释";
      }),
      supportsStreaming: vi.fn().mockResolvedValue(false),
    };
    const { unmount } = render(<SidePanel assistant={assistant} />);
    await screen.findByLabelText("输入要翻译的文字");

    // Switch active tab to tab 19 before explaining selection
    browserMock.tabs.sendMessage.mockImplementation(async (id, message) => {
      if (id === 19 && message.type === "getSelectionText") {
        return { text: "tab 19 selection" };
      }
      return { text: "" };
    });
    for (const listener of browserMock.activatedListeners) {
      listener({ tabId: 19 });
    }

    fireEvent.click(screen.getByRole("button", { name: "解释这段" }));
    await screen.findByText("选中段落解释");
    expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(19, {
      type: "getSelectionText",
    });
    expect(
      screen.getByRole("tab", { name: "AI 追问" }).getAttribute("aria-selected"),
    ).toBe("true");

    // Ctrl+Enter sends follow-up chat message
    const chatBox = screen.getByLabelText("输入消息");
    fireEvent.input(chatBox, { target: { value: "追问一句" } });
    fireEvent.keyDown(chatBox, { key: "Enter", ctrlKey: true });
    await screen.findByText("追问回答");

    // Clear chat returns to empty state with quick action pills
    fireEvent.click(screen.getByRole("button", { name: "清空对话" }));
    await screen.findByText("针对网页或问题随时追问");
    fireEvent.click(screen.getByRole("button", { name: "提炼选中内容要点" }));
    await screen.findByText("要点总结结果");

    unmount();
    expect(browserMock.messageListeners.size).toBe(0);
    expect(browserMock.activatedListeners.size).toBe(0);
    expect(browserMock.updatedListeners.size).toBe(0);
  });

  it("syncs document.title, html lang, and localized labels for zh-CN and en uiLanguage", async () => {
    const assistant: AssistantClient = {
      complete: vi.fn().mockResolvedValue("ok"),
    };
    const first = render(<SidePanel assistant={assistant} />);
    await screen.findByLabelText("输入要翻译的文字");
    expect(document.title).toBe("译 BYOK");
    expect(document.documentElement.lang).toBe("zh-CN");
    expect(screen.getByRole("tab", { name: "文本快译" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "AI 追问" })).toBeTruthy();
    first.unmount();

    storage.config = {
      ...withKDefaults(DEFAULT_CONFIG),
      uiLanguage: "en",
    };
    render(<SidePanel assistant={assistant} />);
    await screen.findByLabelText("Enter text to translate");
    expect(document.title).toBe("BYOK Translate");
    expect(document.documentElement.lang).toBe("en");
    expect(screen.getByRole("tab", { name: "Quick Translate" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "AI Ask" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Explain this" })).toBeTruthy();
  });

  it("uses ?sourceTabId and non-extension fallback tab, filters windowId, surfaces real errors, and avoids initial history writes", async () => {
    window.history.replaceState(null, "", "/?sourceTabId=77");
    const assistant: AssistantClient = {
      complete: vi.fn().mockRejectedValue(new Error("Invalid API key 401")),
      supportsStreaming: vi.fn().mockResolvedValue(false),
    };
    browserMock.tabs.sendMessage.mockImplementation(async (id, message) => {
      if (id === 77 && message.type === "getSelectionText") {
        return { text: "mobile selection" };
      }
      return { text: "" };
    });

    const view = render(<SidePanel assistant={assistant} />);
    const source = await screen.findByLabelText("输入要翻译的文字");

    // Must not write kSidePanelHistory on initial load
    expect(browserMock.storage.local.set).not.toHaveBeenCalled();

    // Activate tab in another window -> must be ignored
    for (const listener of browserMock.activatedListeners) {
      listener({ tabId: 99, windowId: 2 });
    }

    fireEvent.click(screen.getByRole("button", { name: "解释这段" }));
    await screen.findByText("Invalid API key 401");
    expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(77, {
      type: "getSelectionText",
    });

    // Switch back to translate tab and verify actual error is surfaced
    fireEvent.click(screen.getByRole("tab", { name: "文本快译" }));
    fireEvent.input(source, { target: { value: "hello" } });
    fireEvent.click(screen.getByRole("button", { name: "翻译文字" }));
    await screen.findByText("Invalid API key 401");
    view.unmount();

    // When opened as standalone extension tab without query param, fall back to most recently accessed web tab
    window.history.replaceState(null, "", "/");
    browserMock.tabs.getCurrent.mockResolvedValue({ id: 50, windowId: 1 });
    browserMock.tabs.query.mockImplementation(async (query) => {
      if (query.active) {
        return [
          {
            id: 50,
            windowId: 1,
            url: "chrome-extension://abc/src/ui/sidepanel/index.html",
          },
        ];
      }
      return [
        {
          id: 50,
          windowId: 1,
          url: "chrome-extension://abc/src/ui/sidepanel/index.html",
          lastAccessed: 300,
        },
        {
          id: 12,
          windowId: 1,
          url: "https://older.example.com",
          lastAccessed: 100,
        },
        {
          id: 34,
          windowId: 1,
          url: "https://recent.example.com",
          lastAccessed: 200,
        },
      ];
    });
    browserMock.tabs.sendMessage.mockImplementation(async (id, message) => {
      if (id === 34 && message.type === "getSelectionText") {
        return { text: "recent tab text" };
      }
      return { text: "" };
    });

    const okAssistant: AssistantClient = {
      complete: vi.fn().mockResolvedValue("fallback explanation"),
      supportsStreaming: vi.fn().mockResolvedValue(false),
    };
    render(<SidePanel assistant={okAssistant} />);
    await screen.findByLabelText("输入要翻译的文字");
    fireEvent.click(screen.getByRole("button", { name: "解释这段" }));
    await screen.findByText("fallback explanation");
    expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(34, {
      type: "getSelectionText",
    });
  });
});
