import type { Paragraph, Rule } from "../../shared/types";
import type {
  AdvancedPageRule,
  AdvancedParagraph,
} from "../../shared/j-types";
import { isBlockElement } from "./block-detect";
import { encode } from "./placeholder";
import { isPreLikeElement } from "./pre-like";

const DEFAULT_PLACEHOLDER_STYLE = { open: "{", close: "}" } as const;

const CURRENCY_PREFIX =
  "(?:[$€£¥￥₽₩₹₱₫฿₺₪₴₦₸¢]|(?:US|CA|C|AU|A|NZ|HK|SG|S|R|NT|MX)\\$|USD|EUR|GBP|JPY|CNY|RUB|KRW|INR|CAD|AUD|NZD|CHF|HKD|TWD|SGD|SEK|NOK|DKK|PLN|CZK|HUF|RON|UAH|TRY|ILS|AED|SAR|QAR|KWD|EGP|ZAR|NGN|BRL|MXN|ARS|CLP|COP|THB|VND|IDR|MYR|PHP|PKR|BDT|KZT)";
const CURRENCY_NUMBER =
  "(?:\\d+(?:[.,]\\d+)?|\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?|\\d{1,3}(?:[ '’\\u00A0\\u202F]\\d{3})+(?:[.,]\\d+)?)";

const NO_TRANSLATE_PATTERNS: readonly RegExp[] = [
  // Pure currency amounts (e.g. "$19.99", "€100", "USD 29.99", "￥1,200", "1,250.00 EUR")
  new RegExp(
    `^[+-]?(?:${CURRENCY_PREFIX}[ \\u00A0\\u202F]*${CURRENCY_NUMBER}|${CURRENCY_NUMBER}[ \\u00A0\\u202F]*${CURRENCY_PREFIX})$`,
  ),
  // Pure email addresses (e.g. "user@example.com")
  /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/,
  // Pure relative age chips (e.g. "5 hrs ago", "2 days ago", "3m ago")
  /^\d+\s*(?:s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|mos|month|months|y|yr|yrs|year|years)\s+ago$/i,
  // Pure read-time chips (e.g. "3 MIN READ", "5 min read")
  /^\d+\s+mins?\s+read$/i,
  // Single ASCII letter
  /^[a-zA-Z]$/,
  // Zero-width or whitespace-only text
  /^[\s\u200B\u200C\u200D\u2060\uFEFF]+$/,
  // Single UTF-16 surrogate-pair emoji
  /^[\uD800-\uDBFF][\uDC00-\uDFFF]$/,
  // Bullet or separator-only text (e.g. "•••", "·", "•")
  /^[\uE821•·↓\s]+$/,
  // Pure HTML tag strings (e.g. "<div>", "</div>", "<canvas id=0>", "&lt;div&gt;")
  /^<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^<>]*)?\/?>$/,
  /^&lt;\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^&<>]*)?\/?&gt;$/,
];

function isNonTranslatableText(text: string): boolean {
  return NO_TRANSLATE_PATTERNS.some((pattern) => pattern.test(text));
}

type CheckVisibilityElement = Element & {
  checkVisibility?: (options?: {
    checkOpacity?: boolean;
    checkVisibilityCSS?: boolean;
  }) => boolean;
};

function matchesAny(element: Element, selectors: readonly string[]): boolean {
  return selectors.some((selector) => {
    try {
      return element.matches(selector);
    } catch {
      return false;
    }
  });
}

const MAX_EXCLUDE_REGEX_CACHE_SIZE = 128;
const excludeRegexCache = new Map<string, RegExp | null>();

function parseExcludeRegex(pattern: string): RegExp | null {
  if (excludeRegexCache.has(pattern)) {
    return excludeRegexCache.get(pattern) ?? null;
  }
  let compiled: RegExp | null;
  try {
    const slashMatch = /^\/(.+)\/([dgimsuvy]*)$/.exec(pattern);
    if (slashMatch) {
      const flags = (slashMatch[2] ?? "").replace(/[gy]/g, "");
      compiled = new RegExp(slashMatch[1]!, flags);
    } else {
      compiled = new RegExp(pattern);
    }
  } catch {
    compiled = null;
  }
  if (excludeRegexCache.size >= MAX_EXCLUDE_REGEX_CACHE_SIZE) {
    const oldestKey = excludeRegexCache.keys().next().value;
    if (oldestKey !== undefined) {
      excludeRegexCache.delete(oldestKey);
    }
  }
  excludeRegexCache.set(pattern, compiled);
  return compiled;
}

