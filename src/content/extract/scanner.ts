import { isBlockedSiteUrl } from "../../shared/blocked-sites";
import type { Paragraph, PlaceholderStyle, Rule } from "../../shared/types";
import type {
  AdvancedPageRule,
  AdvancedParagraph,
} from "../../shared/j-types";
import { getInPlaceOriginalValue } from "../render/inject";
import { isBlockElement } from "./block-detect";
import { encode } from "./placeholder";
import { isPreLikeElement } from "./pre-like";
import {
  createVisibilityCheck,
  shouldWatchHidden,
  isVisible,
  parentElementCrossingShadow,
} from "./visibility";

export { isVisible } from "./visibility";

const DEFAULT_PLACEHOLDER_STYLE: PlaceholderStyle = { open: "{", close: "}" };

export interface ExtractParagraphsOptions {
  placeholderStyle?: PlaceholderStyle;
  shouldSkipSubtree?: (
    element: Element,
    onSkippedHidden?: (element: Element) => void,
  ) => boolean;
  onSkippedHidden?: (element: Element) => void;
  onShadowRoot?: (shadowRoot: ShadowRoot, host: Element) => void;
  onAdoptableIframe?: (iframe: HTMLIFrameElement, doc: Document) => void;
}

const CURRENCY_PREFIX =
  "(?:[$€£¥￥₽₩₹₱₫฿₺₪₴₦₸¢]|(?:US|CA|C|AU|A|NZ|HK|SG|S|R|NT|MX)\\$|USD|EUR|GBP|JPY|CNY|RUB|KRW|INR|CAD|AUD|NZD|CHF|HKD|TWD|SGD|SEK|NOK|DKK|PLN|CZK|HUF|RON|UAH|TRY|ILS|AED|SAR|QAR|KWD|EGP|ZAR|NGN|BRL|MXN|ARS|CLP|COP|THB|VND|IDR|MYR|PHP|PKR|BDT|KZT)";
const CURRENCY_NUMBER =
  "(?:\\d+(?:[.,]\\d+)?|\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?|\\d{1,3}(?:[ '’\\u00A0\\u202F]\\d{3})+(?:[.,]\\d+)?)";

const CURRENCY_AMOUNT = new RegExp(
  `^[+-]?(?:${CURRENCY_PREFIX}[ \\u00A0\\u202F]*${CURRENCY_NUMBER}|${CURRENCY_NUMBER}[ \\u00A0\\u202F]*${CURRENCY_PREFIX})$`,
);

const NO_TRANSLATE_PATTERNS: readonly RegExp[] = [
  CURRENCY_AMOUNT,
  // Pure email addresses (e.g. "user@example.com")
  /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/,
  // Pure URLs (e.g. "https://example.com/path", "www.example.com")
  /^https?:\/\/\S+$/i,
  /^www\.\S+$/i,
  // Pure @handle mentions (e.g. "@openai", "@user.name @team")
  /^(?:@[\w.-]+\s*)+$/,
  // Pure version tokens (e.g. "v0.3.4", "v1.2.3-rc.1", "2.0.1+build.5")
  /^v?\d+(?:\.\d+){1,3}(?:-[0-9a-zA-Z.-]+)?(?:\+[0-9a-zA-Z.-]+)?$/i,
  // Pure ISO timestamps and 12-hour clock strings (e.g. "2026-12-13T10:30:00Z", "10:30 AM")
  /^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/i,
  /^\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)$/i,
  // Pure relative age chips (e.g. "5 hrs ago", "2 days ago", "3m ago")
  /^\d+\s*(?:s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|mos|month|months|y|yr|yrs|year|years)\s+ago$/i,
  // Compact count + relative age metadata chips (e.g. "1.2M 4d ago", "59K · 14h ago", "1.2M views • 4 days ago")
  /^(?:[^\p{L}\d\s]\s*)?\d+(?:[.,]\d+)?\s*[kmb]?\+?(?:\s+(?:views?|watching|plays?))?(?:\s*[•·|,-]\s*|\s+)\d+\s*(?:s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|mos|month|months|y|yr|yrs|year|years)\s+ago$/iu,
  // Compact abbreviated counters (e.g. "37K", "1.2M", "2.5B", "145K")
  /^(?:[^\p{L}\d\s]\s*)?[+-]?\d+(?:[.,]\d+)?\s*[kKMB]\+?$/u,
  // Pure read-time chips (e.g. "3 MIN READ", "5 min read")
  /^\d+\s+mins?\s+read$/i,
  // Single ASCII letter
  /^[a-zA-Z]$/,
  // Zero-width or whitespace-only text
  /^[\s\u200B-\u200D\u2060\uFEFF]+$/,
  // Multi-codepoint / ZWJ / flag / repeated emoji-only strings
  /^[\uFE0E-\uFE0F\p{Extended_Pictographic}\p{Emoji_Component}\u200D\s\p{P}]+$/u,
  // Strings containing no letters or ideographs (pure numbers, percentages, dates, timestamps, ratios, punctuation)
  /^[^\p{L}]+$/u,
  // Bullet or separator-only text (e.g. "•••", "·", "•")
  /^[\uE821•·↓\s]+$/,
  // Pure HTML tag strings (e.g. "<div>", "</div>", "<canvas id=0>", "&lt;div&gt;")
  /^<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^<>]*)?\/?>$/,
  /^&lt;\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^&<>]*)?\/?&gt;$/,
];

