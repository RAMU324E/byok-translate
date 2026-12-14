import {
  DEFAULT_INPUT_LANGUAGE_ALIASES,
  withKDefaults,
} from "../../shared/k-types";
import { isSameLang, LANGUAGE_CODES, normalizeLang } from "../../shared/lang";
import type { Config, LangCode } from "../../shared/types";
import { languageName, setUiLocaleOverride, t } from "../../ui/shared/i18n";
import { detectTextLanguage } from "../extract/language";
import type { FeatureContext } from "./context";

export const INPUT_TRIGGER_WINDOW_MS = 1_500;
export const INPUT_CONFIRM_LENGTH = 200;

export interface ParsedInputTranslation {
  text: string;
  targetLanguage: string;
}

type EditableField = HTMLInputElement | HTMLTextAreaElement | HTMLElement;

interface PendingTranslation {
  field: EditableField;
  cancelled: boolean;
  restore(): void;
}

/** Strip trigger syntax and read an optional leading language code. */
export function parseTranslationInput(
  value: string,
  defaultTargetLanguage = "en",
  aliases: Readonly<
    Record<string, readonly string[]>
  > = DEFAULT_INPUT_LANGUAGE_ALIASES,
  startingTriggerKey = "/",
): ParsedInputTranslation {
  let text = value.replace(/\s{3,}$/, "");
  const doubleTrigger = startingTriggerKey.repeat(2);

  if (text.startsWith(doubleTrigger)) {
    const afterDouble = text.slice(doubleTrigger.length);
    const alias = readAliasToken(afterDouble, aliases, false);
    if (alias) {
      return {
        text: afterDouble.slice(alias.length).trim(),
        targetLanguage: alias.language,
      };
    }
    text = afterDouble.trimStart();
  } else if (doubleTrigger !== "//" && text.startsWith("//")) {
    const afterDouble = text.slice(2);
    const alias = readAliasToken(afterDouble, aliases, false);
    if (alias) {
      return {
        text: afterDouble.slice(alias.length).trim(),
        targetLanguage: alias.language,
      };
    }
    text = afterDouble.trimStart();
  }

  const language = readLanguagePrefix(text, aliases, startingTriggerKey);
  if (language) {
    return {
      text: text.slice(language.length).trim(),
      targetLanguage: language.language,
    };
  }

  return { text: text.trim(), targetLanguage: defaultTargetLanguage };
}

/** Return true when the latest three space presses fit inside the trigger window. */
export function isTripleSpaceTrigger(times: readonly number[]): boolean {
  if (times.length < 3) return false;
  const recent = times.slice(-3);
  return recent[2] - recent[0] <= INPUT_TRIGGER_WINDOW_MS;
}

export function isRepeatedKeyTrigger(
  times: readonly number[],
  repeatCount: number,
  timeoutMs: number,
): boolean {
  if (times.length < repeatCount) return false;
  const recent = times.slice(-repeatCount);
  return recent[recent.length - 1]! - recent[0]! <= timeoutMs;
}

function matchesHost(hostname: string, domain: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  return normalized === domain || normalized.endsWith(`.${domain}`);
}

function extractCleanElementText(element: Element): string {
  const parts: string[] = [];
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.nodeValue) parts.push(node.nodeValue);
      return;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      if (el.hasAttribute("data-imt") || el.hasAttribute("data-byok")) {
        return;
      }
      for (let i = 0; i < el.childNodes.length; i += 1) {
        walk(el.childNodes[i]!);
      }
    }
  };
  for (let i = 0; i < element.childNodes.length; i += 1) {
    walk(element.childNodes[i]!);
  }
  return parts.join("").replace(/\s+/g, " ").trim();
}

function extractElementLanguage(
  element: Element | null,
  input: HTMLElement,
): LangCode | undefined {
  if (
    !element ||
    element === input ||
    input.contains(element) ||
    element.contains(input) ||
    element.hasAttribute("data-imt") ||
    element.hasAttribute("data-byok")
  ) {
    return undefined;
  }
  const text = extractCleanElementText(element);
  if (text) {
    const detected = detectTextLanguage(text);
    if (detected !== "auto") return detected;
  }
  const declared = normalizeLang(element.getAttribute("lang"));
  return declared !== "auto" ? declared : undefined;
}

function detectFromElements(
  elements: Iterable<Element>,
  input: HTMLElement,
  preferLast = false,
): LangCode | undefined {
  const list = Array.from(elements);
  if (preferLast) list.reverse();
  for (const element of list) {
    const detected = extractElementLanguage(element, input);
    if (detected) return detected;
  }
  return undefined;
}

