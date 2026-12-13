import { afterEach, describe, expect, it, vi } from "vitest";

const messageListeners = new Set<(message: unknown) => unknown>();
const browserMock = vi.hoisted(() => ({
  runtime: {
    getURL: vi.fn((path: string) => `chrome-extension://test/${path}`),
    sendMessage: vi.fn(async () => ({})),
    onMessage: {
      addListener: vi.fn((listener: (message: unknown) => unknown) =>
        messageListeners.add(listener),
      ),
      removeListener: vi.fn((listener: (message: unknown) => unknown) =>
        messageListeners.delete(listener),
      ),
    },
  },
}));
vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import type { FeatureContext } from "../../src/content/features/context";
import {
  buildBilingualSrtWithBom,
  initSubtitles,
  isDomesticChineseVideoSite,
  TOGGLE_SUBTITLE_PRETRANSLATION_MESSAGE,
  YOUTUBE_INITIAL_CC_FALLBACK_DELAY_MS,
} from "../../src/content/features/subtitle";
import * as subtitleAdapters from "../../src/content/features/subtitle/adapters";
import { SubtitleEngine } from "../../src/content/features/subtitle/engine";

function setTestUrl(url: string): () => void {
  const original = window.location.href;
  const descriptor = Object.getOwnPropertyDescriptor(window, "location");
  Object.defineProperty(window, "location", {
    configurable: true,
    value: new URL(url),
  });
  return () => {
    if (descriptor) {
      Object.defineProperty(window, "location", descriptor);
    } else {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: new URL(original),
      });
    }
  };
}

