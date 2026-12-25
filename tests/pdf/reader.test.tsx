import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface SentPortMessage {
  type: "translate" | "cancel";
  requestId: string;
  paragraphs?: Array<{ id: string; text: string; priority?: string }>;
  context?: { title?: string };
  priority?: string;
  service?: string;
  to?: string;
}

const portState = vi.hoisted(() => ({
  sentMessages: [] as SentPortMessage[],
  listeners: new Set<(message: unknown) => void>(),
}));

const browserMock = vi.hoisted(() => {
  const storageListeners = new Set<
    (
      changes: Record<string, { newValue?: unknown; oldValue?: unknown }>,
      areaName: string,
    ) => void
  >();
  return {
    storageListeners,
    runtime: {
      getURL: vi.fn((path: string) => `chrome-extension://mock-id/${path}`),
      connect: vi.fn(() => ({
        postMessage: vi.fn((msg: SentPortMessage) => {
          portState.sentMessages.push(msg);
        }),
        onMessage: {
          addListener: vi.fn((fn: (message: unknown) => void) => {
            portState.listeners.add(fn);
          }),
          removeListener: vi.fn((fn: (message: unknown) => void) => {
            portState.listeners.delete(fn);
          }),
        },
        onDisconnect: { addListener: vi.fn(), removeListener: vi.fn() },
        disconnect: vi.fn(),
      })),
    },
    storage: {
      local: {
        get: vi.fn(),
        set: vi.fn(),
      },
      onChanged: {
        addListener: vi.fn(
          (
            listener: (
              changes: Record<
                string,
                { newValue?: unknown; oldValue?: unknown }
              >,
              areaName: string,
            ) => void,
          ) => storageListeners.add(listener),
        ),
        removeListener: vi.fn(
          (
            listener: (
              changes: Record<
                string,
                { newValue?: unknown; oldValue?: unknown }
              >,
              areaName: string,
            ) => void,
          ) => storageListeners.delete(listener),
        ),
      },
    },
  };
});

const exportMocks = vi.hoisted(() => ({
  exportBilingualPdf: vi.fn(),
  downloadPdf: vi.fn(),
}));

const sessionGate = vi.hoisted(() => ({
  interceptNextLoad: undefined as
    | ((realLoad: () => Promise<unknown>) => Promise<unknown>)
    | undefined,
}));

vi.mock("webextension-polyfill", () => ({ default: browserMock }));
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({
  default: "mock-worker.mjs",
}));
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: vi.fn(),
  TextLayer: vi.fn(function MockTextLayer() {
    return {
      render: () => Promise.resolve(),
      cancel: () => undefined,
    };
  }),
}));
vi.mock("../../src/pdf/export", () => ({
  exportBilingualPdf: exportMocks.exportBilingualPdf,
  downloadPdf: exportMocks.downloadPdf,
}));
vi.mock("../../src/shared/document-session", async (importOriginal) => {
  const actual = await importOriginal<typeof DocumentSessionModule>();
  return {
    ...actual,
    loadDocumentSession: vi.fn(
      (...args: Parameters<typeof actual.loadDocumentSession>) => {
        const hook = sessionGate.interceptNextLoad;
        if (hook) {
          sessionGate.interceptNextLoad = undefined;
          return hook(() =>
            actual.loadDocumentSession(...args),
          ) as ReturnType<typeof actual.loadDocumentSession>;
        }
        return actual.loadDocumentSession(...args);
      },
    ),
  };
});

import { getDocument } from "pdfjs-dist";
import { buildPdfBlockAnchor } from "../../src/pdf/extract";
import { DEFAULT_CONFIG } from "../../src/shared/config";
import type * as DocumentSessionModule from "../../src/shared/document-session";
import {
  clearAllDocumentSessions,
  computeBytesSha256,
  loadDocumentSession,
  saveDocumentSession,
} from "../../src/shared/document-session";
import type { Config } from "../../src/shared/types";
import { PdfReader } from "../../src/pdf/index";

let stored: Config;

function emitPortMessage(message: unknown): void {
  for (const listener of portState.listeners) {
    listener(message);
  }
}

function makeMockViewport(scale = 1) {
  const width = 600 * scale;
  const height = 800 * scale;
  return {
    width,
    height,
    scale,
    convertToViewportPoint: (x: number, y: number) => [
      x * scale,
      (800 - y) * scale,
    ],
    convertToViewportRectangle: (rect: readonly number[]) => [
      Number(rect[0]) * scale,
      (800 - Number(rect[3])) * scale,
      Number(rect[2]) * scale,
      (800 - Number(rect[1])) * scale,
    ],
  };
}

function makeMockPdfDocument(options: {
  numPages: number;
  title?: string;
  paragraphsByPage?: Record<number, string[]>;
  outline?: unknown[];
  annotationsByPage?: Record<number, unknown[]>;
}) {
  const getTextContentCalls: Record<number, number> = {};
  const pages = new Map<number, unknown>();

  const getPage = vi.fn(async (pageNumber: number) => {
    const existing = pages.get(pageNumber);
    if (existing) return existing;
    const texts = options.paragraphsByPage?.[pageNumber] ?? [
      `Paragraph one on page ${pageNumber} introduces the method.`,
    ];
    const items = texts.map((str, idx) => ({
      str,
      width: 320,
      height: 12,
      transform: [12, 0, 0, 12, 50, 720 - idx * 60],
      hasEOL: true,
      fontName: "g_d0_f1",
    }));

    const pageObj = {
      pageNumber,
      getViewport: ({ scale }: { scale: number }) => makeMockViewport(scale),
      getTextContent: vi.fn(async () => {
        getTextContentCalls[pageNumber] =
          (getTextContentCalls[pageNumber] ?? 0) + 1;
        return { items, styles: {} };
      }),
      getAnnotations: vi.fn(
        async () => options.annotationsByPage?.[pageNumber] ?? [],
      ),
      render: vi.fn(() => ({
        promise: Promise.resolve(),
        cancel: vi.fn(),
      })),
    };
    pages.set(pageNumber, pageObj);
    return pageObj;
  });

  const doc = {
    numPages: options.numPages,
    getMetadata: vi.fn(async () => ({
      info: options.title ? { Title: options.title } : {},
    })),
    getOutline: vi.fn(async () => options.outline ?? null),
    getDestination: vi.fn(async (name: string) => {
      const m = name.match(/^page-(\d+)$/u);
      return m ? [Number(m[1]) - 1, { name: "XYZ" }, 0, 750, null] : null;
    }),
    getPageIndex: vi.fn(async (ref: { num: number }) => ref.num),
    getPage,
    _getTextContentCalls: getTextContentCalls,
  };

  return doc;
}

