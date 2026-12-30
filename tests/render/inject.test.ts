import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import { matchRule } from "../../src/background/rules/match";
import { decode as decodePlaceholders } from "../../src/content/extract/placeholder";
import { extractParagraphs } from "../../src/content/extract/scanner";
import {
  applyTargetStyle,
  hasConnectedRenderedTarget,
  injectStyles,
  isActiveInPlaceTextNode,
  isIntactInPlaceParagraph,
  isTranslated,
  markTranslated,
  pruneDisconnectedStates,
  removeAll,
  removeTranslation,
  renderTranslation,
  setError,
  setLoading,
  setMask,
  setMode,
  updateRenderedStyles,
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

describe("bilingual paragraph spacing", () => {
  // Vitest stubs CSS imports, including the renderer's ?raw stylesheet.
  const css = readFileSync("src/content/render/themes.css", "utf8");

  function renderSample(html = "<p>Source text</p>", preformatted = false) {
    injectStyles(document, [css]);
    document.body.innerHTML = html;
    return renderTranslation(
      makeParagraph(document.body.firstElementChild!),
      translationFragment("示例译文"),
      { mode: "dual", theme: "none", wrapperTag: "span", prefix: "smart", preformatted },
    );
  }

  it("uses a single gap for plain, painted and framed themes across live changes", () => {
    const target = renderSample();
    const prefix = target.previousElementSibling!;
    expect(getComputedStyle(prefix).display).toBe("none");
    expect(getComputedStyle(document.documentElement).getPropertyValue("--imt-target-gap")).toBe("0.45em");
    for (const theme of [
      "none", "marker", "highlight", "underline", "subtleUnderline", "dashed",
      "dotted", "thinDashed", "nativeUnderline", "nativeDashed", "nativeDotted",
      "weakening", "blur", "blockquote", "paper", "dividingLine", "solidBorder", "dashedBorder",
    ]) {
      updateRenderedStyles(document, { theme });
      const style = getComputedStyle(target);
      expect(style.display, theme).toBe("block");
      expect(style.marginBlockStart, theme).toBe("var(--imt-target-gap, 0.45em)");
      expect(style.marginTop, theme).toBe("");
      expect(style.marginBlock, theme).toBe("");
      if (theme === "marker" || theme === "highlight") {
        expect(getComputedStyle(target.querySelector(".imt-target-inner")!).display).toBe("inline");
      } else if (theme === "underline" || theme === "subtleUnderline") {
        expect(style.textDecorationLine).toBe("underline");
      } else if (theme === "solidBorder" || theme === "dashedBorder") {
        expect(style.width).toBe("fit-content");
        expect(style.padding).toBe("0.36em 0.62em");
      }
    }
  });

  it("removes spacing with the source and restores it only in dual mode", () => {
    const target = renderSample("<p>Source <a>link</a></p>");
    updateRenderedStyles(document, { theme: "paper", style: { gap: 8 } });
    setMode(document, "translation");
    expect(target.isConnected).toBe(true);
    expect(document.querySelector(".imt-source-hidden")).not.toBeNull();
    expect(getComputedStyle(target).display).toBe("block");
    expect(getComputedStyle(target).marginBlockStart).toBe("");
    expect(getComputedStyle(target).marginBlock).toBe("");
    setMode(document, "dual");
    expect(getComputedStyle(target.previousElementSibling!).display).toBe("none");
    expect(getComputedStyle(target).marginBlockStart).toContain("--imt-target-gap");
  });

  it.each(["marker", "highlight"])("never paints the whole %s block during editing", (theme) => {
    const target = renderSample();
    updateRenderedStyles(document, { theme });
    const inner = target.querySelector(".imt-target-inner")!;
    expect(getComputedStyle(inner).borderRadius).not.toBe("");
    target.textContent = "Replacement";
    expect(getComputedStyle(target).borderRadius).toBe("");
  });

  it("hides only the prefix, preserving explicit suffixes and error breaks", () => {
    injectStyles(document, [css]);
    document.body.innerHTML = "<p>Source</p>";
    const paragraph = makeParagraph(document.body.firstElementChild!);
    const target = renderTranslation(paragraph, translationFragment("译文"), {
      mode: "dual", theme: "none", wrapperTag: "font", prefix: "block",
      wrapperSuffix: "<br>", style: { gap: "6px" },
    });
    expect(target.style.getPropertyValue("--imt-target-gap")).toBe("6px");
    expect(getComputedStyle(target.previousElementSibling!).display).toBe("none");
    expect(getComputedStyle(target.nextElementSibling!).display).not.toBe("none");
    setError(paragraph, "Retry", vi.fn());
    expect(getComputedStyle(document.querySelector("br")!).display).not.toBe("none");
  });

  it("absorbs a single source break only while a block occupies its place", () => {
    injectStyles(document, [css]);
    document.body.innerHTML = "<div>First line<br>Second line</div>";
    const container = document.body.firstElementChild!;
    const original = container.innerHTML;
    const br = container.querySelector("br")!;
    const paragraph = { ...makeParagraph(container), nodes: [container.firstChild!], text: "First line" };
    const renderLine = (prefix: "block" | "inline") =>
      renderTranslation(paragraph, translationFragment("第一行"), {
        mode: "dual", theme: "none", wrapperTag: "font", prefix, style: { gap: 0 },
      });
    const target = renderLine("block");
    expect(target.nextSibling).toBe(br);
    expect(getComputedStyle(br).display).toBe("none");
    setMode(document, "translation");
    expect(getComputedStyle(br).display).not.toBe("none");
    setMode(document, "dual");
    expect(getComputedStyle(br).display).toBe("none");
    renderLine("inline");
    expect(getComputedStyle(br).display).not.toBe("none");
    renderLine("block");
    removeTranslation(paragraph);
    expect(getComputedStyle(br).display).not.toBe("none");
    expect(container.innerHTML).toBe(original);
    renderLine("block");
    removeAll(document);
    expect(container.querySelector("br")).toBe(br);
    expect(container.innerHTML).toBe(original);
  });

  it.each([
    [" <!-- separator --> \n ", undefined],
    ["", "<br>"],
    [" <!-- separator --> \n ", "<br>"],
  ])("absorbs a source break across %j with suffix %j", (between, wrapperSuffix) => {
    injectStyles(document, [css]);
    document.body.innerHTML = `<div>First${between}<br>Second</div>`;
    const container = document.body.firstElementChild!;
    const original = container.innerHTML;
    const br = container.querySelector("br")!;
    const paragraph = { ...makeParagraph(container), nodes: [container.firstChild!], text: "First" };
    const target = renderTranslation(paragraph, translationFragment("第一行"), {
      mode: "dual", theme: "none", wrapperTag: "span", prefix: "block", wrapperSuffix,
    });
    const checkBreaks = () => {
      expect(getComputedStyle(br).display).toBe("none");
      const visible = [...container.querySelectorAll("br")].filter(
        (node) => getComputedStyle(node).display !== "none",
      );
      expect(visible).toEqual(wrapperSuffix ? [target.nextSibling] : []);
    };
    checkBreaks();
    setMode(document, "translation");
    expect(getComputedStyle(br).display).not.toBe("none");
    setMode(document, "dual");
    checkBreaks();
    removeAll(document);
    expect(container.innerHTML).toBe(original);
    expect(container.querySelector("br")).toBe(br);
  });

  it.each([
    "<div>First<br><br>Second</div>",
    "<div>First<!-- before --> <br><!-- between --> <br>Second</div>",
    "<div>First<br> <!-- split --> <br>Second</div>",
    "<div>First<br></div>",
    '<div style="display:flex;flex-direction:column">First<br>Second</div>',
  ])("keeps intentional or layout-managed breaks in %s", (html) => {
    injectStyles(document, [css]);
    document.body.innerHTML = html;
    const container = document.body.firstElementChild!;
    const breaks = [...container.querySelectorAll("br")];
    renderTranslation(
      { ...makeParagraph(container), nodes: [container.firstChild!], text: "First" },
      translationFragment("第一行"),
      { mode: "dual", theme: "none", wrapperTag: "span", prefix: "block" },
    );
    for (const br of breaks) expect(getComputedStyle(br).display).not.toBe("none");
  });

  it("leaves compact, flex, preformatted and PDF layouts in control of spacing", () => {
    for (const html of [
      "<button>Go</button>", "<a>Link</a>", '<div style="white-space:nowrap">Inbox</div>',
      '<div style="display:flex;flex-direction:column"><span>Label</span></div>',
      '<div style="display:flex;flex-direction:column">Caption</div>',
      "<pre>Source</pre>",
    ]) {
      const target = renderSample(html, html.startsWith("<pre>"));
      for (const theme of ["none", "paper", "blockquote", "dividingLine", "solidBorder", "dashedBorder"]) {
        updateRenderedStyles(document, { theme, style: { gap: "2em" } });
        const style = getComputedStyle(target);
        expect(style.marginBlockStart, html).toBe("");
        expect(style.marginBlock, html).toBe("");
        expect(style.marginTop, html).toBe("");
        if (target.dataset.imtInline) {
          expect(style.display, theme).not.toBe("block");
          expect(style.width, theme).not.toBe("fit-content");
        }
        if (html.startsWith("<pre>")) expect(style.whiteSpace).toBe("pre-wrap");
      }
      removeAll(document);
    }
    injectStyles(document, [css]);
    document.body.innerHTML = '<div class="pdf-translation"><div class="pdf-translation-content imt-target"></div></div>';
    expect(getComputedStyle(document.querySelector(".imt-target")!).marginBlockStart).toBe("");
  });

  it("updates, validates and clears the gap without losing unrelated inline styles", () => {
    const target = renderSample();
    const gap = () => target.style.getPropertyValue("--imt-target-gap");
    target.style.opacity = "0.9";
    applyTargetStyle(target, { gap: 6 });
    expect(gap()).toBe("6px");
    applyTargetStyle(target, { gap: "var(--unsafe)" });
    expect(gap()).toBe("");
    updateRenderedStyles(document, { theme: "paper", style: { gap: "0.8rem" } });
    expect(gap()).toBe("0.8rem");
    updateRenderedStyles(document, { theme: "marker", style: { gap: 0 } });
    expect(gap()).toBe("0px");
    updateRenderedStyles(document, { theme: "underline" });
    expect(gap()).toBe("");
    expect(target.style.opacity).toBe("0.9");
  });
});

describe("renderTranslation", () => {
  it.each(["grid", "flex", "inline-grid", "inline-flex"])(
    "keeps a positioned badge and its translation inside the same %s child",
    (display) => {
      document.body.innerHTML = `<a style="display:${display}"><span style="position:absolute">New</span><div>Title</div><div>Details</div></a>`;
      const card = document.querySelector("a")!;
      const badge = card.firstElementChild!;
      const children = [...card.children];
      const rule = matchRule("https://example.com/");
      const paragraph = extractParagraphs(document.body, rule).find(
        (p) => p.text === "New",
      )!;
      expect(paragraph.container).toBe(badge);
      setLoading(paragraph);
      expect([...card.children]).toEqual(children);
      renderTranslation(paragraph, translationFragment("新品"), {
        mode: "dual", theme: "none", prefix: "inline", wrapperTag: "span",
      });
      expect(badge.textContent).toContain("新品");
      expect([...card.children]).toEqual(children);
      setMode(document, "translation");
      setMode(document, "dual");
      expect([...card.children]).toEqual(children);
      removeAll(document);
      expect(badge.textContent).toBe("New");
    },
  );

  it("translates a compact price caption in place and restores it without duplicating the amount", () => {
    document.body.innerHTML = `<div style="display:flex;flex-direction:column">
      <span>1M Cached</span> <span>$0.012</span>
    </div>`;
    const box = document.querySelector("div")!;
    const price = box.lastElementChild!;
    const original = box.innerHTML;
    const rule = matchRule("https://example.com/");
    const scan = () => extractParagraphs(box, rule);
    const [paragraph] = scan();
    expect(paragraph?.text).toBe("1M Cached");
    setLoading(paragraph!);
    expect(scan().map((p) => p.text)).toEqual(["1M Cached"]);
    renderTranslation(paragraph!, translationFragment("1M 缓存"), {
      mode: "dual", theme: "none", prefix: "smart", wrapperTag: "span",
    });
    expect(box.firstElementChild!.textContent).toBe("1M 缓存");
    expect(box.textContent?.match(/\$0\.012/g)).toHaveLength(1);
    expect(scan().map((p) => p.text)).toEqual(["1M Cached"]);
    setMode(document, "translation");
    setMode(document, "dual");
    expect(box.firstElementChild!.textContent).toBe("1M 缓存");
    expect(box.lastElementChild).toBe(price);
    removeAll(document);
    expect(box.innerHTML).toBe(original);
    const label = box.firstElementChild!;
    label.textContent = "1M Output";
    const [updated] = extractParagraphs(label, rule);
    renderTranslation(updated!, translationFragment("1M 输出"), {
      mode: "translation", theme: "none", prefix: "smart", wrapperTag: "span",
    });
    setMode(document, "dual");
    expect(label.textContent).toBe("1M 输出");
    removeAll(document);
    expect(label.textContent).toBe("1M Output");
  });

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
      '<font class="imt-target notranslate imt-theme-underline imt-block" translate="no" data-imt="target">你好</font>',
    );
    expect(container.textContent).toBe("Hello你好");
  });

  it("replaces a pure-text inline source in place without adding a line break or source wrapper in translation-only mode", () => {
    document.body.innerHTML = "<span>Hello</span>";
    const container = document.querySelector("span")!;
    const textNode = container.firstChild as Text;

    renderTranslation(makeParagraph(container), translationFragment("你好"), {
      mode: "translation",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });

    expect(container.querySelector('[data-imt="br"]')).toBeNull();
    expect(container.querySelector('[data-imt="source"]')).toBeNull();
    expect(container.querySelector('[data-imt="target"]')).toBeNull();
    expect(textNode.parentNode).toBe(container);
    expect(textNode.nodeValue).toBe("你好");
    expect(container.getAttribute("data-imt-inplace")).toBe("true");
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
    const textNode = paragraph.container.firstChild as Text;
    renderTranslation(paragraph, translationFragment("你好"), {
      mode: "dual",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });

    setMode(document, "translation");
    expect(paragraph.container.querySelector('[data-imt="source"]')).toBeNull();
    expect(paragraph.container.querySelector('[data-imt="br"]')).toBeNull();
    expect(textNode.parentNode).toBe(paragraph.container);
    expect(textNode.nodeValue).toBe("你好");
    setMode(document, "dual");
    expect(textNode.nodeValue).toBe("Hello");
    expect(paragraph.container.querySelector('[data-imt="br"]')).not.toBeNull();
    expect(paragraph.container.querySelector('[data-imt="target"]')?.textContent).toBe(
      "你好",
    );

    expect(isTranslated(paragraph.container)).toBe(false);
    markTranslated(paragraph.container, paragraph.id);
    expect(isTranslated(paragraph.container)).toBe(true);
  });

  it("omits <br data-imt='br'> when rendering a block paragraph directly in translation-only mode", () => {
    document.body.innerHTML = "<p>Hello block</p>";
    const container = document.querySelector("p")!;
    const textNode = container.firstChild as Text;
    const paragraph = makeParagraph(container);

    const target = renderTranslation(paragraph, translationFragment("你好块"), {
      mode: "translation",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });

    expect(container.querySelector('[data-imt="br"]')).toBeNull();
    expect(container.querySelector('[data-imt="source"]')).toBeNull();
    expect(textNode.parentNode).toBe(container);
    expect(textNode.nodeValue).toBe("你好块");
    expect(target.dataset.imtInline).toBeUndefined();

    // Switching to dual restores original text and inserts the block line break before target
    setMode(document, "dual");
    expect(textNode.nodeValue).toBe("Hello block");
    const br = container.querySelector('[data-imt="br"]');
    expect(br).not.toBeNull();
    expect(br?.nextSibling).toBe(target);

    // Switching back to translation swaps in place and removes the line break again
    setMode(document, "translation");
    expect(container.querySelector('[data-imt="br"]')).toBeNull();
    expect(textNode.nodeValue).toBe("你好块");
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
    expect(shadow.querySelector('[data-imt="source"]')).toBeNull();
    expect(p.textContent).toBe("影子正文");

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
    expect(shadow.querySelector('[data-imt="source"]')).toBeNull();
    expect(textNode.parentNode).toBe(shadow);
    expect(textNode.nodeValue).toBe("纯影子文本");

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
    expect(css).toContain("color: var(--imt-target-color, inherit) !important;");
    expect(css).not.toContain("#26211e");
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

  it("unwraps rich-mode <span data-imt='source'> cleanly on switch back to dual and preserves whitespace on in-place swaps", () => {
    document.body.innerHTML =
      '<p id="rich">Hello <em>world</em></p><p id="plain">  Hello plain  </p>';
    const richEl = document.querySelector("#rich")!;
    const richText = richEl.firstChild as Text;
    const plainEl = document.querySelector("#plain")!;
    const plainText = plainEl.firstChild as Text;

    renderTranslation(
      { ...makeParagraph(richEl), id: "rich-1" },
      translationFragment("你好世界"),
      { mode: "translation", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    expect(richEl.querySelector('[data-imt="source"]')?.classList.contains("imt-source-hidden")).toBe(true);
    expect(richEl.querySelector("em")?.classList.contains("imt-source-hidden")).toBe(true);

    renderTranslation(
      { ...makeParagraph(plainEl), id: "plain-1" },
      translationFragment("你好纯文本"),
      { mode: "translation", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    expect(plainText.parentNode).toBe(plainEl);
    expect(plainText.nodeValue).toBe("  你好纯文本  ");
    expect(plainEl.querySelector('[data-imt="source"]')).toBeNull();

    setMode(document, "dual");
    // Rich paragraph must have unwrapped <span data-imt="source"> back to its original parent.
    expect(richEl.querySelector('[data-imt="source"]')).toBeNull();
    expect(richText.parentNode).toBe(richEl);
    expect(richEl.querySelector("em")?.classList.contains("imt-source-hidden")).toBe(false);
    expect(richEl.querySelector("em")?.hasAttribute("class")).toBe(false);

    // Plain paragraph must have restored exact original text with whitespace.
    expect(plainText.nodeValue).toBe("  Hello plain  ");
    expect(plainEl.hasAttribute("data-imt-inplace")).toBe(false);
    expect(plainEl.querySelector('[data-imt="target"]')?.textContent).toBe("你好纯文本");

    removeAll(document);
    expect(document.body.innerHTML).toBe(
      '<p id="rich">Hello <em>world</em></p><p id="plain">  Hello plain  </p>',
    );
  });

  it("unlocks line-clamp and overflow:hidden+max-height reversibly with ref-counting while skipping scrollable containers and buttons", () => {
    document.body.innerHTML =
      '<div id="clamped-card" style="-webkit-line-clamp: 2; overflow: hidden">' +
      '<p id="c1">First clamped line</p><p id="c2">Second clamped line</p>' +
      "</div>" +
      '<div id="maxh" style="overflow: hidden; max-height: 48px"><p id="mh">Clipped body</p></div>' +
      '<div id="scrollable" style="overflow-y: auto; max-height: 120px"><p id="sc">Scrollable body</p></div>' +
      '<button id="btn" style="overflow: hidden; max-height: 36px">Action</button>';

    const clampedCard = document.querySelector<HTMLElement>("#clamped-card")!;
    const maxh = document.querySelector<HTMLElement>("#maxh")!;
    const scrollable = document.querySelector<HTMLElement>("#scrollable")!;
    const btn = document.querySelector<HTMLElement>("#btn")!;

    const p1 = { ...makeParagraph(document.querySelector("#c1")!), id: "c1" };
    const p2 = { ...makeParagraph(document.querySelector("#c2")!), id: "c2" };
    const pMh = { ...makeParagraph(document.querySelector("#mh")!), id: "mh" };
    const pSc = { ...makeParagraph(document.querySelector("#sc")!), id: "sc" };
    const pBtn = { ...makeParagraph(btn), id: "btn" };

    renderTranslation(p1, translationFragment("第一行译文"), {
      mode: "dual",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });
    renderTranslation(p2, translationFragment("第二行译文"), {
      mode: "dual",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });
    renderTranslation(pMh, translationFragment("裁剪正文译文"), {
      mode: "dual",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });
    renderTranslation(pSc, translationFragment("滚动正文译文"), {
      mode: "dual",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });
    renderTranslation(pBtn, translationFragment("操作"), {
      mode: "dual",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });

    // Clamped card and max-height box must be unlocked.
    expect(clampedCard.getAttribute("data-imt-clamp-unlocked")).toBe("true");
    expect(clampedCard.style.getPropertyValue("overflow-y")).toBe("visible");
    expect(clampedCard.style.getPropertyValue("overflow-x")).toBe("visible");
    expect(maxh.getAttribute("data-imt-clamp-unlocked")).toBe("true");
    expect(maxh.style.getPropertyValue("max-height")).toBe("none");
    expect(maxh.style.getPropertyValue("overflow-y")).toBe("visible");
    expect(maxh.style.getPropertyValue("overflow-x")).toBe("visible");

    // Scrollable container and <button> must NOT be unlocked.
    expect(scrollable.hasAttribute("data-imt-clamp-unlocked")).toBe(false);
    expect(scrollable.style.getPropertyValue("overflow-y")).toBe("auto");
    expect(btn.hasAttribute("data-imt-clamp-unlocked")).toBe(false);
    expect(btn.style.getPropertyValue("max-height")).toBe("36px");

    // Ref-count: removing p1 keeps clampedCard unlocked because p2 is still rendered.
    removeTranslation(p1);
    expect(clampedCard.getAttribute("data-imt-clamp-unlocked")).toBe("true");
    expect(clampedCard.style.getPropertyValue("overflow-y")).toBe("visible");

    // Removing p2 restores exact original inline styles on clampedCard.
    removeTranslation(p2);
    expect(clampedCard.hasAttribute("data-imt-clamp-unlocked")).toBe(false);
    expect(clampedCard.style.getPropertyValue("overflow-y")).toBe("hidden");
    expect(clampedCard.style.getPropertyValue("overflow-x")).toBe("hidden");

    // removeAll restores max-height box to exact original inline styles.
    removeAll(document);
    expect(maxh.hasAttribute("data-imt-clamp-unlocked")).toBe(false);
    expect(maxh.style.getPropertyValue("overflow-y")).toBe("hidden");
    expect(maxh.style.getPropertyValue("overflow-x")).toBe("hidden");
    expect(maxh.style.getPropertyValue("max-height")).toBe("48px");
  });

  it("wires blockMinTextCount, blockMinWordCount, wrapperPrefix, wrapperSuffix, translate='no', flex-child, and RTL isolation", () => {
    document.body.innerHTML =
      '<div id="short-div">Status</div>' +
      '<ul><li id="short-li">FAQ</li></ul>' +
      '<table><tbody><tr><td id="short-td">24h Volume</td></tr></tbody></table>' +
      '<div id="word-limit-div">Two words</div>' +
      '<div id="word-over-div">Three words here</div>' +
      '<div id="long-div">This longer block container has well over twenty-four characters in prose.</div>' +
      '<p id="prose-p">Hello world</p>' +
      '<span id="br-prefix">Inline span</span>' +
      '<p id="empty-prefix">Block forced inline</p>' +
      '<a id="flex-link" style="display: flex"><svg></svg>Dashboard</a>' +
      '<div id="rtl-box"><p id="rtl-p">Hello Arabic</p></div>';

    const shortDiv = document.querySelector("#short-div")!;
    const shortLi = document.querySelector("#short-li")!;
    const shortTd = document.querySelector("#short-td")!;
    const wordLimitDiv = document.querySelector("#word-limit-div")!;
    const wordOverDiv = document.querySelector("#word-over-div")!;
    const longDiv = document.querySelector("#long-div")!;
    const proseP = document.querySelector("#prose-p")!;
    const brPrefix = document.querySelector("#br-prefix")!;
    const emptyPrefix = document.querySelector("#empty-prefix")!;
    const flexLink = document.querySelector("#flex-link")!;
    const rtlP = document.querySelector("#rtl-p")!;

    for (const [idx, el] of [shortDiv, shortLi, shortTd].entries()) {
      const target = renderTranslation(
        { ...makeParagraph(el), id: `short-${idx}` },
        translationFragment(`短译${idx}`),
        {
          mode: "dual",
          theme: "none",
          wrapperTag: "font",
          prefix: "smart",
          blockMinTextCount: 24,
        },
      );
      expect(el.querySelector('[data-imt="br"]')).toBeNull();
      expect(target.dataset.imtInline).toBe("true");
    }

    // blockMinWordCount respected alongside blockMinTextCount.
    renderTranslation(
      { ...makeParagraph(wordLimitDiv), id: "word-limit-div" },
      translationFragment("两词"),
      {
        mode: "dual",
        theme: "none",
        wrapperTag: "font",
        prefix: "smart",
        blockMinTextCount: 24,
        blockMinWordCount: 2,
      },
    );
    expect(wordLimitDiv.querySelector('[data-imt="br"]')).toBeNull();

    renderTranslation(
      { ...makeParagraph(wordOverDiv), id: "word-over-div" },
      translationFragment("三个词在这里"),
      {
        mode: "dual",
        theme: "none",
        wrapperTag: "font",
        prefix: "smart",
        blockMinTextCount: 24,
        blockMinWordCount: 2,
      },
    );
    expect(wordOverDiv.querySelector('[data-imt="br"]')).not.toBeNull();

    // Long div and multi-word <p> still render with <br data-imt="br">.
    renderTranslation(
      { ...makeParagraph(longDiv), id: "long-div" },
      translationFragment("长文本译文"),
      {
        mode: "dual",
        theme: "none",
        wrapperTag: "font",
        prefix: "smart",
        blockMinTextCount: 24,
      },
    );
    expect(longDiv.querySelector('[data-imt="br"]')).not.toBeNull();

    renderTranslation(
      { ...makeParagraph(proseP), id: "prose-p" },
      translationFragment("你好世界"),
      {
        mode: "dual",
        theme: "none",
        wrapperTag: "font",
        prefix: "smart",
        blockMinTextCount: 24,
      },
    );
    expect(proseP.querySelector('[data-imt="br"]')).not.toBeNull();

    // wrapperPrefix normalization & wrapperSuffix & wrapperTag: "span".
    const spanTarget = renderTranslation(
      { ...makeParagraph(brPrefix), id: "br-prefix" },
      translationFragment("强制换行"),
      {
        mode: "dual",
        theme: "none",
        wrapperTag: "span",
        prefix: "<br/>",
        wrapperSuffix: " ·",
      },
    );
    expect(spanTarget.tagName).toBe("SPAN");
    expect(brPrefix.querySelector('[data-imt="br"]')).not.toBeNull();
    expect(spanTarget.textContent).toBe("强制换行 ·");
    expect(spanTarget.getAttribute("translate")).toBe("no");
    expect(spanTarget.classList.contains("notranslate")).toBe(true);

    renderTranslation(
      { ...makeParagraph(emptyPrefix), id: "empty-prefix" },
      translationFragment("强制行内"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "" },
    );
    expect(emptyPrefix.querySelector('[data-imt="br"]')).toBeNull();

    // Flex container with non-text element sibling (<svg>) gets data-imt-flex-child="true".
    const flexTarget = renderTranslation(
      {
        id: "flex-link",
        container: flexLink,
        nodes: [flexLink.childNodes[1]!],
        text: "Dashboard",
        placeholders: new Map(),
      },
      translationFragment("仪表盘"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    expect(flexTarget.getAttribute("data-imt-flex-child")).toBe("true");

    // RTL target language gets dir="rtl".
    const rtlTarget = renderTranslation(
      { ...makeParagraph(rtlP), id: "rtl-p" },
      translationFragment("مرحبا"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart", lang: "ar" },
    );
    expect(rtlTarget.dir).toBe("rtl");

    // Loading and error targets also carry translate="no" and notranslate.
    const loadEl = document.createElement("p");
    loadEl.textContent = "Loading check";
    document.body.append(loadEl);
    const loadP = { ...makeParagraph(loadEl), id: "load-p" };
    setLoading(loadP);
    const loadNode = loadEl.querySelector('[data-imt="loading"]')!;
    expect(loadNode.getAttribute("translate")).toBe("no");
    expect(loadNode.classList.contains("notranslate")).toBe(true);

    setError(loadP, "Failed", () => undefined);
    const errNode = loadEl.querySelector('[data-imt="error"]')!;
    expect(errNode.getAttribute("translate")).toBe("no");
    expect(errNode.classList.contains("notranslate")).toBe(true);

    // CSS isolation & RTL rules exist in themes.css.
    const css = readFileSync("src/content/render/themes.css", "utf8");
    expect(css).toContain("word-break: break-word;");
    expect(css).toContain("font-feature-settings: normal;");
    expect(css).toContain('[data-imt-flex-child="true"]');
    expect(css).toContain('[dir="rtl"] .imt-target:not([dir])');
    expect(css).toContain('[class*="line-clamp-"]:has(> [data-imt="target"])');
  });

  it("supports pruneDisconnectedStates() and hasConnectedRenderedTarget() across dual, in-place, and React overwrite cases", () => {
    document.body.innerHTML =
      '<div id="clamped-parent" style="overflow: hidden; max-height: 48px"><p id="dual-p">Dual text</p></div>' +
      '<p id="inplace-p">In-place text</p>' +
      '<p id="loading-p">Loading text</p>';

    const clampedParent = document.querySelector<HTMLElement>("#clamped-parent")!;
    const dualP = { ...makeParagraph(document.querySelector("#dual-p")!), id: "dual-p" };
    const inplaceEl = document.querySelector("#inplace-p")!;
    const inplaceText = inplaceEl.firstChild as Text;
    const inplaceP = { ...makeParagraph(inplaceEl), id: "inplace-p" };
    const loadingP = { ...makeParagraph(document.querySelector("#loading-p")!), id: "loading-p" };

    setLoading(loadingP);
    expect(hasConnectedRenderedTarget(loadingP)).toBe(false);

    const dualTarget = renderTranslation(dualP, translationFragment("双语译文"), {
      mode: "dual",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });
    expect(hasConnectedRenderedTarget(dualP)).toBe(true);
    expect(clampedParent.getAttribute("data-imt-clamp-unlocked")).toBe("true");

    // Removing injected target directly (e.g., React reconciliation) makes hasConnectedRenderedTarget false.
    dualTarget.remove();
    expect(hasConnectedRenderedTarget(dualP)).toBe(false);

    // Detaching dualP container and pruning releases its state and restores clampedParent styles.
    dualP.container.remove();
    expect(pruneDisconnectedStates()).toBe(1);
    expect(pruneDisconnectedStates()).toBe(0);
    expect(clampedParent.hasAttribute("data-imt-clamp-unlocked")).toBe(false);
    expect(clampedParent.style.getPropertyValue("max-height")).toBe("48px");

    // In-place translation-only mode: connected & matching => true; React text overwrite => false (and never clobbered on remove).
    renderTranslation(inplaceP, translationFragment("原地译文"), {
      mode: "translation",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });
    expect(hasConnectedRenderedTarget(inplaceP)).toBe(true);

    inplaceText.nodeValue = "React overwrote this text";
    expect(hasConnectedRenderedTarget(inplaceP)).toBe(false);

    removeTranslation(inplaceP);
    expect(inplaceText.nodeValue).toBe("React overwrote this text");
  });

  it("exposes isActiveInPlaceTextNode and isIntactInPlaceParagraph and detects external overwrites or sibling appends", () => {
    document.body.innerHTML = '<p id="ip">Original sentence</p>';
    const p = document.querySelector("#ip")!;
    const textNode = p.firstChild as Text;
    const paragraph = { ...makeParagraph(p), id: "ip-1" };

    expect(isActiveInPlaceTextNode(textNode)).toBe(false);
    expect(isIntactInPlaceParagraph(paragraph)).toBe(false);

    renderTranslation(paragraph, translationFragment("原地译文"), {
      mode: "translation",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });

    expect(isActiveInPlaceTextNode(textNode)).toBe(true);
    expect(isIntactInPlaceParagraph(paragraph)).toBe(true);
    expect(isIntactInPlaceParagraph(paragraph, [textNode])).toBe(true);

    // Appending a new sibling node makes currentNodes mismatch.
    const extraNode = document.createTextNode(" extra");
    p.append(extraNode);
    expect(isIntactInPlaceParagraph(paragraph, [textNode, extraNode])).toBe(false);
    extraNode.remove();
    expect(isIntactInPlaceParagraph(paragraph, [textNode])).toBe(true);

    // External React/SPA overwrite makes both predicates false immediately.
    textNode.nodeValue = "Updated by React";
    expect(isActiveInPlaceTextNode(textNode)).toBe(false);
    expect(isIntactInPlaceParagraph(paragraph)).toBe(false);
    expect(isIntactInPlaceParagraph(paragraph, [textNode])).toBe(false);

    removeTranslation(paragraph);
    expect(textNode.nodeValue).toBe("Updated by React");
  });

  it("normalizes wrapperPrefix '<br />' to block and renders wrapperSuffix '<br/>' as <br data-imt='br'> without literal tag text", () => {
    document.body.innerHTML =
      '<span id="sp-prefix">Inline label</span>' +
      '<span id="sp-suffix">Dual suffix</span>' +
      '<p id="ip-suffix">In-place suffix</p>';

    const spPrefix = document.querySelector("#sp-prefix")!;
    const spSuffix = document.querySelector("#sp-suffix")!;
    const ipSuffix = document.querySelector("#ip-suffix")!;

    renderTranslation(
      { ...makeParagraph(spPrefix), id: "sp-prefix" },
      translationFragment("换行译文"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "<br />" },
    );
    expect(spPrefix.querySelector('[data-imt="br"]')).not.toBeNull();

    const suffixTarget = renderTranslation(
      { ...makeParagraph(spSuffix), id: "sp-suffix" },
      translationFragment("后缀译文"),
      {
        mode: "dual",
        theme: "none",
        wrapperTag: "font",
        prefix: "inline",
        wrapperSuffix: "<br/>",
      },
    );
    expect(suffixTarget.textContent).toBe("后缀译文");
    expect(suffixTarget.textContent).not.toContain("<br");
    const trailingBr = spSuffix.querySelector('[data-imt="br"]');
    expect(trailingBr).not.toBeNull();
    expect(suffixTarget.nextSibling).toBe(trailingBr);

    // In-place translation-only mode must never inject literal "<br/>" text.
    renderTranslation(
      { ...makeParagraph(ipSuffix), id: "ip-suffix" },
      translationFragment("纯文本译文"),
      {
        mode: "translation",
        theme: "none",
        wrapperTag: "font",
        prefix: "smart",
        wrapperSuffix: "<br />",
      },
    );
    expect(ipSuffix.textContent).toBe("纯文本译文");
    expect(ipSuffix.querySelector('[data-imt="br"]')).toBeNull();

    // Toggling to dual attaches trailing <br data-imt="br"> cleanly; removeAll strips it.
    setMode(document, "dual");
    expect(ipSuffix.querySelectorAll('[data-imt="br"]').length).toBeGreaterThanOrEqual(2);
    removeAll(document);
    expect(document.querySelector('[data-imt="br"]')).toBeNull();
  });

  it("skips horizontal overflow-x:auto strips and preserves both overflow-x and overflow-y inline styles on restore", () => {
    document.body.innerHTML =
      '<div id="hscroll" style="overflow-x: auto; overflow-y: hidden; max-height: 48px"><p id="hs">Horizontal scroll item</p></div>' +
      '<div id="both-axes" style="overflow-x: hidden; overflow-y: hidden; max-height: 40px"><p id="ba">Clipped card</p></div>' +
      '<div id="vh-box" style="overflow-y: hidden; max-height: 50vh"><p id="vh">Viewport height box</p></div>';

    const hscroll = document.querySelector<HTMLElement>("#hscroll")!;
    const bothAxes = document.querySelector<HTMLElement>("#both-axes")!;
    const vhBox = document.querySelector<HTMLElement>("#vh-box")!;

    renderTranslation(
      { ...makeParagraph(document.querySelector("#hs")!), id: "hs" },
      translationFragment("横向滚动项"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    renderTranslation(
      { ...makeParagraph(document.querySelector("#ba")!), id: "ba" },
      translationFragment("双轴裁剪卡片"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    renderTranslation(
      { ...makeParagraph(document.querySelector("#vh")!), id: "vh" },
      translationFragment("视口高度容器"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
    );

    // Horizontal scroll strip and vh-based max-height must NOT be unlocked.
    expect(hscroll.hasAttribute("data-imt-clamp-unlocked")).toBe(false);
    expect(hscroll.style.getPropertyValue("overflow-x")).toBe("auto");
    expect(hscroll.style.getPropertyValue("max-height")).toBe("48px");
    expect(vhBox.hasAttribute("data-imt-clamp-unlocked")).toBe(false);

    // Dual-axis hidden + 40px max-height unlocks and restores BOTH overflow-x and overflow-y.
    expect(bothAxes.getAttribute("data-imt-clamp-unlocked")).toBe("true");
    expect(bothAxes.style.getPropertyValue("max-height")).toBe("none");
    expect(bothAxes.style.getPropertyValue("overflow-y")).toBe("visible");

    removeAll(document);
    expect(bothAxes.hasAttribute("data-imt-clamp-unlocked")).toBe(false);
    expect(bothAxes.style.getPropertyValue("overflow-x")).toBe("hidden");
    expect(bothAxes.style.getPropertyValue("overflow-y")).toBe("hidden");
    expect(bothAxes.style.getPropertyValue("max-height")).toBe("40px");
  });

  it("restores untouched Text nodes per-node while preserving React-updated Text node in multi-Text JSX runs", () => {
    document.body.innerHTML = '<p id="jsx"></p>';
    const p = document.querySelector("#jsx")!;
    const t0 = document.createTextNode("Hello ");
    const t1 = document.createTextNode("Alice");
    const t2 = document.createTextNode("!");
    p.append(t0, t1, t2);

    const paragraph: Paragraph = {
      id: "jsx-1",
      container: p,
      nodes: [t0, t1, t2],
      text: "Hello Alice!",
      placeholders: new Map(),
    };

    renderTranslation(paragraph, translationFragment("你好 Alice!"), {
      mode: "translation",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });

    expect(t0.nodeValue).toBe("你好 Alice!");
    expect(t1.nodeValue).toBe("");
    expect(t2.nodeValue).toBe("");
    expect(isActiveInPlaceTextNode(t0)).toBe(true);
    expect(isActiveInPlaceTextNode(t1)).toBe(true);
    expect(isActiveInPlaceTextNode(t2)).toBe(true);

    // Simulate React updating only the middle JSX text node ("Alice" -> "Bob").
    t1.nodeValue = "Bob";
    expect(isActiveInPlaceTextNode(t1)).toBe(false);
    expect(isIntactInPlaceParagraph(paragraph)).toBe(false);

    // Restoring must preserve React's "Bob" while restoring untouched t0 and t2.
    removeTranslation(paragraph);
    expect(t0.nodeValue).toBe("Hello ");
    expect(t1.nodeValue).toBe("Bob");
    expect(t2.nodeValue).toBe("!");
    expect(p.textContent).toBe("Hello Bob!");
  });

  it("preserves overflow-x: clip when unlocking bounded overflow-y: hidden containers", () => {
    document.body.innerHTML =
      '<div id="clipx" style="max-height: 44px; overflow-y: hidden; overflow-x: clip"><p id="p">Bounded vertical clip card.</p></div>';
    const card = document.querySelector<HTMLElement>("#clipx")!;
    renderTranslation(
      { ...makeParagraph(document.querySelector("#p")!), id: "clipx-p" },
      translationFragment("受限垂直裁剪卡片。"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
    );

    expect(card.getAttribute("data-imt-clamp-unlocked")).toBe("true");
    expect(card.style.getPropertyValue("max-height")).toBe("none");
    expect(card.style.getPropertyValue("overflow-y")).toBe("visible");
    expect(card.style.getPropertyValue("overflow-x")).toBe("clip");

    removeAll(document);
    expect(card.style.getPropertyValue("overflow-y")).toBe("hidden");
    expect(card.style.getPropertyValue("overflow-x")).toBe("clip");
    expect(card.style.getPropertyValue("max-height")).toBe("44px");
  });

  it("aligns rich-text inline elements in place, protects @mentions, rejects length inversion, and supports dual switching", () => {
    document.body.innerHTML =
      '<p id="rich-ok">Read <a href="/docs">the guide</a> and <strong>try it</strong> with <code>npm test</code>.</p>' +
      '<p id="mention-p">Hello <a href="/alice">@alice</a> welcome back</p>' +
      '<p id="invert-p">This is a very long introductory clause before the link <a href="/x">here</a></p>';

    // 1) Rich inline paragraph aligns in place, preserving live <a> listener and skipping <code>.
    const richOk = document.querySelector("#rich-ok")!;
    const origLink = richOk.querySelector("a")!;
    const linkClicked = vi.fn();
    origLink.addEventListener("click", linkClicked);
    const richFrag = document.createDocumentFragment();
    richFrag.append("阅读 ");
    const clonedA = document.createElement("a");
    clonedA.href = "/docs";
    clonedA.textContent = "指南";
    richFrag.append(clonedA, " 并 ");
    const clonedStrong = document.createElement("strong");
    clonedStrong.textContent = "试试看";
    richFrag.append(clonedStrong, " 使用 ");
    const clonedCode = document.createElement("code");
    clonedCode.textContent = "npm test";
    richFrag.append(clonedCode, "。");

    const richP = { ...makeParagraph(richOk), id: "rich-ok-1" };
    renderTranslation(richP, richFrag, {
      mode: "translation",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });

    expect(richOk.getAttribute("data-imt-inplace")).toBe("true");
    expect(richOk.querySelector('[data-imt="source"]')).toBeNull();
    expect(richOk.querySelector('[data-imt="target"]')).toBeNull();
    expect(origLink.textContent).toBe("指南");
    expect(richOk.querySelector("strong")?.textContent).toBe("试试看");
    expect(richOk.querySelector("code")?.textContent).toBe("npm test");
    expect(isActiveInPlaceTextNode(origLink.firstChild!)).toBe(true);
    expect(isIntactInPlaceParagraph(richP, richP.nodes)).toBe(true);

    // Live event listener on original <a> still fires!
    origLink.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(linkClicked).toHaveBeenCalledTimes(1);

    // Switching to dual restores exact original inline text and mounts target.
    setMode(document, "dual");
    expect(origLink.textContent).toBe("the guide");
    expect(richOk.querySelector("strong")?.textContent).toBe("try it");
    expect(richOk.querySelector('[data-imt="target"]')?.textContent).toContain("指南");

    // Switching back to translation re-applies in-place alignment.
    setMode(document, "translation");
    expect(origLink.textContent).toBe("指南");
    expect(richOk.querySelector('[data-imt="target"]')).toBeNull();

    // 2) @mention link protection keeps @alice untouched even if translation dropped '@'.
    const mentionP = document.querySelector("#mention-p")!;
    const mentionFrag = document.createDocumentFragment();
    mentionFrag.append("你好 ");
    const mA = document.createElement("a");
    mA.href = "/alice";
    mA.textContent = "爱丽丝";
    mentionFrag.append(mA, " 欢迎回来");
    renderTranslation(
      { ...makeParagraph(mentionP), id: "mention-1" },
      mentionFrag,
      { mode: "translation", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    expect(mentionP.getAttribute("data-imt-inplace")).toBe("true");
    expect(mentionP.querySelector("a")?.textContent).toBe("@alice");
    expect(mentionP.textContent).toContain("你好");
    expect(mentionP.textContent).toContain("欢迎回来");

    // 3) Length-inversion safety check rejects swapped long/short segments and falls back to source hiding.
    const invertP = document.querySelector("#invert-p")!;
    const invertFrag = document.createDocumentFragment();
    invertFrag.append("这里");
    const invA = document.createElement("a");
    invA.href = "/x";
    invA.textContent =
      "这是链接之前非常非常长的一段中文介绍文字用来触发长度反转保护机制";
    invertFrag.append(invA);
    renderTranslation(
      { ...makeParagraph(invertP), id: "invert-1" },
      invertFrag,
      { mode: "translation", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    expect(invertP.hasAttribute("data-imt-inplace")).toBe(false);
    expect(invertP.querySelector('[data-imt="source"]')?.classList.contains("imt-source-hidden")).toBe(true);
    expect(invertP.querySelector('[data-imt="target"]')).not.toBeNull();
  });

  it("forwards interactive events from cloned dual-mode elements to live originals with re-entrancy and plain-link guards", () => {
    document.body.innerHTML =
      '<p id="interactive">' +
      '<button id="like-btn" type="button">Like</button> ' +
      '<a href="#" data-action="reply">Reply</a> ' +
      '<a href="https://example.com/article">Docs</a>' +
      "</p>";
    const p = document.querySelector("#interactive")!;
    const origBtn = p.querySelector<HTMLButtonElement>("#like-btn")!;
    const origHashLink = p.querySelector<HTMLAnchorElement>('a[href="#"]')!;
    const origPlainLink = p.querySelector<HTMLAnchorElement>(
      'a[href="https://example.com/article"]',
    )!;

    const btnClicks: MouseEvent[] = [];
    const btnHovers: string[] = [];
    origBtn.addEventListener("click", (e) => {
      e.preventDefault();
      btnClicks.push(e);
    });
    origBtn.addEventListener("mouseover", () => btnHovers.push("over"));
    origBtn.addEventListener("mouseenter", () => btnHovers.push("enter"));
    const hashClicks = vi.fn((e: MouseEvent) => e.preventDefault());
    origHashLink.addEventListener("click", hashClicks);
    const plainClicks = vi.fn();
    origPlainLink.addEventListener("click", plainClicks);

    const frag = document.createDocumentFragment();
    const cloneBtn = document.createElement("button");
    cloneBtn.type = "button";
    cloneBtn.textContent = "点赞";
    const cloneHash = document.createElement("a");
    cloneHash.setAttribute("href", "#");
    cloneHash.setAttribute("data-action", "reply");
    cloneHash.textContent = "回复";
    const clonePlain = document.createElement("a");
    clonePlain.setAttribute("href", "https://example.com/article");
    clonePlain.textContent = "文档";
    frag.append(cloneBtn, " ", cloneHash, " ", clonePlain);

    const paragraph = { ...makeParagraph(p), id: "interactive-1" };
    renderTranslation(paragraph, frag, {
      mode: "dual",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });

    // Click on cloned button forwards to live original button and syncs defaultPrevented.
    const btnEvent = new MouseEvent("click", { bubbles: true, cancelable: true });
    cloneBtn.dispatchEvent(btnEvent);
    expect(btnClicks).toHaveLength(1);
    expect(btnEvent.defaultPrevented).toBe(true);

    // Mouseover & mouseenter forward to original button.
    cloneBtn.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    cloneBtn.dispatchEvent(new MouseEvent("mouseenter", { bubbles: false }));
    expect(btnHovers).toEqual(["over", "enter"]);

    // Click on href="#" / data-action link forwards to live original.
    cloneHash.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(hashClicks).toHaveBeenCalledTimes(1);

    // Click on plain navigating <a href="https://..."> without defaultPrevented does NOT double-forward.
    clonePlain.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(plainClicks).not.toHaveBeenCalled();

    // Already defaultPrevented clicks are NOT forwarded (avoids inverted forwarding).
    cloneHash.addEventListener("click", (e) => e.preventDefault(), { once: true });
    cloneHash.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(hashClicks).toHaveBeenCalledTimes(1);

    // Forwarded click calls preventDefault() unconditionally on clone event to prevent double native submit/activation.
    const passiveBtn = document.createElement("button");
    passiveBtn.id = "passive-submit";
    passiveBtn.type = "submit";
    passiveBtn.textContent = "Submit";
    const passiveP = document.createElement("p");
    passiveP.append(passiveBtn);
    document.body.append(passiveP);
    const passiveOrigClicks = vi.fn(); // intentionally does NOT call preventDefault()
    passiveBtn.addEventListener("click", passiveOrigClicks);
    const passiveFrag = document.createDocumentFragment();
    const clonePassiveBtn = document.createElement("button");
    clonePassiveBtn.type = "submit";
    clonePassiveBtn.textContent = "提交";
    passiveFrag.append(clonePassiveBtn);
    renderTranslation(
      { ...makeParagraph(passiveP), id: "passive-1" },
      passiveFrag,
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    const passiveEvt = new MouseEvent("click", { bubbles: true, cancelable: true });
    clonePassiveBtn.dispatchEvent(passiveEvt);
    expect(passiveOrigClicks).toHaveBeenCalledTimes(1);
    expect(passiveEvt.defaultPrevented).toBe(true);

    // Removing translation cleans up forwarding listeners.
    removeTranslation(paragraph);
    cloneBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(btnClicks).toHaveLength(1);
  });

  it("supports per-paragraph mixedMode auto-downgrade, relative 6-line maxHeight unlock, and scrollbar-hide CSS", () => {
    document.body.innerHTML =
      '<div id="abs-card" style="position: absolute; overflow: hidden; max-height: 40px"><p id="abs-p">Absolute badge</p></div>' +
      '<div id="grid-card" style="display: grid; grid-template-rows: 24px 24px"><p id="grid-p">Grid row item</p></div>' +
      '<div id="fixed-h" style="height: 36px; overflow-y: hidden"><p id="fixed-p">Fixed height text</p></div>' +
      '<div class="compact-card"><p id="sel-p">Rule mixedMode item</p></div>' +
      '<div id="large-heading-wrap" style="font-size: 36px; line-height: 48px; max-height: 260px; overflow: hidden"><h2 id="lh-h2">Tall heading</h2></div>' +
      '<p id="normal-p">Normal dual paragraph</p>';

    const fixedH = document.querySelector<HTMLElement>("#fixed-h")!;
    Object.defineProperty(fixedH, "scrollHeight", { value: 60, configurable: true });
    Object.defineProperty(fixedH, "clientHeight", { value: 36, configurable: true });

    const absP = document.querySelector("#abs-p")!;
    const gridP = document.querySelector("#grid-p")!;
    const fixedP = document.querySelector("#fixed-p")!;
    const selP = document.querySelector("#sel-p")!;
    const largeWrap = document.querySelector<HTMLElement>("#large-heading-wrap")!;
    const lhH2 = document.querySelector("#lh-h2")!;
    const normalP = document.querySelector("#normal-p")!;

    for (const [id, el, text] of [
      ["abs-p", absP, "绝对定位徽章"],
      ["grid-p", gridP, "固定网格项"],
      ["fixed-p", fixedP, "固定高度文本"],
      ["sel-p", selP, "混合模式条目"],
    ] as const) {
      renderTranslation(
        { ...makeParagraph(el), id },
        translationFragment(text),
        {
          mode: "dual",
          theme: "none",
          wrapperTag: "font",
          prefix: "smart",
          translationOnlySelectors: [".compact-card"],
        },
      );
      expect(el.getAttribute("data-imt-mixed-mode")).toBe("true");
      expect(el.getAttribute("data-imt-inplace")).toBe("true");
      expect(el.textContent).toBe(text);
    }

    // Large heading container with max-height: 260px (<= 48 * 6 = 288px) unlocks cleanly.
    renderTranslation(
      { ...makeParagraph(lhH2), id: "lh-h2" },
      translationFragment("大字号标题"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    expect(largeWrap.getAttribute("data-imt-clamp-unlocked")).toBe("true");
    expect(largeWrap.style.getPropertyValue("max-height")).toBe("none");

    // Unconstrained paragraph remains in dual mode.
    renderTranslation(
      { ...makeParagraph(normalP), id: "normal-p" },
      translationFragment("正常双语段落"),
      {
        mode: "dual",
        theme: "none",
        wrapperTag: "font",
        prefix: "smart",
        translationOnlySelectors: [".compact-card"],
      },
    );
    expect(normalP.hasAttribute("data-imt-mixed-mode")).toBe(false);
    expect(normalP.querySelector('[data-imt="target"]')?.textContent).toBe("正常双语段落");

    // Removing all restores originals and clears data-imt-mixed-mode.
    removeAll(document);
    expect(absP.hasAttribute("data-imt-mixed-mode")).toBe(false);
    expect(absP.textContent).toBe("Absolute badge");
    expect(gridP.textContent).toBe("Grid row item");

    const css = readFileSync("src/content/render/themes.css", "utf8");
    expect(css).toContain("[data-imt-clamp-unlocked]");
    expect(css).toContain("scrollbar-width: none;");
    expect(css).toContain("[data-imt-clamp-unlocked]::-webkit-scrollbar");
  });

  it("inserts copy-safe inline spacing, auto-lightens dark-mode low-contrast colors to WCAG 4.5, and distinguishes same-script themes", () => {
    document.body.innerHTML =
      '<span id="inline-copy">Hello</span>' +
      '<div id="dark-bg" style="background-color: #121212"><p id="dark-p">Dark card</p></div>' +
      '<div id="light-bg" style="background-color: #ffffff"><p id="light-p">Light card</p></div>' +
      '<p id="same-latin">Bonjour</p>' +
      '<p id="same-cjk">こんにちは</p>' +
      '<p id="cross-script">Hello world</p>';

    // 1) Copy-safe inline spacing inserts \u00A0 spacer before target without altering target.textContent.
    const inlineEl = document.querySelector("#inline-copy")!;
    const inlineTarget = renderTranslation(
      { ...makeParagraph(inlineEl), id: "inline-copy-1" },
      translationFragment("你好"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "inline" },
    );
    const spacer = inlineEl.querySelector<HTMLElement>('[data-imt="space"]');
    expect(spacer).not.toBeNull();
    expect(spacer!.textContent).toBe("\u00A0");
    expect(spacer!.nextSibling).toBe(inlineTarget);
    expect(inlineTarget.textContent).toBe("你好");
    expect(inlineEl.textContent).toBe("Hello\u00A0你好");

    setMode(document, "translation");
    expect(inlineEl.querySelector('[data-imt="space"]')).toBeNull();
    setMode(document, "dual");
    expect(inlineEl.querySelector('[data-imt="space"]')).not.toBeNull();

    // 2) Dark-mode WCAG 4.5 auto-lightening lightens #1a2b3c on #121212, preserves on #ffffff.
    const darkTarget = renderTranslation(
      { ...makeParagraph(document.querySelector("#dark-p")!), id: "dark-p" },
      translationFragment("深色卡片"),
      {
        mode: "dual",
        theme: "none",
        wrapperTag: "font",
        prefix: "smart",
        style: { color: "#1a2b3c" },
      },
    );
    const lightened = darkTarget.style.getPropertyValue("--imt-target-color");
    expect(lightened).toMatch(/^#[0-9a-f]{6}$/i);
    expect(lightened.toLowerCase()).not.toBe("#1a2b3c");
    const r = parseInt(lightened.slice(1, 3), 16) / 255;
    const g = parseInt(lightened.slice(3, 5), 16) / 255;
    const b = parseInt(lightened.slice(5, 7), 16) / 255;
    const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const fgLum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    const bgLum = 0.2126 * lin(18 / 255) + 0.7152 * lin(18 / 255) + 0.0722 * lin(18 / 255);
    expect((fgLum + 0.05) / (bgLum + 0.05)).toBeGreaterThanOrEqual(4.5);

    const lightTarget = renderTranslation(
      { ...makeParagraph(document.querySelector("#light-p")!), id: "light-p" },
      translationFragment("浅色卡片"),
      {
        mode: "dual",
        theme: "none",
        wrapperTag: "font",
        prefix: "smart",
        style: { color: "#1a2b3c" },
      },
    );
    expect(lightTarget.style.getPropertyValue("--imt-target-color")).toBe("#1a2b3c");

    // 3) Theme "none" stays strictly imt-theme-none across same-script and cross-script pairs (no implicit dimming).
    const latinTarget = renderTranslation(
      { ...makeParagraph(document.querySelector("#same-latin")!), id: "same-latin" },
      translationFragment("Hello"),
      {
        mode: "dual",
        theme: "none",
        wrapperTag: "font",
        prefix: "smart",
        sourceLang: "fr",
        lang: "en",
      },
    );
    expect(latinTarget.classList.contains("imt-theme-none")).toBe(true);
    expect(latinTarget.classList.contains("imt-theme-weakening")).toBe(false);

    const cjkTarget = renderTranslation(
      { ...makeParagraph(document.querySelector("#same-cjk")!), id: "same-cjk" },
      translationFragment("你好"),
      {
        mode: "dual",
        theme: "none",
        wrapperTag: "font",
        prefix: "smart",
        sourceLang: "ja",
        lang: "zh-CN",
      },
    );
    expect(cjkTarget.classList.contains("imt-theme-none")).toBe(true);
    expect(cjkTarget.classList.contains("imt-theme-weakening")).toBe(false);

    const crossTarget = renderTranslation(
      { ...makeParagraph(document.querySelector("#cross-script")!), id: "cross-script" },
      translationFragment("你好世界"),
      {
        mode: "dual",
        theme: "none",
        wrapperTag: "font",
        prefix: "smart",
        sourceLang: "en",
        lang: "zh-CN",
      },
    );
    expect(crossTarget.classList.contains("imt-theme-none")).toBe(true);
    expect(crossTarget.classList.contains("imt-theme-weakening")).toBe(false);
  });

  it("handles real-Chrome getComputedStyle traps, transparent OS dark mode white pages, and translation->dual clamp unlocking", () => {
    // 1) Computed gridTemplateRows / computed height (resolved by Chrome from auto/1fr) must NOT falsely trigger mixedMode.
    document.body.innerHTML =
      '<div id="auto-grid" style="display: grid"><p id="ag-p">Grid auto prose</p></div>' +
      '<div id="abs-unclipped" style="position: absolute"><p id="au-p">Unclipped overlay</p></div>' +
      '<div id="clamped-then-dual" style="max-height: 44px; overflow: hidden"><p id="cd-p">Starts in translation mode</p></div>' +
      '<div id="white-os-dark"><p id="wod-p" style="color: #222222">White page in OS dark mode</p></div>' +
      '<div id="true-dark-scheme"><p id="tds-p" style="color: #f0f0f0">Native dark color-scheme page</p></div>';

    const autoGrid = document.querySelector<HTMLElement>("#auto-grid")!;
    const absUnclipped = document.querySelector<HTMLElement>("#abs-unclipped")!;
    const clampedThenDual = document.querySelector<HTMLElement>("#clamped-then-dual")!;

    const origGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element) => {
      const base = origGetComputedStyle(el);
      if (el === autoGrid) {
        return new Proxy(base, {
          get(target, prop) {
            if (prop === "gridTemplateRows") return "24px 24px";
            if (prop === "height") return "48px";
            const val = Reflect.get(target, prop, target);
            return typeof val === "function" ? val.bind(target) : val;
          },
        });
      }
      if (el === absUnclipped) {
        return new Proxy(base, {
          get(target, prop) {
            if (prop === "position") return "absolute";
            if (prop === "height") return "40px";
            const val = Reflect.get(target, prop, target);
            return typeof val === "function" ? val.bind(target) : val;
          },
        });
      }
      return base;
    });

    const agP = document.querySelector("#ag-p")!;
    renderTranslation(
      { ...makeParagraph(agP), id: "ag-p" },
      translationFragment("自动网格正文"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    expect(agP.hasAttribute("data-imt-mixed-mode")).toBe(false);
    expect(agP.querySelector('[data-imt="target"]')?.textContent).toBe("自动网格正文");

    const auP = document.querySelector("#au-p")!;
    renderTranslation(
      { ...makeParagraph(auP), id: "au-p" },
      translationFragment("未裁剪浮层"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    expect(auP.hasAttribute("data-imt-mixed-mode")).toBe(false);
    expect(auP.querySelector('[data-imt="target"]')?.textContent).toBe("未裁剪浮层");

    // 2) Unlockable clamped card initially rendered in translation mode unlocks clamps when switched to dual.
    const cdP = document.querySelector("#cd-p")!;
    renderTranslation(
      { ...makeParagraph(cdP), id: "cd-p" },
      translationFragment("先仅译文后双语"),
      { mode: "translation", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    expect(clampedThenDual.hasAttribute("data-imt-clamp-unlocked")).toBe(false);
    setMode(document, "dual");
    expect(clampedThenDual.getAttribute("data-imt-clamp-unlocked")).toBe("true");
    expect(clampedThenDual.style.getPropertyValue("max-height")).toBe("none");
    expect(cdP.hasAttribute("data-imt-mixed-mode")).toBe(false);

    // 3) Transparent root with OS prefers-color-scheme: dark does NOT lighten dark user color on white pages,
    //    unless root color-scheme includes "dark" AND container text color is light.
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
    }) as unknown as typeof window.matchMedia;
    try {
      document.documentElement.style.colorScheme = "";
      const whiteTarget = renderTranslation(
        { ...makeParagraph(document.querySelector("#wod-p")!), id: "wod-p" },
        translationFragment("浅色页面译文"),
        {
          mode: "dual",
          theme: "none",
          wrapperTag: "font",
          prefix: "smart",
          style: { color: "#1a2b3c" },
        },
      );
      expect(whiteTarget.style.getPropertyValue("--imt-target-color")).toBe("#1a2b3c");

      document.documentElement.style.colorScheme = "dark";
      const nativeDarkTarget = renderTranslation(
        { ...makeParagraph(document.querySelector("#tds-p")!), id: "tds-p" },
        translationFragment("原生深色译文"),
        {
          mode: "dual",
          theme: "none",
          wrapperTag: "font",
          prefix: "smart",
          style: { color: "#1a2b3c" },
        },
      );
      expect(
        nativeDarkTarget.style.getPropertyValue("--imt-target-color").toLowerCase(),
      ).not.toBe("#1a2b3c");
    } finally {
      document.documentElement.style.colorScheme = "";
      window.matchMedia = origMatchMedia;
      vi.restoreAllMocks();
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
      "subtleUnderline",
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
    expect(css).not.toMatch(/\.imt-theme-underline\s*\{[^}]*text-decoration:\s*underline\s*!important/);
    expect(css).toMatch(/\.imt-theme-underline\s*\{[^}]*text-decoration-thickness:\s*1\.5px\s*!important/);
    expect(css).toContain(".imt-target-inner");
    expect(css).toContain(".imt-theme-marker > .imt-target-inner");
    expect(css).toContain(".imt-theme-highlight > .imt-target-inner");
    expect(css).toContain('.imt-target-inner[data-imt-multiline="true"]');
    expect(css).toContain("--imt-target-color");
    expect(css).toContain("--imt-target-font");
    expect(css).toContain("--imt-highlight-bg");
    expect(css).toContain("@media (prefers-color-scheme: dark)");
  });

  it("wraps and unwraps inline paint inner span for marker and highlight themes across live theme switches", () => {
    document.body.innerHTML = '<div data-testid="tweetText">Hello <a href="#x">world</a></div>';
    const container = document.querySelector('[data-testid="tweetText"]')!;
    const paragraph = makeParagraph(container);

    const frag = document.createDocumentFragment();
    frag.append("你好 ");
    const link = document.createElement("a");
    link.href = "#x";
    link.textContent = "世界";
    frag.append(link);

    const target = renderTranslation(paragraph, frag, {
      mode: "dual",
      theme: "marker",
      wrapperTag: "font",
      prefix: "block",
      preformatted: true,
    });

    const inner = target.querySelector(':scope > span.imt-target-inner[data-imt="inner"]');
    expect(inner).not.toBeNull();
    expect(target.childNodes).toHaveLength(1);
    expect(inner?.textContent).toBe("你好 世界");
    expect(inner?.querySelector("a")?.getAttribute("href")).toBe("#x");

    // Switching marker -> highlight keeps a single inner wrapper (idempotent, no double-wrapping).
    updateRenderedStyles(document, { theme: "highlight" });
    expect(target.classList.contains("imt-theme-highlight")).toBe(true);
    expect(target.querySelectorAll('span.imt-target-inner[data-imt="inner"]')).toHaveLength(1);
    expect(target.textContent).toBe("你好 世界");

    // Switching highlight -> solidBorder unwraps the inner span cleanly.
    updateRenderedStyles(document, { theme: "solidBorder" });
    expect(target.classList.contains("imt-theme-solidBorder")).toBe(true);
    expect(target.querySelector('span.imt-target-inner[data-imt="inner"]')).toBeNull();
    expect(target.textContent).toBe("你好 世界");
    expect(target.querySelector("a")?.getAttribute("href")).toBe("#x");

    // Switching solidBorder -> marker re-wraps cleanly.
    updateRenderedStyles(document, { theme: "marker" });
    expect(target.querySelectorAll('span.imt-target-inner[data-imt="inner"]')).toHaveLength(1);
    expect(target.querySelector("a")?.getAttribute("href")).toBe("#x");
    expect(target.querySelector('span[data-imt="inner"]')?.getAttribute("data-imt-multiline")).toBeNull();

    // Multi-line pre-wrap text sets data-imt-multiline="true" so blank lines have zero padding speck.
    const multiTarget = renderTranslation(
      makeParagraph(container),
      translationFragment("第一段\n\n第二段"),
      { mode: "dual", theme: "highlight", wrapperTag: "font", prefix: "block" },
    );
    expect(
      multiTarget.querySelector('span[data-imt="inner"]')?.getAttribute("data-imt-multiline"),
    ).toBe("true");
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

  it("sets data-imt-flex-gap only when flex/grid container has positive gap and keeps inline spacing readable", () => {
    document.body.innerHTML =
      '<div id="zero-gap" style="display:flex; white-space:nowrap"><span>Security alert</span></div>' +
      '<div id="with-gap" style="display:flex; gap:8px; white-space:nowrap"><svg></svg>Dashboard</div>' +
      '<div id="col-gap" style="display:flex; flex-direction:column; row-gap:6px"><svg></svg>Column item</div>';

    const zeroGap = document.querySelector<HTMLElement>("#zero-gap")!;
    const withGap = document.querySelector<HTMLElement>("#with-gap")!;
    const colGap = document.querySelector<HTMLElement>("#col-gap")!;

    const zeroTarget = renderTranslation(
      {
        id: "fg-zero",
        container: zeroGap,
        nodes: [zeroGap.firstChild!],
        text: "Security alert",
        placeholders: new Map(),
      },
      translationFragment("安全提醒"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    expect(zeroTarget.getAttribute("data-imt-flex-child")).toBe("true");
    expect(zeroTarget.hasAttribute("data-imt-flex-gap")).toBe(false);
    expect(zeroTarget.getAttribute("data-imt-inline")).toBe("true");

    const gapTarget = renderTranslation(
      {
        id: "fg-with",
        container: withGap,
        nodes: [withGap.childNodes[1]!],
        text: "Dashboard",
        placeholders: new Map(),
      },
      translationFragment("仪表盘"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    expect(gapTarget.getAttribute("data-imt-flex-child")).toBe("true");
    expect(gapTarget.getAttribute("data-imt-flex-gap")).toBe("true");

    const colTarget = renderTranslation(
      {
        id: "fg-col",
        container: colGap,
        nodes: [colGap.childNodes[1]!],
        text: "Column item",
        placeholders: new Map(),
      },
      translationFragment("列项"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    expect(colTarget.getAttribute("data-imt-flex-child")).toBe("true");
    expect(colTarget.getAttribute("data-imt-flex-gap")).toBe("true");

    const css = readFileSync("src/content/render/themes.css", "utf8");
    expect(css).toContain('.imt-target[data-imt-inline="true"]:where(');
    expect(css).toContain('[data-imt-flex-child="true"][data-imt-flex-gap="true"]');
  });

  it("does not ellipsis-unlock table cells or row-flex siblings while still unlocking standalone card headings", () => {
    document.body.innerHTML = `
      <table>
        <tr>
          <td id="cell" role="gridcell" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
            <div id="cell-inner" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Row cell text</div>
          </td>
        </tr>
      </table>
      <div id="row-flex" style="display:flex;flex-direction:row;align-items:center">
        <div id="row-subject" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Subject</div>
        <div id="row-snippet" style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Snippet text</div>
      </div>
      <div id="card" style="display:flex;flex-direction:column">
        <h3 id="card-title" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Standalone card heading</h3>
        <p>Card subtitle</p>
      </div>
    `;

    const cell = document.querySelector<HTMLElement>("#cell")!;
    const cellInner = document.querySelector<HTMLElement>("#cell-inner")!;
    const rowSnippet = document.querySelector<HTMLElement>("#row-snippet")!;
    const cardTitle = document.querySelector<HTMLElement>("#card-title")!;

    renderTranslation(
      { ...makeParagraph(cellInner), id: "ell-cell" },
      translationFragment("表格单元译文"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    expect(cell.hasAttribute("data-imt-clamp-unlocked")).toBe(false);
    expect(cellInner.hasAttribute("data-imt-clamp-unlocked")).toBe(false);
    expect(cellInner.style.whiteSpace).toBe("nowrap");

    renderTranslation(
      { ...makeParagraph(rowSnippet), id: "ell-row" },
      translationFragment("摘要译文"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    expect(rowSnippet.hasAttribute("data-imt-clamp-unlocked")).toBe(false);
    expect(rowSnippet.style.whiteSpace).toBe("nowrap");

    // Horizontally truncated table cell / row-flex item auto-downgrades to in-place translation
    // so the translation remains visible instead of being clipped off the right edge.
    const truncatedCell = document.createElement("div");
    truncatedCell.style.cssText =
      "display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100px";
    truncatedCell.textContent = "Very long fixed-width table column value";
    cell.append(truncatedCell);
    Object.defineProperty(truncatedCell, "scrollWidth", { configurable: true, value: 260 });
    Object.defineProperty(truncatedCell, "clientWidth", { configurable: true, value: 100 });
    renderTranslation(
      { ...makeParagraph(truncatedCell), id: "ell-cell-truncated" },
      translationFragment("固定列宽译文"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    expect(truncatedCell.getAttribute("data-imt-mixed-mode")).toBe("true");
    expect(truncatedCell.textContent).toBe("固定列宽译文");

    renderTranslation(
      { ...makeParagraph(cardTitle), id: "ell-card" },
      translationFragment("独立卡片标题"),
      { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
    );
    expect(cardTitle.getAttribute("data-imt-clamp-unlocked")).toBe("true");
    expect(cardTitle.style.whiteSpace).toBe("normal");
  });

  it("extracts and renders Gmail inbox rows as a single stacked bilingual block while excluding dates, senders, and badges", () => {
    const gmailRule = matchRule("https://mail.google.com/mail/u/0/#inbox");
    expect(gmailRule.extraInlineSelectors).toContain("tr.zA .y6");
    expect(gmailRule.translationOnlySelectors).toContain("[role='tab'] .aKz");
    expect(gmailRule.injectedCss?.join("\n")).toContain("tr.zA .xT:has(> [data-imt='target'])");
    expect(gmailRule.injectedCss?.join("\n")).toContain(".y6:not(.imt-source-hidden)");
    injectStyles(document, gmailRule.injectedCss ?? []);

    document.body.innerHTML = `
      <div role="tablist">
        <div role="tab">
          <div class="aKz">Updates</div>
          <div class="aDG">5 new</div>
          <div class="aKs">Apple - Last-minute gifts</div>
        </div>
      </div>
      <table>
        <tbody>
          <tr class="zA zE" role="row">
            <td class="yX xY" role="gridcell"><div class="yW"><span>Nous Research</span></div></td>
            <td class="xY a4W" role="gridcell">
              <div class="a4X" style="display:flex;align-items:center;overflow:hidden">
                <div class="xS" role="link" style="overflow:hidden;white-space:nowrap;text-overflow:ellipsis">
                  <div class="xT" style="display:flex;align-items:center;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">
                    <div class="yi"><div class="ar as">Inbox</div></div>
                    <div class="y6"><span class="bog"><span class="bqe">Hermes Agent just got its biggest usability overhaul ever</span></span></div>
                    <span class="y2"><span class="Zt"> - </span>The UI has been beautifully redesigned from the ground up</span>
                  </div>
                </div>
                <div class="aKS" role="button">Review Activity</div>
              </div>
            </td>
            <td class="xW xY" role="gridcell"><span><span>Dec 16</span></span></td>
          </tr>
        </tbody>
      </table>
    `;

    const paragraphs = extractParagraphs(document.body, gmailRule);
    const xT = document.querySelector<HTMLElement>("tr.zA .xT")!;
    Object.defineProperty(xT, "scrollWidth", { configurable: true, value: 900 });
    Object.defineProperty(xT, "clientWidth", { configurable: true, value: 480 });
    const tabTitle = document.querySelector<HTMLElement>("[role='tab'] .aKz")!;

    // Sender, date, label chip, CTA button, badge, and tab preview must all be excluded.
    const extractedTexts = paragraphs.map((p) => p.text);
    expect(extractedTexts.some((t) => t.includes("Nous Research"))).toBe(false);
    expect(extractedTexts.some((t) => t.includes("Dec 16"))).toBe(false);
    expect(extractedTexts.some((t) => t.includes("Inbox"))).toBe(false);
    expect(extractedTexts.some((t) => t.includes("Review Activity"))).toBe(false);
    expect(extractedTexts.some((t) => t.includes("5 new"))).toBe(false);
    expect(extractedTexts.some((t) => t.includes("Last-minute gifts"))).toBe(false);

    // Subject + snippet are unified into a single paragraph rooted at div.xT.
    const rowParagraph = paragraphs.find((p) => p.container === xT);
    expect(rowParagraph).toBeDefined();
    expect(rowParagraph!.text).toContain("Hermes Agent");
    expect(rowParagraph!.text).toContain("beautifully redesigned");

    const decoded = decodePlaceholders(
      rowParagraph!.text
        .replace(
          "Hermes Agent just got its biggest usability overhaul ever",
          "Hermes Agent 迎来迄今规模最大的易用性升级",
        )
        .replace(
          "The UI has been beautifully redesigned from the ground up",
          "界面经过全面重新设计",
        ),
      rowParagraph!.placeholders,
      { open: "{", close: "}" },
    );
    const rowTarget = renderTranslation(rowParagraph!, decoded, {
      mode: "dual",
      theme: "underline",
      wrapperTag: "font",
      prefix: "smart",
      translationOnlySelectors: gmailRule.translationOnlySelectors,
    });
    expect(rowTarget.parentElement).toBe(xT);
    expect(rowTarget.querySelector(".bog")).not.toBeNull();
    expect(rowTarget.querySelector(".y2")).not.toBeNull();
    expect(xT.hasAttribute("data-imt-mixed-mode")).toBe(false);
    expect(xT.hasAttribute("data-imt-clamp-unlocked")).toBe(false);
    expect(document.querySelector(".xS")?.hasAttribute("data-imt-clamp-unlocked")).toBe(false);
    expect(xT.style.whiteSpace).toBe("nowrap");

    // Switching to marker theme + translation-only mode hides source nodes without re-unlocking xT.
    updateRenderedStyles(document, { theme: "marker" });
    setMode(document, "translation");
    expect(xT.querySelector(".y6")?.classList.contains("imt-source-hidden")).toBe(true);
    expect(xT.querySelector(".y2")?.classList.contains("imt-source-hidden")).toBe(true);
    expect(xT.hasAttribute("data-imt-clamp-unlocked")).toBe(false);
    setMode(document, "dual");
    expect(xT.querySelector(".y6")?.classList.contains("imt-source-hidden")).toBe(false);
    expect(xT.hasAttribute("data-imt-clamp-unlocked")).toBe(false);

    // Category tab title auto-downgrades to in-place translation-only swap.
    const tabParagraph = paragraphs.find((p) => p.container === tabTitle);
    expect(tabParagraph).toBeDefined();
    renderTranslation(tabParagraph!, translationFragment("更新"), {
      mode: "dual",
      theme: "underline",
      wrapperTag: "font",
      prefix: "smart",
      translationOnlySelectors: gmailRule.translationOnlySelectors,
    });
    expect(tabTitle.textContent).toBe("更新");
    expect(tabTitle.getAttribute("data-imt-mixed-mode")).toBe("true");

    // Restoring removes injected row target and restores original tab label.
    removeAll(document);
    expect(xT.querySelector('[data-imt="target"]')).toBeNull();
    expect(tabTitle.textContent).toBe("Updates");
  });

  it("preserves translated text inside unlocked <code> and translate='no' spans in translation-only in-place mode while keeping excluded spans untouched", () => {
    // 1. Unlocked <code> via stayOriginalTagsRemove keeps translated inline text.
    document.body.innerHTML =
      '<p id="code-p">Press <code>Enter key</code> to continue.</p>' +
      '<p id="excl-p">Welcome to <span translate="no">Acme</span> cloud.</p>';

    const codeP = document.getElementById("code-p")!;
    const codeFrag = document.createDocumentFragment();
    codeFrag.append(document.createTextNode("Druecken "));
    const codeClone = document.createElement("code");
    codeClone.textContent = "Eingabetaste";
    codeFrag.append(codeClone);
    codeFrag.append(document.createTextNode(" weiter."));

    renderTranslation({ ...makeParagraph(codeP), id: "inplace-unlocked-code" }, codeFrag, {
      mode: "translation",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });
    expect(codeP.textContent).toBe("Druecken Eingabetaste weiter.");
    expect(codeP.querySelector("code")?.textContent).toBe("Eingabetaste");

    // 2. Excluded <span translate="no"> omitted from target stays untouched via fallback alignment.
    const exclP = document.getElementById("excl-p")!;
    const exclFrag = document.createDocumentFragment();
    exclFrag.append(document.createTextNode("欢迎来到 "), document.createTextNode(" 云。"));
    renderTranslation({ ...makeParagraph(exclP), id: "inplace-excluded-span" }, exclFrag, {
      mode: "translation",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });
    expect(exclP.querySelector('span[translate="no"]')?.textContent).toBe("Acme");
    expect(exclP.textContent).toContain("欢迎来到");
    expect(exclP.textContent).toContain("云。");

    // 3. Reordered protected <code> placeholders must NOT overwrite live <code> elements in place.
    const reorderP = document.createElement("p");
    reorderP.innerHTML =
      'Change <code data-copy="foo">foo</code> into <code data-copy="bar">bar</code>.';
    document.body.append(reorderP);
    const reorderExtracted = extractParagraphs(reorderP, matchRule("https://example.com/"));
    expect(reorderExtracted).toHaveLength(1);
    const reorderedFrag = decodePlaceholders(
      "Use {2} instead of {1}.",
      reorderExtracted[0]!.placeholders,
      { open: "{", close: "}" },
    );
    renderTranslation(reorderExtracted[0]!, reorderedFrag, {
      mode: "translation",
      theme: "none",
      wrapperTag: "font",
      prefix: "smart",
    });
    const visibleCodes = [...reorderP.querySelectorAll("code")].filter(
      (el) => !el.closest(".imt-source-hidden"),
    );
    expect(visibleCodes.map((el) => [el.getAttribute("data-copy"), el.textContent])).toEqual([
      ["bar", "bar"],
      ["foo", "foo"],
    ]);
  });
});
