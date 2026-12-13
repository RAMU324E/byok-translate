const CARET_HIT_TOLERANCE_X_PX = 20;
const CARET_HIT_TOLERANCE_Y_PX = 16;

const EXTENSION_UI_SELECTOR =
  '[data-imt="float-ball"], [data-imt="selection"], [data-imt="input-target"], [data-imt="input-error"], [data-imt="context-menu"]';

export const DEFAULT_HOVER_BLOCK_TAGS = [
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

export function buildHoverBlockTags(
  tags: readonly string[] | undefined,
): Set<string> {
  const configuredTags = (tags ?? [])
    .map((tag) => tag.trim().toUpperCase())
    .filter((tag) => tag.length > 0 && tag !== "BODY" && tag !== "HTML");
  return new Set<string>(
    configuredTags.length > 0 ? configuredTags : DEFAULT_HOVER_BLOCK_TAGS,
  );
}

export function isShadowRootNode(
  node: Node | null | undefined,
): node is ShadowRoot {
  return Boolean(
    node &&
      node.nodeType === 11 &&
      "host" in node &&
      (node as ShadowRoot).host instanceof Element,
  );
}

export function deepElementFromPoint(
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

export function isPointOverText(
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

export function isExtensionUiElement(el: Element): boolean {
  if (el.closest(EXTENSION_UI_SELECTOR)) return true;
  const root = el.getRootNode();
  if (isShadowRootNode(root) && root.host.closest(EXTENSION_UI_SELECTOR)) {
    return true;
  }
  return false;
}

export function isEditableElement(el: Element | null): boolean {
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

export function findHoverBlock(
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

export function hasRenderedTranslationDom(container: Element): boolean {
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