function matchesExcludeSelectorRegex(
  element: Element,
  regexMap?: Record<string, string[]>,
): boolean {
  if (!regexMap) return false;
  let text: string | undefined;
  for (const [selector, patterns] of Object.entries(regexMap)) {
    if (!patterns?.length) continue;
    let matched = false;
    try {
      matched = element.matches(selector);
    } catch {
      continue;
    }
    if (!matched) continue;
    if (text === undefined) {
      text = (element.textContent ?? "").trim();
    }
    for (const pattern of patterns) {
      const regex = parseExcludeRegex(pattern);
      if (regex?.test(text)) return true;
    }
  }
  return false;
}

function hasTag(element: Element, tags: readonly string[]): boolean {
  const tagName = element.tagName.toUpperCase();
  return tags.some((tag) => tag.toUpperCase() === tagName);
}

function parentElementCrossingShadow(element: Element): Element | null {
  if (element.parentElement) return element.parentElement;
  const root = element.getRootNode();
  if (root.nodeType === 11 && "host" in root) {
    return (root as ShadowRoot).host;
  }
  return null;
}

function isContentEditableElement(element: Element): boolean {
  const value = element.getAttribute("contenteditable");
  return value !== null && value.toLowerCase() !== "false";
}

function isVisible(element: Element): boolean {
  let isContents =
    (element as HTMLElement).style?.display?.toLowerCase() === "contents";
  if (!isContents) {
    try {
      isContents =
        element.ownerDocument.defaultView
          ?.getComputedStyle(element)
          .display.toLowerCase() === "contents";
    } catch {
      // Detached jsdom nodes may not have a usable Window.
    }
  }

  const checkVisibility = (element as CheckVisibilityElement).checkVisibility;
  // Chromium returns false from checkVisibility() for `display: contents` wrappers
  // even though their children render normally (e.g. BBC News / Tailwind grids).
  if (!isContents && typeof checkVisibility === "function") {
    try {
      return checkVisibility.call(element, {
        checkOpacity: true,
        checkVisibilityCSS: true,
      });
    } catch {
      // Older browsers and jsdom use the computed-style fallback below.
    }
  }

  let current: Element | null = element;
  while (current) {
    if (current.hasAttribute("hidden")) return false;

    const inlineStyle = (current as HTMLElement).style;
    if (
      inlineStyle?.display === "none" ||
      inlineStyle?.visibility === "hidden" ||
      inlineStyle?.visibility === "collapse" ||
      inlineStyle?.opacity === "0" ||
      inlineStyle?.contentVisibility === "hidden"
    ) {
      return false;
    }

    try {
      const style =
        current.ownerDocument.defaultView?.getComputedStyle(current);
      if (
        style?.display === "none" ||
        style?.visibility === "hidden" ||
        style?.visibility === "collapse" ||
        style?.opacity === "0" ||
        style?.contentVisibility === "hidden"
      ) {
        return false;
      }
    } catch {
      // A detached jsdom node may not have a usable Window.
    }

    current = parentElementCrossingShadow(current);
  }

  return true;
}

function shouldSkipPreLikeElement(element: Element, rule: Rule): boolean {
  if (!isVisible(element)) return true;

  let current: Element | null = element;
  while (current) {
    if (
      current.tagName.toUpperCase() === "IFRAME" ||
      matchesAny(current, rule.excludeSelectors ?? []) ||
      matchesExcludeSelectorRegex(current, rule.excludeSelectorsRegexes) ||
      isContentEditableElement(current) ||
      current.hasAttribute("data-imt")
    ) {
      return true;
    }
    current = parentElementCrossingShadow(current);
  }

  return false;
}

function shouldSkipElement(element: Element, rule: Rule): boolean {
  if (!isVisible(element)) return true;

  let current: Element | null = element;
  while (current) {
    if (
      current.tagName.toUpperCase() === "IFRAME" ||
      hasTag(current, rule.excludeTags ?? []) ||
      matchesAny(current, rule.excludeSelectors ?? []) ||
      matchesExcludeSelectorRegex(current, rule.excludeSelectorsRegexes) ||
      isContentEditableElement(current) ||
      current.hasAttribute("data-imt")
    ) {
      return true;
    }
    current = parentElementCrossingShadow(current);
  }

  return false;
}

function isStayOriginal(element: Element, rule: Rule): boolean {
  return (
    hasTag(element, rule.stayOriginalTags ?? []) ||
    matchesAny(element, rule.stayOriginalSelectors ?? [])
  );
}

