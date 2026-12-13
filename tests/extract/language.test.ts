import { afterEach, describe, expect, it, vi } from "vitest";

import {
  detectLanguageEnhanced,
  detectPageLanguage,
  detectTextLanguage,
  isParagraphTargetLanguage,
} from "../../src/content/extract/language";

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.lang = "";
  document.body.replaceChildren();
});

describe("advanced language detection", () => {
  it.each([
    ["en", "This is the story of a city and the people who live in it."],
    ["fr", "Ceci est une histoire de la ville et des personnes qui vivent dans cette région."],
    ["de", "Das ist die Geschichte der Stadt und der Menschen, die dort leben."],
    ["es", "Esta es la historia de la ciudad y de las personas que viven en ella."],
    ["it", "Questa è la storia della città e delle persone che vivono nel paese."],
    ["pt", "Esta é a história da cidade e das pessoas que vivem com uma família."],
    ["vi", "Đây là một câu chuyện về những người đã sống trong thành phố và có gia đình."],
    ["ru", "Это история о городе и о людях, которые живут в нём много лет."],
    ["ja", "これは町で暮らしている人々についての物語です。"],
    ["ko", "이 글은 도시에 사는 사람들에 대한 이야기입니다."],
    ["zh-CN", "这是一个关于城市生活和当地居民的完整故事。"],
    ["zh-TW", "這是一個關於城市生活與當地居民的完整故事，歡迎閱讀瀏覽。"],
    ["ar", "هذه قصة عن المدينة وعن الناس الذين يعيشون فيها منذ سنوات."],
    ["th", "นี่เป็นเรื่องราวของผู้คนที่อาศัยอยู่ในเมืองและทำงานเพื่อครอบครัว"],
  ] as const)("detects %s samples", (language, text) => {
    expect(detectTextLanguage(text)).toBe(language);
  });

  it("strips URLs, emails, and Markdown link targets before detection", () => {
    expect(
      detectTextLanguage(
        "请查看 https://github.com/organization/very-long-repository-name/issues/98765 获取详情",
      ),
    ).toBe("zh-CN");
    expect(
      detectTextLanguage(
        "联系 support-team@enterprise-example-domain.com 或访问 www.example-long-domain.org/docs 了解",
      ),
    ).toBe("zh-CN");
    expect(
      detectTextLanguage(
        "[日本語ドキュメント](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference) を読む",
      ),
    ).toBe("ja");
  });

  it("uses Chrome LanguageDetector and background CLD3 fallback in detectLanguageEnhanced", async () => {
    // Non-Latin scripts short-circuit locally without external detectors.
    expect(
      await detectLanguageEnhanced("台灣軟體開發者正在使用瀏覽器測試翻譯功能。"),
    ).toBe("zh-TW");

    // Uses built-in LanguageDetector when available.
    const detectSpy = vi.fn(async () => [
      { detectedLanguage: "fr", confidence: 0.92 },
    ]);
    vi.stubGlobal("LanguageDetector", {
      availability: vi.fn(async () => "available"),
      create: vi.fn(async () => ({ detect: detectSpy })),
    });
    expect(await detectLanguageEnhanced("Bonjour monde rapide")).toBe("fr");
    expect(detectSpy).toHaveBeenCalledOnce();

    // Falls back to background detectLanguage when LanguageDetector is absent.
    vi.unstubAllGlobals();
    const sendMessage = vi.fn(async () => ({ lang: "de", reliable: true }));
    vi.stubGlobal("chrome", { runtime: { sendMessage } });
    expect(await detectLanguageEnhanced("Schnelltest ohne Stoppwoerter")).toBe(
      "de",
    );
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: "detectLanguage" }),
      expect.any(Function),
    );
  });

  it("uses html lang before sampled body text", () => {
    document.documentElement.lang = "pt-BR";
    document.body.textContent = "This is an English page with the words that detection uses.";
    expect(detectPageLanguage(document)).toBe("pt");
  });

  it("abstains on ambiguous labels and skips target-language paragraphs", () => {
    expect(detectTextLanguage("Vite Codex API")).toBe("auto");
    expect(isParagraphTargetLanguage("这是一个完整的中文段落。", "zh-CN")).toBe(true);
    expect(isParagraphTargetLanguage("This is an English paragraph on the page.", "zh-CN")).toBe(false);
  });

  it("keeps Traditional-shared chars accurate, ignores translated overlays in detectPageLanguage, and bounds enhanced detection with a 1000ms timeout", async () => {
    // Traditional text containing 台北 / 系统-like shared chars (台, 系, 准, 并, 于) must remain zh-TW.
    expect(detectTextLanguage("台北系統標準並且於今天發布新版本資訊。")).toBe("zh-TW");

    // Translated targets and BYOK UI overlays must not corrupt page language detection.
    document.body.innerHTML = `
      <main>
        <p>This is an original English technical article explaining browser layout and rendering pipelines in detail.<font data-imt="target">这是一段很长的中文译文，用来测试页面语言检测不会被已经渲染的译文节点污染。</font></p>
        <div data-byok="float-ball">这是中文悬浮球界面文本，不应影响页面源语言判断。</div>
      </main>`;
    expect(detectPageLanguage(document)).toBe("en");

    // Hanging LanguageDetector and chrome.runtime.sendMessage must time out cleanly within 1000ms.
    vi.useFakeTimers();
    try {
      vi.stubGlobal("LanguageDetector", {
        availability: vi.fn(() => new Promise(() => undefined)),
        create: vi.fn(() => new Promise(() => undefined)),
      });
      vi.stubGlobal("chrome", {
        runtime: {
          sendMessage: vi.fn(() => undefined),
        },
      });
      const pending = detectLanguageEnhanced(
        "This is a hanging detection test with the words and that for fallback.",
      );
      await vi.advanceTimersByTimeAsync(2100);
      expect(await pending).toBe("en");
    } finally {
      vi.useRealTimers();
    }
  });
});
