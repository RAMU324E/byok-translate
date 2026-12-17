import type { PlaceholderStyle } from "../../shared/types";
import { getInPlaceOriginalValue } from "../render/inject";

/** Result of encoding inline nodes into service-safe placeholders. */
export interface EncodedPlaceholders {
  text: string;
  placeholders: Map<string, Element>;
}

/** Optional behavior flags for encoding inline placeholders. */
export interface EncodePlaceholdersOptions {
  /**
   * When false, rich formatting wrappers (`<a>`, `<strong>`, `<em>`, `<span>`, etc.)
   * are flattened into plain text while standalone/stay-original elements (`<code>`,
   * `<math>`, `.katex`, `<img>`, etc.) are still encoded as standalone placeholders.
   */
  preserveFormattingWrappers?: boolean;
}

const VOID_TAGS = new Set([
  "AREA",
  "BASE",
  "BR",
  "COL",
  "EMBED",
  "HR",
  "IMG",
  "INPUT",
  "LINK",
  "META",
  "PARAM",
  "SOURCE",
  "TRACK",
  "WBR",
]);

const DEFAULT_STAY_ORIGINAL_TAGS = new Set([
  "CODE",
  "IMG",
  "KBD",
  "MATH",
  "MFRAC",
  "MI",
  "MN",
  "MO",
  "MROW",
  "MSQRT",
  "MSUP",
  "SAMP",
  "SEMANTICS",
  "SUB",
  "SUP",
  "TT",
]);

const FULLWIDTH_EQUIVALENTS: Readonly<Record<string, string>> = {
  "{": "[\\{｛]",
  "}": "[\\}｝]",
  "<": "[<＜]",
  ">": "[>＞]",
  "[": "[\\[［]",
  "]": "[\\]］]",
  "(": "[\\(（]",
  ")": "[\\)）]",
  "/": "[/／]",
  "@": "[@＠]",
  "#": "[#＃]",
};

interface StandaloneSpacing {
  spaceBefore: boolean;
  spaceAfter: boolean;
}

type ElementPredicate = (element: Element) => boolean;
const encodedStandaloneElements = new WeakSet<Element>();
const encodedStandaloneSpacing = new WeakMap<Element, StandaloneSpacing>();
const encodedWrapperChains = new WeakMap<Element, Element[]>();

function assertStyle(style: PlaceholderStyle): void {
  if (!style.open || !style.close) {
    throw new TypeError("Placeholder delimiters must not be empty");
  }
}

function placeholderToken(id: string, style: PlaceholderStyle): string {
  return `${style.open}${id}${style.close}`;
}

