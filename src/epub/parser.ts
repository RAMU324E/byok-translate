import { readZipEntries, sanitizeZipEntryPath } from "../shared/zip";
import {
  EpubError,
  type EpubBook,
  type EpubChapter,
  type EpubManifestItem,
  type EpubMetadata,
  type EpubParagraph,
} from "./types";

const textDecoder = new TextDecoder("utf-8", { fatal: false });

const HARMLESS_FONT_OBFUSCATION_ALGORITHMS = new Set([
  "http://www.idpf.org/2008/embedding",
  "http://ns.adobe.com/pdf/enc#rc",
]);

const XHTML_MEDIA_TYPES = new Set([
  "application/xhtml+xml",
  "text/html",
  "application/html+xml",
]);

export const TRANSLATABLE_BLOCK_TAGS = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "li",
  "blockquote",
  "figcaption",
  "dt",
  "dd",
  "caption",
]);

const NESTED_BLOCK_TAGS = new Set([
  ...TRANSLATABLE_BLOCK_TAGS,
  "div",
  "section",
  "article",
  "aside",
  "header",
  "footer",
  "nav",
  "ul",
  "ol",
  "dl",
  "table",
  "figure",
  "pre",
]);

const SKIP_ANCESTOR_TAGS = new Set([
  "head",
  "script",
  "style",
  "svg",
  "math",
  "pre",
  "code",
  "nav",
  "noscript",
  "template",
]);

const SKIP_TEXT_DESCENDANT_TAGS = new Set([
  "math",
  "svg",
  "rt",
  "rp",
  "script",
  "style",
  "noscript",
  "template",
]);

const XML_NS = "http://www.w3.org/XML/1998/namespace";

const OPAQUE_INLINE_TAGS = new Set([
  ...SKIP_TEXT_DESCENDANT_TAGS,
  "img",
  "code",
  "pre",
]);

const BARRIER_OPAQUE_TAGS = new Set([
  "math",
  "svg",
  "img",
  "code",
  "pre",
  "script",
  "style",
  "noscript",
  "template",
]);

const VERTICAL_RL_RE = /(?:-(?:webkit|epub)-)?writing-mode\s*:\s*vertical-rl\b/i;
const HORIZONTAL_TB_RE = /(?:-(?:webkit|epub)-)?writing-mode\s*:\s*horizontal-tb\b/i;
const LETTER_RE = /\p{L}/u;

function stripBom(text: string): string {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

function decodeUtf8(bytes: Uint8Array): string {
  return stripBom(textDecoder.decode(bytes));
}

function safeDecodeUriSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** Resolve a relative href (possibly URL-encoded, with ../ or #fragment) against a base directory. */
export function resolveEpubPath(baseDir: string, rawHref: string): string {
  const withoutFragment = rawHref.split("#")[0]!.split("?")[0]!.trim();
  const baseSegments = baseDir ? baseDir.split("/").filter(Boolean) : [];
  const rawSegments = withoutFragment.replace(/\\/g, "/").split("/");
  const stack = withoutFragment.startsWith("/") ? [] : [...baseSegments];

  for (const rawSeg of rawSegments) {
    const seg = safeDecodeUriSegment(rawSeg);
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (stack.length > 0) stack.pop();
      continue;
    }
    stack.push(seg);
  }
  return stack.join("/");
}

function resolveRawEpubPath(baseDir: string, rawHref: string): string {
  const withoutFragment = rawHref.split("#")[0]!.split("?")[0]!.trim();
  const baseSegments = baseDir ? baseDir.split("/").filter(Boolean) : [];
  const rawSegments = withoutFragment.replace(/\\/g, "/").split("/");
  const stack = withoutFragment.startsWith("/") ? [] : [...baseSegments];

  for (const seg of rawSegments) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (stack.length > 0) stack.pop();
      continue;
    }
    stack.push(seg);
  }
  return stack.join("/");
}

function dirnameOf(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx >= 0 ? path.slice(0, idx) : "";
}

