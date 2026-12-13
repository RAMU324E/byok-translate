const EXCLUDED_ANCESTORS = "nav, aside, footer, [role='navigation'], [aria-hidden='true']";
const CANDIDATE_SELECTOR = "article, main, [role='main'], section, div";
const EXPLICIT_SELECTOR = "article, main, [role='main']";
const MAIN_LANDMARK_SELECTOR = "main, [role='main']";
const PROSE_PARAGRAPH_TAGS = new Set(["P", "LI", "BLOCKQUOTE", "H1", "H2", "H3"]);
const CHROME_LANDMARK_TAGS = new Set(["HEADER", "NAV", "FOOTER", "ASIDE"]);
const CHROME_SKIP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "SVG",
]);
const CHROME_BLOCK_BOUNDARY_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "BR",
  "DD",
  "DETAILS",
  "DIV",
  "DL",
  "DT",
  "FIELDSET",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "FORM",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HR",
  "LI",
  "MAIN",
  "NAV",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "SUMMARY",
  "TABLE",
  "TD",
  "TH",
  "TR",
  "UL",
]);

const MAX_CHROME_TEXT_LENGTH = 1000;
const MAX_CHROME_WORD_COUNT = 200;
const MAX_CHROME_PARAGRAPH_CHARS = 67;
const MAX_CHROME_PARAGRAPH_WORDS = 12;
const CONTENT_LANDMARK_ANCESTOR = "article, main, [role='main'], section, aside";
const SEPARATOR_ONLY_TEXT_RE = /^[\s|/·•\-–—,.:;›»>]+$/;
const NON_SPACE_SCRIPT_CHAR_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

function isDialogElement(element: Element): boolean {
  const tag = element.tagName.toUpperCase();
  if (tag === "DIALOG") return true;
  if (element.getAttribute("role")?.toLowerCase() === "dialog") return true;
  if (element.getAttribute("aria-modal")?.toLowerCase() === "true") return true;
  return false;
}

function weightedCharLength(text: string): number {
  let weight = 0;
  for (const ch of text) {
    weight += NON_SPACE_SCRIPT_CHAR_RE.test(ch) ? 2.5 : 1;
  }
  return weight;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  let count = 0;
  for (const token of trimmed.split(/\s+/)) {
    if (/[\p{L}\p{N}]/u.test(token)) {
      count += 1;
    }
  }
  return count;
}

function hasDirectNonWhitespaceText(element: Element): boolean {
  for (let child = element.firstChild; child; child = child.nextSibling) {
    if (child.nodeType !== 3) continue;
    const val = (child.nodeValue ?? "").trim();
    if (val.length > 0 && !SEPARATOR_ONLY_TEXT_RE.test(val)) {
      return true;
    }
  }
  return false;
}

/**
 * Return true when an element is a navigation/chrome landmark (`<header>`, `<nav>`,
 * `[role="navigation"]`, `<footer>`, `<aside>`) containing only short UI chrome
 * rather than genuine long prose (article hero, author bio, comment thread, sidebar essay).
 * Dialogs (`<dialog>`, `[role="dialog"]`, `[aria-modal="true"]`) and `<header>`/`<footer>`
 * nested inside content landmarks (`<article>`, `<main>`, `<section>`, `<aside>`) are never
 * treated as chrome.
 */
