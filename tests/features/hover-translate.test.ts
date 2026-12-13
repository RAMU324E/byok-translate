import { afterEach, describe, expect, it, vi } from "vitest";

import { installDirectHoverTranslation } from "../../src/content/controller/hover-directly";
import type { FeatureContext } from "../../src/content/features/context";
import { init } from "../../src/content/features/hover-translate";
import {
  markTranslated,
  removeAll,
  renderTranslation,
} from "../../src/content/render/inject";

afterEach(() => {
  vi.useRealTimers();
  removeAll(document);
  document.body.replaceChildren();
  Reflect.deleteProperty(document, "caretPositionFromPoint");
  Reflect.deleteProperty(document, "caretRangeFromPoint");
  Reflect.deleteProperty(document, "elementFromPoint");
  Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
  vi.restoreAllMocks();
});

describe("hover translation", () => {
  it("chooses the nearest configured block and translates it once", () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      "<div><p id='paragraph'><span id='word'>Text</span></p></div>";
    const paragraph = document.querySelector("#paragraph")!;
    const word = document.querySelector("#word")!;
    const translateParagraph = vi.fn().mockResolvedValue(undefined);
    const ctx: FeatureContext = {
      config: {
        hover: { enabled: true, holdKey: "Alt" },
      } as FeatureContext["config"],
      rule: { matches: ["<all_urls>"], allBlockTags: ["DIV", "P"] },
      translateText: vi.fn(),
      translateParagraph,
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(),
    };
    const dispose = init(ctx);

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Alt", altKey: true }),
    );
    word.dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, altKey: true }),
    );
    vi.advanceTimersByTime(200);
    word.dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, altKey: true }),
    );
    vi.advanceTimersByTime(200);

    expect(translateParagraph).toHaveBeenCalledTimes(1);
    expect(translateParagraph).toHaveBeenCalledWith(paragraph);
    dispose();
  });

  it("retries rejected blocks and clears translated cache when page restores to original", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<p id='paragraph'><span id='word'>Text</span></p>";
    const word = document.querySelector("#word")!;
    const translateParagraph = vi
      .fn()
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined);
    const ctx: FeatureContext = {
      config: {
        hover: { enabled: true, holdKey: "Alt" },
      } as FeatureContext["config"],
      rule: { matches: ["<all_urls>"], allBlockTags: ["P"] },
      translateText: vi.fn(),
      translateParagraph,
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(() => false),
    };
    const dispose = init(ctx);

    // 1st hover fails -> should NOT be permanently marked translated
    word.dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, altKey: true }),
    );
    await vi.advanceTimersByTimeAsync(200);
    expect(translateParagraph).toHaveBeenCalledTimes(1);

    // 2nd hover retries and succeeds
    word.dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, altKey: true }),
    );
    await vi.advanceTimersByTimeAsync(200);
    expect(translateParagraph).toHaveBeenCalledTimes(2);

    // 3rd hover is deduplicated
    word.dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, altKey: true }),
    );
    await vi.advanceTimersByTimeAsync(200);
    expect(translateParagraph).toHaveBeenCalledTimes(2);

    // Page restored to original -> translated cache resets, 4th hover translates again
    window.dispatchEvent(
      new CustomEvent("imt:page-state-changed", { detail: { active: false } }),
    );
    word.dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, altKey: true }),
    );
    await vi.advanceTimersByTimeAsync(200);
    expect(translateParagraph).toHaveBeenCalledTimes(3);

    dispose();
  });

  it("uses caret text bounding rect to ignore empty container padding and pierces open ShadowRoots", async () => {
    vi.useFakeTimers();
    const host = document.createElement("div");
    document.body.append(host);
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = "<p id='shadow-p'>Shadow text</p>";
    const shadowP = shadow.querySelector("#shadow-p")!;
    const textNode = shadowP.firstChild as Text;

    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: vi.fn(() => host),
    });
    Object.defineProperty(shadow, "elementFromPoint", {
      configurable: true,
      value: vi.fn(() => shadowP),
    });
    Object.defineProperty(document, "caretPositionFromPoint", {
      configurable: true,
      value: vi.fn(() => ({ offsetNode: textNode, offset: 0 })),
    });
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: vi.fn(() => ({
        left: 10,
        right: 80,
        top: 10,
        bottom: 30,
        width: 70,
        height: 20,
        x: 10,
        y: 10,
        toJSON: () => ({}),
      })),
    });

    const translateParagraph = vi.fn().mockResolvedValue(undefined);
    const dispose = init({
      config: { hover: { enabled: true, holdKey: "Alt" } } as FeatureContext["config"],
      rule: { matches: ["<all_urls>"], allBlockTags: ["P"] },
      translateText: vi.fn(),
      translateParagraph,
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(() => false),
    });

    // Pointer in empty padding (x=250 far outside text rect [10..80]) must NOT trigger.
    document.dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, altKey: true, clientX: 250, clientY: 20 }),
    );
    await vi.advanceTimersByTimeAsync(200);
    expect(translateParagraph).not.toHaveBeenCalled();

    // Pointer directly over text rect (x=40, y=20) inside ShadowRoot triggers translation.
    document.dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, altKey: true, clientX: 40, clientY: 20 }),
    );
    await vi.advanceTimersByTimeAsync(200);
    expect(translateParagraph).toHaveBeenCalledTimes(1);
    expect(translateParagraph).toHaveBeenCalledWith(shadowP);

    dispose();
  });

  it("supports second-hover / hotkey toggle-restore back to original and re-translating on next hover", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<p id='p1'>Hello hover</p>";
    const p1 = document.querySelector("#p1")!;

    const translateParagraph = vi.fn(async (el: Element) => {
      const frag = document.createDocumentFragment();
      frag.append("你好悬停");
      markTranslated(el, "hover-p1");
      renderTranslation(
        {
          id: "hover-p1",
          container: el,
          nodes: [...el.childNodes],
          text: el.textContent ?? "",
          placeholders: new Map(),
        },
        frag,
        { mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart" },
      );
    });

    const dispose = init({
      config: { hover: { enabled: true, holdKey: "Alt" } } as FeatureContext["config"],
      rule: { matches: ["<all_urls>"], allBlockTags: ["P"] },
      translateText: vi.fn(),
      translateParagraph,
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(() => false),
    });

    // 1st hover translates p1.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", altKey: true }));
    p1.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, altKey: true }));
    await vi.advanceTimersByTimeAsync(200);
    expect(translateParagraph).toHaveBeenCalledTimes(1);
    expect(p1.querySelector('[data-imt="target"]')?.textContent).toBe("你好悬停");

    // Release Alt and press Alt again -> 2nd hover restores p1 cleanly back to original!
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt" }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", altKey: true }));
    p1.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, altKey: true }));
    await vi.advanceTimersByTimeAsync(200);
    expect(p1.querySelector('[data-imt="target"]')).toBeNull();
    expect(p1.hasAttribute("data-imt-id")).toBe(false);
    expect(p1.textContent).toBe("Hello hover");

    // Release Alt and hover again -> 3rd hover re-translates p1!
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt" }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", altKey: true }));
    p1.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, altKey: true }));
    await vi.advanceTimersByTimeAsync(200);
    expect(translateParagraph).toHaveBeenCalledTimes(2);
    expect(p1.querySelector('[data-imt="target"]')?.textContent).toBe("你好悬停");

    dispose();
  });

  it("resets installDirectHoverTranslation tracking when page restores or data-imt-id is removed", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<p id='direct-p'>Direct hover text</p>";
    const p = document.querySelector("#direct-p")!;
    const translate = vi.fn(async (el: Element) => {
      el.setAttribute("data-imt-id", "direct-1");
    });

    const dispose = installDirectHoverTranslation(translate, ["P"]);

    // 1st hover translates and sets data-imt-id.
    p.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(200);
    expect(translate).toHaveBeenCalledTimes(1);

    // 2nd hover while translated is skipped.
    p.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(200);
    expect(translate).toHaveBeenCalledTimes(1);

    // Individual restoration (data-imt-id removed) allows re-translating immediately.
    p.removeAttribute("data-imt-id");
    p.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(200);
    expect(translate).toHaveBeenCalledTimes(2);

    // Page-wide restoration via imt:page-state-changed also clears state cleanly.
    p.removeAttribute("data-imt-id");
    window.dispatchEvent(
      new CustomEvent("imt:page-state-changed", { detail: { active: false } }),
    );
    p.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(200);
    expect(translate).toHaveBeenCalledTimes(3);

    dispose();
  });

  it("scans to nearest non-whitespace character in isPointOverText and does not mark untranslated blocks as translated", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<p id='ws-p'>   Hello</p>";
    const p = document.querySelector("#ws-p")!;
    const textNode = p.firstChild as Text;

    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: vi.fn(() => p),
    });
    // Caret lands on leading whitespace offset 0; nearest non-whitespace char is index 3 ('H').
    Object.defineProperty(document, "caretPositionFromPoint", {
      configurable: true,
      value: vi.fn(() => ({ offsetNode: textNode, offset: 0 })),
    });
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: vi.fn(function (this: Range) {
        if (this.startOffset < 3) {
          return {
            left: 0,
            right: 0,
            top: 0,
            bottom: 0,
            width: 0,
            height: 0,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          };
        }
        return {
          left: 20,
          right: 60,
          top: 10,
          bottom: 28,
          width: 40,
          height: 18,
          x: 20,
          y: 10,
          toJSON: () => ({}),
        };
      }),
    });

    // translateParagraph resolves WITHOUT rendering translation DOM (e.g. skipped block).
    const translateParagraph = vi.fn().mockResolvedValue(undefined);
    const dispose = init({
      config: { hover: { enabled: true, holdKey: "Alt" } } as FeatureContext["config"],
      rule: { matches: ["<all_urls>"], allBlockTags: ["P"] },
      translateText: vi.fn(),
      translateParagraph,
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(() => false),
    });

    // Pointer at (25, 18) matches nearest non-whitespace character rect -> triggers!
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", altKey: true }));
    p.dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, altKey: true, clientX: 25, clientY: 18 }),
    );
    await vi.advanceTimersByTimeAsync(200);
    expect(translateParagraph).toHaveBeenCalledTimes(1);

    // Since no translation DOM was rendered, releasing & re-pressing Alt does NOT mistakenly treat it as translated;
    // instead it attempts translateParagraph again cleanly.
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt" }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", altKey: true }));
    p.dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, altKey: true, clientX: 25, clientY: 18 }),
    );
    await vi.advanceTimersByTimeAsync(200);
    expect(translateParagraph).toHaveBeenCalledTimes(2);

    dispose();
  });

  it("detects ShadowRoot [data-imt='target'] markers in installDirectHoverTranslation", async () => {
    vi.useFakeTimers();
    const host = document.createElement("div");
    document.body.append(host);
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = '<span>Shadow content</span><font data-imt="target">译文</font>';

    const translate = vi.fn().mockResolvedValue(undefined);
    const dispose = installDirectHoverTranslation(translate, ["DIV"]);

    host.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(200);
    expect(translate).not.toHaveBeenCalled();

    dispose();
  });
});
