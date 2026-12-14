import {
  connectTranslatePort,
  type ContentTranslatePort,
} from "../shared/messages";
import { resolvePromptPreset } from "../shared/prompt-presets";
import type { Config } from "../shared/types";
import {
  extractTranslatableBlocks,
  getDocumentBody,
  hasXmlParserError,
  inlineTextSegments,
  parseXhtmlDocument,
} from "./parser";
import type {
  EpubBook,
  EpubChapter,
  EpubParagraph,
  EpubTranslateProgress,
  EpubTranslationMode,
} from "./types";

const XHTML_NS = "http://www.w3.org/1999/xhtml";
const STYLE_ELEMENT_ID = "byok-epub-style";
const MAX_BATCH_PARAGRAPHS = 25;
const MAX_BATCH_CHARS = 4_000;

const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const INLINE_BLOCK_CONTAINER_TAGS = new Set(["li", "caption", "figcaption"]);

// XML 1.0 illegal control characters (excluding \t 0x09, \n 0x0A, \r 0x0D).
// eslint-disable-next-line no-control-regex
const XML_ILLEGAL_CTRL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;

// Strict XML 1.0 NCName validation for attribute names and namespace prefixes.
const XML_NCNAME_RE =
  /^[A-Za-z_\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD][A-Za-z0-9_.\-\u00B7\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u037D\u037F-\u1FFF\u200C-\u200D\u203F-\u2040\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD]*$/;

let requestSequence = 0;

function buildInjectedCss(isVertical: boolean): string {
  // Keep CSS strictly XML-safe (no raw <, >, or & characters).
  if (isVertical) {
    return [
      ".byok-epub-trans {",
      "  writing-mode: inherit;",
      "  -webkit-writing-mode: inherit;",
      "  -epub-writing-mode: inherit;",
      "  margin: 0 0.3em 0 0.85em;",
      "  padding: 0.45em 0 0 0;",
      "  border-top: 2px solid rgba(181, 73, 53, 0.38);",
      "  border-left: none;",
      "  opacity: 0.88;",
      "  font-size: 0.94em;",
      "  line-height: 1.65;",
      "  text-indent: 0;",
      "}",
      ".byok-epub-trans-heading {",
      "  opacity: 0.92;",
      "  font-size: 0.88em;",
      "  font-weight: inherit;",
      "}",
      ".byok-epub-trans-block {",
      "  display: block;",
      "  margin-right: 0.25em;",
      "}",
    ].join("\n");
  }

  return [
    ".byok-epub-trans {",
    "  margin: 0.25em 0 0.85em 0;",
    "  padding: 0 0 0 0.65em;",
    "  border-left: 2px solid rgba(181, 73, 53, 0.38);",
    "  opacity: 0.88;",
    "  font-size: 0.94em;",
    "  line-height: 1.6;",
    "  text-indent: 0;",
    "}",
    ".byok-epub-trans-heading {",
    "  opacity: 0.92;",
    "  font-size: 0.88em;",
    "  font-weight: inherit;",
    "}",
    ".byok-epub-trans-block {",
    "  display: block;",
    "  margin-top: 0.25em;",
    "}",
    ".vrtl .byok-epub-trans {",
    "  writing-mode: vertical-rl;",
    "  -webkit-writing-mode: vertical-rl;",
    "  -epub-writing-mode: vertical-rl;",
    "  margin: 0 0.3em 0 0.85em;",
    "  padding: 0.45em 0 0 0;",
    "  border-left: none;",
    "  border-top: 2px solid rgba(181, 73, 53, 0.38);",
    "}",
  ].join("\n");
}

function createXhtmlElement(doc: Document, tagName: string): Element {
  const ns = doc.documentElement?.namespaceURI || XHTML_NS;
  return doc.createElementNS(ns, tagName);
}

function findOrCreateHead(doc: Document): Element | null {
  if (doc.head) return doc.head;
  const heads = doc.getElementsByTagName("head");
  if (heads.length > 0) return heads[0]!;
  const root = doc.documentElement;
  if (!root) return null;
  const head = createXhtmlElement(doc, "head");
  const body = getDocumentBody(doc);
  if (body && body.parentNode === root) {
    root.insertBefore(head, body);
  } else {
    root.insertBefore(head, root.firstChild);
  }
  return head;
}

