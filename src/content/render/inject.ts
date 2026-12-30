import { isEncodedStandaloneElement } from "../extract/placeholder";
import { translationGapCss } from "../../shared/translation-gap";
import type { Paragraph, Rule, TranslationMode } from "../../shared/types";

import themeCss from "./themes.css?raw";

export type TranslationTheme =
  | "none"
  | "underline"
  | "subtleUnderline"
  | "dashed"
  | "dotted"
  | "highlight"
  | "mask"
  | "opacity"
  | "blockquote"
  | "paper"
  | "bold"
  | "italic"
  | "grey"
  | "dividingLine"
  | "wavy"
  | "marker"
  | "dashedBorder"
  | "solidBorder"
  | "thinDashed"
  | "nativeUnderline"
  | "nativeDashed"
  | "nativeDotted"
  | "weakening"
  | "blur";

export interface TargetStyleOptions {
  font?: string;
  fontSize?: string | number;
  color?: string;
  lineHeight?: string | number;
  gap?: string | number;
}

export interface RenderOptions {
  mode: TranslationMode;
  theme: string;
  wrapperTag: "font" | "span";
  prefix: "smart" | "block" | "inline" | string;
  preformatted?: boolean;
  lang?: string;
  sourceLang?: string;
  style?: TargetStyleOptions;
  blockMinTextCount?: number;
  blockMinWordCount?: number;
  wrapperSuffix?: string;
  translationOnlySelectors?: readonly string[];
}

export type RenderTranslationOptions = RenderOptions;

interface SourceElementState {
  element: Element;
  wasHidden: boolean;
  hadClassAttribute: boolean;
}

interface SourceTextState {
  node: Text;
  wrapper: HTMLSpanElement;
}

interface InPlaceSwap {
  node: Text;
  origValue: string;
  translatedValue: string;
}

interface SavedStyleProp {
  value: string;
  priority: string;
}

interface ClampedAncestorRecord {
  count: number;
  hadStyleAttr: boolean;
  webkitLineClamp: SavedStyleProp;
  lineClamp: SavedStyleProp;
  maxHeight: SavedStyleProp;
  overflowX: SavedStyleProp;
  overflowY: SavedStyleProp;
  textOverflow: SavedStyleProp;
  whiteSpace: SavedStyleProp;
  display: SavedStyleProp;
}

interface RenderState {
  paragraph: Paragraph;
  injected: Element[];
  sourceElements: SourceElementState[];
  sourceTexts: SourceTextState[];
  useBlockPrefix: boolean;
  suffixBreak: boolean;
  canInPlaceSwap: boolean;
  inPlaceActive: boolean;
  inPlaceSwaps: InPlaceSwap[];
  inPlaceTranslatedText?: string;
  preformatted?: boolean;
  mixedMode?: boolean;
  sourceLang?: string;
  lang?: string;
  translationOnlySelectors?: readonly string[];
  unlockedClamps: Element[];
  lineBreak?: HTMLBRElement;
  inlineSpace?: HTMLSpanElement;
  trailingBreak?: HTMLBRElement;
  target?: HTMLElement;
  loadingHost?: Element;
  cleanupEventForwarding?: () => void;
  isTitle?: boolean;
  titleOriginal?: string;
  titleTranslated?: string;
}

interface AdoptedStyleState {
  kind: "sheet";
  sheet: CSSStyleSheet;
}

interface ElementStyleState {
  kind: "element";
  element: HTMLStyleElement;
}

/** Tags whose default display is unconditionally block-level and rarely row-flex/multi-col grid. */
const FAST_BLOCK_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "BODY",
  "BR",
  "DD",
  "DETAILS",
  "DL",
  "DT",
  "FIELDSET",
  "FIGCAPTION",
  "FIGURE",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HGROUP",
  "HR",
  "LI",
  "NOSCRIPT",
  "OL",
  "OPTION",
  "P",
  "PRE",
  "SUMMARY",
  "TABLE",
  "TBODY",
  "TD",
  "TFOOT",
  "TH",
  "TR",
  "UL",
]);

const BLOCK_TAGS = new Set([
  ...FAST_BLOCK_TAGS,
  "CANVAS",
  "DIV",
  "FOOTER",
  "FORM",
  "HEADER",
  "MAIN",
  "NAV",
  "PICTURE",
  "SECTION",
  "SELECT",
  "SOURCE",
  "VIDEO",
]);

const INLINE_DEFAULT_TAGS = new Set([
  "A",
  "ABBR",
  "B",
  "BDI",
  "BDO",
  "BUTTON",
  "CITE",
  "CODE",
  "DATA",
  "DFN",
  "EM",
  "I",
  "KBD",
  "LABEL",
  "MARK",
  "Q",
  "S",
  "SAMP",
  "SMALL",
  "SPAN",
  "STRONG",
  "SUB",
  "SUP",
  "TIME",
  "U",
  "VAR",
]);

const ORPHAN_IMT_VALUES = new Set(["br", "space", "target", "loading", "error"]);

const BLOCK_DESCENDANT_SELECTOR =
  "div,p,section,article,aside,header,footer,main,nav,ul,ol,li,dl,dt,dd,table,thead,tbody,tfoot,tr,td,th,blockquote,pre,figure,figcaption,fieldset,form,hr,br:not([data-imt]),button,label,h1,h2,h3,h4,h5,h6";

/** Report whether an element acts as a block/run boundary separating sibling inline runs. */
export function isRunSeparatorElement(el: Element): boolean {
  if (el.hasAttribute("data-imt")) return false;
  const tag = el.tagName.toUpperCase();
  if (
    tag === "BR" ||
    tag === "BUTTON" ||
    tag === "LABEL" ||
    BLOCK_TAGS.has(tag) ||
    Boolean(el.shadowRoot)
  ) {
    return true;
  }
  const inlineDisplay = (el as HTMLElement).style?.display?.toLowerCase();
  if (inlineDisplay && BLOCK_DISPLAYS.has(inlineDisplay)) {
    return true;
  }
  const computedDisplay = getSafeComputedStyle(el)?.display?.toLowerCase();
  if (computedDisplay && BLOCK_DISPLAYS.has(computedDisplay)) {
    return true;
  }
  try {
    if (el.querySelector(BLOCK_DESCENDANT_SELECTOR) !== null) {
      return true;
    }
  } catch {
    // Ignore selector errors on unusual nodes.
  }
  return false;
}

const BLOCK_DISPLAYS = new Set([
  "block",
  "flex",
  "flow-root",
  "grid",
  "list-item",
  "table",
  "table-caption",
  "table-cell",
  "table-footer-group",
  "table-header-group",
  "table-row",
  "table-row-group",
]);

const states = new Set<RenderState>();
const statesByContainer = new WeakMap<Element, Map<string, RenderState>>();
const paragraphIdByTarget = new WeakMap<Element, string>();
const clampedAncestors = new WeakMap<Element, ClampedAncestorRecord>();
const activeInPlaceTextNodes = new WeakMap<
  Text,
  { state: RenderState; origValue: string; translatedValue: string }
>();
const styleStates = new WeakMap<
  Document | ShadowRoot,
  AdoptedStyleState | ElementStyleState
>();
const trackedShadowRoots = new Set<ShadowRoot>();
const lastExtraCssByDoc = new WeakMap<Document, readonly string[]>();

const BR_TAG_RE = /^<br\s*\/?>$/i;

const PROSE_BLOCK_TAGS = new Set([
  "P",
  "BLOCKQUOTE",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
]);

const CLAMP_SKIP_TAGS = new Set([
  "BUTTON",
  "NAV",
  "HEADER",
  "FOOTER",
  "SCRIPT",
  "STYLE",
]);

const TABLE_CELL_OR_ROW_TAGS = new Set(["TD", "TH", "TR"]);
const TABLE_CELL_OR_ROW_ROLES = new Set([
  "cell",
  "gridcell",
  "row",
  "columnheader",
  "rowheader",
]);
const TABLE_CELL_OR_ROW_SELECTOR =
  "td, th, tr, [role='cell'], [role='gridcell'], [role='row'], [role='columnheader'], [role='rowheader']";

const RTL_LANG_PREFIXES = new Set([
  "ar",
  "he",
  "fa",
  "ur",
  "iw",
  "ps",
  "sd",
  "yi",
  "ug",
]);

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;
const SENTENCE_PUNCT_RE = /[.!?。！？;；\n]/;

function isDocumentNode(node: Node | null | undefined): node is Document {
  return Boolean(node && node.nodeType === 9);
}

function isElementNode(node: Node | null | undefined): node is Element {
  return Boolean(node && node.nodeType === 1);
}

function isShadowRootNode(node: Node | null | undefined): node is ShadowRoot {
  return Boolean(
    node &&
      node.nodeType === 11 &&
      "host" in node &&
      isElementNode((node as ShadowRoot).host),
  );
}

function belongsToRoot(root: Node, node: Node): boolean {
  let current: Node | null = node;
  while (current) {
    if (current === root || root.contains(current)) return true;
    const rootNode = current.getRootNode();
    if (rootNode === root) return true;
    if (isShadowRootNode(rootNode)) {
      current = rootNode.host;
    } else {
      return false;
    }
  }
  return false;
}

function stateBelongsToRoot(root: Node, state: RenderState): boolean {
  if (belongsToRoot(root, state.paragraph.container)) return true;
  if (state.target && belongsToRoot(root, state.target)) return true;
  const firstNode = state.paragraph.nodes[0];
  if (firstNode && belongsToRoot(root, firstNode)) return true;
  return false;
}

