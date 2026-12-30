import { afterEach, describe, expect, it, vi } from "vitest";

import { generalRule } from "../../src/background/rules/defaults";
import { detectPageLanguage } from "../../src/content/extract/language";
import {
  findMainContent,
  isShortChromeRegion,
  mainContentScore,
} from "../../src/content/extract/main-area";
import { decode } from "../../src/content/extract/placeholder";
import {
  extractParagraphs,
  isVisible,
} from "../../src/content/extract/scanner";

const prose =
  "This is the first comparison of the new graphics cards and their performance in the games we tested.";
const noise = "这些文字不应该影响页面语言的判断。".repeat(30);

// jsdom has no layout. Give only the marked elements a rendered box.
function renderBox(element: Element, visible = true) {
  element.checkVisibility = vi.fn(() => visible);
  return vi
    .spyOn(element, "getBoundingClientRect")
    .mockReturnValue(new DOMRect(0, 900, 602, 72));
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
  document.documentElement.lang = "";
});

describe("aria-hidden on rendered content", () => {
  it("extracts paragraphs, table cells and figure captions in reading order", () => {
    document.body.innerHTML = `<article>
      <p>Opening paragraph.</p>
      <p aria-hidden="true">${prose}</p>
      <div aria-hidden="true"><table><tbody><tr><td>Memory bandwidth</td></tr></tbody></table></div>
      <figure aria-hidden="true"><img src="photo.jpg"><figcaption>Test setup</figcaption></figure>
    </article>`;
    for (const el of document.querySelectorAll("[aria-hidden]")) renderBox(el);
    expect(
      extractParagraphs(document.body, generalRule).map((p) => p.text),
    ).toEqual(["Opening paragraph.", prose, "Memory bandwidth", "Test setup"]);
    expect(findMainContent(document)).toBe(document.querySelector("article"));
    expect(detectPageLanguage(document)).toBe("en");
  });

  it.each(["article", "main"])(
    "includes a rendered <%s> but ignores hidden and decorative noise",
    (tag) => {
      document.documentElement.lang = "zh";
      document.body.innerHTML = `
      <div aria-hidden="true"><article>${noise}</article></div>
      <${tag} id="story" aria-hidden="true">
        <span aria-hidden="true">${noise}</span><p>${prose}</p>
      </${tag}>`;
      const story = document.querySelector("#story")!;
      renderBox(story);
      renderBox(story.querySelector("span")!);
      expect(findMainContent(document)).toBe(story);
      expect(detectPageLanguage(document)).toBe("en");
      expect(
        extractParagraphs(document.body, generalRule).map((p) => p.text),
      ).toEqual([prose]);
    },
  );

  it("checks only the marked wrapper once per scan and preserves normal inline formatting", () => {
    document.body.innerHTML = `<div aria-hidden="true"><p>Hello <span>world</span></p></div>`;
    const rect = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 602, 72));
    const [paragraph] = extractParagraphs(document.body, generalRule);
    expect(paragraph?.text).toBe("Hello {1}world{/1}");
    expect(rect.mock.contexts).toEqual([document.querySelector("div")]);
    expect(isVisible(document.querySelector("span")!)).toBe(true);
  });

  it("does not read layout boxes for unmarked prose", () => {
    document.body.innerHTML = `<article><p>${prose}</p></article>`;
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect");
    extractParagraphs(document.body, generalRule);
    findMainContent(document);
    detectPageLanguage(document);
    expect(rect).not.toHaveBeenCalled();
  });

  it("scores ordinary paragraphs without computing every descendant's style", () => {
    document.body.innerHTML = `<article>${("<p>" + prose + "</p>").repeat(600)}</article>`;
    const style = vi.spyOn(window, "getComputedStyle");
    expect(findMainContent(document)).toBe(document.querySelector("article"));
    expect(style.mock.calls.length).toBeLessThan(10);
  });

  it("reserves reveal observers for real drawers even after hundreds of decorative nodes", () => {
    document.body.innerHTML = ` ${'<span aria-hidden="true">→</span>'.repeat(220)}
      <div class="badge" aria-hidden="true">Badge</div>
      <div id="drawer" aria-hidden="true"><p>${prose}</p></div>`;
    const watched: Element[] = [];
    extractParagraphs(document.body, generalRule, {
      onSkippedHidden: (el) => watched.push(el),
    });
    expect(watched.map((el) => el.id)).toEqual(["drawer"]);
  });

  it("reports only eligible hidden drawers when pruning short chrome", () => {
    document.body.innerHTML = `<aside>Menu
      <div class="notranslate"><div hidden>Excluded text</div></div>
      <div class="MathJax"><div hidden>Formula</div></div>
      <div class="katex-display" hidden>Math</div>
      <div class="icon" hidden>Icon</div>
      <div id="drawer" aria-hidden="true" style="display:none"><p>${prose}</p></div>
    </aside>`;
    const watched: Element[] = [];
    expect(
      extractParagraphs(document.body, generalRule, {
        shouldSkipSubtree: isShortChromeRegion,
        onSkippedHidden: (el) => watched.push(el),
      }),
    ).toEqual([]);
    expect(watched.map((el) => el.id)).toEqual(["drawer"]);
  });

  it.each([
    "dialog",
    "nav",
    "form",
    "span role='dialog'",
    "span role='navigation'",
    "span aria-modal='true'",
  ])(
    "watches an aria-hidden %s regardless of the content-box allowlist",
    (tag) => {
      document.body.innerHTML = `<${tag} aria-hidden="true">Waiting for reveal</${tag.split(" ")[0]}>`;
      const watched: Element[] = [];
      extractParagraphs(document.body, generalRule, {
        onSkippedHidden: (el) => watched.push(el),
      });
      expect(watched).toEqual([document.body.firstElementChild]);
    },
  );

  it("delegates grouped options to the visible select while respecting option exclusions", () => {
    document.body.innerHTML = `<select><optgroup label="Group">
     <option>Visible option</option><option hidden>Hidden</option>
     <option aria-hidden="true">Decorative</option><option class="sr-only">Screen reader</option>
     <option style="display:none">Suppressed</option></optgroup></select>`;
    for (const el of document.querySelectorAll("optgroup, option"))
      el.checkVisibility = () => false;
    const option = document.querySelector("option")!;
    expect(isVisible(option)).toBe(true);
    expect(
      extractParagraphs(document.body, generalRule).map((p) => p.text),
    ).toEqual(["Visible option"]);
    document.querySelector("select")!.hidden = true;
    expect(isVisible(option)).toBe(false);
  });

  it("uses computed display when a stylesheet overrides inline display:none", () => {
    document.body.innerHTML = `<article><p style="display:none">${prose}</p></article>`;
    const p = document.querySelector("p")!;
    const original = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation((el) =>
      el === p ? ({ display: "block" } as CSSStyleDeclaration) : original(el),
    );
    expect(isVisible(p)).toBe(true);
    expect(
      extractParagraphs(document.body, generalRule).map((p) => p.text),
    ).toEqual([prose]);
    expect(findMainContent(document)).toBe(document.querySelector("article"));
    expect(detectPageLanguage(document)).toBe("en");
  });

  it("protects stay-original descendants when scanning from inside a formula", () => {
    document.body.innerHTML = `<main aria-hidden="true"><div class="MathJax"><span>Updated formula text</span></div></main>`;
    renderBox(document.querySelector("main")!);
    const span = document.querySelector("span")!;
    expect(extractParagraphs(span, generalRule)).toEqual([]);
    expect(extractParagraphs(span.firstChild!, generalRule)).toEqual([]);
    expect(
      extractParagraphs(document.body, { ...generalRule, selectors: ["span"] }),
    ).toEqual([]);
  });

  it.each([
    "filter:opacity(0)",
    "filter:opacity(0%)",
    "color:rgba(10, 20, 30, 0)",
    "color:hsla(210, 50%, 50%, 0)",
    "color:rgb(10 20 30 / 0)",
    "color:hsl(0 0% 0% / 0)",
    "color:color(display-p3 1 0 0 / 0)",
    "color:oklch(50% 0.1 20 / 0)",
    "color:lab(50% 20 10 / 0%)",
    "-webkit-text-fill-color:transparent",
    "-webkit-text-fill-color:rgba(1,2,3,0)",
  ])("blocks %s only at ARIA boundaries", (css) => {
    document.body.innerHTML = `<article><p>${prose}</p></article>`;
    const p = document.querySelector("p")!;
    p.style.cssText = css;
    expect(isVisible(p)).toBe(true);
    const article = document.querySelector("article")!;
    article.setAttribute("aria-hidden", "true");
    renderBox(article);
    expect(isVisible(p)).toBe(false);
    expect(findMainContent(document)).toBeNull();
    expect(detectPageLanguage(document)).toBe("auto");
  });

  it.each([
    "clip-path:inset(0 100% 0 0)",
    "clip-path:inset(100% 0 0 0)",
    "clip-path:inset(40% 0 60% 0)",
    "overflow:hidden;height:0",
    "overflow-y:clip;max-height:0",
    "overflow-x:hidden;width:0",
    "overflow:clip;max-width:0",
  ])("excludes fully clipped ancestors: %s", (css) => {
    document.body.innerHTML = `<div style="${css}"><p aria-hidden="true">${prose}</p></div>`;
    const p = document.querySelector("p")!;
    renderBox(p);
    expect(isVisible(p)).toBe(false);
    expect(extractParagraphs(document.body, generalRule)).toEqual([]);
    expect(findMainContent(document)).toBeNull();
  });

  it("rechecks a collapsed clipping box inside a rendered ARIA wrapper", () => {
    document.body.innerHTML = `<main aria-hidden="true"><div style="overflow:hidden"><p>${prose}</p></div></main>`;
    renderBox(document.querySelector("main")!);
    const box = document.querySelector("div")!;
    const watched: Element[] = [];
    expect(
      extractParagraphs(document.body, generalRule, {
        onSkippedHidden: (el) => watched.push(el),
      }),
    ).toEqual([]);
    expect(watched).toEqual([box]);
    renderBox(box);
    expect(
      extractParagraphs(document.body, generalRule).map((p) => p.text),
    ).toEqual([prose]);
  });

  it("counts rendered prose when deciding whether an aside is short chrome", () => {
    document.body.innerHTML = `<aside><p aria-hidden="true">${prose}</p></aside>`;
    const aside = document.querySelector("aside")!;
    expect(isShortChromeRegion(aside)).toBe(true);
    renderBox(aside.querySelector("p")!);
    expect(isShortChromeRegion(aside)).toBe(false);
  });

  it("watches zero-box drawers and respects a negative checkVisibility even with a box", () => {
    document.body.innerHTML = `<div aria-hidden="true"><p>${prose}</p></div>
      <div aria-hidden="true"><p>${prose}</p></div>`;
    const drawers = Array.from(document.querySelectorAll("div"));
    drawers[0]!.checkVisibility = () => true;
    renderBox(drawers[1]!, false);
    const skipped: Element[] = [];
    expect(
      extractParagraphs(document.body, generalRule, {
        onSkippedHidden: (el) => skipped.push(el),
      }),
    ).toEqual([]);
    expect(skipped).toEqual(drawers);
    expect(findMainContent(document)).toBeNull();
    expect(detectPageLanguage(document)).toBe("auto");
  });

  it.each([
    '<div class="mask"><article aria-hidden="true"><p>TEXT</p></article></div>',
    '<article aria-hidden="true"><p class="mask">TEXT</p></article>',
  ])("respects stylesheet blur across the ARIA boundary: %s", (html) => {
    document.body.innerHTML = `<style>.mask { filter: blur(5px) }</style>${html.replace("TEXT", prose)}`;
    renderBox(document.querySelector("article")!);
    const p = document.querySelector("p")!;
    expect(extractParagraphs(p, generalRule)).toEqual([]);
    expect(extractParagraphs(p.firstChild!, generalRule)).toEqual([]);
    expect(findMainContent(document)).toBeNull();
    expect(detectPageLanguage(document)).toBe("auto");
  });

  it.each([
    "hidden",
    'class="sr-only"',
    'class="visually-hidden"',
    'class="visuallyhidden"',
    'class="screen-reader-text"',
    'style="display:none"',
    'style="visibility:hidden"',
    'style="visibility:collapse"',
    'style="opacity:0"',
    'style="content-visibility:hidden"',
    'style="clip:rect(0px, 0px, 0px, 0px)"',
    'style="clip-path:inset(50%)"',
    'style="clip-path:inset(100%)"',
    'style="width:1px;height:1px;overflow:hidden"',
    'style="filter:blur(5px)"',
    'style="color:transparent;text-shadow:0 0 5px black"',
    'style="position:absolute"',
    'style="position:fixed"',
  ])("does not admit hidden or obscured boxes: %s", (attrs) => {
    document.body.innerHTML = `<article><p aria-hidden="true" ${attrs}>${prose}</p></article>`;
    const p = document.querySelector("p")!;
    renderBox(p);
    expect(isVisible(p)).toBe(false);
    expect(extractParagraphs(document.body, generalRule)).toEqual([]);
    expect(mainContentScore(document.querySelector("article")!)).toBe(0);
    expect(detectPageLanguage(document)).toBe("auto");
  });

  it("skips icons, badges, overlays and math mirrors even inside rich wrappers", () => {
    document.body.innerHTML = `<p>Read <strong>more<span class="material-icons" aria-hidden="true">settings</span><i aria-hidden="true">arrow_forward</i><span aria-hidden="true">→</span><span style="position:absolute" aria-hidden="true">Hidden</span><a aria-hidden="true">#</a><span aria-hidden="true" style="display:inline-block">New</span></strong> today.</p>
      <div class="katex-html" aria-hidden="true">${noise}</div>
      <div class="MathJax" aria-hidden="true">${noise}</div>
      <p>Formula: <span class="katex"><span class="katex-html" aria-hidden="true">x + y</span></span></p>`;
    for (const el of document.querySelectorAll("[aria-hidden]")) renderBox(el);
    const paragraphs = extractParagraphs(document.body, generalRule);
    expect(paragraphs.map((p) => p.text)).toEqual([
      "Read {1}more{/1} today.",
      "Formula: {1}",
    ]);
    const formula = paragraphs[1]!;
    const decoded = decode(formula.text, formula.placeholders, {
      open: "{",
      close: "}",
    });
    expect(decoded.querySelector(".katex-html")?.textContent).toBe("x + y");
    expect(findMainContent(document)).toBeNull();
    expect(detectPageLanguage(document)).toBe("auto");
  });
});