function detectFromClosest(
  input: HTMLElement,
  ancestorSelector: string,
  targetSelector: string,
  preferLast = true,
): LangCode | undefined {
  const container = input.closest(ancestorSelector);
  if (!container) return undefined;
  return detectFromElements(
    container.querySelectorAll(targetSelector),
    input,
    preferLast,
  );
}

function detectNearestPreceding(
  input: HTMLElement,
  selector: string,
): LangCode | undefined {
  const doc = input.ownerDocument;
  const candidates = Array.from(doc.querySelectorAll(selector)).filter(
    (element) =>
      element !== input && !input.contains(element) && !element.contains(input),
  );
  const preceding: Element[] = [];
  const fallback: Element[] = [];
  for (const candidate of candidates) {
    if (
      (candidate.compareDocumentPosition(input) &
        Node.DOCUMENT_POSITION_FOLLOWING) !==
      0
    ) {
      preceding.push(candidate);
    } else {
      fallback.push(candidate);
    }
  }
  return (
    detectFromElements(preceding, input, true) ??
    detectFromElements(fallback, input, false)
  );
}

/** Detect the language of the post/comment/message being replied to near `input`. */
export function detectReplyContextLanguage(
  input: HTMLElement,
  hostname: string,
): LangCode | undefined {
  const doc = input.ownerDocument;

  if (matchesHost(hostname, "x.com") || matchesHost(hostname, "twitter.com")) {
    const detected =
      detectFromClosest(input, "[role='dialog']", "[data-testid='tweetText']") ??
      detectFromClosest(
        input,
        "[data-testid='cellInnerDiv']",
        "[data-testid='tweetText']",
      ) ??
      detectFromElements(
        doc.querySelectorAll("main [data-testid='tweetText']"),
        input,
        false,
      ) ??
      detectFromElements(
        doc.querySelectorAll("[data-testid='tweetText']"),
        input,
        false,
      );
    if (detected) return detected;
  } else if (matchesHost(hostname, "reddit.com")) {
    const detected =
      detectFromClosest(input, "shreddit-comment", "[slot='comment']") ??
      detectFromElements(
        doc.querySelectorAll(
          "shreddit-post [slot='text-body'], shreddit-post-text-body .text-neutral-content, shreddit-post h1",
        ),
        input,
        false,
      );
    if (detected) return detected;
  } else if (matchesHost(hostname, "github.com")) {
    const detected =
      detectFromClosest(
        input,
        ".js-inline-comments-container, .timeline-comment-group",
        ".js-comment-body, .comment-body, .markdown-body",
      ) ??
      detectNearestPreceding(
        input,
        ".js-comment-body, [data-testid='issue-body'], .markdown-body",
      );
    if (detected) return detected;
  } else if (matchesHost(hostname, "mail.google.com")) {
    const detected =
      detectFromClosest(input, ".adn, .gs", ".a3s") ??
      detectFromElements(doc.querySelectorAll(".a3s"), input, true);
    if (detected) return detected;
  } else if (matchesHost(hostname, "discord.com")) {
    const detected = detectFromElements(
      doc.querySelectorAll("[id^='message-content-'], [id^='message-content']"),
      input,
      true,
    );
    if (detected) return detected;
  } else if (matchesHost(hostname, "youtube.com")) {
    const detected =
      detectFromClosest(
        input,
        "#comment",
        "yt-attributed-string#content-text",
      ) ??
      detectFromElements(
        doc.querySelectorAll("#description-inline-expander"),
        input,
        false,
      );
    if (detected) return detected;
  } else if (matchesHost(hostname, "web.telegram.org")) {
    const detected = detectFromElements(
      doc.querySelectorAll(
        ".message-date-group .Message .text-content, .bubble-content .message .translatable-message",
      ),
      input,
      true,
    );
    if (detected) return detected;
  } else if (matchesHost(hostname, "web.whatsapp.com")) {
    const detected = detectFromElements(
      doc.querySelectorAll(
        "[data-testid='msg-container'] [data-testid='selectable-text'], .message-in.focusable-list-item [data-testid='selectable-text']",
      ),
      input,
      true,
    );
    if (detected) return detected;
  }

  return detectNearestPreceding(input, "blockquote, [role='article'], article p");
}

