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

function readDisplay(element: Element): string {
  const inlineDisplay = (element as HTMLElement).style?.display
    ?.trim()
    .toLowerCase();
  if (inlineDisplay) return inlineDisplay;
  try {
    return (
      element.ownerDocument.defaultView
        ?.getComputedStyle(element)
        .display?.trim()
        .toLowerCase() ?? ""
    );
  } catch {
    return "";
  }
}

/** Decide whether an element is a block boundary under a merged rule. */
export function isBlockElement(element: Element, rule: Rule): boolean {
  if (matchesAny(element, rule.extraInlineSelectors ?? [])) return false;
  if (matchesAny(element, rule.extraBlockSelectors ?? [])) return true;

  const tag = element.tagName.toUpperCase();
  if (ALWAYS_INLINE_TAGS.has(tag)) return false;

  const parent = element.parentElement;
  const parentDisplay = parent ? readDisplay(parent) : "";
  if (parentDisplay === "inline-flex" || parentDisplay === "inline-grid") {
    return false;
  }

  const isKnownBlockTag = getBlockTagSet(rule.allBlockTags).has(tag);
  const display = readDisplay(element);
  if (display && display !== "none") {
    if (isKnownBlockTag) {
      return !DEMOTE_BLOCK_TAG_DISPLAYS.has(display);
    }
    // Flex and grid containers CSS-blockify inline children (`<span>`, `<a>`, etc.)
    // to computed `display: block`; do not treat those as independent block boundaries.
    if (
      (parentDisplay === "flex" || parentDisplay === "grid") &&
      display === "block"
    ) {
      return false;
    }
    return !INLINE_DISPLAYS.has(display);
  }

  return isKnownBlockTag;
}
