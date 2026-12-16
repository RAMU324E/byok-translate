import { describe, expect, it, vi } from "vitest";

import {
  batchCueSentences,
  FAILED_CUE_COOLDOWN_MS,
  flattenNonDialogueCueText,
  MAX_CONCURRENT_TRANSLATIONS,
  MAX_RETRIES_PER_CUE,
  MAX_UNPUNCTUATED_CUES,
  SubtitleEngine,
} from "../../src/content/features/subtitle/engine";
import type { FeatureContext } from "../../src/content/features/context";
import { parseCapturedSubtitle } from "../../src/content/features/subtitle/parsers";
import { SubtitleRenderer } from "../../src/content/features/subtitle/renderer";
import { DEFAULT_SUBTITLE_CONFIG } from "../../src/shared/subtitle-types";

function context(translateText = vi.fn(async (text: string) => `译:${text}`)) {
  return {
    config: { sourceLanguage: "en", targetLanguage: "zh-CN" },
    translateText,
  } as unknown as Pick<FeatureContext, "config" | "translateText">;
}

describe("SubtitleEngine", () => {
  it("joins cues at sentence boundaries, caps unpunctuated auto-CC merging, and joins CJK without spaces", () => {
    const sentences = batchCueSentences([
      { start: 0, end: 1, text: "Hello" },
      { start: 1, end: 2, text: "world." },
      { start: 2, end: 3, text: "Next!" },
    ]);
    expect(sentences.map((cue) => cue.text)).toEqual(["Hello world.", "Next!"]);

    const many = batchCueSentences(
      Array.from({ length: 51 }, (_, index) => ({
        start: index,
        end: index + 0.5,
        text: "word",
      })),
    );
    expect(many).toHaveLength(Math.ceil(51 / MAX_UNPUNCTUATED_CUES));
    expect(many[0].text.split(" ")).toHaveLength(MAX_UNPUNCTUATED_CUES);

    const longDuration = batchCueSentences([
      { start: 0, end: 6, text: "first part" },
      { start: 6, end: 12, text: "second part" },
    ]);
    expect(longDuration).toHaveLength(2);

    const cjk = batchCueSentences([
      { start: 0, end: 1, text: "今日は" },
      { start: 1, end: 2, text: "いい天気。" },
    ]);
    expect(cjk.map((cue) => cue.text)).toEqual(["今日はいい天気。"]);

    expect(
      batchCueSentences([{ start: 0, end: 1, text: "a".repeat(4001) }]),
    ).toHaveLength(2);
  });

  it("keeps nested WebVTT captions visible only during their own intervals", async () => {
    const cues = parseCapturedSubtitle(
      "webvtt",
      "WEBVTT\n\n00:00:00.000 --> 00:00:08.000 line:10%\nExit closed\n\n" +
        "00:00:02.000 --> 00:00:03.000 line:90%\nWait!\n",
    );
    const engine = new SubtitleEngine(context());
    const renderer = new SubtitleRenderer(
      document.createElement("video"),
      DEFAULT_SUBTITLE_CONFIG,
    );
    try {
      engine.subscribe((items) => renderer.setCues(items));
      await engine.load(cues);
      const root = renderer.host.shadowRoot!;
      for (const [time, expected] of [
        [1, ["Exit closed"]],
        [2, ["Exit closed", "Wait!"]],
        [3, ["Exit closed"]],
        [5, ["Exit closed"]],
      ] as const) {
        renderer.renderAt(time);
        expect(root.querySelector(".source")?.textContent).toBe(expected.join("\n"));
        expect(root.querySelector(".translation")?.textContent).toBe(
          expected.map((text) => `译:${text}`).join("\n"),
        );
        expect(root.querySelector<HTMLElement>(".caption")?.hidden).toBe(false);
      }
      renderer.renderAt(8);
      expect(root.querySelector<HTMLElement>(".caption")?.hidden).toBe(true);
    } finally {
      renderer.dispose();
      engine.dispose();
    }
  });

  it("isolates simultaneous speakers from adjacent text and deduplicates repeated live segments", async () => {
    const engine = new SubtitleEngine(context(), { mergeCues: true });
    const speakers = [
      { start: 1, end: 3, text: "Speaker A" },
      { start: 1, end: 4, text: "Speaker B" },
    ];
    await engine.load([{ start: 0, end: 1, text: "Intro" }, ...speakers]);
    await engine.appendCues([
      speakers[1],
      { start: 4, end: 5, text: "Next" },
      { start: 5, end: 6, text: "sentence." },
    ]);
    expect(engine.bilingualCues.map(({ start, end, text }) => [start, end, text])).toEqual([
      [0, 1, "Intro"],
      [1, 3, "Speaker A"],
      [1, 4, "Speaker B"],
      [4, 6, "Next sentence."],
    ]);
    engine.dispose();
  });

  it("keeps original cue intervals by default, flattens non-dialogue hard line breaks, and toggles mergeCues live", async () => {
    expect(
      flattenNonDialogueCueText(
        "Thankfully, there are ways we can improve\nand better protect our attention spans.",
      ),
    ).toBe(
      "Thankfully, there are ways we can improve and better protect our attention spans.",
    );
    expect(flattenNonDialogueCueText("今日は\nいい天気")).toBe("今日はいい天気");
    expect(flattenNonDialogueCueText("- Wait a second\n- Okay")).toBe(
      "- Wait a second\n- Okay",
    );
    expect(flattenNonDialogueCueText("ALICE: Ready?\nBOB: Let's go.")).toBe(
      "ALICE: Ready?\nBOB: Let's go.",
    );
    expect(flattenNonDialogueCueText("Dr. Hill: Hello.\nMr. Bean: Hi.")).toBe(
      "Dr. Hill: Hello.\nMr. Bean: Hi.",
    );
    expect(flattenNonDialogueCueText("小明：你好\n小红：早安")).toBe(
      "小明：你好\n小红：早安",
    );

    const translateText = vi.fn(async (text: string) => `译:${text}`);
    const engine = new SubtitleEngine(context(translateText), {
      preTranslation: false,
    });
    await engine.load([
      { start: 0, end: 1.5, text: "First half\nwrapped" },
      { start: 1.5, end: 3.0, text: "second half." },
    ]);
    await engine.updateCurrentTime(0.5);
    // Reject near-duplicate incremental HLS cue shifted by 20ms so rebuilding cannot resurrect it
    await engine.appendCues([
      { start: 0.02, end: 1.52, text: "First half\nwrapped" },
    ]);
    // Default mergeCues: false keeps 1:1 original cues and flattens hard line break
    expect(
      engine.bilingualCues.map(({ start, end, text, translation }) => ({
        start,
        end,
        text,
        translation,
      })),
    ).toEqual([
      {
        start: 0,
        end: 1.5,
        text: "First half wrapped",
        translation: "译:First half wrapped",
      },
      {
        start: 1.5,
        end: 3.0,
        text: "second half.",
        translation: "译:second half.",
      },
    ]);

    // Enabling mergeCues live merges the two cues AND refreshes paused rolling-window translation
    await engine.setMergeCues(true);
    expect(
      engine.bilingualCues.map(({ start, end, text, translation }) => [
        start,
        end,
        text,
        translation,
      ]),
    ).toEqual([
      [0, 3.0, "First half wrapped second half.", "译:First half wrapped second half."],
    ]);

    // Disabling mergeCues live restores 1:1 cues (without resurrected duplicate) and reuses cache
    const callsBeforeDisable = translateText.mock.calls.length;
    await engine.setMergeCues(false);
    expect(engine.bilingualCues).toHaveLength(2);
    expect(engine.bilingualCues[0]?.translation).toBe("译:First half wrapped");
    expect(translateText.mock.calls.length).toBe(callsBeforeDisable);
    engine.dispose();
  });

  it("caps translation concurrency and cancels remaining batches on dispose()", async () => {
    let inFlight = 0;
    let peakInFlight = 0;
    const resolvers: Array<() => void> = [];
    const translateText = vi.fn(
      (text: string) =>
        new Promise<string>((resolve) => {
          inFlight += 1;
          peakInFlight = Math.max(peakInFlight, inFlight);
          resolvers.push(() => {
            inFlight -= 1;
            resolve(`译:${text}`);
          });
        }),
    );

    const engine = new SubtitleEngine(context(translateText), {
      preTranslation: true,
    });
    const loadPromise = engine.load(
      Array.from({ length: 12 }, (_, index) => ({
        start: index,
        end: index + 1,
        text: `Line ${index}.`,
      })),
    );

    await Promise.resolve();
    expect(peakInFlight).toBeLessThanOrEqual(MAX_CONCURRENT_TRANSLATIONS);
    expect(translateText.mock.calls.length).toBeLessThanOrEqual(
      MAX_CONCURRENT_TRANSLATIONS,
    );

    engine.dispose();
    while (resolvers.length) resolvers.shift()!();
    await loadPromise;
    expect(translateText.mock.calls.length).toBeLessThanOrEqual(
      MAX_CONCURRENT_TRANSLATIONS,
    );
    expect(engine.bilingualCues).toEqual([]);
  });

  it("pre-translates the whole track and reuses in-flight cache entries", async () => {
    const translateText = vi.fn(async (text: string) => `译:${text}`);
    const engine = new SubtitleEngine(context(translateText), {
      preTranslation: true,
    });
    await engine.load([
      { start: 0, end: 1, text: "Repeat." },
      { start: 2, end: 3, text: "Repeat." },
    ]);
    expect(engine.bilingualCues.map((cue) => cue.translation)).toEqual([
      "译:Repeat.",
      "译:Repeat.",
    ]);
    expect(translateText).toHaveBeenCalledTimes(1);
  });

  it("translates only the rolling window until pre-translation is enabled", async () => {
    const translateText = vi.fn(async (text: string) => `译:${text}`);
    const engine = new SubtitleEngine(context(translateText), {
      preTranslation: false,
      rollingWindowSeconds: 10,
    });
    await engine.load([
      { start: 0, end: 2, text: "Now." },
      { start: 8, end: 10, text: "Soon." },
      { start: 30, end: 32, text: "Later." },
    ]);
    expect(translateText).not.toHaveBeenCalled();
    await engine.updateCurrentTime(1);
    expect(engine.bilingualCues.map((cue) => cue.translation)).toEqual([
      "译:Now.",
      "译:Soon.",
      undefined,
    ]);
    await engine.setPreTranslation(true);
    expect(engine.bilingualCues[2].translation).toBe("译:Later.");
    expect(engine.activeCue(31)?.text).toBe("Later.");
  });

  it("flushes unpunctuated cues when silence gap exceeds 1.5s", () => {
    const split = batchCueSentences([
      { start: 0, end: 1, text: "first part" },
      { start: 3, end: 4, text: "second part" },
    ]);
    expect(split.map((c) => c.text)).toEqual(["first part", "second part"]);

    const merged = batchCueSentences([
      { start: 0, end: 1, text: "first part" },
      { start: 2.2, end: 3, text: "second part" },
    ]);
    expect(merged.map((c) => c.text)).toEqual(["first part second part"]);
  });

  it("skips translation when targetLanguage is auto or cue text is already in target language", async () => {
    const autoTranslate = vi.fn(async (text: string) => `译:${text}`);
    const autoEngine = new SubtitleEngine(
      {
        config: { sourceLanguage: "auto", targetLanguage: "auto" },
        translateText: autoTranslate,
      } as unknown as Pick<FeatureContext, "config" | "translateText">,
      { preTranslation: true },
    );
    await autoEngine.load([{ start: 0, end: 2, text: "Hello world." }]);
    expect(autoTranslate).not.toHaveBeenCalled();
    expect(autoEngine.bilingualCues[0]?.translation).toBeUndefined();

    const sameLangTranslate = vi.fn(async (text: string) => `译:${text}`);
    const sameLangEngine = new SubtitleEngine(context(sameLangTranslate), {
      preTranslation: true,
    });
    await sameLangEngine.load([
      { start: 0, end: 2, text: "你好世界，今天天气真不错。" },
      { start: 3, end: 5, text: "Good morning everyone." },
    ]);
    expect(sameLangTranslate).toHaveBeenCalledTimes(1);
    expect(sameLangTranslate).toHaveBeenCalledWith(
      "Good morning everyone.",
      "en",
      "zh-CN",
    );
    expect(sameLangEngine.bilingualCues[0]?.translation).toBeUndefined();
    expect(sameLangEngine.bilingualCues[1]?.translation).toBe(
      "译:Good morning everyone.",
    );
  });

  it("prioritizes playhead window [t-5s, t+60s] even in preTranslation mode and emits progressively", async () => {
    const order: string[] = [];
    const translateText = vi.fn(async (text: string) => {
      order.push(text);
      return `译:${text}`;
    });
    const engine = new SubtitleEngine(context(translateText), {
      preTranslation: true,
      rollingWindowSeconds: 60,
    });

    const emissions: number[] = [];
    engine.subscribe((cues) => {
      emissions.push(cues.filter((c) => c.translation !== undefined).length);
    });

    await engine.updateCurrentTime(300);
    await engine.load([
      { start: 0, end: 2, text: "Early 0." },
      { start: 10, end: 12, text: "Early 1." },
      { start: 296, end: 298, text: "Lookback." },
      { start: 300, end: 302, text: "Current 0." },
      { start: 310, end: 312, text: "Current 1." },
      { start: 320, end: 322, text: "Current 2." },
      { start: 330, end: 332, text: "Current 3." },
      { start: 500, end: 502, text: "Future." },
    ]);

    expect(order.slice(0, 4)).toEqual([
      "Current 0.",
      "Current 1.",
      "Current 2.",
      "Current 3.",
    ]);
    expect(order.indexOf("Lookback.")).toBeLessThan(order.indexOf("Early 0."));
    expect(order.indexOf("Future.")).toBeLessThan(order.indexOf("Early 0."));
    // Progressive emits: initial 0, intermediate batch(es), and final 8
    expect(emissions.some((count) => count > 0 && count < 8)).toBe(true);
    expect(emissions[emissions.length - 1]).toBe(8);
  });

  it("appends incremental cues without wiping existing translations or cache", async () => {
    const translateText = vi.fn(async (text: string) => `译:${text}`);
    const engine = new SubtitleEngine(context(translateText), {
      preTranslation: true,
    });

    await engine.load([
      { start: 0, end: 2, text: "Segment one." },
      { start: 2, end: 4, text: "Overlap cue." },
    ]);
    expect(translateText).toHaveBeenCalledTimes(2);

    await engine.appendCues([
      { start: 2, end: 4, text: "Overlap cue." },
      { start: 4, end: 6, text: "Segment two." },
    ]);
    expect(translateText).toHaveBeenCalledTimes(3);
    expect(engine.bilingualCues.map((c) => [c.text, c.translation])).toEqual([
      ["Segment one.", "译:Segment one."],
      ["Overlap cue.", "译:Overlap cue."],
      ["Segment two.", "译:Segment two."],
    ]);
  });

  it("stops retrying failed cues within the same pass, respects cooldown, and caps retries", async () => {
    vi.useFakeTimers();
    try {
      const translateText = vi.fn(async () => {
        throw new Error("API 429");
      });
      const engine = new SubtitleEngine(context(translateText), {
        preTranslation: true,
      });

      await engine.load([
        { start: 0, end: 2, text: "Fail one." },
        { start: 3, end: 5, text: "Fail two." },
      ]);
      // Resolves promptly with at most 1 attempt per cue in the initial pass.
      expect(translateText).toHaveBeenCalledTimes(2);
      expect(engine.bilingualCues.map((c) => c.translation)).toEqual([
        undefined,
        undefined,
      ]);

      // Immediate seek before cooldown expires does not re-hammer the API.
      await engine.updateCurrentTime(1);
      expect(translateText).toHaveBeenCalledTimes(2);

      // After cooldown expires, allows bounded retry up to MAX_RETRIES_PER_CUE.
      vi.advanceTimersByTime(FAILED_CUE_COOLDOWN_MS + 1);
      await engine.updateCurrentTime(1);
      expect(translateText).toHaveBeenCalledTimes(2 * MAX_RETRIES_PER_CUE);

      // Once retry cap is reached, further cooldowns do not retry again.
      vi.advanceTimersByTime(FAILED_CUE_COOLDOWN_MS * 2);
      await engine.updateCurrentTime(1);
      expect(translateText).toHaveBeenCalledTimes(2 * MAX_RETRIES_PER_CUE);
    } finally {
      vi.useRealTimers();
    }
  });
});
