import { removeAll } from "../render/inject";
import type { FeatureContext } from "./context";

const HOVER_DEBOUNCE_MS = 200;
const CARET_HIT_TOLERANCE_X_PX = 20;
const CARET_HIT_TOLERANCE_Y_PX = 16;

const EXTENSION_UI_SELECTOR =
  '[data-imt="float-ball"], [data-imt="selection"], [data-imt="input-target"], [data-imt="input-error"], [data-imt="context-menu"]';

const DEFAULT_BLOCK_TAGS = [
  "P",
  "DIV",
  "LI",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "BLOCKQUOTE",
  "TD",
  "TH",
  "DD",
  "DT",
  "FIGCAPTION",
  "SUMMARY",
  "ARTICLE",
  "SECTION",
] as const;

const NON_COMPACT_TEXT_TAGS = new Set([
  "HTML",
  "BODY",
  "MAIN",
  "SECTION",
  "HEADER",
  "FOOTER",
  "NAV",
]);

const INLINE_TEXT_CHILD_TAGS = new Set([
  "A",
  "SPAN",
  "EM",
  "STRONG",
  "B",
  "I",
  "U",
  "S",
  "MARK",
  "SMALL",
  "SUB",
  "SUP",
  "CODE",
  "ABBR",
  "CITE",
  "Q",
  "TIME",
  "FONT",
  "LABEL",
  "DEL",
  "INS",
  "KBD",
  "SAMP",
  "VAR",
]);

const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT", "OPTION"]);

interface CaretPositionLike {
  offsetNode: Node | null;
  offset: number;
}

interface PointerState {
  x: number;
  y: number;
  fallbackTarget: Element | null;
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

function isHoldKeyName(
  holdKey: FeatureContext["config"]["hover"]["holdKey"],
  key: string,
): boolean {
  if (holdKey === "Ctrl") return key === "Control";
  return key === holdKey;
}

function holdKeyMatches(
  holdKey: FeatureContext["config"]["hover"]["holdKey"],
  event: KeyboardEvent | MouseEvent,
): boolean {
  if (holdKey === "Alt") return event.altKey;
  if (holdKey === "Ctrl") return event.ctrlKey;
  return event.shiftKey;
}

function hasOtherModifier(
  holdKey: FeatureContext["config"]["hover"]["holdKey"],
  event: KeyboardEvent | MouseEvent,
): boolean {
  if (holdKey === "Alt") {
    return event.ctrlKey || event.shiftKey || event.metaKey;
  }
  if (holdKey === "Ctrl") {
    return event.altKey || event.shiftKey || event.metaKey;
  }
  return event.ctrlKey || event.altKey || event.metaKey;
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

function isPointNearRect(x: number, y: number, rect: DOMRect): boolean {
  return (
    x >= rect.left - CARET_HIT_TOLERANCE_X_PX &&
    x <= rect.right + CARET_HIT_TOLERANCE_X_PX &&
    y >= rect.top - CARET_HIT_TOLERANCE_Y_PX &&
    y <= rect.bottom + CARET_HIT_TOLERANCE_Y_PX
  );
}

function getRangeRects(range: Range): DOMRect[] {
  if (typeof range.getClientRects === "function") {
    const list = range.getClientRects();
    if (list && list.length > 0) {
      const rects: DOMRect[] = [];
      for (let i = 0; i < list.length; i += 1) {
        const rect = list[i];
        if (rect && (rect.width > 0 || rect.height > 0)) {
          rects.push(rect);
        }
      }
      if (rects.length > 0) return rects;
    }
  }
  if (typeof range.getBoundingClientRect === "function") {
    const rect = range.getBoundingClientRect();
    if (rect && (rect.width > 0 || rect.height > 0)) {
      return [rect];
    }
  }
  return [];
}

function hasTextNodeNearPoint(
  textNode: Text,
  x: number,
  y: number,
): boolean {
  const content = textNode.nodeValue ?? "";
  if (content.trim().length === 0) return false;

  const ownerDoc = textNode.ownerDocument ?? document;
  try {
    const range = ownerDoc.createRange();
    if (
      typeof range.getClientRects !== "function" &&
      typeof range.getBoundingClientRect !== "function"
    ) {
      return true;
    }
    const firstNonWs = content.search(/\S/);
    let lastNonWs = content.length - 1;
    while (lastNonWs > firstNonWs && /\s/.test(content[lastNonWs]!)) {
      lastNonWs -= 1;
    }
    range.setStart(textNode, firstNonWs);
    range.setEnd(textNode, lastNonWs + 1);
    const rects = getRangeRects(range);
    return rects.some((rect) => isPointNearRect(x, y, rect));
  } catch {
    return true;
  }
}

function hasNearbyElementText(
  el: Element | null,
  x: number,
  y: number,
  depth = 0,
): boolean {
  if (!el || depth > 2) return false;
  if (NON_COMPACT_TEXT_TAGS.has(el.tagName.toUpperCase())) {
    return false;
  }

  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === Node.TEXT_NODE) {
      if (hasTextNodeNearPoint(child as Text, x, y)) {
        return true;
      }
    }
  }

