import { removeAll } from "../render/inject";
import type { FeatureContext } from "./context";

const HOVER_DEBOUNCE_MS = 200;
const CARET_HIT_TOLERANCE_PX = 6;

const EXTENSION_UI_SELECTOR =
  '[data-imt="float-ball"], [data-imt="selection"], [data-imt="input-target"], [data-imt="input-error"], [data-imt="context-menu"]';

interface CaretPositionLike {
  offsetNode: Node | null;
  offset: number;
}

type DocumentWithCaret = Document & {
  caretPositionFromPoint?: (
    x: number,
    y: number,
    options?: { shadowRoots?: ShadowRoot[] },
  ) => CaretPositionLike | null;
  caretRangeFromPoint?: (x: number, y: number) => Range | null;
};

type ShadowRootWithCaret = ShadowRoot & {
  caretPositionFromPoint?: (x: number, y: number) => CaretPositionLike | null;
};

function holdKeyMatches(
  holdKey: FeatureContext["config"]["hover"]["holdKey"],
  event: KeyboardEvent | MouseEvent,
): boolean {
  if (holdKey === "Alt") return event.altKey;
  if (holdKey === "Ctrl") return event.ctrlKey;
  return event.shiftKey;
}

function isShadowRootNode(node: Node | null | undefined): node is ShadowRoot {
  return Boolean(
    node &&
      node.nodeType === 11 &&
      "host" in node &&
      (node as ShadowRoot).host instanceof Element,
  );
}

function deepElementFromPoint(
  x: number,
  y: number,
): { element: Element | null; shadowRoots: ShadowRoot[] } {
  const shadowRoots: ShadowRoot[] = [];
  if (typeof document.elementFromPoint !== "function") {
    return { element: null, shadowRoots };
  }
  let el = document.elementFromPoint(x, y);
  const visited = new Set<Element>();
  while (el && !visited.has(el)) {
    visited.add(el);
    const shadow = el.shadowRoot;
    if (!shadow || typeof shadow.elementFromPoint !== "function") break;
    shadowRoots.push(shadow);
    const inner = shadow.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  return { element: el, shadowRoots };
}

function isPointOverText(
  x: number,
  y: number,
  shadowRoots: readonly ShadowRoot[],
): boolean {
  const doc = document as DocumentWithCaret;
  const hasCaretPos = typeof doc.caretPositionFromPoint === "function";
  const hasCaretRange = typeof doc.caretRangeFromPoint === "function";
  const deepestShadow = shadowRoots[shadowRoots.length - 1] as
    | ShadowRootWithCaret
    | undefined;
  const hasShadowCaret =
    typeof deepestShadow?.caretPositionFromPoint === "function";

  // Safe jsdom fallback when neither caret API is implemented.
  if (!hasCaretPos && !hasCaretRange && !hasShadowCaret) {
    return true;
  }

  let textNode: Node | null = null;
  let offset = 0;

  try {
    if (hasShadowCaret && deepestShadow) {
      const pos = deepestShadow.caretPositionFromPoint!(x, y);
      if (pos) {
        textNode = pos.offsetNode;
        offset = pos.offset;
      }
    } else if (hasCaretPos) {
      const pos =
        shadowRoots.length > 0
          ? doc.caretPositionFromPoint!(x, y, {
              shadowRoots: [...shadowRoots],
            })
          : doc.caretPositionFromPoint!(x, y);
      if (pos) {
        textNode = pos.offsetNode;
        offset = pos.offset;
      }
    } else if (hasCaretRange) {
      const caretRange = doc.caretRangeFromPoint!(x, y);
      if (caretRange) {
        textNode = caretRange.startContainer;
        offset = caretRange.startOffset;
      }
    }
  } catch {
    return true;
  }

  if (!textNode || textNode.nodeType !== Node.TEXT_NODE) {
    return false;
  }

  const content = textNode.nodeValue ?? "";
  if (content.trim().length === 0) {
    return false;
  }

  const start = Math.max(0, Math.min(offset, content.length - 1));

  try {
    const ownerDoc = textNode.ownerDocument ?? document;
    const probeRange = ownerDoc.createRange();
    if (typeof probeRange.getBoundingClientRect !== "function") {
      return true;
    }

    const measureCharRect = (idx: number): DOMRect | null => {
      if (idx < 0 || idx >= content.length) return null;
      const range = ownerDoc.createRange();
      range.setStart(textNode!, idx);
      range.setEnd(textNode!, idx + 1);
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) return null;
      return rect;
    };

    let rect: DOMRect | null = !/\s/.test(content[start]!)
      ? measureCharRect(start)
      : null;

    if (!rect) {
      for (let delta = 1; delta < content.length; delta += 1) {
        const leftIdx = start - delta;
        if (leftIdx >= 0 && !/\s/.test(content[leftIdx]!)) {
          rect = measureCharRect(leftIdx);
          if (rect) break;
        }
        const rightIdx = start + delta;
        if (rightIdx < content.length && !/\s/.test(content[rightIdx]!)) {
          rect = measureCharRect(rightIdx);
          if (rect) break;
        }
      }
    }

    if (!rect) {
      return false;
    }
    return (
      x >= rect.left - CARET_HIT_TOLERANCE_PX &&
      x <= rect.right + CARET_HIT_TOLERANCE_PX &&
      y >= rect.top - CARET_HIT_TOLERANCE_PX &&
      y <= rect.bottom + CARET_HIT_TOLERANCE_PX
    );
  } catch {
    return true;
  }
}