function upsertDualStyle(doc: Document, isVertical: boolean): void {
  const existing = doc.getElementById(STYLE_ELEMENT_ID);
  if (existing && existing.parentNode) {
    existing.parentNode.removeChild(existing);
  }
  const head = findOrCreateHead(doc);
  if (!head) return;
  const styleEl = createXhtmlElement(doc, "style");
  styleEl.setAttribute("id", STYLE_ELEMENT_ID);
  styleEl.setAttribute("type", "text/css");
  styleEl.textContent = `\n${buildInjectedCss(isVertical)}\n`;
  head.appendChild(styleEl);
}

function removeDualStyle(doc: Document): void {
  const existing = doc.getElementById(STYLE_ELEMENT_ID);
  if (existing && existing.parentNode) {
    existing.parentNode.removeChild(existing);
  }
}

function sanitizeXmlCommentText(raw: string): string {
  let clean = raw.replace(XML_ILLEGAL_CTRL_RE, "");
  while (clean.includes("--")) {
    clean = clean.replace(/--/g, "- -");
  }
  if (clean.endsWith("-")) {
    clean = `${clean} `;
  }
  return clean;
}

function sanitizeElementForXhtml(
  el: Element,
  wasHtmlFallback: boolean,
  boundPrefixes: ReadonlySet<string>,
): void {
  const localBound = new Set(boundPrefixes);
  const attrs = Array.from(el.attributes);

  // First pass: remove duplicate null-namespace xmlns attributes on HTML5-parsed elements
  // and collect valid xmlns:<prefix> declarations.
  for (const attr of attrs) {
    if (attr.name === "xmlns") {
      if (wasHtmlFallback && el.namespaceURI && attr.namespaceURI === null) {
        el.removeAttributeNS(null, "xmlns");
      }
      continue;
    }
    if (attr.name.startsWith("xmlns:")) {
      const prefix = attr.name.slice(6);
      if (XML_NCNAME_RE.test(prefix)) {
        localBound.add(prefix);
      } else {
        el.removeAttributeNode(attr);
      }
    }
  }

  // Second pass: strip invalid XML attribute names / unbound prefixes and illegal control chars.
  for (const attr of Array.from(el.attributes)) {
    if (attr.name === "xmlns" || attr.name.startsWith("xmlns:")) {
      if (XML_ILLEGAL_CTRL_RE.test(attr.value)) {
        attr.value = attr.value.replace(XML_ILLEGAL_CTRL_RE, "");
      }
      continue;
    }

    let validName = true;
    if (attr.name.includes(":")) {
      const parts = attr.name.split(":");
      if (
        parts.length !== 2 ||
        !XML_NCNAME_RE.test(parts[0]!) ||
        !XML_NCNAME_RE.test(parts[1]!) ||
        (!localBound.has(parts[0]!) && !attr.namespaceURI)
      ) {
        validName = false;
      }
    } else if (!XML_NCNAME_RE.test(attr.name)) {
      validName = false;
    }

    if (!validName) {
      el.removeAttributeNode(attr);
      continue;
    }

    if (XML_ILLEGAL_CTRL_RE.test(attr.value)) {
      attr.value = attr.value.replace(XML_ILLEGAL_CTRL_RE, "");
    }
  }

  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === 3) {
      // TEXT_NODE
      if (child.nodeValue && XML_ILLEGAL_CTRL_RE.test(child.nodeValue)) {
        child.nodeValue = child.nodeValue.replace(XML_ILLEGAL_CTRL_RE, "");
      }
    } else if (child.nodeType === 8) {
      // COMMENT_NODE
      const raw = child.nodeValue ?? "";
      if (/^\s*\?xml\b[\s\S]*\?\s*$/i.test(raw)) {
        child.parentNode?.removeChild(child);
      } else {
        const sanitized = sanitizeXmlCommentText(raw);
        if (sanitized !== raw) child.nodeValue = sanitized;
      }
    } else if (child.nodeType === 1) {
      // ELEMENT_NODE
      sanitizeElementForXhtml(child as Element, wasHtmlFallback, localBound);
    }
  }
}

/**
 * Sanitize a DOM document (especially one produced via HTML5 fallback) so
 * XMLSerializer output is guaranteed well-formed XML 1.0 / XHTML.
 */