function findEntryKey(
  entries: Map<string, Uint8Array>,
  candidates: readonly string[],
): string | null {
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (entries.has(candidate)) return candidate;
    const sanitized = sanitizeZipEntryPath(candidate);
    if (sanitized && entries.has(sanitized)) return sanitized;
  }

  const lowerMap = new Map<string, string>();
  for (const key of entries.keys()) {
    lowerMap.set(key.toLowerCase(), key);
  }
  for (const candidate of candidates) {
    if (!candidate) continue;
    const matched = lowerMap.get(candidate.toLowerCase());
    if (matched) return matched;
  }
  return null;
}

export function hasXmlParserError(doc: Document): boolean {
  if (!doc.documentElement) return true;
  if (doc.documentElement.localName === "parsererror") return true;
  if (doc.getElementsByTagName("parsererror").length > 0) return true;
  if (
    doc.getElementsByTagNameNS(
      "http://www.mozilla.org/newlayout/xml/parsererror.xml",
      "parsererror",
    ).length > 0
  ) {
    return true;
  }
  return false;
}

function elementsByLocalName(
  root: Document | Element,
  localName: string,
): Element[] {
  const target = localName.toLowerCase();
  const result: Element[] = [];
  const all = root.getElementsByTagName("*");
  for (let i = 0; i < all.length; i += 1) {
    const el = all[i]!;
    if (el.localName.toLowerCase() === target) {
      result.push(el);
    }
  }
  return result;
}

/**
 * Inspect META-INF/encryption.xml for DRM encryption.
 * Harmless IDPF / Adobe font obfuscation algorithms are explicitly allowed.
 */
export function assertNoDrmEncryption(entries: Map<string, Uint8Array>): void {
  const encKey = findEntryKey(entries, ["META-INF/encryption.xml"]);
  if (!encKey) return;

  const xml = decodeUtf8(entries.get(encKey)!);
  const doc = new DOMParser().parseFromString(xml, "application/xml");

  if (!hasXmlParserError(doc)) {
    const encryptedItems = elementsByLocalName(doc, "EncryptedData");
    for (const item of encryptedItems) {
      const methods = elementsByLocalName(item, "EncryptionMethod");
      if (methods.length === 0) {
        throw new EpubError(
          "DRM_PROTECTED",
          "This EPUB contains encrypted DRM content without a font obfuscation algorithm.",
        );
      }
      for (const method of methods) {
        const algo = (method.getAttribute("Algorithm") ?? "").trim().toLowerCase();
        if (!algo || !HARMLESS_FONT_OBFUSCATION_ALGORITHMS.has(algo)) {
          throw new EpubError(
            "DRM_PROTECTED",
            `This EPUB is protected by DRM encryption (${method.getAttribute("Algorithm") ?? "unknown"}).`,
          );
        }
      }
    }
    return;
  }

  // Fallback check for malformed encryption.xml
  const encryptedDataCount = (
    xml.match(/<\s*(?:[\w-]+:)?EncryptedData\b/gi) ?? []
  ).length;
  if (encryptedDataCount > 0) {
    const algoMatches = Array.from(
      xml.matchAll(/Algorithm\s*=\s*["']([^"']+)["']/gi),
    ).map((m) => m[1]!.trim().toLowerCase());
    if (
      algoMatches.length < encryptedDataCount ||
      algoMatches.some((algo) => !HARMLESS_FONT_OBFUSCATION_ALGORITHMS.has(algo))
    ) {
      throw new EpubError(
        "DRM_PROTECTED",
        "This EPUB is protected by DRM encryption.",
      );
    }
  }
}

/** Parse chapter XHTML with strict application/xhtml+xml first and HTML5 fallback for malformed EPUB 2. */
export function parseXhtmlDocument(xml: string): {
  doc: Document;
  wasHtmlFallback: boolean;
} {
  const cleaned = stripBom(xml).trimStart();
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(cleaned, "application/xhtml+xml");
  if (!hasXmlParserError(xmlDoc)) {
    return { doc: xmlDoc, wasHtmlFallback: false };
  }
  const htmlDoc = parser.parseFromString(cleaned, "text/html");
  return { doc: htmlDoc, wasHtmlFallback: true };
}