function isMultiColumnGrid(gridTemplateColumns: string | undefined): boolean {
  if (!gridTemplateColumns) return false;
  const trimmed = gridTemplateColumns.trim();
  if (!trimmed || trimmed === "none" || trimmed === "auto") return false;
  return /\s/.test(trimmed) || /^repeat\(/i.test(trimmed);
}

function isRowFlexOrMultiColGrid(style: CSSStyleDeclaration | undefined): boolean {
  if (!style) return false;
  const display = style.display?.toLowerCase();
  if (display === "flex" || display === "inline-flex") {
    const dir = style.flexDirection?.toLowerCase() || "row";
    return dir !== "column" && dir !== "column-reverse";
  }
  if (display === "grid" || display === "inline-grid") {
    return isMultiColumnGrid(style.gridTemplateColumns);
  }
  return false;
}

function getSafeComputedStyle(element: Element): CSSStyleDeclaration | undefined {
  try {
    return element.ownerDocument.defaultView?.getComputedStyle(element);
  } catch {
    // Detached jsdom nodes may not have a usable Window.
    return undefined;
  }
}

function isNowrapStyle(
  element: Element,
  style?: CSSStyleDeclaration,
): boolean {
  const inlineWhiteSpace =
    (element as HTMLElement).style?.whiteSpace?.toLowerCase() ?? "";
  if (inlineWhiteSpace.split(/\s+/).includes("nowrap")) return true;
  const computedWhiteSpace = style?.whiteSpace?.toLowerCase() ?? "";
  if (computedWhiteSpace.split(/\s+/).includes("nowrap")) return true;
  return false;
}

function isParentFlexOrGrid(container: Element): boolean {
  const parent = container.parentElement;
  if (!parent) return false;
  const inlineDisplay = (parent as HTMLElement).style?.display?.toLowerCase();
  if (
    inlineDisplay === "flex" ||
    inlineDisplay === "inline-flex" ||
    inlineDisplay === "grid" ||
    inlineDisplay === "inline-grid"
  ) {
    return true;
  }
  const parentDisplay = getSafeComputedStyle(parent)?.display?.toLowerCase();
  return (
    parentDisplay === "flex" ||
    parentDisplay === "inline-flex" ||
    parentDisplay === "grid" ||
    parentDisplay === "inline-grid"
  );
}

function isFragileLoadingContainer(container: Element): boolean {
  const tag = container.tagName.toUpperCase();
  if (tag === "BUTTON") return true;
  const style = getSafeComputedStyle(container);
  if (isRowFlexOrMultiColGrid(style)) return true;
  if (isNowrapStyle(container, style)) return true;
  return false;
}

function isBlockContainer(container: Element): boolean {
  const tag = container.tagName.toUpperCase();
  if (tag === "BUTTON") {
    return false;
  }

  const style = getSafeComputedStyle(container);
  if (isNowrapStyle(container, style)) {
    return false;
  }
  if (isRowFlexOrMultiColGrid(style)) {
    return false;
  }

  if (INLINE_DEFAULT_TAGS.has(tag)) {
    if (isParentFlexOrGrid(container)) {
      return false;
    }
    return BLOCK_DISPLAYS.has(style?.display?.toLowerCase() ?? "");
  }

  if (BLOCK_TAGS.has(tag)) {
    return true;
  }
  return BLOCK_DISPLAYS.has(style?.display?.toLowerCase() ?? "");
}

function topChildInParent(node: Node, parent: Node): Node | null {
  let current: Node | null = node;
  while (current && current.parentNode && current.parentNode !== parent) {
    current = current.parentNode;
  }
  return current && current.parentNode === parent ? current : null;
}

/** Report whether two source-node runs overlap or occupy the same unsplit run within a container. */
export function nodesOverlap(
  a: readonly Node[],
  b: readonly Node[],
  container?: Element,
): boolean {
  if (a.length === 0 || b.length === 0) {
    return a.length === 0 && b.length === 0;
  }

  for (const nodeA of a) {
    for (const nodeB of b) {
      if (
        nodeA === nodeB ||
        (nodeA.nodeType === Node.ELEMENT_NODE && nodeA.contains(nodeB)) ||
        (nodeB.nodeType === Node.ELEMENT_NODE && nodeB.contains(nodeA))
      ) {
        return true;
      }
    }
  }

  if (!container) return false;

  const firstBRoot = b[0]?.getRootNode();
  const root: Node =
    isShadowRootNode(firstBRoot) && firstBRoot.host === container
      ? firstBRoot
      : container;

  const children = Array.from(root.childNodes);
  const collectIndices = (nodes: readonly Node[]): number[] => {
    const indices: number[] = [];
    for (const node of nodes) {
      if (!root.contains(node)) continue;
      const top = topChildInParent(node, root);
      if (!top) continue;
      const idx = children.indexOf(top as ChildNode);
      if (idx >= 0) indices.push(idx);
    }
    return indices;
  };

  const indicesA = collectIndices(a);
  if (indicesA.length === 0) {
    // All previous source nodes have been removed/replaced from this container.
    return true;
  }
  const indicesB = collectIndices(b);
  if (indicesB.length === 0) {
    return false;
  }

  const minA = Math.min(...indicesA);
  const maxA = Math.max(...indicesA);
  const minB = Math.min(...indicesB);
  const maxB = Math.max(...indicesB);
  if (minA <= maxB && minB <= maxA) {
    return true;
  }

  const gapStart = Math.min(maxA, maxB) + 1;
  const gapEnd = Math.max(minA, minB);
  for (let i = gapStart; i < gapEnd; i += 1) {
    const child = children[i];
    if (!child || child.nodeType !== Node.ELEMENT_NODE) continue;
    if (isRunSeparatorElement(child as Element)) {
      return false;
    }
  }
  return true;
}

function isTitleContainer(container: Element): boolean {
  return container.tagName.toUpperCase() === "TITLE";
}

function findInsertionAnchor(paragraph: Paragraph): {
  parent: Node;
  nextSibling: Node | null;
} {
  // Check if the paragraph's source nodes live inside a ShadowRoot while
  // container is the light-DOM host — never append into the invisible light DOM.
  const firstRoot = paragraph.nodes[0]?.getRootNode();
  const targetParent: Node =
    isShadowRootNode(firstRoot) && firstRoot.host === paragraph.container
      ? firstRoot
      : paragraph.container;

  for (let index = paragraph.nodes.length - 1; index >= 0; index -= 1) {
    let node: Node | null = paragraph.nodes[index] ?? null;
    while (node && node.parentNode && node.parentNode !== targetParent) {
      node = node.parentNode;
    }
    if (node && node.parentNode === targetParent) {
      // Skip past any already-injected extension nodes that belong to this paragraph's
      // immediate insertion point only if they are unrelated? No, our own old state
      // was already removed before newState(), so node.nextSibling is exact!
      return { parent: targetParent, nextSibling: node.nextSibling };
    }
  }

  return { parent: targetParent, nextSibling: null };
}

function ensureShadowStylesForNode(
  node: Node | null | undefined,
  extraCss?: readonly string[],
): void {
  if (!node) return;
  const rootNode = node.getRootNode();
  if (!isShadowRootNode(rootNode)) return;

  trackedShadowRoots.add(rootNode);
  const doc = rootNode.ownerDocument;
  const css = extraCss ?? lastExtraCssByDoc.get(doc) ?? [];
  injectStyles(rootNode, css);
  if (doc?.documentElement?.classList.contains("imt-translation-mask")) {
    rootNode.host.classList.add("imt-translation-mask");
  }
}

/** Ensure styles are injected into a ShadowRoot containing `node`. */
export function ensureShadowStyles(
  node: Node,
  extraCss?: readonly string[],
): void {
  ensureShadowStylesForNode(node, extraCss);
}

function stripOrphanedSiblings(
  container: Element,
  startNode: Node | null,
): Node | null {
  const ownedNodes = new Set<Node>();
  const containerMap = statesByContainer.get(container);
  if (containerMap) {
    for (const activeState of containerMap.values()) {
      for (const el of activeState.injected) {
        ownedNodes.add(el);
      }
      if (activeState.lineBreak) ownedNodes.add(activeState.lineBreak);
      if (activeState.inlineSpace) ownedNodes.add(activeState.inlineSpace);
      if (activeState.trailingBreak) ownedNodes.add(activeState.trailingBreak);
      if (activeState.target) ownedNodes.add(activeState.target);
    }
  }

  let cursor = startNode;
  while (cursor) {
    if (cursor.nodeType !== Node.ELEMENT_NODE) {
      break;
    }
    const el = cursor as Element;
    const imt = el.getAttribute("data-imt");
    if (!imt || !ORPHAN_IMT_VALUES.has(imt)) {
      break;
    }
    if (ownedNodes.has(el)) {
      break;
    }
    const next = cursor.nextSibling;
    el.remove();
    cursor = next;
  }
  return cursor;
}

function normalizePrefix(
  prefix: string | undefined,
): "smart" | "block" | "inline" {
  if (prefix === undefined) return "smart";
  if (prefix === "block" || prefix === "\n" || BR_TAG_RE.test(prefix.trim())) {
    return "block";
  }
  if (prefix === "inline" || prefix === "" || prefix === " ") {
    return "inline";
  }
  return "smart";
}

function isRtlLang(lang: string | undefined): boolean {
  if (!lang) return false;
  const primary = lang.trim().toLowerCase().split(/[-_]/)[0] ?? "";
  return RTL_LANG_PREFIXES.has(primary);
}

function shouldUseCompactInline(
  paragraph: Paragraph,
  options: RenderOptions,
): boolean {
  if (options.preformatted) return false;
  const minText = options.blockMinTextCount;
  const minWord = options.blockMinWordCount;
  if (
    (minText === undefined || minText <= 0) &&
    (minWord === undefined || minWord <= 0)
  ) {
    return false;
  }

  const trimmed = (paragraph.text ?? "").trim();
  if (!trimmed) return false;

  const hasCjk = CJK_CHAR_RE.test(trimmed);
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;

  let isShort = false;
  if (
    minText !== undefined &&
    minText > 0 &&
    minWord !== undefined &&
    minWord > 0 &&
    !hasCjk
  ) {
    isShort = trimmed.length <= minText && wordCount <= minWord;
  } else if (minText !== undefined && minText > 0) {
    isShort = trimmed.length <= minText;
  } else if (minWord !== undefined && minWord > 0 && !hasCjk) {
    isShort = wordCount <= minWord;
  }

  if (!isShort) return false;

  const tag = paragraph.container.tagName.toUpperCase();
  if (PROSE_BLOCK_TAGS.has(tag)) {
    // Keep multi-word or punctuated prose blocks (<p>, <h1>-<h6>, <blockquote>) as block lines.
    if (SENTENCE_PUNCT_RE.test(trimmed) || wordCount > 1) {
      return false;
    }
    return trimmed.length <= 12 && tag === "P";
  }

  return true;
}

function isFlexOrGridDisplay(display: string | undefined): boolean {
  if (!display) return false;
  const normalized = display.toLowerCase();
  return (
    normalized === "flex" ||
    normalized === "inline-flex" ||
    normalized === "grid" ||
    normalized === "inline-grid"
  );
}

function hasPositiveCssLength(value: string | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed === "normal" || trimmed === "0" || trimmed === "0px") {
    return false;
  }
  const match = /^(\d+(?:\.\d+)?|\.\d+)(px|em|rem|ch|%|vw|vh)$/.exec(trimmed);
  return Boolean(match && Number.parseFloat(match[1]!) > 0);
}

function hasPositiveFlexGridGap(hostEl: Element): boolean {
  const inlineStyle = (hostEl as HTMLElement).style;
  const computed = getSafeComputedStyle(hostEl);
  const display = (
    inlineStyle?.display ||
    computed?.display ||
    ""
  ).toLowerCase();
  const flexDir = (
    inlineStyle?.flexDirection ||
    computed?.flexDirection ||
    "row"
  ).toLowerCase();
  const isColumnFlex =
    (display === "flex" || display === "inline-flex") &&
    (flexDir === "column" || flexDir === "column-reverse");
  const axisGap = isColumnFlex
    ? inlineStyle?.rowGap || computed?.rowGap
    : inlineStyle?.columnGap || computed?.columnGap;
  if (hasPositiveCssLength(axisGap)) return true;
  const shorthandGap = inlineStyle?.gap || computed?.gap;
  if (shorthandGap) {
    const parts = shorthandGap.trim().split(/\s+/);
    const relevant = isColumnFlex ? parts[0] : (parts[1] ?? parts[0]);
    if (hasPositiveCssLength(relevant)) return true;
  }
  return false;
}

function hasNonImtElementSibling(parent: Element, self: Element): boolean {
  for (const child of Array.from(parent.children)) {
    if (child === self) continue;
    if (child.hasAttribute("data-imt")) continue;
    return true;
  }
  return false;
}

function isTableCellOrRowFlexItem(el: Element): boolean {
  const tag = el.tagName.toUpperCase();
  const role = el.getAttribute("role")?.toLowerCase() ?? "";
  if (TABLE_CELL_OR_ROW_TAGS.has(tag) || TABLE_CELL_OR_ROW_ROLES.has(role)) {
    return true;
  }
  try {
    if (el.closest(TABLE_CELL_OR_ROW_SELECTOR) !== null) {
      return true;
    }
  } catch {
    // Ignore selector errors on unusual nodes.
  }
  const parent = el.parentElement;
  if (!parent) return false;
  const parentStyle = getSafeComputedStyle(parent);
  if (
    isRowFlexOrMultiColGrid(parentStyle) &&
    hasNonImtElementSibling(parent, el)
  ) {
    return true;
  }
  return false;
}

