import { beforeEach, describe, expect, it, vi } from "vitest";

import { isBlockElement } from "../../src/content/extract/block-detect";
import { isShortChromeRegion } from "../../src/content/extract/main-area";
import { decode } from "../../src/content/extract/placeholder";
import {
  extractParagraphs,
  extractTitle,
  scanParagraphs,
} from "../../src/content/extract/scanner";
import { generalRule } from "../../src/background/rules/defaults";
import { mergeRules } from "../../src/background/rules/match";
import type { Rule } from "../../src/shared/types";

function rule(overrides: Partial<Rule> = {}): Rule {
  return {
    ...generalRule,
    isTranslateTitle: false,
    ...overrides,
  };
}

function load(html: string): Document {
  return new DOMParser().parseFromString(
    `<!doctype html><html><head><title>Fixture title</title></head><body>${html}</body></html>`,
    "text/html",
  );
}

function texts(html: string, overrides: Partial<Rule> = {}): string[] {
  const doc = load(html);
  return extractParagraphs(doc.body, rule(overrides)).map(
    (paragraph) => paragraph.text,
  );
}

describe("paragraph scanner fixtures", () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  it("extracts a GitHub issue body without its code block", () => {
    const result = texts(`
      <main>
        <h1><strong>Crash</strong> when saving</h1>
        <div class="comment-body">
          <p>Run <code>pnpm test</code> before opening the issue.</p>
          <pre><code>throw new Error("not prose")</code></pre>
          <p>Read <a href="/docs">the guide</a> for details.</p>
        </div>
      </main>
    `);

    expect(result).toEqual([
      "{1}Crash{/1} when saving",
      "Run {1} before opening the issue.",
      "Read {1}the guide{/1} for details.",
    ]);
  });

  it("extracts a Reddit thread as independent post and comment paragraphs", () => {
    const result = texts(`
      <main>
        <article>
          <h1>Why does this happen?</h1>
          <p class="post-text">The original post has enough detail.</p>
        </article>
        <section class="comments">
          <div class="comment"><p>First useful reply.</p></div>
          <div class="comment"><p>Second useful reply.</p></div>
        </section>
      </main>
    `);

    expect(result).toEqual([
      "Why does this happen?",
      "The original post has enough detail.",
      "First useful reply.",
      "Second useful reply.",
    ]);
  });

  it("extracts a Wikipedia article section in document order", () => {
    const result = texts(`
      <section id="History">
        <h2>History</h2>
        <p>The project began in a small research group.</p>
        <p>It later became a public encyclopedia.</p>
      </section>
    `);

    expect(result).toEqual([
      "History",
      "The project began in a small research group.",
      "It later became a public encyclopedia.",
    ]);
  });

  it("extracts each Hacker News comment separately", () => {
    const result = texts(`
      <table class="comment-tree"><tbody>
        <tr><td class="comment">The first comment adds context.</td></tr>
        <tr><td class="comment">A second comment challenges it.</td></tr>
        <tr><td class="comment">The final comment links evidence.</td></tr>
      </tbody></table>
    `);

    expect(result).toEqual([
      "The first comment adds context.",
      "A second comment challenges it.",
      "The final comment links evidence.",
    ]);
  });

  it("skips a navigation bar of thirty links under subtractive chrome filtering and splits links in whole-page scan", () => {
    const links = Array.from(
      { length: 30 },
      (_, index) => `<a href="/${index + 1}">Link ${index + 1}</a>`,
    ).join("");
    const doc = load(`<nav>${links}</nav>`);

    const mainModeResult = extractParagraphs(doc.body, rule(), {
      shouldSkipSubtree: isShortChromeRegion,
    });
    expect(mainModeResult).toEqual([]);

    const wholeModeResult = extractParagraphs(doc.body, rule());
    expect(wholeModeResult).toHaveLength(30);
    expect(wholeModeResult[0]?.text).toBe("Link 1");
  });

  it("splits a long br-separated lyrics block into lines", () => {
    expect(
      texts(
        "<div>First lyric line<br>Second lyric line<br>Third lyric line</div>",
      ),
    ).toEqual(["First lyric line", "Second lyric line", "Third lyric line"]);
  });

  it("keeps br elements as placeholders below the split threshold", () => {
    expect(
      texts("<div>Short line<br>Next line</div>", {
        lineBreakMaxTextCount: 100,
      }),
    ).toEqual(["Short line{1}Next line"]);
  });

  it("skips code blocks but keeps inline code as a placeholder", () => {
    const result = texts(`
      <pre><code>const secret = true;</code></pre>
      <p>Use <code>npm run build</code> before publishing.</p>
    `);

    expect(result).toEqual(["Use {1} before publishing."]);
  });

  it("descends into configured shadow roots", () => {
    const doc = load("");
    const host = doc.createElement("issue-card");
    doc.body.append(host);
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = "<p>Text inside the component.</p>";

    const result = extractParagraphs(
      doc.body,
      rule({ shadowRootSelectors: ["issue-card"] }),
    );

    expect(result.map((paragraph) => paragraph.text)).toEqual([
      "Text inside the component.",
    ]);
  });

  it("skips contenteditable, no-translate, injected, and invisible subtrees", () => {
    const result = texts(`
      <div contenteditable="true"><p>Editable draft.</p></div>
      <div translate="no"><p>Do not translate.</p></div>
      <div class="notranslate"><p>Class excluded.</p></div>
      <div data-imt><p>Injected translation.</p></div>
      <div style="display:none"><p>Invisible text.</p></div>
      <p>Visible paragraph.</p>
    `);

    expect(result).toEqual(["Visible paragraph."]);
  });
});

