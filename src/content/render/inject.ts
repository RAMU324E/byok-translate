import type { Paragraph, Rule, TranslationMode } from "../../shared/types";

import themeCss from "./themes.css?raw";

export type TranslationTheme =
  | "none"
  | "underline"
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
}

export interface RenderTranslationOptions {
  mode: TranslationMode;
  theme: string;
  wrapperTag: "font";
  prefix: "smart" | "block" | "inline";
  style?: TargetStyleOptions;
  preformatted?: boolean;
  lang?: string;
}

interface SourceElementState {
  element: Element;
  wasHidden: boolean;
  hadClassAttribute: boolean;
}

interface SourceTextState {
  node: Text;
  wrapper: HTMLSpanElement;
}

interface RenderState {
  paragraph: Paragraph;
  injected: Element[];
  sourceElements: SourceElementState[];
  sourceTexts: SourceTextState[];
  useBlockPrefix: boolean;
  lineBreak?: HTMLBRElement;
  target?: HTMLElement;
  loadingHost?: Element;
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

const ORPHAN_IMT_VALUES = new Set(["br", "target", "loading", "error"]);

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
const styleStates = new WeakMap<
  Document | ShadowRoot,
  AdoptedStyleState | ElementStyleState
>();
const trackedShadowRoots = new Set<ShadowRoot>();
const lastExtraCssByDoc = new WeakMap<Document, readonly string[]>();

function isShadowRootNode(node: Node | null | undefined): node is ShadowRoot {
  return Boolean(
    node &&
      node.nodeType === 11 &&
      "host" in node &&
      (node as ShadowRoot).host instanceof Element,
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

function appendTarget(
  paragraph: Paragraph,
  target: HTMLElement,
  prefix: RenderTranslationOptions["prefix"],
  state: RenderState,
  mode: TranslationMode = "dual",
): void {
  const useBlockPrefix =
    prefix === "block" ||
    (prefix === "smart" && isBlockContainer(paragraph.container));
  state.useBlockPrefix = useBlockPrefix;
  state.target = target;

  const anchor = findInsertionAnchor(paragraph);
  ensureShadowStylesForNode(anchor.parent);
  const insertionRef = stripOrphanedSiblings(
    paragraph.container,
    anchor.nextSibling,
  );

  if (useBlockPrefix && mode !== "translation") {
    const lineBreak = paragraph.container.ownerDocument.createElement("br");
    lineBreak.dataset.imt = "br";
    anchor.parent.insertBefore(lineBreak, insertionRef);
    state.lineBreak = lineBreak;
    state.injected.push(lineBreak);
  }

  anchor.parent.insertBefore(target, insertionRef);
  state.injected.push(target);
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

  if (mode === "translation") {
    ensureSourceMarkers(state);
  }

  for (const { element, wasHidden } of state.sourceElements) {
    element.classList.toggle(
      "imt-source-hidden",
      mode === "translation" || wasHidden,
    );
  }
  for (const { wrapper } of state.sourceTexts) {
    wrapper.classList.toggle("imt-source-hidden", mode === "translation");
  }

  if (state.useBlockPrefix && state.target) {
    if (mode === "translation") {
      if (state.lineBreak) {
        state.lineBreak.remove();
        state.lineBreak = undefined;
      }
    } else if (!state.lineBreak?.isConnected && state.target.parentNode) {
      const lineBreak =
        state.lineBreak ??
        state.paragraph.container.ownerDocument.createElement("br");
      lineBreak.dataset.imt = "br";
      state.target.parentNode.insertBefore(lineBreak, state.target);
      state.lineBreak = lineBreak;
      if (!state.injected.includes(lineBreak)) {
        state.injected.push(lineBreak);
      }
    }
  }

  if (state.target && state.target.dataset.imt === "target") {
    if (!state.useBlockPrefix && mode === "dual") {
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

  state.lineBreak?.remove();
  state.lineBreak = undefined;
  state.target = undefined;
  if (state.loadingHost) {
    state.loadingHost.removeAttribute("data-imt-loading");
    state.loadingHost = undefined;
  }
  for (const element of state.injected) {
    element.remove();
  }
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
    if (wrapper.parentNode) {
      wrapper.parentNode.insertBefore(node, wrapper);
      wrapper.remove();
    }
  }

  states.delete(state);
  const containerMap = statesByContainer.get(state.paragraph.container);
  containerMap?.delete(state.paragraph.id);
  if (!containerMap || containerMap.size === 0) {
    statesByContainer.delete(state.paragraph.container);
    state.paragraph.container.removeAttribute("data-imt-id");
  } else {
    const remainingId = containerMap.keys().next().value;
    if (remainingId && state.paragraph.container.getAttribute("data-imt-id") === state.paragraph.id) {
      state.paragraph.container.setAttribute("data-imt-id", remainingId);
    }
  }
}

function createTarget(paragraph: Paragraph, dataImt: string): HTMLElement {
  const target = paragraph.container.ownerDocument.createElement("font");
  target.classList.add("imt-target");
  target.dataset.imt = dataImt;
  paragraphIdByTarget.set(target, paragraph.id);
  return target;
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
  ];
  for (const [property, value] of values) {
    if (value !== undefined) target.style.setProperty(property, value);
  }
}

/** Insert a translated fragment at the end of its paragraph container. */
export function renderTranslation(
  paragraph: Paragraph,
  fragment: DocumentFragment,
  options: RenderTranslationOptions,
): HTMLElement {
  const state = newState(paragraph);
  if (isTitleContainer(paragraph.container)) {
    const doc = paragraph.container.ownerDocument;
    state.isTitle = true;
    state.titleOriginal = state.titleOriginal ?? (doc.title || paragraph.text);
    state.titleTranslated = (fragment.textContent ?? "").trim();
    applyTitleMode(state, options.mode);
    const dummy = doc.createElement(options.wrapperTag);
    dummy.classList.add("imt-target", `imt-theme-${options.theme}`);
    dummy.dataset.imt = "target";
    dummy.textContent = state.titleTranslated;
    return dummy;
  }

  const target = paragraph.container.ownerDocument.createElement(
    options.wrapperTag,
  );
  target.classList.add("imt-target", `imt-theme-${options.theme}`);
  if (options.preformatted) target.classList.add("imt-preformatted");
  if (options.lang) target.lang = options.lang;
  target.dataset.imt = "target";
  paragraphIdByTarget.set(target, paragraph.id);
  target.append(fragment);
  applyTargetStyle(target, options.style);
  appendTarget(paragraph, target, options.prefix, state, options.mode);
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
  if (isFragileLoadingContainer(paragraph.container)) {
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
  }
}

function queryElements(
  root: Document | ShadowRoot | Element,
  selector: string,
): Element[] {
  const matches =
    root instanceof Element && root.matches(selector) ? [root] : [];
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
    '[data-imt="target"], [data-imt="loading"], [data-imt="error"], [data-imt="br"]',
  )) {
    element.remove();
  }
  for (const element of queryElements(root, "[data-imt-id]")) {
    element.removeAttribute("data-imt-id");
  }
  for (const element of queryElements(root, "[data-imt-loading]")) {
    element.removeAttribute("data-imt-loading");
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

  if (root instanceof Document || isShadowRootNode(root)) {
    removeInjectedStyles(root);
    if (root instanceof Document) {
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
  const nextThemeClass = `imt-theme-${options.theme}`;
  const managedProps = [
    "--imt-target-font",
    "--imt-target-font-size",
    "--imt-target-color",
    "--imt-target-line-height",
  ];
  for (const state of states) {
    if (!stateBelongsToRoot(root, state)) continue;
    const target = state.target;
    if (!target || target.dataset.imt !== "target") continue;
    for (const cls of [...target.classList]) {
      if (cls.startsWith("imt-theme-") && cls !== nextThemeClass) {
        target.classList.remove(cls);
      }
    }
    target.classList.add(nextThemeClass);
    for (const prop of managedProps) {
      target.style.removeProperty(prop);
    }
    applyTargetStyle(target, options.style);
  }
}

/** Toggle learning-mode blur without changing the selected translation theme. */
export function setMask(
  root: Document | ShadowRoot | Element,
  enabled: boolean,
): void {
  const element =
    root instanceof Document
      ? root.documentElement
      : isShadowRootNode(root)
        ? root.host
        : root;
  element.classList.toggle("imt-translation-mask", enabled);

  if (root instanceof Document || root instanceof Element) {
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
  if (root instanceof Document) {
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

  const view =
    root instanceof Document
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

  const document = root instanceof Document ? root : root.ownerDocument;
  const style = document.createElement("style");
  style.dataset.imt = "style";
  style.textContent = css;
  if (root instanceof Document) {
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
  const prefix =
    rule.wrapperPrefix === "block" || rule.wrapperPrefix === "inline"
      ? rule.wrapperPrefix
      : "smart";

  return renderTranslation(paragraph, fragment, {
    mode: rule.translationMode ?? "dual",
    theme: rule.theme ?? "none",
    wrapperTag: "font",
    prefix,
  });
}
