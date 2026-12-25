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
import {
  clearAllDocumentSessions,
  computeBytesSha256,
  getDocumentSessionStorageStats,
  saveDocumentSession,
} from "../../src/shared/document-session";
import type { Config } from "../../src/shared/types";
import {
  buildSubtitleCueAnchor,
  SubtitleFilePage,
} from "../../src/subtitle-file/index";
import { DocumentSessionManagerCard } from "../../src/ui/options/session-panel";

let stored: Config;

beforeEach(async () => {
  await clearAllDocumentSessions();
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
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "翻译全部字幕" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "翻译全部字幕" }));

    await screen.findByText("共 2 条字幕，已翻译 2 条");
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0].service).toBe("openai-compatible");
    expect(sentMessages[0].to).toBe("ja");
    expect(screen.getByText("[ja] Hello world")).toBeTruthy();

    // Switching target language clears old translations and re-translates cleanly
    fireEvent.change(targetSelect, { target: { value: "ko" } });
    expect(screen.getByText("共 2 条字幕，已翻译 0 条")).toBeTruthy();
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "翻译全部字幕" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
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

  it("supports inline cue editing, preserves editedText across service switch & retranslate, restores target language slots, resumes from Recent Subtitles, and manages sessions in DocumentSessionManagerCard", async () => {
    const sentMessages: Array<{
      service: string;
      to: string;
      paragraphs: Array<{ id: string; text: string }>;
    }> = [];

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
          sentMessages.push({
            service: message.service,
            to: message.to,
            paragraphs: message.paragraphs,
          });
          queueMicrotask(() => {
            for (const listener of listeners) {
              listener({
                type: "translateResult",
                requestId: message.requestId,
                results: message.paragraphs.map((p) => ({
                  id: p.id,
                  text: `[${message.service}:${message.to}] ${p.text}`,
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

    const firstRender = render(<SubtitleFilePage />);
    const serviceSelect = (await screen.findByLabelText(
      "翻译服务",
    )) as HTMLSelectElement;
    await waitFor(() => expect(serviceSelect.options.length).toBeGreaterThan(0));
    const targetSelect = screen.getByLabelText("目标语言") as HTMLSelectElement;

    const assFile = new File(
      [
        "[Script Info]\nTitle: Episode 2\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,First line\nDialogue: 0,0:00:03.00,0:00:04.50,Default,,0,0,0,,Second line\n",
      ],
      "episode02.ass",
      { type: "text/plain" },
    );

    fireEvent.drop(firstRender.container.querySelector("main")!, {
      dataTransfer: { files: [assFile] },
    });
    await screen.findByText("episode02.ass");

    // Initial translate with google -> zh-CN
    fireEvent.click(screen.getByRole("button", { name: "翻译全部字幕" }));
    await screen.findByText("[google:zh-CN] First line");
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]!.paragraphs).toHaveLength(2);

    // Inline edit cue 0 with multi-line text
    const editButtons = screen.getAllByRole("button", { name: "编辑" });
    fireEvent.click(editButtons[0]!);
    const textarea = screen.getByRole("textbox", {
      name: "编辑",
    }) as HTMLTextAreaElement;
    expect(textarea.value).toBe("[google:zh-CN] First line");

    fireEvent.input(textarea, {
      target: { value: "人工精修第一行\n第二行字幕" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await screen.findByText("已校订");
    expect(screen.getByText(/人工精修第一行/)).toBeTruthy();

    // Switch service to openai-compatible: cue 0 remains locked, cue 1 clears!
    fireEvent.change(serviceSelect, { target: { value: "openai-compatible" } });
    expect(screen.getByText("共 2 条字幕，已翻译 1 条")).toBeTruthy();
    expect(screen.getByText(/人工精修第一行/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "翻译全部字幕" }));
    await screen.findByText("[openai-compatible:zh-CN] Second line");
    expect(sentMessages).toHaveLength(2);
    // Zero wasted API tokens on locked cue 0!
    expect(sentMessages[1]!.paragraphs.map((p) => p.text)).toEqual([
      "Second line",
    ]);
    expect(screen.getByText(/人工精修第一行/)).toBeTruthy();

    // Clicking Retranslate when all cues are translated ALSO preserves cue 0!
    fireEvent.click(screen.getByRole("button", { name: "翻译全部字幕" }));
    await waitFor(() => expect(sentMessages).toHaveLength(3));
    expect(sentMessages[2]!.paragraphs.map((p) => p.text)).toEqual([
      "Second line",
    ]);
    expect(screen.getByText(/人工精修第一行/)).toBeTruthy();

    // Switch target language to ja, translate, then switch back to zh-CN and verify zh-CN edit restores!
    fireEvent.change(targetSelect, { target: { value: "ja" } });
    expect(screen.getByText("共 2 条字幕，已翻译 0 条")).toBeTruthy();
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "翻译全部字幕" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "翻译全部字幕" }));
    await screen.findByText("[openai-compatible:ja] First line");

    fireEvent.change(targetSelect, { target: { value: "zh-CN" } });
    await screen.findByText(/人工精修第一行/);
    expect(screen.getByText("已校订")).toBeTruthy();

    // Unmount and reopen SubtitleFilePage: Recent Subtitles 1-click Resume restores file + edits!
    const messageCountBeforeResume = sentMessages.length;
    cleanup();

    render(<SubtitleFilePage />);
    await screen.findByRole("heading", { name: "最近字幕" });
    expect(screen.getByText("episode02.ass")).toBeTruthy();
    expect(screen.getByText("已校订 1 处")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "继续编辑" }));
    await screen.findByText("episode02.ass");
    expect(screen.getByText(/人工精修第一行/)).toBeTruthy();
    expect(
      screen.getByText("[openai-compatible:zh-CN] Second line"),
    ).toBeTruthy();
    expect(sentMessages).toHaveLength(messageCountBeforeResume);

    // Restore cue 0 back to machine translation ("恢复原译")
    fireEvent.click(screen.getByRole("button", { name: "恢复原译" }));
    await screen.findByText("[google:zh-CN] First line");

    // Re-edit cue 0 so editedBlockCount > 0 when testing DocumentSessionManagerCard
    fireEvent.click(screen.getAllByRole("button", { name: "编辑" })[0]!);
    fireEvent.input(screen.getByRole("textbox", { name: "编辑" }), {
      target: { value: "最终校订版" },
    });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "编辑" }), {
      key: "Enter",
      ctrlKey: true,
    });
    await screen.findByText("最终校订版");

    cleanup();

    // Verify DocumentSessionManagerCard renders stats, lists episode02.ass, and guards clearAll with window.confirm
    render(<DocumentSessionManagerCard />);
    await screen.findByText("文档阅读记录与人工校订");
    await waitFor(() =>
      expect(screen.getByText(/已保存 1 份文档 · 人工校订 1 处/)).toBeTruthy(),
    );
    expect(screen.getByText("episode02.ass")).toBeTruthy();

    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    // Single-document delete is also guarded by window.confirm
    fireEvent.click(
      screen.getByRole("button", { name: "删除: episode02.ass" }),
    );
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect((await getDocumentSessionStorageStats()).documentCount).toBe(1);

    confirmSpy.mockReturnValueOnce(false);
    fireEvent.click(
      screen.getByRole("button", { name: "清空全部阅读记录与校订" }),
    );
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    expect((await getDocumentSessionStorageStats()).documentCount).toBe(1);

    confirmSpy.mockReturnValueOnce(true);
    fireEvent.click(
      screen.getByRole("button", { name: "清空全部阅读记录与校订" }),
    );
    await screen.findByText("已清空全部阅读记录与人工校订");
    expect((await getDocumentSessionStorageStats()).documentCount).toBe(0);
  });

  it("defers external targetLanguage config reconciliation while busy, disables inline Edit during translation, and slices recent items after docHash grouping", async () => {
    const vttRaw =
      "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nBonjour cue\n";
    const docHash = await computeBytesSha256(new TextEncoder().encode(vttRaw));
    const cueAnchor = buildSubtitleCueAnchor(
      { start: 1, end: 2, text: "Bonjour cue" },
      0,
    );

    // Pre-populate a French session edit so we can verify post-busy reconciliation hydrates it
    await saveDocumentSession({
      docType: "subtitle",
      docHash,
      targetLanguage: "fr",
      fileName: "deferred.vtt",
      totalBlocks: 1,
      userEdit: {
        anchorKey: cueAnchor.anchorKey,
        scopeKey: cueAnchor.scopeKey,
        textHash: cueAnchor.textHash,
        editedText: "法语预设校订",
      },
      now: 100,
    });

    // Also seed 5 extra distinct documents (with multi-language sessions on doc #1)
    // to confirm deduplication happens BEFORE slicing to 5 items!
    const extraLangs = ["en", "ja", "ko", "de", "es"] as const;
    for (let i = 0; i < 5; i += 1) {
      const hash = `extra-doc-hash-${i}`;
      for (const lang of i === 0 ? extraLangs : (["en"] as const)) {
        await saveDocumentSession({
          docType: "subtitle",
          docHash: hash,
          targetLanguage: lang,
          fileName: `extra-${i}.srt`,
          totalBlocks: 1,
          now: 200 + i * 10,
        });
      }
    }

    let finishStream!: () => void;
    browserMock.runtime.connect.mockImplementation(() => {
      const listeners = new Set<(msg: unknown) => void>();
      return {
        postMessage(message: {
          type: string;
          requestId: string;
          paragraphs: Array<{ id: string; text: string }>;
          to: string;
        }) {
          finishStream = () => {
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
          };
        },
        onMessage: {
          addListener: (fn: (msg: unknown) => void) => listeners.add(fn),
          removeListener: (fn: (msg: unknown) => void) => listeners.delete(fn),
        },
        onDisconnect: { addListener: vi.fn(), removeListener: vi.fn() },
        disconnect: vi.fn(),
      };
    });

    const view = render(<SubtitleFilePage />);
    // Verify 5 distinct recent subtitle files appear despite extra-0 having 5 language slots!
    await screen.findByText("extra-0.srt");
    expect(screen.getByText("extra-4.srt")).toBeTruthy();

    const file = new File([vttRaw], "deferred.vtt", { type: "text/vtt" });
    fireEvent.drop(view.container.querySelector("main")!, {
      dataTransfer: { files: [file] },
    });
    await screen.findByText("deferred.vtt");

    const targetSelect = screen.getByLabelText("目标语言") as HTMLSelectElement;
    expect(targetSelect.value).toBe("zh-CN");

    // Start translation (enters busy === true)
    fireEvent.click(screen.getByRole("button", { name: "翻译全部字幕" }));
    await screen.findByRole("button", { name: "正在翻译…" });

    // Inline Edit button is disabled while busy
    const editBtn = screen.getByRole("button", {
      name: "编辑",
    }) as HTMLButtonElement;
    expect(editBtn.disabled).toBe(true);

    // External storage config changes targetLanguage to "fr" while busy === true
    const frConfig = {
      ...structuredClone(stored),
      targetLanguage: "fr" as const,
    };
    for (const listener of browserMock.storageListeners) {
      listener({ config: { oldValue: stored, newValue: frConfig } }, "local");
    }

    // While still busy, selectedTarget remains "zh-CN"
    expect(targetSelect.value).toBe("zh-CN");

    // Complete in-flight translation -> busy becomes false -> reconciles to "fr" and hydrates French edit!
    finishStream();
    await screen.findByText("法语预设校订");
    expect(targetSelect.value).toBe("fr");
    expect(screen.getByText("已校订")).toBeTruthy();
  });
});
