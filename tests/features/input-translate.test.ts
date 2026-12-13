import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({
  default: {
    runtime: {
      sendMessage: vi.fn().mockResolvedValue(undefined),
    },
    i18n: {
      detectLanguage: vi.fn().mockResolvedValue({ languages: [] }),
    },
  },
}));

import type { FeatureContext } from "../../src/content/features/context";
import {
  detectReplyContextLanguage,
  getDeepActiveElement,
  init,
  isTripleSpaceTrigger,
  parseTranslationInput,
  resolveAutoTargetLanguage,
  resolveInputTargetLanguage,
  writeTranslatedTextToField,
} from "../../src/content/features/input-translate";

const originalLocationDescriptor = Object.getOwnPropertyDescriptor(
  window,
  "location",
);

function setLocation(url: string): void {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: new URL(url),
  });
}

function context(
  translateText = vi.fn().mockResolvedValue("translated"),
): FeatureContext {
  return {
    config: {
      sourceLanguage: "auto",
      input: { enabled: true },
    } as FeatureContext["config"],
    rule: { matches: ["<all_urls>"] },
    translateText,
    translateParagraph: vi.fn(),
    toggleTranslate: vi.fn(),
    isTranslated: vi.fn(),
  };
}

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  if (originalLocationDescriptor) {
    Object.defineProperty(window, "location", originalLocationDescriptor);
  }
  vi.restoreAllMocks();
});