function createPlayableVideo(): HTMLVideoElement {
  const container = document.createElement("div");
  const video = document.createElement("video");
  video.getBoundingClientRect = () =>
    ({
      width: 640,
      height: 360,
      top: 0,
      left: 0,
      right: 640,
      bottom: 360,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  Object.defineProperty(video, "readyState", { configurable: true, value: 2 });
  Object.defineProperty(video, "videoWidth", { configurable: true, value: 1280 });
  Object.defineProperty(video, "videoHeight", { configurable: true, value: 720 });
  container.append(video);
  document.body.append(container);
  return video;
}

afterEach(() => {
  vi.useRealTimers();
  messageListeners.clear();
  browserMock.runtime.sendMessage.mockClear();
  document.body.replaceChildren();
  document
    .querySelectorAll(
      '[data-imt="subtitle-overlay"], [data-byok="asr-toast"], [data-byok="video-asr-btn"], script[data-imt="subtitle-main"], style[data-imt="hide-native-captions"]',
    )
    .forEach((el) => el.remove());
  document.documentElement.removeAttribute("data-imt-hide-native-captions");
});

describe("subtitle feature initialization", () => {
  it("handles the pre-translation toggle message and persists it", () => {
    const dispose = initSubtitles({
      config: {
        subtitle: { youtube: true },
        sourceLanguage: "en",
        targetLanguage: "zh-CN",
      },
      translateText: vi.fn(),
    } as unknown as FeatureContext);
    for (const listener of messageListeners) {
      listener({ type: TOGGLE_SUBTITLE_PRETRANSLATION_MESSAGE });
    }
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "setConfig",
      patch: {
        subtitle: expect.objectContaining({ preTranslation: false }),
      },
    });
    dispose();
  });

  it("shifts subtitle timing offset without re-translating cached cues and guards editable inputs", async () => {
    const video = document.createElement("video");
    const trackEl = document.createElement("track");
    trackEl.kind = "subtitles";
    Object.defineProperty(trackEl, "track", {
      configurable: true,
      value: {
        mode: "showing",
        cues: {
          0: { id: "c1", startTime: 2, endTime: 4, text: "Hello world." },
          length: 1,
        },
      },
    });
    video.append(trackEl);
    document.body.append(video);

    const translateText = vi.fn(async (text: string) => `ZH:${text}`);
    const dispose = initSubtitles({
      config: {
        subtitle: { enabled: true, youtube: true, preTranslation: true, asrEnabled: false },
        sourceLanguage: "en",
        targetLanguage: "zh-CN",
      },
      translateText,
    } as unknown as FeatureContext);

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(translateText).toHaveBeenCalledTimes(1);

    const overlay = document.querySelector<HTMLElement>(
      '[data-imt="subtitle-overlay"]',
    );
    expect(overlay).not.toBeNull();
    const root = overlay!.shadowRoot!;

    // At t = 2.5s (original 2..4s), cue is visible with cached translation
    Object.defineProperty(video, "currentTime", { configurable: true, value: 2.5 });
    video.dispatchEvent(new Event("timeupdate"));
    expect(root.querySelector(".translation")?.textContent).toBe("ZH:Hello world.");

    // Shift +0.5s via Alt+] (cue now 2.5..4.5s -> at t = 2.2s hidden, at t = 4.2s visible)
    document.dispatchEvent(
      new KeyboardEvent("keydown", { altKey: true, code: "BracketRight", bubbles: true }),
    );
    expect(translateText).toHaveBeenCalledTimes(1);

    Object.defineProperty(video, "currentTime", { configurable: true, value: 2.2 });
    video.dispatchEvent(new Event("timeupdate"));
    expect((root.querySelector(".caption") as HTMLElement).hidden).toBe(true);

    Object.defineProperty(video, "currentTime", { configurable: true, value: 4.2 });
    video.dispatchEvent(new Event("timeupdate"));
    expect((root.querySelector(".caption") as HTMLElement).hidden).toBe(false);
    expect(root.querySelector(".translation")?.textContent).toBe("ZH:Hello world.");

    // Shortcuts fired inside an <input> must be ignored
    const input = document.createElement("input");
    document.body.append(input);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { altKey: true, code: "BracketRight", bubbles: true }),
    );
    // Offset remains +0.5s (4.2s still visible; if it shifted to +1.0s, 2.7s wouldn't show)
    Object.defineProperty(video, "currentTime", { configurable: true, value: 2.6 });
    video.dispatchEvent(new Event("timeupdate"));
    expect((root.querySelector(".caption") as HTMLElement).hidden).toBe(false);

    // Reset with Alt+\ back to 0s without calling translateText again
    document.dispatchEvent(
      new KeyboardEvent("keydown", { altKey: true, code: "Backslash", bubbles: true }),
    );
    expect(translateText).toHaveBeenCalledTimes(1);
    Object.defineProperty(video, "currentTime", { configurable: true, value: 2.2 });
    video.dispatchEvent(new Event("timeupdate"));
    expect((root.querySelector(".caption") as HTMLElement).hidden).toBe(false);

    // Bilingual SRT export includes UTF-8 BOM
    const srt = buildBilingualSrtWithBom([
      { id: "c1", start: 2, end: 4, text: "Hello world.", translation: "ZH:Hello world." },
    ]);
    expect(srt.startsWith("\uFEFF1\n00:00:02,000 --> 00:00:04,000\n")).toBe(true);
    expect(srt).toContain("Hello world.\nZH:Hello world.");

    dispose();
  });

  it("suppresses subtitles and AI 字幕 ASR overlay when hostname is in neverTranslateSites", () => {
    const restoreUrl = setTestUrl("https://www.youtube.com/watch?v=never123");
    try {
      createPlayableVideo();
      const dispose = initSubtitles({
        config: {
          subtitle: { enabled: true, youtube: true, asrEnabled: true },
          sourceLanguage: "auto",
          targetLanguage: "zh-CN",
          neverTranslateSites: ["www.youtube.com"],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(),
      } as unknown as FeatureContext);

      expect(document.querySelector('[data-byok="video-asr-btn"]')).toBeNull();
      expect(document.querySelector('script[data-imt="subtitle-main"]')).toBeNull();
      dispose();
    } finally {
      restoreUrl();
    }
  });

  it("does not mount AI 字幕 pill on bilibili.com and domestic CN sites for zh-CN unless alwaysTranslateSites overrides, while still mounting on YouTube", () => {
    expect(isDomesticChineseVideoSite("www.bilibili.com")).toBe(true);
    expect(isDomesticChineseVideoSite("v.qq.com")).toBe(true);
    expect(isDomesticChineseVideoSite("video.example.cn")).toBe(true);
    expect(isDomesticChineseVideoSite("www.youtube.com")).toBe(false);
    expect(isDomesticChineseVideoSite("www.nicovideo.jp")).toBe(false);

    // 1) Bilibili + zh-CN -> NO AI 字幕 pill
    const restoreBili = setTestUrl("https://www.bilibili.com/video/BV1test");
    try {
      createPlayableVideo();
      const disposeBili = initSubtitles({
        config: {
          subtitle: { enabled: true, youtube: true, asrEnabled: true },
          sourceLanguage: "auto",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(),
      } as unknown as FeatureContext);
      expect(document.querySelector('[data-byok="video-asr-btn"]')).toBeNull();
      disposeBili();

      // 2) Bilibili + zh-CN + alwaysTranslateSites override -> mounts AI 字幕 pill
      const disposeBiliAlways = initSubtitles({
        config: {
          subtitle: { enabled: true, youtube: true, asrEnabled: true },
          sourceLanguage: "auto",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: ["bilibili.com"],
        },
        translateText: vi.fn(),
      } as unknown as FeatureContext);
      expect(
        document.querySelector('[data-byok="video-asr-btn"]'),
      ).not.toBeNull();
      disposeBiliAlways();
    } finally {
      restoreBili();
      document.body.replaceChildren();
    }

    // 3) YouTube + zh-CN (even with zh-CN <html lang>) -> mounts AI 字幕 pill
    const prevLang = document.documentElement.lang;
    document.documentElement.lang = "zh-CN";
    const restoreYt = setTestUrl("https://www.youtube.com/watch?v=yt123");
    try {
      createPlayableVideo();
      const disposeYt = initSubtitles({
        config: {
          subtitle: { enabled: true, youtube: true, asrEnabled: true },
          sourceLanguage: "auto",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(),
      } as unknown as FeatureContext);
      expect(
        document.querySelector('[data-byok="video-asr-btn"]'),
      ).not.toBeNull();
      disposeYt();
    } finally {
      document.documentElement.lang = prevLang;
      restoreYt();
    }
  });

  it("triggers a one-shot YouTube caption probe after 2.5s when CC is already ON and captures ytInitialPlayerResponse tracks", async () => {
    vi.useFakeTimers();
    const restoreYt = setTestUrl("https://www.youtube.com/watch?v=abc123");
    const postSpy = vi.spyOn(window, "postMessage");
    try {
      createPlayableVideo();
      const ccBtn = document.createElement("button");
      ccBtn.className = "ytp-subtitles-button";
      ccBtn.setAttribute("aria-pressed", "true");
      document.body.append(ccBtn);

      const dispose = initSubtitles({
        config: {
          subtitle: {
            enabled: true,
            youtube: true,
            preTranslation: true,
            asrEnabled: false,
          },
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(async (text: string) => `ZH:${text}`),
      } as unknown as FeatureContext);

      // Mark the injected main-world script as loaded
      const script = document.querySelector<HTMLScriptElement>(
        'script[data-imt="subtitle-main"]',
      );
      expect(script).not.toBeNull();
      script!.dispatchEvent(new Event("load"));

      postSpy.mockClear();
      vi.advanceTimersByTime(YOUTUBE_INITIAL_CC_FALLBACK_DELAY_MS - 100);
      expect(postSpy).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: "probe-youtube-captions" }),
        "*",
      );

      vi.advanceTimersByTime(150);
      expect(postSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          source: "imt-subtitle-content",
          type: "probe-youtube-captions",
          videoId: "abc123",
        }),
        "*",
      );

      // Should NOT probe a second time for the same video
      postSpy.mockClear();
      vi.advanceTimersByTime(YOUTUBE_INITIAL_CC_FALLBACK_DELAY_MS * 2);
      expect(postSpy).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: "probe-youtube-captions" }),
        "*",
      );

      dispose();
    } finally {
      postSpy.mockRestore();
      restoreYt();
    }
  });

  it("does not trigger YouTube caption probe when CC button aria-pressed is false", () => {
    vi.useFakeTimers();
    const restoreYt = setTestUrl("https://www.youtube.com/watch?v=ccoff99");
    const postSpy = vi.spyOn(window, "postMessage");
    try {
      createPlayableVideo();
      const ccBtn = document.createElement("button");
      ccBtn.className = "ytp-subtitles-button";
      ccBtn.setAttribute("aria-pressed", "false");
      document.body.append(ccBtn);

      const dispose = initSubtitles({
        config: {
          subtitle: {
            enabled: true,
            youtube: true,
            preTranslation: true,
            asrEnabled: false,
          },
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(),
      } as unknown as FeatureContext);

      const script = document.querySelector<HTMLScriptElement>(
        'script[data-imt="subtitle-main"]',
      );
      script?.dispatchEvent(new Event("load"));
      postSpy.mockClear();

      vi.advanceTimersByTime(YOUTUBE_INITIAL_CC_FALLBACK_DELAY_MS * 3);
      expect(postSpy).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: "probe-youtube-captions" }),
        "*",
      );
      dispose();
    } finally {
      postSpy.mockRestore();
      restoreYt();
    }
  });

  it("replays a captured subtitle track once <video> mounts asynchronously", async () => {
    const restoreYt = setTestUrl("https://www.youtube.com/watch?v=latevid1");
    try {
      const translateText = vi.fn(async (text: string) => `ZH:${text}`);
      const dispose = initSubtitles({
        config: {
          subtitle: {
            enabled: true,
            youtube: true,
            preTranslation: true,
            asrEnabled: false,
          },
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText,
      } as unknown as FeatureContext);

      // Capture arrives BEFORE <video> is in the DOM
      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          data: {
            source: "imt-subtitle-main",
            type: "captured",
            capture: {
              adapterId: "youtube",
              format: "auto",
              url: "https://www.youtube.com/api/timedtext?v=latevid1&lang=en&fmt=json3",
              body: JSON.stringify({
                events: [
                  {
                    tStartMs: 1000,
                    dDurationMs: 2000,
                    segs: [{ utf8: "Early caption cue" }],
                  },
                ],
              }),
            },
          },
        }),
      );

      expect(document.querySelector('[data-imt="subtitle-overlay"]')).toBeNull();

      // Now <video> mounts dynamically
      createPlayableVideo();
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(
        document.querySelector('[data-imt="subtitle-overlay"]'),
      ).not.toBeNull();
      expect(translateText).toHaveBeenCalledTimes(1);

      dispose();
    } finally {
      restoreYt();
    }
  });

  it("excludes decorative muted autoplay loop videos from ASR pill and cleans up detached SPA video sessions", async () => {
    const restoreUrl = setTestUrl("https://www.twitch.tv/videos/98765");
    try {
      const decorative = createPlayableVideo();
      decorative.loop = true;
      decorative.muted = true;
      decorative.controls = false;

      const normal = createPlayableVideo();
      const trackEl = document.createElement("track");
      trackEl.kind = "subtitles";
      Object.defineProperty(trackEl, "track", {
        configurable: true,
        value: {
          mode: "showing",
          cues: {
            0: { id: "c1", startTime: 0, endTime: 2, text: "Stream caption." },
            length: 1,
          },
        },
      });
      normal.append(trackEl);

      const dispose = initSubtitles({
        config: {
          subtitle: {
            enabled: true,
            youtube: true,
            preTranslation: true,
            asrEnabled: true,
          },
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(async (text: string) => `ZH:${text}`),
      } as unknown as FeatureContext);

      // Only the non-decorative video gets an ASR pill
      expect(document.querySelectorAll('[data-byok="video-asr-btn"]')).toHaveLength(1);
      expect(document.querySelector('[data-imt="subtitle-overlay"]')).not.toBeNull();

      // Detaching the <video> on a non-YouTube SPA disposes the subtitle session & overlay
      normal.remove();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(document.querySelector('[data-imt="subtitle-overlay"]')).toBeNull();

      dispose();
    } finally {
      restoreUrl();
    }
  });

  it("hides native YouTube .ytp-caption-window-container while active and restores it on hide/dispose", async () => {
    const restoreYt = setTestUrl("https://www.youtube.com/watch?v=nativecc1");
    try {
      const video = createPlayableVideo();
      const nativeContainer = document.createElement("div");
      nativeContainer.className = "ytp-caption-window-container";
      document.body.append(nativeContainer);

      const dispose = initSubtitles({
        config: {
          subtitle: { enabled: true, youtube: true, preTranslation: true, asrEnabled: false },
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(async (text: string) => `ZH:${text}`),
      } as unknown as FeatureContext);

      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          data: {
            source: "imt-subtitle-main",
            type: "captured",
            capture: {
              adapterId: "youtube",
              format: "auto",
              url: "https://www.youtube.com/api/timedtext?v=nativecc1&lang=en&fmt=json3",
              body: JSON.stringify({
                events: [
                  { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: "Hello native captions" }] },
                ],
              }),
            },
          },
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(
        document.documentElement.getAttribute("data-imt-hide-native-captions"),
      ).toBe("true");
      const hideStyle = document.querySelector<HTMLStyleElement>(
        'style[data-imt="hide-native-captions"]',
      );
      expect(hideStyle).not.toBeNull();
      expect(hideStyle!.textContent).toContain(".ytp-caption-window-container");

      // Hiding via Alt+Shift+S immediately restores native captions
      Object.defineProperty(video, "currentTime", { configurable: true, value: 0.5 });
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          altKey: true,
          shiftKey: true,
          code: "KeyS",
          bubbles: true,
        }),
      );
      expect(
        document.documentElement.getAttribute("data-imt-hide-native-captions"),
      ).toBeNull();
      expect(
        document.querySelector('style[data-imt="hide-native-captions"]'),
      ).toBeNull();

      // Toggling back ON suppresses native captions again
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          altKey: true,
          shiftKey: true,
          code: "KeyS",
          bubbles: true,
        }),
      );
      expect(
        document.documentElement.getAttribute("data-imt-hide-native-captions"),
      ).toBe("true");

      // Disposing restores native captions cleanly
      dispose();
      expect(
        document.documentElement.getAttribute("data-imt-hide-native-captions"),
      ).toBeNull();
      expect(
        document.querySelector('style[data-imt="hide-native-captions"]'),
      ).toBeNull();
    } finally {
      restoreYt();
    }
  });

  it("skips same-language Chinese / Traditional Chinese / YouTube tlang=zh-Hant tracks without creating an overlay", async () => {
    const restoreYt = setTestUrl("https://www.youtube.com/watch?v=samelang1");
    try {
      createPlayableVideo();
      const translateText = vi.fn(async (text: string) => `ZH:${text}`);
      const dispose = initSubtitles({
        config: {
          subtitle: { enabled: true, youtube: true, preTranslation: true, asrEnabled: false },
          sourceLanguage: "auto",
          targetLanguage: "zh-CN",
          translationLanguagePairs: [],
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText,
      } as unknown as FeatureContext);

      // 1) English track mounts an overlay first
      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          data: {
            source: "imt-subtitle-main",
            type: "captured",
            capture: {
              adapterId: "youtube",
              format: "auto",
              url: "https://www.youtube.com/api/timedtext?v=samelang1&lang=en&fmt=json3",
              body: JSON.stringify({
                events: [
                  { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: "Welcome to the talk." }] },
                ],
              }),
            },
          },
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(document.querySelector('[data-imt="subtitle-overlay"]')).not.toBeNull();
      expect(translateText).toHaveBeenCalledTimes(1);

      // 2) User switches YouTube CC to auto-translated Traditional Chinese (tlang=zh-Hant)
      // Must skip translation AND dispose the previous English overlay so native Chinese shows cleanly
      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          data: {
            source: "imt-subtitle-main",
            type: "captured",
            capture: {
              adapterId: "youtube",
              format: "auto",
              url: "https://www.youtube.com/api/timedtext?v=samelang1&lang=en&tlang=zh-Hant&fmt=json3",
              body: JSON.stringify({
                events: [
                  { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: "歡迎來到這場演講。" }] },
                ],
              }),
            },
          },
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(document.querySelector('[data-imt="subtitle-overlay"]')).toBeNull();
      expect(
        document.documentElement.getAttribute("data-imt-hide-native-captions"),
      ).toBeNull();
      expect(translateText).toHaveBeenCalledTimes(1);

      // 3) Direct Traditional Chinese cues without URL lang metadata also skipped via cue text detection
      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          data: {
            source: "imt-subtitle-main",
            type: "captured",
            capture: {
              adapterId: "youtube",
              format: "auto",
              url: "https://www.youtube.com/api/timedtext?v=samelang1&fmt=json3",
              body: JSON.stringify({
                events: [
                  { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: "這是繁體中文字幕測試內容。" }] },
                ],
              }),
            },
          },
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(document.querySelector('[data-imt="subtitle-overlay"]')).toBeNull();
      expect(translateText).toHaveBeenCalledTimes(1);

      dispose();
    } finally {
      restoreYt();
    }
  });

  it("syncs YouTube CC aria-pressed, supports close button, and never resurrects hidden subtitles on refetch", async () => {
    const restoreYt = setTestUrl("https://www.youtube.com/watch?v=ccsync1");
    try {
      const video = createPlayableVideo();
      const ccBtn = document.createElement("button");
      ccBtn.className = "ytp-subtitles-button";
      ccBtn.setAttribute("aria-pressed", "true");
      document.body.append(ccBtn);

      const dispose = initSubtitles({
        config: {
          subtitle: { enabled: true, youtube: true, preTranslation: true, asrEnabled: false },
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(async (text: string) => `ZH:${text}`),
      } as unknown as FeatureContext);

      const payload = JSON.stringify({
        events: [
          { tStartMs: 0, dDurationMs: 3000, segs: [{ utf8: "First caption line" }] },
        ],
      });
      const emitCapture = (body = payload) => {
        window.dispatchEvent(
          new MessageEvent("message", {
            source: window,
            data: {
              source: "imt-subtitle-main",
              type: "captured",
              capture: {
                adapterId: "youtube",
                format: "auto",
                url: "https://www.youtube.com/api/timedtext?v=ccsync1&lang=en&fmt=json3",
                body,
              },
            },
          }),
        );
      };

      emitCapture();
      await new Promise((resolve) => setTimeout(resolve, 10));
      const overlay = document.querySelector<HTMLElement>(
        '[data-imt="subtitle-overlay"]',
      )!;
      expect(overlay).not.toBeNull();
      expect(overlay.style.display).toBe("");

      // Turning YouTube CC OFF hides our overlay and restores native captions
      ccBtn.setAttribute("aria-pressed", "false");
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(overlay.style.display).toBe("none");
      expect(
        document.documentElement.getAttribute("data-imt-hide-native-captions"),
      ).toBeNull();

      // Refetching the exact same cues OR a quality-switch refetch must NOT resurrect subtitles!
      emitCapture();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(overlay.style.display).toBe("none");

      emitCapture(
        JSON.stringify({
          events: [
            { tStartMs: 0, dDurationMs: 3000, segs: [{ utf8: "Refetched caption line" }] },
          ],
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
      const nextOverlay = document.querySelector<HTMLElement>(
        '[data-imt="subtitle-overlay"]',
      )!;
      expect(nextOverlay.style.display).toBe("none");

      // Turning YouTube CC back ON clears userHidden and restores overlay
      ccBtn.setAttribute("aria-pressed", "true");
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(nextOverlay.style.display).toBe("");

      // Clicking the hover close button (×) hides the overlay and sets userHidden
      Object.defineProperty(video, "currentTime", { configurable: true, value: 1 });
      video.dispatchEvent(new Event("timeupdate"));
      const closeBtn = nextOverlay.shadowRoot!.querySelector<HTMLButtonElement>(
        ".close-btn",
      );
      expect(closeBtn).not.toBeNull();
      closeBtn!.click();
      expect(nextOverlay.style.display).toBe("none");

      dispose();
    } finally {
      restoreYt();
    }
  });

  it("updates renderer style in-place via .refresh() without disposing the active session", async () => {
    const video = createPlayableVideo();
    const trackEl = document.createElement("track");
    trackEl.kind = "subtitles";
    Object.defineProperty(trackEl, "track", {
      configurable: true,
      value: {
        mode: "showing",
        cues: {
          0: { id: "c1", startTime: 0, endTime: 4, text: "Style refresh check." },
          length: 1,
        },
      },
    });
    video.append(trackEl);

    const ctx = {
      config: {
        subtitle: {
          enabled: true,
          youtube: true,
          preTranslation: true,
          asrEnabled: false,
          fontSize: 20,
          mode: "bilingual",
        },
        sourceLanguage: "en",
        targetLanguage: "zh-CN",
      },
      translateText: vi.fn(async (text: string) => `ZH:${text}`),
    } as unknown as FeatureContext;

    const dispose = initSubtitles(ctx);
    await new Promise((resolve) => setTimeout(resolve, 10));

    const overlayBefore = document.querySelector<HTMLElement>(
      '[data-imt="subtitle-overlay"]',
    );
    expect(overlayBefore).not.toBeNull();
    expect(ctx.translateText).toHaveBeenCalledTimes(1);

    // Mutate config style and call refresh()
    ctx.config.subtitle = {
      ...ctx.config.subtitle,
      fontSize: 30,
      mode: "translation-only",
    };
    dispose.refresh?.();

    const overlayAfter = document.querySelector<HTMLElement>(
      '[data-imt="subtitle-overlay"]',
    );
    expect(overlayAfter).toBe(overlayBefore);
    const caption = overlayAfter!.shadowRoot!.querySelector<HTMLElement>(".caption")!;
    expect(caption.style.fontSize).toBe("30px");
    // Translation cache preserved, no re-translation triggered
    expect(ctx.translateText).toHaveBeenCalledTimes(1);

    dispose();
  });

  it("rejects mismatched YouTube ad ?v= captures and temporarily hides overlay during .ad-showing", async () => {
    const restoreYt = setTestUrl("https://www.youtube.com/watch?v=mainVid1");
    try {
      const player = document.createElement("div");
      player.id = "movie_player";
      player.className = "html5-video-player";
      const video = document.createElement("video");
      player.append(video);
      document.body.append(player);

      const translateText = vi.fn(async (text: string) => `ZH:${text}`);
      const dispose = initSubtitles({
        config: {
          subtitle: { enabled: true, youtube: true, preTranslation: true, asrEnabled: false },
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText,
      } as unknown as FeatureContext);

      // 1) Ad capture with different ?v= must be ignored completely
      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          data: {
            source: "imt-subtitle-main",
            type: "captured",
            capture: {
              adapterId: "youtube",
              format: "auto",
              url: "https://www.youtube.com/api/timedtext?v=adVideo999&lang=en&fmt=json3",
              body: JSON.stringify({
                events: [
                  { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: "Buy this product now!" }] },
                ],
              }),
            },
          },
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(document.querySelector('[data-imt="subtitle-overlay"]')).toBeNull();
      expect(translateText).not.toHaveBeenCalled();

      // 2) Main video capture mounts normally
      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          data: {
            source: "imt-subtitle-main",
            type: "captured",
            capture: {
              adapterId: "youtube",
              format: "auto",
              url: "https://www.youtube.com/api/timedtext?v=mainVid1&lang=en&fmt=json3",
              body: JSON.stringify({
                events: [
                  { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: "Real video line" }] },
                ],
              }),
            },
          },
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
      const overlay = document.querySelector<HTMLElement>(
        '[data-imt="subtitle-overlay"]',
      )!;
      expect(overlay.style.display).toBe("");

      // 3) Mid-roll ad starts (.ad-showing added) -> temporarily hides overlay
      player.classList.add("ad-showing");
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(overlay.style.display).toBe("none");

      // 4) Ad ends (.ad-showing removed) -> automatically restores overlay since userHidden is false
      player.classList.remove("ad-showing");
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(overlay.style.display).toBe("");

      dispose();
    } finally {
      restoreYt();
    }
  });

  it("cleans up non-YouTube SPA sessions on URL change or video emptied with new currentSrc", async () => {
    const restoreUrl = setTestUrl("https://www.twitch.tv/videos/111");
    try {
      const video = createPlayableVideo();
      Object.defineProperty(video, "currentSrc", {
        configurable: true,
        writable: true,
        value: "https://cdn.twitch.tv/v1.m3u8",
      });
      const trackEl = document.createElement("track");
      trackEl.kind = "subtitles";
      Object.defineProperty(trackEl, "track", {
        configurable: true,
        value: {
          mode: "showing",
          cues: {
            0: { id: "c1", startTime: 0, endTime: 2, text: "First stream cue." },
            length: 1,
          },
        },
      });
      video.append(trackEl);

      const dispose = initSubtitles({
        config: {
          subtitle: { enabled: true, youtube: true, preTranslation: true, asrEnabled: false },
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(async (text: string) => `ZH:${text}`),
      } as unknown as FeatureContext);

      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(document.querySelector('[data-imt="subtitle-overlay"]')).not.toBeNull();

      // Firing `emptied` after currentSrc changes disposes the stale session
      (video as unknown as { currentSrc: string }).currentSrc =
        "https://cdn.twitch.tv/v2.m3u8";
      video.dispatchEvent(new Event("emptied"));
      expect(document.querySelector('[data-imt="subtitle-overlay"]')).toBeNull();

      // Re-mount a new session via another track element, then navigate URL via popstate
      const trackEl2 = document.createElement("track");
      trackEl2.kind = "subtitles";
      Object.defineProperty(trackEl2, "track", {
        configurable: true,
        value: {
          mode: "showing",
          cues: {
            0: { id: "c2", startTime: 0, endTime: 2, text: "Second stream cue." },
            length: 1,
          },
        },
      });
      video.append(trackEl2);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(document.querySelector('[data-imt="subtitle-overlay"]')).not.toBeNull();

      const restoreUrl2 = setTestUrl("https://www.twitch.tv/videos/222");
      try {
        window.dispatchEvent(new Event("popstate"));
        expect(document.querySelector('[data-imt="subtitle-overlay"]')).toBeNull();
      } finally {
        restoreUrl2();
      }

      dispose();
    } finally {
      restoreUrl();
    }
  });

  it("appends incremental HLS/live segments via engine.appendCues without tearing down the session", async () => {
    const video = createPlayableVideo();
    let emitTrack: ((track: subtitleAdapters.SubtitleCueTrack) => void) | undefined;

    const adapterSpy = vi
      .spyOn(subtitleAdapters, "matchingSubtitleAdapters")
      .mockReturnValue([
        {
          id: "hls-live",
          capturePatterns: [],
          matches: () => true,
          hook: () => ({
            subscribe: (listener) => {
              emitTrack = listener;
              return () => undefined;
            },
          }),
        },
      ]);

    const appendSpy = vi.spyOn(SubtitleEngine.prototype, "appendCues");

    try {
      const dispose = initSubtitles({
        config: {
          subtitle: { enabled: true, youtube: true, preTranslation: true, asrEnabled: false },
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(async (text: string) => `ZH:${text}`),
      } as unknown as FeatureContext);

      expect(emitTrack).toBeDefined();
      emitTrack!({
        adapterId: "hls-live",
        media: video,
        cues: [{ id: "1", start: 0, end: 2, text: "Segment one." }],
      });
      await new Promise((resolve) => setTimeout(resolve, 10));
      const overlayBefore = document.querySelector('[data-imt="subtitle-overlay"]');
      expect(overlayBefore).not.toBeNull();

      // Emit an incremental segment on the same media + adapterId
      emitTrack!({
        adapterId: "hls-live",
        media: video,
        cues: [{ id: "2", start: 2, end: 4, text: "Segment two." }],
        isIncremental: true,
      });
      await new Promise((resolve) => setTimeout(resolve, 10));

      const overlayAfter = document.querySelector('[data-imt="subtitle-overlay"]');
      expect(overlayAfter).toBe(overlayBefore);
      expect(appendSpy).toHaveBeenCalledWith([
        { id: "2", start: 2, end: 4, text: "Segment two." },
      ]);

      dispose();
    } finally {
      adapterSpy.mockRestore();
      appendSpy.mockRestore();
    }
  });

  it("toggles existing native subtitle session from ASR pill, skips YouTube inline previews, and restores container inline position on dispose", async () => {
    const restoreYt = setTestUrl("https://www.youtube.com/watch?v=asrpill1#top");
    try {
      // YouTube homepage inline preview should NOT get an ASR pill
      const inlinePreview = document.createElement("div");
      inlinePreview.id = "inline-preview-player";
      const previewVideo = document.createElement("video");
      previewVideo.getBoundingClientRect = () =>
        ({
          width: 480,
          height: 270,
          top: 0,
          left: 0,
          right: 480,
          bottom: 270,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect;
      Object.defineProperty(previewVideo, "readyState", { configurable: true, value: 2 });
      inlinePreview.append(previewVideo);
      document.body.append(inlinePreview);

      // Main playable video in a static-positioned container
      const video = createPlayableVideo();
      const container = video.parentElement!;
      container.style.position = "static";

      const dispose = initSubtitles({
        config: {
          subtitle: { enabled: true, youtube: true, preTranslation: true, asrEnabled: true },
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(async (text: string) => `ZH:${text}`),
      } as unknown as FeatureContext);

      // Only the main video gets an ASR pill (inline preview skipped)
      const asrHosts = document.querySelectorAll('[data-byok="video-asr-btn"]');
      expect(asrHosts).toHaveLength(1);
      expect(container.style.position).toBe("relative");

      // Load native YouTube captions
      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          data: {
            source: "imt-subtitle-main",
            type: "captured",
            capture: {
              adapterId: "youtube",
              format: "auto",
              url: "https://www.youtube.com/api/timedtext?v=asrpill1&lang=en&fmt=json3",
              body: JSON.stringify({
                events: [
                  { tStartMs: 0, dDurationMs: 3000, segs: [{ utf8: "Native subtitle line" }] },
                ],
              }),
            },
          },
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));

      const overlay = document.querySelector<HTMLElement>(
        '[data-imt="subtitle-overlay"]',
      )!;
      expect(overlay.style.display).toBe("");

      // Clicking the ASR pill while native session exists hides subtitles instead of launching Whisper ASR
      const pillBtn = asrHosts[0]!.shadowRoot!.querySelector<HTMLButtonElement>(
        ".asr-pill",
      )!;
      pillBtn.click();
      expect(overlay.style.display).toBe("none");
      expect(pillBtn.dataset.state).toBe("hidden");

      // Clicking again restores native subtitle visibility
      pillBtn.click();
      expect(overlay.style.display).toBe("");
      expect(pillBtn.dataset.state).toBe("active");

      // Disposing restores original inline position on container
      dispose();
      expect(container.style.position).toBe("static");
    } finally {
      restoreYt();
    }
  });

  it("hides caption box in translation-only mode when translation is empty and supports Shadow DOM fullscreen", async () => {
    const hostDiv = document.createElement("div");
    const shadow = hostDiv.attachShadow({ mode: "open" });
    const video = document.createElement("video");
    shadow.append(video);
    document.body.append(hostDiv);

    const { SubtitleRenderer, isDescendantThroughShadow } = await import(
      "../../src/content/features/subtitle/renderer"
    );
    const { DEFAULT_SUBTITLE_CONFIG } = await import(
      "../../src/shared/subtitle-types"
    );

    expect(isDescendantThroughShadow(hostDiv, video)).toBe(true);

    const renderer = new SubtitleRenderer(video, {
      ...DEFAULT_SUBTITLE_CONFIG,
      mode: "translation-only",
    });
    renderer.setCues([{ start: 0, end: 3, text: "Untranslated line" }]);
    renderer.renderAt(1, true);
    const captionBox = renderer.host.shadowRoot!.querySelector<HTMLElement>(
      ".caption",
    )!;
    // No empty dark pill when translation-only mode has no translation yet
    expect(captionBox.hidden).toBe(true);

    // Once translation arrives, box becomes visible
    renderer.setCues([
      { start: 0, end: 3, text: "Untranslated line", translation: "已译字幕" },
    ]);
    renderer.renderAt(1, true);
    expect(captionBox.hidden).toBe(false);

    // Shadow DOM fullscreen mounts overlay inside fullscreen host
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      value: hostDiv,
    });
    try {
      renderer.setVisible(true);
      expect(renderer.host.parentElement).toBe(hostDiv);
    } finally {
      Object.defineProperty(document, "fullscreenElement", {
        configurable: true,
        value: null,
      });
      renderer.dispose();
    }
  });

  it("preserves YouTube session across mid-roll ad blob: emptied swaps and resets stale ad state on navigation", async () => {
    const restoreYt = setTestUrl("https://www.youtube.com/watch?v=midroll1");
    try {
      const player = document.createElement("div");
      player.id = "movie_player";
      player.className = "html5-video-player";
      const video = document.createElement("video");
      Object.defineProperty(video, "currentSrc", {
        configurable: true,
        writable: true,
        value: "blob:https://www.youtube.com/main-stream-1",
      });
      player.append(video);
      document.body.append(player);

      const dispose = initSubtitles({
        config: {
          subtitle: { enabled: true, youtube: true, preTranslation: true, asrEnabled: false },
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(async (text: string) => `ZH:${text}`),
      } as unknown as FeatureContext);

      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          data: {
            source: "imt-subtitle-main",
            type: "captured",
            capture: {
              adapterId: "youtube",
              format: "auto",
              url: "https://www.youtube.com/api/timedtext?v=midroll1&lang=en&fmt=json3",
              body: JSON.stringify({
                events: [
                  { tStartMs: 0, dDurationMs: 4000, segs: [{ utf8: "Main video dialogue" }] },
                ],
              }),
            },
          },
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
      const overlay = document.querySelector<HTMLElement>(
        '[data-imt="subtitle-overlay"]',
      )!;
      expect(overlay).not.toBeNull();
      expect(overlay.style.display).toBe("");

      // Simulate YouTube mid-roll ad: MSE blob: swap triggers `emptied` + `.ad-showing` added
      player.classList.add("ad-showing");
      (video as unknown as { currentSrc: string }).currentSrc =
        "blob:https://www.youtube.com/ad-stream-99";
      video.dispatchEvent(new Event("emptied"));
      await new Promise((resolve) => setTimeout(resolve, 10));

      // Overlay must still exist (NOT disposed) and be temporarily hidden
      expect(document.querySelector('[data-imt="subtitle-overlay"]')).toBe(overlay);
      expect(overlay.style.display).toBe("none");

      // Ad finishes: MSE swaps back to main blob: + `.ad-showing` removed
      (video as unknown as { currentSrc: string }).currentSrc =
        "blob:https://www.youtube.com/main-stream-2";
      video.dispatchEvent(new Event("emptied"));
      player.classList.remove("ad-showing");
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(document.querySelector('[data-imt="subtitle-overlay"]')).toBe(overlay);
      expect(overlay.style.display).toBe("");

      // Navigate while ad is showing to a Shorts URL without ad-showing -> ad flag resets cleanly
      player.classList.add("ad-showing");
      await new Promise((resolve) => setTimeout(resolve, 10));
      const shortsPlayer = document.createElement("div");
      shortsPlayer.id = "shorts-player";
      const shortsVideo = document.createElement("video");
      shortsPlayer.append(shortsVideo);
      document.body.append(shortsPlayer);

      const restoreShorts = setTestUrl("https://www.youtube.com/shorts/shortVid9");
      try {
        window.dispatchEvent(new Event("yt-navigate-finish"));
        window.dispatchEvent(
          new MessageEvent("message", {
            source: window,
            data: {
              source: "imt-subtitle-main",
              type: "captured",
              capture: {
                adapterId: "youtube",
                format: "auto",
                url: "https://www.youtube.com/api/timedtext?v=shortVid9&lang=en&fmt=json3",
                body: JSON.stringify({
                  events: [
                    { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: "Short clip caption" }] },
                  ],
                }),
              },
            },
          }),
        );
        await new Promise((resolve) => setTimeout(resolve, 10));
        const shortsOverlay = document.querySelector<HTMLElement>(
          '[data-imt="subtitle-overlay"]',
        )!;
        expect(shortsOverlay).not.toBeNull();
        expect(shortsOverlay.style.display).toBe("");

        // Ad on #shorts-player temporarily hides the Shorts overlay
        shortsPlayer.classList.add("ad-showing");
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(shortsOverlay.style.display).toBe("none");
        shortsPlayer.classList.remove("ad-showing");
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(shortsOverlay.style.display).toBe("");
      } finally {
        restoreShorts();
      }

      dispose();
    } finally {
      restoreYt();
    }
  });

  it("keeps ASR pill synced with external hide/show and starts Whisper ASR after native session is disposed", async () => {
    const restoreYt = setTestUrl("https://www.youtube.com/watch?v=asrsync1");
    const mockPort = {
      postMessage: vi.fn(),
      disconnect: vi.fn(),
      onMessage: { addListener: vi.fn() },
      onDisconnect: { addListener: vi.fn() },
    };
    const prevChrome = (globalThis as unknown as { chrome?: unknown }).chrome;
    (globalThis as unknown as { chrome?: unknown }).chrome = {
      runtime: { connect: vi.fn(() => mockPort) },
    };
    try {
      createPlayableVideo();
      const dispose = initSubtitles({
        config: {
          subtitle: { enabled: true, youtube: true, preTranslation: true, asrEnabled: true },
          sourceLanguage: "auto",
          targetLanguage: "zh-CN",
          translationLanguagePairs: [],
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(async (text: string) => `ZH:${text}`),
      } as unknown as FeatureContext);

      const pillBtn = document
        .querySelector('[data-byok="video-asr-btn"]')!
        .shadowRoot!.querySelector<HTMLButtonElement>(".asr-pill")!;

      // Load native English captions
      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          data: {
            source: "imt-subtitle-main",
            type: "captured",
            capture: {
              adapterId: "youtube",
              format: "auto",
              url: "https://www.youtube.com/api/timedtext?v=asrsync1&lang=en&fmt=json3",
              body: JSON.stringify({
                events: [
                  { tStartMs: 0, dDurationMs: 3000, segs: [{ utf8: "English caption" }] },
                ],
              }),
            },
          },
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
      const overlay = document.querySelector<HTMLElement>(
        '[data-imt="subtitle-overlay"]',
      )!;

      // Toggle off then on via pill -> state.status is "active"
      pillBtn.click();
      expect(overlay.style.display).toBe("none");
      pillBtn.click();
      expect(overlay.style.display).toBe("");
      expect(pillBtn.dataset.state).toBe("active");

      // User externally hides overlay via close (×) button -> pill still says "active",
      // next click MUST sync with actual session visibility (false) and restore it!
      overlay.shadowRoot!.querySelector<HTMLButtonElement>(".close-btn")!.click();
      expect(overlay.style.display).toBe("none");
      pillBtn.click();
      expect(overlay.style.display).toBe("");
      expect(pillBtn.dataset.state).toBe("active");

      // User switches YouTube CC to Chinese -> same-language skip disposes native session
      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          data: {
            source: "imt-subtitle-main",
            type: "captured",
            capture: {
              adapterId: "youtube",
              format: "auto",
              url: "https://www.youtube.com/api/timedtext?v=asrsync1&lang=zh-CN&fmt=json3",
              body: JSON.stringify({
                events: [
                  { tStartMs: 0, dDurationMs: 3000, segs: [{ utf8: "中文字幕内容" }] },
                ],
              }),
            },
          },
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(document.querySelector('[data-imt="subtitle-overlay"]')).toBeNull();

      // Now clicking pill MUST launch Whisper ASR instead of falsely toggling a nonexistent session
      pillBtn.click();
      expect(mockPort.postMessage).toHaveBeenCalledTimes(1);

      dispose();
    } finally {
      (globalThis as unknown as { chrome?: unknown }).chrome = prevChrome;
      restoreYt();
    }
  });

  it("seeds initial playhead before engine.load on paused mid-stream videos and guards unchanged CC clicks", async () => {
    const restoreYt = setTestUrl("https://www.youtube.com/watch?v=seekseed1&t=1800");
    const updateTimeSpy = vi.spyOn(SubtitleEngine.prototype, "updateCurrentTime");
    const loadSpy = vi.spyOn(SubtitleEngine.prototype, "load");
    try {
      const video = createPlayableVideo();
      Object.defineProperty(video, "currentTime", { configurable: true, value: 1800 });
      const ccBtn = document.createElement("button");
      ccBtn.className = "ytp-subtitles-button";
      ccBtn.setAttribute("aria-pressed", "true");
      document.body.append(ccBtn);

      const dispose = initSubtitles({
        config: {
          subtitle: { enabled: true, youtube: true, preTranslation: true, asrEnabled: false },
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          neverTranslateSites: [],
          alwaysTranslateSites: [],
        },
        translateText: vi.fn(async (text: string) => `ZH:${text}`),
      } as unknown as FeatureContext);

      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          data: {
            source: "imt-subtitle-main",
            type: "captured",
            capture: {
              adapterId: "youtube",
              format: "auto",
              url: "https://www.youtube.com/api/timedtext?v=seekseed1&lang=en&fmt=json3",
              body: JSON.stringify({
                events: [
                  { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: "Opening line" }] },
                  { tStartMs: 1800000, dDurationMs: 2000, segs: [{ utf8: "Half-hour line" }] },
                ],
              }),
            },
          },
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));

      // updateCurrentTime(1800) must be called BEFORE load()
      expect(updateTimeSpy).toHaveBeenCalledWith(1800);
      expect(updateTimeSpy.mock.invocationCallOrder[0]!).toBeLessThan(
        loadSpy.mock.invocationCallOrder[0]!,
      );

      // Hide overlay via close button (userHidden = true), then click CC button without aria-pressed changing:
      // must NOT resurrect the hidden overlay!
      const overlay = document.querySelector<HTMLElement>(
        '[data-imt="subtitle-overlay"]',
      )!;
      overlay.shadowRoot!.querySelector<HTMLButtonElement>(".close-btn")!.click();
      expect(overlay.style.display).toBe("none");
      ccBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(overlay.style.display).toBe("none");

      dispose();
    } finally {
      updateTimeSpy.mockRestore();
      loadSpy.mockRestore();
      restoreYt();
    }
  });
});
