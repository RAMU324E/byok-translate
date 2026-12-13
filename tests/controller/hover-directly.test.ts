import { afterEach, describe, expect, it, vi } from "vitest";

import { installDirectHoverTranslation } from "../../src/content/controller/hover-directly";

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  Reflect.deleteProperty(document, "caretPositionFromPoint");
  Reflect.deleteProperty(document, "caretRangeFromPoint");
  Reflect.deleteProperty(document, "elementFromPoint");
  Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
  Reflect.deleteProperty(Range.prototype, "getClientRects");
  vi.restoreAllMocks();
});

describe("direct hover translation", () => {
  it("translates a hovered block without any modifier key and falls back to default block tags when empty", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<p><span>Hover this paragraph</span></p>";
    const translate = vi.fn().mockResolvedValue(undefined);
    const dispose = installDirectHoverTranslation(translate, []);
    document.querySelector("span")?.dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true }),
    );
    await vi.advanceTimersByTimeAsync(200);
    expect(translate).toHaveBeenCalledTimes(1);
    expect(translate).toHaveBeenCalledWith(document.querySelector("p"));
    dispose();
  });

  it("translates direct text hits while skipping blank margins, wrapper divs, BODY/HTML, editable elements, and extension UI", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = [
      "<div id='wrapper'><p id='p1'>Direct hover text</p></div>",
      "<input id='edit-input' value='hello' />",
      "<textarea id='edit-ta'>world</textarea>",
      "<div id='ce-box' contenteditable='true'><p id='ce-p'>Editable</p></div>",
      "<div id='ui-host' data-imt='float-ball'></div>",
    ].join("");

    const wrapper = document.querySelector("#wrapper")!;
    const p1 = document.querySelector("#p1")!;
    const editInput = document.querySelector("#edit-input")!;
    const editTa = document.querySelector("#edit-ta")!;
    const ceP = document.querySelector("#ce-p")!;
    const uiHost = document.querySelector("#ui-host")!;
    const uiShadow = uiHost.attachShadow({ mode: "open" });
    uiShadow.innerHTML = "<p id='ui-shadow-p'>Float button</p>";
    const uiShadowP = uiShadow.querySelector("#ui-shadow-p")!;

    let currentElement: Element = p1;
    let currentCaretNode: Node = p1.firstChild as Text;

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

    const translate = vi.fn().mockResolvedValue(undefined);
    // Explicitly include BODY and HTML in blockTags to prove they are always filtered out.
    const dispose = installDirectHoverTranslation(translate, [
      "BODY",
      "HTML",
      "DIV",
      "P",
    ]);

    const hoverAt = async (
      el: Element,
      caretNode: Node,
      x: number,
      y: number,
    ): Promise<void> => {
      currentElement = el;
      currentCaretNode = caretNode;
      el.dispatchEvent(
        new MouseEvent("mousemove", { bubbles: true, clientX: x, clientY: y }),
      );
      await vi.advanceTimersByTimeAsync(200);
    };

    // 1. Blank margin far to the right of text rect -> skipped.
    await hoverAt(p1, p1.firstChild as Text, 300, 18);
    expect(translate).not.toHaveBeenCalled();

    // 2. Giant wrapper <div> without direct text nodes -> skipped.
    await hoverAt(wrapper, wrapper, 60, 18);
    expect(translate).not.toHaveBeenCalled();

    // 3. BODY and HTML -> skipped even though passed in blockTags.
    await hoverAt(document.body, document.body, 60, 18);
    await hoverAt(document.documentElement, document.documentElement, 60, 18);
    expect(translate).not.toHaveBeenCalled();

    // 4. Editable elements (<input>, <textarea>, contenteditable descendant) -> skipped.
    await hoverAt(editInput, editInput, 60, 18);
    await hoverAt(editTa, editTa, 60, 18);
    await hoverAt(ceP, ceP.firstChild as Text, 60, 18);
    expect(translate).not.toHaveBeenCalled();

    // 5. Extension UI inside ShadowRoot -> skipped.
    await hoverAt(uiShadowP, uiShadowP.firstChild as Text, 60, 18);
    expect(translate).not.toHaveBeenCalled();

    // 6. Direct hover over actual text rect -> translates p1!
    await hoverAt(p1, p1.firstChild as Text, 60, 18);
    expect(translate).toHaveBeenCalledTimes(1);
    expect(translate).toHaveBeenCalledWith(p1);

    dispose();
  });

  it("defers elementFromPoint and caretPositionFromPoint layout queries until the 200ms debounce timer fires", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<p id='perf-p'>No layout thrash on mousemove</p>";
    const p = document.querySelector("#perf-p")!;
    const textNode = p.firstChild as Text;

    const elementFromPoint = vi.fn(() => p);
    const caretPositionFromPoint = vi.fn(() => ({
      offsetNode: textNode,
      offset: 0,
    }));

    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: elementFromPoint,
    });
    Object.defineProperty(document, "caretPositionFromPoint", {
      configurable: true,
      value: caretPositionFromPoint,
    });
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: vi.fn(() => ({
        left: 10,
        right: 160,
        top: 10,
        bottom: 28,
        width: 150,
        height: 18,
        x: 10,
        y: 10,
        toJSON: () => ({}),
      })),
    });

    const translate = vi.fn().mockResolvedValue(undefined);
    const dispose = installDirectHoverTranslation(translate, ["P"]);

    // Multiple rapid mousemove events within the same paragraph must NOT invoke layout queries.
    for (let x = 20; x <= 60; x += 10) {
      p.dispatchEvent(
        new MouseEvent("mousemove", { bubbles: true, clientX: x, clientY: 18 }),
      );
      await vi.advanceTimersByTimeAsync(20);
    }
    expect(elementFromPoint).not.toHaveBeenCalled();
    expect(caretPositionFromPoint).not.toHaveBeenCalled();
    expect(translate).not.toHaveBeenCalled();

    // Once the single 200ms timer fires (100ms remaining), layout queries run exactly once.
    await vi.advanceTimersByTimeAsync(100);
    expect(elementFromPoint).toHaveBeenCalledTimes(1);
    expect(caretPositionFromPoint).toHaveBeenCalledTimes(1);
    expect(translate).toHaveBeenCalledTimes(1);
    expect(translate).toHaveBeenCalledWith(p);

    dispose();
  });

  it("skips detached elements removed during the 200ms hover debounce window", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<p id='ephemeral'>Will be removed</p>";
    const p = document.querySelector("#ephemeral")!;
    const translate = vi.fn().mockResolvedValue(undefined);
    const dispose = installDirectHoverTranslation(translate, ["P"]);

    p.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    p.remove();
    await vi.advanceTimersByTimeAsync(250);
    expect(translate).not.toHaveBeenCalled();

    dispose();
  });
});