describe("input translation", () => {
  it("parses an optional language prefix", () => {
    expect(parseTranslationInput("/en 你好", "fr")).toEqual({
      text: "你好",
      targetLanguage: "en",
    });
    expect(parseTranslationInput("//bonjour", "fr")).toEqual({
      text: "bonjour",
      targetLanguage: "fr",
    });
  });

  it("detects three spaces only inside the 1.5 second window", () => {
    expect(isTripleSpaceTrigger([0, 700, 1_500])).toBe(true);
    expect(isTripleSpaceTrigger([0, 700, 1_501])).toBe(false);
  });

  it("translates a double-slash command on Enter", async () => {
    const input = document.createElement("input");
    input.value = "//hello";
    document.body.append(input);
    const translateText = vi.fn().mockResolvedValue("hola");
    const dispose = init(context(translateText));

    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );

    await vi.waitFor(() => expect(input.value).toBe("hola"));
    expect(translateText).toHaveBeenCalledWith("hello", "auto", "zh-CN");
    dispose();
  });

  it("triggers on three consecutive trailing spaces", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const input = document.createElement("textarea");
    input.value = "hello";
    document.body.append(input);
    const translateText = vi.fn().mockResolvedValue("bonjour");
    const dispose = init(context(translateText));

    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: " " }),
    );
    input.value = "hello ";
    vi.advanceTimersByTime(500);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: " " }),
    );
    input.value = "hello  ";
    vi.advanceTimersByTime(500);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: " " }),
    );
    await Promise.resolve();

    expect(translateText).toHaveBeenCalledWith("hello", "auto", "zh-CN");
    expect(input.value).toBe("bonjour");
    dispose();
  });

  it("asks before translating more than 200 characters", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const translateText = vi.fn().mockResolvedValue("unused");
    const input = document.createElement("textarea");
    input.value = `//${"a".repeat(201)}`;
    document.body.append(input);
    const dispose = init(context(translateText));

    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );

    expect(confirm).toHaveBeenCalledOnce();
    expect(translateText).not.toHaveBeenCalled();
    expect(input.disabled).toBe(false);
    dispose();
  });

  it("resolves configurable aliases and automatic Chinese/English targets", async () => {
    expect(
      parseTranslationInput("/jp こんにちは", "en", { ja: ["jp"] }),
    ).toEqual({ text: "こんにちは", targetLanguage: "ja" });
    expect(resolveAutoTargetLanguage("你好")).toBe("en");
    expect(resolveAutoTargetLanguage("hello")).toBe("zh-CN");

    const input = document.createElement("textarea");
    input.value = "//你好";
    document.body.append(input);
    const translateText = vi.fn().mockResolvedValue("hello");
    const dispose = init({
      ...context(translateText),
      config: {
        sourceLanguage: "auto",
        targetLanguage: "zh-CN",
        input: { enabled: true, autoTargetLanguage: true, showTargetBar: true },
      } as unknown as FeatureContext["config"],
    });
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    expect(document.querySelector('[data-imt="input-target"]')).not.toBeNull();
    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );
    await vi.waitFor(() => expect(input.value).toBe("hello"));
    expect(translateText).toHaveBeenCalledWith("你好", "auto", "en");
    dispose();
  });

  it("uses a configurable trailing key, repeat count, and timeout", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const input = document.createElement("input");
    input.value = "hello";
    document.body.append(input);
    const translateText = vi.fn().mockResolvedValue("你好");
    const dispose = init({
      ...context(translateText),
      config: {
        sourceLanguage: "auto",
        input: {
          enabled: true,
          triggerMode: "trailing",
          trailingTriggerKey: ".",
          trailingTriggerCount: 2,
          trailingTriggerTimeoutMs: 500,
        },
      } as unknown as FeatureContext["config"],
    });
    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "." }),
    );
    input.value = "hello.";
    vi.advanceTimersByTime(300);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "." }),
    );
    await Promise.resolve();

    expect(translateText).toHaveBeenCalledWith("hello", "auto", "zh-CN");
    dispose();
  });

  it("ignores single-slash paths when trigger is // and disables slash prefix when trigger is space3", async () => {
    const input = document.createElement("input");
    input.value = "/help";
    document.body.append(input);
    const translateText = vi.fn().mockResolvedValue("帮助");
    const disposeSlash = init({
      ...context(translateText),
      config: {
        sourceLanguage: "auto",
        input: { enabled: true, trigger: "//" },
      } as unknown as FeatureContext["config"],
    });

    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );
    expect(translateText).not.toHaveBeenCalled();
    disposeSlash();

    input.value = "//hello";
    const disposeSpace = init({
      ...context(translateText),
      config: {
        sourceLanguage: "auto",
        input: { enabled: true, trigger: "space3" },
      } as unknown as FeatureContext["config"],
    });
    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );
    expect(translateText).not.toHaveBeenCalled();
    disposeSpace();
  });

  it("detects reply context language across X, Reddit, GitHub, Gmail, Discord, and generic blockquotes", () => {
    document.body.innerHTML = `
      <main>
        <div data-testid="tweetText">This is an English timeline post on the background feed.</div>
      </main>
      <div role="dialog">
        <div data-testid="tweetText">これは新しい機能の発表です。とても楽しみです！</div>
        <textarea id="x-reply"></textarea>
      </div>
    `;
    const xReply = document.getElementById("x-reply") as HTMLTextAreaElement;
    expect(detectReplyContextLanguage(xReply, "x.com")).toBe("ja");

    document.body.innerHTML = `
      <shreddit-comment>
        <div slot="comment">This is a really thoughtful explanation of the architecture and trade-offs.</div>
        <textarea id="reddit-reply"></textarea>
      </shreddit-comment>
    `;
    const redditReply = document.getElementById(
      "reddit-reply",
    ) as HTMLTextAreaElement;
    expect(detectReplyContextLanguage(redditReply, "www.reddit.com")).toBe(
      "en",
    );

    document.body.innerHTML = `
      <div class="timeline-comment-group">
        <div class="js-comment-body">このプルリクエストの変更を確認しました。問題ありません。</div>
        <textarea id="gh-reply"></textarea>
      </div>
    `;
    const ghReply = document.getElementById("gh-reply") as HTMLTextAreaElement;
    expect(detectReplyContextLanguage(ghReply, "github.com")).toBe("ja");

    document.body.innerHTML = `
      <div class="adn">
        <div class="a3s">Bonjour, voici les détails pour la réunion dans le bureau avec une équipe.</div>
        <div id="gmail-reply" contenteditable="true"></div>
      </div>
    `;
    const gmailReply = document.getElementById("gmail-reply") as HTMLElement;
    expect(detectReplyContextLanguage(gmailReply, "mail.google.com")).toBe(
      "fr",
    );

    document.body.innerHTML = `
      <div id="message-content-1">This is an older English message in the channel.</div>
      <div id="message-content-2">오늘은 정말 좋은 날씨입니다. 같이 게임할까요?</div>
      <div id="discord-input" contenteditable="true"></div>
    `;
    const discordInput = document.getElementById("discord-input") as HTMLElement;
    expect(detectReplyContextLanguage(discordInput, "discord.com")).toBe("ko");

    document.body.innerHTML = `
      <blockquote>Das ist eine sehr gute Zusammenfassung für das Team und alle Mitglieder.</blockquote>
      <textarea id="generic-reply"></textarea>
    `;
    const genericReply = document.getElementById(
      "generic-reply",
    ) as HTMLTextAreaElement;
    expect(detectReplyContextLanguage(genericReply, "forum.example.org")).toBe(
      "de",
    );
  });

  it("auto-targets Japanese or English reply language in X dialogs when input.targetLanguage is auto", async () => {
    setLocation("https://x.com/user/status/12345");
    document.body.innerHTML = `
      <div role="dialog">
        <div data-testid="tweetText">この論文のアイデアは本当に素晴らしいですね！</div>
        <textarea id="reply-ja"></textarea>
      </div>
    `;
    const replyJa = document.getElementById("reply-ja") as HTMLTextAreaElement;
    replyJa.value = "//我觉得这个想法非常有意思";
    const translateText = vi
      .fn()
      .mockResolvedValue("このアイデアはとても面白いと思います");
    const disposeJa = init({
      ...context(translateText),
      config: {
        sourceLanguage: "auto",
        targetLanguage: "zh-CN",
        input: { enabled: true, targetLanguage: "auto" },
      } as unknown as FeatureContext["config"],
    });

    replyJa.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );
    await vi.waitFor(() =>
      expect(replyJa.value).toBe("このアイデアはとても面白いと思います"),
    );
    expect(translateText).toHaveBeenCalledWith(
      "我觉得这个想法非常有意思",
      "auto",
      "ja",
    );
    disposeJa();

    document.body.innerHTML = `
      <div role="dialog">
        <div data-testid="tweetText">This is a great breakdown of the benchmark results and methodology.</div>
        <textarea id="reply-en"></textarea>
      </div>
    `;
    const replyEn = document.getElementById("reply-en") as HTMLTextAreaElement;
    replyEn.value = "//我也完全同意这个结论";
    const translateEn = vi
      .fn()
      .mockResolvedValue("I completely agree with this conclusion");
    const disposeEn = init({
      ...context(translateEn),
      config: {
        sourceLanguage: "auto",
        targetLanguage: "zh-CN",
        input: { enabled: true, targetLanguage: "auto" },
      } as unknown as FeatureContext["config"],
    });

    replyEn.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );
    await vi.waitFor(() =>
      expect(replyEn.value).toBe("I completely agree with this conclusion"),
    );
    expect(translateEn).toHaveBeenCalledWith(
      "我也完全同意这个结论",
      "auto",
      "en",
    );
    disposeEn();
  });

  it("falls back cleanly when no reply context exists or when input matches reply context language", async () => {
    setLocation("https://example.com/chat");
    const input = document.createElement("textarea");
    input.value = "//你好世界";
    document.body.append(input);
    const translateText = vi.fn().mockResolvedValue("Hello world");
    const dispose = init({
      ...context(translateText),
      config: {
        sourceLanguage: "auto",
        targetLanguage: "zh-CN",
        input: { enabled: true, targetLanguage: "auto" },
      } as unknown as FeatureContext["config"],
    });

    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );
    await vi.waitFor(() => expect(input.value).toBe("Hello world"));
    expect(translateText).toHaveBeenCalledWith("你好世界", "auto", "en");

    // English input with no context (or same-language English context) falls back to config.targetLanguage
    const quote = document.createElement("blockquote");
    quote.textContent =
      "This is an English quote with enough words to detect English.";
    document.body.prepend(quote);
    translateText.mockResolvedValueOnce("这是一个测试句子");
    input.value = "//This is a test sentence for translation with context";
    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );
    await vi.waitFor(() => expect(input.value).toBe("这是一个测试句子"));
    expect(translateText).toHaveBeenLastCalledWith(
      "This is a test sentence for translation with context",
      "auto",
      "zh-CN",
    );
    dispose();
  });

  it("ignores injected data-imt and data-byok bilingual translations when detecting reply context language", () => {
    document.body.innerHTML = `
      <div role="dialog">
        <div data-testid="tweetText">
          <span>これは素晴らしい発表ですね！</span>
          <font data-imt="target">这是一次非常棒的发布，涵盖了极其详尽的技术细节与架构演进说明，用来测试中文译文占比远超日文原文时是否会被误判成中文。</font>
          <span data-byok="target">补充的中文双语对照译文内容</span>
        </div>
        <textarea id="x-bilingual-reply"></textarea>
      </div>
    `;
    const reply = document.getElementById(
      "x-bilingual-reply",
    ) as HTMLTextAreaElement;
    expect(detectReplyContextLanguage(reply, "x.com")).toBe("ja");
  });

  it("respects explicit input.targetLanguage even when autoTargetLanguage is true", async () => {
    setLocation("https://x.com/user/status/999");
    document.body.innerHTML = `
      <div role="dialog">
        <div data-testid="tweetText">この論文のアイデアは本当に素晴らしいですね！</div>
        <textarea id="explicit-target-reply"></textarea>
      </div>
    `;
    const reply = document.getElementById(
      "explicit-target-reply",
    ) as HTMLTextAreaElement;
    const explicitConfig = {
      targetLanguage: "zh-CN",
      input: {
        enabled: true,
        targetLanguage: "en",
        autoTargetLanguage: true,
      },
    } as unknown as FeatureContext["config"];

    expect(
      resolveInputTargetLanguage(reply, "我觉得很棒", explicitConfig, "x.com"),
    ).toBe("en");

    reply.value = "//我觉得很棒";
    const translateText = vi.fn().mockResolvedValue("I think it is great");
    const dispose = init({
      ...context(translateText),
      config: {
        ...explicitConfig,
        sourceLanguage: "auto",
      },
    });

    reply.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );
    await vi.waitFor(() => expect(reply.value).toBe("I think it is great"));
    expect(translateText).toHaveBeenCalledWith("我觉得很棒", "auto", "en");
    dispose();
  });

  it("removes visible targetBar on dispose even when no translation is pending", () => {
    const input = document.createElement("textarea");
    input.value = "//hello";
    document.body.append(input);
    const dispose = init({
      ...context(),
      config: {
        sourceLanguage: "auto",
        targetLanguage: "zh-CN",
        input: { enabled: true, showTargetBar: true },
      } as unknown as FeatureContext["config"],
    });

    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    expect(document.querySelector('[data-imt="input-target"]')).not.toBeNull();

    // Dispose without starting any pending translation.
    dispose();
    expect(document.querySelector('[data-imt="input-target"]')).toBeNull();
  });

  it("never returns auto from resolveInputTargetLanguage", () => {
    const input = document.createElement("textarea");
    document.body.append(input);

    const autoPageAndInput = {
      targetLanguage: "auto",
      input: {
        enabled: true,
        targetLanguage: "auto",
        autoTargetLanguage: true,
      },
    } as unknown as FeatureContext["config"];

    expect(
      resolveInputTargetLanguage(input, "hello world", autoPageAndInput, "example.com"),
    ).toBe("zh-CN");
    expect(
      resolveInputTargetLanguage(input, "你好世界", autoPageAndInput, "example.com"),
    ).toBe("en");
    expect(
      resolveInputTargetLanguage(input, "12345", autoPageAndInput, "example.com"),
    ).toBe("zh-CN");
  });

  it("auto-translates Chinese to English and English/Japanese/Korean to zh-CN in default config", async () => {
    setLocation("https://example.com/form");
    const input = document.createElement("textarea");
    document.body.append(input);

    const defaultConfig = {
      sourceLanguage: "auto",
      targetLanguage: "zh-CN",
      input: {
        enabled: true,
        targetLanguage: undefined,
        autoTargetLanguage: false,
      },
    } as unknown as FeatureContext["config"];

    expect(
      resolveInputTargetLanguage(input, "你好世界", defaultConfig, "example.com"),
    ).toBe("en");
    expect(
      resolveInputTargetLanguage(
        input,
        "Hello world",
        defaultConfig,
        "example.com",
      ),
    ).toBe("zh-CN");
    expect(
      resolveInputTargetLanguage(
        input,
        "こんにちは世界",
        defaultConfig,
        "example.com",
      ),
    ).toBe("zh-CN");
    expect(
      resolveInputTargetLanguage(
        input,
        "안녕하세요 세계",
        defaultConfig,
        "example.com",
      ),
    ).toBe("zh-CN");

    vi.useFakeTimers();
    vi.setSystemTime(0);
    const translateText = vi
      .fn()
      .mockResolvedValueOnce("你好世界")
      .mockResolvedValueOnce("Hello world");
    const dispose = init({
      ...context(translateText),
      config: defaultConfig,
    });

    // English -> zh-CN via triple space
    input.value = "Hello world";
    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: " " }),
    );
    input.value = "Hello world ";
    vi.advanceTimersByTime(300);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: " " }),
    );
    input.value = "Hello world  ";
    vi.advanceTimersByTime(300);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: " " }),
    );
    await Promise.resolve();
    expect(translateText).toHaveBeenNthCalledWith(
      1,
      "Hello world",
      "auto",
      "zh-CN",
    );
    expect(input.value).toBe("你好世界");

    // Chinese -> en via triple space
    vi.advanceTimersByTime(2_000);
    input.value = "你好世界";
    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: " " }),
    );
    input.value = "你好世界 ";
    vi.advanceTimersByTime(300);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: " " }),
    );
    input.value = "你好世界  ";
    vi.advanceTimersByTime(300);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: " " }),
    );
    await Promise.resolve();
    expect(translateText).toHaveBeenNthCalledWith(2, "你好世界", "auto", "en");
    expect(input.value).toBe("Hello world");
    dispose();
  });

  it("parses // double-slash language aliases and triggers translation on Enter", async () => {
    expect(parseTranslationInput("//zh Hello world", "en")).toEqual({
      text: "Hello world",
      targetLanguage: "zh-CN",
    });
    expect(parseTranslationInput("//ja Hello world", "en")).toEqual({
      text: "Hello world",
      targetLanguage: "ja",
    });
    expect(parseTranslationInput("//en 你好", "zh-CN")).toEqual({
      text: "你好",
      targetLanguage: "en",
    });
    expect(parseTranslationInput("/zh Hello world", "en")).toEqual({
      text: "Hello world",
      targetLanguage: "zh-CN",
    });
    expect(parseTranslationInput("//Hello world", "zh-CN")).toEqual({
      text: "Hello world",
      targetLanguage: "zh-CN",
    });
    expect(parseTranslationInput("// hello world", "zh-CN")).toEqual({
      text: "hello world",
      targetLanguage: "zh-CN",
    });
    expect(parseTranslationInput("//how are you", "zh-CN")).toEqual({
      text: "how are you",
      targetLanguage: "zh-CN",
    });

    const input = document.createElement("textarea");
    document.body.append(input);
    const translateText = vi
      .fn()
      .mockResolvedValueOnce("你好，世界")
      .mockResolvedValueOnce("こんにちは世界");
    const dispose = init({
      ...context(translateText),
      config: {
        sourceLanguage: "auto",
        targetLanguage: "zh-CN",
        input: { enabled: true },
      } as unknown as FeatureContext["config"],
    });

    input.value = "//zh Hello world";
    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );
    await vi.waitFor(() => expect(input.value).toBe("你好，世界"));
    expect(translateText).toHaveBeenNthCalledWith(
      1,
      "Hello world",
      "auto",
      "zh-CN",
    );

    input.value = "//ja Hello world";
    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );
    await vi.waitFor(() => expect(input.value).toBe("こんにちは世界"));
    expect(translateText).toHaveBeenNthCalledWith(
      2,
      "Hello world",
      "auto",
      "ja",
    );
    dispose();
  });

  it("ignores password and non-text inputs", async () => {
    const translateText = vi.fn().mockResolvedValue("leaked");
    const dispose = init(context(translateText));

    for (const type of ["password", "email", "number", "date", "checkbox"]) {
      const input = document.createElement("input");
      input.type = type;
      input.value = "//secret";
      document.body.append(input);
      input.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
      );
    }

    await Promise.resolve();
    expect(translateText).not.toHaveBeenCalled();
    dispose();
  });

  it("triggers on single-slash language prefix /ja text, lists all languages in targetBar, handles trailingTriggerCount=1, uses execCommand on contentEditable, and surfaces errors", async () => {
    const translateText = vi
      .fn()
      .mockResolvedValueOnce("こんにちは")
      .mockResolvedValueOnce("translated-once")
      .mockResolvedValueOnce("rich-replaced")
      .mockRejectedValueOnce(new Error("429 Too Many Requests"));

    const dispose = init({
      ...context(translateText),
      config: {
        sourceLanguage: "auto",
        targetLanguage: "zh-CN",
        input: {
          enabled: true,
          trigger: "//",
          startingTriggerKey: "/",
          showTargetBar: true,
        },
      } as unknown as FeatureContext["config"],
    });

    const input = document.createElement("textarea");
    input.value = "/ja hello";
    document.body.append(input);
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    const select = document
      .querySelector('[data-imt="input-target"]')
      ?.shadowRoot?.querySelector("select");
    expect(select).not.toBeNull();
    expect(select!.options.length).toBeGreaterThan(10);

    input.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );
    await vi.waitFor(() => expect(input.value).toBe("こんにちは"));
    expect(translateText).toHaveBeenNthCalledWith(1, "hello", "auto", "ja");
    dispose();

    // trailingTriggerCount === 1 should NOT slice(0, -0) to empty string
    const disposeCount1 = init({
      ...context(translateText),
      config: {
        sourceLanguage: "auto",
        targetLanguage: "zh-CN",
        input: {
          enabled: true,
          triggerMode: "trailing",
          trailingTriggerKey: "Tab",
          trailingTriggerCount: 1,
        },
      } as unknown as FeatureContext["config"],
    });
    const singleInput = document.createElement("input");
    singleInput.value = "hello world";
    document.body.append(singleInput);
    singleInput.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Tab" }),
    );
    await vi.waitFor(() => expect(singleInput.value).toBe("translated-once"));
    expect(translateText).toHaveBeenNthCalledWith(
      2,
      "hello world",
      "auto",
      "zh-CN",
    );
    disposeCount1();

    // contentEditable prefers document.execCommand("insertText")
    const execSpy = vi.fn().mockReturnValue(true);
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: execSpy,
    });
    const disposeEditable = init(context(translateText));
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    editable.textContent = "//rich text";
    document.body.append(editable);
    editable.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );
    await vi.waitFor(() =>
      expect(execSpy).toHaveBeenCalledWith("insertText", false, "rich-replaced"),
    );

    // Failed translation surfaces an error notice instead of swallowing silently
    const failInput = document.createElement("input");
    failInput.value = "//will fail";
    document.body.append(failInput);
    failInput.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );
    await vi.waitFor(() => {
      const notice = document.querySelector('[data-imt="input-error"]');
      expect(notice?.shadowRoot?.textContent).toContain("429 Too Many Requests");
    });
    disposeEditable();
    expect(document.querySelector('[data-imt="input-error"]')).toBeNull();
  });

  it("writeTranslatedTextToField supports dual/replace modes, native setters, and 4-stage verified contenteditable fallback", () => {
    // 1) Single-line <input> dual mode uses space separator and fires input + change.
    const input = document.createElement("input");
    input.value = "hello";
    document.body.append(input);
    const inputEvents: string[] = [];
    input.addEventListener("input", () => inputEvents.push("input"));
    input.addEventListener("change", () => inputEvents.push("change"));

    expect(
      writeTranslatedTextToField(input, "你好", {
        mode: "dual",
        originalText: "hello",
      }),
    ).toBe(true);
    expect(input.value).toBe("hello 你好");
    expect(inputEvents).toEqual(["input", "change"]);

    // 2) 1-row textarea uses space; multi-row textarea uses newline.
    const oneRowTa = document.createElement("textarea");
    oneRowTa.rows = 1;
    document.body.append(oneRowTa);
    expect(
      writeTranslatedTextToField(oneRowTa, "你好", {
        mode: "dual",
        originalText: "hello",
      }),
    ).toBe(true);
    expect(oneRowTa.value).toBe("hello 你好");

    const multiTa = document.createElement("textarea");
    multiTa.rows = 3;
    document.body.append(multiTa);
    expect(
      writeTranslatedTextToField(multiTa, "你好", {
        mode: "dual",
        originalText: "hello",
      }),
    ).toBe(true);
    expect(multiTa.value).toBe("hello\n你好");

    // 3) Stage 1: Lexical contenteditable handled via paste event stops before execCommand.
    const lexical = document.createElement("div");
    lexical.setAttribute("contenteditable", "true");
    lexical.setAttribute("data-lexical-editor", "true");
    lexical.innerHTML = "<p><span>\u200B</span><span>old text</span></p>";
    document.body.append(lexical);
    const execSpy = vi.fn().mockReturnValue(true);
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: execSpy,
    });
    lexical.addEventListener("paste", (event) => {
      const text = (event as ClipboardEvent).clipboardData?.getData("text/plain");
      if (text) {
        lexical.textContent = text;
      }
    });
    expect(writeTranslatedTextToField(lexical, "stage-1-paste")).toBe(true);
    expect(lexical.textContent).toBe("stage-1-paste");
    expect(execSpy).not.toHaveBeenCalled();

    // 4) Stage 2: execCommand("insertText") converts \n -> \r and verifies DOM update.
    const execEditable = document.createElement("div");
    execEditable.setAttribute("contenteditable", "true");
    execEditable.textContent = "initial";
    document.body.append(execEditable);
    execSpy.mockImplementation((_cmd: string, _ui: boolean, value: string) => {
      execEditable.textContent = value;
      return true;
    });
    expect(writeTranslatedTextToField(execEditable, "line1\nline2")).toBe(true);
    expect(execSpy).toHaveBeenCalledWith("insertText", false, "line1\rline2");

    // 5) Stage 3: TextEvent fallback when stages 1 & 2 do not mutate DOM.
    execSpy.mockReturnValue(false);
    const textEventEditable = document.createElement("div");
    textEventEditable.setAttribute("contenteditable", "true");
    textEventEditable.textContent = "before";
    document.body.append(textEventEditable);
    const origCreateEvent = document.createEvent.bind(document);
    vi.spyOn(document, "createEvent").mockImplementation((type: string) => {
      if (type === "TextEvent") {
        const evt = new Event("textInput", { bubbles: true, cancelable: true }) as Event & {
          data?: string;
          initTextEvent?: (
            t: string,
            b: boolean,
            c: boolean,
            v: Window | null,
            d: string,
          ) => void;
        };
        evt.initTextEvent = (_t, _b, _c, _v, d) => {
          evt.data = d;
        };
        return evt;
      }
      return origCreateEvent(type);
    });
    textEventEditable.addEventListener("textInput", (e) => {
      textEventEditable.textContent = (e as Event & { data?: string }).data ?? "";
    });
    expect(writeTranslatedTextToField(textEventEditable, "stage-3-textevent")).toBe(true);
    expect(textEventEditable.textContent).toBe("stage-3-textevent");

    // 6) Failure fallback: when all 4 stages cannot mutate a locked editor, copies to clipboard and returns false.
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const locked = document.createElement("div");
    locked.setAttribute("contenteditable", "true");
    Object.defineProperty(locked, "textContent", {
      configurable: true,
      get: () => "immutable",
      set: () => undefined,
    });
    document.body.append(locked);
    expect(writeTranslatedTextToField(locked, "copied-fallback")).toBe(false);
    expect(writeText).toHaveBeenCalledWith("copied-fallback");
  });

  it("never toggles contenteditable='false' during in-flight translation, pierces shadow/iframe activeElement, and checks caret at end for trailing triggers", async () => {
    // 1) contenteditable stays "true" while request is in flight, using aria-busy="true".
    let resolveTranslation!: (value: string) => void;
    const translateText = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveTranslation = resolve;
        }),
    );
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    editable.textContent = "//hello rich";
    document.body.append(editable);
    const dispose = init(context(translateText));

    editable.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );
    expect(editable.getAttribute("contenteditable")).toBe("true");
    expect(editable.getAttribute("aria-busy")).toBe("true");

    resolveTranslation("你好富文本");
    await vi.waitFor(() => expect(editable.textContent).toBe("你好富文本"));
    expect(editable.getAttribute("contenteditable")).toBe("true");
    expect(editable.hasAttribute("aria-busy")).toBe(false);
    dispose();

    // 2) getDeepActiveElement pierces open ShadowRoot and same-origin iframe.
    const shadowHost = document.createElement("div");
    document.body.append(shadowHost);
    const shadow = shadowHost.attachShadow({ mode: "open" });
    const shadowInput = document.createElement("input");
    shadow.append(shadowInput);
    shadowInput.focus();
    expect(getDeepActiveElement(document)).toBe(shadowInput);

    const iframe = document.createElement("iframe");
    document.body.append(iframe);
    const frameInput = iframe.contentDocument!.createElement("input");
    iframe.contentDocument!.body.append(frameInput);
    Object.defineProperty(document, "activeElement", {
      configurable: true,
      get: () => iframe,
    });
    frameInput.focus();
    expect(getDeepActiveElement(document)).toBe(frameInput);
    Reflect.deleteProperty(document, "activeElement");

    // 3) Trailing triple-space does NOT trigger when caret is in the middle of text.
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const midInput = document.createElement("textarea");
    midInput.value = "hello  world";
    document.body.append(midInput);
    midInput.setSelectionRange(7, 7);
    const midTranslate = vi.fn().mockResolvedValue("should-not-run");
    const disposeMid = init(context(midTranslate));

    midInput.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: " " }),
    );
    vi.advanceTimersByTime(200);
    midInput.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: " " }),
    );
    vi.advanceTimersByTime(200);
    midInput.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: " " }),
    );
    await Promise.resolve();
    expect(midTranslate).not.toHaveBeenCalled();
    disposeMid();
  });

  it("accepts multi-line whitespace/newline normalization in Stage 1, honors config.input.mode='dual', and supports cross-realm iframe inputs", async () => {
    // 1) Multi-line rich editor (e.g. ProseMirror/Lexical) inserting extra blank lines passes Stage 1 verification without falling back to Stage 2/4.
    const rich = document.createElement("div");
    rich.setAttribute("contenteditable", "true");
    rich.textContent = "old";
    document.body.append(rich);
    const execSpy = vi.fn().mockReturnValue(true);
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: execSpy,
    });
    rich.addEventListener("paste", (event) => {
      const text = (event as ClipboardEvent).clipboardData?.getData("text/plain") ?? "";
      // Simulate editor expanding single \n into double \n\n paragraphs.
      rich.textContent = text.replace(/\n/g, "\n\n");
    });
    expect(writeTranslatedTextToField(rich, "first line\nsecond line")).toBe(true);
    expect(execSpy).not.toHaveBeenCalled();

    // 2) config.input.mode === "dual" writes original + translation on // Enter trigger.
    const dualInput = document.createElement("input");
    dualInput.value = "//hello world";
    document.body.append(dualInput);
    const translateText = vi.fn().mockResolvedValue("你好世界");
    const disposeDual = init({
      ...context(translateText),
      config: {
        sourceLanguage: "auto",
        targetLanguage: "zh-CN",
        input: { enabled: true, mode: "dual" },
      } as unknown as FeatureContext["config"],
    });
    dualInput.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );
    await vi.waitFor(() => expect(dualInput.value).toBe("hello world 你好世界"));
    disposeDual();

    // 3) Cross-realm same-origin iframe <input> works with writeTranslatedTextToField.
    const iframe = document.createElement("iframe");
    document.body.append(iframe);
    const frameDoc = iframe.contentDocument!;
    const frameInput = frameDoc.createElement("input");
    frameInput.value = "orig";
    frameDoc.body.append(frameInput);
    expect(
      writeTranslatedTextToField(frameInput, "译文", {
        mode: "dual",
        originalText: "orig",
      }),
    ).toBe(true);
    expect(frameInput.value).toBe("orig 译文");
  });
});