function isAtomic(element: Element, rule: Rule): boolean {
  return matchesAny(element, rule.atomicBlockSelectors ?? []);
}

function containsBlockDescendant(
  element: Element,
  rule: Rule,
  memo?: Map<Element, boolean>,
): boolean {
  const cached = memo?.get(element);
  if (cached !== undefined) return cached;
  if (element.children.length === 0) {
    memo?.set(element, false);
    return false;
  }
  for (const child of Array.from(element.children)) {
    if (
      isBlockElement(child, rule) ||
      containsBlockDescendant(child, rule, memo)
    ) {
      memo?.set(element, true);
      return true;
    }
  }
  memo?.set(element, false);
  return false;
}

function isImtElement(node: Node): boolean {
  return node.nodeType === 1 && (node as Element).hasAttribute("data-imt");
}

function filterSourceNodes(nodes: Iterable<Node>): Node[] {
  return Array.from(nodes).filter((node) => !isImtElement(node));
}

function isBreak(node: Node): boolean {
  return (
    node.nodeType === 1 &&
    (node as Element).tagName === "BR" &&
    !(node as Element).hasAttribute("data-imt")
  );
}

function plainText(nodes: readonly Node[], rule: Rule): string {
  const read = (node: Node): string => {
    if (node.nodeType === 3) return node.nodeValue ?? "";
    if (node.nodeType !== 1 && node.nodeType !== 11) return "";
    if (node.nodeType === 11) {
      return Array.from(node.childNodes, read).join("");
    }

    const element = node as Element;
    if (shouldSkipElement(element, rule) || isStayOriginal(element, rule)) {
      return "";
    }
    if (element.tagName === "BR") return "\n";
    return Array.from(element.childNodes, read).join("");
  };

  return nodes.map(read).join("");
}

function elementPath(element: Element): string {
  const parts: string[] = [];
  let current: Element | null = element;

  while (current) {
    let index = 1;
    let sibling = current.previousElementSibling;
    while (sibling) {
      if (sibling.tagName === current.tagName) index += 1;
      sibling = sibling.previousElementSibling;
    }
    parts.unshift(`${current.tagName.toLowerCase()}:nth-of-type(${index})`);

    if (current.parentElement) {
      current = current.parentElement;
      continue;
    }

    const root = current.getRootNode();
    if (root.nodeType === 11 && "host" in root) {
      parts.unshift("#shadow-root");
      current = (root as ShadowRoot).host;
    } else {
      current = null;
    }
  }

  return parts.join(">");
}

function stableHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function selectorRoots(root: Node, selectors: readonly string[]): Element[] {
  if (!selectors.length) return [];

  const candidates: Element[] = [];
  if (root.nodeType === 1 && matchesAny(root as Element, selectors)) {
    candidates.push(root as Element);
  }

  if ("querySelectorAll" in root) {
    for (const selector of selectors) {
      try {
        candidates.push(
          ...Array.from((root as ParentNode).querySelectorAll(selector)),
        );
      } catch {
        // Invalid user selectors match nothing.
      }
    }
  }

  const unique = Array.from(new Set(candidates));
  return unique.filter(
    (candidate) =>
      !unique.some((other) => other !== candidate && other.contains(candidate)),
  );
}

function splitAtBreaks(nodes: readonly Node[]): Node[][] {
  const groups: Node[][] = [[]];
  for (const node of nodes) {
    if (isBreak(node)) {
      groups.push([]);
    } else {
      groups.at(-1)?.push(node);
    }
  }
  return groups;
}

const stableContainerTextIds = new WeakMap<Element, Map<string, string>>();