function readStylePropFromAttr(
  styleAttr: string | null,
  prop: string,
): SavedStyleProp {
  if (!styleAttr) return { value: "", priority: "" };
  const escaped = prop.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|;)\\s*${escaped}\\s*:\\s*([^;]+)`, "i");
  const match = styleAttr.match(re);
  if (!match?.[1]) return { value: "", priority: "" };
  const raw = match[1].trim();
  const importantMatch = raw.match(/^(.*?)\s*!important\s*$/i);
  if (importantMatch) {
    return {
      value: (importantMatch[1] ?? "").trim(),
      priority: "important",
    };
  }
  return { value: raw, priority: "" };
}

function saveStyleProp(el: Element, prop: string): SavedStyleProp {
  const style = (el as HTMLElement).style;
  const value = style?.getPropertyValue(prop)?.trim() ?? "";
  const priority = style?.getPropertyPriority(prop) ?? "";
  if (value) return { value, priority };
  return readStylePropFromAttr(el.getAttribute("style"), prop);
}

function restoreStyleProp(
  el: Element,
  prop: string,
  saved: SavedStyleProp,
): void {
  const style = (el as HTMLElement).style;
  if (!style) return;
  if (saved.value) {
    style.setProperty(prop, saved.value, saved.priority);
  } else {
    style.removeProperty(prop);
  }
}

function parsePositiveLineClamp(value: string | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim().toLowerCase();
  if (
    !trimmed ||
    trimmed === "none" ||
    trimmed === "unset" ||
    trimmed === "initial" ||
    trimmed === "inherit"
  ) {
    return false;
  }
  const num = Number.parseInt(trimmed, 10);
  return Number.isFinite(num) && num > 0;
}

function saveOverflowAxes(el: Element): {
  overflowX: SavedStyleProp;
  overflowY: SavedStyleProp;
} {
  const savedX = saveStyleProp(el, "overflow-x");
  const savedY = saveStyleProp(el, "overflow-y");
  if (savedX.value && savedY.value) {
    return { overflowX: savedX, overflowY: savedY };
  }
  const shorthand = saveStyleProp(el, "overflow");
  if (!shorthand.value) {
    return { overflowX: savedX, overflowY: savedY };
  }
  const parts = shorthand.value.split(/\s+/).filter(Boolean);
  const shorthandX = parts[0] ?? "";
  const shorthandY = parts[1] ?? parts[0] ?? "";
  return {
    overflowX: savedX.value
      ? savedX
      : { value: shorthandX, priority: shorthand.priority },
    overflowY: savedY.value
      ? savedY
      : { value: shorthandY, priority: shorthand.priority },
  };
}

function parseBoundedMaxHeightPx(value: string | undefined): number | null {
  if (!value) return null;
  const trimmed = value.trim().toLowerCase();
  const match = /^(\d+(?:\.\d+)?|\.\d+)(px|rem|em)$/.exec(trimmed);
  if (!match) return null;
  const num = Number.parseFloat(match[1]!);
  if (!Number.isFinite(num) || num <= 0) return null;
  const unit = match[2];
  if (unit === "rem" || unit === "em") {
    return num * 16;
  }
  return num;
}

function resolveComputedLineHeight(
  el: Element,
  computed?: CSSStyleDeclaration,
): number {
  const inlineStyle = (el as HTMLElement).style;
  const rawLh = computed?.lineHeight || inlineStyle?.lineHeight || "";
  const parsedLh = parseBoundedMaxHeightPx(rawLh);
  if (parsedLh !== null && parsedLh > 0) return parsedLh;

  const rawFs = computed?.fontSize || inlineStyle?.fontSize || "";
  const parsedFs = parseBoundedMaxHeightPx(rawFs);
  const unitlessLh = /^\d+(?:\.\d+)?$/.exec(rawLh.trim());
  if (unitlessLh) {
    const mult = Number.parseFloat(unitlessLh[0]);
    if (Number.isFinite(mult) && mult > 0) {
      return mult * (parsedFs && parsedFs > 0 ? parsedFs : 16);
    }
  }
  if (parsedFs !== null && parsedFs > 0) return parsedFs * 1.35;
  return 20;
}

function isFixedMultiRowGrid(gridTemplateRows: string | undefined): boolean {
  if (!gridTemplateRows) return false;
  const trimmed = gridTemplateRows.trim();
  if (!trimmed || trimmed === "none" || trimmed === "auto") return false;
  if (!/\d+(?:\.\d+)?px\b/i.test(trimmed)) return false;
  return /\s/.test(trimmed) || /^repeat\(/i.test(trimmed);
}

interface UnlockableClampInfo {
  hasLineClamp: boolean;
  hasMaxHeightClip: boolean;
  hasEllipsisClip: boolean;
  isHiddenOverflowX: boolean;
  maxHeightPx: number | null;
  savedWebkitLineClamp: SavedStyleProp;
  savedLineClamp: SavedStyleProp;
}

function isUnunlockablePositionOverlay(
  el: Element,
  inlineStyle?: CSSStyleDeclaration,
  computed?: CSSStyleDeclaration,
): boolean {
  const position = (
    computed?.position ||
    inlineStyle?.position ||
    ""
  ).toLowerCase();
  if (position !== "absolute" && position !== "fixed") return false;
  const overflow = (
    computed?.overflow ||
    inlineStyle?.overflow ||
    ""
  ).toLowerCase();
  const overflowX = (
    computed?.overflowX ||
    inlineStyle?.overflowX ||
    ""
  ).toLowerCase();
  const overflowY = (
    computed?.overflowY ||
    inlineStyle?.overflowY ||
    ""
  ).toLowerCase();
  if (
    overflow === "hidden" ||
    overflow === "clip" ||
    overflowX === "hidden" ||
    overflowX === "clip" ||
    overflowY === "hidden" ||
    overflowY === "clip"
  ) {
    return true;
  }
  const computedLineHeight = resolveComputedLineHeight(el, computed);
  const maxAllowedHeight = Math.max(220, computedLineHeight * 6);
  const maxHeightVal = computed?.maxHeight || inlineStyle?.maxHeight || "";
  const maxHeightPx = parseBoundedMaxHeightPx(maxHeightVal);
  if (maxHeightPx !== null && maxHeightPx > 0 && maxHeightPx <= maxAllowedHeight) {
    return true;
  }
  const inlineHeightVal = inlineStyle?.height || "";
  if (
    inlineHeightVal &&
    inlineHeightVal !== "auto" &&
    parseBoundedMaxHeightPx(inlineHeightVal) !== null
  ) {
    const htmlEl = el as HTMLElement;
    if (htmlEl.scrollHeight > htmlEl.clientHeight + 2) {
      return true;
    }
  }
  return false;
}

function detectUnlockableClamp(
  el: Element,
  inlineStyle?: CSSStyleDeclaration,
  computed?: CSSStyleDeclaration,
): UnlockableClampInfo | null {
  const tag = el.tagName.toUpperCase();
  if (CLAMP_SKIP_TAGS.has(tag)) return null;
  if (isUnunlockablePositionOverlay(el, inlineStyle, computed)) return null;

  const overflow = (
    computed?.overflow ||
    inlineStyle?.overflow ||
    ""
  ).toLowerCase();
  const overflowX = (
    computed?.overflowX ||
    inlineStyle?.overflowX ||
    ""
  ).toLowerCase();
  const overflowY = (
    computed?.overflowY ||
    inlineStyle?.overflowY ||
    ""
  ).toLowerCase();

  if (
    overflowX === "auto" ||
    overflowX === "scroll" ||
    overflowY === "auto" ||
    overflowY === "scroll" ||
    overflow.includes("auto") ||
    overflow.includes("scroll")
  ) {
    return null;
  }

  const computedLineHeight = resolveComputedLineHeight(el, computed);
  const maxAllowedHeight = Math.max(220, computedLineHeight * 6);

  try {
    const rect = el.getBoundingClientRect();
    if (rect.height > Math.max(320, maxAllowedHeight + 100)) {
      return null;
    }
  } catch {
    // Ignore detached or non-rendered nodes.
  }

  const savedWebkitLineClamp = saveStyleProp(el, "-webkit-line-clamp");
  const savedLineClamp = saveStyleProp(el, "line-clamp");
  const computedWebkitLineClamp =
    computed?.getPropertyValue("-webkit-line-clamp") ?? "";
  const computedLineClamp = computed?.getPropertyValue("line-clamp") ?? "";

  const hasLineClamp =
    parsePositiveLineClamp(computedWebkitLineClamp) ||
    parsePositiveLineClamp(computedLineClamp) ||
    parsePositiveLineClamp(savedWebkitLineClamp.value) ||
    parsePositiveLineClamp(savedLineClamp.value);

  const isHiddenOverflowY =
    overflow === "hidden" ||
    overflow === "clip" ||
    overflowY === "hidden" ||
    overflowY === "clip";
  const isHiddenOverflowX =
    overflow === "hidden" || overflowX === "hidden";

  const maxHeightVal = computed?.maxHeight || inlineStyle?.maxHeight || "";
  const maxHeightPx = parseBoundedMaxHeightPx(maxHeightVal);
  const hasMaxHeightClip =
    isHiddenOverflowY &&
    maxHeightPx !== null &&
    maxHeightPx > 0 &&
    maxHeightPx <= maxAllowedHeight;

  const textOverflow = (
    computed?.textOverflow ||
    inlineStyle?.textOverflow ||
    ""
  ).toLowerCase();
  const isNowrap = isNowrapStyle(el, computed);
  const isBlockHeadingOrCardTitle =
    tag !== "BUTTON" &&
    tag !== "A" &&
    !isRowFlexOrMultiColGrid(computed) &&
    (BLOCK_TAGS.has(tag) ||
      BLOCK_DISPLAYS.has(
        (computed?.display || inlineStyle?.display || "").toLowerCase(),
      ));
  const hasEllipsisClip =
    textOverflow === "ellipsis" &&
    isNowrap &&
    isBlockHeadingOrCardTitle &&
    !isTableCellOrRowFlexItem(el);

  if (!hasLineClamp && !hasMaxHeightClip && !hasEllipsisClip) {
    return null;
  }

  return {
    hasLineClamp,
    hasMaxHeightClip,
    hasEllipsisClip,
    isHiddenOverflowX,
    maxHeightPx,
    savedWebkitLineClamp,
    savedLineClamp,
  };
}

function hasUnunlockableConstrainedContainer(
  container: Element,
  translationOnlySelectors?: readonly string[],
): boolean {
  if (translationOnlySelectors && translationOnlySelectors.length > 0) {
    for (const selector of translationOnlySelectors) {
      const trimmed = selector.trim();
      if (!trimmed) continue;
      try {
        if (container.matches(trimmed) || container.closest(trimmed) !== null) {
          return true;
        }
      } catch {
        // Ignore invalid selectors cleanly.
      }
    }
  }

  const doc = container.ownerDocument;
  const containerComputed = getSafeComputedStyle(container);
  const allowsStackedDual =
    containerComputed?.getPropertyValue("--imt-stacked-dual").trim() === "1";
  let current: Element | null = container;
  for (let depth = 0; current && depth <= 3; depth += 1) {
    const el: Element = current;
    if (el === doc.body || el === doc.documentElement) {
      break;
    }
    const inlineStyle = (el as HTMLElement).style;
    const computed = getSafeComputedStyle(el);

    if (isUnunlockablePositionOverlay(el, inlineStyle, computed)) {
      return true;
    }

    // Unlockable clamped cards stay in dual mode and unlock cleanly rather than downgrading.
    if (detectUnlockableClamp(el, inlineStyle, computed) !== null) {
      current = el.parentElement;
      continue;
    }

    const overflow = (
      computed?.overflow ||
      inlineStyle?.overflow ||
      ""
    ).toLowerCase();
    const overflowX = (
      computed?.overflowX ||
      inlineStyle?.overflowX ||
      ""
    ).toLowerCase();
    const overflowY = (
      computed?.overflowY ||
      inlineStyle?.overflowY ||
      ""
    ).toLowerCase();
    const isHiddenOverflowX =
      overflow === "hidden" ||
      overflow === "clip" ||
      overflowX === "hidden" ||
      overflowX === "clip";
    const isHiddenOverflowY =
      overflow === "hidden" ||
      overflow === "clip" ||
      overflowY === "hidden" ||
      overflowY === "clip";

    // Fixed-width table cells and row-flex items that already horizontally truncate
    // their source text cannot be ellipsis-unlocked without breaking row layout;
    // downgrade to in-place translation so the translation stays visible unless
    // the site rule explicitly stacks dual translations on a dedicated second line.
    if (!allowsStackedDual && isHiddenOverflowX && isNowrapStyle(el, computed)) {
      const textOverflow = (
        computed?.textOverflow ||
        inlineStyle?.textOverflow ||
        ""
      ).toLowerCase();
      if (textOverflow === "ellipsis" && isTableCellOrRowFlexItem(el)) {
        const htmlEl = el as HTMLElement;
        if (htmlEl.scrollWidth > htmlEl.clientWidth + 2) {
          return true;
        }
      }
    }

    // Only inspect authored inline fixed height (computed height is always resolved to px in Chrome).
    const inlineHeightVal = inlineStyle?.height || "";
    if (
      isHiddenOverflowY &&
      inlineHeightVal &&
      inlineHeightVal !== "auto" &&
      parseBoundedMaxHeightPx(inlineHeightVal) !== null
    ) {
      const htmlEl = el as HTMLElement;
      if (htmlEl.scrollHeight > htmlEl.clientHeight + 2) {
        return true;
      }
    }

    // Only inspect authored inline gridTemplateRows (computed tracks resolve auto/1fr to px in Chrome).
    const display = (
      inlineStyle?.display ||
      computed?.display ||
      ""
    ).toLowerCase();
    if (display === "grid" || display === "inline-grid") {
      if (isFixedMultiRowGrid(inlineStyle?.gridTemplateRows)) {
        return true;
      }
    }

    current = el.parentElement;
  }
  return false;
}

function unlockClippedAncestors(container: Element): Element[] {
  const unlocked: Element[] = [];
  const doc = container.ownerDocument;
  let current: Element | null = container;

  for (let depth = 0; current && depth <= 3; depth += 1) {
    const el: Element = current;
    if (el === doc.body || el === doc.documentElement) {
      break;
    }

    const existing = clampedAncestors.get(el);
    if (existing) {
      existing.count += 1;
      unlocked.push(el);
      current = el.parentElement;
      continue;
    }

    const inlineStyle = (el as HTMLElement).style;
    const computed = getSafeComputedStyle(el);
    const clampInfo = detectUnlockableClamp(el, inlineStyle, computed);

    if (clampInfo) {
      const {
        hasLineClamp,
        hasMaxHeightClip,
        hasEllipsisClip,
        isHiddenOverflowX,
        maxHeightPx,
        savedWebkitLineClamp,
        savedLineClamp,
      } = clampInfo;
      const { overflowX: savedOverflowX, overflowY: savedOverflowY } =
        saveOverflowAxes(el);
      const record: ClampedAncestorRecord = {
        count: 1,
        hadStyleAttr: el.hasAttribute("style"),
        webkitLineClamp: savedWebkitLineClamp,
        lineClamp: savedLineClamp,
        maxHeight: saveStyleProp(el, "max-height"),
        overflowX: savedOverflowX,
        overflowY: savedOverflowY,
        textOverflow: saveStyleProp(el, "text-overflow"),
        whiteSpace: saveStyleProp(el, "white-space"),
        display: saveStyleProp(el, "display"),
      };
      clampedAncestors.set(el, record);

      if (inlineStyle) {
        if (hasLineClamp) {
          inlineStyle.setProperty("-webkit-line-clamp", "unset", "important");
          inlineStyle.setProperty("line-clamp", "unset", "important");
          inlineStyle.setProperty("overflow-y", "visible", "important");
          if (isHiddenOverflowX) {
            inlineStyle.setProperty("overflow-x", "visible", "important");
          }
          if (maxHeightPx !== null) {
            inlineStyle.setProperty("max-height", "none", "important");
          }
        }
        if (hasMaxHeightClip) {
          inlineStyle.setProperty("max-height", "none", "important");
          inlineStyle.setProperty("overflow-y", "visible", "important");
          if (isHiddenOverflowX) {
            inlineStyle.setProperty("overflow-x", "visible", "important");
          }
        }
        if (hasEllipsisClip) {
          inlineStyle.setProperty("white-space", "normal", "important");
          inlineStyle.setProperty("text-overflow", "clip", "important");
          inlineStyle.setProperty("overflow-x", "visible", "important");
          inlineStyle.setProperty("overflow-y", "visible", "important");
        }
      }
      el.setAttribute("data-imt-clamp-unlocked", "true");
      unlocked.push(el);
    }

    current = el.parentElement;
  }

  return unlocked;
}

function releaseClippedAncestors(elements: readonly Element[]): void {
  for (const el of elements) {
    const record = clampedAncestors.get(el);
    if (!record) continue;
    record.count -= 1;
    if (record.count > 0) continue;

    clampedAncestors.delete(el);
    restoreStyleProp(el, "-webkit-line-clamp", record.webkitLineClamp);
    restoreStyleProp(el, "line-clamp", record.lineClamp);
    restoreStyleProp(el, "max-height", record.maxHeight);
    restoreStyleProp(el, "overflow-x", record.overflowX);
    restoreStyleProp(el, "overflow-y", record.overflowY);
    restoreStyleProp(el, "text-overflow", record.textOverflow);
    restoreStyleProp(el, "white-space", record.whiteSpace);
    restoreStyleProp(el, "display", record.display);
    if (!record.hadStyleAttr && (el.getAttribute("style") ?? "").trim() === "") {
      el.removeAttribute("style");
    }
    el.removeAttribute("data-imt-clamp-unlocked");
  }
}

function syncInPlaceAttribute(container: Element): void {
  const containerMap = statesByContainer.get(container);
  let hasActiveInPlace = false;
  if (containerMap) {
    for (const s of containerMap.values()) {
      if (s.inPlaceActive) {
        hasActiveInPlace = true;
        break;
      }
    }
  }
  if (hasActiveInPlace) {
    container.setAttribute("data-imt-inplace", "true");
  } else {
    container.removeAttribute("data-imt-inplace");
  }
}

function isPureTextParagraph(
  paragraph: Paragraph,
  fragment: DocumentFragment,
): boolean {
  if (paragraph.nodes.length === 0) return false;
  for (const node of paragraph.nodes) {
    if (node.nodeType !== Node.TEXT_NODE || !node.parentNode) {
      return false;
    }
  }
  for (const child of fragment.childNodes) {
    if (child.nodeType !== Node.TEXT_NODE) {
      return false;
    }
  }
  return true;
}

const ALWAYS_SKIPPED_INPLACE_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "SVG",
  "TEXTAREA",
  "INPUT",
  "SELECT",
  "OPTION",
]);

const SOFT_STAY_ORIGINAL_INPLACE_TAGS = new Set([
  "CODE",
  "PRE",
  "KBD",
  "SAMP",
  "VAR",
  "MATH",
]);

interface AlignedTextEntry {
  node: Text;
  key: string;
  ancestorAnchorHref: string | null;
  insideProtectedStandalone: boolean;
}

function isAlwaysSkippedInPlaceElement(el: Element): boolean {
  const tag = el.tagName.toUpperCase();
  if (ALWAYS_SKIPPED_INPLACE_TAGS.has(tag)) return true;
  if (el.hasAttribute("data-imt")) return true;
  const editableAttr = el.getAttribute("contenteditable");
  if (
    editableAttr !== null &&
    editableAttr.toLowerCase() !== "false"
  ) {
    return true;
  }
  return false;
}

function isSoftSkippedInPlaceElement(el: Element): boolean {
  const tag = el.tagName.toUpperCase();
  if (SOFT_STAY_ORIGINAL_INPLACE_TAGS.has(tag)) return true;
  const translateAttr = el.getAttribute("translate")?.toLowerCase();
  if (translateAttr === "no" || el.classList.contains("notranslate")) {
    return true;
  }
  return false;
}

function hasTextInsideSoftSkipped(roots: readonly Node[]): boolean {
  const visit = (node: Node, insideSoftSkipped: boolean): boolean => {
    if (node.nodeType === Node.TEXT_NODE) {
      return insideSoftSkipped && (node.nodeValue ?? "").trim().length > 0;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return false;
    const el = node as Element;
    if (isAlwaysSkippedInPlaceElement(el)) return false;
    const nextInside = insideSoftSkipped || isSoftSkippedInPlaceElement(el);
    for (const child of el.childNodes) {
      if (visit(child, nextInside)) return true;
    }
    return false;
  };
  for (const root of roots) {
    if (visit(root, false)) return true;
  }
  return false;
}

function alignmentElementSignature(el: Element): string {
  const tag = el.tagName.toUpperCase();
  const role = el.getAttribute("role") ?? "";
  const href = el.getAttribute("href") ?? "";
  const type = el.getAttribute("type") ?? "";
  const ariaLabel = el.getAttribute("aria-label") ?? "";
  const title = el.getAttribute("title") ?? "";
  return `${tag}|${role}|${href}|${type}|${ariaLabel}|${title}`;
}

function extractAlignedTextNodes(
  roots: readonly Node[],
  skipSoftProtected: boolean,
): AlignedTextEntry[] {
  const entries: AlignedTextEntry[] = [];
  const pathCounts = new Map<string, number>();
  let rootTidx = 0;

  const walkElement = (
    el: Element,
    parentPath: string,
    inheritedHref: string | null,
    insideProtectedStandalone: boolean,
  ): void => {
    if (isAlwaysSkippedInPlaceElement(el)) return;
    if (skipSoftProtected && isSoftSkippedInPlaceElement(el)) return;
    const nextProtected =
      insideProtectedStandalone || isEncodedStandaloneElement(el);
    const sig = alignmentElementSignature(el);
    const pathSig = parentPath ? `${parentPath}>${sig}` : sig;
    const eidx = pathCounts.get(pathSig) ?? 0;
    pathCounts.set(pathSig, eidx + 1);

    const ownHref =
      el.tagName.toUpperCase() === "A" ? el.getAttribute("href") : null;
    const activeHref = ownHref && ownHref.trim() ? ownHref.trim() : inheritedHref;

    let localTidx = 0;
    for (const child of el.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        if ((child.nodeValue ?? "").trim().length > 0) {
          entries.push({
            node: child as Text,
            key: `${pathSig}|${eidx}|${localTidx}`,
            ancestorAnchorHref: activeHref,
            insideProtectedStandalone: nextProtected,
          });
          localTidx += 1;
        }
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        walkElement(child as Element, pathSig, activeHref, nextProtected);
      }
    }
  };

  for (const root of roots) {
    if (root.nodeType === Node.TEXT_NODE) {
      if ((root.nodeValue ?? "").trim().length > 0) {
        entries.push({
          node: root as Text,
          key: `ROOT|0|${rootTidx}`,
          ancestorAnchorHref: null,
          insideProtectedStandalone: false,
        });
        rootTidx += 1;
      }
    } else if (root.nodeType === Node.ELEMENT_NODE) {
      walkElement(root as Element, "", null, false);
    }
  }

  return entries;
}

function computeRichInPlacePlan(state: RenderState): InPlaceSwap[] | null {
  const target = state.target;
  if (!target || target.dataset.imt !== "target") return null;

  const targetChildren = Array.from(target.childNodes);
  // First align including CODE/KBD/.notranslate/[translate=no] so unlocked
  // inline elements keep their translated text (protected clones stay verbatim
  // because orig === tgt and applyInPlaceSwap skips no-op writes).
  let sourceEntries = extractAlignedTextNodes(state.paragraph.nodes, false);
  let targetEntries = extractAlignedTextNodes(targetChildren, false);

  // Only fall back to skipping soft-protected elements (e.g. excluded
  // `<span translate="no">` omitted during encoding) when target has no text
  // inside soft-protected wrappers that would be silently discarded.
  if (
    sourceEntries.length === 0 ||
    targetEntries.length !== sourceEntries.length
  ) {
    if (hasTextInsideSoftSkipped(targetChildren)) {
      return null;
    }
    sourceEntries = extractAlignedTextNodes(state.paragraph.nodes, true);
    targetEntries = extractAlignedTextNodes(targetChildren, true);
  }
  if (sourceEntries.length === 0) return null;
  if (targetEntries.length !== sourceEntries.length) return null;

  const targetByKey = new Map<string, AlignedTextEntry>();
  for (const entry of targetEntries) {
    if (targetByKey.has(entry.key)) return null;
    targetByKey.set(entry.key, entry);
  }

  const matched: Array<{
    src: AlignedTextEntry;
    tgt: AlignedTextEntry;
    protectedMention: boolean;
  }> = [];

  for (const src of sourceEntries) {
    if (!src.node.parentNode) return null;
    const tgt = targetByKey.get(src.key);
    if (!tgt) return null;
    const origTrimmed = (src.node.nodeValue ?? "").trim();
    const tgtTrimmed = (tgt.node.nodeValue ?? "").trim();
    if (src.insideProtectedStandalone && origTrimmed !== tgtTrimmed) {
      return null;
    }
    const protectedMention = Boolean(
      src.ancestorAnchorHref &&
        origTrimmed.startsWith("@") &&
        !tgtTrimmed.startsWith("@"),
    );
    matched.push({ src, tgt, protectedMention });
  }

  // Length-inversion safety check across all aligned text pairs.
  const srcLens = matched.map((m) => (m.src.node.nodeValue ?? "").trim().length);
  const tgtLens = matched.map((m) =>
    m.protectedMention
      ? (m.src.node.nodeValue ?? "").trim().length
      : (m.tgt.node.nodeValue ?? "").trim().length,
  );
  const maxSrcLen = Math.max(0, ...srcLens);
  const maxTgtLen = Math.max(0, ...tgtLens);
  const srcThreshold = Math.max(maxSrcLen * 0.45, 18);
  const tgtThreshold = Math.max(maxTgtLen * 0.45, 18);

  for (let i = 0; i < matched.length; i += 1) {
    for (let j = i + 1; j < matched.length; j += 1) {
      const srcDiff = srcLens[i]! - srcLens[j]!;
      const tgtDiff = tgtLens[i]! - tgtLens[j]!;
      if (
        (srcDiff > srcThreshold && tgtDiff < -tgtThreshold) ||
        (srcDiff < -srcThreshold && tgtDiff > tgtThreshold)
      ) {
        return null;
      }
    }
  }

  return matched.map(({ src, tgt, protectedMention }) => {
    const origValue = src.node.nodeValue ?? "";
    if (protectedMention) {
      return {
        node: src.node,
        origValue,
        translatedValue: origValue,
      };
    }
    let finalText = tgt.node.nodeValue ?? "";
    if (!state.preformatted && origValue.trim().length > 0) {
      const leadingWs = origValue.match(/^\s*/)?.[0] ?? "";
      const trailingWs = origValue.match(/\s*$/)?.[0] ?? "";
      if (leadingWs && !/^\s/.test(finalText)) {
        finalText = leadingWs + finalText;
      }
      if (trailingWs && !/\s$/.test(finalText)) {
        finalText = finalText + trailingWs;
      }
    }
    return {
      node: src.node,
      origValue,
      translatedValue: finalText,
    };
  });
}

function detachDualInjectedNodes(state: RenderState): void {
  if (state.lineBreak) {
    state.lineBreak.remove();
    state.injected = state.injected.filter((el) => el !== state.lineBreak);
    state.lineBreak = undefined;
  }
  if (state.inlineSpace) {
    state.inlineSpace.remove();
    state.injected = state.injected.filter((el) => el !== state.inlineSpace);
    state.inlineSpace = undefined;
  }
  if (state.trailingBreak) {
    state.trailingBreak.remove();
    state.injected = state.injected.filter((el) => el !== state.trailingBreak);
    state.trailingBreak = undefined;
  }
  if (state.target?.isConnected) {
    state.target.remove();
    state.injected = state.injected.filter((el) => el !== state.target);
  }
}

function applyInPlaceSwap(state: RenderState): boolean {
  if (state.inPlaceActive) return true;

  if (state.canInPlaceSwap) {
    const textNodes: Text[] = [];
    for (const node of state.paragraph.nodes) {
      if (node.nodeType !== Node.TEXT_NODE || !node.parentNode) {
        return false;
      }
      textNodes.push(node as Text);
    }
    if (textNodes.length === 0) return false;

    detachDualInjectedNodes(state);

    const rawTranslated =
      state.target && state.target.childElementCount === 0
        ? (state.target.textContent ?? state.inPlaceTranslatedText ?? "")
        : (state.inPlaceTranslatedText ?? "");

    const fullOrig = textNodes.map((n) => n.nodeValue ?? "").join("");
    let finalText = rawTranslated;
    if (!state.preformatted && fullOrig.trim().length > 0) {
      const leadingWs = fullOrig.match(/^\s*/)?.[0] ?? "";
      const trailingWs = fullOrig.match(/\s*$/)?.[0] ?? "";
      if (leadingWs && !/^\s/.test(finalText)) {
        finalText = leadingWs + finalText;
      }
      if (trailingWs && !/\s$/.test(finalText)) {
        finalText = finalText + trailingWs;
      }
    }

    state.inPlaceSwaps = textNodes.map((node, index) => ({
      node,
      origValue: node.nodeValue ?? "",
      translatedValue: index === 0 ? finalText : "",
    }));

    for (const swap of state.inPlaceSwaps) {
      swap.node.nodeValue = swap.translatedValue;
      activeInPlaceTextNodes.set(swap.node, {
        state,
        origValue: swap.origValue,
        translatedValue: swap.translatedValue,
      });
    }

    state.inPlaceActive = true;
    syncInPlaceAttribute(state.paragraph.container);
    return true;
  }

  // Rich-text in-place alignment path before falling back to source hiding.
  const richSwaps = computeRichInPlacePlan(state);
  if (!richSwaps || richSwaps.length === 0) return false;

  detachDualInjectedNodes(state);

  state.inPlaceSwaps = richSwaps;
  for (const swap of state.inPlaceSwaps) {
    if (swap.node.nodeValue !== swap.translatedValue) {
      swap.node.nodeValue = swap.translatedValue;
    }
    activeInPlaceTextNodes.set(swap.node, {
      state,
      origValue: swap.origValue,
      translatedValue: swap.translatedValue,
    });
  }

  state.inPlaceActive = true;
  syncInPlaceAttribute(state.paragraph.container);
  return true;
}

function restoreInPlaceSwap(state: RenderState): void {
  if (!state.inPlaceActive && state.inPlaceSwaps.length === 0) return;

  for (const swap of state.inPlaceSwaps) {
    if (activeInPlaceTextNodes.get(swap.node)?.state === state) {
      activeInPlaceTextNodes.delete(swap.node);
    }
    if (swap.node.nodeValue === swap.translatedValue) {
      swap.node.nodeValue = swap.origValue;
    }
  }

  state.inPlaceSwaps = [];
  state.inPlaceActive = false;
  syncInPlaceAttribute(state.paragraph.container);
}

function unwrapSourceMarkers(state: RenderState): void {
  for (const {
    element,
    wasHidden,
    hadClassAttribute,
  } of state.sourceElements) {
    if (!wasHidden) {
      element.classList.remove("imt-source-hidden");
      if (!hadClassAttribute && element.getAttribute("class") === "") {
        element.removeAttribute("class");
      }
    }
  }
  for (const { node, wrapper } of state.sourceTexts) {
    wrapper.classList.remove("imt-source-hidden");
    if (wrapper.parentNode) {
      wrapper.parentNode.insertBefore(node, wrapper);
      wrapper.remove();
    }
  }
  state.sourceElements = [];
  state.sourceTexts = [];
}

const INTERACTIVE_CLONE_SELECTOR =
  'a, button, [role="button"], [role="link"], [data-action], [tabindex]';

interface ForwardedMouseEvent extends MouseEvent {
  __imtForwarded?: boolean;
}

function interactiveElementSignature(el: Element): string {
  const tag = el.tagName.toUpperCase();
  const role = el.getAttribute("role") ?? "";
  const href = el.getAttribute("href") ?? "";
  const type = el.getAttribute("type") ?? "";
  const ariaLabel = el.getAttribute("aria-label") ?? "";
  const title = el.getAttribute("title") ?? "";
  const dataAction = el.getAttribute("data-action") ?? "";
  return `${tag}|${role}|${href}|${type}|${ariaLabel}|${title}|${dataAction}`;
}

function collectInteractiveElementsFromNodes(nodes: readonly Node[]): Element[] {
  const result: Element[] = [];
  const seen = new Set<Element>();
  const add = (el: Element): void => {
    if (!seen.has(el)) {
      seen.add(el);
      result.push(el);
    }
  };
  for (const node of nodes) {
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const el = node as Element;
    if (el.matches(INTERACTIVE_CLONE_SELECTOR)) add(el);
    for (const descendant of el.querySelectorAll(INTERACTIVE_CLONE_SELECTOR)) {
      add(descendant);
    }
  }
  return result;
}

function isPlainNavigatingLink(el: Element): boolean {
  if (el.tagName.toUpperCase() !== "A") return false;
  if (el.hasAttribute("data-action") || el.getAttribute("role") === "button") {
    return false;
  }
  const rawHref = el.getAttribute("href")?.trim() ?? "";
  if (!rawHref || rawHref === "#" || /^javascript:/i.test(rawHref)) {
    return false;
  }
  return true;
}

function attachInteractiveEventForwarding(state: RenderState): void {
  state.cleanupEventForwarding?.();
  state.cleanupEventForwarding = undefined;

  const target = state.target;
  if (!target || target.dataset.imt !== "target") return;

  const clones = Array.from(target.querySelectorAll(INTERACTIVE_CLONE_SELECTOR));
  if (clones.length === 0) return;

  const originals = collectInteractiveElementsFromNodes(state.paragraph.nodes);
  if (originals.length === 0) return;

  const usedOriginals = new Set<Element>();
  const cloneToOrig = new Map<Element, Element>();

  // Pass 1: exact id match.
  for (const clone of clones) {
    if (!clone.id) continue;
    const match = originals.find(
      (orig) => !usedOriginals.has(orig) && orig.id === clone.id,
    );
    if (match) {
      usedOriginals.add(match);
      cloneToOrig.set(clone, match);
    }
  }

  // Pass 2: signature match (tag|role|href|type|aria-label|title|data-action).
  for (const clone of clones) {
    if (cloneToOrig.has(clone)) continue;
    const sig = interactiveElementSignature(clone);
    const match = originals.find(
      (orig) => !usedOriginals.has(orig) && interactiveElementSignature(orig) === sig,
    );
    if (match) {
      usedOriginals.add(match);
      cloneToOrig.set(clone, match);
    }
  }

  // Pass 3: tag-index fallback.
  for (const clone of clones) {
    if (cloneToOrig.has(clone)) continue;
    const tag = clone.tagName.toUpperCase();
    const match = originals.find(
      (orig) => !usedOriginals.has(orig) && orig.tagName.toUpperCase() === tag,
    );
    if (match) {
      usedOriginals.add(match);
      cloneToOrig.set(clone, match);
    }
  }

  if (cloneToOrig.size === 0) return;

  const findMappedClone = (start: EventTarget | null): Element | null => {
    let current: Element | null =
      start instanceof Element
        ? start
        : start instanceof Node
          ? start.parentElement
          : null;
    while (current && current !== target) {
      if (cloneToOrig.has(current)) return current;
      current = current.parentElement;
    }
    return null;
  };

  const forward = (event: Event): void => {
    const mouseEvent = event as ForwardedMouseEvent;
    if (mouseEvent.__imtForwarded) return;

    const clone =
      event.type === "mouseenter" || event.type === "mouseleave"
        ? event.target instanceof Element && cloneToOrig.has(event.target)
          ? event.target
          : null
        : findMappedClone(event.target);
    if (!clone) return;

    const orig = cloneToOrig.get(clone);
    if (!orig || !orig.isConnected) return;

    if (
      event.type === "click" &&
      (mouseEvent.defaultPrevented || isPlainNavigatingLink(clone))
    ) {
      return;
    }

    const forwarded = new MouseEvent(event.type, {
      bubbles: event.bubbles,
      cancelable: event.cancelable,
      composed: event.composed,
      ctrlKey: mouseEvent.ctrlKey,
      shiftKey: mouseEvent.shiftKey,
      altKey: mouseEvent.altKey,
      metaKey: mouseEvent.metaKey,
      button: mouseEvent.button,
      buttons: mouseEvent.buttons,
      clientX: mouseEvent.clientX,
      clientY: mouseEvent.clientY,
      screenX: mouseEvent.screenX,
      screenY: mouseEvent.screenY,
    }) as ForwardedMouseEvent;
    forwarded.__imtForwarded = true;

    orig.dispatchEvent(forwarded);
    if (event.cancelable && (event.type === "click" || forwarded.defaultPrevented)) {
      event.preventDefault();
    }
    if (event.bubbles) {
      event.stopPropagation();
    }
  };

  const bubbleTypes = ["click", "mouseover", "mouseout"] as const;
  const captureTypes = ["mouseenter", "mouseleave"] as const;
  for (const type of bubbleTypes) {
    target.addEventListener(type, forward, false);
  }
  for (const type of captureTypes) {
    target.addEventListener(type, forward, true);
  }

  state.cleanupEventForwarding = () => {
    for (const type of bubbleTypes) {
      target.removeEventListener(type, forward, false);
    }
    for (const type of captureTypes) {
      target.removeEventListener(type, forward, true);
    }
  };
}

function ensureInlineSpaceBeforeTarget(
  state: RenderState,
  parent: Node,
  beforeNode: Node | null,
): void {
  if (state.inlineSpace?.isConnected) return;
  const space =
    state.inlineSpace ??
    state.paragraph.container.ownerDocument.createElement("span");
  space.dataset.imt = "space";
  space.className = "imt-inline-space notranslate";
  space.setAttribute("translate", "no");
  space.setAttribute("aria-hidden", "true");
  space.textContent = "\u00A0";
  parent.insertBefore(space, beforeNode);
  state.inlineSpace = space;
  if (!state.injected.includes(space)) {
    state.injected.push(space);
  }
}

function ensureBlockPrefix(
  state: RenderState,
  parent: Node,
  before: Node | null,
): void {
  if (state.lineBreak?.isConnected) return;
  const br =
    state.lineBreak ?? state.paragraph.container.ownerDocument.createElement("br");
  br.dataset.imt = "br";
  // Only dual results use the break as a layout marker. Errors and suffixes need real breaks.
  br.hidden = state.target?.dataset.imt === "target";
  parent.insertBefore(br, before);
  state.lineBreak = br;
  if (!state.injected.includes(br)) state.injected.push(br);
}

function nextContentSibling(node: Node): ChildNode | null {
  for (let next = node.nextSibling; next; next = next.nextSibling) {
    if (next.nodeType === Node.COMMENT_NODE) continue;
    if (next.nodeType === Node.TEXT_NODE && !next.textContent?.trim()) continue;
    return next;
  }
  return null;
}

/** Only absorb a single page break between two runs, never a double or final break. */
function hasSingleSourceBreakAfter(target: HTMLElement): boolean {
  const br = nextContentSibling(target);
  if (!isElementNode(br) || br.tagName !== "BR" || br.hasAttribute("data-imt")) {
    return false;
  }
  const after = nextContentSibling(br);
  return after !== null && !(isElementNode(after) && after.tagName === "BR");
}

function attachTargetToDom(
  state: RenderState,
  mode: TranslationMode = "dual",
): void {
  const target = state.target;
  if (!target) return;

  const anchor = findInsertionAnchor(state.paragraph);
  ensureShadowStylesForNode(anchor.parent);
  const insertionRef = stripOrphanedSiblings(
    state.paragraph.container,
    anchor.nextSibling,
  );

  if (state.useBlockPrefix && mode !== "translation") {
    ensureBlockPrefix(state, anchor.parent, insertionRef);
  } else if (
    !state.useBlockPrefix &&
    mode === "dual" &&
    target.dataset.imt === "target"
  ) {
    ensureInlineSpaceBeforeTarget(state, anchor.parent, insertionRef);
  }

  // Bare text also forms an anonymous flex/grid item next to the translation.
  const flexHostEl = isElementNode(anchor.parent)
    ? anchor.parent
    : state.paragraph.container;
  if (
    target.dataset.imt === "target" &&
    isFlexOrGridDisplay(getSafeComputedStyle(flexHostEl)?.display)
  ) {
    target.setAttribute("data-imt-flex-child", "true");
    if (hasPositiveFlexGridGap(flexHostEl)) {
      target.setAttribute("data-imt-flex-gap", "true");
    } else {
      target.removeAttribute("data-imt-flex-gap");
    }
  } else {
    target.removeAttribute("data-imt-flex-child");
    target.removeAttribute("data-imt-flex-gap");
  }

  if (!target.isConnected) {
    anchor.parent.insertBefore(target, insertionRef);
  }
  // Mark our own node so removing it (including in-place swaps) restores the page's break.
  target.toggleAttribute(
    "data-imt-absorbs-br",
    target.classList.contains("imt-block") &&
      !target.dataset.imtFlexChild &&
      hasSingleSourceBreakAfter(target),
  );
  if (!state.injected.includes(target)) {
    state.injected.push(target);
  }

  if (state.suffixBreak && mode !== "translation" && target.parentNode) {
    if (!state.trailingBreak?.isConnected) {
      const trailingBreak =
        state.trailingBreak ??
        state.paragraph.container.ownerDocument.createElement("br");
      trailingBreak.dataset.imt = "br";
      target.parentNode.insertBefore(trailingBreak, target.nextSibling);
      state.trailingBreak = trailingBreak;
      if (!state.injected.includes(trailingBreak)) {
        state.injected.push(trailingBreak);
      }
    }
  }
}

function appendTarget(
  paragraph: Paragraph,
  target: HTMLElement,
  prefix: RenderOptions["prefix"],
  state: RenderState,
  mode: TranslationMode = "dual",
  options?: RenderOptions,
): void {
  const normalizedPrefix = normalizePrefix(prefix);
  const useBlockPrefix =
    normalizedPrefix === "block" ||
    (normalizedPrefix === "smart" &&
      isBlockContainer(paragraph.container) &&
      (!options || !shouldUseCompactInline(paragraph, options)));
  state.useBlockPrefix = useBlockPrefix;
  state.target = target;
  attachTargetToDom(state, mode);
}

function getContainerStateMap(container: Element): Map<string, RenderState> {
  let map = statesByContainer.get(container);
  if (!map) {
    map = new Map<string, RenderState>();
    statesByContainer.set(container, map);
  }
  return map;
}

function newState(paragraph: Paragraph): RenderState {
  const existing = statesByContainer
    .get(paragraph.container)
    ?.get(paragraph.id);
  let preservedTitleOriginal = existing?.titleOriginal;
  if (existing) {
    clearState(existing);
  }
  const remainingMap = statesByContainer.get(paragraph.container);
  if (remainingMap) {
    for (const other of [...remainingMap.values()]) {
      if (
        isTitleContainer(paragraph.container) ||
        nodesOverlap(other.paragraph.nodes, paragraph.nodes, paragraph.container)
      ) {
        if (
          preservedTitleOriginal === undefined &&
          other.titleOriginal !== undefined
        ) {
          preservedTitleOriginal = other.titleOriginal;
        }
        clearState(other);
      }
    }
  }
  const state: RenderState = {
    paragraph,
    injected: [],
    sourceElements: [],
    sourceTexts: [],
    useBlockPrefix: false,
    suffixBreak: false,
    canInPlaceSwap: false,
    inPlaceActive: false,
    inPlaceSwaps: [],
    unlockedClamps: [],
    ...(preservedTitleOriginal !== undefined
      ? { titleOriginal: preservedTitleOriginal }
      : {}),
  };
  states.add(state);
  getContainerStateMap(paragraph.container).set(paragraph.id, state);
  return state;
}

function topLevelSourceNodes(nodes: readonly Node[]): Node[] {
  const unique = [...new Set(nodes)];
  return unique.filter(
    (node) =>
      !unique.some(
        (candidate) =>
          candidate !== node &&
          candidate.nodeType === Node.ELEMENT_NODE &&
          candidate.contains(node),
      ),
  );
}

function ensureSourceMarkers(state: RenderState): void {
  if (state.isTitle) return;
  if (state.sourceElements.length > 0 || state.sourceTexts.length > 0) {
    return;
  }

  for (const node of topLevelSourceNodes(state.paragraph.nodes)) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node as Element;
      state.sourceElements.push({
        element,
        wasHidden: element.classList.contains("imt-source-hidden"),
        hadClassAttribute: element.hasAttribute("class"),
      });
      continue;
    }

    if (node.nodeType !== Node.TEXT_NODE || !node.parentNode) {
      continue;
    }

    const text = node as Text;
    const parent = text.parentNode;
    if (!parent) {
      continue;
    }
    const wrapper = text.ownerDocument.createElement("span");
    wrapper.dataset.imt = "source";
    parent.insertBefore(wrapper, text);
    wrapper.append(text);
    state.sourceTexts.push({ node: text, wrapper });
  }
}

function applyTitleMode(state: RenderState, mode: TranslationMode): void {
  if (!state.isTitle || state.titleOriginal === undefined) return;
  const doc = state.paragraph.container.ownerDocument;
  const translated = state.titleTranslated ?? "";
  if (!translated) {
    doc.title = state.titleOriginal;
    return;
  }
  doc.title =
    mode === "translation"
      ? translated
      : `${state.titleOriginal} / ${translated}`;
}

function applyMode(state: RenderState, mode: TranslationMode): void {
  if (state.isTitle) {
    applyTitleMode(state, mode);
    return;
  }

  if (state.target && state.target.dataset.imt !== "target") {
    return;
  }

  const effectiveMode: TranslationMode = state.mixedMode ? "translation" : mode;

  if (effectiveMode === "translation") {
    if (applyInPlaceSwap(state)) {
      return;
    }
    if (state.target && !state.target.isConnected) {
      attachTargetToDom(state, "translation");
    }
    ensureSourceMarkers(state);
    for (const { element } of state.sourceElements) {
      element.classList.add("imt-source-hidden");
    }
    for (const { wrapper } of state.sourceTexts) {
      wrapper.classList.add("imt-source-hidden");
    }
    if (state.useBlockPrefix && state.lineBreak) {
      state.lineBreak.remove();
      state.injected = state.injected.filter((el) => el !== state.lineBreak);
      state.lineBreak = undefined;
    }
    if (state.inlineSpace) {
      state.inlineSpace.remove();
      state.injected = state.injected.filter((el) => el !== state.inlineSpace);
      state.inlineSpace = undefined;
    }
    if (state.trailingBreak) {
      state.trailingBreak.remove();
      state.injected = state.injected.filter((el) => el !== state.trailingBreak);
      state.trailingBreak = undefined;
    }
    if (state.target && state.target.dataset.imt === "target") {
      delete state.target.dataset.imtInline;
    }
    return;
  }

  // Dual mode: check mixedMode eligibility for paragraphs initially rendered in translation mode,
  // restore any in-place text swaps, unlock clamps if not yet unlocked, and unwrap source wrappers.
  if (
    !state.mixedMode &&
    state.inPlaceActive &&
    (state.paragraph.preferInPlace ||
      hasUnunlockableConstrainedContainer(
        state.paragraph.container,
        state.translationOnlySelectors,
      ))
  ) {
    state.mixedMode = true;
    state.paragraph.container.setAttribute("data-imt-mixed-mode", "true");
    return;
  }

  if (state.unlockedClamps.length === 0) {
    state.unlockedClamps = unlockClippedAncestors(state.paragraph.container);
  }

  if (state.inPlaceActive) {
    restoreInPlaceSwap(state);
    attachTargetToDom(state, "dual");
  }

  if (state.sourceElements.length > 0 || state.sourceTexts.length > 0) {
    unwrapSourceMarkers(state);
  }

  if (state.useBlockPrefix && state.target) {
    if (state.target.parentNode) {
      ensureBlockPrefix(state, state.target.parentNode, state.target);
    }
  } else if (
    !state.useBlockPrefix &&
    state.target &&
    state.target.dataset.imt === "target" &&
    state.target.parentNode
  ) {
    ensureInlineSpaceBeforeTarget(state, state.target.parentNode, state.target);
  }

  if (state.suffixBreak && state.target) {
    if (!state.trailingBreak?.isConnected && state.target.parentNode) {
      const trailingBreak =
        state.trailingBreak ??
        state.paragraph.container.ownerDocument.createElement("br");
      trailingBreak.dataset.imt = "br";
      state.target.parentNode.insertBefore(
        trailingBreak,
        state.target.nextSibling,
      );
      state.trailingBreak = trailingBreak;
      if (!state.injected.includes(trailingBreak)) {
        state.injected.push(trailingBreak);
      }
    }
  }

  if (state.target && state.target.dataset.imt === "target") {
    if (!state.useBlockPrefix) {
      state.target.dataset.imtInline = "true";
    } else {
      delete state.target.dataset.imtInline;
    }
  }
}

function clearState(state: RenderState): void {
  if (state.isTitle && state.titleOriginal !== undefined) {
    state.paragraph.container.ownerDocument.title = state.titleOriginal;
  }

  state.cleanupEventForwarding?.();
  state.cleanupEventForwarding = undefined;

  restoreInPlaceSwap(state);

  if (state.unlockedClamps.length > 0) {
    releaseClippedAncestors(state.unlockedClamps);
    state.unlockedClamps = [];
  }

  state.lineBreak?.remove();
  state.lineBreak = undefined;
  state.inlineSpace?.remove();
  state.inlineSpace = undefined;
  state.trailingBreak?.remove();
  state.trailingBreak = undefined;
  state.target?.remove();
  state.target = undefined;
  if (state.loadingHost) {
    state.loadingHost.removeAttribute("data-imt-loading");
    state.loadingHost = undefined;
  }
  for (const element of state.injected) {
    element.remove();
  }
  state.injected = [];
  unwrapSourceMarkers(state);

  states.delete(state);
  const containerMap = statesByContainer.get(state.paragraph.container);
  containerMap?.delete(state.paragraph.id);
  if (!containerMap || containerMap.size === 0) {
    statesByContainer.delete(state.paragraph.container);
    state.paragraph.container.removeAttribute("data-imt-id");
    state.paragraph.container.removeAttribute("data-imt-inplace");
    state.paragraph.container.removeAttribute("data-imt-mixed-mode");
  } else {
    syncInPlaceAttribute(state.paragraph.container);
    const hasMixedMode = [...containerMap.values()].some((s) => s.mixedMode);
    if (!hasMixedMode) {
      state.paragraph.container.removeAttribute("data-imt-mixed-mode");
    }
    const remainingId = containerMap.keys().next().value;
    if (
      remainingId &&
      state.paragraph.container.getAttribute("data-imt-id") ===
        state.paragraph.id
    ) {
      state.paragraph.container.setAttribute("data-imt-id", remainingId);
    }
  }
}

function createTarget(
  paragraph: Paragraph,
  dataImt: string,
  wrapperTag: "font" | "span" = "font",
): HTMLElement {
  const target = paragraph.container.ownerDocument.createElement(wrapperTag);
  target.classList.add("imt-target", "notranslate");
  target.setAttribute("translate", "no");
  target.dataset.imt = dataImt;
  paragraphIdByTarget.set(target, paragraph.id);
  return target;
}

function findDirectInnerWrapper(target: HTMLElement): HTMLSpanElement | null {
  for (const child of target.children) {
    if (
      child.localName === "span" &&
      child.getAttribute("data-imt") === "inner" &&
      child.classList.contains("imt-target-inner")
    ) {
      return child as HTMLSpanElement;
    }
  }
  return null;
}

/**
 * Keep an explicit inline child wrapper for background-painted themes (`marker`, `highlight`)
 * so per-line `box-decoration-break: clone` still hugs each text line even when `.imt-target`
 * is blockified by `.imt-preformatted`, site CSS, or flex/grid parent containers.
 */
export function syncInlinePaintInner(target: HTMLElement): void {
  const existing = findDirectInnerWrapper(target);
  if (
    target.classList.contains("imt-theme-marker") ||
    target.classList.contains("imt-theme-highlight")
  ) {
    const inner = existing ?? target.ownerDocument.createElement("span");
    if (!existing || target.childNodes.length !== 1 || target.firstChild !== existing) {
      inner.className = "imt-target-inner";
      inner.dataset.imt = "inner";
      // Editing can also leave text on either side of the original wrapper.
      if (existing) existing.replaceWith(...existing.childNodes);
      inner.append(...target.childNodes);
      target.append(inner);
    }
    if (/\r|\n/.test(inner.textContent ?? "")) {
      inner.dataset.imtMultiline = "true";
    } else {
      delete inner.dataset.imtMultiline;
    }
    return;
  }

  if (existing) {
    existing.replaceWith(...existing.childNodes);
  }
}

/** Resolve the exact paragraph id rendered into a target element (supports shared containers). */
export function getParagraphIdForTarget(target: Element): string | undefined {
  return paragraphIdByTarget.get(target);
}

function cssValue(
  value: string | number | undefined,
  numberUnit = "",
): string | undefined {
  if (value === undefined || value === "") return undefined;
  return typeof value === "number" ? `${value}${numberUnit}` : value;
}

/** Apply user-controlled target typography through extension CSS variables. */
export function applyTargetStyle(
  target: HTMLElement,
  options: TargetStyleOptions = {},
): void {
  const values: Array<[string, string | undefined]> = [
    ["--imt-target-font", cssValue(options.font)],
    ["--imt-target-font-size", cssValue(options.fontSize, "px")],
    ["--imt-target-color", cssValue(options.color)],
    ["--imt-target-line-height", cssValue(options.lineHeight)],
    ["--imt-target-gap", translationGapCss(options.gap)],
  ];
  for (const [property, value] of values) {
    if (value !== undefined) target.style.setProperty(property, value);
    else target.style.removeProperty(property);
  }
}

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

interface RgbaColor extends RgbColor {
  a: number;
}

function parseCssColor(raw: string | undefined): RgbaColor | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === "transparent" || trimmed === "inherit" || trimmed === "initial") {
    return null;
  }

  const hex = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(trimmed);
  if (hex) {
    const digits = hex[1]!;
    if (digits.length === 3 || digits.length === 4) {
      const r = Number.parseInt(digits[0]! + digits[0]!, 16);
      const g = Number.parseInt(digits[1]! + digits[1]!, 16);
      const b = Number.parseInt(digits[2]! + digits[2]!, 16);
      const a = digits.length === 4 ? Number.parseInt(digits[3]! + digits[3]!, 16) / 255 : 1;
      return { r, g, b, a };
    }
    const r = Number.parseInt(digits.slice(0, 2), 16);
    const g = Number.parseInt(digits.slice(2, 4), 16);
    const b = Number.parseInt(digits.slice(4, 6), 16);
    const a = digits.length === 8 ? Number.parseInt(digits.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }

  const rgbMatch =
    /^rgba?\(\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)(?:\s*[,/]\s*(\d+(?:\.\d+)?%?))?\s*\)$/.exec(
      trimmed,
    );
  if (rgbMatch) {
    const r = Math.max(0, Math.min(255, Math.round(Number.parseFloat(rgbMatch[1]!))));
    const g = Math.max(0, Math.min(255, Math.round(Number.parseFloat(rgbMatch[2]!))));
    const b = Math.max(0, Math.min(255, Math.round(Number.parseFloat(rgbMatch[3]!))));
    let a = 1;
    if (rgbMatch[4] !== undefined) {
      const rawAlpha = rgbMatch[4];
      a = rawAlpha.endsWith("%")
        ? Number.parseFloat(rawAlpha) / 100
        : Number.parseFloat(rawAlpha);
      a = Math.max(0, Math.min(1, Number.isFinite(a) ? a : 1));
    }
    return { r, g, b, a };
  }

  return null;
}

function channelLuminance(c255: number): number {
  const s = c255 / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminance(rgb: RgbColor): number {
  return (
    0.2126 * channelLuminance(rgb.r) +
    0.7152 * channelLuminance(rgb.g) +
    0.0722 * channelLuminance(rgb.b)
  );
}

function wcagContrastRatio(l1: number, l2: number): number {
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function rgbToHex(rgb: RgbColor): string {
  const toHex = (n: number): string =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(rgb.r)}${toHex(rgb.g)}${toHex(rgb.b)}`;
}