function sanitizeDomForXhtml(doc: Document, wasHtmlFallback: boolean): void {
  for (const child of Array.from(doc.childNodes)) {
    if (child.nodeType === 8) {
      const raw = child.nodeValue ?? "";
      if (/^\s*\?xml\b[\s\S]*\?\s*$/i.test(raw)) {
        doc.removeChild(child);
      } else {
        const sanitized = sanitizeXmlCommentText(raw);
        if (sanitized !== raw) child.nodeValue = sanitized;
      }
    }
  }
  if (doc.documentElement) {
    sanitizeElementForXhtml(
      doc.documentElement,
      wasHtmlFallback,
      new Set(["xml"]),
    );
  }
}

function ensureXhtmlNamespace(serialized: string): string {
  let out = serialized;
  if (!/<html\b[^>]*\bxmlns\s*=/i.test(out)) {
    out = out.replace(/<html(\b[^>]*)>/i, `<html xmlns="${XHTML_NS}"$1>`);
  }
  if (!/^\s*<\?xml\b/i.test(out)) {
    out = `<?xml version="1.0" encoding="UTF-8"?>\n${out}`;
  }
  return out;
}

function replaceTextPreservingInlineMedia(
  el: Element,
  doc: Document,
  translation: string,
): void {
  const leadingMedia: Element[] = [];
  const trailingMedia: Element[] = [];
  let sawText = false;

  const collect = (node: Node): void => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3) {
        if (child.nodeValue && child.nodeValue.trim().length > 0) {
          sawText = true;
        }
        continue;
      }
      if (child.nodeType !== 1) continue;
      const childEl = child as Element;
      const tag = childEl.localName.toLowerCase();
      if (tag === "img" || tag === "svg") {
        if (sawText) {
          trailingMedia.push(childEl);
        } else {
          leadingMedia.push(childEl);
        }
        // Do not descend into <svg> sub-elements.
        continue;
      }
      if (tag === "rt" || tag === "rp" || tag === "script" || tag === "style") {
        continue;
      }
      collect(childEl);
    }
  };

  collect(el);

  if (leadingMedia.length === 0 && trailingMedia.length === 0) {
    el.textContent = translation;
    return;
  }

  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
  for (const media of leadingMedia) {
    el.appendChild(media);
  }
  el.appendChild(doc.createTextNode(translation));
  for (const media of trailingMedia) {
    el.appendChild(media);
  }
}

/**
 * Rewrite a chapter's original XHTML into strictly well-formed bilingual (`dual`)
 * or `translation`-only XHTML using DOM manipulation + XMLSerializer.
 */