export function isShortChromeRegion(element: Element): boolean {
  if (isDialogElement(element)) return false;

  const tag = element.tagName.toUpperCase();
  const isChromeLandmark =
    CHROME_LANDMARK_TAGS.has(tag) ||
    element.getAttribute("role")?.toLowerCase() === "navigation";
  if (!isChromeLandmark) return false;

  if (
    (tag === "HEADER" || tag === "FOOTER") &&
    element.parentElement?.closest(CONTENT_LANDMARK_ANCESTOR)
  ) {
    return false;
  }

  if (tag === "HEADER" && element.querySelector("h1, h2, h3")) {
    const isSiteBanner =
      element.getAttribute("role")?.toLowerCase() === "banner" ||
      element.querySelector("nav, [role='navigation']") !== null;
    if (!isSiteBanner) return false;
  }

  let textLength = 0;
  let wordCount = 0;
  let maxParagraphChars = 0;
  let maxParagraphWords = 0;
  let exceeded = false;

  const recordSegment = (raw: string): void => {
    const normalized = raw.replace(/\s+/g, " ").trim();
    if (!normalized || SEPARATOR_ONLY_TEXT_RE.test(normalized)) return;
    const chars = weightedCharLength(normalized);
    const words = countWords(normalized);
    textLength += chars;
    wordCount += words;
    if (chars > maxParagraphChars) maxParagraphChars = chars;
    if (words > maxParagraphWords) maxParagraphWords = words;
    if (
      textLength > MAX_CHROME_TEXT_LENGTH ||
      wordCount > MAX_CHROME_WORD_COUNT ||
      maxParagraphChars > MAX_CHROME_PARAGRAPH_CHARS ||
      maxParagraphWords > MAX_CHROME_PARAGRAPH_WORDS
    ) {
      exceeded = true;
    }
  };

  const walk = (container: Element): string => {
    if (exceeded) return "";
    const splitInteractiveChildren = !hasDirectNonWhitespaceText(container);
    let buffer = "";

    const flush = (): void => {
      if (buffer) {
        recordSegment(buffer);
        buffer = "";
      }
    };

    for (let child = container.firstChild; child; child = child.nextSibling) {
      if (exceeded) return "";
      if (child.nodeType === 3) {
        buffer += child.nodeValue ?? "";
        continue;
      }
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      const childTag = el.tagName.toUpperCase();
      if (
        CHROME_SKIP_TAGS.has(childTag) ||
        isQuickHidden(el) ||
        el.getAttribute("aria-hidden")?.toLowerCase() === "true"
      ) {
        continue;
      }
      const imt = el.getAttribute("data-imt");
      if (imt !== null && imt !== "source") continue;

      if (isDialogElement(el)) {
        // Never swallow a modal dialog nested inside a chrome container.
        exceeded = true;
        return "";
      }

      if (
        CHROME_BLOCK_BOUNDARY_TAGS.has(childTag) ||
        (splitInteractiveChildren &&
          (childTag === "A" || childTag === "BUTTON"))
      ) {
        flush();
        const nested = walk(el);
        if (nested) recordSegment(nested);
        continue;
      }

      buffer += walk(el);
    }

    return buffer;
  };

  const remainder = walk(element);
  if (!exceeded && remainder) {
    recordSegment(remainder);
  }

  return !exceeded;
}

interface ContentMetrics {
  score: number;
  textLength: number;
}

function normalizedText(element: Element): string {
  return (element.textContent ?? "").replace(/\s+/g, " ").trim();
}

function isQuickHidden(element: Element): boolean {
  if (element.hasAttribute("hidden")) return true;
  const inlineStyle = (element as HTMLElement).style;
  return (
    inlineStyle?.display === "none" ||
    inlineStyle?.visibility === "hidden" ||
    inlineStyle?.visibility === "collapse" ||
    inlineStyle?.opacity === "0" ||
    inlineStyle?.contentVisibility === "hidden"
  );
}

function measureMainContent(element: Element): ContentMetrics {
  if (element.matches(EXCLUDED_ANCESTORS) || element.closest(EXCLUDED_ANCESTORS)) {
    return { score: 0, textLength: 0 };
  }
  if (!isElementVisible(element)) {
    return { score: 0, textLength: 0 };
  }

  let textLength = 0;
  let lastWasSpace = true;
  let linkTextLen = 0;
  let linkLastWasSpace = true;
  let descendants = 0;
  let paragraphs = 0;

  const appendNormalized = (value: string, inLink: boolean): void => {
    for (let i = 0; i < value.length; i += 1) {
      const code = value.charCodeAt(i);
      const isWs =
        code === 32 ||
        code === 9 ||
        code === 10 ||
        code === 13 ||
        code === 12 ||
        code === 160;
      if (isWs) {
        if (!lastWasSpace) {
          textLength += 1;
          lastWasSpace = true;
        }
        if (inLink && !linkLastWasSpace) {
          linkTextLen += 1;
          linkLastWasSpace = true;
        }
      } else {
        textLength += 1;
        lastWasSpace = false;
        if (inLink) {
          linkTextLen += 1;
          linkLastWasSpace = false;
        }
      }
    }
  };

  const walk = (node: Node, inLink: boolean): void => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3) {
        const value = child.nodeValue;
        if (value) appendNormalized(value, inLink);
        continue;
      }
      if (child.nodeType !== 1) continue;

      const el = child as Element;
      if (el.matches(EXCLUDED_ANCESTORS) || isQuickHidden(el)) {
        continue;
      }

      descendants += 1;
      const tag = el.tagName.toUpperCase();
      if (PROSE_PARAGRAPH_TAGS.has(tag)) {
        paragraphs += 1;
      }

      const isLink = tag === "A";
      const startLinkLen = linkTextLen;
      if (isLink && !inLink) {
        linkLastWasSpace = true;
      }
      walk(el, inLink || isLink);
      if (isLink && !inLink && linkLastWasSpace && linkTextLen > startLinkLen) {
        // Trim trailing space counted inside this <a>.
        linkTextLen -= 1;
      }
    }
  };

  walk(element, element.tagName.toUpperCase() === "A");
  if (lastWasSpace && textLength > 0) {
    textLength -= 1;
  }

  if (textLength < 40) return { score: 0, textLength };
  const linkRatio = Math.min(1, linkTextLen / textLength);
  const semanticBonus = element.matches(EXPLICIT_SELECTOR) ? 1.8 : 1;
  const score =
    (textLength *
      Math.max(0.08, 1 - linkRatio) *
      semanticBonus *
      (1 + Math.log2(paragraphs + 1))) /
    Math.sqrt(descendants + 1);
  return { score, textLength };
}

