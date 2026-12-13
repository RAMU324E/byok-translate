import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const connectMock = vi.hoisted(() => vi.fn());
vi.mock("webextension-polyfill", () => ({
  default: {
    runtime: {
      connect: connectMock,
    },
  },
}));

import {
  TRANSLATE_PORT_NAME,
  type ContentTranslatePort,
  type TranslatePortRequest,
  type TranslatePortResponse,
} from "../../../shared/messages";
import type { FeatureContext } from "../context";
import {
  extractLiveCaptionText,
  initLiveDomSubtitles,
  LIVE_CAPTION_ATTR,
  LIVE_CAPTION_ERROR_COOLDOWN_MS,
  LIVE_CAPTION_STYLE_VALUE,
  LIVE_CAPTION_VALUE,
  LIVE_SUBTITLE_RULES,
  matchLiveSubtitleRule,
  safeQuerySelectorAll,
} from "./live-dom";

interface MockPortHarness {
  port: ContentTranslatePort;
  sent: TranslatePortRequest[];
  disconnect: ReturnType<typeof vi.fn>;
  emitMessage(msg: TranslatePortResponse): void;
  emitDisconnect(): void;
}

function createMockPort(
  autoRespond?: (
    req: Extract<TranslatePortRequest, { type: "translate" }>,
  ) => string,
): MockPortHarness {
  const messageListeners = new Set<(msg: TranslatePortResponse) => void>();
  const disconnectListeners = new Set<() => void>();
  const sent: TranslatePortRequest[] = [];
  const disconnect = vi.fn(() => {
    for (const listener of disconnectListeners) listener();
  });

  const emitMessage = (msg: TranslatePortResponse): void => {
    for (const listener of [...messageListeners]) listener(msg);
  };

  const port: ContentTranslatePort = {
    postMessage: vi.fn((message: TranslatePortRequest) => {
      sent.push(message);
      if (autoRespond && message.type === "translate") {
        const results = message.paragraphs.map((paragraph) => ({
          id: paragraph.id,
          text: autoRespond({ ...message, paragraphs: [paragraph] }),
        }));
        queueMicrotask(() => {
          emitMessage({
            type: "translateResult",
            requestId: message.requestId,
            results,
            done: true,
          });
        });
      }
    }),
    onMessage: (listener) => {
      messageListeners.add(listener);
      return () => messageListeners.delete(listener);
    },
    onDisconnect: (listener) => {
      disconnectListeners.add(listener);
      return () => disconnectListeners.delete(listener);
    },
    disconnect,
  };

  return {
    port,
    sent,
    disconnect,
    emitMessage,
    emitDisconnect: () => {
      for (const listener of [...disconnectListeners]) listener();
    },
  };
}

function createContext(overrides?: {
  enabled?: boolean;
  sourceLanguage?: string;
  targetLanguage?: string;
  service?: string;
  ruleService?: string;
  glossaries?: Array<{ k: string; v: string; domain?: string }>;
  ruleGlossaries?: Array<{ k: string; v: string; domain?: string }>;
}): FeatureContext {
  return {
    config: {
      sourceLanguage: overrides?.sourceLanguage ?? "en",
      targetLanguage: overrides?.targetLanguage ?? "zh-CN",
      service: overrides?.service ?? "openai",
      promptPreset: "auto",
      glossaries: overrides?.glossaries ?? [{ k: "BYOK", v: "BYOK" }],
      translationLanguagePairs: [],
      subtitle: {
        enabled: overrides?.enabled ?? true,
        youtube: true,
        preTranslation: true,
      },
    },
    rule: {
      matches: [],
      ...(overrides?.ruleService ? { service: overrides.ruleService } : {}),
      ...(overrides?.ruleGlossaries
        ? { glossaries: overrides.ruleGlossaries }
        : {}),
    },
    translateText: vi.fn(),
    translateParagraph: vi.fn(),
    toggleTranslate: vi.fn(),
    isTranslated: vi.fn(() => false),
  } as unknown as FeatureContext;
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  connectMock.mockReset();
  document.body.replaceChildren();
  document
    .querySelectorAll(
      `[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"], [${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_STYLE_VALUE}"]`,
    )
    .forEach((el) => el.remove());
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  document
    .querySelectorAll(
      `[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"], [${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_STYLE_VALUE}"]`,
    )
    .forEach((el) => el.remove());
});