function isDefaultStandalone(element: Element): boolean {
  const tag = element.tagName.toUpperCase();
  return (
    VOID_TAGS.has(tag) ||
    DEFAULT_STAY_ORIGINAL_TAGS.has(tag) ||
    tag.startsWith("MJX-") ||
    tag.startsWith("LATEX")
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function faultTolerantDelimiterPattern(
  delimiter: string,
  allowInnerWhitespace: boolean,
): string {
  const chars = Array.from(delimiter);
  const joiner = allowInnerWhitespace ? "[ \\t]*" : "";
  return chars
    .map((ch) => FULLWIDTH_EQUIVALENTS[ch] ?? escapeRegExp(ch))
    .join(joiner);
}

function delimiterPatterns(style: PlaceholderStyle): {
  openPattern: string;
  closePattern: string;
  ws: string;
} {
  const symmetric = style.open === style.close;
  const allowWs = !symmetric;
  return {
    openPattern: faultTolerantDelimiterPattern(style.open, allowWs),
    closePattern: faultTolerantDelimiterPattern(style.close, allowWs),
    ws: allowWs ? "[ \\t]*" : "",
  };
}

function buildDecodeMatcher(style: PlaceholderStyle): RegExp {
  const { openPattern, closePattern, ws } = delimiterPatterns(style);
  return new RegExp(
    `${openPattern}${ws}([/／])?${ws}(\\d+)${ws}${closePattern}`,
    "gi",
  );
}

function escapeLiteralTokens(value: string, style: PlaceholderStyle): string {
  const { openPattern, closePattern, ws } = delimiterPatterns(style);
  const matcher = new RegExp(
    `(${openPattern}${ws})(\\\\*)((?:[/／]${ws})?\\d+${ws}${closePattern})`,
    "gi",
  );
  return value.replace(
    matcher,
    (_full, prefix: string, slashes: string, suffix: string) =>
      `${prefix}${slashes}\\${suffix}`,
  );
}

function unescapeLiteralTokens(value: string, style: PlaceholderStyle): string {
  const { openPattern, closePattern, ws } = delimiterPatterns(style);
  const matcher = new RegExp(
    `(${openPattern}${ws})(\\\\+)((?:[/／]${ws})?\\d+${ws}${closePattern})`,
    "gi",
  );
  return value.replace(
    matcher,
    (_full, prefix: string, slashes: string, suffix: string) =>
      `${prefix}${slashes.slice(1)}${suffix}`,
  );
}

const SAFE_CUSTOM_ELEMENT_WRAPPER_ATTRS = [
  "class",
  "style",
  "dir",
  "lang",
  "title",
] as const;

function stripDuplicateIds(element: Element): void {
  element.removeAttribute("id");
  for (const descendant of element.querySelectorAll("[id]")) {
    descendant.removeAttribute("id");
  }
}

/**
 * Clone an inline formatting wrapper for decoded translation output.
 * Custom Elements (tag names containing `-`) are downgraded to plain `<span>`
 * elements with only safe presentation attributes so live Web Component
 * lifecycle hooks (e.g. YouTube Polymer `connectedCallback`) do not reset or
 * wipe translated content upon insertion.
 */
function cloneInlineWrapperElement(
  source: Element,
  ownerDocument: Document,
): Element {
  if (source.tagName.includes("-")) {
    const span = ownerDocument.createElement("span");
    for (const attr of SAFE_CUSTOM_ELEMENT_WRAPPER_ATTRS) {
      const value = source.getAttribute(attr);
      if (value !== null) {
        span.setAttribute(attr, value);
      }
    }
    return span;
  }

  const clone = source.cloneNode(false) as Element;
  clone.removeAttribute("id");
  return clone;
}

interface EncodedPart {
  kind: "text" | "token";
  value: string;
  standaloneElement?: Element;
}

/** Encode rich inline nodes for translation. */
export function encode(
  nodes: readonly Node[],
  style: PlaceholderStyle,
  isStayOriginal: ElementPredicate = isDefaultStandalone,
  shouldSkip: ElementPredicate = () => false,
  options: EncodePlaceholdersOptions = {},
): EncodedPlaceholders {
  assertStyle(style);

  const preserveFormattingWrappers =
    options.preserveFormattingWrappers !== false;
  const placeholders = new Map<string, Element>();
  let nextId = 1;
  const parts: EncodedPart[] = [];

  const isStandalone = (element: Element): boolean =>
    VOID_TAGS.has(element.tagName.toUpperCase()) || isStayOriginal(element);

  const encodeNode = (node: Node): void => {
    if (node.nodeType === 3) {
      const value = getInPlaceOriginalValue(node) ?? node.nodeValue ?? "";
      if (value) parts.push({ kind: "text", value });
      return;
    }

    if (node.nodeType === 1) {
      const element = node as Element;
      if (shouldSkip(element)) return;

      if (isStandalone(element)) {
        const id = String(nextId++);
        placeholders.set(id, element);
        encodedStandaloneElements.add(element);
        encodedWrapperChains.delete(element);
        parts.push({
          kind: "token",
          value: placeholderToken(id, style),
          standaloneElement: element,
        });
        return;
      }

      if (!preserveFormattingWrappers) {
        for (const child of Array.from(element.childNodes)) {
          encodeNode(child);
        }
        return;
      }

      // Collapse redundant single-child inline wrapper chains (e.g.
      // `<span><span><strong>text</strong></span></span>`) into one placeholder
      // token so translators see `{1}text{/1}` instead of nested shell stacks.
      const chain: Element[] = [element];
      let innermost = element;
      while (true) {
        const meaningfulChildren = Array.from(innermost.childNodes).filter(
          (child) => {
            if (child.nodeType === 3) {
              const val =
                getInPlaceOriginalValue(child) ?? child.nodeValue ?? "";
              return val.length > 0;
            }
            if (child.nodeType === 1) {
              return !shouldSkip(child as Element);
            }
            return false;
          },
        );
        if (
          meaningfulChildren.length !== 1 ||
          meaningfulChildren[0]?.nodeType !== 1
        ) {
          break;
        }
        const onlyChild = meaningfulChildren[0] as Element;
        if (isStandalone(onlyChild)) {
          break;
        }
        chain.push(onlyChild);
        innermost = onlyChild;
      }

      const id = String(nextId++);
      placeholders.set(id, element);
      encodedStandaloneElements.delete(element);
      if (chain.length > 1) {
        encodedWrapperChains.set(element, chain);
      } else {
        encodedWrapperChains.delete(element);
      }

      parts.push({ kind: "token", value: placeholderToken(id, style) });
      for (const child of Array.from(innermost.childNodes)) {
        encodeNode(child);
      }
      parts.push({ kind: "token", value: placeholderToken(`/${id}`, style) });
      return;
    }

    if (node.nodeType === 11) {
      for (const child of Array.from(node.childNodes)) {
        encodeNode(child);
      }
    }
  };

  for (const node of nodes) {
    encodeNode(node);
  }

  // Record original word/space boundaries around standalone placeholders so
  // decode can restore spacing if an LLM glues Latin words directly onto them.
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (!part?.standaloneElement) continue;
    let spaceBefore = false;
    for (let left = i - 1; left >= 0; left -= 1) {
      const candidate = parts[left];
      if (candidate?.kind === "text" && candidate.value.length > 0) {
        spaceBefore = /\s$/.test(candidate.value);
        break;
      }
    }
    let spaceAfter = false;
    for (let right = i + 1; right < parts.length; right += 1) {
      const candidate = parts[right];
      if (candidate?.kind === "text" && candidate.value.length > 0) {
        spaceAfter = /^\s/.test(candidate.value);
        break;
      }
    }
    encodedStandaloneSpacing.set(part.standaloneElement, {
      spaceBefore,
      spaceAfter,
    });
  }

  // Only escape literal {digits} tokens when inline placeholders exist; plain text
  // without placeholders passes through untouched so MT engines never mangle `{\0}`.
  const shouldEscapeLiterals = placeholders.size > 0;
  const text = parts
    .map((part) =>
      shouldEscapeLiterals && part.kind === "text"
        ? escapeLiteralTokens(part.value, style)
        : part.value,
    )
    .join("");

  return {
    text,
    placeholders,
  };
}

interface DecodeFrame {
  id: string;
  element?: Element;
  outerElement?: Element;
  parent: Node;
  ignored?: boolean;
}

function unwrapFrame(frame: DecodeFrame): void {
  const outer = frame.outerElement ?? frame.element;
  const inner = frame.element;
  if (!outer || !inner) return;
  while (inner.firstChild) {
    frame.parent.insertBefore(inner.firstChild, outer);
  }
  outer.remove();
}

function lastTextChar(parent: Node): string {
  const last = parent.lastChild;
  if (!last || last.nodeType !== 3) return "";
  const val = last.nodeValue ?? "";
  return val.length > 0 ? val[val.length - 1]! : "";
}

/** Decode translated placeholder text into cloned DOM nodes. */
export function decode(
  text: string,
  placeholders: ReadonlyMap<string, Element>,
  style: PlaceholderStyle,
): DocumentFragment {
  assertStyle(style);

  const firstPlaceholder = placeholders.values().next().value as
    Element | undefined;
  const ownerDocument = firstPlaceholder?.ownerDocument ?? globalThis.document;
  if (!ownerDocument) {
    throw new Error("A document is required to decode placeholders");
  }

  const fragment = ownerDocument.createDocumentFragment();
  if (placeholders.size === 0) {
    if (text) {
      fragment.appendChild(ownerDocument.createTextNode(text));
    }
    return fragment;
  }

  const frames: DecodeFrame[] = [];
  const used = new Set<string>();
  const matcher = buildDecodeMatcher(style);

  const currentParent = (): Node =>
    frames.at(-1)?.element ?? frames.at(-1)?.parent ?? fragment;
  const appendText = (value: string): void => {
    if (!value) return;
    const finalText = unescapeLiteralTokens(value, style);
    if (finalText) {
      currentParent().appendChild(ownerDocument.createTextNode(finalText));
    }
  };
  const appendLiteral = (value: string): void => {
    if (value) {
      currentParent().appendChild(ownerDocument.createTextNode(value));
    }
  };

  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = matcher.exec(text))) {
    appendText(text.slice(cursor, match.index));
    cursor = matcher.lastIndex;

    const isClosing = Boolean(match[1]);
    const id = match[2];
    if (!id) continue;

    if (isClosing) {
      if (!placeholders.has(id)) {
        appendLiteral(match[0]);
        continue;
      }
      let frameIndex = -1;
      for (let index = frames.length - 1; index >= 0; index -= 1) {
        if (frames[index]?.id === id) {
          frameIndex = index;
          break;
        }
      }

      if (frameIndex < 0) {
        console.warn(`[imt] Dropped unmatched closing placeholder ${id}`);
        continue;
      }

      while (frames.length - 1 > frameIndex) {
        const unmatched = frames.pop();
        if (!unmatched) break;
        if (!unmatched.ignored) {
          console.warn(
            `[imt] Dropped unmatched opening placeholder ${unmatched.id}`,
          );
        }
        unwrapFrame(unmatched);
      }
      frames.pop();
      continue;
    }

    const source = placeholders.get(id);
    if (!source) {
      appendLiteral(match[0]);
      continue;
    }
    if (used.has(id)) {
      frames.push({ id, parent: currentParent(), ignored: true });
      continue;
    }

    used.add(id);
    if (
      VOID_TAGS.has(source.tagName.toUpperCase()) ||
      encodedStandaloneElements.has(source)
    ) {
      const spacing = encodedStandaloneSpacing.get(source);
      const parent = currentParent();
      if (spacing?.spaceBefore && /[A-Za-z0-9]/.test(lastTextChar(parent))) {
        parent.appendChild(ownerDocument.createTextNode(" "));
      }
      const clone = source.cloneNode(true) as Element;
      stripDuplicateIds(clone);
      parent.appendChild(clone);
      const upcoming = text.slice(cursor);
      if (spacing?.spaceAfter && /^[A-Za-z0-9]/.test(upcoming)) {
        parent.appendChild(ownerDocument.createTextNode(" "));
      }
      continue;
    }

    const chain = encodedWrapperChains.get(source);
    const parent = currentParent();
    if (chain && chain.length > 1) {
      const outerClone = cloneInlineWrapperElement(chain[0]!, ownerDocument);
      let deepest = outerClone;
      for (let i = 1; i < chain.length; i += 1) {
        const nextClone = cloneInlineWrapperElement(chain[i]!, ownerDocument);
        deepest.appendChild(nextClone);
        deepest = nextClone;
      }
      parent.appendChild(outerClone);
      frames.push({ id, element: deepest, outerElement: outerClone, parent });
      continue;
    }

    const clone = cloneInlineWrapperElement(source, ownerDocument);
    parent.appendChild(clone);
    frames.push({ id, element: clone, outerElement: clone, parent });
  }
  appendText(text.slice(cursor));

  while (frames.length) {
    const unmatched = frames.pop();
    if (!unmatched) break;
    if (!unmatched.ignored && placeholders.has(unmatched.id)) {
      console.warn(
        `[imt] Dropped unmatched opening placeholder ${unmatched.id}`,
      );
    }
    unwrapFrame(unmatched);
  }

  for (const id of placeholders.keys()) {
    if (!used.has(id)) {
      console.warn(`[imt] Translation omitted placeholder ${id}`);
    }
  }

  return fragment;
}

/** Report whether an element was encoded as an immutable standalone placeholder. */
export function isEncodedStandaloneElement(element: Element): boolean {
  return encodedStandaloneElements.has(element);
}

/** Contract-compatible encoding name retained for other workstreams. */
export const encodePlaceholders = encode;

/** Contract-compatible decoding name retained for other workstreams. */
export const decodePlaceholders = decode;
