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
      connect: vi.fn(),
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

import { DEFAULT_CONFIG } from "../../src/shared/config";
import type { Config } from "../../src/shared/types";
import { SubtitleFilePage } from "../../src/subtitle-file/index";

let stored: Config;

beforeEach(() => {
  stored = structuredClone(DEFAULT_CONFIG);
  browserMock.storageListeners.clear();
  browserMock.storage.local.get.mockReset().mockImplementation(async () => ({
    config: stored,
  }));
  browserMock.storage.onChanged.addListener.mockClear();
  browserMock.storage.onChanged.removeListener.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("SubtitleFilePage i18n", () => {
  it("renders Chinese by default and switches live when config uiLanguage changes to en", async () => {
    render(<SubtitleFilePage />);

    await screen.findByRole("heading", { name: "翻译本地字幕文件" });
    expect(document.title).toBe("翻译本地字幕文件");
    expect(document.documentElement.lang).toBe("zh-CN");
    expect(screen.getByText("请先选择字幕文件。")).toBeTruthy();

    const fileInput = screen.getByLabelText("选择字幕文件") as HTMLInputElement;
    expect(fileInput.id).toBe("subtitle-file-input");
    expect(fileInput.name).toBe("subtitleFile");

    const nextConfig = { ...structuredClone(stored), uiLanguage: "en" as const };
    for (const listener of browserMock.storageListeners) {
      listener({ config: { oldValue: stored, newValue: nextConfig } }, "local");
    }

    await screen.findByRole("heading", { name: "Translate a local subtitle file" });
    expect(document.title).toBe("Translate a local subtitle file");
    expect(document.documentElement.lang).toBe("en");
    expect(
      screen.getByRole("button", { name: "Translate all subtitles" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Download bilingual subtitles" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Download translation only" }),
    ).toBeTruthy();
    expect(screen.getByText("Choose a subtitle file first.")).toBeTruthy();
  });

  it("renders English immediately when stored uiLanguage is en", async () => {
    stored.uiLanguage = "en";
    render(<SubtitleFilePage />);

    await screen.findByRole("heading", { name: "Translate a local subtitle file" });
    expect(document.title).toBe("Translate a local subtitle file");
    expect(document.documentElement.lang).toBe("en");
    expect(
      screen.getByText("Drop a subtitle file here, or click to choose from disk"),
    ).toBeTruthy();
  });

  it("supports drag-and-drop file loading, service/target selectors, and cue stats updates", async () => {
    stored.services.deepseek = { kind: "openai-compatible", enabled: false };
    const sentMessages: Array<Record<string, unknown>> = [];
    browserMock.runtime.connect.mockImplementation(() => {
      const listeners = new Set<(msg: unknown) => void>();
      return {
        postMessage(message: {
          type: string;
          requestId: string;
          paragraphs: Array<{ id: string; text: string }>;
          service: string;
          to: string;
        }) {
          sentMessages.push(message);
          queueMicrotask(() => {
            for (const listener of listeners) {
              listener({
                type: "translateResult",
                requestId: message.requestId,
                results: message.paragraphs.map((p) => ({
                  id: p.id,
                  text: `[${message.to}] ${p.text}`,
                })),
                done: true,
              });
            }
          });
        },
        onMessage: {
          addListener: (fn: (msg: unknown) => void) => listeners.add(fn),
          removeListener: (fn: (msg: unknown) => void) => listeners.delete(fn),
        },
        onDisconnect: {
          addListener: vi.fn(),
          removeListener: vi.fn(),
        },
        disconnect: vi.fn(),
      };
    });

    stored.services["openai-compatible"] = {
      kind: "openai-compatible",
      enabled: true,
      apiKey: "sk-test",
    };
    const { container } = render(<SubtitleFilePage />);

    const serviceSelect = (await screen.findByLabelText(
      "翻译服务",
    )) as HTMLSelectElement;
    await waitFor(() => expect(serviceSelect.options.length).toBeGreaterThan(0));
    expect(serviceSelect.id).toBe("subtitle-service");
    expect(serviceSelect.name).toBe("service");
    expect(
      Array.from(serviceSelect.options).map((o) => o.value),
    ).not.toContain("deepseek");

    const targetSelect = screen.getByLabelText("目标语言") as HTMLSelectElement;
    expect(targetSelect.id).toBe("subtitle-target-language");
    expect(targetSelect.name).toBe("targetLanguage");

    const vttFile = new File(
      [
        "WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nHello world\n\n00:00:03.000 --> 00:00:04.000\nGood morning\n",
      ],
      "episode01.vtt",
      { type: "text/vtt" },
    );
    const mainEl = container.querySelector("main")!;
    fireEvent.drop(mainEl, {
      dataTransfer: { files: [vttFile] },
    });

    await screen.findByText("episode01.vtt");
    expect(screen.getByText("VTT")).toBeTruthy();
    expect(screen.getByText("共 2 条字幕，已翻译 0 条")).toBeTruthy();
    expect(screen.getByText("更换文件")).toBeTruthy();

    fireEvent.change(serviceSelect, { target: { value: "openai-compatible" } });
    fireEvent.change(targetSelect, { target: { value: "ja" } });
    fireEvent.click(screen.getByRole("button", { name: "翻译全部字幕" }));

    await screen.findByText("共 2 条字幕，已翻译 2 条");
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0].service).toBe("openai-compatible");
    expect(sentMessages[0].to).toBe("ja");
    expect(screen.getByText("[ja] Hello world")).toBeTruthy();

    // Switching target language clears old translations and re-translates cleanly
    fireEvent.change(targetSelect, { target: { value: "ko" } });
    expect(screen.getByText("共 2 条字幕，已翻译 0 条")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "翻译全部字幕" }));
    await screen.findByText("[ko] Hello world");
    expect(sentMessages).toHaveLength(2);
    expect(sentMessages[1].to).toBe("ko");

    // Clicking Translate again when all cues are already translated re-translates instead of no-oping
    fireEvent.click(screen.getByRole("button", { name: "翻译全部字幕" }));
    await waitFor(() => expect(sentMessages).toHaveLength(3));

    // Verify >= 1 hour timestamps format as HH:MM:SS.mmm
    const longFile = new File(
      ["WEBVTT\n\n01:02:03.500 --> 01:02:05.000\nOver one hour cue\n"],
      "movie.vtt",
      { type: "text/vtt" },
    );
    fireEvent.drop(mainEl, {
      dataTransfer: { files: [longFile] },
    });
    await screen.findByText("movie.vtt");
    expect(screen.getByText("01:02:03.500")).toBeTruthy();
  });
});