beforeEach(async () => {
  await clearAllDocumentSessions();
  stored = structuredClone(DEFAULT_CONFIG);
  portState.sentMessages.length = 0;
  portState.listeners.clear();
  browserMock.storageListeners.clear();
  browserMock.storage.local.get.mockReset().mockImplementation(async () => ({
    config: stored,
  }));
  browserMock.storage.local.set.mockReset();
  browserMock.storage.onChanged.addListener.mockClear();
  browserMock.storage.onChanged.removeListener.mockClear();
  exportMocks.exportBilingualPdf.mockReset();
  exportMocks.downloadPdf.mockReset();
  sessionGate.interceptNextLoad = undefined;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("PdfReader i18n, service selector, and form a11y", () => {
  it("renders zh-CN by default, localizes service labels, excludes deprecated bing and legacy clones, and assigns form ids/names", async () => {
    stored.services.deepseek = { kind: "openai-compatible", enabled: false };
    stored.services["custom-openai-1"] = {
      kind: "openai-compatible",
      name: "My Relay",
      enabled: true,
    };

    render(<PdfReader />);

    await screen.findByRole("heading", { name: "PDF 双语翻译" });
    const serviceSelect = (await screen.findByLabelText(
      "翻译服务",
    )) as HTMLSelectElement;
    await waitFor(() =>
      expect(serviceSelect.options.length).toBeGreaterThan(0),
    );

    expect(document.title).toBe("PDF 双语翻译");
    expect(document.documentElement.lang).toBe("zh-CN");

    const labels = Array.from(serviceSelect.options).map((o) => o.text);
    const values = Array.from(serviceSelect.options).map((o) => o.value);
    expect(values).not.toContain("bing");
    expect(labels).not.toContain("bing");
    expect(labels).toContain("Google 翻译");
    expect(labels).toContain("My Relay");
    expect(values).not.toContain("claude");
    expect(values).not.toContain("gemini");
    expect(values).not.toContain("deepseek");

    expect(serviceSelect.id).toBe("pdf-service");
    expect(serviceSelect.name).toBe("service");
    const targetSelect = screen.getByLabelText("目标语言") as HTMLSelectElement;
    expect(targetSelect.id).toBe("pdf-target-language");
    expect(targetSelect.name).toBe("targetLanguage");
    const pageInput = screen.getByLabelText("页码") as HTMLInputElement;
    expect(pageInput.id).toBe("pdf-page-number");
    expect(pageInput.name).toBe("pageNumber");
    const fileInput = screen.getByLabelText("打开本地 PDF") as HTMLInputElement;
    expect(fileInput.id).toBe("pdf-open-file");
    expect(fileInput.name).toBe("pdfFile");
  });

  it("renders full English UI and syncs document title/lang when uiLanguage is en and on live config changes", async () => {
    stored.uiLanguage = "en";
    render(<PdfReader />);

    await screen.findByRole("heading", { name: "Bilingual PDF Translator" });
    expect(document.title).toBe("Bilingual PDF Translator");
    expect(document.documentElement.lang).toBe("en");
    expect(screen.getByRole("button", { name: "Translate all" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Download bilingual PDF" }),
    ).toBeTruthy();
    expect(screen.getByText("Drop a PDF here")).toBeTruthy();

    const serviceSelect = screen.getByLabelText(
      "Translation service",
    ) as HTMLSelectElement;
    await waitFor(() =>
      expect(Array.from(serviceSelect.options).map((o) => o.text)).toContain(
        "Google Translate",
      ),
    );

    const nextConfig = {
      ...structuredClone(stored),
      uiLanguage: "zh-CN" as const,
    };
    for (const listener of browserMock.storageListeners) {
      listener({ config: { oldValue: stored, newValue: nextConfig } }, "local");
    }

    await screen.findByRole("heading", { name: "PDF 双语翻译" });
    expect(document.title).toBe("PDF 双语翻译");
    expect(document.documentElement.lang).toBe("zh-CN");
  });

  it("hides redundant status banner when empty, renders onboarding card, validates URLs, and opens online PDF links", async () => {
    render(<PdfReader />);

    await screen.findByRole("heading", { name: "打开或拖入 PDF 文档" });
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("选择本地 PDF 文件")).toBeTruthy();

    const urlInput = screen.getByPlaceholderText(
      "https://arxiv.org/pdf/1706.03762.pdf",
    ) as HTMLInputElement;
    expect(urlInput.id).toBe("pdf-url-input");
    expect(urlInput.name).toBe("pdfUrl");

    fireEvent.input(urlInput, {
      target: { value: "ftp://invalid.example/a.pdf" },
    });
    fireEvent.click(screen.getByRole("button", { name: "打开链接" }));

    const statusBanner = await screen.findByRole("status");
    expect(statusBanner.textContent).toBe("请输入有效的 http(s) PDF 链接");

    const fakePdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      arrayBuffer: async () => fakePdfBytes.buffer,
    } as Response);
    vi.mocked(getDocument).mockReturnValue({
      promise: Promise.resolve({
        numPages: 2,
        getPage: vi.fn(() => new Promise(() => undefined)),
      }),
      destroy: vi.fn(async () => undefined),
    } as unknown as ReturnType<typeof getDocument>);

    fireEvent.input(urlInput, {
      target: { value: "https://arxiv.org/pdf/1706.03762.pdf" },
    });
    fireEvent.click(screen.getByRole("button", { name: "打开链接" }));

    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith(
        "https://arxiv.org/pdf/1706.03762.pdf",
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("0/2"),
    );
  });
});

describe("PdfReader smart scheduler, 1x projection, zero-API export, outline, and session editing", () => {
  it("passes real PDF metadata title in context.title, schedules [P, P+1, P+2] with viewport/normal priorities, and does not re-extract on zoom", async () => {
    const mockDoc = makeMockPdfDocument({
      numPages: 6,
      title: "Attention Is All You Need",
    });
    vi.mocked(getDocument).mockReturnValue({
      promise: Promise.resolve(mockDoc),
      destroy: vi.fn(async () => undefined),
    } as unknown as ReturnType<typeof getDocument>);

    render(<PdfReader />);
    await screen.findByRole("heading", { name: "PDF 双语翻译" });

    const fileInput = screen.getByLabelText("打开本地 PDF") as HTMLInputElement;
    const pdfFile = new File(
      [new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31])],
      "1706.03762.pdf",
      { type: "application/pdf" },
    );
    fireEvent.change(fileInput, { target: { files: [pdfFile] } });

    await waitFor(() =>
      expect(document.title).toBe("Attention Is All You Need — PDF 双语翻译"),
    );

    await waitFor(() => {
      const translateMsgs = portState.sentMessages.filter(
        (m) => m.type === "translate",
      );
      expect(translateMsgs.length).toBe(3);
    });

    const translateMsgs = portState.sentMessages.filter(
      (m) => m.type === "translate",
    );
    // Only pages 1, 2, 3 are scheduled (not 4, 5, 6), and every request carries real metadata title!
    for (const msg of translateMsgs) {
      expect(msg.context).toEqual({ title: "Attention Is All You Need" });
    }
    const page1Msg = translateMsgs.find((m) =>
      m.paragraphs?.[0]?.id.startsWith("p1#"),
    );
    const page2Msg = translateMsgs.find((m) =>
      m.paragraphs?.[0]?.id.startsWith("p2#"),
    );
    const page3Msg = translateMsgs.find((m) =>
      m.paragraphs?.[0]?.id.startsWith("p3#"),
    );
    expect(page1Msg?.priority).toBe("viewport");
    expect(page2Msg?.priority).toBe("normal");
    expect(page3Msg?.priority).toBe("normal");

    const callsBeforeZoom = mockDoc._getTextContentCalls[1] ?? 0;
    expect(callsBeforeZoom).toBe(1);

    fireEvent.click(screen.getByLabelText("放大"));
    await new Promise((r) => setTimeout(r, 40));
    expect(mockDoc._getTextContentCalls[1]).toBe(1);
  });

  it("cancels out-of-window pending requests on >5 page jump, uses instant scrollIntoView, and retries failed requests", async () => {
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    const mockDoc = makeMockPdfDocument({
      numPages: 10,
      title: "Deep Residual Learning",
      outline: [
        {
          title: "4 Experiments",
          dest: "page-8",
          bold: true,
          italic: false,
          items: [],
        },
      ],
      annotationsByPage: {
        1: [
          {
            id: "cite-link-1",
            subtype: "Link",
            rect: [80, 680, 120, 696],
            dest: "page-6",
          },
        ],
      },
    });
    vi.mocked(getDocument).mockReturnValue({
      promise: Promise.resolve(mockDoc),
      destroy: vi.fn(async () => undefined),
    } as unknown as ReturnType<typeof getDocument>);

    render(<PdfReader />);
    await screen.findByRole("heading", { name: "PDF 双语翻译" });

    const fileInput = screen.getByLabelText("打开本地 PDF") as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: {
        files: [
          new File([new Uint8Array([1, 2, 3, 4, 5])], "resnet.pdf", {
            type: "application/pdf",
          }),
        ],
      },
    });

    await waitFor(() =>
      expect(
        portState.sentMessages.filter((m) => m.type === "translate").length,
      ).toBe(3),
    );

    // Fail page 1 request and verify it can be retried.
    const page1Req = portState.sentMessages.find(
      (m) => m.type === "translate" && m.paragraphs?.[0]?.id.startsWith("p1#"),
    )!;
    emitPortMessage({
      type: "translateResult",
      requestId: page1Req.requestId,
      results: [
        {
          id: page1Req.paragraphs![0]!.id,
          error: { code: "NETWORK", message: "Temporary error", retryable: true },
        },
      ],
      done: true,
    });

    // Open TOC outline drawer and click "4 Experiments" -> jumps from page 1 to page 8 (> 5 pages).
    const internalLink = await screen.findByLabelText("跳转到第 6 页");
    fireEvent.click(internalLink);
    const pageInput = screen.getByLabelText("页码") as HTMLInputElement;
    expect(pageInput.value).toBe("6");

    const tocBtn = await screen.findByRole("button", { name: "切换文档目录" });
    fireEvent.click(tocBtn);
    const chapterBtn = await screen.findByText("4 Experiments");
    fireEvent.click(chapterBtn);

    expect(pageInput.value).toBe("8");
    expect(scrollSpy).toHaveBeenCalledWith({
      behavior: "instant",
      block: "start",
    });

    // Pending pages 2 and 3 outside [8, 9, 10] were cancelled immediately.
    const cancelMsgs = portState.sentMessages.filter(
      (m) => m.type === "cancel",
    );
    expect(cancelMsgs.length).toBe(2);

    // Clicking "翻译全部" retries the previously failed page 1 paragraph cleanly.
    const countBeforeRetry = portState.sentMessages.filter(
      (m) => m.type === "translate" && m.paragraphs?.[0]?.id.startsWith("p1#"),
    ).length;
    fireEvent.click(screen.getByRole("button", { name: "翻译全部" }));
    await waitFor(() => {
      const countAfterRetry = portState.sentMessages.filter(
        (m) =>
          m.type === "translate" && m.paragraphs?.[0]?.id.startsWith("p1#"),
      ).length;
      expect(countAfterRetry).toBe(countBeforeRetry + 1);
    });
  });

  it("never triggers API calls on download() with 0 or partial translations and surfaces PdfExportReport warnings", async () => {
    const mockDoc = makeMockPdfDocument({
      numPages: 2,
      title: "Zero API Export Paper",
    });
    vi.mocked(getDocument).mockReturnValue({
      promise: Promise.resolve(mockDoc),
      destroy: vi.fn(async () => undefined),
    } as unknown as ReturnType<typeof getDocument>);

    render(<PdfReader />);
    await screen.findByRole("heading", { name: "PDF 双语翻译" });

    // Switch to Browse-only mode before opening so 0 translations exist initially.
    fireEvent.click(screen.getByRole("button", { name: "自动跟随" }));

    const fileInput = screen.getByLabelText("打开本地 PDF") as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: {
        files: [
          new File([new Uint8Array([9, 8, 7, 6])], "export-test.pdf", {
            type: "application/pdf",
          }),
        ],
      },
    });

    await waitFor(() =>
      expect(document.title).toContain("Zero API Export Paper"),
    );
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("2/2"),
    );
    expect(portState.sentMessages.length).toBe(0);

    // Clicking Download with 0 translations must NOT call translateAll() or send any port message.
    fireEvent.click(screen.getByRole("button", { name: "下载双语 PDF" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "当前尚无已译段落，请先阅读自动翻译或点击「翻译全部」后再导出",
      ),
    );
    expect(portState.sentMessages.length).toBe(0);
    expect(exportMocks.exportBilingualPdf).not.toHaveBeenCalled();

    // Re-enable Auto-Follow so page 1 & 2 schedule, then fulfill ONLY page 1 (partial translation).
    fireEvent.click(screen.getByRole("button", { name: "仅浏览" }));
    await waitFor(() =>
      expect(
        portState.sentMessages.filter((m) => m.type === "translate").length,
      ).toBe(2),
    );
    const sentCountBeforeDownload = portState.sentMessages.length;

    const p1Msg = portState.sentMessages.find(
      (m) => m.type === "translate" && m.paragraphs?.[0]?.id.startsWith("p1#"),
    )!;
    emitPortMessage({
      type: "translateResult",
      requestId: p1Msg.requestId,
      results: [{ id: p1Msg.paragraphs![0]!.id, text: "第一页已译段落" }],
      done: true,
    });
    await screen.findByText("第一页已译段落");

    exportMocks.exportBilingualPdf.mockImplementation(
      async (_bytes, _entries, _font, opts) => {
        opts?.onReport?.({
          totalPages: 2,
          embeddedPages: 2,
          failedPages: [],
          translatedBlocks: 1,
          skippedGlyphBlocks: 1,
          overflowBlocks: 0,
        });
        return new Uint8Array([1, 2, 3]);
      },
    );

    fireEvent.click(screen.getByRole("button", { name: "下载双语 PDF" }));

    await waitFor(() => expect(exportMocks.downloadPdf).toHaveBeenCalledOnce());
    // Zero new translation API calls triggered by Download!
    expect(portState.sentMessages.length).toBe(sentCountBeforeDownload);

    // Export receives unscaled 1x viewport dimensions (600x800) regardless of screen zoom.
    const passedEntries = exportMocks.exportBilingualPdf.mock.calls[0]![1];
    expect(passedEntries[0].viewportWidth).toBe(600);
    expect(passedEntries[0].translation).toBe("第一页已译段落");
    expect(passedEntries[1].translation).toBe("");

    // Surfaces warning summary because skippedGlyphBlocks === 1.
    expect(screen.getByRole("status").textContent).toContain("跳过字体不支持的 1 段");
  });

  it("persists inline paragraph edits across service switches and restores translations on reopen with 0 duplicate API calls", async () => {
    stored.services["custom-openai-1"] = {
      kind: "openai-compatible",
      name: "My Relay",
      enabled: true,
    };

    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x55, 0x66, 0x77]);
    const makeDoc = () =>
      makeMockPdfDocument({
        numPages: 1,
        title: "Session Persistence Paper",
        paragraphsByPage: {
          1: [
            "First paragraph introduces transformer self-attention.",
            "Second paragraph describes multi-head projection.",
          ],
        },
      });

    vi.mocked(getDocument).mockImplementation(
      () =>
        ({
          promise: Promise.resolve(makeDoc()),
          destroy: vi.fn(async () => undefined),
        }) as unknown as ReturnType<typeof getDocument>,
    );

    const firstRender = render(<PdfReader />);
    await screen.findByRole("heading", { name: "PDF 双语翻译" });

    const fileInput = screen.getByLabelText("打开本地 PDF") as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: {
        files: [new File([pdfBytes], "session-paper.pdf", { type: "application/pdf" })],
      },
    });

    await waitFor(() =>
      expect(
        portState.sentMessages.filter((m) => m.type === "translate").length,
      ).toBe(1),
    );
    const initialReq = portState.sentMessages[0]!;
    const [p1, p2] = initialReq.paragraphs!;
    emitPortMessage({
      type: "translateResult",
      requestId: initialReq.requestId,
      results: [
        { id: p1!.id, text: "第一段机器初译。" },
        { id: p2!.id, text: "第二段机器初译。" },
      ],
      done: true,
    });

    const firstBoxText = await screen.findByText("第一段机器初译。");
    await screen.findByText("第二段机器初译。");

    // Double-click paragraph 1 to open inline editor and save a manual revision.
    fireEvent.dblClick(firstBoxText.closest(".pdf-translation")!);
    const dialog = await screen.findByRole("dialog", { name: "精修段落译文" });
    expect(dialog).toBeTruthy();

    const textarea = screen.getByLabelText(
      "译文内容（Ctrl+Enter 保存）",
    ) as HTMLTextAreaElement;
    fireEvent.input(textarea, {
      target: { value: "第一段人工精修定稿。" },
    });
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });

    const editedEl = await screen.findByText("第一段人工精修定稿。");
    expect(
      editedEl.closest(".pdf-translation")?.getAttribute("data-edited"),
    ).toBe("true");

    // Switch translation service: edited paragraph 1 must remain locked, ONLY unedited paragraph 2 is re-requested!
    portState.sentMessages.length = 0;
    const serviceSelect = screen.getByLabelText("翻译服务") as HTMLSelectElement;
    fireEvent.change(serviceSelect, { target: { value: "custom-openai-1" } });

    await waitFor(() =>
      expect(
        portState.sentMessages.filter((m) => m.type === "translate").length,
      ).toBe(1),
    );
    const serviceSwitchReq = portState.sentMessages.find(
      (m) => m.type === "translate",
    )!;
    expect(serviceSwitchReq.service).toBe("custom-openai-1");
    expect(serviceSwitchReq.paragraphs?.map((p) => p.id)).toEqual([p2!.id]);
    expect(screen.getByText("第一段人工精修定稿。")).toBeTruthy();

    emitPortMessage({
      type: "translateResult",
      requestId: serviceSwitchReq.requestId,
      results: [{ id: p2!.id, text: "第二段中继重译。" }],
      done: true,
    });
    await screen.findByText("第二段中继重译。");

    // Allow IndexedDB / memory session writes to settle, then unmount and reopen from Recent PDFs!
    await new Promise((r) => setTimeout(r, 50));
    firstRender.unmount();

    portState.sentMessages.length = 0;
    render(<PdfReader />);
    await screen.findByRole("heading", { name: "打开或拖入 PDF 文档" });

    // Recent PDFs card renders the saved document and resumes on click with 0 new API calls!
    const recentHeading = await screen.findByText("最近阅读");
    expect(recentHeading).toBeTruthy();
    const recentItemBtn = await screen.findByText("session-paper.pdf");
    fireEvent.click(recentItemBtn);

    await screen.findByText("第一段人工精修定稿。");
    await screen.findByText("第二段中继重译。");
    await new Promise((r) => setTimeout(r, 50));

    expect(
      portState.sentMessages.filter((m) => m.type === "translate").length,
    ).toBe(0);
  });

  it("shows the Scanned PDF Studio banner when extracted pages contain 0 text blocks", async () => {
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    const scannedDoc = makeMockPdfDocument({
      numPages: 3,
      paragraphsByPage: { 1: [], 2: [], 3: [] },
    });
    vi.mocked(getDocument).mockReturnValue({
      promise: Promise.resolve(scannedDoc),
      destroy: vi.fn(async () => undefined),
    } as unknown as ReturnType<typeof getDocument>);

    render(<PdfReader />);
    await screen.findByRole("heading", { name: "PDF 双语翻译" });

    const fileInput = screen.getByLabelText("打开本地 PDF") as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: {
        files: [
          new File([new Uint8Array([4, 3, 2, 1])], "scanned.pdf", {
            type: "application/pdf",
          }),
        ],
      },
    });

    const studioBtn = await screen.findByRole("button", {
      name: "打开扫描版 PDF 工作台",
    });
    fireEvent.click(studioBtn);
    expect(openSpy).toHaveBeenCalledWith(
      "chrome-extension://mock-id/src/manga-studio/index.html",
      "_blank",
      "noopener,noreferrer",
    );
  });

  it("re-schedules cancelled settledPage blocks on sub-300ms bounce back and resets eager mode when switching to Browse", async () => {
    const mockDoc = makeMockPdfDocument({
      numPages: 10,
      title: "Bounce & Browse Test",
    });
    vi.mocked(getDocument).mockReturnValue({
      promise: Promise.resolve(mockDoc),
      destroy: vi.fn(async () => undefined),
    } as unknown as ReturnType<typeof getDocument>);

    render(<PdfReader />);
    await screen.findByRole("heading", { name: "PDF 双语翻译" });

    const fileInput = screen.getByLabelText("打开本地 PDF") as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: {
        files: [
          new File([new Uint8Array([11, 22, 33, 44])], "bounce.pdf", {
            type: "application/pdf",
          }),
        ],
      },
    });

    await waitFor(() =>
      expect(
        portState.sentMessages.filter((m) => m.type === "translate").length,
      ).toBe(3),
    );

    const pageInput = screen.getByLabelText("页码") as HTMLInputElement;

    // Jump > 5 pages (1 -> 9) and bounce right back to page 1 within < 300ms!
    fireEvent.change(pageInput, { target: { value: "9" } });
    expect(
      portState.sentMessages.filter((m) => m.type === "cancel").length,
    ).toBe(3);

    portState.sentMessages.length = 0;
    fireEvent.change(pageInput, { target: { value: "1" } });

    // Even though settledPage stayed 1 (< 300ms), pages 1, 2, 3 immediately re-schedule!
    await waitFor(() =>
      expect(
        portState.sentMessages.filter((m) => m.type === "translate").length,
      ).toBe(3),
    );

    // Activate "翻译全部" (eager = true), then switch to "仅浏览" (Browse): eager must reset to false!
    fireEvent.click(screen.getByRole("button", { name: "翻译全部" }));
    await waitFor(() =>
      expect(
        portState.sentMessages.filter((m) => m.type === "translate").length,
      ).toBe(10),
    );

    portState.sentMessages.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "自动跟随" }));
    expect(
      portState.sentMessages.filter((m) => m.type === "cancel").length,
    ).toBeGreaterThan(0);

    // Re-enabling Auto-Follow must schedule ONLY [1, 2, 3], proving eager was reset to false!
    portState.sentMessages.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "仅浏览" }));
    await waitFor(() =>
      expect(
        portState.sentMessages.filter((m) => m.type === "translate").length,
      ).toBe(3),
    );
    await new Promise((r) => setTimeout(r, 40));
    expect(
      portState.sentMessages.filter((m) => m.type === "translate").length,
    ).toBe(3);
  });

  it("prevents hydration race on target language switch, rejects whitespace-only results, and guards download() against stale documents", async () => {
    const pdfBytesA = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0xaa, 0xbb]);
    const pdfBytesB = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0xcc, 0xdd]);
    const page1Source = "Paragraph one on page 1 introduces the method.";
    const anchor = buildPdfBlockAnchor(1, 0, page1Source);
    const hashA = await computeBytesSha256(pdfBytesA);

    // Pre-populate a saved Japanese translation in byok-document-sessions for Document A.
    await saveDocumentSession({
      docType: "pdf",
      docHash: hashA,
      targetLanguage: "ja",
      fileName: "doc-a.pdf",
      machineBlocks: [
        {
          anchorKey: anchor.anchorKey,
          scopeKey: "p1",
          textHash: anchor.textHash,
          machineText: "保存済みの日本語訳です。",
          serviceId: "google",
        },
      ],
    });

    vi.mocked(getDocument)
      .mockReturnValueOnce({
        promise: Promise.resolve(
          makeMockPdfDocument({ numPages: 1, title: "Doc A" }),
        ),
        destroy: vi.fn(async () => undefined),
      } as unknown as ReturnType<typeof getDocument>)
      .mockReturnValueOnce({
        promise: Promise.resolve(
          makeMockPdfDocument({ numPages: 1, title: "Doc B" }),
        ),
        destroy: vi.fn(async () => undefined),
      } as unknown as ReturnType<typeof getDocument>);

    render(<PdfReader />);
    await screen.findByRole("heading", { name: "PDF 双语翻译" });

    const fileInput = screen.getByLabelText("打开本地 PDF") as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: {
        files: [new File([pdfBytesA], "doc-a.pdf", { type: "application/pdf" })],
      },
    });

    await waitFor(() =>
      expect(
        portState.sentMessages.filter((m) => m.type === "translate").length,
      ).toBe(1),
    );

    // Deliver a whitespace-only result: must NOT orphan ID or persist empty machineText!
    const zhReq = portState.sentMessages[0]!;
    emitPortMessage({
      type: "translateResult",
      requestId: zhReq.requestId,
      results: [{ id: anchor.anchorKey, text: "   " }],
      done: true,
    });

    await new Promise((r) => setTimeout(r, 30));
    const savedZh = await loadDocumentSession("pdf", hashA, "zh-CN");
    expect(savedZh?.blocks[anchor.anchorKey]).toBeUndefined();

    // Retry works because whitespace-only result freed requestedRef!
    fireEvent.click(screen.getByRole("button", { name: "翻译全部" }));
    await waitFor(() =>
      expect(
        portState.sentMessages.filter((m) => m.type === "translate").length,
      ).toBe(2),
    );

    // Switch target language to Japanese ("ja"): must hydrate saved Japanese translation with 0 new translate calls!
    portState.sentMessages.length = 0;
    const targetSelect = screen.getByLabelText("目标语言") as HTMLSelectElement;
    fireEvent.change(targetSelect, { target: { value: "ja" } });

    await screen.findByText("保存済みの日本語訳です。");
    expect(
      portState.sentMessages.filter((m) => m.type === "translate").length,
    ).toBe(0);

    // Start download() for Doc A, then open Doc B while exportBilingualPdf is awaiting: stale download must abort!
    let resolveExport!: (bytes: Uint8Array) => void;
    exportMocks.exportBilingualPdf.mockImplementation(
      () =>
        new Promise<Uint8Array>((resolve) => {
          resolveExport = resolve;
        }),
    );

    fireEvent.click(screen.getByRole("button", { name: "下载双语 PDF" }));
    await waitFor(() =>
      expect(exportMocks.exportBilingualPdf).toHaveBeenCalledOnce(),
    );

    fireEvent.change(fileInput, {
      target: {
        files: [new File([pdfBytesB], "doc-b.pdf", { type: "application/pdf" })],
      },
    });
    await waitFor(() => expect(document.title).toContain("Doc B"));

    resolveExport(new Uint8Array([1, 2, 3]));
    await new Promise((r) => setTimeout(r, 30));
    expect(exportMocks.downloadPdf).not.toHaveBeenCalled();
  });

  it("deduplicates Recent PDFs by docHash across languages and requires confirmation before deleting history", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x31, 0x34]);
    const hash = await computeBytesSha256(pdfBytes);

    for (const lang of ["zh-CN", "ja", "en"] as const) {
      await saveDocumentSession({
        docType: "pdf",
        docHash: hash,
        targetLanguage: lang,
        fileName: "multilang-paper.pdf",
        currentPage: 2,
      });
    }

    render(<PdfReader />);
    await screen.findByText("最近阅读");

    // Grouped by docHash: renders exactly 1 row instead of 3 per-language rows!
    const rows = screen.getAllByText("multilang-paper.pdf");
    expect(rows.length).toBe(1);

    const deleteBtn = screen.getByRole("button", {
      name: "删除历史记录: multilang-paper.pdf",
    });

    // Declining confirmation preserves all language sessions.
    confirmSpy.mockReturnValueOnce(false);
    fireEvent.click(deleteBtn);
    expect(confirmSpy).toHaveBeenCalledOnce();
    expect(screen.getAllByText("multilang-paper.pdf").length).toBe(1);
    expect(await loadDocumentSession("pdf", hash, "ja")).not.toBeNull();

    // Confirming deletion removes the document across all language slots.
    confirmSpy.mockReturnValueOnce(true);
    fireEvent.click(deleteBtn);
    await waitFor(() =>
      expect(screen.queryByText("multilang-paper.pdf")).toBeNull(),
    );
    expect(await loadDocumentSession("pdf", hash, "ja")).toBeNull();
  });

  it("blocks straggler page scheduling during 300ms jump debounce, handles slow loadConfig target hydration, strips stale service machineText, and honors same-page topRatio", async () => {
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;
    const scrollBySpy = vi
      .spyOn(window, "scrollBy")
      .mockImplementation(() => undefined);

    stored.targetLanguage = "ja";
    stored.services["custom-openai-1"] = {
      kind: "openai-compatible",
      name: "My Relay",
      enabled: true,
    };

    // Delay loadConfig() so openPdf finishes first while target is still default "zh-CN".
    let resolveConfig!: (val: { config: Config }) => void;
    browserMock.storage.local.get.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveConfig = resolve;
        }),
    );

    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x91, 0x92]);
    const hash = await computeBytesSha256(pdfBytes);
    const dupSentence = "Repeated header sentence across two blocks on page 1.";
    const p1Anchor0 = buildPdfBlockAnchor(1, 0, dupSentence);
    const p4Text = "Paragraph one on page 4 introduces the method.";
    const p4Anchor = buildPdfBlockAnchor(4, 0, p4Text);

    // Pre-populate Japanese session: p1#0 is user-edited (while p1#1 has identical textHash but NO saved block!),
    // and p4#0 has machineText from "google".
    await saveDocumentSession({
      docType: "pdf",
      docHash: hash,
      targetLanguage: "ja",
      fileName: "codex-edge.pdf",
      autoFollow: true,
      userEdit: {
        anchorKey: p1Anchor0.anchorKey,
        scopeKey: "p1",
        textHash: p1Anchor0.textHash,
        editedText: "第1段落の手動修正訳",
      },
      machineBlocks: [
        {
          anchorKey: p4Anchor.anchorKey,
          scopeKey: "p4",
          textHash: p4Anchor.textHash,
          machineText: "古いサービスの4ページ目機械翻訳",
          serviceId: "google",
        },
      ],
    });

    // Hold page 2's getTextContent so it resolves AFTER jumping from page 1 to page 8!
    let resolvePage2Text!: (value: { items: unknown[]; styles: Record<string, never> }) => void;
    const baseDoc = makeMockPdfDocument({
      numPages: 10,
      title: "Codex Adversarial Paper",
      paragraphsByPage: {
        1: [dupSentence, dupSentence],
      },
      annotationsByPage: {
        1: [
          {
            id: "same-page-sec",
            subtype: "Link",
            rect: [60, 700, 120, 716],
            dest: [0, { name: "XYZ" }, 0, 400, null], // page 1, topRatio = (800 - 400) / 800 = 0.5
          },
        ],
      },
    });
    const origGetPage = baseDoc.getPage;
    baseDoc.getPage = vi.fn(async (pageNumber: number) => {
      const page = (await origGetPage(pageNumber)) as {
        getTextContent: ReturnType<typeof vi.fn>;
      };
      if (pageNumber === 2) {
        page.getTextContent = vi.fn(
          () =>
            new Promise((resolve) => {
              resolvePage2Text = resolve;
            }),
        );
      }
      return page;
    });

    vi.mocked(getDocument).mockReturnValue({
      promise: Promise.resolve(baseDoc),
      destroy: vi.fn(async () => undefined),
    } as unknown as ReturnType<typeof getDocument>);

    render(<PdfReader />);
    const fileInput = screen.getByLabelText("打开本地 PDF") as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: {
        files: [
          new File([pdfBytes], "codex-edge.pdf", { type: "application/pdf" }),
        ],
      },
    });

    await waitFor(() =>
      expect(document.title).toContain("Codex Adversarial Paper"),
    );

    // Now slow loadConfig() resolves with targetLanguage: "ja"!
    resolveConfig({ config: stored });

    // Must route through handleTargetChange("ja") and hydrate p1#0's Japanese edit,
    // while p1#1 (identical textHash on page 1) must NOT steal p1#0's block and IS scheduled for translation!
    await screen.findByText("第1段落の手動修正訳");
    await waitFor(() => {
      const p1Msgs = portState.sentMessages.filter(
        (m) =>
          m.type === "translate" &&
          m.to === "ja" &&
          m.paragraphs?.some((p) => p.id.startsWith("p1#1:")),
      );
      expect(p1Msgs.length).toBe(1);
      // p1#0 was hydrated, so ONLY p1#1 was requested on page 1!
      expect(p1Msgs[0]!.paragraphs!.map((p) => p.id)).not.toContain(
        p1Anchor0.anchorKey,
      );
    });

    // Click same-page internal link (page 1, topRatio = 0.5): must honor topRatio using single .pdf-page height!
    scrollBySpy.mockClear();
    const samePageLink = await screen.findByLabelText("跳转到第 1 页");
    fireEvent.click(samePageLink);
    expect(scrollBySpy).toHaveBeenCalledOnce();
    expect(scrollBySpy.mock.calls[0]![0]).toMatchObject({
      behavior: "smooth",
    });
    expect(
      (scrollBySpy.mock.calls[0]![0] as unknown as { top: number }).top,
    ).toBeGreaterThan(0);

    // Jump from page 1 to page 8; while inside the 300ms settle window (settledPage === 1, currentPage === 8),
    // resolve page 2's delayed text extraction -> must NOT schedule page 2!
    const pageInput = screen.getByLabelText("页码") as HTMLInputElement;
    fireEvent.change(pageInput, { target: { value: "8" } });
    portState.sentMessages.length = 0;

    resolvePage2Text({
      items: [
        {
          str: "Delayed page two paragraph should not translate after jump.",
          width: 300,
          height: 12,
          transform: [12, 0, 0, 12, 50, 700],
          hasEOL: true,
          fontName: "g_d0_f1",
        },
      ],
      styles: {},
    });
    await new Promise((r) => setTimeout(r, 40));
    const page2TranslateMsgs = portState.sentMessages.filter(
      (m) =>
        m.type === "translate" &&
        m.paragraphs?.some((p) => p.id.startsWith("p2#")),
    );
    expect(page2TranslateMsgs.length).toBe(0);

    // Switch service ("google" -> "custom-openai-1"): must strip stale unvisited page 4 machineText from sessionBlocksRef
    // so download() only exports the locked user edit on page 1, NOT stale google machineText on page 4!
    const serviceSelect = screen.getByLabelText("翻译服务") as HTMLSelectElement;
    fireEvent.change(serviceSelect, { target: { value: "custom-openai-1" } });

    exportMocks.exportBilingualPdf.mockResolvedValueOnce(
      new Uint8Array([1, 2, 3]),
    );
    fireEvent.click(screen.getByRole("button", { name: "下载双语 PDF" }));
    await waitFor(() => expect(exportMocks.downloadPdf).toHaveBeenCalledOnce());

    const exportedEntries = exportMocks.exportBilingualPdf.mock
      .calls[0]![1] as Array<{ id: string; translation: string }>;
    const exportedP1 = exportedEntries.find(
      (e) => e.id === p1Anchor0.anchorKey,
    );
    const exportedP4 = exportedEntries.find((e) => e.id === p4Anchor.anchorKey);
    expect(exportedP1?.translation).toBe("第1段落の手動修正訳");
    expect(exportedP4?.translation ?? "").toBe("");
  });

  it("closes an open inline edit modal when target language switches and honors small 0 < topRatio <= 0.05 links", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    const scrollBySpy = vi
      .spyOn(window, "scrollBy")
      .mockImplementation(() => undefined);

    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x42, 0x43]);
    const hash = await computeBytesSha256(pdfBytes);
    const p1Text = "Paragraph one on page 1 introduces the method.";
    const p1Anchor = buildPdfBlockAnchor(1, 0, p1Text);

    // Pre-save a Japanese manual edit that must NEVER be overwritten by a stale zh-CN edit modal!
    await saveDocumentSession({
      docType: "pdf",
      docHash: hash,
      targetLanguage: "ja",
      fileName: "modal-race.pdf",
      userEdit: {
        anchorKey: p1Anchor.anchorKey,
        scopeKey: "p1",
        textHash: p1Anchor.textHash,
        editedText: "日本語の保護された手動修正",
      },
    });

    const mockDoc = makeMockPdfDocument({
      numPages: 1,
      title: "Modal Target Race Paper",
      annotationsByPage: {
        1: [
          {
            id: "top-band-link",
            subtype: "Link",
            rect: [40, 760, 100, 775],
            dest: [0, { name: "XYZ" }, 0, 780, null], // topRatio = (800 - 780) / 800 = 0.025 (<= 0.05!)
          },
        ],
      },
    });
    vi.mocked(getDocument).mockReturnValue({
      promise: Promise.resolve(mockDoc),
      destroy: vi.fn(async () => undefined),
    } as unknown as ReturnType<typeof getDocument>);

    render(<PdfReader />);
    await screen.findByRole("heading", { name: "PDF 双语翻译" });

    const fileInput = screen.getByLabelText("打开本地 PDF") as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: {
        files: [
          new File([pdfBytes], "modal-race.pdf", { type: "application/pdf" }),
        ],
      },
    });

    await waitFor(() =>
      expect(
        portState.sentMessages.filter((m) => m.type === "translate").length,
      ).toBe(1),
    );
    const zhReq = portState.sentMessages[0]!;
    emitPortMessage({
      type: "translateResult",
      requestId: zhReq.requestId,
      results: [{ id: p1Anchor.anchorKey, text: "中文机器译文。" }],
      done: true,
    });

    const zhBoxText = await screen.findByText("中文机器译文。");

    // Verify small topRatio = 0.025 (<= 0.05) still scrolls vertically!
    scrollBySpy.mockClear();
    const topLink = await screen.findByLabelText("跳转到第 1 页");
    fireEvent.click(topLink);
    expect(scrollBySpy).toHaveBeenCalledOnce();
    expect(
      (scrollBySpy.mock.calls[0]![0] as unknown as { top: number }).top,
    ).toBeGreaterThan(0);

    // Open inline Edit Modal in zh-CN and type a Chinese draft.
    fireEvent.dblClick(zhBoxText.closest(".pdf-translation")!);
    const textarea = (await screen.findByLabelText(
      "译文内容（Ctrl+Enter 保存）",
    )) as HTMLTextAreaElement;
    fireEvent.input(textarea, { target: { value: "未提交的中文精修草稿" } });

    // External onConfigChange switches targetLanguage from "zh-CN" to "ja" while modal is open!
    const nextConfig = {
      ...structuredClone(stored),
      targetLanguage: "ja" as const,
    };
    for (const listener of browserMock.storageListeners) {
      listener({ config: { oldValue: stored, newValue: nextConfig } }, "local");
    }

    // Stale zh-CN modal closes automatically and Japanese manual edit stays intact!
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await screen.findByText("日本語の保護された手動修正");

    const jaSession = await loadDocumentSession("pdf", hash, "ja");
    expect(jaSession?.blocks[p1Anchor.anchorKey]?.editedText).toBe(
      "日本語の保護された手動修正",
    );
  });

  it("disables service/target selects during hydration and strips stale machineText if service changes mid-hydration", async () => {
    stored.services["custom-openai-1"] = {
      kind: "openai-compatible",
      name: "My Relay",
      enabled: true,
    };

    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x64, 0x65]);
    const hash = await computeBytesSha256(pdfBytes);
    const p0Text = "First block has a locked manual edit.";
    const p1Text = "Second block only has old machine translation.";
    const anchor0 = buildPdfBlockAnchor(1, 0, p0Text);
    const anchor1 = buildPdfBlockAnchor(1, 1, p1Text);

    await saveDocumentSession({
      docType: "pdf",
      docHash: hash,
      targetLanguage: "ja",
      fileName: "mid-hydrate.pdf",
      userEdit: {
        anchorKey: anchor0.anchorKey,
        scopeKey: "p1",
        textHash: anchor0.textHash,
        editedText: "ロックされた日本語手動訳",
      },
      machineBlocks: [
        {
          anchorKey: anchor1.anchorKey,
          scopeKey: "p1",
          textHash: anchor1.textHash,
          machineText: "古いGoogle機械翻訳",
          serviceId: "google",
        },
      ],
    });

    const mockDoc = makeMockPdfDocument({
      numPages: 1,
      title: "Mid Hydration Service Switch",
      paragraphsByPage: { 1: [p0Text, p1Text] },
    });
    vi.mocked(getDocument).mockReturnValue({
      promise: Promise.resolve(mockDoc),
      destroy: vi.fn(async () => undefined),
    } as unknown as ReturnType<typeof getDocument>);

    render(<PdfReader />);
    await screen.findByRole("heading", { name: "PDF 双语翻译" });

    const fileInput = screen.getByLabelText("打开本地 PDF") as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: {
        files: [
          new File([pdfBytes], "mid-hydrate.pdf", { type: "application/pdf" }),
        ],
      },
    });

    await waitFor(() =>
      expect(document.title).toContain("Mid Hydration Service Switch"),
    );

    // Pause the next loadDocumentSession("pdf", hash, "ja") mid-flight!
    let releaseHydration!: () => void;
    sessionGate.interceptNextLoad = (realLoad) =>
      new Promise((resolve) => {
        releaseHydration = () => {
          resolve(realLoad());
        };
      });

    const serviceSelect = screen.getByLabelText("翻译服务") as HTMLSelectElement;
    const targetSelect = screen.getByLabelText("目标语言") as HTMLSelectElement;

    fireEvent.change(targetSelect, { target: { value: "ja" } });

    // Both dropdowns are disabled while hydratingSession is true!
    await waitFor(() => {
      expect(serviceSelect.disabled).toBe(true);
      expect(targetSelect.disabled).toBe(true);
    });

    // External onConfigChange switches service from "google" to "custom-openai-1" WHILE loadDocumentSession is awaiting!
    portState.sentMessages.length = 0;
    const nextConfig = {
      ...structuredClone(stored),
      service: "custom-openai-1",
    };
    for (const listener of browserMock.storageListeners) {
      listener({ config: { oldValue: stored, newValue: nextConfig } }, "local");
    }

    // Now release loadDocumentSession("pdf", hash, "ja")!
    releaseHydration();

    await waitFor(() => {
      expect(serviceSelect.disabled).toBe(false);
      expect(targetSelect.disabled).toBe(false);
    });

    // Locked manual edit p1#0 is preserved, while stale "google" machineText on p1#1 was stripped
    // and p1#1 is immediately translated with the new service "custom-openai-1"!
    await screen.findByText("ロックされた日本語手動訳");
    expect(screen.queryByText("古いGoogle機械翻訳")).toBeNull();

    await waitFor(() => {
      const translateMsgs = portState.sentMessages.filter(
        (m) => m.type === "translate",
      );
      expect(translateMsgs.length).toBe(1);
      expect(translateMsgs[0]!.service).toBe("custom-openai-1");
      expect(translateMsgs[0]!.to).toBe("ja");
      expect(translateMsgs[0]!.paragraphs?.map((p) => p.id)).toEqual([
        anchor1.anchorKey,
      ]);
    });
  });

  it("revalidates targetLanguage in a loop across multiple external target switches during initial openPdf hydration", async () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x9c, 0x31]);
    const hash = await computeBytesSha256(pdfBytes);
    const p0Text = "Initial hydration multi-hop target race check.";
    const anchor0 = buildPdfBlockAnchor(1, 0, p0Text);

    await saveDocumentSession({
      docType: "pdf",
      docHash: hash,
      targetLanguage: "ja",
      fileName: "multi-hop.pdf",
      userEdit: {
        anchorKey: anchor0.anchorKey,
        scopeKey: "p1",
        textHash: anchor0.textHash,
        editedText: "日本語の手動訳（フランス語に混入禁止）",
      },
    });

    const mockDoc = makeMockPdfDocument({
      numPages: 1,
      title: "Multi Hop Hydration",
      paragraphsByPage: { 1: [p0Text] },
    });
    vi.mocked(getDocument).mockReturnValue({
      promise: Promise.resolve(mockDoc),
      destroy: vi.fn(async () => undefined),
    } as unknown as ReturnType<typeof getDocument>);

    render(<PdfReader />);
    await screen.findByRole("heading", { name: "PDF 双语翻译" });

    // Intercept 1st load ("zh-CN"), switch externally to "ja", then intercept 2nd load ("ja") and switch externally to "fr"!
    let releaseFirstLoad!: () => void;
    let releaseSecondLoad!: () => void;
    sessionGate.interceptNextLoad = (realLoad) =>
      new Promise((resolve) => {
        releaseFirstLoad = () => {
          sessionGate.interceptNextLoad = (realLoad2) =>
            new Promise((resolve2) => {
              releaseSecondLoad = () => {
                resolve2(realLoad2());
              };
            });
          resolve(realLoad());
        };
      });

    const fileInput = screen.getByLabelText("打开本地 PDF") as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: {
        files: [
          new File([pdfBytes], "multi-hop.pdf", { type: "application/pdf" }),
        ],
      },
    });

    await waitFor(() => expect(releaseFirstLoad).toBeDefined());

    // First external config change: zh-CN -> ja
    const cfgJa = { ...structuredClone(stored), targetLanguage: "ja" as const };
    for (const listener of browserMock.storageListeners) {
      listener({ config: { oldValue: stored, newValue: cfgJa } }, "local");
    }
    releaseFirstLoad();

    await waitFor(() => expect(releaseSecondLoad).toBeDefined());

    // Second external config change while "ja" session load is in flight: ja -> fr
    portState.sentMessages.length = 0;
    const cfgFr = { ...structuredClone(stored), targetLanguage: "fr" as const };
    for (const listener of browserMock.storageListeners) {
      listener({ config: { oldValue: cfgJa, newValue: cfgFr } }, "local");
    }
    releaseSecondLoad();

    await waitFor(() =>
      expect(document.title).toContain("Multi Hop Hydration"),
    );

    // Japanese manual edit must NEVER leak under French, and fresh French translation MUST fire!
    expect(
      screen.queryByText("日本語の手動訳（フランス語に混入禁止）"),
    ).toBeNull();
    await waitFor(() => {
      const translateMsgs = portState.sentMessages.filter(
        (m) => m.type === "translate" && m.to === "fr",
      );
      expect(translateMsgs.length).toBeGreaterThanOrEqual(1);
    });
  });
});
