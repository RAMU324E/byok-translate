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
  Reflect.deleteProperty(Range.prototype, "getClientRects");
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

  it("translates immediately on clean Ctrl tap after pointing at a paragraph and restores on second tap", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<p id='tap-p'>Point first then tap Ctrl</p>";
    const p = document.querySelector("#tap-p")!;

    const translateParagraph = vi.fn(async (el: Element) => {
      const frag = document.createDocumentFragment();
      frag.append("先指后按立即翻译");
      markTranslated(el, "tap-p-1");
      renderTranslation(
        {
          id: "tap-p-1",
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
      config: { hover: { enabled: true, holdKey: "Ctrl" } } as FeatureContext["config"],
      rule: { matches: ["<all_urls>"], allBlockTags: ["P"] },
      translateText: vi.fn(),
      translateParagraph,
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(() => false),
    });

    // Move mouse over paragraph WITHOUT holding Ctrl.
    p.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 30, clientY: 20 }));

    // Quick clean tap (< 200ms): triggers immediately on keyup without waiting for 200ms.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }));
    await vi.advanceTimersByTimeAsync(40);
    expect(translateParagraph).not.toHaveBeenCalled();

    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    await Promise.resolve();
    expect(translateParagraph).toHaveBeenCalledTimes(1);
    expect(translateParagraph).toHaveBeenCalledWith(p);
    expect(p.querySelector('[data-imt="target"]')?.textContent).toBe("先指后按立即翻译");

    // Advancing past 200ms does NOT fire a stale pending timer or toggle-restore.
    await vi.advanceTimersByTimeAsync(300);
    expect(translateParagraph).toHaveBeenCalledTimes(1);
    expect(p.querySelector('[data-imt="target"]')?.textContent).toBe("先指后按立即翻译");

    // Second clean Ctrl tap on the same translated paragraph restores original immediately.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }));
    await vi.advanceTimersByTimeAsync(30);
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    expect(p.querySelector('[data-imt="target"]')).toBeNull();
    expect(p.hasAttribute("data-imt-id")).toBe(false);
    expect(p.textContent).toBe("Point first then tap Ctrl");

    dispose();
  });

  it("never triggers hover translation on Ctrl+C, Ctrl+Click, Ctrl+Wheel, or Shift+Ctrl combos", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<p id='combo-p'>Shortcut safety test</p>";
    const p = document.querySelector("#combo-p")!;
    const translateParagraph = vi.fn().mockResolvedValue(undefined);

    const dispose = init({
      config: { hover: { enabled: true, holdKey: "Ctrl" } } as FeatureContext["config"],
      rule: { matches: ["<all_urls>"], allBlockTags: ["P"] },
      translateText: vi.fn(),
      translateParagraph,
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(() => false),
    });

    p.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 40, clientY: 20 }));

    // Ctrl+C must not trigger on keyup or even if Ctrl stays held >= 200ms after pressing C.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }));
    await vi.advanceTimersByTimeAsync(50);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "c", ctrlKey: true }));
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "c", ctrlKey: true }));
    await vi.advanceTimersByTimeAsync(250);
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    expect(translateParagraph).not.toHaveBeenCalled();

    // Ctrl+Click (mousedown while Ctrl held) must not trigger.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }));
    await vi.advanceTimersByTimeAsync(50);
    p.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, ctrlKey: true }));
    await vi.advanceTimersByTimeAsync(250);
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    expect(translateParagraph).not.toHaveBeenCalled();

    // Ctrl+Wheel (page zoom) must not trigger.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }));
    p.dispatchEvent(new WheelEvent("wheel", { bubbles: true, ctrlKey: true, deltaY: -100 }));
    await vi.advanceTimersByTimeAsync(250);
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    expect(translateParagraph).not.toHaveBeenCalled();

    // Shift+Ctrl must not trigger.
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Control", ctrlKey: true, shiftKey: true }),
    );
    await vi.advanceTimersByTimeAsync(250);
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Control", shiftKey: true }));
    expect(translateParagraph).not.toHaveBeenCalled();

    dispose();
  });

  it("translates stationary 200ms Ctrl hold without mousemove and does not double-toggle on keyup", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<p id='hold-p'>Stationary hold test</p>";
    const p = document.querySelector("#hold-p")!;

    const translateParagraph = vi.fn(async (el: Element) => {
      const frag = document.createDocumentFragment();
      frag.append("静止长按翻译");
      markTranslated(el, "hold-p-1");
      renderTranslation(
        {
          id: "hold-p-1",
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
      config: { hover: { enabled: true, holdKey: "Ctrl" } } as FeatureContext["config"],
      rule: { matches: ["<all_urls>"], allBlockTags: ["P"] },
      translateText: vi.fn(),
      translateParagraph,
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(() => false),
    });

    // Point at paragraph first, then hold Ctrl stationary for >= 200ms (with key repeat).
    p.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 30, clientY: 20 }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }));
    await vi.advanceTimersByTimeAsync(200);

    expect(translateParagraph).toHaveBeenCalledTimes(1);
    expect(p.querySelector('[data-imt="target"]')?.textContent).toBe("静止长按翻译");

    // Repeated keydown while still held + subsequent keyup must NOT restore/double-toggle.
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Control", ctrlKey: true, repeat: true }),
    );
    await vi.advanceTimersByTimeAsync(200);
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    expect(translateParagraph).toHaveBeenCalledTimes(1);
    expect(p.querySelector('[data-imt="target"]')?.textContent).toBe("静止长按翻译");

    dispose();
  });

  it("translates each paragraph when holding Ctrl and sweeping across multiple paragraphs", async () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      "<p id='p1'>First paragraph</p><p id='p2'>Second paragraph</p><p id='p3'>Third paragraph</p>";
    const p1 = document.querySelector("#p1")!;
    const p2 = document.querySelector("#p2")!;
    const p3 = document.querySelector("#p3")!;

    const translateParagraph = vi.fn(async (el: Element) => {
      const frag = document.createDocumentFragment();
      frag.append(`译:${el.id}`);
      markTranslated(el, `sweep-${el.id}`);
      renderTranslation(
        {
          id: `sweep-${el.id}`,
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
      config: { hover: { enabled: true, holdKey: "Ctrl" } } as FeatureContext["config"],
      rule: { matches: ["<all_urls>"], allBlockTags: ["P"] },
      translateText: vi.fn(),
      translateParagraph,
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(() => false),
    });

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }));

    p1.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, ctrlKey: true }));
    await vi.advanceTimersByTimeAsync(200);
    expect(translateParagraph).toHaveBeenNthCalledWith(1, p1);

    p2.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, ctrlKey: true }));
    await vi.advanceTimersByTimeAsync(200);
    expect(translateParagraph).toHaveBeenNthCalledWith(2, p2);

    p3.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, ctrlKey: true }));
    await vi.advanceTimersByTimeAsync(200);
    expect(translateParagraph).toHaveBeenNthCalledWith(3, p3);

    // Releasing Ctrl at the end of the sweep must NOT restore p3.
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    expect(p3.querySelector('[data-imt="target"]')?.textContent).toBe("译:p3");
    expect(translateParagraph).toHaveBeenCalledTimes(3);

    dispose();
  });

  it("handles line-height gaps and Element caret nodes while blocking blank margins, BODY, editable elements, and empty blockTags fallback", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = [
      "<div id='wrapper'><p id='gap-p'>Line height gap text</p></div>",
      "<input id='edit-input' value='hello' />",
      "<textarea id='edit-ta'>world</textarea>",
      "<div id='edit-ce' contenteditable='true'><p id='ce-p'>Editable paragraph</p></div>",
    ].join("");
    const wrapper = document.querySelector("#wrapper")!;
    const gapP = document.querySelector("#gap-p")!;
    const editInput = document.querySelector("#edit-input")!;
    const editTa = document.querySelector("#edit-ta")!;
    const ceP = document.querySelector("#ce-p")!;

    let currentElement: Element = gapP;
    let currentCaretNode: Node = gapP;

    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: vi.fn(() => currentElement),
    });
    Object.defineProperty(document, "caretPositionFromPoint", {
      configurable: true,
      value: vi.fn(() => ({ offsetNode: currentCaretNode, offset: 0 })),
    });
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: vi.fn(() => ({
        left: 20,
        right: 160,
        top: 10,
        bottom: 28,
        width: 140,
        height: 18,
        x: 20,
        y: 10,
        toJSON: () => ({}),
      })),
    });

    const translateParagraph = vi.fn().mockResolvedValue(undefined);
    // Intentionally pass empty allBlockTags to verify fallback default block tags work!
    const dispose = init({
      config: { hover: { enabled: true, holdKey: "Ctrl" } } as FeatureContext["config"],
      rule: { matches: ["<all_urls>"], allBlockTags: [] },
      translateText: vi.fn(),
      translateParagraph,
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(() => false),
    });

    const tapAt = (el: Element, caretNode: Node, x: number, y: number): void => {
      currentElement = el;
      currentCaretNode = caretNode;
      el.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: x, clientY: y }));
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }));
      document.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    };

    // 1. Caret returns Element (<p>) in line-height gap 12px below text bottom (28 + 12 = 40 <= 28 + 16): triggers!
    tapAt(gapP, gapP, 60, 40);
    await Promise.resolve();
    expect(translateParagraph).toHaveBeenCalledTimes(1);
    expect(translateParagraph).toHaveBeenLastCalledWith(gapP);

    // 1b. Caret returns TEXT_NODE in line-height gap 12px below text bottom (previously failed 6px tolerance): triggers!
    tapAt(gapP, gapP.firstChild as Text, 60, 40);
    await Promise.resolve();
    expect(translateParagraph).toHaveBeenCalledTimes(2);
    expect(translateParagraph).toHaveBeenLastCalledWith(gapP);

    // 2. Blank wrapper margin (<div> without direct text nodes): blocked!
    tapAt(wrapper, wrapper, 60, 40);
    expect(translateParagraph).toHaveBeenCalledTimes(2);

    // 3. Far blank area below <p> (y=120 far outside text rect bottom 28): blocked by isPointOverText!
    tapAt(gapP, gapP, 60, 120);
    expect(translateParagraph).toHaveBeenCalledTimes(2);

    // 4. BODY element (even if pointed directly): blocked!
    tapAt(document.body, document.body, 60, 20);
    expect(translateParagraph).toHaveBeenCalledTimes(2);

    // 5. Editable elements (<input>, <textarea>, contenteditable descendant): blocked!
    tapAt(editInput, editInput, 60, 20);
    tapAt(editTa, editTa, 60, 20);
    tapAt(ceP, ceP, 60, 20);
    expect(translateParagraph).toHaveBeenCalledTimes(2);

    dispose();
  });

  it("keeps comboCancelled latched across Shift+Ctrl mousemove and Shift release, and blocks Ctrl+Click/Ctrl+Wheel when held is false", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<p id='p1'>Combo edge cases</p>";
    const p1 = document.querySelector("#p1")!;
    const translateParagraph = vi.fn().mockResolvedValue(undefined);

    const dispose = init({
      config: { hover: { enabled: true, holdKey: "Ctrl" } } as FeatureContext["config"],
      rule: { matches: ["<all_urls>"], allBlockTags: ["P"] },
      translateText: vi.fn(),
      translateParagraph,
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(() => false),
    });

    p1.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 20, clientY: 20 }));

    // P1 #1: Shift+Ctrl -> mousemove with both modifiers -> release Shift -> mousemove with Ctrl still held -> release Ctrl.
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Control", ctrlKey: true, shiftKey: true }),
    );
    p1.dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, ctrlKey: true, shiftKey: true }),
    );
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", ctrlKey: true }));
    p1.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, ctrlKey: true }));
    await vi.advanceTimersByTimeAsync(250);
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    expect(translateParagraph).not.toHaveBeenCalled();

    // P1 #3a: Ctrl+Wheel when held === false (Ctrl held from outside window) blocks subsequent Ctrl+mousemove until Ctrl released.
    p1.dispatchEvent(new WheelEvent("wheel", { bubbles: true, ctrlKey: true, deltaY: -120 }));
    p1.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, ctrlKey: true }));
    await vi.advanceTimersByTimeAsync(250);
    expect(translateParagraph).not.toHaveBeenCalled();

    // Release Ctrl (observed via mousemove without ctrlKey) resets comboCancelled.
    p1.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, ctrlKey: false }));

    // P1 #3b: Ctrl+Click (mousedown with ctrlKey: true) when held === false also blocks subsequent Ctrl+mousemove.
    p1.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, ctrlKey: true }));
    p1.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, ctrlKey: true }));
    await vi.advanceTimersByTimeAsync(250);
    expect(translateParagraph).not.toHaveBeenCalled();

    // Clean Ctrl tap after releasing Ctrl works normally.
    p1.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, ctrlKey: false }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }));
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    expect(translateParagraph).toHaveBeenCalledTimes(1);

    dispose();
  });

  it("self-heals stuck held state after a swallowed keyup on next mousemove or non-hold keydown", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<p id='p1'>First</p><p id='p2'>Second</p>";
    const p1 = document.querySelector("#p1")!;
    const p2 = document.querySelector("#p2")!;
    const translateParagraph = vi.fn().mockResolvedValue(undefined);

    const dispose = init({
      config: { hover: { enabled: true, holdKey: "Ctrl" } } as FeatureContext["config"],
      rule: { matches: ["<all_urls>"], allBlockTags: ["P"] },
      translateText: vi.fn(),
      translateParagraph,
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(() => false),
    });

    // Case A: keydown(Control) without matching keyup, then plain mousemove with ctrlKey: false.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }));
    p1.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, ctrlKey: false }));
    await vi.advanceTimersByTimeAsync(250);
    expect(translateParagraph).not.toHaveBeenCalled();

    // Clean Ctrl tap right after self-heal works immediately on first press.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }));
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    await Promise.resolve();
    expect(translateParagraph).toHaveBeenCalledTimes(1);
    expect(translateParagraph).toHaveBeenLastCalledWith(p1);

    // Case B: keydown(Control) without matching keyup, then regular keydown('a', ctrlKey: false) self-heals held.
    p2.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, ctrlKey: false }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", ctrlKey: false }));
    await vi.advanceTimersByTimeAsync(250);
    expect(translateParagraph).toHaveBeenCalledTimes(1);

    // Clean Ctrl tap on p2 immediately succeeds after keydown self-heal.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }));
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    await Promise.resolve();
    expect(translateParagraph).toHaveBeenCalledTimes(2);
    expect(translateParagraph).toHaveBeenLastCalledWith(p2);

    dispose();
  });

  it("cancels hover translation on Alt+Tab (blur / visibilitychange), Shift+A, and detached elements during debounce", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<p id='p1'>Blur and Shift test</p>";
    const p1 = document.querySelector("#p1")!;
    const translateParagraph = vi.fn().mockResolvedValue(undefined);

    // 1. Alt+Tab via blur and visibilitychange(hidden) must cancel both tap and stationary hold.
    const disposeAlt = init({
      config: { hover: { enabled: true, holdKey: "Alt" } } as FeatureContext["config"],
      rule: { matches: ["<all_urls>"], allBlockTags: ["P"] },
      translateText: vi.fn(),
      translateParagraph,
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(() => false),
    });

    p1.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", altKey: true }));
    window.dispatchEvent(new Event("blur"));
    await vi.advanceTimersByTimeAsync(250);
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt" }));
    expect(translateParagraph).not.toHaveBeenCalled();

    const hiddenSpy = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", altKey: true }));
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(250);
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt" }));
    expect(translateParagraph).not.toHaveBeenCalled();
    hiddenSpy.mockRestore();
    disposeAlt();

    // 2. Shift+A (typing uppercase letter) must never trigger hover translation when holdKey is Shift.
    const disposeShift = init({
      config: { hover: { enabled: true, holdKey: "Shift" } } as FeatureContext["config"],
      rule: { matches: ["<all_urls>"], allBlockTags: ["P"] },
      translateText: vi.fn(),
      translateParagraph,
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(() => false),
    });

    p1.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "A", shiftKey: true }));
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "A", shiftKey: true }));
    await vi.advanceTimersByTimeAsync(250);
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift" }));
    expect(translateParagraph).not.toHaveBeenCalled();

    // 3. Detached element during 200ms debounce wait is safely skipped.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true }));
    p1.remove();
    await vi.advanceTimersByTimeAsync(250);
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift" }));
    expect(translateParagraph).not.toHaveBeenCalled();

    disposeShift();
  });

  it("suppresses Windows Alt menu bar via preventDefault when hovering text or after Alt hold-sweep, but allows normal Alt when not over text", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<p id='alt-p'>Alt hover text</p>";
    const p = document.querySelector("#alt-p")!;
    const translateParagraph = vi.fn().mockResolvedValue(undefined);

    const dispose = init({
      config: { hover: { enabled: true, holdKey: "Alt" } } as FeatureContext["config"],
      rule: { matches: ["<all_urls>"], allBlockTags: ["P"] },
      translateText: vi.fn(),
      translateParagraph,
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(() => false),
    });

    // 1. Not hovering any text paragraph yet -> neither keydown nor keyup calls preventDefault().
    const idleDown = new KeyboardEvent("keydown", {
      key: "Alt",
      altKey: true,
      cancelable: true,
    });
    const idleUp = new KeyboardEvent("keyup", { key: "Alt", cancelable: true });
    document.dispatchEvent(idleDown);
    document.dispatchEvent(idleUp);
    expect(idleDown.defaultPrevented).toBe(false);
    expect(idleUp.defaultPrevented).toBe(false);
    expect(translateParagraph).not.toHaveBeenCalled();

    // Also over document.body (non-text container) -> does NOT call preventDefault().
    document.body.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    const bodyDown = new KeyboardEvent("keydown", {
      key: "Alt",
      altKey: true,
      cancelable: true,
    });
    const bodyUp = new KeyboardEvent("keyup", { key: "Alt", cancelable: true });
    document.dispatchEvent(bodyDown);
    document.dispatchEvent(bodyUp);
    expect(bodyDown.defaultPrevented).toBe(false);
    expect(bodyUp.defaultPrevented).toBe(false);
    expect(translateParagraph).not.toHaveBeenCalled();

    // 2. Hovering a paragraph and tapping Alt -> calls preventDefault() on both keydown and keyup and translates cleanly.
    p.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    const tapDown = new KeyboardEvent("keydown", {
      key: "Alt",
      altKey: true,
      cancelable: true,
    });
    const tapUp = new KeyboardEvent("keyup", { key: "Alt", cancelable: true });
    document.dispatchEvent(tapDown);
    document.dispatchEvent(tapUp);
    await Promise.resolve();
    expect(tapDown.defaultPrevented).toBe(true);
    expect(tapUp.defaultPrevented).toBe(true);
    expect(translateParagraph).toHaveBeenCalledTimes(1);
    expect(translateParagraph).toHaveBeenLastCalledWith(p);

    // 3. Hold Alt starting on body (non-text), sweep onto paragraph for 200ms -> keyup calls preventDefault().
    document.body.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    const sweepDown = new KeyboardEvent("keydown", {
      key: "Alt",
      altKey: true,
      cancelable: true,
    });
    document.dispatchEvent(sweepDown);
    expect(sweepDown.defaultPrevented).toBe(false);

    p.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, altKey: true }));
    await vi.advanceTimersByTimeAsync(200);
    expect(translateParagraph).toHaveBeenCalledTimes(2);

    const sweepUp = new KeyboardEvent("keyup", { key: "Alt", cancelable: true });
    document.dispatchEvent(sweepUp);
    expect(sweepUp.defaultPrevented).toBe(true);
    expect(translateParagraph).toHaveBeenCalledTimes(2);

    dispose();
  });
});