/**
 * Score prose volume while penalizing link-heavy and deeply nested chrome.
 * Walks text and element nodes directly without cloning the subtree.
 */
export function mainContentScore(element: Element): number {
  return measureMainContent(element).score;
}

function isElementVisible(element: Element): boolean {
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
      // Detached jsdom nodes may not have a usable Window.
    }
    current = current.parentElement;
  }
  return true;
}

const ZERO_CLIP_RE =
  /^rect\(\s*0(?:px)?\s*,?\s*0(?:px)?\s*,?\s*0(?:px)?\s*,?\s*0(?:px)?\s*\)$/i;

function isVisuallyHidden(element: Element): boolean {
  let current: Element | null = element;
  while (current) {
    if (
      current.classList.contains("sr-only") ||
      current.classList.contains("visually-hidden") ||
      current.classList.contains("visuallyhidden")
    ) {
      return true;
    }
    const inlineStyle = (current as HTMLElement).style;
    if (inlineStyle?.clip && ZERO_CLIP_RE.test(inlineStyle.clip.trim())) {
      return true;
    }
    try {
      const style =
        current.ownerDocument.defaultView?.getComputedStyle(current);
      if (style?.clip && ZERO_CLIP_RE.test(style.clip.trim())) {
        return true;
      }
    } catch {
      // Detached jsdom nodes may not have a usable Window.
    }
    if (typeof current.getBoundingClientRect === "function") {
      const rect = current.getBoundingClientRect();
      if (
        (rect.width > 0 || rect.height > 0) &&
        rect.width <= 1 &&
        rect.height <= 1
      ) {
        return true;
      }
    }
    current = current.parentElement;
  }
  return false;
}

function isInsideSiteHeader(element: Element): boolean {
  const header = element.closest("header");
  if (!header) return false;
  if (header.getAttribute("role")?.toLowerCase() === "banner") return true;
  if (header.querySelector("nav, [role='navigation']")) return true;
  if (element.closest("a") || element.querySelector("a")) return true;
  return false;
}

function matchesOrInsideExcluded(
  element: Element,
  excludeSelectors: readonly string[],
): boolean {
  if (!excludeSelectors.length) return false;
  for (const selector of excludeSelectors) {
    try {
      if (element.matches(selector) || element.closest(selector)) {
        return true;
      }
    } catch {
      // Ignore invalid selectors.
    }
  }
  return false;
}

/**
 * Find a visible document `<h1>` located outside and before `mainContent`
 * (e.g. a hero/entry headline sitting above `<article>`), ignoring headings
 * inside navigation/chrome or excluded selectors.
 */