export function resolveAutoTargetLanguage(
  text: string,
  fallback: LangCode = "zh-CN",
  contextLanguage?: LangCode,
): LangCode {
  const normalizedFallback = normalizeLang(fallback);
  const safeFallback: LangCode =
    normalizedFallback === "auto" ? "zh-CN" : normalizedFallback;
  const normalizedContext = contextLanguage
    ? normalizeLang(contextLanguage)
    : "auto";
  const inputLang = detectTextLanguage(text);

  if (
    normalizedContext !== "auto" &&
    (inputLang === "auto" || !isSameLang(normalizedContext, inputLang))
  ) {
    return normalizedContext;
  }

  if (inputLang !== "auto" && isSameLang(inputLang, safeFallback)) {
    return isSameLang(safeFallback, "en") ? "zh-CN" : "en";
  }
  if (
    inputLang === "auto" &&
    /\p{Script=Han}/u.test(text) &&
    isSameLang("zh-CN", safeFallback)
  ) {
    return "en";
  }
  return safeFallback;
}

/** Resolve the effective target language for an input translation request. */
export function resolveInputTargetLanguage(
  input: HTMLElement,
  sourceText: string,
  config: Pick<Config, "input" | "targetLanguage">,
  hostname = typeof window !== "undefined" ? window.location.hostname : "",
): LangCode {
  const rawExplicit = config.input?.targetLanguage;
  const normalizedExplicit = rawExplicit ? normalizeLang(rawExplicit) : undefined;
  if (normalizedExplicit && normalizedExplicit !== "auto") {
    return normalizedExplicit;
  }

  const normalizedPageTarget = normalizeLang(config.targetLanguage);
  const pageFallbackTarget: LangCode =
    normalizedPageTarget !== "auto" ? normalizedPageTarget : "zh-CN";
  const contextLanguage = detectReplyContextLanguage(input, hostname);
  return resolveAutoTargetLanguage(
    sourceText,
    pageFallbackTarget,
    contextLanguage,
  );
}

function readAliasToken(
  rest: string,
  aliases: Readonly<Record<string, readonly string[]>>,
  allowGenericCode: boolean,
): { language: string; length: number } | undefined {
  const separator = rest.search(/\s/u);
  if (separator <= 0) return undefined;
  const token = rest.slice(0, separator).toLowerCase();
  for (const [language, values] of Object.entries(aliases)) {
    if (
      language.toLowerCase() === token ||
      values.some((value) => value.toLowerCase() === token)
    ) {
      return {
        language,
        length: separator + 1,
      };
    }
  }
  if (allowGenericCode && /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i.test(token)) {
    return {
      language: token,
      length: separator + 1,
    };
  }
  return undefined;
}

function readLanguagePrefix(
  text: string,
  aliases: Readonly<Record<string, readonly string[]>>,
  startingTriggerKey: string,
): { language: string; length: number } | undefined {
  if (!text.startsWith(startingTriggerKey)) return undefined;
  const rest = text.slice(startingTriggerKey.length);
  const match = readAliasToken(rest, aliases, true);
  if (!match) return undefined;
  return {
    language: match.language,
    length: startingTriggerKey.length + match.length,
  };
}

const NON_TEXT_INPUT_TYPES = new Set([
  "password",
  "email",
  "number",
  "date",
  "time",
  "datetime-local",
  "month",
  "week",
  "hidden",
  "file",
  "checkbox",
  "radio",
  "range",
  "color",
  "submit",
  "button",
  "reset",
  "image",
]);

const TARGET_LANGUAGE_CODES = LANGUAGE_CODES.filter(
  (code): code is Exclude<LangCode, "auto"> => code !== "auto",
);
const TARGET_LANGUAGE_SET = new Set(
  TARGET_LANGUAGE_CODES.map((code) => code.toLowerCase()),
);

function isElementNode(node: unknown): node is Element {
  return Boolean(
    node &&
      typeof node === "object" &&
      (node as Node).nodeType === 1 &&
      typeof (node as Element).tagName === "string",
  );
}

function isHtmlElementNode(node: unknown): node is HTMLElement {
  return (
    isElementNode(node) &&
    typeof (node as HTMLElement).focus === "function"
  );
}

function isInputElement(node: unknown): node is HTMLInputElement {
  return isElementNode(node) && node.tagName.toUpperCase() === "INPUT";
}

function isTextAreaElement(node: unknown): node is HTMLTextAreaElement {
  return isElementNode(node) && node.tagName.toUpperCase() === "TEXTAREA";
}

function isIframeElement(node: unknown): node is HTMLIFrameElement {
  return isElementNode(node) && node.tagName.toUpperCase() === "IFRAME";
}

/** Recursively resolve the deepest focused element across open ShadowRoots and same-origin iframes. */
export function getDeepActiveElement(
  root: Document | ShadowRoot = document,
): Element | null {
  let active: Element | null = root.activeElement;
  const visited = new Set<Element>();
  while (active && !visited.has(active)) {
    visited.add(active);
    if (active.shadowRoot?.activeElement) {
      active = active.shadowRoot.activeElement;
      continue;
    }
    if (isIframeElement(active)) {
      try {
        const frameActive = active.contentDocument?.activeElement ?? null;
        if (frameActive && frameActive !== active) {
          active = frameActive;
          continue;
        }
      } catch {
        // Cross-origin iframe cannot be inspected.
      }
    }
    break;
  }
  return active;
}