export function rewriteChapterXhtml(
  chapter: EpubChapter,
  mode: EpubTranslationMode,
  targetLang: string,
): string {
  const { doc, wasHtmlFallback } = parseXhtmlDocument(chapter.originalXml);
  const blocks = extractTranslatableBlocks(doc);
  const safeLang =
    targetLang && targetLang !== "auto" ? targetLang.trim() : "";
  // The parser splits only blocks whose inline structure must survive. Consume
  // even untranslated segments so partial exports never shift later paragraphs.
  let index = 0;
  const nextTranslation = () =>
    chapter.paragraphs[index++]?.translation?.trim().replace(XML_ILLEGAL_CTRL_RE, "");
  const translateBlock = (el: Element) => {
    const segments = inlineTextSegments(el);
    if (!segments.length) return nextTranslation();
    const values = segments.map(nextTranslation);
    if (!values.some(Boolean)) return;
    const target = mode === "dual" ? (el.cloneNode(true) as Element) : el;
    const targetSegments = target === el ? segments : inlineTextSegments(target);
    const translatedRubies = new Set<Element>();
    for (const [i, seg] of targetSegments.entries()) {
      const text = values[i];
      if (!text) continue;
      const first = seg.nodes[0];
      const parent = first?.parentNode;
      if (!first || !parent) continue;
      if (target === el) {
        let cur: Node | null = parent;
        while (cur && cur !== el) {
          if (
            cur.nodeType === 1 &&
            (cur as Element).localName.toLowerCase() === "ruby"
          ) {
            translatedRubies.add(cur as Element);
            break;
          }
          cur = cur.parentNode;
        }
      }
      const replacement = `${seg.leadingSpace ? " " : ""}${text}${seg.trailingSpace ? " " : ""}`;
      parent.insertBefore(doc.createTextNode(replacement), first);
      for (const node of seg.nodes) {
        if (node.parentNode === parent) {
          parent.removeChild(node);
        }
      }
    }
    if (target === el) {
      for (const rubyEl of translatedRubies) {
        for (const node of Array.from(rubyEl.getElementsByTagName("*"))) {
          const tag = node.localName.toLowerCase();
          if (tag === "rt" || tag === "rp") {
            node.remove();
          }
        }
      }
      if (safeLang) el.setAttribute("lang", safeLang);
      return;
    }
    // The original keeps all navigation targets. Do not duplicate media or ruby readings.
    for (const node of Array.from(target.getElementsByTagName("*"))) {
      const tag = node.localName.toLowerCase();
      if (
        tag === "img" ||
        tag === "svg" ||
        tag === "rt" ||
        tag === "rp" ||
        tag === "script" ||
        tag === "style" ||
        tag === "template" ||
        tag === "noscript"
      ) {
        node.remove();
        continue;
      }
      node.removeAttribute("id");
      node.removeAttribute("xml:id");
      node.removeAttributeNS("http://www.w3.org/XML/1998/namespace", "id");
      if (tag === "a") {
        node.removeAttribute("name");
      }
    }
    const fragment = doc.createDocumentFragment();
    fragment.append(...Array.from(target.childNodes));
    return fragment;
  };

  if (mode === "dual") {
    let insertedAny = false;
    for (let i = 0; i < blocks.length; i += 1) {
      const el = blocks[i]!;
      const translation = translateBlock(el);
      if (!translation) continue;

      const tag = el.localName.toLowerCase();
      insertedAny = true;

      if (INLINE_BLOCK_CONTAINER_TAGS.has(tag)) {
        // Keep <ol> numbering, single-<caption>, and <figure><figcaption> XHTML5 validity intact.
        const span = createXhtmlElement(doc, "span");
        span.setAttribute("class", "byok-epub-trans byok-epub-trans-block");
        if (safeLang) span.setAttribute("lang", safeLang);
        span.append(translation);
        el.appendChild(span);
        continue;
      }

      let siblingTag = "p";
      let siblingClass = "byok-epub-trans";
      if (HEADING_TAGS.has(tag)) {
        siblingTag = tag;
        siblingClass = "byok-epub-trans byok-epub-trans-heading";
      } else if (tag === "blockquote") {
        siblingTag = "blockquote";
      } else if (tag === "dt" || tag === "dd") {
        siblingTag = "dd";
      }

      const sibling = createXhtmlElement(doc, siblingTag);
      sibling.setAttribute("class", siblingClass);
      if (safeLang) sibling.setAttribute("lang", safeLang);
      sibling.append(translation);
      // Never copy `id` from original element so IDs remain unique in XHTML.
      el.parentNode?.insertBefore(sibling, el.nextSibling);
    }
    if (insertedAny) {
      upsertDualStyle(doc, chapter.isVertical);
    }
  } else {
    removeDualStyle(doc);
    for (let i = 0; i < blocks.length; i += 1) {
      const el = blocks[i]!;
      const translation = translateBlock(el);
      if (!translation || typeof translation !== "string") continue;
      // Preserve structural attributes (id, class, style, etc.) and inline media.
      replaceTextPreservingInlineMedia(el, doc, translation);
      if (safeLang) el.setAttribute("lang", safeLang);
    }
  }

  sanitizeDomForXhtml(doc, wasHtmlFallback);

  const serialized = ensureXhtmlNamespace(
    new XMLSerializer().serializeToString(doc),
  );

  const verifyDoc = new DOMParser().parseFromString(
    serialized,
    "application/xhtml+xml",
  );
  if (!hasXmlParserError(verifyDoc)) {
    return serialized;
  }

  const cleanDoc = document.implementation.createDocument(
    XHTML_NS,
    "html",
    null,
  );
  const imported = cleanDoc.importNode(doc.documentElement, true);
  cleanDoc.replaceChild(imported, cleanDoc.documentElement);
  sanitizeDomForXhtml(cleanDoc, true);
  return ensureXhtmlNamespace(new XMLSerializer().serializeToString(cleanDoc));
}