function isExtensionUiElement(el: Element): boolean {
  if (el.closest(EXTENSION_UI_SELECTOR)) return true;
  const root = el.getRootNode();
  if (isShadowRootNode(root) && root.host.closest(EXTENSION_UI_SELECTOR)) {
    return true;
  }
  return false;
}

function findBlock(
  target: Element,
  blockTags: ReadonlySet<string>,
): Element | null {
  let current: Element | null = target;
  while (current) {
    if (
      !current.hasAttribute("data-imt") &&
      blockTags.has(current.tagName.toUpperCase())
    ) {
      return current;
    }
    if (current.parentElement) {
      current = current.parentElement;
    } else {
      const root = current.getRootNode();
      current = isShadowRootNode(root) ? root.host : null;
    }
  }
  return null;
}

function hasRenderedTranslationDom(container: Element): boolean {
  if (
    container.hasAttribute("data-imt-id") ||
    container.hasAttribute("data-imt-inplace") ||
    container.hasAttribute("data-imt-mixed-mode")
  ) {
    return true;
  }
  if (container.querySelector('[data-imt="target"]') !== null) {
    return true;
  }
  if (
    container.shadowRoot &&
    container.shadowRoot.querySelector('[data-imt="target"]') !== null
  ) {
    return true;
  }
  return false;
}