function resolveEffectiveBackgroundColor(container: Element): RgbColor | null {
  let current: Element | null = container;
  while (current) {
    const computed = getSafeComputedStyle(current);
    const bgStr =
      computed?.backgroundColor || (current as HTMLElement).style?.backgroundColor;
    const parsed = parseCssColor(bgStr);
    if (parsed && parsed.a >= 0.5) {
      return { r: parsed.r, g: parsed.g, b: parsed.b };
    }
    if (current.parentElement) {
      current = current.parentElement;
    } else {
      const rootNode = current.getRootNode();
      current = isShadowRootNode(rootNode) ? rootNode.host : null;
    }
  }

  try {
    const doc = container.ownerDocument;
    const prefersDark = Boolean(
      doc.defaultView?.matchMedia?.("(prefers-color-scheme: dark)")?.matches,
    );
    if (!prefersDark) return null;
    const rootStyle = getSafeComputedStyle(doc.documentElement);
    const colorScheme = (
      rootStyle?.getPropertyValue("color-scheme") ||
      rootStyle?.colorScheme ||
      doc.documentElement.style?.colorScheme ||
      ""
    ).toLowerCase();
    if (!colorScheme.includes("dark")) return null;
    const textColorStr =
      getSafeComputedStyle(container)?.color ||
      (container as HTMLElement).style?.color;
    const textRgb = parseCssColor(textColorStr);
    if (textRgb && relativeLuminance(textRgb) >= 0.45) {
      return { r: 18, g: 18, b: 18 };
    }
  } catch {
    // Ignore matchMedia / computed style errors in detached contexts.
  }
  return null;
}