function hasSkippedAncestor(el: Element): boolean {
  let parent = el.parentElement;
  while (parent) {
    const tag = parent.localName.toLowerCase();
    if (SKIP_ANCESTOR_TAGS.has(tag)) return true;
    parent = parent.parentElement;
  }
  return false;
}

function containsNestedBlock(el: Element): boolean {
  const descendants = el.getElementsByTagName("*");
  for (let i = 0; i < descendants.length; i += 1) {
    const tag = descendants[i]!.localName.toLowerCase();
    if (NESTED_BLOCK_TAGS.has(tag)) {
      return true;
    }
  }
  return false;
}

function extractTextWithFilter(
  node: Node,
  skipCodeAndPre: boolean,
  parts: string[],
): void {
  if (node.nodeType === 3) {
    // TEXT_NODE
    if (node.nodeValue) parts.push(node.nodeValue);
    return;
  }
  if (node.nodeType !== 1) return; // ELEMENT_NODE
  const el = node as Element;
  const tag = el.localName.toLowerCase();
  if (SKIP_TEXT_DESCENDANT_TAGS.has(tag)) return;
  if (skipCodeAndPre && (tag === "code" || tag === "pre")) return;
  if (tag === "br") {
    parts.push(" ");
    return;
  }
  for (let child = el.firstChild; child; child = child.nextSibling) {
    extractTextWithFilter(child, skipCodeAndPre, parts);
  }
}

/** Extract clean readable text for a block element, stripping ruby annotations (<rt>/<rp>). */
export function extractCleanBlockText(el: Element): string {
  const parts: string[] = [];
  extractTextWithFilter(el, false, parts);
  return parts.join("").replace(/\s+/g, " ").trim();
}

export interface InlineTextSegment {
  nodes: ChildNode[];
  text: string;
  leadingSpace: boolean;
  trailingSpace: boolean;
}

function hasElementId(el: Element): boolean {
  return (
    el.hasAttribute("id") ||
    el.hasAttribute("xml:id") ||
    el.hasAttributeNS(XML_NS, "id")
  );
}

function isProtectedInlineElement(el: Element): boolean {
  const tag = el.localName.toLowerCase();
  return tag === "a" || tag === "math" || hasElementId(el);
}

function hasProtectedInlineDescendant(el: Element): boolean {
  const descendants = el.getElementsByTagName("*");
  for (let i = 0; i < descendants.length; i += 1) {
    if (isProtectedInlineElement(descendants[i]!)) return true;
  }
  return false;
}

function containsInlineBarrier(el: Element): boolean {
  const descendants = el.getElementsByTagName("*");
  for (let i = 0; i < descendants.length; i += 1) {
    const child = descendants[i]!;
    if (
      isProtectedInlineElement(child) ||
      BARRIER_OPAQUE_TAGS.has(child.localName.toLowerCase())
    ) {
      return true;
    }
  }
  return false;
}

function hasBoundarySiblingInBlock(
  node: ChildNode,
  blockRoot: Element,
  direction: "prev" | "next",
): boolean {
  let cur: Node | null = node;
  while (cur && cur !== blockRoot) {
    let sib = direction === "prev" ? cur.previousSibling : cur.nextSibling;
    while (sib) {
      if (
        sib.nodeType === 1 ||
        (sib.nodeType === 3 && /\S/.test(sib.nodeValue ?? ""))
      ) {
        return true;
      }
      sib = direction === "prev" ? sib.previousSibling : sib.nextSibling;
    }
    cur = cur.parentNode;
  }
  return false;
}

/**
 * Group contiguous prose (text + non-protected inline formatting such as <em>/<ruby>/<span>)
 * around protected inline nodes (<a>, <math>, [id]/[xml:id], <img>, <svg>, <code>)
 * so links/anchors/MathML survive without fragmenting sentences across formatting tags.
 */