/** Extract independently translatable paragraphs from a DOM subtree. */
export function extractParagraphs(root: Node, rule: Rule): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  const idCounts = new Map<string, number>();
  const containerCounts = new Map<Element, number>();
  const blockDescendantMemo = new Map<Element, boolean>();
  const minimumLength = rule.paragraphMinTextCount ?? 2;
  const advancedRule = rule as AdvancedPageRule;

  const paragraphId = (container: Element, text: string): string => {
    const containerOccurrence = (containerCounts.get(container) ?? 0) + 1;
    containerCounts.set(container, containerOccurrence);

    const existingAttr = container.getAttribute("data-imt-id")?.trim();
    if (existingAttr) {
      const rememberedMap = stableContainerTextIds.get(container);
      const remembered = rememberedMap?.get(text);
      if (remembered && !idCounts.has(remembered)) {
        idCounts.set(remembered, 1);
        return remembered;
      }
      if (
        !rememberedMap &&
        containerOccurrence === 1 &&
        !idCounts.has(existingAttr)
      ) {
        idCounts.set(existingAttr, 1);
        stableContainerTextIds.set(container, new Map([[text, existingAttr]]));
        return existingAttr;
      }
    }

    const baseId = `imt-${stableHash(`${elementPath(container)}\0${text}`)}`;
    const occurrence = (idCounts.get(baseId) ?? 0) + 1;
    idCounts.set(baseId, occurrence);
    const id = occurrence === 1 ? baseId : `${baseId}-${occurrence}`;
    let textMap = stableContainerTextIds.get(container);
    if (!textMap) {
      textMap = new Map();
      stableContainerTextIds.set(container, textMap);
    }
    textMap.set(text, id);
    return id;
  };

  const addParagraph = (container: Element, nodes: readonly Node[]): void => {
    const sourceNodes = filterSourceNodes(nodes);
    if (!sourceNodes.length) return;
    const sourceText = plainText(sourceNodes, rule).trim();
    if (sourceText.length < minimumLength) return;
    if (isNonTranslatableText(sourceText)) return;

    const encoded = encode(
      sourceNodes,
      DEFAULT_PLACEHOLDER_STYLE,
      (element) => isStayOriginal(element, rule),
      (element) => shouldSkipElement(element, rule),
    );
    const text = encoded.text.trim();
    if (!text) return;

    paragraphs.push({
      id: paragraphId(container, text),
      container,
      nodes: sourceNodes,
      text,
      placeholders: encoded.placeholders,
    });
  };

  const readPreLikeText = (rootEl: Element): string => {
    const read = (node: Node): string => {
      if (node.nodeType === 3) return node.nodeValue ?? "";
      if (node.nodeType !== 1 && node.nodeType !== 11) return "";
      if (node.nodeType === 11) {
        return Array.from(node.childNodes, read).join("");
      }
      const el = node as Element;
      if (el.hasAttribute("data-imt")) return "";
      if (el.tagName === "BR") return "\n";
      return Array.from(el.childNodes, read).join("");
    };
    return Array.from(rootEl.childNodes, read).join("");
  };

  const emitPreLike = (element: Element): void => {
    if (shouldSkipPreLikeElement(element, rule)) return;
    const text = readPreLikeText(element);
    if (text.trim().length < minimumLength) return;
    const paragraph: AdvancedParagraph = {
      id: paragraphId(element, text),
      container: element,
      nodes: filterSourceNodes(element.childNodes),
      text,
      placeholders: new Map(),
      preformatted: true,
    };
    paragraphs.push(paragraph);
  };

  const emitRun = (container: Element, nodes: readonly Node[]): void => {
    if (!nodes.length) return;

    // When a direct child of a ShadowRoot is a single inline element (no bare
    // sibling text), use that element inside the ShadowRoot as its container
    // instead of the light-DOM host.
    let effectiveContainer = container;
    let effectiveNodes: readonly Node[] = nodes;
    const firstRoot = nodes[0]?.getRootNode();
    if (
      firstRoot &&
      firstRoot.nodeType === 11 &&
      "host" in firstRoot &&
      (firstRoot as ShadowRoot).host === container
    ) {
      const meaningful = nodes.filter(
        (n) =>
          n.nodeType === 1 ||
          (n.nodeType === 3 && Boolean((n.nodeValue ?? "").trim())),
      );
      if (
        meaningful.length === 1 &&
        meaningful[0]?.nodeType === 1 &&
        !isStayOriginal(meaningful[0] as Element, rule) &&
        !isBreak(meaningful[0]!)
      ) {
        effectiveContainer = meaningful[0] as Element;
        effectiveNodes = filterSourceNodes(effectiveContainer.childNodes);
      }
    }

    effectiveNodes = filterSourceNodes(effectiveNodes);
    const totalLength = plainText(effectiveNodes, rule).trim().length;
    const breakLimit = rule.lineBreakMaxTextCount ?? 0;
    const groups =
      effectiveNodes.some(isBreak) && totalLength > breakLimit
        ? splitAtBreaks(effectiveNodes)
        : [Array.from(effectiveNodes)];

    for (const group of groups) addParagraph(effectiveContainer, group);
  };

  const emitAtomic = (element: Element): void => {
    addParagraph(element, filterSourceNodes(element.childNodes));
  };

  const emitNavigationRun = (
    container: Element,
    nodes: readonly Node[],
  ): boolean => {
    const isNavigation =
      container.tagName === "NAV" ||
      container.getAttribute("role")?.toLowerCase() === "navigation";
    if (!isNavigation) return false;

    const items = nodes.filter(
      (node): node is Element =>
        node.nodeType === 1 &&
        ["A", "BUTTON"].includes((node as Element).tagName),
    );
    if (items.length < 3) return false;

    for (const item of items) {
      addParagraph(item, filterSourceNodes(item.childNodes));
    }
    return true;
  };

  const visitChildren = (parent: ParentNode, container: Element): void => {
    let run: Node[] = [];
    const flush = (): void => {
      if (!emitNavigationRun(container, run)) emitRun(container, run);
      run = [];
    };

    for (const child of Array.from(parent.childNodes)) {
      if (child.nodeType === 3) {
        run.push(child);
        continue;
      }
      if (child.nodeType !== 1) continue;

      const element = child as Element;
      if (isPreLikeElement(element, advancedRule)) {
        if (!shouldSkipPreLikeElement(element, rule)) {
          flush();
          emitPreLike(element);
        }
        continue;
      }
      if (shouldSkipElement(element, rule)) continue;
      if (isBreak(element) || isStayOriginal(element, rule)) {
        run.push(element);
        continue;
      }
      if (isAtomic(element, rule)) {
        flush();
        emitAtomic(element);
        continue;
      }
      if (
        element.shadowRoot &&
        matchesAny(element, rule.shadowRootSelectors ?? [])
      ) {
        flush();
        visitElement(element);
        continue;
      }
      if (
        isBlockElement(element, rule) ||
        containsBlockDescendant(element, rule, blockDescendantMemo)
      ) {
        flush();
        visitElement(element);
        continue;
      }

      run.push(element);
    }
    flush();
  };

  const visitShadowRoot = (element: Element): void => {
    if (
      element.shadowRoot &&
      matchesAny(element, rule.shadowRootSelectors ?? [])
    ) {
      visitChildren(element.shadowRoot, element);
    }
  };

  const visitElement = (element: Element): void => {
    if (isPreLikeElement(element, advancedRule)) {
      emitPreLike(element);
      return;
    }
    if (shouldSkipElement(element, rule)) return;
    if (isAtomic(element, rule)) {
      emitAtomic(element);
      return;
    }
    if (isStayOriginal(element, rule)) return;

    if (
      isBlockElement(element, rule) ||
      containsBlockDescendant(element, rule, blockDescendantMemo)
    ) {
      visitChildren(element, element);
    } else {
      addParagraph(element, filterSourceNodes(element.childNodes));
    }
    visitShadowRoot(element);
  };

  const selectedRoots = selectorRoots(root, rule.selectors ?? []);
  if (selectedRoots.length || (rule.selectors?.length ?? 0) > 0) {
    for (const selectedRoot of selectedRoots) visitElement(selectedRoot);
  } else if (root.nodeType === 9) {
    const doc = root as Document;
    if (rule.isTranslateTitle) {
      const title = extractTitle(doc, rule);
      if (title) paragraphs.push(title);
    }
    if (doc.body) visitElement(doc.body);
  } else if (root.nodeType === 1) {
    visitElement(root as Element);
  } else if (root.nodeType === 11) {
    const fragment = root as DocumentFragment;
    const container =
      "host" in fragment ? (fragment as ShadowRoot).host : undefined;
    if (container) {
      visitChildren(fragment, container);
    } else {
      for (const child of Array.from(fragment.children)) visitElement(child);
    }
  } else if (root.nodeType === 3 && root.parentElement) {
    addParagraph(root.parentElement, [root]);
  }

  return paragraphs;
}

/** Extract the document title when title translation is enabled. */
export function extractTitle(doc: Document, rule?: Rule): Paragraph | null {
  if (rule?.isTranslateTitle === false) return null;

  const container = doc.querySelector("title");
  const text = doc.title.trim();
  if (!container || text.length < (rule?.paragraphMinTextCount ?? 2)) {
    return null;
  }

  const existingId = container.getAttribute("data-imt-id")?.trim();
  return {
    id:
      existingId ||
      `imt-${stableHash(`${elementPath(container)}\0${text}`)}`,
    container,
    nodes: filterSourceNodes(container.childNodes),
    text,
    placeholders: new Map(),
  };
}

/** Phase-0 contract name retained for content bootstrap compatibility. */
export function scanParagraphs(root: ParentNode, rule: Rule): Paragraph[] {
  return extractParagraphs(root as Node, rule);
}
