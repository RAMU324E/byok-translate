import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  injectStyles,
  isTranslated,
  markTranslated,
  removeAll,
  removeTranslation,
  renderTranslation,
  setError,
  setLoading,
  setMask,
  setMode,
} from "../../src/content/render/inject";
import type { Paragraph } from "../../src/shared/types";

function makeParagraph(container: Element): Paragraph {
  return {
    id: "paragraph-1",
    container,
    nodes: [...container.childNodes],
    text: container.textContent ?? "",
    placeholders: new Map(),
  };
}

function translationFragment(text: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  fragment.append(text);
  return fragment;
}

afterEach(() => {
  removeAll(document);
  document.body.replaceChildren();
});

describe("renderTranslation", () => {
  it("inserts a dual translation after a block source", () => {
    document.body.innerHTML = "<p>Hello</p>";
    const container = document.querySelector("p")!;

    const target = renderTranslation(
      makeParagraph(container),
      translationFragment("你好"),
      {
        mode: "dual",
        theme: "underline",
        wrapperTag: "font",
        prefix: "smart",
      },
    );

    expect(container.childNodes[1]).toBeInstanceOf(HTMLBRElement);
    expect(container.childNodes[2]).toBe(target);
    expect(target.outerHTML).toBe(
      '<font class="imt-target imt-theme-underline" data-imt="target">你好</font>',
    );
    expect(container.textContent).toBe("Hello你好");
  });

  it("hides an inline source without adding a line break in translation-only mode", () => {
    document.body.innerHTML = "<span>Hello</span>";
    const container = document.querySelector("span")!;

    renderTranslation(makeParagraph(container), translationFragment("你好"), {
      mode: "translation",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });

    expect(container.querySelector('[data-imt="br"]')).toBeNull();
    expect(
      container
        .querySelector('[data-imt="source"]')
        ?.classList.contains("imt-source-hidden"),
    ).toBe(true);
    expect(container.querySelector('[data-imt="target"]')?.textContent).toBe(
      "你好",
    );
  });

  it("honors explicit block and inline prefixes", () => {
    document.body.innerHTML = "<span id='block'>A</span><p id='inline'>B</p>";
    const block = document.querySelector("#block")!;
    const inline = document.querySelector("#inline")!;

    renderTranslation(makeParagraph(block), translationFragment("甲"), {
      mode: "dual",
      theme: "none",
      wrapperTag: "font",
      prefix: "block",
    });
    renderTranslation(makeParagraph(inline), translationFragment("乙"), {
      mode: "dual",
      theme: "none",
      wrapperTag: "font",
      prefix: "inline",
    });

    expect(block.querySelector('[data-imt="br"]')).not.toBeNull();
    expect(inline.querySelector('[data-imt="br"]')).toBeNull();
  });

  it("uses computed block display for smart prefixes", () => {
    document.body.innerHTML = "<span style='display: grid'>A</span>";
    const container = document.querySelector("span")!;

    renderTranslation(makeParagraph(container), translationFragment("甲"), {
      mode: "dual",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });

    expect(container.querySelector('[data-imt="br"]')).not.toBeNull();
  });

  it("replaces loading, result, and error states and runs retry", () => {
    document.body.innerHTML = "<p>Hello</p>";
    const paragraph = makeParagraph(document.querySelector("p")!);
    const retry = vi.fn();

    setLoading(paragraph);
    expect(
      paragraph.container.querySelector('[data-imt="loading"]'),
    ).not.toBeNull();

    renderTranslation(paragraph, translationFragment("你好"), {
      mode: "dual",
      theme: "highlight",
      wrapperTag: "font",
      prefix: "smart",
    });
    expect(
      paragraph.container.querySelector('[data-imt="loading"]'),
    ).toBeNull();
    expect(
      paragraph.container.querySelector('[data-imt="target"]'),
    ).not.toBeNull();

    setError(paragraph, "Network error", retry);
    expect(paragraph.container.querySelector('[data-imt="target"]')).toBeNull();
    expect(
      paragraph.container.querySelector('[data-imt="error"]')?.textContent,
    ).toContain("Network error");
    paragraph.container
      .querySelector<HTMLButtonElement>('[data-imt="retry"]')!
      .click();
    expect(retry).toHaveBeenCalledOnce();
  });

  it("restores the original DOM exactly when all translations are removed", () => {
    document.body.innerHTML =
      '<article><p class="lead">Hello <em>world</em></p></article>';
    const paragraph = makeParagraph(document.querySelector("p")!);
    markTranslated(paragraph.container, paragraph.id);

    renderTranslation(paragraph, translationFragment("你好世界"), {
      mode: "translation",
      theme: "paper",
      wrapperTag: "font",
      prefix: "smart",
    });
    removeAll(document);

    expect(document.body.innerHTML).toMatchInlineSnapshot(
      `"<article><p class="lead">Hello <em>world</em></p></article>"`,
    );
  });

  it("toggles modes and tracks translated containers", () => {
    document.body.innerHTML = "<p>Hello</p>";
    const paragraph = makeParagraph(document.querySelector("p")!);
    renderTranslation(paragraph, translationFragment("你好"), {
      mode: "dual",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });

    setMode(document, "translation");
    const source = paragraph.container.querySelector('[data-imt="source"]')!;
    expect(source.classList.contains("imt-source-hidden")).toBe(true);
    expect(paragraph.container.querySelector('[data-imt="br"]')).toBeNull();
    setMode(document, "dual");
    expect(source.classList.contains("imt-source-hidden")).toBe(false);
    expect(paragraph.container.querySelector('[data-imt="br"]')).not.toBeNull();

    expect(isTranslated(paragraph.container)).toBe(false);
    markTranslated(paragraph.container, paragraph.id);
    expect(isTranslated(paragraph.container)).toBe(true);
  });

  it("omits <br data-imt='br'> when rendering a block paragraph directly in translation-only mode", () => {
    document.body.innerHTML = "<p>Hello block</p>";
    const container = document.querySelector("p")!;
    const paragraph = makeParagraph(container);

    const target = renderTranslation(paragraph, translationFragment("你好块"), {
      mode: "translation",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });

    expect(container.querySelector('[data-imt="br"]')).toBeNull();
    expect(
      container
        .querySelector('[data-imt="source"]')
        ?.classList.contains("imt-source-hidden"),
    ).toBe(true);
    expect(target.dataset.imtInline).toBeUndefined();

    // Switching to dual restores the block line break before target
    setMode(document, "dual");
    const br = container.querySelector('[data-imt="br"]');
    expect(br).not.toBeNull();
    expect(br?.nextSibling).toBe(target);

    // Switching back to translation removes the line break again
    setMode(document, "translation");
    expect(container.querySelector('[data-imt="br"]')).toBeNull();
  });

  it("marks inline dual targets for spacing and clears the marker in translation-only mode", () => {
    document.body.innerHTML = '<span class="titleline"><a>Story title</a></span>';
    const container = document.querySelector("span")!;
    const target = renderTranslation(
      makeParagraph(container),
      translationFragment("故事标题"),
      {
        mode: "dual",
        theme: "none",
        wrapperTag: "font",
        prefix: "smart",
      },
    );

    expect(container.querySelector('[data-imt="br"]')).toBeNull();
    expect(target.dataset.imtInline).toBe("true");

    const css = readFileSync("src/content/render/themes.css", "utf8");
    expect(css).toContain('data-imt-inline="true"');
    expect(css).toContain("margin-inline-start: 0.35em");

    setMode(document, "translation");
    expect(target.dataset.imtInline).toBeUndefined();

    setMode(document, "dual");
    expect(target.dataset.imtInline).toBe("true");
  });

  it("renders sibling <br>-split paragraphs in one shared container without clobbering", () => {
    document.body.innerHTML = "<div>First line<br>Second line</div>";
    const container = document.querySelector("div")!;
    const p1: Paragraph = {
      id: "line-1",
      container,
      nodes: [container.childNodes[0]!],
      text: "First line",
      placeholders: new Map(),
    };
    const p2: Paragraph = {
      id: "line-2",
      container,
      nodes: [container.childNodes[2]!],
      text: "Second line",
      placeholders: new Map(),
    };

    renderTranslation(p1, translationFragment("第一行"), {
      mode: "dual",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });
    renderTranslation(p2, translationFragment("第二行"), {
      mode: "dual",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });

    const targets = container.querySelectorAll('[data-imt="target"]');
    expect(targets).toHaveLength(2);
    expect(targets[0]?.textContent).toBe("第一行");
    expect(targets[1]?.textContent).toBe("第二行");

    removeTranslation(p1);
    const remaining = container.querySelectorAll('[data-imt="target"]');
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.textContent).toBe("第二行");
  });

  it("injects styles into ShadowRoot, switches modes, and removes Shadow DOM translations on removeAll(document)", () => {
    const host = document.createElement("shadow-card");
    document.body.append(host);
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = "<p>Shadow prose</p>";
    const p = shadow.querySelector("p")!;
    const paragraph: Paragraph = {
      id: "shadow-1",
      container: p,
      nodes: [...p.childNodes],
      text: "Shadow prose",
      placeholders: new Map(),
    };

    injectStyles(document, [".custom-shadow-rule { opacity: 0.9; }"]);
    renderTranslation(paragraph, translationFragment("影子正文"), {
      mode: "dual",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });

    expect(shadow.querySelector('style[data-imt="style"]')?.textContent).toContain(
      ".custom-shadow-rule",
    );
    expect(shadow.querySelector('[data-imt="target"]')?.textContent).toBe(
      "影子正文",
    );

    setMask(document, true);
    expect(host.classList.contains("imt-translation-mask")).toBe(true);

    setMode(document, "translation");
    expect(
      shadow
        .querySelector('[data-imt="source"]')
        ?.classList.contains("imt-source-hidden"),
    ).toBe(true);

    removeAll(document);
    expect(shadow.querySelector('[data-imt="target"]')).toBeNull();
    expect(shadow.querySelector('style[data-imt="style"]')).toBeNull();
    expect(host.classList.contains("imt-translation-mask")).toBe(false);
    expect(shadow.innerHTML).toBe("<p>Shadow prose</p>");
  });

  it("supports setMode(shadowRoot) and removeAll(shadowRoot) for bare-text direct ShadowRoot children", () => {
    const host = document.createElement("bare-shadow");
    document.body.append(host);
    const shadow = host.attachShadow({ mode: "open" });
    const textNode = document.createTextNode("Bare shadow text");
    shadow.append(textNode);
    const paragraph: Paragraph = {
      id: "bare-shadow-1",
      container: host,
      nodes: [textNode],
      text: "Bare shadow text",
      placeholders: new Map(),
    };

    renderTranslation(paragraph, translationFragment("纯影子文本"), {
      mode: "dual",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });

    // Must render inside shadowRoot, NOT invisible light DOM of host.
    expect(host.querySelector('[data-imt="target"]')).toBeNull();
    expect(shadow.querySelector('[data-imt="target"]')?.textContent).toBe(
      "纯影子文本",
    );

    setMode(shadow, "translation");
    expect(
      shadow
        .querySelector('[data-imt="source"]')
        ?.classList.contains("imt-source-hidden"),
    ).toBe(true);

    removeAll(shadow);
    expect(shadow.querySelector('[data-imt="target"]')).toBeNull();
    expect(shadow.textContent).toBe("Bare shadow text");
  });

  it("translates <title> via document.title without appending nodes inside <title>", () => {
    document.title = "Original Title";
    const titleEl = document.querySelector("title")!;
    const paragraph: Paragraph = {
      id: "title-1",
      container: titleEl,
      nodes: [...titleEl.childNodes],
      text: "Original Title",
      placeholders: new Map(),
    };

    setLoading(paragraph);
    expect(titleEl.querySelector('[data-imt="loading"]')).toBeNull();

    renderTranslation(paragraph, translationFragment("原始标题"), {
      mode: "dual",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });
    expect(document.title).toBe("Original Title / 原始标题");
    expect(titleEl.children).toHaveLength(0);

    setMode(document, "translation");
    expect(document.title).toBe("原始标题");

    removeAll(document);
    expect(document.title).toBe("Original Title");
  });

  it("avoids inserting <br> inside row flex and multi-column grid containers and keeps theme color & mask rules safe", () => {
    document.body.innerHTML =
      "<div id='flex' style='display: flex; flex-direction: row'>Flex item</div>" +
      "<div id='grid' style='display: grid; grid-template-columns: 1fr 1fr'>Grid item</div>";
    const flex = document.querySelector("#flex")!;
    const grid = document.querySelector("#grid")!;

    renderTranslation(
      { ...makeParagraph(flex), id: "flex-1" },
      translationFragment("弹性项"),
      { mode: "dual", theme: "highlight", wrapperTag: "font", prefix: "smart" },
    );
    renderTranslation(
      { ...makeParagraph(grid), id: "grid-1" },
      translationFragment("网格项"),
      { mode: "dual", theme: "paper", wrapperTag: "font", prefix: "smart" },
    );

    expect(flex.querySelector('[data-imt="br"]')).toBeNull();
    expect(grid.querySelector('[data-imt="br"]')).toBeNull();

    const css = readFileSync("src/content/render/themes.css", "utf8");
    expect(css).toContain("var(--imt-target-color, #26211e)");
    expect(css).toContain(".imt-target:not(.imt-loading, .imt-error)");
  });

  it("evicts overlapping RenderStates with different ids and strips orphaned siblings at insertion anchor", () => {
    document.body.innerHTML =
      '<p>Hello world<br data-imt="br"><font class="imt-target" data-imt="target">孤立旧译文</font></p>';
    const p = document.querySelector("p")!;
    const textNode = p.firstChild!;

    // First render must strip orphaned untracked <br>/<font> left in DOM.
    renderTranslation(
      {
        id: "stream-1",
        container: p,
        nodes: [textNode],
        text: "Hello world",
        placeholders: new Map(),
      },
      translationFragment("你好世界"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    expect(p.querySelectorAll('[data-imt="target"]')).toHaveLength(1);
    expect(p.querySelectorAll('[data-imt="br"]')).toHaveLength(1);
    expect(p.querySelector('[data-imt="target"]')?.textContent).toBe("你好世界");

    // Streaming text update with a new paragraph id on the same container & source node must replace, not duplicate.
    textNode.nodeValue = "Hello world updated";
    renderTranslation(
      {
        id: "stream-2",
        container: p,
        nodes: [textNode],
        text: "Hello world updated",
        placeholders: new Map(),
      },
      translationFragment("你好世界已更新"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    expect(p.querySelectorAll('[data-imt="target"]')).toHaveLength(1);
    expect(p.querySelectorAll('[data-imt="br"]')).toHaveLength(1);
    expect(p.querySelector('[data-imt="target"]')?.textContent).toBe(
      "你好世界已更新",
    );
  });

  it("never injects <br> on setLoading and uses data-imt-loading without flex child on buttons/flex/nowrap", () => {
    document.body.innerHTML =
      '<p id="prose">Normal paragraph</p>' +
      '<button id="btn" style="display: inline-flex">Follow</button>' +
      '<span id="nowrap" style="white-space: nowrap">1:18 AM</span>';
    const prose = document.querySelector("#prose")!;
    const btn = document.querySelector("#btn")!;
    const nowrap = document.querySelector("#nowrap")!;

    const proseP = { ...makeParagraph(prose), id: "prose-1" };
    const btnP = { ...makeParagraph(btn), id: "btn-1" };
    const nowrapP = { ...makeParagraph(nowrap), id: "nowrap-1" };

    setLoading(proseP);
    expect(prose.querySelector('[data-imt="loading"]')).not.toBeNull();
    expect(prose.querySelector('[data-imt="br"]')).toBeNull();

    setLoading(btnP);
    expect(btn.getAttribute("data-imt-loading")).toBe("true");
    expect(btn.querySelector('[data-imt="loading"]')).toBeNull();
    expect(btn.querySelector('[data-imt="br"]')).toBeNull();

    setLoading(nowrapP);
    expect(nowrap.getAttribute("data-imt-loading")).toBe("true");
    expect(nowrap.querySelector('[data-imt="loading"]')).toBeNull();

    // Rendering translation clears data-imt-loading cleanly.
    renderTranslation(btnP, translationFragment("关注"), {
      mode: "dual",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });
    expect(btn.hasAttribute("data-imt-loading")).toBe(false);
    expect(btn.querySelector('[data-imt="br"]')).toBeNull();
    expect(btn.querySelector('[data-imt="target"]')?.textContent).toBe("关注");

    // removeAll also clears data-imt-loading cleanly.
    removeAll(document);
    expect(nowrap.hasAttribute("data-imt-loading")).toBe(false);

    const css = readFileSync("src/content/render/themes.css", "utf8");
    expect(css).toContain('[data-imt-loading="true"]');
    expect(css).toContain("overflow: hidden !important;");
    expect(css).toContain("contain: layout paint !important;");
  });

  it("never injects <br> into flex-blockified nowrap spans or buttons on renderTranslation", () => {
    document.body.innerHTML =
      '<div style="display: flex">' +
      '<span id="ts" class="whitespace-nowrap" style="display: block; white-space: nowrap">1:18 AM</span>' +
      '<span id="flex-span" style="display: block">Flex blockified label</span>' +
      '<button id="plain-btn">Follow</button>' +
      '<button id="flex-btn" style="display: inline-flex; white-space: nowrap">Share</button>' +
      "</div>";
    const ts = document.querySelector("#ts")!;
    const flexSpan = document.querySelector("#flex-span")!;
    const plainBtn = document.querySelector("#plain-btn")!;
    const flexBtn = document.querySelector("#flex-btn")!;

    for (const [idx, el] of [ts, flexSpan, plainBtn, flexBtn].entries()) {
      renderTranslation(
        { ...makeParagraph(el), id: `inline-${idx}` },
        translationFragment(`译文${idx}`),
        { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
      );
      expect(el.querySelector('[data-imt="br"]')).toBeNull();
      expect(
        el.querySelector<HTMLElement>('[data-imt="target"]')?.dataset.imtInline,
      ).toBe("true");
    }
  });

  it("preserves sibling runs separated by <button>, <label>, display:block spans, or block-containing wrappers", () => {
    document.body.innerHTML =
      '<div id="btn-split">First sentence.<button>Follow</button>Second sentence.</div>' +
      '<div id="span-split">Part A<span style="display: block">Middle</span>Part B</div>' +
      '<div id="anchor-split">Before<a href="#"><div>Card</div></a>After</div>';

    for (const selector of ["#btn-split", "#span-split", "#anchor-split"]) {
      const container = document.querySelector(selector)!;
      const p1: Paragraph = {
        id: `${selector}-1`,
        container,
        nodes: [container.childNodes[0]!],
        text: container.childNodes[0]!.textContent ?? "",
        placeholders: new Map(),
      };
      const p2: Paragraph = {
        id: `${selector}-2`,
        container,
        nodes: [container.childNodes[2]!],
        text: container.childNodes[2]!.textContent ?? "",
        placeholders: new Map(),
      };

      renderTranslation(p1, translationFragment("前段译文"), {
        mode: "dual",
        theme: "none",
        wrapperTag: "font",
        prefix: "smart",
      });
      renderTranslation(p2, translationFragment("后段译文"), {
        mode: "dual",
        theme: "none",
        wrapperTag: "font",
        prefix: "smart",
      });

      const targets = container.querySelectorAll('[data-imt="target"]');
      expect(targets).toHaveLength(2);
      expect(targets[0]?.textContent).toBe("前段译文");
      expect(targets[1]?.textContent).toBe("后段译文");
    }
  });
});

describe("injectStyles", () => {
  it("injects site CSS once, then updates the same style", () => {
    injectStyles(document, [".site-rule { color: tomato; }"]);
    const style = document.head.querySelector<HTMLStyleElement>(
      'style[data-imt="style"]',
    )!;

    expect(style.textContent).toContain(".site-rule { color: tomato; }");

    injectStyles(document, [".second-rule { color: teal; }"]);
    expect(
      document.head.querySelectorAll('style[data-imt="style"]'),
    ).toHaveLength(1);
    expect(style.textContent).toContain(".second-rule { color: teal; }");
    expect(style.textContent).not.toContain(".site-rule { color: tomato; }");
  });

  it("defines every theme, shared variables, and dark mode", () => {
    const css = readFileSync("src/content/render/themes.css", "utf8");
    const themes = [
      "none",
      "underline",
      "dashed",
      "dotted",
      "highlight",
      "mask",
      "opacity",
      "blockquote",
      "paper",
      "bold",
      "italic",
      "grey",
      "dividingLine",
      "wavy",
      "marker",
    ];

    for (const theme of themes) {
      expect(css).toContain(`.imt-theme-${theme}`);
    }
    expect(css).toContain("--imt-target-color");
    expect(css).toContain("--imt-target-font");
    expect(css).toContain("--imt-highlight-bg");
    expect(css).toContain("@media (prefers-color-scheme: dark)");
  });

  it("uses an adopted stylesheet when constructable stylesheets are available", () => {
    const prototype = window.CSSStyleSheet.prototype as CSSStyleSheet & {
      replaceSync?: (css: string) => void;
    };
    const originalReplaceSync = Object.getOwnPropertyDescriptor(
      prototype,
      "replaceSync",
    );
    const cssTexts: string[] = [];
    Object.defineProperty(document, "adoptedStyleSheets", {
      configurable: true,
      value: [],
      writable: true,
    });
    Object.defineProperty(prototype, "replaceSync", {
      configurable: true,
      value(css: string) {
        cssTexts.push(css);
      },
      writable: true,
    });

    try {
      injectStyles(document, [".adopted { color: green; }"]);
      expect(document.adoptedStyleSheets).toHaveLength(1);
      expect(cssTexts.at(-1)).toContain(".adopted { color: green; }");
      expect(document.querySelector('style[data-imt="style"]')).toBeNull();
    } finally {
      removeAll(document);
      Reflect.deleteProperty(document, "adoptedStyleSheets");
      if (originalReplaceSync) {
        Object.defineProperty(prototype, "replaceSync", originalReplaceSync);
      } else {
        Reflect.deleteProperty(prototype, "replaceSync");
      }
    }
  });
});