export function inlineTextSegments(el: Element): InlineTextSegment[] {
  if (!el.firstElementChild || !hasProtectedInlineDescendant(el)) return [];
  const segments: InlineTextSegment[] = [];

  const flush = (pending: ChildNode[]): void => {
    if (pending.length === 0) return;
    const nodes = pending.slice();
    pending.length = 0;
    const parts: string[] = [];
    for (const node of nodes) {
      extractTextWithFilter(node, false, parts);
    }
    const raw = parts.join("");
    const text = raw.replace(/\s+/g, " ").trim();
    if (!text || !LETTER_RE.test(text)) return;
    const first = nodes[0]!;
    const last = nodes[nodes.length - 1]!;
    segments.push({
      nodes,
      text,
      leadingSpace:
        /^\s/.test(raw) && hasBoundarySiblingInBlock(first, el, "prev"),
      trailingSpace:
        /\s$/.test(raw) && hasBoundarySiblingInBlock(last, el, "next"),
    });
  };

  const visit = (container: Element): void => {
    const pending: ChildNode[] = [];
    for (let child = container.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3) {
        pending.push(child);
        continue;
      }
      if (child.nodeType !== 1) continue;
      const childEl = child as Element;
      const tag = childEl.localName.toLowerCase();
      if (OPAQUE_INLINE_TAGS.has(tag)) {
        flush(pending);
        continue;
      }
      if (isProtectedInlineElement(childEl) || containsInlineBarrier(childEl)) {
        flush(pending);
        visit(childEl);
        continue;
      }
      pending.push(childEl);
    }
    flush(pending);
  };

  visit(el);
  return segments;
}

function isCodeOnlyBlock(el: Element): boolean {
  let hasCode = false;
  const descendants = el.getElementsByTagName("*");
  for (let i = 0; i < descendants.length; i += 1) {
    const tag = descendants[i]!.localName.toLowerCase();
    if (tag === "code" || tag === "pre") {
      hasCode = true;
      break;
    }
  }
  if (!hasCode) return false;
  const nonCodeParts: string[] = [];
  extractTextWithFilter(el, true, nonCodeParts);
  const nonCodeText = nonCodeParts.join("").replace(/\s+/g, " ").trim();
  return !LETTER_RE.test(nonCodeText);
}

function isAlreadyTranslatedElement(el: Element): boolean {
  const cls = el.getAttribute("class") ?? "";
  return /\bbyok-epub-trans\b/.test(cls);
}

export function getDocumentBody(doc: Document): Element | null {
  return doc.body ?? elementsByLocalName(doc, "body")[0] ?? null;
}

/**
 * Deterministic traversal returning every translatable block element in document order.
 * Shared between parser and XHTML rewriter so indices always align 1-to-1.
 */
export function extractTranslatableBlocks(doc: Document): Element[] {
  const root = getDocumentBody(doc) ?? doc.documentElement;
  if (!root) return [];

  const blocks: Element[] = [];
  const all = root.getElementsByTagName("*");
  for (let i = 0; i < all.length; i += 1) {
    const el = all[i]!;
    const tag = el.localName.toLowerCase();
    if (!TRANSLATABLE_BLOCK_TAGS.has(tag)) continue;
    if (isAlreadyTranslatedElement(el)) continue;
    if (hasSkippedAncestor(el)) continue;
    if (containsNestedBlock(el)) continue;
    if (isCodeOnlyBlock(el)) continue;

    const text = extractCleanBlockText(el);
    if (!text || !LETTER_RE.test(text)) continue;

    blocks.push(el);
  }
  return blocks;
}