function adjustColorForDarkContrast(
  color: string | undefined,
  container: Element,
): string | undefined {
  if (!color) return color;
  const fg = parseCssColor(color);
  if (!fg || fg.a < 0.5) return color;

  const bg = resolveEffectiveBackgroundColor(container);
  if (!bg) return color;

  const bgLum = relativeLuminance(bg);
  if (bgLum >= 0.2) return color;

  const fgLum = relativeLuminance(fg);
  if (wcagContrastRatio(fgLum, bgLum) >= 4.5) return color;

  let lo = 0;
  let hi = 1;
  let best: RgbColor = { r: 255, g: 255, b: 255 };
  for (let step = 0; step < 16; step += 1) {
    const mid = (lo + hi) / 2;
    const candidate: RgbColor = {
      r: Math.round(fg.r + (255 - fg.r) * mid),
      g: Math.round(fg.g + (255 - fg.g) * mid),
      b: Math.round(fg.b + (255 - fg.b) * mid),
    };
    if (wcagContrastRatio(relativeLuminance(candidate), bgLum) >= 4.5) {
      best = candidate;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return rgbToHex(best);
}

/** Insert a translated fragment at the end of its paragraph container. */
export function renderTranslation(
  paragraph: Paragraph,
  fragment: DocumentFragment,
  options: RenderOptions,
): HTMLElement {
  const state = newState(paragraph);
  if (isTitleContainer(paragraph.container)) {
    const doc = paragraph.container.ownerDocument;
    state.isTitle = true;
    state.titleOriginal = state.titleOriginal ?? (doc.title || paragraph.text);
    state.titleTranslated = (fragment.textContent ?? "").trim();
    applyTitleMode(state, options.mode);
    const dummy = createTarget(paragraph, "target", options.wrapperTag);
    dummy.classList.add(`imt-theme-${options.theme}`);
    dummy.textContent = state.titleTranslated;
    return dummy;
  }

  const rawSuffix =
    options.wrapperSuffix && options.wrapperSuffix !== "smart"
      ? options.wrapperSuffix
      : "";
  const suffixBreak = BR_TAG_RE.test(rawSuffix.trim());
  const textSuffix = suffixBreak ? "" : rawSuffix;
  const canInPlace = isPureTextParagraph(paragraph, fragment);
  const rawTranslated = `${fragment.textContent ?? ""}${textSuffix}`;

  const target = createTarget(paragraph, "target", options.wrapperTag);
  target.classList.add(`imt-theme-${options.theme}`);
  if (options.preformatted) target.classList.add("imt-preformatted");
  if (options.lang) {
    target.lang = options.lang;
    if (isRtlLang(options.lang)) {
      target.dir = "rtl";
    }
  }
  target.append(fragment);
  if (textSuffix) {
    target.append(textSuffix);
  }
  syncInlinePaintInner(target);
  const adjustedStyle: TargetStyleOptions | undefined = options.style
    ? {
        ...options.style,
        color: adjustColorForDarkContrast(options.style.color, paragraph.container),
      }
    : undefined;
  applyTargetStyle(target, adjustedStyle);

  const normalizedPrefix = normalizePrefix(options.prefix);
  const useBlockPrefix =
    normalizedPrefix === "block" ||
    (normalizedPrefix === "smart" &&
      isBlockContainer(paragraph.container) &&
      !shouldUseCompactInline(paragraph, options));

  state.useBlockPrefix = useBlockPrefix;
  // Frame geometry survives mode changes; only the dual prefix adds spacing.
  if (useBlockPrefix) target.classList.add("imt-block");
  state.suffixBreak = suffixBreak;
  state.canInPlaceSwap = canInPlace;
  state.inPlaceTranslatedText = rawTranslated;
  state.preformatted = options.preformatted;
  state.sourceLang = options.sourceLang;
  state.lang = options.lang;
  state.translationOnlySelectors = options.translationOnlySelectors;
  state.target = target;

  attachInteractiveEventForwarding(state);

  if (options.mode === "translation") {
    ensureShadowStylesForNode(paragraph.nodes[0] ?? paragraph.container);
    if (applyInPlaceSwap(state)) {
      return target;
    }
    state.unlockedClamps = unlockClippedAncestors(paragraph.container);
    attachTargetToDom(state, "translation");
    applyMode(state, "translation");
    return target;
  }

  // Per-paragraph mixedMode auto-downgrade for un-unlockable constrained containers.
  if (
    paragraph.preferInPlace ||
    hasUnunlockableConstrainedContainer(
      paragraph.container,
      options.translationOnlySelectors,
    )
  ) {
    ensureShadowStylesForNode(paragraph.nodes[0] ?? paragraph.container);
    if (applyInPlaceSwap(state)) {
      state.mixedMode = true;
      paragraph.container.setAttribute("data-imt-mixed-mode", "true");
      return target;
    }
  }

  state.unlockedClamps = unlockClippedAncestors(paragraph.container);
  attachTargetToDom(state, options.mode);
  applyMode(state, options.mode);
  return target;
}

/** Replace the current result with a loading indicator. */
export function setLoading(paragraph: Paragraph): void {
  if (isTitleContainer(paragraph.container)) {
    const state = newState(paragraph);
    state.isTitle = true;
    state.titleOriginal =
      state.titleOriginal ??
      (paragraph.container.ownerDocument.title || paragraph.text);
    return;
  }
  const state = newState(paragraph);
  if (paragraph.preferInPlace || isFragileLoadingContainer(paragraph.container)) {
    ensureShadowStylesForNode(paragraph.container);
    paragraph.container.setAttribute("data-imt-loading", "true");
    state.loadingHost = paragraph.container;
    return;
  }
  const target = createTarget(paragraph, "loading");
  target.classList.add("imt-loading");
  target.setAttribute("aria-label", "Translating");
  appendTarget(paragraph, target, "inline", state);
}

/** Replace the current result with an error message and retry button. */
export function setError(
  paragraph: Paragraph,
  message: string,
  retry: () => void,
): void {
  if (isTitleContainer(paragraph.container)) {
    removeTranslation(paragraph);
    return;
  }
  const state = newState(paragraph);
  const target = createTarget(paragraph, "error");
  target.classList.add("imt-error");
  target.append(`${message} `);

  const retryButton = paragraph.container.ownerDocument.createElement("button");
  retryButton.type = "button";
  retryButton.className = "imt-retry";
  retryButton.dataset.imt = "retry";
  retryButton.title = "Retry";
  retryButton.setAttribute("aria-label", "Retry translation");
  retryButton.textContent = "↻";
  retryButton.addEventListener("click", retry);
  target.append(retryButton);
  appendTarget(paragraph, target, "smart", state);
}

/** Remove the rendered state for one paragraph and restore its source DOM. */
export function removeTranslation(paragraph: Paragraph): void {
  const containerMap = statesByContainer.get(paragraph.container);
  const state = containerMap?.get(paragraph.id);
  if (state) {
    clearState(state);
  } else if (!containerMap || containerMap.size === 0) {
    paragraph.container.removeAttribute("data-imt-id");
    paragraph.container.removeAttribute("data-imt-inplace");
    paragraph.container.removeAttribute("data-imt-mixed-mode");
  }
}

/** Remove stale RenderStates whose container is no longer connected to the DOM. */
export function pruneDisconnectedStates(): number {
  let pruned = 0;
  for (const state of [...states]) {
    if (!state.paragraph.container.isConnected) {
      clearState(state);
      pruned += 1;
    }
  }
  for (const shadowRoot of [...trackedShadowRoots]) {
    if (!shadowRoot.host.isConnected) {
      removeInjectedStyles(shadowRoot);
      trackedShadowRoots.delete(shadowRoot);
    }
  }
  return pruned;
}

/** Report whether a paragraph still has a live, connected rendered translation in the DOM. */
export function hasConnectedRenderedTarget(paragraph: Paragraph): boolean {
  if (!paragraph.container.isConnected) {
    return false;
  }
  const containerMap = statesByContainer.get(paragraph.container);
  if (!containerMap || containerMap.size === 0) {
    return false;
  }

  let matched = containerMap.get(paragraph.id);
  if (!matched) {
    for (const candidate of containerMap.values()) {
      if (
        (isTitleContainer(paragraph.container) && candidate.isTitle) ||
        nodesOverlap(
          candidate.paragraph.nodes,
          paragraph.nodes,
          paragraph.container,
        )
      ) {
        matched = candidate;
        break;
      }
    }
  }

  if (!matched || !matched.paragraph.container.isConnected) {
    return false;
  }

  if (matched.isTitle) {
    const translated = matched.titleTranslated ?? "";
    if (!translated) return false;
    return matched.paragraph.container.ownerDocument.title.includes(translated);
  }

  if (matched.inPlaceActive) {
    return (
      matched.inPlaceSwaps.length > 0 &&
      matched.inPlaceSwaps.every(
        (swap) =>
          swap.node.isConnected && swap.node.nodeValue === swap.translatedValue,
      )
    );
  }

  return (
    matched.target?.dataset.imt === "target" &&
    matched.target.isConnected === true
  );
}

/** Report whether a Text node is currently holding an intact in-place translation swap. */
export function isActiveInPlaceTextNode(node: Node): boolean {
  return getInPlaceOriginalValue(node) !== undefined;
}

/** Return the original source text of a Text node holding an intact in-place translation swap. */
export function getInPlaceOriginalValue(node: Node): string | undefined {
  if (node.nodeType !== Node.TEXT_NODE) {
    return undefined;
  }
  const text = node as Text;
  const entry = activeInPlaceTextNodes.get(text);
  if (!entry || !entry.state.inPlaceActive) {
    return undefined;
  }
  return text.isConnected && text.nodeValue === entry.translatedValue
    ? entry.origValue
    : undefined;
}

/** Report whether a paragraph's in-place translation swap is intact and matches `currentNodes` if supplied. */
export function isIntactInPlaceParagraph(
  paragraph: Paragraph,
  currentNodes?: readonly Node[],
): boolean {
  if (!paragraph.container.isConnected) {
    return false;
  }
  const containerMap = statesByContainer.get(paragraph.container);
  if (!containerMap || containerMap.size === 0) {
    return false;
  }

  let matched = containerMap.get(paragraph.id);
  if (!matched) {
    const lookupNodes = currentNodes ?? paragraph.nodes;
    for (const candidate of containerMap.values()) {
      if (
        nodesOverlap(
          candidate.paragraph.nodes,
          lookupNodes,
          paragraph.container,
        )
      ) {
        matched = candidate;
        break;
      }
    }
  }

  if (
    !matched ||
    !matched.inPlaceActive ||
    matched.inPlaceSwaps.length === 0
  ) {
    return false;
  }

  const intact = matched.inPlaceSwaps.every(
    (swap) =>
      swap.node.isConnected && swap.node.nodeValue === swap.translatedValue,
  );
  if (!intact) {
    return false;
  }

  if (currentNodes !== undefined) {
    const trackedNodes = matched.canInPlaceSwap
      ? matched.inPlaceSwaps.map((s) => s.node)
      : matched.paragraph.nodes;
    const trackedSet = new Set<Node>(trackedNodes);
    if (currentNodes.length !== trackedSet.size) {
      return false;
    }
    const currentSet = new Set<Node>(currentNodes);
    if (currentSet.size !== trackedSet.size) {
      return false;
    }
    for (const node of currentSet) {
      if (!trackedSet.has(node)) {
        return false;
      }
    }
  }

  return true;
}

function queryElements(
  root: Document | ShadowRoot | Element,
  selector: string,
): Element[] {
  const matches =
    isElementNode(root) && root.matches(selector) ? [root] : [];
  return [...matches, ...root.querySelectorAll(selector)];
}

function removeInjectedStyles(root: Document | ShadowRoot): void {
  const styleState = styleStates.get(root);
  if (!styleState) {
    return;
  }
  if (styleState.kind === "sheet") {
    root.adoptedStyleSheets = root.adoptedStyleSheets.filter(
      (sheet) => sheet !== styleState.sheet,
    );
  } else {
    styleState.element.remove();
  }
  styleStates.delete(root);
}

function cleanDomNodesInRoot(root: Document | ShadowRoot | Element): void {
  for (const wrapper of queryElements(root, '[data-imt="source"]')) {
    wrapper.replaceWith(...wrapper.childNodes);
  }
  for (const element of queryElements(root, ".imt-source-hidden")) {
    element.classList.remove("imt-source-hidden");
    if (element.getAttribute("class") === "") {
      element.removeAttribute("class");
    }
  }
  for (const element of queryElements(
    root,
    '[data-imt="target"], [data-imt="loading"], [data-imt="error"], [data-imt="br"], [data-imt="space"]',
  )) {
    element.remove();
  }
  for (const element of queryElements(root, "[data-imt-id]")) {
    element.removeAttribute("data-imt-id");
  }
  for (const element of queryElements(root, "[data-imt-loading]")) {
    element.removeAttribute("data-imt-loading");
  }
  for (const element of queryElements(root, "[data-imt-inplace]")) {
    element.removeAttribute("data-imt-inplace");
  }
  for (const element of queryElements(root, "[data-imt-mixed-mode]")) {
    element.removeAttribute("data-imt-mixed-mode");
  }
}

/** Remove every rendered translation below a root and restore source nodes. */
export function removeAll(root: Document | ShadowRoot | Element): void {
  for (const state of [...states]) {
    if (stateBelongsToRoot(root, state)) {
      clearState(state);
    }
  }

  cleanDomNodesInRoot(root);

  for (const shadowRoot of [...trackedShadowRoots]) {
    if (!shadowRoot.host.isConnected) {
      removeInjectedStyles(shadowRoot);
      trackedShadowRoots.delete(shadowRoot);
      continue;
    }
    if (shadowRoot === root || belongsToRoot(root, shadowRoot.host)) {
      cleanDomNodesInRoot(shadowRoot);
      removeInjectedStyles(shadowRoot);
      shadowRoot.host.classList.remove("imt-translation-mask");
      trackedShadowRoots.delete(shadowRoot);
    }
  }

  if (isDocumentNode(root) || isShadowRootNode(root)) {
    removeInjectedStyles(root);
    if (isDocumentNode(root)) {
      lastExtraCssByDoc.delete(root);
    }
  }
}

/** Switch rendered paragraphs below a root between dual and translation-only mode. */
export function setMode(
  root: Document | ShadowRoot | Element,
  mode: TranslationMode,
): void {
  for (const state of states) {
    if (stateBelongsToRoot(root, state)) {
      applyMode(state, mode);
    }
  }
}

/** Live-update theme classes and typography CSS variables on already-rendered targets. */
export function updateRenderedStyles(
  root: Document | ShadowRoot | Element,
  options: { theme: string; style?: TargetStyleOptions },
): void {
  for (const state of states) {
    if (!stateBelongsToRoot(root, state)) continue;
    const target = state.target;
    if (!target || target.dataset.imt !== "target") continue;
    const nextThemeClass = `imt-theme-${options.theme}`;
    for (const cls of [...target.classList]) {
      if (cls.startsWith("imt-theme-") && cls !== nextThemeClass) {
        target.classList.remove(cls);
      }
    }
    target.classList.add(nextThemeClass);
    syncInlinePaintInner(target);
    const adjustedStyle: TargetStyleOptions | undefined = options.style
      ? {
          ...options.style,
          color: adjustColorForDarkContrast(
            options.style.color,
            state.paragraph.container,
          ),
        }
      : undefined;
    applyTargetStyle(target, adjustedStyle);
  }
}

/** Toggle learning-mode blur without changing the selected translation theme. */
export function setMask(
  root: Document | ShadowRoot | Element,
  enabled: boolean,
): void {
  const element =
    isDocumentNode(root)
      ? root.documentElement
      : isShadowRootNode(root)
        ? root.host
        : root;
  element?.classList.toggle("imt-translation-mask", enabled);

  if (isDocumentNode(root) || isElementNode(root)) {
    for (const shadowRoot of trackedShadowRoots) {
      if (!shadowRoot.host.isConnected) {
        trackedShadowRoots.delete(shadowRoot);
        continue;
      }
      if (belongsToRoot(root, shadowRoot.host)) {
        shadowRoot.host.classList.toggle("imt-translation-mask", enabled);
      }
    }
  }
}

/** Store the paragraph id on its source container. */
export function markTranslated(container: Element, id: string): void {
  if (!container.hasAttribute("data-imt-id")) {
    container.setAttribute("data-imt-id", id);
  }
}

/** Report whether a source container has a translation marker. */
export function isTranslated(container: Element): boolean {
  return container.hasAttribute("data-imt-id");
}

/** Inject base themes and optional site CSS into a document or shadow root. */
export function injectStyles(
  root: Document | ShadowRoot,
  extraCss: readonly string[] = [],
): void {
  if (isDocumentNode(root)) {
    lastExtraCssByDoc.set(root, [...extraCss]);
    for (const shadowRoot of [...trackedShadowRoots]) {
      if (!shadowRoot.host.isConnected) {
        trackedShadowRoots.delete(shadowRoot);
        continue;
      }
      if (belongsToRoot(root, shadowRoot.host)) {
        injectStyles(shadowRoot, extraCss);
      }
    }
  } else if (isShadowRootNode(root)) {
    trackedShadowRoots.add(root);
  }

  const css = [themeCss, ...extraCss].join("\n");
  const current = styleStates.get(root);
  if (current?.kind === "sheet") {
    current.sheet.replaceSync(css);
    return;
  }
  if (current?.kind === "element") {
    current.element.textContent = css;
    return;
  }

  const view = isDocumentNode(root)
    ? root.defaultView
    : root.ownerDocument.defaultView;
  const StyleSheet = view?.CSSStyleSheet;
  const canAdopt =
    "adoptedStyleSheets" in root &&
    typeof StyleSheet === "function" &&
    typeof StyleSheet.prototype.replaceSync === "function";

  if (canAdopt && StyleSheet) {
    const sheet = new StyleSheet();
    sheet.replaceSync(css);
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    styleStates.set(root, { kind: "sheet", sheet });
    return;
  }

  const doc = isDocumentNode(root) ? root : root.ownerDocument;
  const style = doc.createElement("style");
  style.dataset.imt = "style";
  style.textContent = css;
  if (isDocumentNode(root)) {
    (root.head ?? root.documentElement).append(style);
  } else {
    root.append(style);
  }
  styleStates.set(root, { kind: "element", element: style });
}

/** Phase-0 adapter for callers that still pass plain text and a rule. */
export function injectTranslation(
  paragraph: Paragraph,
  translatedText: string,
  rule: Rule,
): HTMLElement {
  const fragment = paragraph.container.ownerDocument.createDocumentFragment();
  fragment.append(translatedText);

  return renderTranslation(paragraph, fragment, {
    mode: rule.translationMode ?? "dual",
    theme: rule.theme ?? "none",
    wrapperTag: rule.targetWrapperTag === "span" ? "span" : "font",
    prefix: rule.wrapperPrefix ?? "smart",
    blockMinTextCount: rule.blockMinTextCount,
    blockMinWordCount: rule.blockMinWordCount,
    wrapperSuffix:
      rule.wrapperSuffix && rule.wrapperSuffix !== "smart"
        ? rule.wrapperSuffix
        : undefined,
  });
}
