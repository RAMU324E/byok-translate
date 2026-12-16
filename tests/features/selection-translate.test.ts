import { afterEach, describe, expect, it, vi } from "vitest";

import type { FeatureContext } from "../../src/content/features/context";
import {
  computePanelPosition,
  DICTIONARY_PROMPT,
  init,
  isSingleWord,
  matchesSite,
  parseDictionaryResponse,
  selectVoice,
} from "../../src/content/features/selection-translate";

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  document.documentElement
    .querySelectorAll('[data-imt="selection"]')
    .forEach((element) => element.remove());
  vi.restoreAllMocks();
});

describe("selection translation", () => {
  it("shows the translated panel and closes it with Escape", async () => {
    const paragraph = document.createElement("p");
    paragraph.textContent = "Selected text";
    document.body.append(paragraph);
    const range = {
      getBoundingClientRect: () => ({
        left: 10,
        top: 20,
        right: 80,
        bottom: 35,
        width: 70,
        height: 15,
      }),
    } as unknown as Range;
    vi.spyOn(window, "getSelection").mockReturnValue({
      anchorNode: paragraph.firstChild,
      focusNode: paragraph.firstChild,
      rangeCount: 1,
      getRangeAt: () => range,
      toString: () => "Selected text",
    } as unknown as Selection);

    const ctx: FeatureContext = {
      config: {
        sourceLanguage: "auto",
        targetLanguage: "zh-CN",
        selection: { enabled: true },
      } as FeatureContext["config"],
      rule: { matches: ["<all_urls>"] },
      translateText: vi.fn().mockResolvedValue("选中的文字"),
      translateParagraph: vi.fn(),
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(),
    };
    const dispose = init(ctx);

    paragraph.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, clientX: 80, clientY: 35 }),
    );
    const host = document.querySelector<HTMLElement>('[data-imt="selection"]')!;
    expect(host).not.toBeNull();
    host.shadowRoot!.querySelector<HTMLButtonElement>(".trigger")!.click();

    await vi.waitFor(() => {
      expect(host.shadowRoot!.querySelector(".result")!.textContent).toBe(
        "选中的文字",
      );
    });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.querySelector('[data-imt="selection"]')).toBeNull();
    dispose();
  });

  it("opens the same panel directly for a context-menu selection", async () => {
    const ctx: FeatureContext = {
      config: {
        sourceLanguage: "en",
        targetLanguage: "zh-CN",
        selection: {
          enabled: true,
          dictionary: false,
          triggerMode: "icon-click",
        },
      } as unknown as FeatureContext["config"],
      rule: { matches: ["<all_urls>"] },
      translateText: vi.fn().mockResolvedValue("选中的文字"),
      translateParagraph: vi.fn(),
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(),
    };
    const dispose = init(ctx);

    const event = new CustomEvent("imt:translate-selection", {
      cancelable: true,
      detail: { text: "Selected text" },
    });
    expect(document.dispatchEvent(event)).toBe(false);

    const host = document.querySelector<HTMLElement>('[data-imt="selection"]')!;
    expect(
      host.shadowRoot!.querySelector<HTMLButtonElement>(".trigger")!.hidden,
    ).toBe(true);
    await vi.waitFor(() => {
      expect(host.shadowRoot!.querySelector(".result")!.textContent).toBe(
        "选中的文字",
      );
    });
    expect(ctx.translateText).toHaveBeenCalledWith(
      "Selected text",
      "en",
      "zh-CN",
    );
    dispose();
  });

  it("renders a structured dictionary directly for a single word", async () => {
    const paragraph = document.createElement("p");
    paragraph.textContent = "hello";
    document.body.append(paragraph);
    vi.spyOn(window, "getSelection").mockReturnValue({
      anchorNode: paragraph.firstChild,
      focusNode: paragraph.firstChild,
      rangeCount: 1,
      getRangeAt: () =>
        ({
          getBoundingClientRect: () => ({
            right: 60,
            bottom: 30,
            width: 40,
            height: 12,
          }),
        }) as unknown as Range,
      toString: () => "hello",
    } as unknown as Selection);
    const assistant = {
      complete: vi.fn().mockResolvedValue(
        JSON.stringify({
          word: "hello",
          phonetic: "/həˈloʊ/",
          parts: [
            {
              partOfSpeech: "interjection",
              definitions: ["问候语"],
              examples: ["Hello, world."],
            },
          ],
        }),
      ),
    };
    const dispose = init(
      {
        config: {
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          service: "openai-compatible",
          selection: {
            enabled: true,
            dictionary: true,
            triggerMode: "direct",
          },
        } as unknown as FeatureContext["config"],
        rule: { matches: ["<all_urls>"] },
        translateText: vi.fn(),
        translateParagraph: vi.fn(),
        toggleTranslate: vi.fn(),
        isTranslated: vi.fn(),
      },
      { assistant },
    );

    paragraph.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    const host = document.querySelector<HTMLElement>('[data-imt="selection"]')!;
    await vi.waitFor(() =>
      expect(host.shadowRoot!.querySelector(".result")!.textContent).toContain(
        "问候语",
      ),
    );
    expect(assistant.complete).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "dictionary", text: "hello" }),
    );
    dispose();
  });

  it("validates dictionary data, site patterns, and language voices", () => {
    expect(isSingleWord("mother-in-law")).toBe(true);
    expect(isSingleWord("two words")).toBe(false);
    expect(isSingleWord("図書館")).toBe(true);
    expect(isSingleWord("今日はとてもいい天気ですね")).toBe(false);
    expect(isSingleWord("a".repeat(31))).toBe(false);
    expect(
      parseDictionaryResponse(
        '{"word":"run","parts":[{"partOfSpeech":"verb","definitions":["跑"],"examples":[]}]}',
      )?.parts[0]?.definitions,
    ).toEqual(["跑"]);
    expect(matchesSite("https://docs.example.com/a", ["*.example.com"])).toBe(
      true,
    );
    const voices = [
      { name: "English", lang: "en-US", default: false },
      { name: "Japanese", lang: "ja-JP", default: false },
    ] as SpeechSynthesisVoice[];
    expect(selectVoice(voices, "ja", "Japanese")?.name).toBe("Japanese");
  });

  it("uses dictionary lookup for single words on Google and falls back to plain translation on error", async () => {
    const paragraph = document.createElement("p");
    paragraph.textContent = "serendipity";
    document.body.append(paragraph);
    vi.spyOn(window, "getSelection").mockReturnValue({
      anchorNode: paragraph.firstChild,
      focusNode: paragraph.firstChild,
      rangeCount: 1,
      getRangeAt: () =>
        ({
          getBoundingClientRect: () => ({
            right: 60,
            bottom: 30,
            width: 40,
            height: 12,
          }),
        }) as unknown as Range,
      toString: () => "serendipity",
    } as unknown as Selection);
    const assistant = {
      complete: vi.fn().mockRejectedValue(new Error("Dictionary unavailable")),
    };
    const translateText = vi.fn().mockResolvedValue("意外之喜");
    const dispose = init(
      {
        config: {
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          service: "google",
          services: { google: { kind: "google", enabled: true } },
          uiTheme: "dark",
          selection: {
            enabled: true,
            dictionary: true,
            triggerMode: "direct",
          },
        } as unknown as FeatureContext["config"],
        rule: { matches: ["<all_urls>"] },
        translateText,
        translateParagraph: vi.fn(),
        toggleTranslate: vi.fn(),
        isTranslated: vi.fn(),
      },
      { assistant },
    );

    try {
      paragraph.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      const host = document.querySelector<HTMLElement>('[data-imt="selection"]')!;
      expect(host.dataset.theme).toBe("dark");
      await vi.waitFor(() =>
        expect(host.shadowRoot!.querySelector(".result")!.textContent).toBe(
          "意外之喜",
        ),
      );
      expect(assistant.complete).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "dictionary",
          text: "serendipity",
          service: "google",
        }),
      );
      expect(translateText).toHaveBeenCalledWith("serendipity", "en", "zh-CN");
    } finally {
      dispose();
    }
  });

  it("honors site rule service override and skips Google dictionary for non-AI non-Google services like DeepL", async () => {
    const paragraph = document.createElement("p");
    paragraph.textContent = "ephemeral";
    document.body.append(paragraph);
    vi.spyOn(window, "getSelection").mockReturnValue({
      anchorNode: paragraph.firstChild,
      focusNode: paragraph.firstChild,
      rangeCount: 1,
      getRangeAt: () =>
        ({
          getBoundingClientRect: () => ({
            right: 60,
            bottom: 30,
            width: 40,
            height: 12,
          }),
        }) as unknown as Range,
      toString: () => "ephemeral",
    } as unknown as Selection);
    const assistant = { complete: vi.fn() };
    const translateText = vi.fn().mockResolvedValue("短暂的");
    const dispose = init(
      {
        config: {
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          service: "google",
          services: {
            google: { kind: "google", enabled: true },
            deepl: { kind: "deepl", enabled: true, apiKey: "dp-key" },
          },
          selection: {
            enabled: true,
            dictionary: true,
            triggerMode: "direct",
          },
        } as unknown as FeatureContext["config"],
        rule: { matches: ["<all_urls>"], service: "deepl" },
        translateText,
        translateParagraph: vi.fn(),
        toggleTranslate: vi.fn(),
        isTranslated: vi.fn(),
      },
      { assistant },
    );

    try {
      paragraph.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      const host = document.querySelector<HTMLElement>('[data-imt="selection"]')!;
      await vi.waitFor(() =>
        expect(host.shadowRoot!.querySelector(".result")!.textContent).toBe(
          "短暂的",
        ),
      );
      expect(assistant.complete).not.toHaveBeenCalled();
      expect(translateText).toHaveBeenCalledWith("ephemeral", "en", "zh-CN");
    } finally {
      dispose();
    }
  });

  it("falls back to plain translation when AI dictionary assistant throws a non-auth error, and stops retry cascade on 401/429", async () => {
    const paragraph = document.createElement("p");
    paragraph.textContent = "ephemeral";
    document.body.append(paragraph);
    vi.spyOn(window, "getSelection").mockReturnValue({
      anchorNode: paragraph.firstChild,
      focusNode: paragraph.firstChild,
      rangeCount: 1,
      getRangeAt: () =>
        ({
          getBoundingClientRect: () => ({
            right: 60,
            bottom: 30,
            width: 40,
            height: 12,
          }),
        }) as unknown as Range,
      toString: () => "ephemeral",
    } as unknown as Selection);
    const assistant = {
      complete: vi.fn().mockRejectedValue(new Error("Dictionary mode unavailable")),
    };
    const translateText = vi.fn().mockResolvedValue("短暂的");
    const dispose = init(
      {
        config: {
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          service: "openai-compatible",
          selection: {
            enabled: true,
            dictionary: true,
            triggerMode: "direct",
          },
        } as unknown as FeatureContext["config"],
        rule: { matches: ["<all_urls>"] },
        translateText,
        translateParagraph: vi.fn(),
        toggleTranslate: vi.fn(),
        isTranslated: vi.fn(),
      },
      { assistant },
    );

    paragraph.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    const host = document.querySelector<HTMLElement>('[data-imt="selection"]')!;
    await vi.waitFor(() =>
      expect(host.shadowRoot!.querySelector(".result")!.textContent).toBe(
        "短暂的",
      ),
    );
    expect(assistant.complete).toHaveBeenCalledOnce();
    expect(translateText).toHaveBeenCalledWith("ephemeral", "en", "zh-CN");
    dispose();

    // Terminal 401/429 auth failure must NOT cascade into fallbackTranslate
    const authAssistant = {
      complete: vi.fn().mockRejectedValue(new Error("401 unauthorized")),
    };
    const authFallback = vi.fn().mockResolvedValue("should not be called");
    const disposeAuth = init(
      {
        config: {
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          service: "openai-compatible",
          selection: {
            enabled: true,
            dictionary: true,
            triggerMode: "direct",
          },
        } as unknown as FeatureContext["config"],
        rule: { matches: ["<all_urls>"] },
        translateText: authFallback,
        translateParagraph: vi.fn(),
        toggleTranslate: vi.fn(),
        isTranslated: vi.fn(),
      },
      { assistant: authAssistant },
    );
    paragraph.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    const authHost = document.querySelector<HTMLElement>('[data-imt="selection"]')!;
    await vi.waitFor(() =>
      expect(authHost.shadowRoot!.querySelector(".result")!.textContent).toBe(
        "401 unauthorized",
      ),
    );
    expect(authAssistant.complete).toHaveBeenCalledOnce();
    expect(authFallback).not.toHaveBeenCalled();
    disposeAuth();
  });

  it("copies clean newline-formatted dictionary text and shows temporary copied feedback", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const paragraph = document.createElement("p");
    paragraph.textContent = "compiled";
    document.body.append(paragraph);
    vi.spyOn(window, "getSelection").mockReturnValue({
      anchorNode: paragraph.firstChild,
      focusNode: paragraph.firstChild,
      rangeCount: 1,
      getRangeAt: () =>
        ({
          getBoundingClientRect: () => ({
            right: 60,
            bottom: 30,
            width: 40,
            height: 12,
          }),
        }) as unknown as Range,
      toString: () => "compiled",
    } as unknown as Selection);

    const assistant = {
      complete: vi.fn().mockResolvedValue(
        JSON.stringify({
          word: "compiled",
          phonetic: "/kəmˈpaɪld/",
          parts: [
            {
              partOfSpeech: "adjective",
              definitions: ["编译的"],
              examples: [
                "The compiled binary runs twice as fast. （编译后的二进制文件运行速度快了一倍。）",
              ],
            },
          ],
        }),
      ),
    };
    const dispose = init(
      {
        config: {
          uiLanguage: "zh-CN",
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          service: "openai-compatible",
          selection: {
            enabled: true,
            dictionary: true,
            triggerMode: "direct",
          },
        } as unknown as FeatureContext["config"],
        rule: { matches: ["<all_urls>"] },
        translateText: vi.fn(),
        translateParagraph: vi.fn(),
        toggleTranslate: vi.fn(),
        isTranslated: vi.fn(),
      },
      { assistant },
    );

    paragraph.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    const host = document.querySelector<HTMLElement>('[data-imt="selection"]')!;
    await vi.waitFor(() =>
      expect(host.shadowRoot!.querySelector(".result")!.textContent).toContain(
        "编译的",
      ),
    );

    const copyBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      'button[data-action="copy"]',
    )!;
    expect(copyBtn.textContent).toBe("复制");

    // Verify dictionary prompt asks for original-language example + target-language translation.
    expect(DICTIONARY_PROMPT).toContain("original word's language");
    expect(assistant.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "dictionary",
        instruction: expect.stringContaining("original word's language"),
      }),
    );

    vi.useFakeTimers();
    copyBtn.click();
    await vi.advanceTimersByTimeAsync(0);

    expect(writeText).toHaveBeenCalledWith(
      [
        "compiled",
        "音标：/kəmˈpaɪld/",
        "adjective",
        "编译的",
        "例句：The compiled binary runs twice as fast. （编译后的二进制文件运行速度快了一倍。）",
      ].join("\n"),
    );
    expect(copyBtn.textContent).toBe("已复制");

    vi.advanceTimersByTime(1_499);
    expect(copyBtn.textContent).toBe("已复制");
    vi.advanceTimersByTime(1);
    expect(copyBtn.textContent).toBe("复制");

    dispose();
  });

  it("cancels pending touch selection timers on dismiss and does not resurrect closed popups on scroll touchend", () => {
    vi.useFakeTimers();
    try {
      const origMatchMedia = window.matchMedia;
      window.matchMedia = vi.fn().mockReturnValue({
        matches: true,
      }) as unknown as typeof window.matchMedia;

      const paragraph = document.createElement("p");
      paragraph.textContent = "hello mobile selection";
      document.body.append(paragraph);
      vi.spyOn(window, "getSelection").mockReturnValue({
        anchorNode: paragraph.firstChild,
        focusNode: paragraph.firstChild,
        rangeCount: 1,
        getRangeAt: () =>
          ({
            getBoundingClientRect: () => ({
              right: 120,
              bottom: 60,
              width: 80,
              height: 16,
            }),
          }) as unknown as Range,
        toString: () => "hello mobile",
      } as unknown as Selection);

      const dispose = init({
        config: {
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          service: "google",
          selection: { enabled: true, dictionary: false, triggerMode: "icon" },
        } as unknown as FeatureContext["config"],
        rule: { matches: ["<all_urls>"] },
        translateText: vi.fn().mockResolvedValue("你好手机"),
        translateParagraph: vi.fn(),
        toggleTranslate: vi.fn(),
        isTranslated: vi.fn(),
      });

      // Touch selection arms timer, then user taps Escape before 260ms -> must NOT open
      document.dispatchEvent(new Event("selectionchange"));
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      vi.advanceTimersByTime(300);
      expect(document.querySelector('[data-imt="selection"]')).toBeNull();

      // Normal touch selection opens icon
      document.dispatchEvent(new Event("selectionchange"));
      vi.advanceTimersByTime(270);
      expect(document.querySelector('[data-imt="selection"]')).not.toBeNull();

      // Dismiss icon, then scroll triggers touchend without new selectionchange -> must stay closed
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      expect(document.querySelector('[data-imt="selection"]')).toBeNull();
      document.dispatchEvent(new Event("touchend", { bubbles: true }));
      vi.advanceTimersByTime(300);
      expect(document.querySelector('[data-imt="selection"]')).toBeNull();

      dispose();
      window.matchMedia = origMatchMedia;
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not trigger fallbackTranslate when cancelled/closed/timed out and avoids duplicate fallback when canStream is false", async () => {
    const paragraph = document.createElement("p");
    paragraph.textContent = "multiple words here";
    document.body.append(paragraph);
    vi.spyOn(window, "getSelection").mockReturnValue({
      anchorNode: paragraph.firstChild,
      focusNode: paragraph.firstChild,
      rangeCount: 1,
      getRangeAt: () =>
        ({
          getBoundingClientRect: () => ({
            right: 60,
            bottom: 30,
            width: 40,
            height: 12,
          }),
        }) as unknown as Range,
      toString: () => "multiple words here",
    } as unknown as Selection);

    // 1) Closing the popup before a pending stream rejects must NOT trigger fallbackTranslate
    let rejectStream: ((err: Error) => void) | undefined;
    const translateText1 = vi.fn().mockResolvedValue("should not fire");
    const dispose1 = init(
      {
        config: {
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          service: "openai-compatible",
          selection: {
            enabled: true,
            dictionary: false,
            triggerMode: "direct",
          },
        } as unknown as FeatureContext["config"],
        rule: { matches: ["<all_urls>"] },
        translateText: translateText1,
        translateParagraph: vi.fn(),
        toggleTranslate: vi.fn(),
        isTranslated: vi.fn(),
      },
      {
        assistant: {
          complete: vi.fn(),
          supportsStreaming: vi.fn().mockResolvedValue(true),
          stream: vi.fn(
            () =>
              new Promise<string>((_resolve, reject) => {
                rejectStream = reject;
              }),
          ),
        },
      },
    );
    paragraph.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    await Promise.resolve();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    rejectStream?.(new Error("Stream disconnected"));
    await Promise.resolve();
    await Promise.resolve();
    expect(translateText1).not.toHaveBeenCalled();
    dispose1();

    // 2) When supportsStreaming returns false and fallbackTranslate fails, it is NOT called twice
    const translateText2 = vi
      .fn()
      .mockRejectedValue(new Error("Backend failure"));
    const dispose2 = init(
      {
        config: {
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          service: "openai-compatible",
          selection: {
            enabled: true,
            dictionary: false,
            triggerMode: "direct",
          },
        } as unknown as FeatureContext["config"],
        rule: { matches: ["<all_urls>"] },
        translateText: translateText2,
        translateParagraph: vi.fn(),
        toggleTranslate: vi.fn(),
        isTranslated: vi.fn(),
      },
      {
        assistant: {
          complete: vi.fn(),
          supportsStreaming: vi.fn().mockResolvedValue(false),
          stream: vi.fn(),
        },
      },
    );
    paragraph.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    const host2 = document.querySelector<HTMLElement>('[data-imt="selection"]')!;
    await vi.waitFor(() =>
      expect(host2.shadowRoot!.querySelector(".result")!.textContent).toBe(
        "Backend failure",
      ),
    );
    expect(translateText2).toHaveBeenCalledTimes(1);
    dispose2();
  });

  it("hides selection trigger and panel in print stylesheets", () => {
    const paragraph = document.createElement("p");
    paragraph.textContent = "Printable text";
    document.body.append(paragraph);
    vi.spyOn(window, "getSelection").mockReturnValue({
      anchorNode: paragraph.firstChild,
      focusNode: paragraph.firstChild,
      rangeCount: 1,
      getRangeAt: () =>
        ({
          getBoundingClientRect: () => ({
            right: 60,
            bottom: 30,
            width: 40,
            height: 12,
          }),
        }) as unknown as Range,
      toString: () => "Printable text",
    } as unknown as Selection);

    const dispose = init({
      config: {
        sourceLanguage: "en",
        targetLanguage: "zh-CN",
        selection: { enabled: true },
      } as FeatureContext["config"],
      rule: { matches: ["<all_urls>"] },
      translateText: vi.fn().mockResolvedValue("可打印文本"),
      translateParagraph: vi.fn(),
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(),
    });

    paragraph.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    const host = document.querySelector<HTMLElement>('[data-imt="selection"]')!;
    const css = host.shadowRoot!.querySelector("style")!.textContent!;
    expect(css).toContain("@media print");
    expect(css).toContain("display: none !important");
    dispose();
  });

  it("flips panel above near-bottom long selections, tracks streaming height growth, and anchors trigger to the last line", async () => {
    const origW = window.innerWidth;
    const origH = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });

    try {
      // 1) Pure placement checks: near-bottom multi-line selection flips above and grows upward cleanly
      const anchor = {
        left: 200,
        top: 560,
        right: 900,
        bottom: 740,
        triggerLeft: 486,
        triggerTop: 746,
        pointerX: 480,
      };
      const initial = computePanelPosition(anchor, 360, 84, 1280, 800);
      expect(initial.side).toBe("above");
      expect(initial.top).toBe(560 - 8 - 84);
      expect(initial.left).toBe(480 - 180);

      const grown = computePanelPosition(anchor, 360, 340, 1280, 800, initial.side);
      expect(grown.side).toBe("above");
      expect(grown.top).toBe(560 - 8 - 340);
      expect(grown.top + 340).toBeLessThanOrEqual(800 - 10);

      // 2) Full-viewport tall selection strictly clamps inside [10, viewportH - 10 - panelH]
      const hugeAnchor = {
        left: 100,
        top: 30,
        right: 900,
        bottom: 780,
        triggerLeft: 500,
        triggerTop: 760,
      };
      const clamped = computePanelPosition(hugeAnchor, 360, 380, 1280, 800);
      expect(clamped.top).toBeGreaterThanOrEqual(10);
      expect(clamped.top + 380).toBeLessThanOrEqual(800 - 10);

      // 3) Out-of-bounds pointerX clamps horizontally to the selection span, and mobile 375x667 stays in bounds
      const marginPointer = computePanelPosition(
        {
          left: 300,
          top: 120,
          right: 980,
          bottom: 240,
          triggerLeft: 980,
          triggerTop: 246,
          pointerX: 1240,
        },
        360,
        180,
        1280,
        800,
      );
      expect(marginPointer.left).toBe(980 - 360);

      const mobileNearBottom = computePanelPosition(
        {
          left: 20,
          top: 480,
          right: 350,
          bottom: 610,
          triggerLeft: 335,
          triggerTop: 622,
        },
        355,
        240,
        375,
        667,
      );
      expect(mobileNearBottom.side).toBe("above");
      expect(mobileNearBottom.left).toBe(10);
      expect(mobileNearBottom.top).toBeGreaterThanOrEqual(10);
      expect(mobileNearBottom.top + 240).toBeLessThanOrEqual(480 - 8);

      // 4) Live DOM integration: ignores trailing 0-width newline rect, ignores synthetic (0,0) mouse coordinates,
      // repositions when streaming grows height, and disconnects ResizeObserver on close
      const disconnectSpy = vi.fn();
      const observeSpy = vi.fn();
      const origRO = globalThis.ResizeObserver;
      globalThis.ResizeObserver = class {
        observe = observeSpy;
        unobserve = vi.fn();
        disconnect = disconnectSpy;
      } as unknown as typeof ResizeObserver;

      const paragraph = document.createElement("p");
      paragraph.textContent = "A very long multi-line paragraph near the bottom of the screen.";
      document.body.append(paragraph);
      const range = {
        getBoundingClientRect: () => ({
          left: 200,
          top: 580,
          right: 920,
          bottom: 750,
          width: 720,
          height: 170,
        }),
        getClientRects: () => [
          { left: 200, top: 580, right: 920, bottom: 605, width: 720, height: 25 },
          { left: 200, top: 725, right: 440, bottom: 750, width: 240, height: 25 },
          { left: 200, top: 750, right: 200, bottom: 774, width: 0, height: 24 },
        ],
      } as unknown as Range;
      vi.spyOn(window, "getSelection").mockReturnValue({
        anchorNode: paragraph.firstChild,
        focusNode: paragraph.firstChild,
        rangeCount: 1,
        getRangeAt: () => range,
        toString: () => paragraph.textContent!,
      } as unknown as Selection);

      let emitPartial: ((text: string) => void) | undefined;
      let finishStream: ((text: string) => void) | undefined;
      const dispose = init(
        {
          config: {
            sourceLanguage: "en",
            targetLanguage: "zh-CN",
            service: "openai-compatible",
            selection: { enabled: true, dictionary: false, triggerMode: "icon-click" },
          } as unknown as FeatureContext["config"],
          rule: { matches: ["<all_urls>"] },
          translateText: vi.fn(),
          translateParagraph: vi.fn(),
          toggleTranslate: vi.fn(),
          isTranslated: vi.fn(),
        },
        {
          assistant: {
            complete: vi.fn(),
            supportsStreaming: vi.fn().mockResolvedValue(true),
            stream: vi.fn((_req, onPartial) => {
              emitPartial = onPartial;
              return new Promise<string>((resolve) => {
                finishStream = resolve;
              });
            }),
          },
        },
      );

      try {
        // Synthetic (0, 0) MouseEvent must not pin the panel to x=10; should align to selection left (200)
        paragraph.dispatchEvent(
          new MouseEvent("mouseup", { bubbles: true, clientX: 0, clientY: 0 }),
        );
        const host = document.querySelector<HTMLElement>('[data-imt="selection"]')!;
        // Trigger ignores trailing 0-width rect and sits near the last real line (440 + 6 = 446)
        expect(host.style.left).toBe("446px");

        const panel = host.shadowRoot!.querySelector<HTMLElement>(".panel")!;
        let currentHeight = 90;
        vi.spyOn(panel, "getBoundingClientRect").mockImplementation(
          () =>
            ({
              left: 0,
              top: 0,
              right: 360,
              bottom: currentHeight,
              width: 360,
              height: currentHeight,
            }) as DOMRect,
        );

        host.shadowRoot!.querySelector<HTMLButtonElement>(".trigger")!.click();
        await vi.waitFor(() => expect(emitPartial).toBeDefined());
        expect(observeSpy).toHaveBeenCalledWith(panel);
        expect(panel.dataset.side).toBe("above");
        expect(Number.parseInt(host.style.left, 10)).toBe(200);
        expect(Number.parseInt(host.style.top, 10)).toBe(580 - 8 - 90);

        // Simulate streaming growing panel height to 320px
        currentHeight = 320;
        emitPartial!("第一段流式译文\n第二段流式译文\n第三段流式译文");
        expect(panel.dataset.side).toBe("above");
        expect(Number.parseInt(host.style.top, 10)).toBe(580 - 8 - 320);

        finishStream!("完整译文");
        await vi.waitFor(() =>
          expect(host.shadowRoot!.querySelector(".result")!.textContent).toBe("完整译文"),
        );

        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        expect(disconnectSpy).toHaveBeenCalledTimes(1);
        dispose();
      } finally {
        globalThis.ResizeObserver = origRO;
      }
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: origW });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: origH });
    }
  });
});