/** Install modifier-key hover translation. */
export function init(ctx: FeatureContext): () => void {
  if (!ctx.config.hover.enabled) return () => undefined;

  const blockTags = new Set(
    (ctx.rule.allBlockTags ?? []).map((tag) => tag.toUpperCase()),
  );
  let translated = new WeakSet<Element>();
  let inFlight = new WeakSet<Element>();
  let generation = 0;
  let held = false;
  let pending: Element | null = null;
  let lastActionContainer: Element | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clearPending = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    pending = null;
  };

  const isContainerTranslated = (container: Element): boolean =>
    translated.has(container) || hasRenderedTranslationDom(container);

  const onPageStateChanged = (event: Event): void => {
    const detail =
      event instanceof CustomEvent
        ? (event.detail as { active?: unknown } | undefined)
        : undefined;
    const restoredToOriginal =
      detail && typeof detail.active === "boolean"
        ? detail.active === false
        : !ctx.isTranslated();
    if (restoredToOriginal) {
      generation += 1;
      translated = new WeakSet<Element>();
      inFlight = new WeakSet<Element>();
      lastActionContainer = null;
      clearPending();
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (
      (ctx.config.hover.holdKey === "Ctrl" && event.key === "Control") ||
      event.key === ctx.config.hover.holdKey
    ) {
      if (!held) {
        lastActionContainer = null;
      }
      held = true;
    }
  };

  const onKeyUp = (event: KeyboardEvent): void => {
    if (
      (ctx.config.hover.holdKey === "Ctrl" && event.key === "Control") ||
      event.key === ctx.config.hover.holdKey
    ) {
      held = false;
      lastActionContainer = null;
      clearPending();
    }
  };

  const onBlur = (): void => {
    held = false;
    lastActionContainer = null;
    clearPending();
  };

  const onMouseMove = (event: MouseEvent): void => {
    if (!held && !holdKeyMatches(ctx.config.hover.holdKey, event)) {
      lastActionContainer = null;
      clearPending();
      return;
    }

    const { element: deepPointed, shadowRoots } = deepElementFromPoint(
      event.clientX,
      event.clientY,
    );
    const composedTarget = event.composedPath?.()[0];
    const pointed =
      deepPointed ??
      (composedTarget instanceof Element ? composedTarget : event.target);

    if (!(pointed instanceof Element) || isExtensionUiElement(pointed)) {
      lastActionContainer = null;
      clearPending();
      return;
    }

    if (!isPointOverText(event.clientX, event.clientY, shadowRoots)) {
      lastActionContainer = null;
      clearPending();
      return;
    }

    const container = findBlock(pointed, blockTags);
    if (!container || isExtensionUiElement(container) || inFlight.has(container)) {
      if (container !== lastActionContainer) {
        lastActionContainer = null;
      }
      clearPending();
      return;
    }

    // Deduplicate continuous pointer motion within the same paragraph until
    // the user moves off the paragraph or releases and re-presses the hold key.
    if (container === lastActionContainer) {
      clearPending();
      return;
    }

    if (lastActionContainer && lastActionContainer !== container) {
      lastActionContainer = null;
    }

    if (pending === container) return;

    clearPending();
    pending = container;
    timer = setTimeout(() => {
      timer = undefined;
      const selected = pending;
      pending = null;
      if (
        !selected ||
        isExtensionUiElement(selected) ||
        inFlight.has(selected)
      ) {
        return;
      }

      // Second-hover / hotkey toggle-restore for already-translated paragraphs.
      if (isContainerTranslated(selected)) {
        const ctxWithRestore = ctx as FeatureContext & {
          restoreParagraph?: (container: Element) => void;
        };
        if (typeof ctxWithRestore.restoreParagraph === "function") {
          ctxWithRestore.restoreParagraph(selected);
        } else {
          removeAll(selected);
        }
        translated.delete(selected);
        lastActionContainer = selected;
        return;
      }

      const currentGen = generation;
      inFlight.add(selected);
      lastActionContainer = selected;
      void ctx
        .translateParagraph(selected)
        .then(() => {
          if (currentGen !== generation) return;
          inFlight.delete(selected);
          if (hasRenderedTranslationDom(selected)) {
            translated.add(selected);
          }
        })
        .catch(() => {
          if (currentGen !== generation) return;
          inFlight.delete(selected);
          if (lastActionContainer === selected) {
            lastActionContainer = null;
          }
        });
    }, HOVER_DEBOUNCE_MS);
  };

  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("keyup", onKeyUp, true);
  document.addEventListener("mousemove", onMouseMove, true);
  window.addEventListener("blur", onBlur);
  window.addEventListener("imt:page-state-changed", onPageStateChanged);

  return () => {
    generation += 1;
    clearPending();
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("keyup", onKeyUp, true);
    document.removeEventListener("mousemove", onMouseMove, true);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("imt:page-state-changed", onPageStateChanged);
  };
}
