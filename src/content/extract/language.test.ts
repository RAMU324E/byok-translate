import { afterEach, describe, expect, it } from "vitest";

import {
  detectPageLanguage,
  detectTextLanguage,
  isParagraphTargetLanguage,
} from "./language";

afterEach(() => {
  document.documentElement.lang = "";
  document.body.replaceChildren();
});

describe("detectPageLanguage and extract language helpers", () => {
  it("overrides <html lang='zh-Hans'> when substantial English body/main text >= 80 chars is present", () => {
    document.documentElement.lang = "zh-Hans";
    document.body.innerHTML = `
      <nav>主页 探索 通知 消息 书签 列表 个人资料 更多 发帖</nav>
      <main>
        <article>
          This is an English timeline post on a social network with a localized Chinese interface, and the text is clearly long enough for reliable detection.
        </article>
      </main>
    `;
    expect(detectPageLanguage(document)).toBe("en");
  });

  it("overrides <html lang='zh-Hans'> when substantial Japanese body text >= 80 chars is present", () => {
    document.documentElement.lang = "zh-Hans";
    document.body.innerHTML = `
      <p>これは日本語で書かれた作品紹介と最新エピソードのお知らせです。毎週金曜日に新しいチャプターが公開され、登場人物の物語が大きく展開していきます。ぜひ最新話もご覧ください。</p>
    `;
    expect(detectPageLanguage(document)).toBe("ja");
  });

  it("falls back to <html lang> when visible body text is shorter than 80 chars", () => {
    document.documentElement.lang = "zh-Hans";
    document.body.textContent = "This short English label is under eighty chars.";
    expect(detectPageLanguage(document)).toBe("zh-CN");
  });

  it("falls back to <html lang> when visible body text detects as auto", () => {
    document.documentElement.lang = "ja";
    document.body.textContent =
      "GitHub React Vite TypeScript Playwright Nodejs Chromium Firefox Safari WebKit ".repeat(
        3,
      );
    expect(detectPageLanguage(document)).toBe("ja");
  });

  it("ignores script and style content when sampling page text", () => {
    document.documentElement.lang = "zh-Hans";
    document.body.innerHTML = `
      <script>
        const msg = "This is a long English script block that should never affect visible language detection at all.";
      </script>
      <p>短文</p>
    `;
    expect(detectPageLanguage(document)).toBe("zh-CN");
  });

  it("detects Kanji-heavy Japanese at >= 3% kana and honors translationLanguagePairs", () => {
    expect(detectTextLanguage("進撃の巨人最終決戦完全版特典映像収録決定")).toBe(
      "ja",
    );
    expect(
      isParagraphTargetLanguage("这是一个简体中文段落。", "zh-TW", [
        { from: "zh-CN", to: "zh-TW" },
      ]),
    ).toBe(false);
    expect(
      isParagraphTargetLanguage("这是一个简体中文段落。", "zh-TW", []),
    ).toBe(true);
  });

  it("ignores stylesheet-hidden landmarks and preserves Han-only Japanese terms under Japanese context", () => {
    document.documentElement.lang = "";
    document.head.innerHTML = "<style>.hidden-main { display: none; }</style>";
    document.body.innerHTML = `
      <main class="hidden-main"><article><p>${"这是一段被样式表隐藏的中文内容，不应干扰可见主区域的语种检测结果。".repeat(3)}</p></article></main>
      <main><p>${"This visible English main region contains substantial prose for accurate language detection. ".repeat(2)}</p></main>
    `;
    expect(detectPageLanguage(document)).toBe("en");

    // Explicit Japanese source never skips Han-only Japanese terms as Chinese.
    for (const term of ["取引先一覧", "注文履歴", "送料無料"]) {
      expect(
        isParagraphTargetLanguage(term, "zh-CN", [], {
          sourceLanguage: "ja",
          pageLanguage: "ja",
        }),
      ).toBe(false);
    }
    // Auto source on a Japanese page translates short Han-only terms while skipping Chinese prose.
    expect(
      isParagraphTargetLanguage("取引先一覧", "zh-CN", [], {
        sourceLanguage: "auto",
        pageLanguage: "ja",
      }),
    ).toBe(false);
    expect(
      isParagraphTargetLanguage("这个视频太好看了，谢谢分享", "zh-CN", [], {
        sourceLanguage: "auto",
        pageLanguage: "ja",
      }),
    ).toBe(true);
  });
});