export function batchEpubParagraphs(
  paragraphs: readonly EpubParagraph[],
): EpubParagraph[][] {
  const batches: EpubParagraph[][] = [];
  let current: EpubParagraph[] = [];
  let chars = 0;
  for (const para of paragraphs) {
    if (
      current.length > 0 &&
      (current.length >= MAX_BATCH_PARAGRAPHS ||
        chars + para.text.length > MAX_BATCH_CHARS)
    ) {
      batches.push(current);
      current = [];
      chars = 0;
    }
    current.push(para);
    chars += para.text.length;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

function translateParagraphBatch(
  port: ContentTranslatePort,
  paragraphs: readonly EpubParagraph[],
  config: Config,
  contextTitle: string,
  signal?: AbortSignal,
): Promise<string[]> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Translation aborted.", "AbortError"));
  }
  const requestId = `epub-${Date.now().toString(36)}-${++requestSequence}`;
  return new Promise((resolve, reject) => {
    const results = new Map<string, string>();
    let settled = false;

    const cleanup = (): void => {
      stopMessage();
      stopDisconnect();
      signal?.removeEventListener("abort", onAbort);
    };

    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException("Translation aborted.", "AbortError"));
    };

    const stopMessage = port.onMessage((message) => {
      if (settled || message.requestId !== requestId) return;
      for (const result of message.results) {
        if (result.error) {
          settled = true;
          cleanup();
          reject(new Error(result.error.message));
          return;
        }
        results.set(result.id, result.text ?? "");
      }
      if (!message.done) return;
      settled = true;
      cleanup();
      const ordered = paragraphs.map((_, idx) =>
        results.get(`${requestId}-${idx}`),
      );
      if (ordered.some((text) => text === undefined)) {
        reject(new Error("Translation ended without every EPUB paragraph."));
        return;
      }
      resolve(ordered as string[]);
    });

    const stopDisconnect = port.onDisconnect(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        signal?.aborted
          ? new DOMException("Translation aborted.", "AbortError")
          : new Error("Translation connection closed."),
      );
    });

    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      port.postMessage({
        type: "translate",
        requestId,
        paragraphs: paragraphs.map((para, idx) => ({
          id: `${requestId}-${idx}`,
          text: para.text,
          priority: "interactive",
        })),
        from: config.sourceLanguage,
        to: config.targetLanguage,
        service: config.service,
        glossary: config.glossaries,
        promptPreset: resolvePromptPreset(config.promptPreset),
        priority: "interactive",
        scene: "epub",
        context: { title: contextTitle },
      });
    } catch (cause) {
      if (!settled) {
        settled = true;
        cleanup();
        reject(cause instanceof Error ? cause : new Error(String(cause)));
      }
    }
  });
}

function countTranslatedParagraphs(chapters: readonly EpubChapter[]): number {
  let count = 0;
  for (const ch of chapters) {
    for (const p of ch.paragraphs) {
      if (p.translation?.trim()) count += 1;
    }
  }
  return count;
}

export interface TranslateEpubOptions {
  mode?: EpubTranslationMode;
  openPort?: () => ContentTranslatePort;
  onProgress?: (progress: EpubTranslateProgress) => void;
  signal?: AbortSignal;
  forceRetranslate?: boolean;
}

/**
 * Translate every untranslated paragraph across all spine chapters via the
 * extension background `translate` port, supporting cancellation, live progress,
 * and partial-failure resume.
 */