describe("matchLiveSubtitleRule", () => {
  it("matches Google Meet, Microsoft Teams, Zoom Web, X/Twitter, and TikTok Live", () => {
    expect(matchLiveSubtitleRule("https://meet.google.com/abc-defg-hij")?.id).toBe(
      "googleMeet",
    );
    expect(matchLiveSubtitleRule("https://teams.microsoft.com/v2/")?.id).toBe(
      "team",
    );
    expect(matchLiveSubtitleRule("https://teams.live.com/meet/9911")?.id).toBe(
      "team",
    );
    expect(
      matchLiveSubtitleRule("https://teams.cloud.microsoft/meet/123")?.id,
    ).toBe("team");
    expect(matchLiveSubtitleRule("https://app.zoom.us/wc/123456/join")?.id).toBe(
      "zoom",
    );
    expect(
      matchLiveSubtitleRule("https://us02web.zoom.us/wc/join/123456")?.id,
    ).toBe("zoom");
    expect(matchLiveSubtitleRule("https://zoom.us/wc/999")?.id).toBe("zoom");
    expect(matchLiveSubtitleRule("https://x.com/i/spaces/12345")?.id).toBe(
      "twitter",
    );
    expect(matchLiveSubtitleRule("https://twitter.com/i/spaces/12345")?.id).toBe(
      "twitter",
    );
    expect(
      matchLiveSubtitleRule("https://www.tiktok.com/@creator/live")?.id,
    ).toBe("tiktok");
    expect(matchLiveSubtitleRule(new URL("https://tiktok.com/@user/live"))?.id).toBe(
      "tiktok",
    );
  });

  it("does not match unrelated, spoofed, or non-HTTP URLs", () => {
    expect(
      matchLiveSubtitleRule("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
    ).toBeUndefined();
    expect(matchLiveSubtitleRule("https://github.com/org/repo")).toBeUndefined();
    expect(matchLiveSubtitleRule("https://notzoom.us/wc/123")).toBeUndefined();
    expect(
      matchLiveSubtitleRule("https://meet.google.com.evil.example/abc"),
    ).toBeUndefined();
    expect(matchLiveSubtitleRule("chrome://extensions/")).toBeUndefined();
    expect(matchLiveSubtitleRule("not a valid url")).toBeUndefined();
  });

  it("exposes valid CSS selectors for all 5 built-in rules", () => {
    expect(LIVE_SUBTITLE_RULES).toHaveLength(5);
    for (const rule of LIVE_SUBTITLE_RULES) {
      expect(() => document.querySelectorAll(rule.containerSelector)).not.toThrow();
      expect(rule.textSelectors.length).toBeGreaterThan(0);
      for (const selector of rule.textSelectors) {
        expect(() => document.querySelectorAll(selector)).not.toThrow();
      }
    }
  });
});

describe("safeQuerySelectorAll & extractLiveCaptionText", () => {
  it("returns empty array for invalid selectors instead of throwing", () => {
    expect(safeQuerySelectorAll(document, "div[broken===")).toEqual([]);
    expect(safeQuerySelectorAll(document, "   ")).toEqual([]);
  });

  it("extracts clean caption text while ignoring injected translation children", () => {
    const el = document.createElement("div");
    el.textContent = "Hello from Google Meet";
    const tr = document.createElement("div");
    tr.setAttribute(LIVE_CAPTION_ATTR, LIVE_CAPTION_VALUE);
    tr.textContent = "来自 Google Meet 的问候";
    el.appendChild(tr);

    expect(extractLiveCaptionText(el)).toBe("Hello from Google Meet");
  });
});

describe("initLiveDomSubtitles", () => {
  it("stays inactive when subtitle.enabled is false or URL does not match", () => {
    const openPort = vi.fn();
    const disposeDisabled = initLiveDomSubtitles(createContext({ enabled: false }), {
      url: "https://meet.google.com/abc-defg-hij",
      openPort,
    });
    const disposeUnmatched = initLiveDomSubtitles(createContext({ enabled: true }), {
      url: "https://example.com/article",
      openPort,
    });

    vi.advanceTimersByTime(5_000);
    expect(openPort).not.toHaveBeenCalled();

    disposeDisabled();
    disposeUnmatched();
  });

  it("debounces streaming caption mutations and injects a bilingual translation line", async () => {
    const harness = createMockPort((req) => `ZH:${req.paragraphs[0]!.text}`);
    const openPort = vi.fn(() => harness.port);

    const dispose = initLiveDomSubtitles(createContext(), {
      url: "https://meet.google.com/abc-defg-hij",
      openPort,
    });

    const container = document.createElement("div");
    container.className = "iOzk7";
    container.setAttribute("jsname", "dsyhDe");
    const caption = document.createElement("span");
    caption.className = "ygicle VbkSUe";
    caption.textContent = "Hello";
    container.appendChild(caption);
    document.body.appendChild(container);

    // Partial word updates within the 800ms debounce window should settle first.
    await vi.advanceTimersByTimeAsync(300);
    expect(harness.sent).toHaveLength(0);

    caption.textContent = "Hello everyone";
    await vi.advanceTimersByTimeAsync(400);
    expect(harness.sent).toHaveLength(0);

    caption.textContent = "Hello everyone, welcome to the design review.";
    await vi.advanceTimersByTimeAsync(799);
    expect(harness.sent).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1);
    await flushMicrotasks();

    expect(openPort).toHaveBeenCalledTimes(1);
    expect(harness.sent).toHaveLength(1);
    const req = harness.sent[0] as Extract<
      TranslatePortRequest,
      { type: "translate" }
    >;
    expect(req.type).toBe("translate");
    expect(req.paragraphs[0]?.text).toBe(
      "Hello everyone, welcome to the design review.",
    );
    expect(req.from).toBe("en");
    expect(req.to).toBe("zh-CN");
    expect(req.service).toBe("openai");
    expect(req.glossary).toEqual([{ k: "BYOK", v: "BYOK" }]);

    const injected = caption.querySelector<HTMLElement>(
      `[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`,
    );
    expect(injected).not.toBeNull();
    expect(injected?.className).toBe("byok-live-caption-tr");
    expect(injected?.textContent).toBe(
      "ZH:Hello everyone, welcome to the design review.",
    );

    const styleEl = document.querySelector<HTMLStyleElement>(
      `style[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_STYLE_VALUE}"]`,
    );
    expect(styleEl).not.toBeNull();
    expect(styleEl?.textContent).toContain("pointer-events: none");

    dispose();
  });

  it("matches X Spaces full-chain selector and TikTok / Teams / Zoom selectors", async () => {
    const harness = createMockPort((req) => `译:${req.paragraphs[0]!.text}`);
    const dispose = initLiveDomSubtitles(createContext(), {
      url: "https://x.com/i/spaces/12345",
      openPort: () => harness.port,
    });

    const outer = document.createElement("div");
    outer.className = "r-13awgt0 r-1pi2tsx r-13qz1uu";
    const listbox = document.createElement("div");
    listbox.setAttribute("role", "listbox");
    const row = document.createElement("div");
    row.className = "r-13awgt0 r-1lzbym2";
    const dir = document.createElement("div");
    dir.setAttribute("dir", "ltr");
    const textSpan = document.createElement("span");
    textSpan.textContent = "Welcome to the X Space!";
    dir.appendChild(textSpan);
    row.appendChild(dir);
    listbox.appendChild(row);
    outer.appendChild(listbox);
    document.body.appendChild(outer);

    await vi.advanceTimersByTimeAsync(850);
    await flushMicrotasks();

    expect(harness.sent).toHaveLength(1);
    const tr = textSpan.querySelector(
      `[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`,
    );
    expect(tr?.textContent).toBe("译:Welcome to the X Space!");

    dispose();
  });

  it("deduplicates unchanged captions, updates on text change, skips target language, and reuses LRU cache", async () => {
    const harness = createMockPort((req) => `ZH:${req.paragraphs[0]!.text}`);
    const dispose = initLiveDomSubtitles(createContext(), {
      url: "https://app.zoom.us/wc/123/join",
      openPort: () => harness.port,
    });

    const box = document.createElement("div");
    box.className = "live-transcription-subtitle__box";
    const caption = document.createElement("div");
    caption.id = "live-transcription-subtitle";
    caption.textContent = "Let us review the Q3 roadmap.";
    box.appendChild(caption);
    document.body.appendChild(box);

    await vi.advanceTimersByTimeAsync(850);
    await flushMicrotasks();
    expect(harness.sent).toHaveLength(1);
    expect(
      caption.querySelector(`[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`)
        ?.textContent,
    ).toBe("ZH:Let us review the Q3 roadmap.");

    // Trigger an unrelated mutation in the DOM: unchanged caption must not re-translate.
    const noise = document.createElement("div");
    noise.textContent = "noise";
    document.body.appendChild(noise);
    await vi.advanceTimersByTimeAsync(850);
    await flushMicrotasks();
    expect(harness.sent).toHaveLength(1);

    // Update caption to a new English sentence -> should translate and update in place.
    const textNode = caption.firstChild as Text;
    textNode.nodeValue = "Next slide shows latency metrics.";
    await vi.advanceTimersByTimeAsync(850);
    await flushMicrotasks();
    expect(harness.sent).toHaveLength(2);
    const trNodes = caption.querySelectorAll(
      `[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`,
    );
    expect(trNodes).toHaveLength(1);
    expect(trNodes[0]?.textContent).toBe("ZH:Next slide shows latency metrics.");

    // Switch back to the first sentence (even if framework replaces textContent and removes child):
    // must hit LRU cache without sending a 3rd port request.
    caption.textContent = "Let us review the Q3 roadmap.";
    await vi.advanceTimersByTimeAsync(850);
    await flushMicrotasks();
    expect(harness.sent).toHaveLength(2);
    expect(
      caption.querySelector(`[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`)
        ?.textContent,
    ).toBe("ZH:Let us review the Q3 roadmap.");

    // Caption already in target language (zh-CN) should be skipped & clear stale translation.
    caption.textContent = "大家好，现在开始今天的产品评审会议。";
    await vi.advanceTimersByTimeAsync(850);
    await flushMicrotasks();
    expect(harness.sent).toHaveLength(2);
    expect(
      caption.querySelector(`[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`),
    ).toBeNull();

    // Too-short caption (< 2 chars) should also be skipped.
    caption.textContent = "A";
    await vi.advanceTimersByTimeAsync(850);
    await flushMicrotasks();
    expect(harness.sent).toHaveLength(2);

    dispose();
  });

  it("ignores stale in-flight translations if the caption changed before response", async () => {
    const harness = createMockPort();
    const dispose = initLiveDomSubtitles(createContext(), {
      url: "https://teams.microsoft.com/v2/",
      openPort: () => harness.port,
    });

    const list = document.createElement("div");
    list.setAttribute("data-tid", "closed-caption-v2-virtual-list-content");
    const box = document.createElement("div");
    box.className = "ui-box";
    const caption = document.createElement("div");
    caption.setAttribute("data-tid", "closed-caption-text");
    caption.textContent = "First sentence";
    box.appendChild(caption);
    list.appendChild(box);
    document.body.appendChild(list);

    await vi.advanceTimersByTimeAsync(850);
    expect(harness.sent).toHaveLength(1);
    const firstReq = harness.sent[0] as Extract<
      TranslatePortRequest,
      { type: "translate" }
    >;

    // Caption mutates to a new sentence before first response returns.
    caption.textContent = "Second sentence";
    await vi.advanceTimersByTimeAsync(850);
    expect(harness.sent).toHaveLength(2);
    const secondReq = harness.sent[1] as Extract<
      TranslatePortRequest,
      { type: "translate" }
    >;

    // Resolve the second request first, then resolve the stale first request.
    harness.emitMessage({
      type: "translateResult",
      requestId: secondReq.requestId,
      results: [{ id: secondReq.paragraphs[0]!.id, text: "第二句" }],
      done: true,
    });
    harness.emitMessage({
      type: "translateResult",
      requestId: firstReq.requestId,
      results: [{ id: firstReq.paragraphs[0]!.id, text: "第一句" }],
      done: true,
    });
    await flushMicrotasks();

    expect(
      caption.querySelector(`[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`)
        ?.textContent,
    ).toBe("第二句");

    dispose();
  });

  it("cleans up observer, pending timers, port, injected nodes, and style on dispose", async () => {
    const harness = createMockPort((req) => `ZH:${req.paragraphs[0]!.text}`);
    const dispose = initLiveDomSubtitles(createContext(), {
      url: "https://www.tiktok.com/@live/live",
      openPort: () => harness.port,
    });

    const container = document.createElement("div");
    container.className = "DivInfoPosition-abc";
    const caption = document.createElement("div");
    caption.className = "DivVideoClosedCaption-xyz";
    caption.textContent = "Thank you for joining the stream!";
    container.appendChild(caption);
    document.body.appendChild(container);

    await vi.advanceTimersByTimeAsync(300);
    await flushMicrotasks();
    expect(harness.sent).toHaveLength(1);
    expect(
      document.querySelectorAll(
        `[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`,
      ),
    ).toHaveLength(1);
    expect(
      document.querySelectorAll(
        `style[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_STYLE_VALUE}"]`,
      ),
    ).toHaveLength(1);

    // Queue another mutation right before disposing to ensure timer is cleared.
    caption.textContent = "Pending caption right before teardown";
    await vi.advanceTimersByTimeAsync(50);

    dispose();

    expect(harness.disconnect).toHaveBeenCalledTimes(1);
    expect(
      document.querySelectorAll(
        `[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`,
      ),
    ).toHaveLength(0);
    expect(
      document.querySelectorAll(
        `style[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_STYLE_VALUE}"]`,
      ),
    ).toHaveLength(0);

    // Advancing timers and adding new mutations after dispose must do nothing.
    const lateCaption = document.createElement("div");
    lateCaption.className = "DivVideoClosedCaption-xyz";
    lateCaption.textContent = "Should never be translated after dispose";
    container.appendChild(lateCaption);
    await vi.advanceTimersByTimeAsync(2_000);
    await flushMicrotasks();
    expect(harness.sent).toHaveLength(1);
  });

  it("strips broken selectors from a rule and still translates using valid selectors", async () => {
    const harness = createMockPort((req) => `ZH:${req.paragraphs[0]!.text}`);
    const dispose = initLiveDomSubtitles(createContext(), {
      url: "https://meet.google.com/abc-defg-hij",
      openPort: () => harness.port,
      rule: {
        id: "googleMeet",
        name: "Google Meet",
        hostPatterns: ["meet.google.com"],
        containerSelector: "div[broken===",
        textSelectors: ["span[invalid(((", ".valid-caption"],
        mutationChangeDelay: 100,
      },
    });

    const el = document.createElement("div");
    el.className = "valid-caption";
    el.textContent = "Fallback selector works cleanly.";
    document.body.appendChild(el);

    await vi.advanceTimersByTimeAsync(150);
    await flushMicrotasks();

    expect(harness.sent).toHaveLength(1);
    expect(
      el.querySelector(`[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`)
        ?.textContent,
    ).toBe("ZH:Fallback selector works cleanly.");

    dispose();
  });

  it("uses connectTranslatePort() by default when openPort is omitted", async () => {
    const messageListeners = new Set<(msg: unknown) => void>();
    const disconnectListeners = new Set<() => void>();
    const posted: TranslatePortRequest[] = [];
    const rawPort = {
      postMessage: vi.fn((msg: TranslatePortRequest) => {
        posted.push(msg);
        if (msg.type === "translate") {
          queueMicrotask(() => {
            for (const listener of messageListeners) {
              listener({
                type: "translateResult",
                requestId: msg.requestId,
                results: [
                  {
                    id: msg.paragraphs[0]!.id,
                    text: "通过默认翻译端口译出",
                  },
                ],
                done: true,
              });
            }
          });
        }
      }),
      onMessage: {
        addListener: vi.fn((fn: (msg: unknown) => void) =>
          messageListeners.add(fn),
        ),
        removeListener: vi.fn((fn: (msg: unknown) => void) =>
          messageListeners.delete(fn),
        ),
      },
      onDisconnect: {
        addListener: vi.fn((fn: () => void) => disconnectListeners.add(fn)),
        removeListener: vi.fn((fn: () => void) =>
          disconnectListeners.delete(fn),
        ),
      },
      disconnect: vi.fn(),
    };
    connectMock.mockReturnValue(rawPort);

    const dispose = initLiveDomSubtitles(createContext(), {
      url: "https://meet.google.com/xyz-1234-abc",
    });

    const container = document.createElement("div");
    container.className = "iOzk7";
    container.setAttribute("jsname", "dsyhDe");
    const caption = document.createElement("span");
    caption.className = "ygicle VbkSUe";
    caption.textContent = "Testing default translate port integration.";
    container.appendChild(caption);
    document.body.appendChild(container);

    await vi.advanceTimersByTimeAsync(850);
    await flushMicrotasks();

    expect(connectMock).toHaveBeenCalledWith({ name: TRANSLATE_PORT_NAME });
    expect(posted).toHaveLength(1);
    expect(
      caption.querySelector(`[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`)
        ?.textContent,
    ).toBe("通过默认翻译端口译出");

    dispose();
    expect(rawPort.disconnect).toHaveBeenCalledTimes(1);
  });

  it("resets dead port when postMessage throws and succeeds on subsequent caption", async () => {
    const deadPortHarness = createMockPort();
    vi.spyOn(deadPortHarness.port, "postMessage").mockImplementation(() => {
      throw new Error("Attempting to use a disconnected port object");
    });
    const freshPortHarness = createMockPort(
      (req) => `ZH:${req.paragraphs[0]!.text}`,
    );
    const openPort = vi
      .fn<() => ContentTranslatePort>()
      .mockReturnValueOnce(deadPortHarness.port)
      .mockReturnValueOnce(freshPortHarness.port);

    const dispose = initLiveDomSubtitles(createContext(), {
      url: "https://meet.google.com/abc-defg-hij",
      openPort,
    });

    const container = document.createElement("div");
    container.className = "iOzk7";
    container.setAttribute("jsname", "dsyhDe");
    const caption = document.createElement("span");
    caption.className = "ygicle VbkSUe";
    caption.textContent = "First caption hits dead port.";
    container.appendChild(caption);
    document.body.appendChild(container);

    await vi.advanceTimersByTimeAsync(850);
    await flushMicrotasks();

    expect(openPort).toHaveBeenCalledTimes(1);
    expect(deadPortHarness.disconnect).toHaveBeenCalledTimes(1);
    expect(
      caption.querySelector(`[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`),
    ).toBeNull();

    // Next caption should establish a fresh port and translate cleanly.
    caption.textContent = "Second caption uses fresh port.";
    await vi.advanceTimersByTimeAsync(850);
    await flushMicrotasks();

    expect(openPort).toHaveBeenCalledTimes(2);
    expect(freshPortHarness.sent).toHaveLength(1);
    expect(
      caption.querySelector(`[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`)
        ?.textContent,
    ).toBe("ZH:Second caption uses fresh port.");

    dispose();
  });

  it("records error backoff cooldown so unrelated DOM mutations do not retry-storm failed captions", async () => {
    const harness = createMockPort();
    const dispose = initLiveDomSubtitles(createContext(), {
      url: "https://meet.google.com/abc-defg-hij",
      openPort: () => harness.port,
    });

    const container = document.createElement("div");
    container.className = "iOzk7";
    container.setAttribute("jsname", "dsyhDe");
    const caption = document.createElement("span");
    caption.className = "ygicle VbkSUe";
    caption.textContent = "Caption that fails translation.";
    container.appendChild(caption);
    document.body.appendChild(container);

    await vi.advanceTimersByTimeAsync(850);
    expect(harness.sent).toHaveLength(1);
    const failedReq = harness.sent[0] as Extract<
      TranslatePortRequest,
      { type: "translate" }
    >;

    harness.emitMessage({
      type: "translateResult",
      requestId: failedReq.requestId,
      results: [
        {
          id: failedReq.paragraphs[0]!.id,
          error: {
            code: "RATE_LIMIT",
            message: "429 Too Many Requests",
            retryable: true,
          },
        },
      ],
      done: true,
    });
    await flushMicrotasks();

    // Repeated unrelated DOM mutations within the 20s cooldown must NOT re-fire requests.
    for (let i = 0; i < 4; i += 1) {
      const tick = document.createElement("div");
      tick.textContent = `unrelated-tick-${i}`;
      document.body.appendChild(tick);
      await vi.advanceTimersByTimeAsync(1_000);
      await flushMicrotasks();
    }
    expect(harness.sent).toHaveLength(1);

    // Once cooldown expires, a subsequent scan may retry cleanly.
    await vi.advanceTimersByTimeAsync(LIVE_CAPTION_ERROR_COOLDOWN_MS);
    const afterCooldownTick = document.createElement("div");
    afterCooldownTick.textContent = "after-cooldown";
    document.body.appendChild(afterCooldownTick);
    await vi.advanceTimersByTimeAsync(850);
    await flushMicrotasks();
    expect(harness.sent).toHaveLength(2);

    dispose();
  });

  it("marks injected nodes with data-imt, prefers ctx.rule.service, filters domain glossaries, and skips invalid target langs", async () => {
    const harness = createMockPort((req) => `ZH:${req.paragraphs[0]!.text}`);
    const dispose = initLiveDomSubtitles(
      createContext({
        sourceLanguage: "en_US",
        targetLanguage: "zh_Hans",
        service: "openai",
        ruleService: "deepl",
        glossaries: [
          { k: "Global", v: "全局" },
          { k: "MeetOnly", v: "会议术语", domain: "meet.google.com" },
          { k: "OtherSite", v: "其他站", domain: "zoom.us" },
        ],
        ruleGlossaries: [
          { k: "RuleTerm", v: "规则词条", domain: "*.google.com" },
        ],
      }),
      {
        url: "https://meet.google.com/abc-defg-hij",
        openPort: () => harness.port,
      },
    );

    const container = document.createElement("div");
    container.className = "iOzk7";
    container.setAttribute("jsname", "dsyhDe");
    const caption = document.createElement("span");
    caption.className = "ygicle VbkSUe";
    caption.textContent = "Glossary and service check.";
    container.appendChild(caption);
    document.body.appendChild(container);

    await vi.advanceTimersByTimeAsync(850);
    await flushMicrotasks();

    expect(harness.sent).toHaveLength(1);
    const req = harness.sent[0] as Extract<
      TranslatePortRequest,
      { type: "translate" }
    >;
    expect(req.from).toBe("en");
    expect(req.to).toBe("zh-CN");
    expect(req.service).toBe("deepl");
    expect(req.glossary).toEqual([
      { k: "Global", v: "全局" },
      { k: "MeetOnly", v: "会议术语" },
      { k: "RuleTerm", v: "规则词条" },
    ]);

    const injected = caption.querySelector<HTMLElement>(
      `[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`,
    );
    expect(injected?.getAttribute("data-imt")).toBe(LIVE_CAPTION_VALUE);
    expect(injected?.getAttribute("translate")).toBe("no");

    const styleEl = document.querySelector<HTMLStyleElement>(
      `style[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_STYLE_VALUE}"]`,
    );
    expect(styleEl?.getAttribute("data-imt")).toBe(LIVE_CAPTION_STYLE_VALUE);

    dispose();

    // When targetLanguage normalizes to "auto" (or empty), skip cleanly without sending.
    const skippedHarness = createMockPort((req) => `ZH:${req.paragraphs[0]!.text}`);
    const disposeSkipped = initLiveDomSubtitles(
      createContext({ targetLanguage: "auto" }),
      {
        url: "https://meet.google.com/abc-defg-hij",
        openPort: () => skippedHarness.port,
      },
    );
    const skippedCaption = document.createElement("span");
    skippedCaption.className = "ygicle VbkSUe";
    skippedCaption.textContent = "Should skip when target is auto.";
    container.appendChild(skippedCaption);
    await vi.advanceTimersByTimeAsync(850);
    await flushMicrotasks();
    expect(skippedHarness.sent).toHaveLength(0);
    disposeSkipped();
  });

  it("enforces maxWait cap so continuous chat mutations never starve caption translation", async () => {
    const harness = createMockPort((req) => `ZH:${req.paragraphs[0]!.text}`);
    const dispose = initLiveDomSubtitles(createContext(), {
      url: "https://www.tiktok.com/@creator/live",
      openPort: () => harness.port,
    });

    const container = document.createElement("div");
    container.className = "DivInfoPosition-a";
    const caption = document.createElement("div");
    caption.className = "DivVideoClosedCaption-a";
    caption.textContent = "Live stream caption must not starve.";
    container.appendChild(caption);
    document.body.appendChild(container);

    // Emit noisy chat mutations every 150ms (faster than 250ms debounce) for 1500ms
    for (let i = 0; i < 10; i += 1) {
      const chat = document.createElement("div");
      chat.textContent = `chat-${i}`;
      document.body.appendChild(chat);
      await vi.advanceTimersByTimeAsync(150);
    }
    await flushMicrotasks();

    expect(harness.sent.length).toBeGreaterThanOrEqual(1);
    expect(
      caption.querySelector(`[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`)
        ?.textContent,
    ).toBe("ZH:Live stream caption must not starve.");
    dispose();
  });

  it("skips live DOM caption rendering when hasActiveSession() returns true", async () => {
    let activeSession = true;
    const harness = createMockPort((req) => `ZH:${req.paragraphs[0]!.text}`);
    const dispose = initLiveDomSubtitles(createContext(), {
      url: "https://www.tiktok.com/@creator/live",
      openPort: () => harness.port,
      hasActiveSession: () => activeSession,
    });

    const container = document.createElement("div");
    container.className = "DivInfoPosition-active";
    const caption = document.createElement("div");
    caption.className = "DivVideoClosedCaption-active";
    caption.textContent = "Should skip while SubtitleRenderer is active.";
    container.appendChild(caption);
    document.body.appendChild(container);

    await vi.advanceTimersByTimeAsync(400);
    await flushMicrotasks();

    expect(harness.sent).toHaveLength(0);
    expect(
      caption.querySelector(`[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`),
    ).toBeNull();

    // Once SubtitleRenderer session becomes inactive, live DOM subtitles resume
    activeSession = false;
    caption.textContent = "Resumed when renderer session hides.";
    await vi.advanceTimersByTimeAsync(400);
    await flushMicrotasks();

    expect(harness.sent).toHaveLength(1);
    expect(
      caption.querySelector(`[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`)
        ?.textContent,
    ).toBe("ZH:Resumed when renderer session hides.");

    dispose();
  });

  it("renders prefix translation during continuous speech while queuing updated full text", async () => {
    const harness = createMockPort();
    const dispose = initLiveDomSubtitles(createContext(), {
      url: "https://meet.google.com/abc-defg-hij",
      openPort: () => harness.port,
    });

    const container = document.createElement("div");
    container.className = "iOzk7";
    container.setAttribute("jsname", "dsyhDe");
    const caption = document.createElement("span");
    caption.className = "ygicle VbkSUe";
    caption.textContent = "Hello everyone";
    container.appendChild(caption);
    document.body.appendChild(container);

    await vi.advanceTimersByTimeAsync(850);
    expect(harness.sent).toHaveLength(1);
    const firstReq = harness.sent[0] as Extract<
      TranslatePortRequest,
      { type: "translate" }
    >;

    // Speech grows continuously before first response arrives
    caption.textContent = "Hello everyone, welcome to the live demo.";

    // First prefix response arrives -> should display prefix translation immediately instead of blank
    harness.emitMessage({
      type: "translateResult",
      requestId: firstReq.requestId,
      results: [{ id: firstReq.paragraphs[0]!.id, text: "大家好" }],
      done: true,
    });
    await flushMicrotasks();

    expect(
      caption.querySelector(`[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`)
        ?.textContent,
    ).toBe("大家好");

    // Queued scan translates the full updated text
    await vi.advanceTimersByTimeAsync(850);
    expect(harness.sent).toHaveLength(2);
    const secondReq = harness.sent[1] as Extract<
      TranslatePortRequest,
      { type: "translate" }
    >;
    harness.emitMessage({
      type: "translateResult",
      requestId: secondReq.requestId,
      results: [
        { id: secondReq.paragraphs[0]!.id, text: "大家好，欢迎来到现场演示。" },
      ],
      done: true,
    });
    await flushMicrotasks();

    expect(
      caption.querySelector(`[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`)
        ?.textContent,
    ).toBe("大家好，欢迎来到现场演示。");

    dispose();
  });
});