function cssHasVerticalRuleForClasses(
  cssText: string,
  activeClasses: Set<string>,
): boolean {
  if (!VERTICAL_RL_RE.test(cssText)) return false;
  // Strip comments before inspecting rule blocks.
  const stripped = cssText.replace(/\/\*[\s\S]*?\*\//g, "");
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of stripped.matchAll(ruleRe)) {
    const selectorGroup = match[1]!.trim();
    const declarations = match[2]!;
    if (!VERTICAL_RL_RE.test(declarations)) continue;

    const selectors = selectorGroup.split(",").map((s) => s.trim());
    for (const sel of selectors) {
      if (/^(?:html|body|\*|:root)(?:\s|$|:|\[)/i.test(sel)) {
        return true;
      }
      const classMatches = Array.from(sel.matchAll(/\.([a-zA-Z0-9_-]+)/g)).map(
        (m) => m[1]!,
      );
      if (
        classMatches.length > 0 &&
        classMatches.every((cls) => activeClasses.has(cls))
      ) {
        return true;
      }
    }
  }
  return false;
}

function detectVerticalWriting(
  doc: Document,
  chapterPath: string,
  entries: Map<string, Uint8Array>,
): boolean {
  const htmlEl = doc.documentElement;
  const bodyEl = getDocumentBody(doc);

  const inlineStyles = [
    htmlEl?.getAttribute("style") ?? "",
    bodyEl?.getAttribute("style") ?? "",
  ].join(";");
  if (HORIZONTAL_TB_RE.test(inlineStyles)) return false;
  if (VERTICAL_RL_RE.test(inlineStyles)) return true;

  const activeClasses = new Set<string>();
  for (const el of [htmlEl, bodyEl]) {
    const clsAttr = el?.getAttribute("class") ?? "";
    for (const cls of clsAttr.split(/\s+/)) {
      if (cls) activeClasses.add(cls);
    }
  }
  for (const cls of activeClasses) {
    if (/^(?:vrtl|vertical-rl|tate(?:gaki)?)$/i.test(cls)) {
      return true;
    }
  }

  // Check chapter inline <style> tags
  const styles = elementsByLocalName(doc, "style");
  for (const styleEl of styles) {
    if (cssHasVerticalRuleForClasses(styleEl.textContent ?? "", activeClasses)) {
      return true;
    }
  }

  // Check linked CSS stylesheets inside the EPUB archive
  const chapterDir = dirnameOf(chapterPath);
  const links = elementsByLocalName(doc, "link");
  for (const link of links) {
    const rel = (link.getAttribute("rel") ?? "").toLowerCase();
    const href = link.getAttribute("href");
    if (!href || (rel && !rel.includes("stylesheet"))) continue;
    const cssPath = findEntryKey(entries, [
      resolveEpubPath(chapterDir, href),
      resolveRawEpubPath(chapterDir, href),
    ]);
    if (!cssPath) continue;
    const cssText = decodeUtf8(entries.get(cssPath)!);
    if (cssHasVerticalRuleForClasses(cssText, activeClasses)) {
      return true;
    }
  }

  return false;
}

function deriveChapterTitle(
  doc: Document,
  chapterPath: string,
  chapterIndex: number,
  blocks: readonly Element[],
): string {
  for (const block of blocks) {
    const tag = block.localName.toLowerCase();
    if (tag === "h1" || tag === "h2" || tag === "h3") {
      const heading = extractCleanBlockText(block);
      if (heading && heading.length <= 120) return heading;
    }
  }

  const titleEl = elementsByLocalName(doc, "title")[0];
  const docTitle = titleEl?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  if (
    docTitle &&
    docTitle.length <= 120 &&
    !/^(?:unknown|untitled)$/i.test(docTitle)
  ) {
    return docTitle;
  }

  const baseName = chapterPath.split("/").pop() ?? "";
  const cleanName = baseName.replace(/\.(?:xhtml|html|htm|xml)$/i, "").trim();
  return cleanName || `Chapter ${chapterIndex + 1}`;
}

function isXhtmlManifestItem(item: EpubManifestItem): boolean {
  const mt = item.mediaType.toLowerCase();
  if (XHTML_MEDIA_TYPES.has(mt)) return true;
  return /\.(?:xhtml|html|htm)$/i.test(item.path);
}

/**
 * Parse a local `.epub` binary buffer into structured metadata, manifest,
 * spine chapters, and translatable paragraph blocks while preserving every raw asset.
 */
export async function parseEpubBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName = "book.epub",
): Promise<EpubBook> {
  const bytes =
    buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);

  let entries: Map<string, Uint8Array>;
  try {
    entries = await readZipEntries(bytes);
  } catch (cause) {
    const msg = cause instanceof Error ? cause.message : String(cause);
    if (/encrypted/i.test(msg)) {
      throw new EpubError("DRM_PROTECTED", msg);
    }
    throw new EpubError("INVALID_EPUB", msg);
  }

  // 1. DRM detection before parsing content
  assertNoDrmEncryption(entries);

  // 2. Locate OPF via META-INF/container.xml
  const containerKey = findEntryKey(entries, ["META-INF/container.xml"]);
  if (!containerKey) {
    throw new EpubError(
      "MISSING_CONTAINER",
      "Invalid EPUB: missing META-INF/container.xml.",
    );
  }
  const containerXml = decodeUtf8(entries.get(containerKey)!);
  const containerDoc = new DOMParser().parseFromString(
    containerXml,
    "application/xml",
  );
  if (hasXmlParserError(containerDoc)) {
    throw new EpubError(
      "MISSING_CONTAINER",
      "Invalid EPUB: malformed META-INF/container.xml.",
    );
  }

  const rootfiles = elementsByLocalName(containerDoc, "rootfile");
  const opfRootfile =
    rootfiles.find(
      (el) =>
        (el.getAttribute("media-type") ?? "").toLowerCase() ===
        "application/oebps-package+xml",
    ) ?? rootfiles[0];
  const rawOpfPath = opfRootfile?.getAttribute("full-path")?.trim() ?? "";
  if (!rawOpfPath) {
    throw new EpubError(
      "MISSING_OPF",
      "Invalid EPUB: rootfile full-path missing in container.xml.",
    );
  }

  const opfKey = findEntryKey(entries, [
    resolveEpubPath("", rawOpfPath),
    resolveRawEpubPath("", rawOpfPath),
  ]);
  if (!opfKey) {
    throw new EpubError(
      "MISSING_OPF",
      `Invalid EPUB: OPF package not found at "${rawOpfPath}".`,
    );
  }

  // 3. Parse OPF metadata, manifest, and spine
  const opfXml = decodeUtf8(entries.get(opfKey)!);
  const opfDoc = new DOMParser().parseFromString(opfXml, "application/xml");
  if (hasXmlParserError(opfDoc)) {
    throw new EpubError("MISSING_OPF", "Invalid EPUB: malformed OPF XML.");
  }

  const opfDir = dirnameOf(opfKey);
  const metadataEl = elementsByLocalName(opfDoc, "metadata")[0] ?? opfDoc;
  const titleText =
    elementsByLocalName(metadataEl, "title")
      .map((el) => el.textContent?.trim() ?? "")
      .find(Boolean) ?? fileName.replace(/\.epub$/i, "");
  const creators = elementsByLocalName(metadataEl, "creator")
    .map((el) => el.textContent?.trim() ?? "")
    .filter(Boolean);
  const languageText =
    elementsByLocalName(metadataEl, "language")
      .map((el) => el.textContent?.trim() ?? "")
      .find(Boolean) ?? "";
  const identifierText = elementsByLocalName(metadataEl, "identifier")
    .map((el) => el.textContent?.trim() ?? "")
    .find(Boolean);
  const publisherText = elementsByLocalName(metadataEl, "publisher")
    .map((el) => el.textContent?.trim() ?? "")
    .find(Boolean);

  const spineEl = elementsByLocalName(opfDoc, "spine")[0];
  const ppdRaw = (
    spineEl?.getAttribute("page-progression-direction") ?? ""
  )
    .trim()
    .toLowerCase();
  const pageProgressionDirection: EpubMetadata["pageProgressionDirection"] =
    ppdRaw === "rtl" || ppdRaw === "ltr" || ppdRaw === "default"
      ? ppdRaw
      : undefined;

  const metadata: EpubMetadata = {
    title: titleText,
    creator: creators.join(", "),
    language: languageText,
    identifier: identifierText,
    publisher: publisherText,
    opfPath: opfKey,
    opfDir,
    pageProgressionDirection,
  };

  // Build manifest map
  const manifest = new Map<string, EpubManifestItem>();
  const manifestEl = elementsByLocalName(opfDoc, "manifest")[0];
  const itemEls = manifestEl ? elementsByLocalName(manifestEl, "item") : [];
  for (const itemEl of itemEls) {
    const id = itemEl.getAttribute("id")?.trim() ?? "";
    const href = itemEl.getAttribute("href")?.trim() ?? "";
    const mediaType = (itemEl.getAttribute("media-type") ?? "").trim();
    const properties = itemEl.getAttribute("properties")?.trim() || undefined;
    if (!id || !href) continue;

    const resolvedKey =
      findEntryKey(entries, [
        resolveEpubPath(opfDir, href),
        resolveRawEpubPath(opfDir, href),
      ]) ?? resolveEpubPath(opfDir, href);

    manifest.set(id, {
      id,
      href,
      path: resolvedKey,
      mediaType,
      properties,
    });
  }

  // 4. Walk spine reading order and extract translatable chapters
  const itemrefs = spineEl ? elementsByLocalName(spineEl, "itemref") : [];
  const chapters: EpubChapter[] = [];
  const seenPaths = new Set<string>();
  let totalParagraphs = 0;

  for (const itemref of itemrefs) {
    const idref = itemref.getAttribute("idref")?.trim() ?? "";
    if (!idref) continue;
    const item = manifest.get(idref);
    if (!item || !isXhtmlManifestItem(item)) continue;
    // Skip EPUB 3 Navigation Documents (TOC/landmarks) so nav.xhtml stays untouched.
    if (item.properties && /\bnav\b/i.test(item.properties)) continue;
    if (seenPaths.has(item.path)) continue;

    const chapterBytes = entries.get(item.path);
    if (!chapterBytes) continue;
    seenPaths.add(item.path);

    const originalXml = decodeUtf8(chapterBytes);
    const { doc, wasHtmlFallback } = parseXhtmlDocument(originalXml);
    const blockEls = extractTranslatableBlocks(doc);
    const isVertical = detectVerticalWriting(doc, item.path, entries);
    const chapterIndex = chapters.length;
    const paragraphs: EpubParagraph[] = [];
    for (const el of blockEls) {
      const segments = inlineTextSegments(el);
      const texts = segments.length
        ? segments.map((seg) => seg.text)
        : [extractCleanBlockText(el)];
      for (const text of texts) {
        const index = paragraphs.length;
        paragraphs.push({
          id: `${chapterIndex}:${index}`,
          index,
          tagName: el.localName.toLowerCase(),
          text,
        });
      }
    }
    totalParagraphs += paragraphs.length;

    chapters.push({
      index: chapterIndex,
      id: item.id,
      href: item.href,
      path: item.path,
      mediaType: item.mediaType || "application/xhtml+xml",
      title: deriveChapterTitle(doc, item.path, chapterIndex, blockEls),
      originalXml,
      wasHtmlFallback,
      isVertical,
      paragraphs,
      status: paragraphs.length === 0 ? "done" : "pending",
    });
  }

  if (chapters.length === 0) {
    throw new EpubError(
      "NO_CHAPTERS",
      "No readable XHTML spine chapters found in this EPUB.",
    );
  }

  return {
    fileName,
    fileSize: bytes.byteLength,
    metadata,
    entries,
    entryOrder: Array.from(entries.keys()),
    manifest,
    chapters,
    totalParagraphs,
  };
}