  // Also check compact inline descendants (e.g. <p><span>...</span></p>)
  // while skipping block containers so blank page/wrapper margins stay blocked.
  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (
      child.nodeType === Node.ELEMENT_NODE &&
      INLINE_TEXT_CHILD_TAGS.has((child as Element).tagName.toUpperCase())
    ) {
      if (hasNearbyElementText(child as Element, x, y, depth + 1)) {
        return true;
      }
    }
  }

  return false;
}

function isPointOverText(
  x: number,
  y: number,
  shadowRoots: readonly ShadowRoot[],
  pointed: Element | null,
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

  let offsetNode: Node | null = null;
  let offset = 0;

  try {
    if (hasShadowCaret && deepestShadow) {
      const pos = deepestShadow.caretPositionFromPoint!(x, y);
      if (pos) {
        offsetNode = pos.offsetNode;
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
        offsetNode = pos.offsetNode;
        offset = pos.offset;
      }
    } else if (hasCaretRange) {
      const caretRange = doc.caretRangeFromPoint!(x, y);
      if (caretRange) {
        offsetNode = caretRange.startContainer;
        offset = caretRange.startOffset;
      }
    }
  } catch {
    return true;
  }

  if (offsetNode && offsetNode.nodeType === Node.TEXT_NODE) {
    const content = offsetNode.nodeValue ?? "";
    if (content.trim().length > 0) {
      const start = Math.max(0, Math.min(offset, content.length - 1));

      try {
        const ownerDoc = offsetNode.ownerDocument ?? document;
        const probeRange = ownerDoc.createRange();
        if (typeof probeRange.getBoundingClientRect !== "function") {
          return true;
        }

        const measureCharRect = (idx: number): DOMRect | null => {
          if (idx < 0 || idx >= content.length) return null;
          const range = ownerDoc.createRange();
          range.setStart(offsetNode!, idx);
          range.setEnd(offsetNode!, idx + 1);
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
        return isPointNearRect(x, y, rect);
      } catch {
        return true;
      }
    }

    // Whitespace-only text node (e.g. indentation between inline children):
    // fall through to inspect compact text-bearing element rects.
    if (hasNearbyElementText(offsetNode.parentElement, x, y)) {
      return true;
    }
  } else if (offsetNode && offsetNode.nodeType === Node.ELEMENT_NODE) {
    if (hasNearbyElementText(offsetNode as Element, x, y)) {
      return true;
    }
  }

  if (pointed && pointed !== offsetNode) {
    return hasNearbyElementText(pointed, x, y);
  }

  return false;
}

function isExtensionUiElement(el: Element): boolean {
  if (el.closest(EXTENSION_UI_SELECTOR)) return true;
  const root = el.getRootNode();
  if (isShadowRootNode(root) && root.host.closest(EXTENSION_UI_SELECTOR)) {
    return true;
  }
  return false;
}

function isEditableElement(el: Element | null): boolean {
  let current: Element | null = el;
  while (current) {
    if (EDITABLE_TAGS.has(current.tagName.toUpperCase())) {
      return true;
    }
    if (current instanceof HTMLElement && current.isContentEditable) {
      return true;
    }
    const contentEditableAttr = current.getAttribute("contenteditable");
    if (contentEditableAttr !== null) {
      return contentEditableAttr.toLowerCase() !== "false";
    }
    if (current.parentElement) {
      current = current.parentElement;
    } else {
      const root = current.getRootNode();
      current = isShadowRootNode(root) ? root.host : null;
    }
  }
  return false;
}

function findBlock(
  target: Element,
  blockTags: ReadonlySet<string>,
): Element | null {
  let current: Element | null = target;
  while (current) {
    const tag = current.tagName.toUpperCase();
    if (tag === "BODY" || tag === "HTML") {
      return null;
    }
    if (!current.hasAttribute("data-imt") && blockTags.has(tag)) {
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

  const holdKey = ctx.config.hover.holdKey;
  const configuredTags = (ctx.rule.allBlockTags ?? [])
    .map((tag) => tag.trim().toUpperCase())
    .filter((tag) => tag.length > 0 && tag !== "BODY" && tag !== "HTML");
  const blockTags = new Set<string>(
    configuredTags.length > 0 ? configuredTags : DEFAULT_BLOCK_TAGS,
  );

  let translated = new WeakSet<Element>();
  let inFlight = new WeakSet<Element>();
  let generation = 0;
  let held = false;
  let cleanTap = false;
  let comboCancelled = false;
  let suppressedAltMenu = false;
  let lastPointer: PointerState | null = null;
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

  const resolveContainerAtPointer = (
    pointer: PointerState | null,
  ): Element | null => {
    if (!pointer) return null;

    const hasElementFromPoint = typeof document.elementFromPoint === "function";
    const { element: deepPointed, shadowRoots } = deepElementFromPoint(
      pointer.x,
      pointer.y,
    );
    const pointed = hasElementFromPoint
      ? deepPointed
      : pointer.fallbackTarget?.isConnected
        ? pointer.fallbackTarget
        : null;

    if (
      !(pointed instanceof Element) ||
      isExtensionUiElement(pointed) ||
      isEditableElement(pointed)
    ) {
      return null;
    }

    if (!isPointOverText(pointer.x, pointer.y, shadowRoots, pointed)) {
      return null;
    }

    const container = findBlock(pointed, blockTags);
    if (
      !container ||
      isExtensionUiElement(container) ||
      isEditableElement(container)
    ) {
      return null;
    }

    return container;
  };

  const executeContainerAction = (
    selected: Element,
    fromHold = false,
  ): void => {
    if (
      !selected.isConnected ||
      isExtensionUiElement(selected) ||
      isEditableElement(selected) ||
      inFlight.has(selected)
    ) {
      return;
    }

    // Consume the current gesture so releasing the modifier after a stationary
    // hold or hold+move action never double-toggles the same paragraph.
    cleanTap = false;
    if (fromHold && holdKey === "Alt") {
      suppressedAltMenu = true;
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
  };

  const scheduleHoverAtPointer = (
    pointer: PointerState | null,
    resolvedContainer?: Element | null,
  ): void => {
    const container =
      resolvedContainer !== undefined
        ? resolvedContainer
        : resolveContainerAtPointer(pointer);
    if (!container || inFlight.has(container)) {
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
      if (!selected) return;
      executeContainerAction(selected, true);
    }, HOVER_DEBOUNCE_MS);
  };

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
    if (isHoldKeyName(holdKey, event.key)) {
      if (hasOtherModifier(holdKey, event)) {
        held = true;
        cleanTap = false;
        comboCancelled = true;
        suppressedAltMenu = false;
        clearPending();
        return;
      }
      if (held || event.repeat) {
        if (holdKey === "Alt" && suppressedAltMenu) {
          event.preventDefault();
        }
        return;
      }
      held = true;
      cleanTap = true;
      comboCancelled = false;
      suppressedAltMenu = false;
      lastActionContainer = null;
      const initialContainer = resolveContainerAtPointer(lastPointer);
      if (holdKey === "Alt" && initialContainer !== null) {
        event.preventDefault();
        suppressedAltMenu = true;
      }
      scheduleHoverAtPointer(lastPointer, initialContainer);
      return;
    }

    // Self-heal if a previous holdKey keyup was swallowed and the live
    // modifier flag shows holdKey is no longer actually pressed.
    if (held && !holdKeyMatches(holdKey, event)) {
      held = false;
      cleanTap = false;
      comboCancelled = false;
      suppressedAltMenu = false;
      lastActionContainer = null;
      clearPending();
      return;
    }

    // Any other key pressed while holdKey is active (e.g. Ctrl+C, Ctrl+V,
    // Ctrl+F, Ctrl+T, Alt+Tab, Shift+A) invalidates clean-tap and pending hold.
    if (held || holdKeyMatches(holdKey, event)) {
      cleanTap = false;
      comboCancelled = true;
      suppressedAltMenu = false;
      clearPending();
    }
  };

  const onKeyUp = (event: KeyboardEvent): void => {
    if (!isHoldKeyName(holdKey, event.key)) {
      return;
    }

    const shouldTriggerTap = cleanTap && !comboCancelled;
    const wasSuppressedAltMenu = suppressedAltMenu;
    held = false;
    cleanTap = false;
    comboCancelled = false;
    suppressedAltMenu = false;
    clearPending();

    const tapContainer = shouldTriggerTap
      ? resolveContainerAtPointer(lastPointer)
      : null;
    const willTriggerTap = Boolean(
      tapContainer && tapContainer !== lastActionContainer,
    );

    if (holdKey === "Alt" && (wasSuppressedAltMenu || willTriggerTap)) {
      event.preventDefault();
    }

    if (willTriggerTap && tapContainer) {
      executeContainerAction(tapContainer, false);
    }

    lastActionContainer = null;
  };

  const onPointerAction = (
    event: MouseEvent | PointerEvent | WheelEvent,
  ): void => {
    cleanTap = false;
    if (held || holdKeyMatches(holdKey, event)) {
      comboCancelled = true;
      suppressedAltMenu = false;
    }
    clearPending();
  };

  const onBlur = (): void => {
    held = false;
    cleanTap = false;
    comboCancelled = false;
    suppressedAltMenu = false;
    lastActionContainer = null;
    clearPending();
  };

  const onVisibilityChange = (): void => {
    if (document.hidden) {
      onBlur();
    }
  };

  const onMouseMove = (event: MouseEvent): void => {
    let fallbackTarget: Element | null = null;
    if (typeof document.elementFromPoint !== "function") {
      const composedTarget = event.composedPath?.()[0];
      fallbackTarget =
        composedTarget instanceof Element
          ? composedTarget
          : event.target instanceof Element
            ? event.target
            : null;
    }
    lastPointer = {
      x: event.clientX,
      y: event.clientY,
      fallbackTarget,
    };

    if (!holdKeyMatches(holdKey, event)) {
      held = false;
      cleanTap = false;
      comboCancelled = false;
      suppressedAltMenu = false;
      lastActionContainer = null;
      clearPending();
      return;
    }

    if (hasOtherModifier(holdKey, event)) {
      cleanTap = false;
      comboCancelled = true;
      suppressedAltMenu = false;
      clearPending();
      return;
    }

    if (comboCancelled) {
      clearPending();
      return;
    }

    scheduleHoverAtPointer(lastPointer);
  };

  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("keyup", onKeyUp, true);
  document.addEventListener("mousemove", onMouseMove, {
    capture: true,
    passive: true,
  });
  document.addEventListener("mousedown", onPointerAction, true);
  document.addEventListener("pointerdown", onPointerAction, true);
  document.addEventListener("wheel", onPointerAction, {
    capture: true,
    passive: true,
  });
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("blur", onBlur);
  window.addEventListener("imt:page-state-changed", onPageStateChanged);

  return () => {
    generation += 1;
    suppressedAltMenu = false;
    clearPending();
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("keyup", onKeyUp, true);
    document.removeEventListener("mousemove", onMouseMove, true);
    document.removeEventListener("mousedown", onPointerAction, true);
    document.removeEventListener("pointerdown", onPointerAction, true);
    document.removeEventListener("wheel", onPointerAction, true);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("imt:page-state-changed", onPageStateChanged);
  };
}