function findEditable(target: EventTarget | null): EditableField | null {
  if (!isElementNode(target)) return null;
  const field = target.closest(
    "input, textarea, [contenteditable]:not([contenteditable='false'])",
  );
  if (isInputElement(field)) {
    const type = (
      field.getAttribute("type") ||
      field.type ||
      "text"
    ).toLowerCase();
    if (NON_TEXT_INPUT_TYPES.has(type)) return null;
    return field;
  }
  if (isTextAreaElement(field) || isHtmlElementNode(field)) {
    return field;
  }
  return null;
}

function resolveEditableFromEvent(event: Event): EditableField | null {
  const pathFirst = event.composedPath?.()[0] ?? event.target;
  const direct = findEditable(pathFirst);
  if (direct) return direct;
  if (
    isElementNode(event.target) &&
    (event.target.shadowRoot || isIframeElement(event.target))
  ) {
    return findEditable(getDeepActiveElement(event.target.ownerDocument));
  }
  return null;
}

function fieldValue(field: EditableField): string {
  if (isInputElement(field) || isTextAreaElement(field)) {
    return field.value;
  }
  return field.textContent ?? "";
}

export function getActiveInputSnapshot(): { field: EditableField; text: string } | null {
  const field = findEditable(getDeepActiveElement());
  if (!field) return null;
  if (isInputElement(field) || isTextAreaElement(field)) {
    if (field.disabled || field.readOnly) return null;
  }
  return { field, text: fieldValue(field) };
}

function isCaretAtEnd(field: EditableField): boolean {
  if (isInputElement(field) || isTextAreaElement(field)) {
    const start = field.selectionStart;
    const end = field.selectionEnd;
    if (start === null || end === null) return true;
    return start === end && end === field.value.length;
  }

  const doc = field.ownerDocument;
  const selection = doc.defaultView?.getSelection?.();
  if (!selection || selection.rangeCount === 0) return true;
  if (!selection.isCollapsed) return false;
  const range = selection.getRangeAt(0);
  if (!field.contains(range.endContainer)) return true;

  try {
    const after = doc.createRange();
    after.selectNodeContents(field);
    after.setStart(range.endContainer, range.endOffset);
    const trailing = after.toString().replace(/[\u200B-\u200D\uFEFF]/g, "");
    return trailing.length === 0;
  } catch {
    return true;
  }
}

function readEditorText(field: HTMLElement): string {
  if (isInputElement(field) || isTextAreaElement(field)) {
    return field.value;
  }
  const inner = field.innerText;
  if (typeof inner === "string" && inner.length > 0) {
    return inner;
  }
  return field.textContent ?? "";
}

function normalizeComparableText(value: string): string {
  return value
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00A0/g, " ")
    .trim();
}

function matchesWrittenText(field: HTMLElement, expected: string): boolean {
  const normExpected = normalizeComparableText(expected);
  const normActual = normalizeComparableText(readEditorText(field));
  if (normActual === normExpected) return true;
  if (normActual.replace(/\n+/g, "\n") === normExpected.replace(/\n+/g, "\n")) {
    return true;
  }
  if (normExpected.includes("\n")) {
    if (normActual === normExpected.replace(/\n+/g, "")) return true;
    if (normActual.replace(/\s+/g, " ") === normExpected.replace(/\s+/g, " ")) {
      return true;
    }
  }
  return false;
}

function isSingleLineField(field: HTMLElement): boolean {
  if (isInputElement(field)) return true;
  if (isTextAreaElement(field)) {
    return field.rows === 1 || field.getAttribute("rows") === "1";
  }
  return false;
}

function selectAllInEditable(field: HTMLElement): Range {
  field.focus();
  const doc = field.ownerDocument;
  const win = doc.defaultView ?? window;
  const selection = win.getSelection?.();
  const range = doc.createRange();

  const isLexical =
    field.getAttribute("data-lexical-editor") === "true" ||
    field.closest('[data-lexical-editor="true"]') !== null;

  if (isLexical) {
    const walker = doc.createTreeWalker(field, NodeFilter.SHOW_TEXT);
    let firstText: Text | null = null;
    let lastText: Text | null = null;
    let current = walker.nextNode();
    while (current) {
      const textNode = current as Text;
      const cleaned = (textNode.nodeValue ?? "").replace(
        /[\u200B-\u200D\uFEFF]/g,
        "",
      );
      if (cleaned.length > 0) {
        if (!firstText) firstText = textNode;
        lastText = textNode;
      }
      current = walker.nextNode();
    }
    if (firstText && lastText) {
      range.setStart(firstText, 0);
      range.setEnd(lastText, (lastText.nodeValue ?? "").length);
    } else {
      range.selectNodeContents(field);
    }
  } else {
    range.selectNodeContents(field);
  }

  selection?.removeAllRanges();
  selection?.addRange(range);
  return range;
}