export async function translateEpubBook(
  book: EpubBook,
  config: Config,
  options: TranslateEpubOptions = {},
): Promise<EpubBook> {
  const openPort = options.openPort ?? connectTranslatePort;
  const signal = options.signal;
  const onProgress = options.onProgress;

  if (signal?.aborted) {
    throw new DOMException("Translation aborted.", "AbortError");
  }

  const chapters: EpubChapter[] = book.chapters.map((ch) => ({
    ...ch,
    error: undefined,
    paragraphs: ch.paragraphs.map((p) =>
      options.forceRetranslate
        ? { id: p.id, index: p.index, tagName: p.tagName, text: p.text }
        : { ...p },
    ),
    status:
      ch.paragraphs.length === 0
        ? "done"
        : options.forceRetranslate
          ? "pending"
          : ch.paragraphs.every((p) => Boolean(p.translation?.trim()))
            ? "done"
            : "pending",
  }));

  const hasPendingWork = chapters.some((ch) =>
    ch.paragraphs.some((p) => !p.translation?.trim()),
  );

  let port: ContentTranslatePort | null = null;
  const onAbort = (): void => {
    try {
      port?.disconnect();
    } catch {
      // Ignore already closed port.
    }
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    if (hasPendingWork) {
      port = openPort();
    }

    for (let chIdx = 0; chIdx < chapters.length; chIdx += 1) {
      if (signal?.aborted) {
        throw new DOMException("Translation aborted.", "AbortError");
      }

      const chapter = chapters[chIdx]!;
      const pending = chapter.paragraphs.filter((p) => !p.translation?.trim());

      if (pending.length === 0) {
        chapter.status = "done";
        onProgress?.({
          chapterIndex: chIdx,
          totalChapters: chapters.length,
          completedParagraphs: countTranslatedParagraphs(chapters),
          totalParagraphs: book.totalParagraphs,
          chapter: {
            ...chapter,
            paragraphs: chapter.paragraphs.map((p) => ({ ...p })),
          },
        });
        continue;
      }

      chapter.status = "translating";
      chapter.error = undefined;
      onProgress?.({
        chapterIndex: chIdx,
        totalChapters: chapters.length,
        completedParagraphs: countTranslatedParagraphs(chapters),
        totalParagraphs: book.totalParagraphs,
        chapter: {
          ...chapter,
          paragraphs: chapter.paragraphs.map((p) => ({ ...p })),
        },
      });

      const batches = batchEpubParagraphs(pending);
      const contextTitle = book.metadata.title
        ? `${book.metadata.title} — ${chapter.title}`
        : chapter.title;

      try {
        for (const batch of batches) {
          if (signal?.aborted) {
            throw new DOMException("Translation aborted.", "AbortError");
          }
          const translated = await translateParagraphBatch(
            port!,
            batch,
            config,
            contextTitle,
            signal,
          );
          if (signal?.aborted) {
            throw new DOMException("Translation aborted.", "AbortError");
          }
          for (let i = 0; i < batch.length; i += 1) {
            const para = batch[i]!;
            chapter.paragraphs[para.index] = {
              ...chapter.paragraphs[para.index]!,
              translation: translated[i],
            };
          }
          onProgress?.({
            chapterIndex: chIdx,
            totalChapters: chapters.length,
            completedParagraphs: countTranslatedParagraphs(chapters),
            totalParagraphs: book.totalParagraphs,
            chapter: {
              ...chapter,
              paragraphs: chapter.paragraphs.map((p) => ({ ...p })),
            },
          });
        }
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === "AbortError") {
          chapter.status = chapter.paragraphs.every((p) =>
            Boolean(p.translation?.trim()),
          )
            ? "done"
            : "pending";
          onProgress?.({
            chapterIndex: chIdx,
            totalChapters: chapters.length,
            completedParagraphs: countTranslatedParagraphs(chapters),
            totalParagraphs: book.totalParagraphs,
            chapter: {
              ...chapter,
              paragraphs: chapter.paragraphs.map((p) => ({ ...p })),
            },
          });
          throw cause;
        }
        chapter.status = "error";
        chapter.error =
          cause instanceof Error ? cause.message : String(cause);
        onProgress?.({
          chapterIndex: chIdx,
          totalChapters: chapters.length,
          completedParagraphs: countTranslatedParagraphs(chapters),
          totalParagraphs: book.totalParagraphs,
          chapter: {
            ...chapter,
            paragraphs: chapter.paragraphs.map((p) => ({ ...p })),
          },
        });
        throw cause;
      }

      chapter.status = "done";
      onProgress?.({
        chapterIndex: chIdx,
        totalChapters: chapters.length,
        completedParagraphs: countTranslatedParagraphs(chapters),
        totalParagraphs: book.totalParagraphs,
        chapter: {
          ...chapter,
          paragraphs: chapter.paragraphs.map((p) => ({ ...p })),
        },
      });
    }

    return {
      ...book,
      chapters,
    };
  } finally {
    signal?.removeEventListener("abort", onAbort);
    try {
      port?.disconnect();
    } catch {
      // Ignore already closed port.
    }
  }
}
