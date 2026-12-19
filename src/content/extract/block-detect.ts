import type { Rule } from "../../shared/types";

const INLINE_DISPLAYS = new Set([
  "inline",
  "inline-block",
  "inline-flex",
  "inline-grid",
  "inline-table",
  "contents",
  "ruby",
  "ruby-base",
  "ruby-base-container",
  "ruby-text",
  "ruby-text-container",
  "math",
  "inline-math",
]);

const DEMOTE_BLOCK_TAG_DISPLAYS = new Set(["inline", "contents"]);
const ALWAYS_INLINE_TAGS = new Set(["BR", "INPUT"]);

const EMPTY_TAG_SET: ReadonlySet<string> = new Set();
const blockTagSetCache = new WeakMap<readonly string[], ReadonlySet<string>>();

function getBlockTagSet(
  tags: readonly string[] | undefined,
): ReadonlySet<string> {
  if (!tags?.length) return EMPTY_TAG_SET;
  let cached = blockTagSetCache.get(tags);
  if (!cached) {
    cached = new Set(tags.map((tag) => tag.toUpperCase()));
    blockTagSetCache.set(tags, cached);
  }
  return cached;
}

function matchesAny(element: Element, selectors: readonly string[]): boolean {
  return selectors.some((selector) => {
    try {
      return element.matches(selector);
    } catch {
      return false;
    }
  });
}

function computedStyle(element: Element): CSSStyleDeclaration | undefined {
  try {
    return element.ownerDocument.defaultView?.getComputedStyle(element);
  } catch {
    return undefined;
  }
}

function readDisplay(element: Element, computed?: CSSStyleDeclaration): string {
  const inlineDisplay = (element as HTMLElement).style?.display
    ?.trim()
    .toLowerCase();
  if (inlineDisplay) return inlineDisplay;
  return (computed ?? computedStyle(element))?.display?.trim().toLowerCase() ?? "";
}

/** Decide whether an element is a block boundary under a merged rule. */
export function isBlockElement(
  element: Element,
  rule: Rule,
  includeOverlay?: (element: Element, rule: Rule) => boolean,
): boolean {
  if (matchesAny(element, rule.extraInlineSelectors ?? [])) return false;
  if (matchesAny(element, rule.extraBlockSelectors ?? [])) return true;

  const tag = element.tagName.toUpperCase();
  if (ALWAYS_INLINE_TAGS.has(tag)) return false;

  const parent = element.parentElement;
  const parentDisplay = parent ? readDisplay(parent) : "";
  const inlineLayout =
    parentDisplay === "inline-flex" || parentDisplay === "inline-grid";
  const flexOrGrid = parentDisplay === "flex" || parentDisplay === "grid";
  let computed: CSSStyleDeclaration | undefined;
  if (inlineLayout || flexOrGrid) {
    // Out-of-flow badges aren't flex/grid items. A translation beside one
    // would become a new item and displace the real rows or columns.
    computed = computedStyle(element);
    const position =
      computed?.position || (element as HTMLElement).style?.position;
    if (position === "absolute" || position === "fixed") {
      return includeOverlay?.(element, rule) ?? true;
    }
    if (inlineLayout) return false;
  }

  const isKnownBlockTag = getBlockTagSet(rule.allBlockTags).has(tag);
  const display = readDisplay(element, computed);
  if (display && display !== "none") {
    if (isKnownBlockTag) {
      return !DEMOTE_BLOCK_TAG_DISPLAYS.has(display);
    }
    // Flex and grid containers CSS-blockify inline children (`<span>`, `<a>`, etc.)
    // to computed `display: block`; do not treat those as independent block boundaries.
    if (flexOrGrid && display === "block") {
      return false;
    }
    return !INLINE_DISPLAYS.has(display);
  }

  return isKnownBlockTag;
}