function dispatchPasteEvent(field: HTMLElement, text: string): void {
  const win = field.ownerDocument.defaultView ?? window;
  const DataTransferCtor = (
    win as Window & { DataTransfer?: typeof DataTransfer }
  ).DataTransfer ?? (typeof DataTransfer === "function" ? DataTransfer : undefined);
  const ClipboardEventCtor = (
    win as Window & { ClipboardEvent?: typeof ClipboardEvent }
  ).ClipboardEvent ??
    (typeof ClipboardEvent === "function" ? ClipboardEvent : undefined);

  let clipboardData: DataTransfer | { getData(type: string): string; setData(type: string, data: string): void; types: string[] };
  if (typeof DataTransferCtor === "function") {
    const dt = new DataTransferCtor();
    dt.setData("text/plain", text);
    clipboardData = dt;
  } else {
    const store = new Map<string, string>([["text/plain", text]]);
    clipboardData = {
      types: ["text/plain"],
      getData: (type: string) => store.get(type) ?? "",
      setData: (type: string, data: string) => {
        store.set(type, data);
      },
    };
  }

  let pasteEvent: Event;
  if (typeof ClipboardEventCtor === "function") {
    try {
      pasteEvent = new ClipboardEventCtor("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: clipboardData as DataTransfer,
      });
      if (!(pasteEvent as ClipboardEvent).clipboardData) {
        Object.defineProperty(pasteEvent, "clipboardData", {
          configurable: true,
          value: clipboardData,
        });
      }
    } catch {
      pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        configurable: true,
        value: clipboardData,
      });
    }
  } else {
    pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, "clipboardData", {
      configurable: true,
      value: clipboardData,
    });
  }

  field.dispatchEvent(pasteEvent);
}

function copyFallbackToClipboard(text: string): void {
  try {
    void navigator.clipboard?.writeText?.(text)?.catch(() => undefined);
  } catch {
    // Ignore clipboard unavailability.
  }
}

/**
 * Write translated text into a standard input/textarea or contenteditable rich editor
 * using a verified 4-stage fallback chain, copying to clipboard and returning false on failure.
 */
export function writeTranslatedTextToField(
  field: HTMLElement,
  text: string,
  options?: { mode?: "replace" | "dual"; originalText?: string },
): boolean {
  const mode = options?.mode ?? "replace";
  const originalText = options?.originalText ?? "";
  const finalText =
    mode === "dual" && originalText
      ? `${originalText}${isSingleLineField(field) ? " " : "\n"}${text}`
      : text;

  if (isInputElement(field) || isTextAreaElement(field)) {
    field.focus();
    const fieldWin = (field.ownerDocument?.defaultView ?? window) as Window &
      typeof globalThis;
    const proto = isTextAreaElement(field)
      ? fieldWin.HTMLTextAreaElement?.prototype ?? HTMLTextAreaElement.prototype
      : fieldWin.HTMLInputElement?.prototype ?? HTMLInputElement.prototype;
    const nativeSetter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (nativeSetter) {
      nativeSetter.call(field, finalText);
    } else {
      field.value = finalText;
    }
    try {
      field.setSelectionRange(finalText.length, finalText.length);
    } catch {
      // Some input types or detached elements reject setSelectionRange.
    }
    const InputEventCtor = fieldWin.InputEvent ?? InputEvent;
    const EventCtor = fieldWin.Event ?? Event;
    field.dispatchEvent(
      new InputEventCtor("input", {
        bubbles: true,
        inputType: "insertText",
        data: finalText,
      }),
    );
    field.dispatchEvent(new EventCtor("change", { bubbles: true }));

    if (matchesWrittenText(field, finalText)) {
      return true;
    }
    copyFallbackToClipboard(finalText);
    return false;
  }

  const doc = field.ownerDocument;
  const win = doc.defaultView ?? window;

  // Stage 1: Synthetic ClipboardEvent("paste") for Lexical/Draft.js/Slate/ProseMirror.
  selectAllInEditable(field);
  try {
    dispatchPasteEvent(field, finalText);
  } catch {
    // Proceed to next stage.
  }
  if (matchesWrittenText(field, finalText)) {
    return true;
  }

  // Stage 2: document.execCommand("insertText") with CR newline safety.
  selectAllInEditable(field);
  try {
    doc.execCommand("insertText", false, finalText.replace(/\n/g, "\r"));
  } catch {
    // Proceed to next stage.
  }
  if (matchesWrittenText(field, finalText)) {
    return true;
  }

  // Stage 3: Legacy TextEvent ("textInput") for older editors.
  selectAllInEditable(field);
  try {
    const textEvent = doc.createEvent("TextEvent") as Event & {
      initTextEvent?: (
        typeArg: string,
        canBubbleArg?: boolean,
        cancelableArg?: boolean,
        viewArg?: Window | null,
        dataArg?: string,
      ) => void;
    };
    if (typeof textEvent.initTextEvent === "function") {
      textEvent.initTextEvent("textInput", true, true, win, finalText);
      field.dispatchEvent(textEvent);
    }
  } catch {
    // Proceed to final fallback stage.
  }
  if (matchesWrittenText(field, finalText)) {
    return true;
  }

  // Stage 4: Direct safe DOM range replacement + InputEvent/change.
  try {
    const range = selectAllInEditable(field);
    range.deleteContents();
    const textNode = doc.createTextNode(finalText);
    range.insertNode(textNode);
    range.setStartAfter(textNode);
    range.collapse(true);
    const selection = win.getSelection?.();
    selection?.removeAllRanges();
    selection?.addRange(range);
    field.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: finalText,
      }),
    );
    field.dispatchEvent(new Event("change", { bubbles: true }));
  } catch {
    // Fall through to verification and clipboard fallback.
  }

  if (matchesWrittenText(field, finalText)) {
    return true;
  }

  copyFallbackToClipboard(finalText);
  return false;
}

