import { describe, expect, it } from "vitest";

import { builtinRules } from "../../src/background/rules/builtin-rules";
import { generatedRules } from "../../src/background/rules/builtin-rules/index";
import {
  applySelectorCandidates,
  matchRule,
  validateRule,
} from "../../src/background/rules/match";
import { extractParagraphs } from "../../src/content/extract/scanner";
import type { Rule } from "../../src/shared/types";

describe("builtinRules", () => {
  it("keeps at least 100 generated rules plus the twelve hand-written overrides", () => {
    expect(generatedRules.length).toBeGreaterThanOrEqual(100);
    expect(builtinRules).toHaveLength(generatedRules.length + 12);
    expect(new Set(builtinRules.map((rule) => rule.id)).size).toBe(
      builtinRules.length,
    );

    for (const rule of generatedRules as readonly Rule[]) {
      expect(validateRule(rule), rule.id).toEqual({ ok: true, errors: [] });
    }
  });

  it.each([
    ["https://github.com/openai/codex/issues/1", "github"],
    ["https://x.com/openai/status/123", "twitter"],
    ["https://old.reddit.com/r/typescript/comments/abc/post", "reddit"],
    ["https://www.youtube.com/watch?v=abc", "youtube"],
    ["https://m.youtube.com/watch?v=abc", "youtube"],
    ["https://news.ycombinator.com/item?id=1", "hacker-news"],
    ["https://stackoverflow.com/questions/1/example", "stackoverflow"],
    ["https://math.stackexchange.com/questions/1/example", "stackoverflow"],
    ["https://superuser.com/questions/1/example", "stackoverflow"],
    ["https://askubuntu.com/questions/1/example", "stackoverflow"],
    ["https://serverfault.com/questions/1/example", "stackoverflow"],
    ["https://zh.wikipedia.org/wiki/Chrome", "wikipedia"],
    ["https://export.arxiv.org/abs/2609.00001", "arxiv"],
    ["https://arxiv.org/html/2401.00001", "arxiv-html"],
    ["https://medium.com/publication/story-123", "medium"],
    ["https://www.google.co.uk/search?q=vitest", "google-search"],
    ["https://developer.mozilla.org/en-US/docs/Web/API", "ported-mdn"],
    ["https://docs.python.org/3/library/asyncio.html", "ported-python-docs"],
    ["https://huggingface.co/docs/transformers", "ported-huggingface"],
    ["https://www.bing.com/search?q=vitest", "ported-bing"],
    ["https://duckduckgo.com/?q=vitest", "ported-duckduckgo"],
    ["https://www.nytimes.com/section/world", "ported-nytimes"],
    ["https://www.nature.com/articles/example", "ported-nature"],
    ["https://www.amazon.com/dp/example", "ported-amazon"],
    ["https://chatgpt.com/c/example", "ported-chatgpt"],
    ["https://claude.ai/new", "ported-claude"],
    ["https://www.zhihu.com/question/1", "ported-zhihu"],
    ["https://www.bilibili.com/video/BV1", "ported-bilibili"],
  ])("selects %s as %s", (url, id) => {
    expect(matchRule(url).id).toBe(id);
  });

  it("does not apply a built-in rule to an unrelated URL", () => {
    expect(matchRule("https://example.com/article").id).toBe("general");
  });

  it("contains the requested content and exclusion surfaces", () => {
    const byId = Object.fromEntries(
      builtinRules.map((rule) => [rule.id, rule]),
    );

    expect(byId.github.selectors).toEqual(
      expect.arrayContaining([
        ".markdown-body",
        ".release-body",
        ".review-comment",
        "[class^='ChatMessage']",
        ".notifications-list-item .markdown-title",
      ]),
    );
    expect(byId.github.excludeSelectors).toContain(".diff-table");
    expect(byId.twitter.selectors).toEqual(
      expect.arrayContaining([
        "[data-testid='tweetText']",
        "[data-testid='UserDescription']",
        "[aria-label='Grok']",
        "[data-testid='inlinePrompt']",
        ".tweet-text",
        ".js-quoted-tweet-text",
      ]),
    );
    expect(byId.twitter.excludeSelectors).toContain(
      "[data-testid='sidebarColumn']",
    );
    expect(byId.reddit.selectors).toEqual(
      expect.arrayContaining([
        "shreddit-comment [slot='comment']",
        "#right-sidebar-container .md",
        ".thing.comment .usertext-body .md",
      ]),
    );
    expect(byId.youtube.selectors).toEqual(
      expect.arrayContaining([
        "ytd-compact-video-renderer #video-title",
        "ytd-backstage-post-renderer #content-text",
        "h2.slim-video-information-title",
        "ytm-expandable-video-description-body-renderer",
        "ytm-comment-renderer .comment-text",
      ]),
    );
    expect(byId.youtube.excludeSelectors).toContain("#movie_player");
    expect(byId["hacker-news"].selectors).toEqual(
      expect.arrayContaining([".titleline > a", ".comment > .commtext"]),
    );
    expect(byId["hacker-news"].selectors).not.toContain(".titleline");
    expect(byId["hacker-news"].selectors).not.toContain(".comment");
    expect(
      matchRule("https://news.ycombinator.com/").injectedCss?.join("\n"),
    ).toContain('.titleline > a > font[data-imt="target"]');
    expect(byId.stackoverflow.selectors).toEqual([]);
    expect(byId.stackoverflow.excludeSelectors).toContain("code");
    expect(byId.wikipedia.selectors).toEqual([
      "#firstHeading",
      "#mw-content-text",
    ]);
    expect(byId.wikipedia.excludeSelectors).toContain(".references");
    expect(byId.arxiv.selectors).toContain("blockquote.abstract");
    expect(byId["arxiv-html"].selectors).toEqual([]);
    expect(byId.medium.selectors).toEqual([]);
    expect(byId["medium-custom-domain"].selectorMatches).toEqual([
      "meta[property='al:ios:url'][content^='medium://']",
    ]);
    expect(byId["google-search"].selectors).toEqual([]);
    expect(byId["google-search"].blockMinTextCount).toBe(32);
    expect(byId["google-search"].excludeSelectors).toContain("#tads");
    expect(byId["google-search"].excludeSelectors).toContain(
      ".related-question-pair",
    );
  });

  it("preserves generalRule global safety exclusions across major site rules", () => {
    for (const url of [
      "https://github.com/openai/codex/issues/1",
      "https://x.com/openai/status/123",
      "https://www.reddit.com/r/typescript/comments/abc/post",
      "https://www.youtube.com/watch?v=abc",
      "https://news.ycombinator.com/item?id=1",
      "https://stackoverflow.com/questions/1/example",
      "https://en.wikipedia.org/wiki/Chrome",
      "https://arxiv.org/html/2401.00001",
      "https://medium.com/publication/story-123",
      "https://www.google.com/search?q=vitest",
    ]) {
      const merged = matchRule(url);
      expect(merged.excludeSelectors, url).toEqual(
        expect.arrayContaining([
          ".notranslate",
          "[translate='no']",
          ".prism-code",
          ".material-icons",
        ]),
      );
      expect(merged.stayOriginalSelectors, url).toEqual(
        expect.arrayContaining([
          ".katex",
          ".katex-mathml",
          ".MathJax",
          "mjx-container",
        ]),
      );
      expect(merged.stayOriginalTags, url).toEqual(
        expect.arrayContaining(["CODE", "KBD", "VAR", "TIME", "math"]),
      );
    }
  });

  it("does not block ChatGPT, Claude, or Poe assistant responses while protecting code blocks", () => {
    const chatgpt = matchRule("https://chatgpt.com/c/example");
    expect(chatgpt.excludeSelectors).not.toContain(".markdown *");
    expect(chatgpt.excludeSelectors).not.toContain("code");
    expect(chatgpt.excludeSelectors).toEqual(
      expect.arrayContaining(["pre", ".notranslate"]),
    );
    expect(chatgpt.stayOriginalTags).toContain("CODE");

    const chatOpenai = matchRule("https://chat.openai.com/c/example");
    expect(chatOpenai.excludeSelectors).not.toContain(".markdown *");
    expect(chatOpenai.excludeSelectors).not.toContain("code");

    const claude = matchRule("https://claude.ai/chat/example");
    expect(claude.excludeSelectors).not.toContain(".contents *");
    expect(claude.excludeSelectors).not.toContain("code");
    expect(claude.excludeSelectors).toEqual(
      expect.arrayContaining([".code-block__code", "pre", ".notranslate"]),
    );
    expect(claude.excludeTags).toContain("PRE");
    expect(claude.stayOriginalTags).toContain("CODE");

    const poe = matchRule("https://poe.com/chat/example");
    expect(poe.excludeSelectors).not.toContain(
      ".Markdown_markdownContainer__Tz3HQ *",
    );
    expect(poe.excludeSelectors).not.toContain("code");
    expect(poe.excludeSelectors).toEqual(
      expect.arrayContaining(["pre", ".notranslate"]),
    );
    expect(poe.stayOriginalTags).toContain("CODE");

    // Live extraction regression: inline <code> must stay as placeholder, not be stripped.
    for (const url of [
      "https://chatgpt.com/c/1",
      "https://claude.ai/chat/1",
    ]) {
      const rule = matchRule(url);
      document.body.innerHTML =
        '<div class="markdown"><p>Call <code>fetchData()</code> now.</p></div>';
      const paragraphs = extractParagraphs(document.body, rule);
      expect(paragraphs, url).toHaveLength(1);
      expect(paragraphs[0]!.placeholders.size, url).toBe(1);
      expect(paragraphs[0]!.text, url).toContain("Call ");
      expect(paragraphs[0]!.text, url).toContain(" now.");
    }
    document.body.innerHTML = "";
  });

  it("does not leak harmful exclusions from lower-priority ported rules into Top-10 sites", () => {
    const github = matchRule("https://github.com/owner/repo/issues/1");
    expect(github.excludeSelectors).not.toContain(".markdown-body h3");
    expect(github.excludeSelectors).not.toContain("a[data-hovercard-type]");
    expect(github.excludeSelectors).not.toContain("[aria-label*='language']");

    const reddit = matchRule("https://www.reddit.com/r/ts/");
    expect(reddit.excludeSelectors).not.toContain("faceplate-tracker");

    const youtube = matchRule("https://www.youtube.com/watch?v=1");
    expect(youtube.excludeSelectors).not.toContain("ytd-live-chat-frame");

    const googleSearch = matchRule("https://www.google.com/search?q=vitest");
    expect(googleSearch.excludeSelectors).not.toContain("code");
    expect(googleSearch.excludeSelectors).toContain("pre");
    expect(googleSearch.isTransformPreTagNewLine).toBe(false);

    document.body.innerHTML =
      '<div><pre><code>const x = 1;</code></pre><p>Call <code>fetchData()</code> now.</p></div>';
    const searchParagraphs = extractParagraphs(document.body, googleSearch);
    expect(searchParagraphs).toHaveLength(1);
    expect(searchParagraphs[0]!.placeholders.size).toBe(1);
    expect(searchParagraphs[0]!.text).not.toContain("const x = 1;");
    document.body.innerHTML = "";
  });

  it("keeps arXiv HTML unrestricted for headings/lists while protecting math & code", () => {
    const arxivHtml = matchRule("https://arxiv.org/html/2401.00001");
    expect(arxivHtml.id).toBe("arxiv-html");
    expect(arxivHtml.selectors).toEqual([]);
    expect(arxivHtml.excludeSelectors).toEqual(
      expect.arrayContaining([".ltx_equation", ".ltx_bibliography", "pre"]),
    );
    expect(arxivHtml.stayOriginalSelectors).toEqual(
      expect.arrayContaining([".ltx_Math", ".katex", ".MathJax", "mjx-container"]),
    );
    expect(arxivHtml.stayOriginalSelectors).not.toContain(".ltx_note");
    expect(arxivHtml.stayOriginalTags?.map((tag) => tag.toUpperCase())).toEqual(
      expect.arrayContaining(["MATH", "CODE", "IMG", "SUP", "SUB"]),
    );
  });

  it("matches custom-domain Medium publications via selectorMatches", () => {
    document.head.innerHTML =
      '<meta property="al:ios:url" content="medium://p/123456">';
    const bgRule = matchRule("https://towardsdatascience.com/great-post");
    expect(bgRule.id).toBe("general");
    const resolved = applySelectorCandidates(bgRule, document);
    expect(resolved.id).toBe("medium-custom-domain");
    expect(resolved.selectors).toEqual([]);
    expect(resolved.excludeSelectors).toContain(".speechify-ignore");

    document.head.innerHTML = "";
    const plainResolved = applySelectorCandidates(bgRule, document);
    expect(plainResolved.id).toBe("general");
  });

  it("keeps the twelve reviewed rules last so they override generated data", () => {
    expect(builtinRules.slice(-12).map(({ id }) => id)).toEqual([
      "github",
      "twitter",
      "reddit",
      "youtube",
      "hacker-news",
      "stackoverflow",
      "wikipedia",
      "arxiv",
      "arxiv-html",
      "medium-custom-domain",
      "medium",
      "google-search",
    ]);
  });

  it("uses syntactically valid CSS selectors", () => {
    const selectorFields = [
      "selectorMatches",
      "selectors",
      "additionalSelectors",
      "excludeSelectors",
      "additionalExcludeSelectors",
      "stayOriginalSelectors",
      "additionalStayOriginalSelectors",
      "atomicBlockSelectors",
      "additionalAtomicBlockSelectors",
      "extraInlineSelectors",
      "additionalExtraInlineSelectors",
      "extraBlockSelectors",
      "additionalExtraBlockSelectors",
      "shadowRootSelectors",
      "additionalShadowRootSelectors",
      "mutationExcludeSelectors",
      "additionalMutationExcludeSelectors",
      "likePreSelectors",
      "translationOnlySelectors",
      "aiStreamingSelectors",
    ] as const;

    for (const rule of builtinRules) {
      for (const field of selectorFields) {
        for (const selector of rule[field] ?? []) {
          expect(
            () => document.querySelector(selector),
            `${rule.id}.${field}: ${selector}`,
          ).not.toThrow();
        }
      }
    }
  });

  it("keeps Wikipedia .texhtml stacked index expressions inline without splitting the sentence", () => {
    const rule = matchRule("https://en.wikipedia.org/wiki/Tensor");
    document.body.innerHTML = `
      <h1 id="firstHeading"><span class="mw-page-title-main">Artificial intelligence</span></h1>
      <div id="mw-content-text"><div class="mw-parser-output">
        <p id="tensor-p">A tensor may be denoted <span class="texhtml">T<span style="display:inline-block"><sup>i</sup><br><sub>j</sub></span></span> and both represent matrices.</p>
      </div></div>
    `;
    const paragraphs = extractParagraphs(document.body, rule);
    expect(paragraphs.some((p) => p.container.id === "firstHeading")).toBe(true);
    const tensorParas = paragraphs.filter((p) => p.container.id === "tensor-p");
    expect(tensorParas).toHaveLength(1);
    expect(tensorParas[0]!.text).toContain("A tensor may be denoted");
    expect(tensorParas[0]!.text).toContain("and both represent matrices.");
  });

  it("keeps v1-othermathsites safe: preserves enableRichTranslate, .notranslate, and math stayOriginal/extraInline selectors", () => {
    document.body.innerHTML =
      '<article><p>Euler formula <math><mi>e</mi></math> and <mjx-container>x</mjx-container>.</p></article>';
    for (const url of [
      "https://example.com/math-blog",
      "https://en.wikipedia.org/wiki/Euler%27s_identity",
      "https://claude.ai/chat/123",
      "https://stackoverflow.com/questions/1/math",
    ]) {
      const bg = matchRule(url);
      const resolved = applySelectorCandidates(bg, document);
      expect(resolved.enableRichTranslate, url).toBe(true);
      expect(resolved.excludeSelectors, url).toContain(".notranslate");
      expect(resolved.excludeSelectors, url).toContain("[translate='no']");
      expect(resolved.stayOriginalSelectors, url).toEqual(
        expect.arrayContaining([
          "math",
          "mjx-container",
          "[class*='MathJax']",
          ".katex",
          ".mwe-math-element",
          ".ltx_Math",
        ]),
      );
      expect(resolved.extraInlineSelectors, url).toEqual(
        expect.arrayContaining([
          "math",
          "mjx-container",
          "[class*='MathJax']",
          ".katex",
          ".mwe-math-element",
          ".ltx_Math",
        ]),
      );
    }
    document.body.innerHTML = "";
  });

  it("preserves flagship site selectors, additive likePreSelectors, AI streaming selectors, and mixed-mode translationOnlySelectors", () => {
    const whatsapp = matchRule("https://web.whatsapp.com/");
    expect(whatsapp.selectors).toEqual(
      expect.arrayContaining([
        "._akbu",
        "[role=list]",
        ".copyable-text",
        ".quoted-mention",
        "span.selectable-text.copyable-text",
      ]),
    );

    const x = matchRule("https://x.com/openai/status/123");
    expect(x.selectors).toEqual(
      expect.arrayContaining([
        "[role=dialog]",
        ".font-chirp.text-body.font-normal",
        "[data-testid='UserCell'] [class='css-1jxf684 r-bcqeeo r-1ttztb7 r-qvutc0 r-poiln3']",
        "[class='css-g5y9jx r-16y2uox r-1wbh5a2 r-1habvwh'] .css-g5y9jx [data-testid=primaryColumn] [aria-label*='Grok'] [class='css-g5y9jx r-1awozwy r-16lk18l r-13qz1uu'] [class='css-146c3p1 r-bcqeeo r-1ttztb7 r-qvutc0 r-37j5jr r-rjixqe r-16dba41 r-imh66m']",
      ]),
    );
    expect(x.likePreSelectors).toEqual(
      expect.arrayContaining([
        "[data-testid=tweetText]",
        "[data-testid=tweetText] *",
        "[data-testid=longformRichTextComponent] .longform-unstyled span[data-text]",
      ]),
    );
    expect(x.likePreSelectors).not.toContain("pre");
    expect(x.excludeTags).toContain("PRE");

    const yt = matchRule("https://www.youtube.com/watch?v=abc");
    expect(yt.likePreSelectors).not.toContain("pre");
    expect(yt.excludeTags).toContain("PRE");

    // Verify <pre> code blocks on X Articles/Grok and YouTube stay protected and are not matched by likePreSelectors
    document.body.innerHTML =
      '<article><div class="x-article-body"><p>Hello X article prose.</p><pre><code>const secret = 42;</code></pre></div></article>';
    const xParagraphs = extractParagraphs(document.body, x);
    expect(xParagraphs.map((p) => p.text).join(" ")).toContain(
      "Hello X article prose.",
    );
    expect(xParagraphs.map((p) => p.text).join(" ")).not.toContain(
      "const secret = 42;",
    );
    document.body.innerHTML =
      '<div id="description-inline-expander"><pre><code>npm install pkg</code></pre><span>Video description text here.</span></div>';
    const ytParagraphs = extractParagraphs(document.body, yt);
    expect(ytParagraphs.map((p) => p.text).join(" ")).not.toContain(
      "npm install pkg",
    );
    document.body.innerHTML = "";

    const github = matchRule("https://github.com/openai/codex");
    expect(github.selectors).toEqual(
      expect.arrayContaining([
        "h1",
        "#memex-project-view-root a [class^='prc-Text-Text']",
        "main div[class^='QuickSetupBox-module_'][class$='_QuickSetup'] > div[class^='QuickSetupBox-module_'][class*='_Header'] > :is(h3, p)",
        "main div[class^='QuickSetupBox-module_'][class$='_QuickSetup'] div[class^='GitCommandsBlock-module_'][class$='_CommandRow'] > h3",
        "[class*=prc-FormControl] > [class*=prc-Text], [class*=prc-FormControl] [class*=prc-FormControl-LabelContainer] [class*=prc-Text]",
        ".Layout-main react-partial pre",
        "dialog-helper",
        "#spaces-list",
      ]),
    );

    const reddit = matchRule("https://www.reddit.com/r/typescript/");
    expect(reddit.selectors).toEqual(
      expect.arrayContaining(["h1", "[data-adclicklocation=media]"]),
    );

    expect(
      matchRule("https://chatgpt.com/c/1").aiStreamingSelectors,
    ).toEqual(
      expect.arrayContaining([
        "button[data-testid='stop-button']",
        ".result-streaming",
      ]),
    );
    expect(matchRule("https://claude.ai/chat/1").aiStreamingSelectors).toEqual(
      expect.arrayContaining(["[data-is-streaming='true']"]),
    );
    expect(matchRule("https://poe.com/chat/1").aiStreamingSelectors).toEqual(
      expect.arrayContaining(["[class*='ChatMessage_generating']"]),
    );

    expect(
      matchRule("https://www.bloomberg.com/news/articles/1")
        .translationOnlySelectors,
    ).toContain("[data-component='carousel'] article span");
    expect(
      matchRule("https://polymarket.com/event/test").translationOnlySelectors,
    ).toContain("div[data-index] p.decoration-2");
  });

  it("contains zero dead v1 CSS classes, legacy state attributes, or [default-translate] selectors across all builtinRules", () => {
    const deadPattern =
      /\.immersive-translate-target|\[imt-state=|\[data-imt-p=|\[default-translate\]/;
    for (const rule of builtinRules) {
      const cssEntries = [
        ...(rule.injectedCss ?? []),
        ...(rule.additionalInjectedCss ?? []),
      ];
      for (const css of cssEntries) {
        expect(css, `${rule.id} injectedCss`).not.toMatch(deadPattern);
      }

      const selectorEntries = [
        ...(rule.selectorMatches ?? []),
        ...(rule.selectors ?? []),
        ...(rule.additionalSelectors ?? []),
        ...(rule.excludeSelectors ?? []),
        ...(rule.additionalExcludeSelectors ?? []),
        ...(rule.excludeSelectorsRemove ?? []),
      ];
      for (const selector of selectorEntries) {
        expect(selector, `${rule.id} selector`).not.toMatch(deadPattern);
      }
    }
  });
});
