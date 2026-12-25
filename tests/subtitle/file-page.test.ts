import { describe, expect, it, vi } from "vitest";

const browserMock = vi.hoisted(() => ({
  runtime: { connect: vi.fn() },
}));
vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import type { ContentTranslatePort } from "../../src/shared/messages";
import type { Config } from "../../src/shared/types";
import {
  parseSubtitleFile,
  sanitizeAssDialogueText,
  serializeSubtitleFile,
  translatedFilename,
} from "../../src/subtitle-file/file-formats";
import {
  buildSubtitleCueAnchor,
  hydrateSubtitleCuesFromSession,
  prepareSubtitleCuesForRetranslate,
} from "../../src/subtitle-file/index";
import {
  batchSubtitleFileCues,
  translateSubtitleFileCues,
} from "../../src/subtitle-file/translator";

function fakePort(): ContentTranslatePort {
  const messageListeners = new Set<
    (
      message: Parameters<Parameters<ContentTranslatePort["onMessage"]>[0]>[0],
    ) => void
  >();
  return {
    postMessage(message) {
      if (message.type !== "translate") return;
      queueMicrotask(() => {
        for (const listener of messageListeners) {
          listener({
            type: "translateResult",
            requestId: message.requestId,
            results: message.paragraphs.map((paragraph) => ({
              id: paragraph.id,
              text: `译:${paragraph.text}`,
            })),
            done: true,
          });
        }
      });
    },
    onMessage(listener) {
      messageListeners.add(listener);
      return () => messageListeners.delete(listener);
    },
    onDisconnect() {
      return () => undefined;
    },
    disconnect: vi.fn(),
  };
}