export function findMainHeadline(
  root: Document | Element,
  mainContent: Element,
  excludeSelectors: readonly string[] = [],
): Element | null {
  const scope = root instanceof Document ? root.body : root;
  if (!scope || mainContent === scope) return null;

  // If the main container already holds a visible <h1>, leave outside mastheads alone.
  for (const inside of mainContent.querySelectorAll("h1")) {
    if (
      normalizedText(inside).length > 0 &&
      isElementVisible(inside) &&
      !isVisuallyHidden(inside)
    ) {
      return null;
    }
  }

  let best: Element | null = null;
  for (const heading of scope.querySelectorAll("h1")) {
    if (mainContent.contains(heading) || heading.contains(mainContent)) {
      continue;
    }
    const relation = heading.compareDocumentPosition(mainContent);
    if ((relation & Node.DOCUMENT_POSITION_FOLLOWING) === 0) continue;
    if (heading.matches(EXCLUDED_ANCESTORS) || heading.closest(EXCLUDED_ANCESTORS)) {
      continue;
    }
    if (isInsideSiteHeader(heading)) continue;
    if (matchesOrInsideExcluded(heading, excludeSelectors)) continue;
    if (!isElementVisible(heading) || isVisuallyHidden(heading)) continue;
    if (normalizedText(heading).length === 0) continue;
    best = heading;
  }

  return best;
}

function countTopLevelSubstantialArticles(
  container: Element,
  metricsOf: (el: Element) => ContentMetrics,
): number {
  let count = 0;
  for (const article of container.querySelectorAll("article")) {
    const parentArticle = article.parentElement?.closest("article");
    if (parentArticle && container.contains(parentArticle)) {
      continue;
    }
    if (metricsOf(article).score > 0) {
      count += 1;
      if (count >= 2) return count;
    }
  }
  return count;
}

function countDirectSubstantialArticles(
  container: Element,
  metricsOf: (el: Element) => ContentMetrics,
): number {
  let count = 0;
  for (const child of Array.from(container.children)) {
    if (child.tagName.toUpperCase() !== "ARTICLE") continue;
    if (metricsOf(child).score > 0) {
      count += 1;
      if (count >= 2) return count;
    }
  }
  return count;
}

/** Find the most likely page-prose container. */
export function findMainContent(root: Document | Element): Element | null {
  const scope = root instanceof Document ? root.body : root;
  if (!scope) return null;

  const metricsCache = new Map<Element, ContentMetrics>();
  const metricsOf = (el: Element): ContentMetrics => {
    let cached = metricsCache.get(el);
    if (!cached) {
      cached = measureMainContent(el);
      metricsCache.set(el, cached);
    }
    return cached;
  };

  const candidates = [
    ...(scope.matches(CANDIDATE_SELECTOR) ? [scope] : []),
    ...scope.querySelectorAll(CANDIDATE_SELECTOR),
  ];
  let best: Element | null = null;
  let bestScore = 0;
  for (const candidate of candidates) {
    const { score } = metricsOf(candidate);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  if (!best) return null;

  // Prevent single-article collapse: if a visible <main> / [role="main"] ancestor
  // holds multiple substantial <article> elements or substantial additional prose
  // outside the winning child, prefer the main landmark over the narrower child.
  const mainAncestor = best.matches(MAIN_LANDMARK_SELECTOR)
    ? best
    : best.parentElement?.closest(MAIN_LANDMARK_SELECTOR);
  if (
    mainAncestor &&
    mainAncestor !== best &&
    (mainAncestor === scope || scope.contains(mainAncestor))
  ) {
    const mainMetrics = metricsOf(mainAncestor);
    const bestMetrics = metricsOf(best);
    if (mainMetrics.score > 0) {
      const hasMultiArticles =
        countTopLevelSubstantialArticles(mainAncestor, metricsOf) >= 2;
      const hasSubstantialExtraProse =
        mainMetrics.textLength - bestMetrics.textLength >= 80 &&
        mainMetrics.textLength >= bestMetrics.textLength * 1.25;
      if (hasMultiArticles || hasSubstantialExtraProse) {
        return mainAncestor;
      }
    }
  }

  // If the winning element is (or sits inside) an <article>, prefer a shared
  // container holding >= 2 visible sibling <article> elements with substantial
  // text so feeds/homepages/forums don't collapse to a single card.
  const winningArticle = best.matches("article")
    ? best
    : best.closest("article");
  if (
    winningArticle &&
    (winningArticle === scope || scope.contains(winningArticle))
  ) {
    let cursor = winningArticle.parentElement;
    while (cursor && (cursor === scope || scope.contains(cursor))) {
      if (
        cursor.matches(CANDIDATE_SELECTOR) &&
        !cursor.matches("article") &&
        metricsOf(cursor).score > 0 &&
        countDirectSubstantialArticles(cursor, metricsOf) >= 2
      ) {
        return cursor;
      }
      if (cursor === scope) break;
      cursor = cursor.parentElement;
    }
  }

  return best;
}