describe("paragraph scanner rules", () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  it("restricts extraction to configured selector roots", () => {
    const doc = load(`
      <aside><p>Outside text.</p></aside>
      <main class="article"><p>Inside text.</p></main>
    `);

    expect(
      extractParagraphs(doc.body, rule({ selectors: [".article"] })).map(
        (paragraph) => paragraph.text,
      ),
    ).toEqual(["Inside text."]);
  });

  it("honors an excluded ancestor when the scan starts inside it", () => {
    const doc = load('<div class="skip"><p>Nested excluded text.</p></div>');
    const nestedRoot = doc.querySelector("p");
    expect(nestedRoot).not.toBeNull();

    expect(
      extractParagraphs(
        nestedRoot as Element,
        rule({ excludeSelectors: [".skip"] }),
      ),
    ).toEqual([]);
  });

  it("extracts block children from a document fragment", () => {
    const fragment = document.createDocumentFragment();
    const paragraph = document.createElement("p");
    paragraph.textContent = "Fragment paragraph.";
    fragment.append(paragraph);

    expect(
      extractParagraphs(fragment, rule()).map((item) => item.text),
    ).toEqual(["Fragment paragraph."]);
  });

  it("treats atomic blocks as a single paragraph", () => {
    expect(
      texts(
        '<section class="atomic"><p>First part.</p><p>Second part.</p></section>',
        { atomicBlockSelectors: [".atomic"] },
      ),
    ).toEqual(["{1}First part.{/1}{2}Second part.{/2}"]);
  });

  it("honors extra inline and block selectors", () => {
    const result = texts(
      `<section><div class="inline">Inline item.</div> Tail text.</section>
       <div><span class="block">Block item.</span><span>Final item.</span></div>`,
      {
        extraInlineSelectors: [".inline"],
        extraBlockSelectors: [".block"],
      },
    );

    expect(result).toEqual([
      "{1}Inline item.{/1} Tail text.",
      "Block item.",
      "{1}Final item.{/1}",
    ]);
  });

  it("produces stable ids and keeps the phase-0 scanner alias", () => {
    const doc = load("<main><p>Stable paragraph text.</p></main>");
    const configured = rule();

    const first = extractParagraphs(doc.body, configured);
    const second = scanParagraphs(doc.body, configured);

    expect(first.map((paragraph) => paragraph.id)).toEqual(
      second.map((paragraph) => paragraph.id),
    );
  });

  it("extracts the title only when enabled", () => {
    const doc = load("<p>Body paragraph.</p>");

    expect(extractTitle(doc, rule({ isTranslateTitle: true }))?.text).toBe(
      "Fixture title",
    );
    expect(extractTitle(doc, rule({ isTranslateTitle: false }))).toBeNull();
    expect(
      extractParagraphs(doc, rule({ isTranslateTitle: true })).map(
        (paragraph) => paragraph.text,
      ),
    ).toEqual(["Fixture title", "Body paragraph."]);
  });

  it("extracts visible paragraphs inside display:contents wrappers even when checkVisibility returns false", () => {
    const doc = load(
      `<section id="outer" style="display: contents"><article><h2>Breaking headline</h2><p>Summary body text.</p></article></section>`,
    );
    const outer = doc.getElementById("outer") as Element & {
      checkVisibility?: () => boolean;
    };
    outer.checkVisibility = () => false;

    const paragraphs = extractParagraphs(doc, rule());
    expect(paragraphs.map((p) => p.text)).toEqual([
      "Breaking headline",
      "Summary body text.",
    ]);
  });

  it("descends into inline anchors that wrap block-level headline and summary elements", () => {
    const doc = load(
      `<div class="card"><a href="/news/1" style="display: inline"><div><h2>Card Headline</h2><p>Card summary paragraph.</p></div></a></div>`,
    );

    const paragraphs = extractParagraphs(doc, rule());
    expect(paragraphs.map((p) => ({ tag: p.container.tagName, text: p.text }))).toEqual([
      { tag: "H2", text: "Card Headline" },
      { tag: "P", text: "Card summary paragraph." },
    ]);
  });

  it("preserves inline math formulas as placeholders instead of dropping them", () => {
    const doc = load(
      `<p>Hidden states <math class="ltx_Math"><msub><mi>h</mi><mi>t</mi></msub></math> depend on time.</p>`,
    );

    const paragraphs = extractParagraphs(doc, rule());
    expect(paragraphs).toHaveLength(1);
    expect(paragraphs[0]?.text).toBe("Hidden states {1} depend on time.");
    expect(paragraphs[0]?.placeholders.get("1")?.tagName.toLowerCase()).toBe("math");
  });

  it("skips universal code-block framework and icon-font elements", () => {
    const result = texts(`
      <div class="prism-code"><span>const x = 42;</span></div>
      <div class="material-icons">arrow_forward</div>
      <span class="material-symbols-outlined">open_in_new</span>
      <button><span class="material-icons">arrow_forward</span> Continue reading</button>
      <p>Normal article sentence.</p>
    `);

    expect(result).toEqual(["Continue reading", "Normal article sentence."]);
  });

  it("skips pure currency, email, relative-time, separator, and HTML tag tokens while keeping normal prose", () => {
    const result = texts(`
      <p>$29.99</p>
      <p>€100</p>
      <p>USD 29.99</p>
      <p>￥1,200</p>
      <p>1,250.00 EUR</p>
      <p>hello@example.com</p>
      <p>5 hrs ago</p>
      <p>2 days ago</p>
      <p>3 MIN READ</p>
      <p>•••</p>
      <p>\u200B\u200B</p>
      <p>&lt;div&gt;</p>
      <p>The subscription costs $29.99 per month.</p>
      <p>Contact hello@example.com for support.</p>
      <p>Three things happened 5 hrs ago in Tokyo.</p>
      <p>Use &lt;div&gt; to group layout blocks.</p>
    `);

    expect(result).toEqual([
      "The subscription costs $29.99 per month.",
      "Contact hello@example.com for support.",
      "Three things happened 5 hrs ago in Tokyo.",
      "Use <div> to group layout blocks.",
    ]);
  });

  it("skips single ASCII letters even when paragraphMinTextCount is 1", () => {
    const result = texts(`<p>X</p><p>a</p><p>·</p><p>OK</p>`, {
      paragraphMinTextCount: 1,
    });

    expect(result).toEqual(["OK"]);
  });

  it("skips matching elements via excludeSelectorsRegexes without dropping surrounding prose", () => {
    const tweetRule: Partial<Rule> = {
      selectors: ["[data-testid='tweetText']"],
      atomicBlockSelectors: ["[data-testid='tweetText']"],
      excludeSelectorsRegexes: {
        "[data-testid='tweetText'] span": ["^[0-9a-zA-Z]{30,}$"],
      },
    };

    const mixed = texts(
      `<div data-testid="tweetText"><span>Check out this contract: </span><span>0x71C7656EC7ab88b098defB751B7401B5f6d8976F</span><span> for details.</span></div>`,
      tweetRule,
    );
    expect(mixed).toEqual(["{1}Check out this contract: {/1}{2} for details.{/2}"]);

    const hashOnly = texts(
      `<div data-testid="tweetText"><span>0x71C7656EC7ab88b098defB751B7401B5f6d8976F</span></div>`,
      tweetRule,
    );
    expect(hashOnly).toEqual([]);
  });

  it("ignores invalid regex patterns and selectors in excludeSelectorsRegexes safely", () => {
    const result = texts(
      `<p><span class="tok">VALID_CODE_123</span> Keep normal text.</p>`,
      {
        excludeSelectorsRegexes: {
          "[invalid((selector": ["^.*$"],
          ".tok": ["[unclosed-regex", "/^[A-Z0-9_]+$/i"],
        },
      },
    );

    expect(result).toEqual(["Keep normal text."]);
  });

  it("unlocks .notranslate and translate='no' elements via excludeSelectorsRemove", () => {
    const html = `
      <div class="notranslate"><p>Unlocked by class removal.</p></div>
      <div translate="no"><p>Unlocked by lowercase translate attr.</p></div>
      <div translate="NO"><p>Unlocked by uppercase translate attr.</p></div>
      <p>Always visible paragraph.</p>
    `;

    // Baseline generalRule still skips all three.
    expect(texts(html)).toEqual(["Always visible paragraph."]);

    // Removing .notranslate and [translate='no'] via mergeRules unlocks all three.
    const unlockedRule = mergeRules(rule(), {
      excludeSelectorsRemove: [".notranslate", "[translate='no']"],
    });
    const doc = load(html);
    expect(
      extractParagraphs(doc.body, unlockedRule).map((p) => p.text),
    ).toEqual([
      "Unlocked by class removal.",
      "Unlocked by lowercase translate attr.",
      "Unlocked by uppercase translate attr.",
      "Always visible paragraph.",
    ]);
  });

  it("allows inline <code> text to be translated when stayOriginalTagsRemove includes CODE", () => {
    const html = `<p>Press <code>Enter key</code> to continue.</p>`;

    // Baseline generalRule encodes inline <code> as an opaque standalone placeholder.
    expect(texts(html)).toEqual(["Press {1} to continue."]);

    // Removing CODE via stayOriginalTagsRemove encodes inline <code> as paired tags.
    const unlockedRule = mergeRules(rule(), {
      stayOriginalTagsRemove: ["CODE"],
    });
    const doc = load(html);
    const extracted = extractParagraphs(doc.body, unlockedRule);
    expect(extracted.map((p) => p.text)).toEqual([
      "Press {1}Enter key{/1} to continue.",
    ]);

    const decoded = decode(
      "按 {1}回车键{/1} 继续。",
      extracted[0]!.placeholders,
      { open: "{", close: "}" },
    );
    const wrapper = doc.createElement("div");
    wrapper.append(decoded);
    expect(wrapper.innerHTML).toBe("按 <code>回车键</code> 继续。");
  });

  it("reuses data-imt-id across feed prepends so existing posts are not re-hashed", () => {
    const doc = load(
      "<div class='feed'><article><p>Existing post text</p></article></div>",
    );
    const first = extractParagraphs(doc.body, rule());
    expect(first).toHaveLength(1);
    const originalId = first[0]!.id;
    first[0]!.container.setAttribute("data-imt-id", originalId);

    const prepended = doc.createElement("article");
    prepended.innerHTML = "<p>Brand new post at top</p>";
    doc.querySelector(".feed")!.prepend(prepended);

    const second = extractParagraphs(doc.body, rule());
    expect(second).toHaveLength(2);
    expect(second[1]!.text).toBe("Existing post text");
    expect(second[1]!.id).toBe(originalId);

    // In-place text mutation on a reused container must produce a fresh ID instead of staying stuck on originalId.
    first[0]!.container.textContent = "Mutated SPA post text";
    const third = extractParagraphs(doc.body, rule());
    const mutated = third.find((p) => p.text === "Mutated SPA post text");
    expect(mutated).toBeDefined();
    expect(mutated!.id).not.toBe(originalId);
  });

  it("does not unwrap stay-original direct ShadowRoot children like <code>", () => {
    const doc = load("");
    const host = doc.createElement("code-badge");
    doc.body.append(host);
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = "<code>const secret = 42;</code>";

    const result = extractParagraphs(
      doc.body,
      rule({ shadowRootSelectors: ["code-badge"] }),
    );
    expect(result).toEqual([]);
  });

  it("crosses ShadowRoot host boundaries for visibility and skip checks, and allows contenteditable='false'", () => {
    const doc = load(
      '<p contenteditable="false">Editable false should translate.</p><p contenteditable="true">Editable true should skip.</p>',
    );
    const hiddenHost = doc.createElement("hidden-card");
    hiddenHost.style.display = "none";
    const hiddenShadow = hiddenHost.attachShadow({ mode: "open" });
    hiddenShadow.innerHTML = "<p>Hidden shadow text</p>";
    doc.body.append(hiddenHost);

    const excludedHost = doc.createElement("excluded-card");
    excludedHost.className = "notranslate";
    const excludedShadow = excludedHost.attachShadow({ mode: "open" });
    excludedShadow.innerHTML = "<p>Excluded shadow text</p>";
    doc.body.append(excludedHost);

    const result = extractParagraphs(
      doc.body,
      rule({ shadowRootSelectors: ["hidden-card", "excluded-card"] }),
    );
    expect(result.map((p) => p.text)).toEqual([
      "Editable false should translate.",
    ]);
  });

  it("skips pure numbers, dates, timestamps, versions, ratios, URLs, @handles, and multi-codepoint ZWJ emoji while keeping real sentences", () => {
    const result = texts(`
      <p>123</p>
      <p>1,234.56</p>
      <p>$99</p>
      <p>42.5%</p>
      <p>2026-12-13</p>
      <p>10:30</p>
      <p>10:30 AM</p>
      <p>2026-12-13T10:30:00Z</p>
      <p>v0.3.4</p>
      <p>3/10</p>
      <p>+1</p>
      <p>-42</p>
      <p>---</p>
      <p>https://example.com/docs/v1</p>
      <p>www.example.com/path</p>
      <p>@openai</p>
      <p>@alice @bob.dev</p>
      <p>😂😂</p>
      <p>🇺🇸</p>
      <p>👨‍👩‍👧‍👦</p>
      <p>❤️</p>
      <p>In 2026, AI grew 42%.</p>
      <p>Release v0.3.4 fixes scrolling issues.</p>
      <p>#Switch2で遊びたいゲーム</p>
    `);

    expect(result).toEqual([
      "In 2026, AI grew 42%.",
      "Release v0.3.4 fixes scrolling issues.",
      "#Switch2で遊びたいゲーム",
    ]);
  });

  it("skips aria-hidden, sr-only, clip/1px visually hidden, and dynamic-skipped elements", () => {
    const result = texts(`
      <p aria-hidden="true">Decorative icon caption.</p>
      <p class="sr-only">Screen reader only label.</p>
      <p class="visually-hidden">Visually hidden helper.</p>
      <p class="visuallyhidden">Legacy visually hidden.</p>
      <p class="screen-reader-text">WordPress screen reader text.</p>
      <p style="clip: rect(0px, 0px, 0px, 0px)">Clipped hidden text.</p>
      <p style="clip-path: inset(50%)">Clip-path hidden text.</p>
      <p style="width: 1px; height: 1px; overflow: hidden">One pixel hidden text.</p>
      <p data-imt-dynamic-skip="true">Live clock 12:34:56</p>
      <p>Visible article text.</p>
    `);

    expect(result).toEqual(["Visible article text."]);
  });

  it("applies rule.excludeRegexps safely and enforces paragraphMinWordCount only on space-delimited scripts", () => {
    const result = texts(
      `
        <p>OK</p>
        <p>FAQ</p>
        <p>Read more</p>
        <p>BUILD_ID_9942</p>
        <p>こんにちは世界</p>
        <p>中文短句</p>
        <p>안녕하세요</p>
      `,
      {
        paragraphMinWordCount: 2,
        excludeRegexps: ["[invalid-regex", "^BUILD_ID_\\d+$"],
      } as Partial<Rule>,
    );

    expect(result).toEqual(["Read more", "こんにちは世界", "中文短句", "안녕하세요"]);
  });

  it("flattens rich formatting wrappers while preserving stay-original formulas and code when enableRichTranslate is false", () => {
    const doc = load(
      `<p>Read <a href="/docs"><strong>the guide</strong></a> and run <code>pnpm test</code> with <span class="katex">x^2</span> and <span class="texhtml">a + b</span>.</p>`,
    );
    const extracted = extractParagraphs(doc.body, rule({ enableRichTranslate: false }));
    expect(extracted).toHaveLength(1);
    expect(extracted[0]?.text).toBe("Read the guide and run {1} with {2} and {3}.");
    expect(extracted[0]?.placeholders.get("1")?.tagName).toBe("CODE");
    expect(extracted[0]?.placeholders.get("2")?.classList.contains("katex")).toBe(true);
    expect(extracted[0]?.placeholders.get("3")?.classList.contains("texhtml")).toBe(true);
  });

  it("supports custom per-service placeholderStyle in extractParagraphs", () => {
    const doc = load(`<p>Visit <a href="/docs">the guide</a> and run <code>pnpm test</code>.</p>`);
    const googleStyle = { open: "<b>", close: "</b>" };
    const extracted = extractParagraphs(doc.body, rule(), {
      placeholderStyle: googleStyle,
    });
    expect(extracted[0]?.text).toBe(
      "Visit <b>1</b>the guide<b>/1</b> and run <b>2</b>.",
    );
  });

  it("checks computed display before allBlockTags and keeps inline-flex children inline", () => {
    const inlineDiv = document.createElement("div");
    inlineDiv.style.display = "inline";
    document.body.append(inlineDiv);
    expect(isBlockElement(inlineDiv, rule())).toBe(false);

    const flowRootSpan = document.createElement("span");
    flowRootSpan.style.display = "flow-root";
    document.body.append(flowRootSpan);
    expect(isBlockElement(flowRootSpan, rule())).toBe(true);

    const chip = document.createElement("span");
    chip.style.display = "inline-flex";
    const chipChild = document.createElement("div");
    chip.append(chipChild);
    document.body.append(chip);
    expect(isBlockElement(chipChild, rule())).toBe(false);

    const br = document.createElement("br");
    const input = document.createElement("input");
    document.body.append(br, input);
    expect(isBlockElement(br, rule())).toBe(false);
    expect(isBlockElement(input, rule())).toBe(false);
  });

  it("auto-discovers open Shadow DOM even when rule.shadowRootSelectors is empty", () => {
    const doc = load("");
    const host = doc.createElement("auto-widget");
    doc.body.append(host);
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = "<p>Auto-discovered shadow paragraph.</p>";
    const onShadowRoot = vi.fn();

    const result = extractParagraphs(doc.body, rule({ shadowRootSelectors: [] }), {
      onShadowRoot,
    });
    expect(result.map((p) => p.text)).toEqual(["Auto-discovered shadow paragraph."]);
    expect(onShadowRoot).toHaveBeenCalledWith(shadow, host);
  });

  it("adopts unmanaged same-origin iframes and skips data-imt-frame-managed iframes", () => {
    const iframe = document.createElement("iframe");
    document.body.append(iframe);
    const iframeDoc = iframe.contentDocument!;
    iframeDoc.body.innerHTML = "<p>Paragraph inside unmanaged inline iframe.</p>";

    const managedIframe = document.createElement("iframe");
    document.body.append(managedIframe);
    const managedDoc = managedIframe.contentDocument!;
    managedDoc.documentElement.setAttribute("data-imt-frame-managed", "1");
    managedDoc.body.innerHTML = "<p>Already managed by its own content script.</p>";

    const onAdoptableIframe = vi.fn();
    const result = extractParagraphs(document.body, rule(), {
      onAdoptableIframe,
    });
    expect(result.map((p) => p.text)).toEqual([
      "Paragraph inside unmanaged inline iframe.",
    ]);
    expect(onAdoptableIframe).toHaveBeenCalledOnce();
    expect(onAdoptableIframe).toHaveBeenCalledWith(iframe, iframeDoc);
  });

  it("bypasses checkVisibility on <option> elements inside a visible <select>", () => {
    const doc = load(
      `<select id="lang-select"><option id="opt-1" value="en" label="English Option">English Option</option></select>`,
    );
    const opt = doc.getElementById("opt-1") as Element & {
      checkVisibility?: () => boolean;
    };
    opt.checkVisibility = () => false;

    const extracted = extractParagraphs(doc.body, rule());
    expect(extracted.map((p) => p.text)).toEqual(["English Option"]);
  });

  it("reports dynamically hidden containers to onSkippedHidden while ignoring sr-only and excluded nodes", () => {
    const doc = load(`
      <div id="tab-panel" style="display: none"><p>Hidden tab content.</p></div>
      <div id="sr" class="sr-only"><p>Screen reader text.</p></div>
      <div id="notrans" class="notranslate" style="display: none"><p>Excluded hidden.</p></div>
      <p>Visible text.</p>
    `);
    const skipped: Element[] = [];
    const extracted = extractParagraphs(doc.body, rule(), {
      onSkippedHidden: (el) => skipped.push(el),
    });

    expect(extracted.map((p) => p.text)).toEqual(["Visible text."]);
    expect(skipped.map((el) => el.id)).toEqual(["tab-panel"]);
  });

  it("skips [data-byok] and [data-byok-spinner] hosts including their open Shadow DOMs", () => {
    const doc = load(`<p>Normal visible sentence.</p>`);
    const byokHost = doc.createElement("div");
    byokHost.setAttribute("data-byok", "video-asr-btn");
    const byokShadow = byokHost.attachShadow({ mode: "open" });
    byokShadow.innerHTML = "<button>Translate Subtitles</button>";
    const spinner = doc.createElement("span");
    spinner.setAttribute("data-byok-spinner", "1");
    spinner.textContent = "Loading...";
    doc.body.append(byokHost, spinner);

    const extracted = extractParagraphs(doc.body, rule());
    expect(extracted.map((p) => p.text)).toEqual(["Normal visible sentence."]);
  });

  it.each([
    '<span aria-hidden="true" style="position:absolute">Hidden</span>',
    '<span class="sr-only" style="position:absolute">Hidden</span>',
    '<span style="position:fixed"></span>',
  ])("does not split prose for a decorative overlay: %s", (overlay) => {
    document.body.innerHTML = `<p>Get a <span style="display:inline-flex">special discount${overlay}</span> today.</p>`;
    const paragraphs = extractParagraphs(document.body, rule());
    expect(paragraphs).toHaveLength(1);
    expect(paragraphs[0]?.text).toMatch(/Get a .*special discount.* today\./);
  });

  it("keeps currency in ordinary prose, row layouts and non-price units", () => {
    document.body.innerHTML = `
      <p><span>Save up to </span><span>$20</span></p>
      <div style="display:flex;flex-direction:row"><span>Save </span><span>$20</span></div>
      <div style="display:flex;flex-direction:column"><span>Plan </span><span>$20/month</span></div>
      <div style="display:flex;flex-direction:column">Save <span>up to </span><span>$20</span></div>
    `;
    const paragraphs = extractParagraphs(document.body, rule());
    expect(paragraphs).toHaveLength(4);
    for (const p of paragraphs) {
      expect(p.text).toContain("$20");
      expect(p.preferInPlace).toBeFalsy();
    }
  });

  it("handles flex/grid blockification and inline-block block tags in isBlockElement", () => {
    const inlineBlockLi = document.createElement("li");
    inlineBlockLi.style.display = "inline-block";
    document.body.append(inlineBlockLi);
    expect(isBlockElement(inlineBlockLi, rule())).toBe(true);

    const inlineFlexH1 = document.createElement("h1");
    inlineFlexH1.style.display = "inline-flex";
    document.body.append(inlineFlexH1);
    expect(isBlockElement(inlineFlexH1, rule())).toBe(true);

    const flexParent = document.createElement("div");
    flexParent.style.display = "flex";
    const blockifiedSpan = document.createElement("span");
    blockifiedSpan.style.display = "block";
    flexParent.append(blockifiedSpan);
    document.body.append(flexParent);
    expect(isBlockElement(blockifiedSpan, rule())).toBe(false);

    const inlineGridParent = document.createElement("span");
    inlineGridParent.style.display = "inline-grid";
    const childDiv = document.createElement("div");
    inlineGridParent.append(childDiv);
    document.body.append(inlineGridParent);
    expect(isBlockElement(childDiv, rule())).toBe(false);
  });

  it("skips tiny 1x1 tracking iframes and bailed-out ad/challenge iframes during adoption", () => {
    const tinyAttrIframe = document.createElement("iframe");
    tinyAttrIframe.setAttribute("width", "1");
    tinyAttrIframe.setAttribute("height", "1");
    document.body.append(tinyAttrIframe);
    tinyAttrIframe.contentDocument!.body.innerHTML = "<p>Tracking pixel text.</p>";

    const tinyStyleIframe = document.createElement("iframe");
    tinyStyleIframe.style.width = "1px";
    tinyStyleIframe.style.height = "1px";
    document.body.append(tinyStyleIframe);
    tinyStyleIframe.contentDocument!.body.innerHTML = "<p>Tiny styled iframe text.</p>";

    const adIframe = document.createElement("iframe");
    document.body.append(adIframe);
    adIframe.contentDocument!.body.innerHTML = "<p>Ad iframe text.</p>";
    vi.spyOn(adIframe, "getAttribute").mockImplementation((name: string) =>
      name === "src" ? "https://doubleclick.net/ad-frame" : null,
    );

    const onAdoptableIframe = vi.fn();
    const extracted = extractParagraphs(document.body, rule(), {
      onAdoptableIframe,
    });
    expect(extracted).toEqual([]);
    expect(onAdoptableIframe).not.toHaveBeenCalled();
  });

  it("skips <slot> fallback children when the slot has assigned light-DOM nodes", () => {
    const doc = load("");
    const host = doc.createElement("card-slot");
    host.innerHTML = "<p>Assigned light DOM prose.</p>";
    doc.body.append(host);
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = "<slot><p>Unused slot fallback prose.</p></slot>";
    const slot = shadow.querySelector("slot") as HTMLSlotElement;
    // Ensure jsdom reflects assignedNodes behavior.
    Object.defineProperty(slot, "assignedNodes", {
      configurable: true,
      value: () => [host.firstElementChild!],
    });

    const extracted = extractParagraphs(doc.body, rule());
    expect(extracted.map((p) => p.text)).toEqual(["Assigned light DOM prose."]);
  });

  it("skips compact view-count and relative-age chips while preserving real prose", () => {
    const doc = load(`
      <div>
        <p>1.2M 4d ago</p>
        <p>59K 14h ago</p>
        <p>628K 4w ago</p>
        <p>2.2M 6mo ago</p>
        <p>▷ 1.2M 4d ago</p>
        <p>1.2M views · 4 days ago</p>
        <p>37K</p>
        <p>145K</p>
        <p>We reached 1.2M users 4d ago after launch.</p>
      </div>
    `);
    const extracted = extractParagraphs(doc.body, rule());
    expect(extracted.map((p) => p.text)).toEqual([
      "We reached 1.2M users 4d ago after launch.",
    ]);
  });

  it("applies shouldSkipSubtree inside inline wrappers, preserves mixed inline buttons as placeholders, and filters pre-like blocks", () => {
    const doc = load(`
      <div>
        <span class="action-wrapper"><button>Reply</button></span>
        <p><span>More options <button>Reply</button></span></p>
        <pre>Example heading <button>Copy</button></pre>
        <p>Real comment body text.</p>
      </div>
    `);
    const extracted = extractParagraphs(
      doc.body,
      rule({ isTransformPreTagNewLine: true }),
      {
        shouldSkipSubtree: (el) => el.tagName.toUpperCase() === "BUTTON",
      },
    );
    expect(extracted.map((p) => p.text)).toEqual([
      "{1}More options {2}{/1}",
      "Example heading ",
      "Real comment body text.",
    ]);
    const mixed = extracted[0]!;
    expect(mixed.placeholders.get("2")?.tagName.toUpperCase()).toBe("BUTTON");
    expect(mixed.placeholders.get("2")?.textContent).toBe("Reply");
  });

  it("watches temporary aria-hidden containers, traverses shadow roots under inline wrappers and selectors, and normalizes unquoted [translate=no]", () => {
    // 1. aria-hidden="true" enters onSkippedHidden while .sr-only remains excluded.
    const doc = load(`
      <div id="drawer" aria-hidden="true"><p>Deferred drawer text.</p></div>
      <span id="sr" class="sr-only">Screen reader label</span>
    `);
    const skipped: Element[] = [];
    extractParagraphs(doc.body, rule(), { onSkippedHidden: (el) => skipped.push(el) });
    expect(skipped.some((el) => el.id === "drawer")).toBe(true);
    expect(skipped.some((el) => el.id === "sr")).toBe(false);

    // 2. Shadow DOM host under inline <span> and under explicit selectors + shadowRootSelectors.
    const shadowDoc = load('<span id="wrap"><my-app></my-app></span>');
    const host = shadowDoc.querySelector("my-app")!;
    const sr = host.attachShadow({ mode: "open" });
    sr.innerHTML = '<p class="story">Shadow story paragraph.</p>';
    const observedShadows: ShadowRoot[] = [];
    const inlineShadowParagraphs = extractParagraphs(shadowDoc.body, rule(), {
      onShadowRoot: (root) => observedShadows.push(root),
    });
    expect(inlineShadowParagraphs.map((p) => p.text)).toEqual(["Shadow story paragraph."]);
    expect(observedShadows).toContain(sr);

    const selectorShadows: ShadowRoot[] = [];
    const selectorShadowParagraphs = extractParagraphs(
      shadowDoc.body,
      rule({ selectors: [".story"], shadowRootSelectors: ["my-app"] }),
      { onShadowRoot: (root) => selectorShadows.push(root) },
    );
    expect(selectorShadowParagraphs.map((p) => p.text)).toEqual(["Shadow story paragraph."]);
    expect(selectorShadows).toContain(sr);

    // Matching both light-DOM ancestor and shadow descendant deduplicates across shadow boundary.
    shadowDoc.querySelector("#wrap")!.className = "story";
    const dedupedShadowParagraphs = extractParagraphs(
      shadowDoc.body,
      rule({ selectors: [".story"], shadowRootSelectors: ["my-app"] }),
    );
    expect(dedupedShadowParagraphs.map((p) => p.text)).toEqual(["Shadow story paragraph."]);

    // 3. Unquoted excludeSelectorsRemove: ["[translate=no]"] unlocks translate="no".
    const unquotedRule = mergeRules(rule(), {
      excludeSelectorsRemove: ["[translate=no]"],
    });
    const shellDoc = load('<div translate="no"><p>Unlocked by unquoted removal.</p></div>');
    expect(extractParagraphs(shellDoc.body, unquotedRule).map((p) => p.text)).toEqual([
      "Unlocked by unquoted removal.",
    ]);
  });
});