// Scripts that do not delimit words with spaces (CJK, Hangul, Thai, Lao, Khmer, Myanmar).
const NON_SPACE_DELIMITED_SCRIPT_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

function isNonTranslatableText(text: string): boolean {
  return NO_TRANSLATE_PATTERNS.some((pattern) => pattern.test(text));
}

function meetsMinWordCount(text: string, minWordCount?: number): boolean {
  if (!minWordCount || minWordCount <= 0) return true;
  if (NON_SPACE_DELIMITED_SCRIPT_RE.test(text)) return true;
  const wordCount = text
    .trim()
    .split(/\s+/)
    .filter((token) => /\p{L}/u.test(token)).length;
  return wordCount >= minWordCount;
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

export function matchesExcludeRegexps(
  text: string,
  patterns?: readonly string[],
): boolean {
  if (!patterns?.length) return false;
  for (const pattern of patterns) {
    const regex = parseExcludeRegex(pattern);
    if (regex?.test(text)) return true;
  }
  return false;
}

function matchesExcludeSelectorRegex(
  element: Element,
  regexMap?: Record<string, string[]>,
): boolean {
  if (!regexMap) return false;
  let text: string | undefined;
  for (const [selector, patterns] of Object.entries(regexMap)) {
    if (!patterns?.length) continue;
    try {
      if (!element.matches(selector)) continue;
    } catch {
      continue;
    }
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

function isContentEditableElement(element: Element): boolean {
  const value = element.getAttribute("contenteditable");
  return value !== null && value.toLowerCase() !== "false";
}

function isDynamicSkippedElement(element: Element): boolean {
  return element.getAttribute("data-imt-dynamic-skip") === "true";
}

function shouldSkipPreLikeElement(
  element: Element,
  rule: Rule,
  onSkippedHidden?: (element: Element) => void,
): boolean {
  let current: Element | null = element;
  while (current) {
    if (
      current.tagName.toUpperCase() === "IFRAME" ||
      matchesAny(current, rule.excludeSelectors ?? []) ||
      matchesExcludeSelectorRegex(current, rule.excludeSelectorsRegexes) ||
      isContentEditableElement(current) ||
      isDynamicSkippedElement(current) ||
      isImtElement(current)
    ) {
      return true;
    }
    current = parentElementCrossingShadow(current);
  }

  // Virtualized feeds can mount tweet text before revealing it via CSS.
  if (isVisible(element)) return false;
  if (onSkippedHidden && shouldWatchHidden(element)) onSkippedHidden(element);
  return true;
}

function isExcludedWithoutVisibility(
  element: Element,
  rule: Rule,
  options?: { allowIframeSelf?: boolean },
): boolean {
  let current: Element | null = element;
  while (current) {
    const skipIframe =
      current.tagName.toUpperCase() === "IFRAME" &&
      !(options?.allowIframeSelf && current === element);
    if (
      skipIframe ||
      hasTag(current, rule.excludeTags ?? []) ||
      matchesAny(current, rule.excludeSelectors ?? []) ||
      matchesExcludeSelectorRegex(current, rule.excludeSelectorsRegexes) ||
      isContentEditableElement(current) ||
      isDynamicSkippedElement(current) ||
      isImtElement(current)
    ) {
      return true;
    }
    current = parentElementCrossingShadow(current);
  }
  return false;
}

interface ScanMemo {
  skipped: Map<Element, boolean>;
  visible: (element: Element) => boolean;
}

function shouldSkipElement(
  element: Element,
  rule: Rule,
  memo?: ScanMemo,
  onSkippedHidden?: (element: Element) => void,
): boolean {
  const cached = memo?.skipped.get(element);
  if (cached !== undefined) return cached;

  const visible = (memo?.visible ?? isVisible)(element);
  let skip = !visible;
  if (!skip) {
    skip = isExcludedWithoutVisibility(element, rule);
  } else if (
    onSkippedHidden &&
    shouldWatchHidden(element) &&
    !isExcludedWithoutVisibility(element, rule)
  ) {
    onSkippedHidden(element);
  }

  memo?.skipped.set(element, skip);
  return skip;
}

const IFRAME_BAILOUT_HOSTS: readonly string[] = [
  "challenges.cloudflare.com",
  "login.dingtalk.com",
  "open.weixin.qq.com",
  "js.stripe.com",
  "doubleclick.net",
  "googlesyndication.com",
  "pubmatic.com",
  "criteo.com",
  "taboola.com",
  "outbrain.com",
  "imasdk.googleapis.com",
];

function parseHtmlDimension(value: string | null): number | null {
  if (!value) return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed.endsWith("%")) return null;
  const match = /^(\d+(?:\.\d+)?)(?:px)?$/.exec(trimmed);
  return match ? Number(match[1]) : null;
}

function isTinyTrackingIframe(element: Element): boolean {
  const attrW = parseHtmlDimension(element.getAttribute("width"));
  const attrH = parseHtmlDimension(element.getAttribute("height"));
  if ((attrW !== null && attrW <= 1) || (attrH !== null && attrH <= 1)) {
    return true;
  }
  const inlineStyle = (element as HTMLElement).style;
  const styleW = parseHtmlDimension(inlineStyle?.width ?? null);
  const styleH = parseHtmlDimension(inlineStyle?.height ?? null);
  if ((styleW !== null && styleW <= 1) || (styleH !== null && styleH <= 1)) {
    return true;
  }
  if (typeof element.getBoundingClientRect === "function") {
    const rect = element.getBoundingClientRect();
    if (
      (rect.width > 0 || rect.height > 0) &&
      (rect.width <= 1 || rect.height <= 1)
    ) {
      return true;
    }
  }
  return false;
}

function isBailoutOrBlockedIframeUrl(
  rawUrl: string | null | undefined,
  baseUri?: string,
): boolean {
  if (!rawUrl) return false;
  const trimmed = rawUrl.trim();
  if (
    !trimmed ||
    trimmed === "about:blank" ||
    trimmed === "about:srcdoc" ||
    trimmed.startsWith("about:")
  ) {
    return false;
  }
  let resolved = trimmed;
  try {
    resolved = baseUri ? new URL(trimmed, baseUri).href : new URL(trimmed).href;
  } catch {
    // Keep raw string for substring checks.
  }
  if (resolved.includes("/cdn-cgi/challenge-platform/")) {
    return true;
  }
  if (isBlockedSiteUrl(resolved)) {
    return true;
  }
  try {
    const hostname = new URL(resolved).hostname.toLowerCase();
    for (const domain of IFRAME_BAILOUT_HOSTS) {
      if (hostname === domain || hostname.endsWith(`.${domain}`)) {
        return true;
      }
    }
  } catch {
    // Ignore non-hierarchical URLs.
  }
  return false;
}

function tryGetAdoptableIframeDocument(
  element: Element,
  rule: Rule,
  onSkippedHidden?: (element: Element) => void,
): Document | null {
  if (element.tagName.toUpperCase() !== "IFRAME") return null;
  if (isExcludedWithoutVisibility(element, rule, { allowIframeSelf: true })) {
    return null;
  }
  if (isTinyTrackingIframe(element)) {
    return null;
  }
  const srcAttr = element.getAttribute("src");
  if (
    isBailoutOrBlockedIframeUrl(srcAttr, element.ownerDocument?.baseURI)
  ) {
    return null;
  }
  if (!isVisible(element)) {
    if (onSkippedHidden && shouldWatchHidden(element)) {
      onSkippedHidden(element);
    }
    return null;
  }
  try {
    const iframeDoc = (element as HTMLIFrameElement).contentDocument;
    if (!iframeDoc || !iframeDoc.body) return null;
    if (iframeDoc.documentElement?.getAttribute("data-imt-frame-managed") === "1") {
      return null;
    }
    const iframeHref = iframeDoc.defaultView?.location?.href;
    if (isBailoutOrBlockedIframeUrl(iframeHref)) {
      return null;
    }
    return iframeDoc;
  } catch {
    return null;
  }
}

function isStayOriginal(element: Element, rule: Rule): boolean {
  return (
    hasTag(element, rule.stayOriginalTags ?? []) ||
    matchesAny(element, rule.stayOriginalSelectors ?? []) ||
    element.classList.contains("texhtml")
  );
}

// Mutation and selector roots can start below an immutable placeholder.
// During normal descent the outer node itself must still reach encode().
function insideStayOriginal(element: Element | null, rule: Rule): boolean {
  for (let current = element; current; current = parentElementCrossingShadow(current)) {
    if (isStayOriginal(current, rule)) return true;
  }
  return false;
}

/** Chrome classification runs before normal exclusion and placeholder checks. */
export function chromeHiddenReporter(
  rule: Rule,
  onSkippedHidden?: (element: Element) => void,
) {
  if (!onSkippedHidden) return undefined;
  return (element: Element) => {
    if (
      shouldWatchHidden(element) &&
      !isExcludedWithoutVisibility(element, rule) &&
      !insideStayOriginal(element, rule)
    ) {
      onSkippedHidden(element);
    }
  };
}

// A short caption stacked above a standalone amount is a UI field, not a
// sentence. Keep the amount out of both the request and the translated DOM.
function stackedPriceLabel(
  container: Element,
  nodes: readonly Node[],
  rule: Rule,
): Element | null {
  if (nodes.length < 2 || container.childElementCount !== 2) return null;
  const label = container.firstElementChild!;
  const amount = container.lastElementChild!;
  if (
    !nodes.includes(label) ||
    !nodes.includes(amount) ||
    amount.childElementCount ||
    !CURRENCY_AMOUNT.test(amount.textContent.trim()) ||
    nodes.some((n) => n.nodeType === 3 && n.nodeValue?.trim()) ||
    isStayOriginal(label, rule) ||
    isStayOriginal(amount, rule)
  ) return null;

  const sources = filterSourceNodes(label.childNodes);
  if (sources.length !== 1 || sources[0]?.nodeType !== 3) return null;
  const caption = getInPlaceOriginalValue(sources[0]) ?? sources[0].nodeValue ?? "";
  if (caption.trim().length > 32) return null;

  const style = container.ownerDocument.defaultView?.getComputedStyle(container);
  return style?.display === "flex" && style.flexDirection === "column"
    ? label
    : null;
}

function isAtomic(element: Element, rule: Rule): boolean {
  return matchesAny(element, rule.atomicBlockSelectors ?? []);
}

// Descendant lookahead runs before visitChildren's visibility/exclusion checks.
// Decorative overlays inside an inline chip must not split surrounding prose.
function hasOverlayText(element: Element, rule: Rule): boolean {
  return Boolean(element.textContent.trim()) && !shouldSkipElement(element, rule);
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
      child.shadowRoot ||
      isBlockElement(child, rule, hasOverlayText) ||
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
  if (node.nodeType !== 1) return false;
  const el = node as Element;
  if (el.hasAttribute("data-byok") || el.hasAttribute("data-byok-spinner")) {
    return true;
  }
  const imt = el.getAttribute("data-imt");
  return imt !== null && imt !== "source";
}

function filterSourceNodes(nodes: Iterable<Node>): Node[] {
  const result: Node[] = [];
  for (const node of nodes) {
    if (node.nodeType === 1) {
      const el = node as Element;
      if (el.hasAttribute("data-byok") || el.hasAttribute("data-byok-spinner")) {
        continue;
      }
      const imt = el.getAttribute("data-imt");
      if (imt === "source") {
        result.push(...filterSourceNodes(node.childNodes));
        continue;
      }
      if (imt !== null) continue;
    }
    result.push(node);
  }
  return result;
}

function hasAssignedSlotNodes(element: Element): boolean {
  if (element.tagName.toUpperCase() !== "SLOT") return false;
  const slot = element as HTMLSlotElement;
  if (typeof slot.assignedNodes !== "function") return false;
  try {
    return slot.assignedNodes({ flatten: true }).length > 0;
  } catch {
    return false;
  }
}

function isBreak(node: Node): boolean {
  return (
    node.nodeType === 1 &&
    (node as Element).tagName === "BR" &&
    !(node as Element).hasAttribute("data-imt")
  );
}

function plainText(
  nodes: readonly Node[],
  rule: Rule,
  options?: {
    includeStayOriginal?: boolean;
    skipMemo?: ScanMemo;
    shouldSkipSubtree?: (element: Element) => boolean;
  },
): string {
  const includeStayOriginal = options?.includeStayOriginal === true;
  const skipMemo = options?.skipMemo;
  const shouldSkipSubtree = options?.shouldSkipSubtree;
  const read = (node: Node): string => {
    if (node.nodeType === 3) {
      return getInPlaceOriginalValue(node) ?? node.nodeValue ?? "";
    }
    if (node.nodeType !== 1 && node.nodeType !== 11) return "";
    if (node.nodeType === 11) {
      return Array.from(node.childNodes, read).join("");
    }

    const element = node as Element;
    if (
      shouldSkipSubtree?.(element) ||
      shouldSkipElement(element, rule, skipMemo) ||
      (!includeStayOriginal && isStayOriginal(element, rule))
    ) {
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
    } else if (root.nodeType === 9) {
      let frameEl: Element | null;
      try {
        frameEl = (root as Document).defaultView?.frameElement ?? null;
      } catch {
        frameEl = null;
      }
      if (frameEl) {
        parts.unshift("#iframe");
        current = frameEl;
      } else {
        current = null;
      }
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

function selectorRoots(
  root: Node,
  selectors: readonly string[],
  shadowRootSelectors?: readonly string[],
  onShadowRoot?: (shadowRoot: ShadowRoot, host: Element) => void,
): Element[] {
  if (!selectors.length) return [];

  const candidates: Element[] = [];
  const collectInScope = (scope: Node): void => {
    if (scope.nodeType === 1 && matchesAny(scope as Element, selectors)) {
      candidates.push(scope as Element);
    }
    if ("querySelectorAll" in scope) {
      for (const selector of selectors) {
        try {
          candidates.push(
            ...Array.from((scope as ParentNode).querySelectorAll(selector)),
          );
        } catch {
          // Invalid user selectors match nothing.
        }
      }
    }
  };

  collectInScope(root);

  if (shadowRootSelectors?.length) {
    const visitedShadows = new Set<ShadowRoot>();
    const exploreConfiguredShadows = (scope: Node): void => {
      const hosts: Element[] = [];
      if (scope.nodeType === 1 && matchesAny(scope as Element, shadowRootSelectors)) {
        hosts.push(scope as Element);
      }
      if ("querySelectorAll" in scope) {
        for (const selector of shadowRootSelectors) {
          try {
            hosts.push(
              ...Array.from((scope as ParentNode).querySelectorAll(selector)),
            );
          } catch {
            // Invalid shadow host selector matches nothing.
          }
        }
      }
      for (const host of hosts) {
        const sr = host.shadowRoot;
        if (!sr || visitedShadows.has(sr)) continue;
        visitedShadows.add(sr);
        onShadowRoot?.(sr, host);
        collectInScope(sr);
        exploreConfiguredShadows(sr);
      }
    };
    exploreConfiguredShadows(root);
  }

  const containsCrossingShadow = (
    ancestor: Element,
    descendant: Element,
  ): boolean => {
    let cur: Element | null = parentElementCrossingShadow(descendant);
    while (cur) {
      if (cur === ancestor) return true;
      cur = parentElementCrossingShadow(cur);
    }
    return false;
  };

  const unique = Array.from(new Set(candidates));
  return unique.filter(
    (candidate) =>
      !unique.some(
        (other) =>
          other !== candidate &&
          (other.contains(candidate) ||
            containsCrossingShadow(other, candidate)),
      ),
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
export function extractParagraphs(
  root: Node,
  rule: Rule,
  options: ExtractParagraphsOptions = {},
): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  const idCounts = new Map<string, number>();
  const containerCounts = new Map<Element, number>();
  const blockDescendantMemo = new Map<Element, boolean>();
  const skipMemo: ScanMemo = {
    skipped: new Map(),
    visible: createVisibilityCheck("scan"),
  };
  const visitedDocs = new Set<Document>();
  const minimumLength = rule.paragraphMinTextCount ?? 2;
  const advancedRule = rule as AdvancedPageRule;
  const placeholderStyle = options.placeholderStyle ?? DEFAULT_PLACEHOLDER_STYLE;
  const onSkippedHidden = options.onSkippedHidden;
  const reportHidden = chromeHiddenReporter(rule, onSkippedHidden);
  const skipSubtree = options.shouldSkipSubtree;
  const shouldSkipSubtree = skipSubtree
    ? (el: Element) => skipSubtree(el, reportHidden)
    : undefined;
  const onShadowRoot = options.onShadowRoot;
  const onAdoptableIframe = options.onAdoptableIframe;

  if (root.nodeType === 9) {
    visitedDocs.add(root as Document);
  } else if (root.ownerDocument) {
    visitedDocs.add(root.ownerDocument);
  }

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

  const addParagraph = (
    container: Element,
    nodes: readonly Node[],
    preferInPlace = false,
  ): void => {
    const sourceNodes = filterSourceNodes(nodes);
    if (!sourceNodes.length) return;
    // On a mutation the scan may start at the caption instead of the price box.
    if (!preferInPlace && (container === root || root.nodeType === 3)) {
      const parent = container.parentElement;
      if (parent?.firstElementChild === container && parent.childElementCount === 2) {
        preferInPlace =
          stackedPriceLabel(parent, Array.from(parent.childNodes), rule) === container;
      }
    }
    const sourceText = plainText(sourceNodes, rule, {
      skipMemo,
      shouldSkipSubtree,
    }).trim();
    if (sourceText.length < minimumLength) return;
    if (isNonTranslatableText(sourceText)) return;
    if (matchesExcludeRegexps(sourceText, rule.excludeRegexps)) return;
    if (!meetsMinWordCount(sourceText, rule.paragraphMinWordCount)) return;

    // Capture only elements the encoder accepts. A later DOM walk would
    // also see omitted decorations and the internals of opaque placeholders.
    let sources: Set<Element> | undefined;
    const encoded = encode(
      sourceNodes,
      placeholderStyle,
      (element) =>
        isStayOriginal(element, rule) || Boolean(shouldSkipSubtree?.(element)),
      (element) => {
        if (shouldSkipElement(element, rule, skipMemo)) return true;
        (sources ??= new Set()).add(element);
        return false;
      },
      { preserveFormattingWrappers: rule.enableRichTranslate !== false },
    );
    const text = encoded.text.trim();
    if (!text) return;

    paragraphs.push({
      id: paragraphId(container, text),
      container,
      nodes: sourceNodes,
      ...(sources && { sourceElements: [...sources] }),
      text,
      placeholders: encoded.placeholders,
      ...(preferInPlace ? { preferInPlace } : {}),
    });
  };

  const readPreLikeText = (rootEl: Element, sources: Element[]): string => {
    const read = (node: Node): string => {
      if (node.nodeType === 3) return node.nodeValue ?? "";
      if (node.nodeType !== 1 && node.nodeType !== 11) return "";
      if (node.nodeType === 11) {
        return Array.from(node.childNodes, read).join("");
      }
      const el = node as Element;
      if (el.hasAttribute("data-imt")) return "";
      if (
        shouldSkipSubtree?.(el) ||
        shouldSkipElement(el, rule, skipMemo)
      ) {
        return "";
      }
      sources.push(el);
      if (el.tagName === "BR") return "\n";
      return Array.from(el.childNodes, read).join("");
    };
    return Array.from(rootEl.childNodes, read).join("");
  };

  const emitPreLike = (element: Element): void => {
    if (shouldSkipPreLikeElement(element, rule, onSkippedHidden)) return;
    const sourceElements: Element[] = [];
    const text = readPreLikeText(element, sourceElements);
    const trimmed = text.trim();
    if (trimmed.length < minimumLength) return;
    if (isNonTranslatableText(trimmed)) return;
    if (matchesExcludeRegexps(trimmed, rule.excludeRegexps)) return;
    if (!meetsMinWordCount(trimmed, rule.paragraphMinWordCount)) return;
    const paragraph: AdvancedParagraph = {
      id: paragraphId(element, text),
      container: element,
      nodes: filterSourceNodes(element.childNodes),
      sourceElements,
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
    const label = stackedPriceLabel(effectiveContainer, effectiveNodes, rule);
    if (label) {
      addParagraph(label, Array.from(label.childNodes), true);
      return;
    }
    const totalLength = plainText(effectiveNodes, rule, {
      skipMemo,
      shouldSkipSubtree,
    }).trim().length;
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
      if (element.getAttribute("data-imt") === "source") {
        run.push(...filterSourceNodes(element.childNodes));
        continue;
      }
      if (shouldSkipSubtree?.(element)) {
        flush();
        continue;
      }
      if (hasAssignedSlotNodes(element)) continue;
      if (element.tagName.toUpperCase() === "IFRAME") {
        const iframeDoc = tryGetAdoptableIframeDocument(
          element,
          rule,
          onSkippedHidden,
        );
        if (iframeDoc && !visitedDocs.has(iframeDoc)) {
          visitedDocs.add(iframeDoc);
          flush();
          onAdoptableIframe?.(element as HTMLIFrameElement, iframeDoc);
          if (iframeDoc.body) visitElement(iframeDoc.body);
        }
        continue;
      }
      if (isPreLikeElement(element, advancedRule)) {
        if (!shouldSkipPreLikeElement(element, rule, onSkippedHidden)) {
          flush();
          emitPreLike(element);
        }
        continue;
      }
      if (shouldSkipElement(element, rule, skipMemo, onSkippedHidden)) continue;
      if (isBreak(element) || isStayOriginal(element, rule)) {
        run.push(element);
        continue;
      }
      if (isAtomic(element, rule)) {
        flush();
        emitAtomic(element);
        continue;
      }
      if (element.shadowRoot) {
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
    if (element.shadowRoot) {
      onShadowRoot?.(element.shadowRoot, element);
      visitChildren(element.shadowRoot, element);
    }
  };

  const visitElement = (element: Element): void => {
    if (shouldSkipSubtree?.(element)) return;
    if (hasAssignedSlotNodes(element)) return;
    if (element.tagName.toUpperCase() === "IFRAME") {
      const iframeDoc = tryGetAdoptableIframeDocument(
        element,
        rule,
        onSkippedHidden,
      );
      if (iframeDoc && !visitedDocs.has(iframeDoc)) {
        visitedDocs.add(iframeDoc);
        onAdoptableIframe?.(element as HTMLIFrameElement, iframeDoc);
        if (iframeDoc.body) visitElement(iframeDoc.body);
      }
      return;
    }
    if (isPreLikeElement(element, advancedRule)) {
      emitPreLike(element);
      return;
    }
    if (shouldSkipElement(element, rule, skipMemo, onSkippedHidden)) return;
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

  const selectedRoots = selectorRoots(
    root,
    rule.selectors ?? [],
    rule.shadowRootSelectors,
    onShadowRoot,
  );
  if (selectedRoots.length || (rule.selectors?.length ?? 0) > 0) {
    for (const selectedRoot of selectedRoots) {
      if (!insideStayOriginal(selectedRoot, rule)) visitElement(selectedRoot);
    }
  } else if (root.nodeType === 9) {
    const doc = root as Document;
    if (rule.isTranslateTitle) {
      const title = extractTitle(doc, rule);
      if (title) paragraphs.push(title);
    }
    if (doc.body) visitElement(doc.body);
  } else if (root.nodeType === 1) {
    if (!insideStayOriginal(root as Element, rule)) visitElement(root as Element);
  } else if (root.nodeType === 11) {
    const fragment = root as DocumentFragment;
    const container =
      "host" in fragment ? (fragment as ShadowRoot).host : undefined;
    if (container) {
      if (!insideStayOriginal(container, rule)) visitChildren(fragment, container);
    } else {
      for (const child of Array.from(fragment.children)) visitElement(child);
    }
  } else if (
    root.nodeType === 3 &&
    root.parentElement &&
    !insideStayOriginal(root.parentElement, rule) &&
    !shouldSkipElement(root.parentElement, rule, skipMemo, onSkippedHidden)
  ) {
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
export function scanParagraphs(
  root: ParentNode,
  rule: Rule,
  options?: ExtractParagraphsOptions,
): Paragraph[] {
  return extractParagraphs(root as Node, rule, options);
}
