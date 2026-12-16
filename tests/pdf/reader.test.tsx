import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const browserMock = vi.hoisted(() => {
  const storageListeners = new Set<
    (changes: Record<string, { newValue?: unknown; oldValue?: unknown }>, areaName: string) => void
  >();
  return {
    storageListeners,
    runtime: {
      connect: vi.fn(() => ({
        postMessage: vi.fn(),
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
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
              changes: Record<string, { newValue?: unknown; oldValue?: unknown }>,
              areaName: string,
            ) => void,
          ) => storageListeners.add(listener),
        ),
        removeListener: vi.fn(
          (
            listener: (
              changes: Record<string, { newValue?: unknown; oldValue?: unknown }>,
              areaName: string,
            ) => void,
          ) => storageListeners.delete(listener),
        ),
      },
    },
  };
});

vi.mock("webextension-polyfill", () => ({ default: browserMock }));
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({
  default: "mock-worker.mjs",
}));
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: vi.fn(),
  TextLayer: vi.fn(),
}));

import { getDocument } from "pdfjs-dist";
import { DEFAULT_CONFIG } from "../../src/shared/config";
import type { Config } from "../../src/shared/types";
import { PdfReader } from "../../src/pdf/index";

let stored: Config;

beforeEach(() => {
  stored = structuredClone(DEFAULT_CONFIG);
  browserMock.storageListeners.clear();
  browserMock.storage.local.get.mockReset().mockImplementation(async () => ({
    config: stored,
  }));
  browserMock.storage.local.set.mockReset();
  browserMock.storage.onChanged.addListener.mockClear();
  browserMock.storage.onChanged.removeListener.mockClear();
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
    await waitFor(() => expect(serviceSelect.options.length).toBeGreaterThan(0));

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

    const nextConfig = { ...structuredClone(stored), uiLanguage: "zh-CN" as const };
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

    fireEvent.input(urlInput, { target: { value: "ftp://invalid.example/a.pdf" } });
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