function markFieldBusy(
  field: EditableField,
  busyFields: WeakSet<EditableField>,
): () => void {
  const previousBusy = field.getAttribute("aria-busy");
  field.setAttribute("aria-busy", "true");
  busyFields.add(field);

  if (isInputElement(field) || isTextAreaElement(field)) {
    const wasDisabled = field.disabled;
    field.disabled = true;
    return () => {
      busyFields.delete(field);
      field.disabled = wasDisabled;
      if (previousBusy === null) field.removeAttribute("aria-busy");
      else field.setAttribute("aria-busy", previousBusy);
    };
  }

  // Never toggle contenteditable="false" on rich editors; use busyFields + aria-busy instead.
  return () => {
    busyFields.delete(field);
    if (previousBusy === null) field.removeAttribute("aria-busy");
    else field.setAttribute("aria-busy", previousBusy);
  };
}

/** Install inline translation triggers for editable fields. */
export function init(ctx: FeatureContext): () => void {
  const config = withKDefaults(ctx.config);
  setUiLocaleOverride(config.uiLanguage);
  if (!config.input.enabled) return () => undefined;

  const keyTimes = new WeakMap<EditableField, number[]>();
  const busyFields = new WeakSet<EditableField>();
  const selectedTargets = new WeakMap<
    EditableField,
    LangCode | "auto-target"
  >();
  let pending: PendingTranslation | null = null;
  let disposed = false;
  let targetBar: HTMLElement | null = null;
  let errorNotice: HTMLElement | null = null;
  let errorNoticeTimer: ReturnType<typeof setTimeout> | undefined;
  let focusOutTimer: ReturnType<typeof setTimeout> | undefined;

  const hideTargetBar = (): void => {
    targetBar?.remove();
    targetBar = null;
  };

  const hideErrorNotice = (): void => {
    if (errorNoticeTimer !== undefined) {
      clearTimeout(errorNoticeTimer);
      errorNoticeTimer = undefined;
    }
    errorNotice?.remove();
    errorNotice = null;
  };

  const showErrorNotice = (field: EditableField, message: string): void => {
    hideErrorNotice();
    const host = document.createElement("div");
    host.dataset.imt = "input-error";
    const rect = field.getBoundingClientRect();
    host.style.cssText = [
      "position:fixed",
      `left:${Math.max(8, rect.left)}px`,
      `top:${Math.max(8, rect.top - 38)}px`,
      "z-index:2147483647",
      "pointer-events:none",
    ].join(";");
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent =
      ":host{font:12px/1.4 system-ui,sans-serif}.msg{max-width:300px;padding:6px 10px;border-radius:8px;color:#fff;background:#b91c1c;box-shadow:0 4px 12px rgb(0 0 0 / 24%);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}";
    const box = document.createElement("div");
    box.className = "msg";
    box.setAttribute("role", "alert");
    box.textContent = message;
    shadow.append(style, box);
    document.documentElement.append(host);
    errorNotice = host;
    errorNoticeTimer = setTimeout(() => {
      errorNoticeTimer = undefined;
      if (errorNotice === host) {
        host.remove();
        errorNotice = null;
      }
    }, 3_000);
  };

  const showTargetBar = (field: EditableField): void => {
    if (!config.input.showTargetBar) return;
    hideTargetBar();
    const host = document.createElement("div");
    host.dataset.imt = "input-target";
    const rect = field.getBoundingClientRect();
    host.style.cssText = [
      "position:fixed",
      `left:${Math.max(8, rect.left)}px`,
      `top:${Math.max(8, rect.top - 42)}px`,
      "z-index:2147483647",
    ].join(";");
    const shadow = host.attachShadow({ mode: "open" });
    const select = document.createElement("select");
    select.setAttribute("aria-label", t("popup.targetLanguage"));
    const automatic = document.createElement("option");
    automatic.value = "auto-target";
    automatic.textContent = t("common.auto");
    select.append(automatic);
    for (const language of TARGET_LANGUAGE_CODES) {
      const option = document.createElement("option");
      option.value = language;
      option.textContent = languageName(language);
      select.append(option);
    }
    const explicitInputTarget =
      config.input.targetLanguage && config.input.targetLanguage !== "auto"
        ? normalizeLang(config.input.targetLanguage)
        : undefined;
    select.value =
      selectedTargets.get(field) ??
      (explicitInputTarget && explicitInputTarget !== "auto"
        ? explicitInputTarget
        : "auto-target");
    select.addEventListener("change", () => {
      selectedTargets.set(field, select.value as LangCode | "auto-target");
    });
    const style = document.createElement("style");
    style.textContent = `:host{font:13px system-ui}select{min-width:150px;padding:7px 28px 7px 9px;border:1px solid #cbd5e1;border-radius:8px;color:#111827;background:#fff;box-shadow:0 4px 14px rgb(0 0 0 / 18%)}`;
    shadow.append(style, select);
    document.documentElement.append(host);
    targetBar = host;
  };

  const cancelPending = (): void => {
    if (!pending) return;
    pending.cancelled = true;
    pending.restore();
    pending = null;
    hideTargetBar();
  };

  const translate = (field: EditableField, rawValue: string): void => {
    if (pending || busyFields.has(field)) return;
    const chosenTarget = selectedTargets.get(field);
    const cleanedForDetection = rawValue
      .replace(/\s{3,}$/, "")
      .replace(/^\/\//, "")
      .trim();
    const effectiveConfig: Pick<Config, "input" | "targetLanguage"> =
      chosenTarget === "auto-target" || chosenTarget === "auto"
        ? {
            targetLanguage: config.targetLanguage,
            input: {
              ...config.input,
              targetLanguage: "auto",
              autoTargetLanguage: true,
            },
          }
        : chosenTarget
          ? {
              targetLanguage: config.targetLanguage,
              input: {
                ...config.input,
                targetLanguage: chosenTarget,
                autoTargetLanguage: false,
              },
            }
          : config;
    const fallbackTarget = resolveInputTargetLanguage(
      field,
      cleanedForDetection,
      effectiveConfig,
      window.location.hostname,
    );
    const parsed = parseTranslationInput(
      rawValue,
      fallbackTarget,
      config.input.languageAliases,
      config.input.startingTriggerKey,
    );
    if (!parsed.text) return;
    if (
      parsed.text.length > INPUT_CONFIRM_LENGTH &&
      !window.confirm(t("input.confirmLong", { count: parsed.text.length }))
    ) {
      return;
    }

    const operation: PendingTranslation = {
      field,
      cancelled: false,
      restore: markFieldBusy(field, busyFields),
    };
    pending = operation;

    void ctx
      .translateText(parsed.text, config.sourceLanguage, parsed.targetLanguage)
      .then((translation) => {
        if (disposed || operation.cancelled) return;
        operation.restore();
        pending = null;
        hideTargetBar();
        const inputMode: "replace" | "dual" =
          (config.input as { mode?: unknown }).mode === "dual"
            ? "dual"
            : "replace";
        const written = writeTranslatedTextToField(field, translation, {
          mode: inputMode,
          originalText: parsed.text,
        });
        if (!written) {
          showErrorNotice(
            field,
            config.uiLanguage === "en"
              ? "Copied to clipboard"
              : "已复制到剪贴板",
          );
        }
      })
      .catch((error: unknown) => {
        if (!operation.cancelled) operation.restore();
        if (pending === operation) pending = null;
        if (!disposed && !operation.cancelled) {
          const detail = error instanceof Error ? error.message.trim() : "";
          showErrorNotice(field, detail || t("common.failed"));
        }
      });
  };

  const triggerSetting = config.input.trigger;
  const triggerMode = config.input.triggerMode as string;
  const allowStarting =
    triggerSetting !== "space3" && triggerMode !== "trailing";
  const allowTrailing =
    triggerSetting === "space3" ||
    (triggerMode !== "prefix" && triggerMode !== "starting");
  const startingPrefix =
    triggerSetting === "//" && config.input.startingTriggerKey === "/"
      ? "//"
      : config.input.startingTriggerKey;

  const hasSingleSlashLanguagePrefix = (
    value: string,
    requireBody: boolean,
  ): boolean => {
    if (
      config.input.startingTriggerKey !== "/" ||
      !value.startsWith("/") ||
      value.startsWith("//")
    ) {
      return false;
    }
    const rest = value.slice(1);
    const alias = readAliasToken(rest, config.input.languageAliases, false);
    if (alias) {
      return !requireBody || rest.slice(alias.length).trim().length > 0;
    }
    const separator = rest.search(/\s/u);
    if (separator <= 0) return false;
    const token = rest.slice(0, separator).toLowerCase();
    if (!TARGET_LANGUAGE_SET.has(token)) return false;
    return !requireBody || rest.slice(separator + 1).trim().length > 0;
  };

  const matchesStartingTrigger = (
    value: string,
    requireBody: boolean,
  ): boolean =>
    allowStarting &&
    (value.startsWith(startingPrefix) ||
      hasSingleSlashLanguagePrefix(value, requireBody));

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && pending) {
      event.preventDefault();
      cancelPending();
      return;
    }
    if (event.isComposing || pending) return;

    const field = resolveEditableFromEvent(event);
    if (!field || busyFields.has(field)) return;
    const value = fieldValue(field);

    if (event.key === "Enter" && matchesStartingTrigger(value, true)) {
      event.preventDefault();
      keyTimes.delete(field);
      translate(field, value);
      return;
    }

    const trailingKey = normalizedTriggerKey(config.input.trailingTriggerKey);
    if (event.key !== trailingKey) {
      keyTimes.delete(field);
      if (!matchesStartingTrigger(value, false)) {
        hideTargetBar();
      }
      return;
    }

    if (!allowTrailing || !value.trim()) return;
    if (!isCaretAtEnd(field)) {
      keyTimes.delete(field);
      return;
    }

    const trailingCount = Math.max(1, config.input.trailingTriggerCount);
    const priorCount = trailingCount - 1;
    const now = Date.now();
    const times = (keyTimes.get(field) ?? []).filter(
      (time) => now - time <= config.input.trailingTriggerTimeoutMs,
    );
    times.push(now);
    keyTimes.set(field, times);

    // Only surface the optional target-language bar once the user is clearly chaining
    // repeated trigger presses (e.g. 2nd rapid space before 3rd), never on a single space.
    if (
      trailingCount >= 3 &&
      times.length === priorCount &&
      value.endsWith(trailingKey)
    ) {
      showTargetBar(field);
    }

    if (
      value.endsWith(trailingKey.repeat(priorCount)) &&
      isRepeatedKeyTrigger(
        times,
        trailingCount,
        config.input.trailingTriggerTimeoutMs,
      )
    ) {
      event.preventDefault();
      keyTimes.delete(field);
      const stripLength = trailingKey.length * priorCount;
      translate(
        field,
        stripLength > 0 ? value.slice(0, -stripLength) : value,
      );
    }
  };

  const onInput = (event: Event): void => {
    const field = resolveEditableFromEvent(event);
    if (!field) return;
    if (matchesStartingTrigger(fieldValue(field), false)) {
      showTargetBar(field);
    } else if (targetBar) {
      hideTargetBar();
    }
  };

  const onFocusOut = (event: FocusEvent): void => {
    const field = resolveEditableFromEvent(event);
    if (!field) return;
    if (focusOutTimer !== undefined) clearTimeout(focusOutTimer);
    focusOutTimer = setTimeout(() => {
      focusOutTimer = undefined;
      if (!targetBar?.matches(":hover")) hideTargetBar();
    }, 0);
  };

  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("input", onInput, true);
  document.addEventListener("focusout", onFocusOut, true);

  return () => {
    disposed = true;
    if (focusOutTimer !== undefined) {
      clearTimeout(focusOutTimer);
      focusOutTimer = undefined;
    }
    cancelPending();
    hideTargetBar();
    hideErrorNotice();
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("input", onInput, true);
    document.removeEventListener("focusout", onFocusOut, true);
  };
}

function normalizedTriggerKey(value: string): string {
  if (value === "space") return " ";
  if (value === "tab") return "Tab";
  return value || " ";
}