describe("local subtitle file workflow", () => {
  it("detects formats, serializes translations, and names downloads", () => {
    const document = parseSubtitleFile(
      "lesson.vtt",
      "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n",
    );
    document.cues[0].translation = "你好";
    expect(serializeSubtitleFile(document, "bilingual")).toContain(
      "Hello\n你好",
    );
    expect(translatedFilename(document, "translation-only")).toBe(
      "lesson.translated.vtt",
    );
  });

  it("batches and translates all cues through the background port", async () => {
    const cues = Array.from({ length: 51 }, (_, index) => ({
      start: index,
      end: index + 0.5,
      text: `Cue ${index}`,
    }));
    expect(batchSubtitleFileCues(cues)).toHaveLength(2);
    const progressCounts: number[] = [];
    const result = await translateSubtitleFileCues(
      cues,
      {
        sourceLanguage: "en",
        targetLanguage: "zh-CN",
        service: "mock",
        glossaries: [],
      } as unknown as Config,
      fakePort,
      (partial) => progressCounts.push(partial.length),
    );
    expect(result).toHaveLength(51);
    expect(result[50].translation).toBe("译:Cue 50");
    expect(progressCounts).toEqual([50, 51]);
  });

  it("skips already-translated cues on retry and preserves partial progress on batch failure", async () => {
    const sentTexts: string[] = [];
    const partialPort = (): ContentTranslatePort => {
      const listeners = new Set<
        (
          message: Parameters<Parameters<ContentTranslatePort["onMessage"]>[0]>[0],
        ) => void
      >();
      return {
        postMessage(message) {
          if (message.type !== "translate") return;
          for (const p of message.paragraphs) sentTexts.push(p.text);
          queueMicrotask(() => {
            for (const listener of listeners) {
              listener({
                type: "translateResult",
                requestId: message.requestId,
                results: message.paragraphs.map((paragraph) => ({
                  id: paragraph.id,
                  text: `译:${paragraph.text}`,
                })),
                done: true,
              });
            }
          });
        },
        onMessage(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        onDisconnect() {
          return () => undefined;
        },
        disconnect: vi.fn(),
      };
    };

    const retried = await translateSubtitleFileCues(
      [
        { start: 0, end: 1, text: "Already done", translation: "已完成" },
        { start: 1, end: 2, text: "Needs retry" },
      ],
      {
        sourceLanguage: "en",
        targetLanguage: "zh-CN",
        service: "mock",
        glossaries: [],
      } as unknown as Config,
      partialPort,
    );

    expect(sentTexts).toEqual(["Needs retry"]);
    expect(retried.map((cue) => cue.translation)).toEqual([
      "已完成",
      "译:Needs retry",
    ]);
  });

  it("rejects with AbortError when aborting triggers synchronous port disconnect", async () => {
    const controller = new AbortController();
    const disconnectListeners = new Set<() => void>();
    const abortablePort = (): ContentTranslatePort => ({
      postMessage() {
        queueMicrotask(() => controller.abort());
      },
      onMessage() {
        return () => undefined;
      },
      onDisconnect(listener) {
        disconnectListeners.add(listener);
        return () => disconnectListeners.delete(listener);
      },
      disconnect() {
        for (const listener of [...disconnectListeners]) listener();
      },
    });

    await expect(
      translateSubtitleFileCues(
        [{ start: 0, end: 1, text: "Cancel me" }],
        {
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          service: "mock",
          glossaries: [],
        } as unknown as Config,
        abortablePort,
        undefined,
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("converts multi-line textarea edits (\\n, \\r\\n, \\u2028) into ASS \\\\N breaks while preserving multi-line ASS source override tags in bilingual mode", () => {
    const rawAss = [
      "[Script Info]",
      "Title: Demo",
      "",
      "[Events]",
      "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
      "Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,{\\an8}First line\\N{\\i1}Second line{\\i0}",
      "",
    ].join("\r\n");

    const doc = parseSubtitleFile("episode.ass", rawAss);
    expect(doc.format).toBe("ass");
    expect(doc.cues).toHaveLength(1);
    expect(doc.cues[0]!.text).toBe("First line\nSecond line");

    // Simulate multi-line user textarea edit containing leading/trailing newlines, CRLF, LF, and Unicode LS
    doc.cues[0]!.translation =
      "\n第一行校订\r\n第二行校订\n第三行\u2028第四行\n";

    const bilingualAss = serializeSubtitleFile(doc, "bilingual");
    const bilingualLines = bilingualAss.trim().split(/\r?\n/);
    const bilingualDialogueLines = bilingualLines.filter((line) =>
      line.startsWith("Dialogue:"),
    );
    expect(bilingualDialogueLines).toHaveLength(1);
    expect(bilingualDialogueLines[0]).toBe(
      "Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,{\\an8}First line\\N{\\i1}Second line{\\i0}\\N第一行校订\\N第二行校订\\N第三行\\N第四行",
    );

    // Matching 2-line translation in translation-only mode preserves per-line override tags ({\an8} + {\i1}...{\i0})
    doc.cues[0]!.translation = "\n第一行校订\r\n第二行校订\n";
    const transOnlyMatchingAss = serializeSubtitleFile(doc, "translation-only");
    const transOnlyMatchingLines = transOnlyMatchingAss
      .trim()
      .split(/\r?\n/)
      .filter((line) => line.startsWith("Dialogue:"));
    expect(transOnlyMatchingLines).toHaveLength(1);
    expect(transOnlyMatchingLines[0]).toBe(
      "Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,{\\an8}第一行校订\\N{\\i1}第二行校订{\\i0}",
    );

    // Differing line count (4 lines) falls back cleanly to line-0 leading tags without splitting Dialogue record
    doc.cues[0]!.translation =
      "\n第一行校订\r\n第二行校订\n第三行\u2028第四行\n";
    const transOnlyFallbackAss = serializeSubtitleFile(doc, "translation-only");
    const transOnlyFallbackLines = transOnlyFallbackAss
      .trim()
      .split(/\r?\n/)
      .filter((line) => line.startsWith("Dialogue:"));
    expect(transOnlyFallbackLines).toHaveLength(1);
    expect(transOnlyFallbackLines[0]).toBe(
      "Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,{\\an8}第一行校订\\N第二行校订\\N第三行\\N第四行",
    );

    // Leading/trailing newlines in VTT/SRT translations are trimmed so cue blocks never split
    const vttDoc = parseSubtitleFile(
      "clip.vtt",
      "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n",
    );
    vttDoc.cues[0]!.translation = "\n\n第一行\n\n第二行\n";
    const serializedVtt = serializeSubtitleFile(vttDoc, "bilingual");
    expect(serializedVtt).toContain("Hello\n第一行\n第二行\n");
    expect(parseSubtitleFile("clip.bilingual.vtt", serializedVtt).cues).toHaveLength(
      1,
    );

    expect(sanitizeAssDialogueText("A\r\nB\nC")).toBe("A\\NB\\NC");
  });

  it("formats cue session anchors deterministically and preserves editedText during retranslate preparation", async () => {
    const cues = [
      { start: 1.0, end: 2.5, text: "Hello world", translation: "机翻一" },
      { start: 3.0, end: 4.25, text: "Second line", translation: "机翻二" },
    ];
    const anchor0 = buildSubtitleCueAnchor(cues[0]!, 0);
    expect(anchor0.scopeKey).toBe("cues");
    expect(anchor0.anchorKey).toMatch(/^cue#0:1000-2500:[0-9a-f]{8}$/);

    const prepared = prepareSubtitleCuesForRetranslate(cues, {
      [anchor0.anchorKey]: "人工锁定译文",
    });
    expect(prepared[0]!.translation).toBe("人工锁定译文");
    expect(prepared[1]!.translation).toBeUndefined();

    const sentTexts: string[] = [];
    const trackingPort = (): ContentTranslatePort => {
      const listeners = new Set<
        (
          message: Parameters<Parameters<ContentTranslatePort["onMessage"]>[0]>[0],
        ) => void
      >();
      return {
        postMessage(message) {
          if (message.type !== "translate") return;
          for (const p of message.paragraphs) sentTexts.push(p.text);
          queueMicrotask(() => {
            for (const listener of listeners) {
              listener({
                type: "translateResult",
                requestId: message.requestId,
                results: message.paragraphs.map((p) => ({
                  id: p.id,
                  text: `新译:${p.text}`,
                })),
                done: true,
              });
            }
          });
        },
        onMessage(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        onDisconnect: () => () => undefined,
        disconnect: vi.fn(),
      };
    };

    const retranslated = await translateSubtitleFileCues(
      prepared,
      {
        sourceLanguage: "en",
        targetLanguage: "zh-CN",
        service: "mock",
        glossaries: [],
      } as unknown as Config,
      trackingPort,
    );
    expect(sentTexts).toEqual(["Second line"]);
    expect(retranslated[0]!.translation).toBe("人工锁定译文");
    expect(retranslated[1]!.translation).toBe("新译:Second line");

    // Duplicate cues ("Yes." / "Yes.") must never cross-contaminate edits on hydration
    const dupCues = [
      { start: 1, end: 2, text: "Yes." },
      { start: 5, end: 6, text: "Yes." },
    ];
    const dupAnchor0 = buildSubtitleCueAnchor(dupCues[0]!, 0);
    const hydratedDup = hydrateSubtitleCuesFromSession(dupCues, {
      sessionKey: "subtitle:hash:zh-CN",
      docType: "subtitle",
      docHash: "hash",
      targetLanguage: "zh-CN",
      fileName: "dup.srt",
      translatedCount: 1,
      editedCount: 1,
      hasStoredBinary: false,
      blocks: {
        [dupAnchor0.anchorKey]: {
          anchorKey: dupAnchor0.anchorKey,
          scopeKey: dupAnchor0.scopeKey,
          textHash: dupAnchor0.textHash,
          editedText: "第一处是的",
          updatedAt: 1,
        },
      },
      createdAt: 1,
      updatedAt: 1,
    });
    expect(hydratedDup.cues[0]!.translation).toBe("第一处是的");
    expect(hydratedDup.cues[1]!.translation).toBeUndefined();
  });
});
