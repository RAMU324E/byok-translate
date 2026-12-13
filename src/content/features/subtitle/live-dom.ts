import { normalizeLang } from "../../../shared/lang";
import {
  connectTranslatePort,
  type ContentTranslatePort,
  type TranslateResultMessage,
} from "../../../shared/messages";
import { resolvePromptPreset } from "../../../shared/prompt-presets";
import { glossaryForDomain } from "../../controller/patterns";
import { isParagraphTargetLanguage } from "../../extract/language";
import type { FeatureContext } from "../context";

export const LIVE_CAPTION_ATTR = "data-byok";
export const LIVE_CAPTION_VALUE = "live-caption-tr";
export const LIVE_CAPTION_STYLE_VALUE = "live-caption-style";
export const LIVE_CAPTION_CLASS = "byok-live-caption-tr";
export const DEFAULT_MUTATION_CHANGE_DELAY_MS = 650;
export const DEFAULT_MAX_WAIT_MS = 1_200;
export const MAX_LIVE_CAPTION_CACHE_SIZE = 200;
export const LIVE_CAPTION_ERROR_COOLDOWN_MS = 20_000;

export interface LiveSubtitleRule {
  readonly id: "googleMeet" | "team" | "zoom" | "twitter" | "tiktok";
  readonly name: string;
  readonly hostPatterns: readonly string[];
  readonly containerSelector: string;
  readonly textSelectors: readonly string[];
  readonly reportSelector?: string;
  readonly mutationChangeDelay: number;
  readonly isMeeting?: boolean;
}

/**
 * Built-in live DOM caption rules for meetings and livestreams.
 * Selectors mirror the battle-tested platform DOM rules.
 */
export const LIVE_SUBTITLE_RULES: readonly LiveSubtitleRule[] = [
  {
    id: "googleMeet",
    name: "Google Meet",
    hostPatterns: ["meet.google.com"],
    containerSelector: ".iOzk7[jsname='dsyhDe']",
    textSelectors: [".ygicle.VbkSUe"],
    reportSelector: ".iOzk7[jsname='dsyhDe']",
    mutationChangeDelay: 800,
    isMeeting: true,
  },
  {
    id: "team",
    name: "Microsoft Teams",
    hostPatterns: [
      "teams.microsoft.com",
      "teams.live.com",
      "teams.cloud.microsoft",
    ],
    containerSelector:
      'div[data-tid="closed-caption-v2-virtual-list-content"] > .ui-box',
    textSelectors: ["[data-tid='closed-caption-text']"],
    reportSelector: "[data-tid='closed-captions-renderer']",
    mutationChangeDelay: 800,
    isMeeting: true,
  },
  {
    id: "zoom",
    name: "Zoom Web",
    hostPatterns: ["*.zoom.us", "app.zoom.us"],
    containerSelector: ".live-transcription-subtitle__box",
    textSelectors: [
      "#live-transcription-subtitle",
      ".live-transcription-subtitle",
    ],
    reportSelector: ".meeting-client-inner",
    mutationChangeDelay: 800,
    isMeeting: true,
  },
  {
    id: "twitter",
    name: "X Spaces",
    hostPatterns: [
      "x.com",
      "www.x.com",
      "mobile.x.com",
      "pro.x.com",
      "twitter.com",
      "www.twitter.com",
      "mobile.twitter.com",
      "pro.twitter.com",
    ],
    containerSelector: ".r-13awgt0.r-1pi2tsx.r-13qz1uu > [role='listbox']",
    textSelectors: [
      '.r-13awgt0.r-1pi2tsx.r-13qz1uu > [role=\'listbox\'] .r-13awgt0.r-1lzbym2 > [dir="ltr"] > span',
    ],
    reportSelector:
      ".r-1awozwy.r-173mn98.r-1mf7evn.r-7e3msg, .r-1awozwy.r-173mn98.r-1y6u10y.r-1rtiivn",
    mutationChangeDelay: 800,
    isMeeting: false,
  },
  {
    id: "tiktok",
    name: "TikTok Live",
    hostPatterns: ["www.tiktok.com", "tiktok.com", "m.tiktok.com"],
    containerSelector: '[class*="DivInfoPosition"]',
    textSelectors: ['[class*="DivVideoClosedCaption"]'],
    reportSelector: '[class*="DivLeftContainer"]',
    mutationChangeDelay: 250,
    isMeeting: false,
  },
] as const;

const LIVE_CAPTION_CSS = `
[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"].${LIVE_CAPTION_CLASS} {
  display: block;
  margin-top: 0.2em;
  padding: 0.14em 0.45em;
  border-left: 2.5px solid #d97757;
  border-radius: 3px;
  background: rgba(15, 17, 21, 0.72);
  color: #f8fafc;
  font-size: 0.92em;
  line-height: 1.4;
  font-weight: 500;
  letter-spacing: 0.01em;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
  pointer-events: none;
  user-select: text;
  white-space: pre-wrap;
  word-break: break-word;
}
`.trim();

function parseUrl(input: string | URL): URL | undefined {
  if (input instanceof URL) return input;
  try {
    return new URL(input);
  } catch {
    return undefined;
  }
}

function matchHostPattern(hostname: string, pattern: string): boolean {
  const host = hostname.toLowerCase();
  const normalized = pattern.toLowerCase().trim();
  if (!normalized) return false;
  if (normalized.startsWith("*.")) {
    const base = normalized.slice(2);
    return host === base || host.endsWith(`.${base}`);
  }
  return host === normalized;
}

/** Match a page URL against built-in live meeting / livestream caption rules. */
export function matchLiveSubtitleRule(
  url: string | URL,
): LiveSubtitleRule | undefined {
  const parsed = parseUrl(url);
  if (!parsed) return undefined;
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return undefined;
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) return undefined;
  return LIVE_SUBTITLE_RULES.find((rule) =>
    rule.hostPatterns.some((pattern) => matchHostPattern(hostname, pattern)),
  );
}

/** Safely run querySelectorAll, returning an empty list for broken selectors. */
export function safeQuerySelectorAll(
  root: ParentNode,
  selector: string,
): Element[] {
  const trimmed = selector.trim();
  if (!trimmed) return [];
  try {
    return Array.from(root.querySelectorAll(trimmed));
  } catch {
    return [];
  }
}

function isValidSelector(doc: Document, selector: string): boolean {
  const trimmed = selector.trim();
  if (!trimmed) return false;
  try {
    doc.createDocumentFragment().querySelector(trimmed);
    return true;
  } catch {
    return false;
  }
}

function sanitizeSelectors(
  doc: Document,
  selectors: readonly string[],
): string[] {
  const valid: string[] = [];
  for (const selector of selectors) {
    const trimmed = selector.trim();
    if (trimmed && isValidSelector(doc, trimmed)) {
      valid.push(trimmed);
    }
  }
  return valid;
}

function isInjectedCaptionNode(node: Node | null): boolean {
  if (!node) return false;
  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as Element;
    return (
      el.getAttribute(LIVE_CAPTION_ATTR) === LIVE_CAPTION_VALUE ||
      el.getAttribute(LIVE_CAPTION_ATTR) === LIVE_CAPTION_STYLE_VALUE ||
      el.closest(`[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`) !== null
    );
  }
  return (
    node.parentElement?.closest(
      `[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`,
    ) !== null && node.parentElement !== null
  );
}

function findInjectedNode(element: Element): HTMLElement | null {
  for (let child = element.firstElementChild; child; child = child.nextElementSibling) {
    if (
      child instanceof HTMLElement &&
      child.getAttribute(LIVE_CAPTION_ATTR) === LIVE_CAPTION_VALUE
    ) {
      return child;
    }
  }
  return null;
}

/** Extract clean source caption text while ignoring any injected translation node. */
export function extractLiveCaptionText(element: Element): string {
  const parts: string[] = [];
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.nodeValue) parts.push(node.nodeValue);
      return;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      if (el.getAttribute(LIVE_CAPTION_ATTR) === LIVE_CAPTION_VALUE) {
        return;
      }
      for (let child = el.firstChild; child; child = child.nextSibling) {
        walk(child);
      }
    }
  };
  walk(element);
  return parts.join("").replace(/\s+/g, " ").trim();
}

function findCaptionElements(
  doc: Document,
  containerSelector: string,
  textSelectors: readonly string[],
): Element[] {
  const containers = containerSelector
    ? safeQuerySelectorAll(doc, containerSelector)
    : [];
  const found = new Set<Element>();

  if (containers.length > 0) {
    for (const selector of textSelectors) {
      for (const container of containers) {
        for (const el of safeQuerySelectorAll(container, selector)) {
          if (!isInjectedCaptionNode(el)) found.add(el);
        }
      }
      // Some platform rules (e.g. X Spaces) include the container in textSelectors.
      for (const el of safeQuerySelectorAll(doc, selector)) {
        if (
          !isInjectedCaptionNode(el) &&
          containers.some((container) => container === el || container.contains(el))
        ) {
          found.add(el);
        }
      }
    }
  }

  if (found.size === 0) {
    for (const selector of textSelectors) {
      for (const el of safeQuerySelectorAll(doc, selector)) {
        if (!isInjectedCaptionNode(el)) found.add(el);
      }
    }
  }

  return Array.from(found);
}

function isSelfOnlyMutationRecord(record: MutationRecord): boolean {
  if (isInjectedCaptionNode(record.target)) return true;
  if (record.type === "childList") {
    const touchedNodes = [
      ...Array.from(record.addedNodes),
      ...Array.from(record.removedNodes),
    ];
    if (
      touchedNodes.length > 0 &&
      touchedNodes.every((node) => isInjectedCaptionNode(node))
    ) {
      return true;
    }
  }
  return false;
}

class LruCache {
  private readonly store = new Map<string, string>();

  constructor(private readonly maxSize: number) {}

  get(key: string): string | undefined {
    const value = this.store.get(key);
    if (value === undefined) return undefined;
    this.store.delete(key);
    this.store.set(key, value);
    return value;
  }

  set(key: string, value: string): void {
    if (this.store.has(key)) this.store.delete(key);
    this.store.set(key, value);
    if (this.store.size > this.maxSize) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
  }

  clear(): void {
    this.store.clear();
  }
}

interface PendingPortRequest {
  paragraphId: string;
  resolve(text: string): void;
  reject(error: Error): void;
}

export interface LiveDomSubtitleOptions {
  url?: string | URL;
  document?: Document;
  openPort?: () => ContentTranslatePort;
  rule?: LiveSubtitleRule;
  hasActiveSession?: () => boolean;
}

/**
 * Initialize debounced live DOM caption translation for meetings and livestreams.
 * Returns a dispose function that cleans up observers, timers, ports, and DOM nodes.
 */
export function initLiveDomSubtitles(
  ctx: FeatureContext,
  options: LiveDomSubtitleOptions = {},
): () => void {
  if (!ctx.config.subtitle?.enabled) {
    return () => undefined;
  }

  const targetUrl = options.url ?? window.location.href;
  const rule = options.rule ?? matchLiveSubtitleRule(targetUrl);
  if (!rule) {
    return () => undefined;
  }

  const doc = options.document ?? document;
  const openPort = options.openPort ?? connectTranslatePort;
  const validContainerSelector = isValidSelector(doc, rule.containerSelector)
    ? rule.containerSelector.trim()
    : "";
  const validTextSelectors = sanitizeSelectors(doc, rule.textSelectors);
  if (validTextSelectors.length === 0) {
    return () => undefined;
  }

  const parsedUrl = parseUrl(targetUrl);
  const hostname = parsedUrl?.hostname ?? "";
  const debounceMs =
    typeof rule.mutationChangeDelay === "number" &&
    Number.isFinite(rule.mutationChangeDelay) &&
    rule.mutationChangeDelay >= 0
      ? rule.mutationChangeDelay
      : DEFAULT_MUTATION_CHANGE_DELAY_MS;
  const maxWaitMs = Math.max(DEFAULT_MAX_WAIT_MS, debounceMs * 2);

  const cache = new LruCache(MAX_LIVE_CAPTION_CACHE_SIZE);
  const failedCooldown = new Map<string, number>();
  const inFlightText = new Map<string, Promise<string>>();
  const lastTranslatedText = new WeakMap<Element, string>();
  const inFlightElementText = new WeakMap<Element, string>();
  const pendingRequests = new Map<string, PendingPortRequest>();

  const recordFailedCooldown = (key: string): void => {
    const now = Date.now();
    failedCooldown.delete(key);
    failedCooldown.set(key, now + LIVE_CAPTION_ERROR_COOLDOWN_MS);
    if (failedCooldown.size > MAX_LIVE_CAPTION_CACHE_SIZE) {
      for (const [entryKey, expiresAt] of failedCooldown) {
        if (expiresAt <= now) {
          failedCooldown.delete(entryKey);
        } else {
          break;
        }
      }
      while (failedCooldown.size > MAX_LIVE_CAPTION_CACHE_SIZE) {
        const oldest = failedCooldown.keys().next().value;
        if (oldest === undefined) break;
        failedCooldown.delete(oldest);
      }
    }
  };

  const isInFailedCooldown = (key: string): boolean => {
    const expiresAt = failedCooldown.get(key);
    if (expiresAt === undefined) return false;
    if (Date.now() < expiresAt) return true;
    failedCooldown.delete(key);
    return false;
  };

  let disposed = false;
  let port: ContentTranslatePort | undefined;
  let stopPortMessage: (() => void) | undefined;
  let stopPortDisconnect: (() => void) | undefined;
  let styleEl: HTMLStyleElement | undefined;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let debounceWindowStart: number | undefined;
  let requestSeq = 0;

  const ensureStyle = (): void => {
    if (styleEl?.isConnected) return;
    const existing = doc.querySelector<HTMLStyleElement>(
      `style[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_STYLE_VALUE}"]`,
    );
    if (existing) {
      if (!existing.hasAttribute("data-imt")) {
        existing.setAttribute("data-imt", LIVE_CAPTION_STYLE_VALUE);
      }
      styleEl = existing;
      return;
    }
    const mountTarget = doc.head ?? doc.documentElement;
    if (!mountTarget) return;
    const style = doc.createElement("style");
    style.setAttribute(LIVE_CAPTION_ATTR, LIVE_CAPTION_STYLE_VALUE);
    style.setAttribute("data-imt", LIVE_CAPTION_STYLE_VALUE);
    style.textContent = LIVE_CAPTION_CSS;
    mountTarget.appendChild(style);
    styleEl = style;
  };

  const resetPort = (reason: string): void => {
    stopPortMessage?.();
    stopPortDisconnect?.();
    stopPortMessage = undefined;
    stopPortDisconnect = undefined;
    port = undefined;
    for (const [requestId, pending] of pendingRequests) {
      pendingRequests.delete(requestId);
      pending.reject(new Error(reason));
    }
  };

  const handlePortMessage = (message: TranslateResultMessage): void => {
    const pending = pendingRequests.get(message.requestId);
    if (!pending) return;
    for (const result of message.results) {
      if (result.id !== pending.paragraphId) continue;
      pendingRequests.delete(message.requestId);
      if (result.error) {
        pending.reject(new Error(result.error.message));
      } else {
        pending.resolve(result.text ?? "");
      }
      return;
    }
    if (message.done) {
      pendingRequests.delete(message.requestId);
      pending.reject(new Error("Live caption translation completed without result."));
    }
  };

  const ensurePort = (): ContentTranslatePort => {
    if (port) return port;
    const nextPort = openPort();
    port = nextPort;
    stopPortMessage = nextPort.onMessage(handlePortMessage);
    stopPortDisconnect = nextPort.onDisconnect(() => {
      if (port === nextPort) {
        resetPort("Live caption translation port disconnected.");
      }
    });
    return nextPort;
  };

  const translateViaPort = (sourceText: string): Promise<string> => {
    const from = normalizeLang(ctx.config.sourceLanguage);
    const to = normalizeLang(ctx.config.targetLanguage);
    if (to === "auto") {
      return Promise.resolve("");
    }
    const cacheKey = `${from}\u0000${to}\u0000${sourceText}`;
    const cached = cache.get(cacheKey);
    if (cached !== undefined) return Promise.resolve(cached);

    const existingPromise = inFlightText.get(cacheKey);
    if (existingPromise) return existingPromise;

    const effectiveHostname =
      hostname || (typeof window !== "undefined" ? window.location.hostname : "");
    const glossary = glossaryForDomain(
      [...(ctx.config.glossaries ?? []), ...(ctx.rule.glossaries ?? [])],
      effectiveHostname,
    ).map(({ k, v }) => ({ k, v }));

    const promise = new Promise<string>((resolve, reject) => {
      if (disposed) {
        reject(new Error("Live DOM subtitle translator disposed."));
        return;
      }
      const requestId = `live-caption-${Date.now().toString(36)}-${++requestSeq}`;
      const paragraphId = `${requestId}-0`;
      pendingRequests.set(requestId, { paragraphId, resolve, reject });

      let activePort: ContentTranslatePort | undefined;
      try {
        activePort = ensurePort();
        activePort.postMessage({
          type: "translate",
          requestId,
          paragraphs: [
            {
              id: paragraphId,
              text: sourceText,
              priority: "interactive",
            },
          ],
          from,
          to,
          service: ctx.rule.service ?? ctx.config.service,
          glossary,
          promptPreset: resolvePromptPreset(ctx.config.promptPreset, effectiveHostname),
          priority: "interactive",
          context: {
            title: doc.title || rule.name,
          },
        });
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        pendingRequests.delete(requestId);
        resetPort(err.message);
        if (activePort) {
          try {
            activePort.disconnect();
          } catch {
            // Ignore already-closed ports.
          }
        }
        reject(err);
      }
    })
      .then(
        (translated) => {
          inFlightText.delete(cacheKey);
          failedCooldown.delete(cacheKey);
          const cleaned = translated.trim();
          if (cleaned) cache.set(cacheKey, cleaned);
          return cleaned;
        },
        (error) => {
          inFlightText.delete(cacheKey);
          if (!disposed) {
            recordFailedCooldown(cacheKey);
          }
          throw error;
        },
      );

    inFlightText.set(cacheKey, promise);
    return promise;
  };

  const renderTranslation = (element: Element, translation: string): void => {
    ensureStyle();
    let trNode = findInjectedNode(element);
    if (!trNode) {
      const tagName =
        element.tagName === "SPAN" || element.tagName === "P" ? "span" : "div";
      trNode = doc.createElement(tagName);
      trNode.setAttribute(LIVE_CAPTION_ATTR, LIVE_CAPTION_VALUE);
      trNode.setAttribute("data-imt", LIVE_CAPTION_VALUE);
      trNode.setAttribute("translate", "no");
      trNode.className = LIVE_CAPTION_CLASS;
      element.appendChild(trNode);
    }
    if (trNode.textContent !== translation) {
      trNode.textContent = translation;
    }
  };

  const processCaptionElement = (element: Element): void => {
    if (disposed || !element.isConnected) return;
    if (options.hasActiveSession?.()) {
      findInjectedNode(element)?.remove();
      lastTranslatedText.delete(element);
      return;
    }
    const from = normalizeLang(ctx.config.sourceLanguage);
    const to = normalizeLang(ctx.config.targetLanguage);
    if (to === "auto") return;

    const sourceText = extractLiveCaptionText(element);
    const existingNode = findInjectedNode(element);

    if (sourceText.length < 2) {
      existingNode?.remove();
      lastTranslatedText.delete(element);
      return;
    }

    if (
      isParagraphTargetLanguage(
        sourceText,
        to,
        ctx.config.translationLanguagePairs ?? [],
      )
    ) {
      existingNode?.remove();
      lastTranslatedText.set(element, sourceText);
      return;
    }

    if (lastTranslatedText.get(element) === sourceText && existingNode) {
      return;
    }

    if (inFlightElementText.get(element) === sourceText) {
      return;
    }

    const cacheKey = `${from}\u0000${to}\u0000${sourceText}`;
    const cached = cache.get(cacheKey);
    if (cached !== undefined) {
      renderTranslation(element, cached);
      lastTranslatedText.set(element, sourceText);
      return;
    }

    if (isInFailedCooldown(cacheKey)) {
      return;
    }

    inFlightElementText.set(element, sourceText);
    void translateViaPort(sourceText)
      .then((translation) => {
        if (inFlightElementText.get(element) === sourceText) {
          inFlightElementText.delete(element);
        }
        if (
          disposed ||
          !element.isConnected ||
          !translation ||
          options.hasActiveSession?.()
        ) {
          return;
        }
        const currentText = extractLiveCaptionText(element);
        if (currentText === sourceText) {
          renderTranslation(element, translation);
          lastTranslatedText.set(element, sourceText);
          return;
        }
        if (currentText.startsWith(sourceText)) {
          const alreadyRendered = lastTranslatedText.get(element);
          if (
            !alreadyRendered ||
            alreadyRendered.length < sourceText.length ||
            !currentText.startsWith(alreadyRendered)
          ) {
            renderTranslation(element, translation);
            lastTranslatedText.set(element, sourceText);
          }
          scheduleScan();
        }
      })
      .catch(() => {
        if (inFlightElementText.get(element) === sourceText) {
          inFlightElementText.delete(element);
        }
      });
  };

  const clearAllInjectedNodes = (): void => {
    for (const node of safeQuerySelectorAll(
      doc,
      `[${LIVE_CAPTION_ATTR}="${LIVE_CAPTION_VALUE}"]`,
    )) {
      node.remove();
    }
  };

  const scanCaptions = (): void => {
    if (disposed) return;
    syncObservedContainers();
    if (options.hasActiveSession?.()) {
      clearAllInjectedNodes();
      return;
    }
    const elements = findCaptionElements(
      doc,
      validContainerSelector,
      validTextSelectors,
    );
    for (const element of elements) {
      processCaptionElement(element);
    }
  };

  const scheduleScan = (): void => {
    if (disposed) return;
    const now = Date.now();
    if (debounceWindowStart === undefined) {
      debounceWindowStart = now;
    }
    const elapsed = now - debounceWindowStart;
    const remaining = Math.max(0, maxWaitMs - elapsed);
    const delay = Math.min(debounceMs, remaining);
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined;
      debounceWindowStart = undefined;
      scanCaptions();
    }, delay);
  };

  const observedContainers = new Set<Element>();
  const containerObserver = new MutationObserver((records) => {
    if (disposed) return;
    if (records.every(isSelfOnlyMutationRecord)) return;
    scheduleScan();
  });

  const resolveObserveTargets = (): Element[] => {
    if (validContainerSelector) {
      return safeQuerySelectorAll(doc, validContainerSelector).filter(
        (el) => !isInjectedCaptionNode(el),
      );
    }
    return findCaptionElements(doc, "", validTextSelectors);
  };

  const syncObservedContainers = (): boolean => {
    if (disposed) return false;
    const current = new Set(resolveObserveTargets());
    let changed = false;
    for (const existing of observedContainers) {
      if (!existing.isConnected || !current.has(existing)) {
        changed = true;
        break;
      }
    }
    if (!changed && current.size !== observedContainers.size) {
      changed = true;
    }
    if (!changed) return false;

    containerObserver.disconnect();
    observedContainers.clear();
    for (const el of current) {
      observedContainers.add(el);
      containerObserver.observe(el, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }
    return true;
  };

  const hasExpiredCooldown = (): boolean => {
    if (failedCooldown.size === 0) return false;
    const now = Date.now();
    for (const expiresAt of failedCooldown.values()) {
      if (now >= expiresAt) return true;
    }
    return false;
  };

  const observerTarget = doc.body ?? doc.documentElement;
  const bodyObserver = new MutationObserver((records) => {
    if (disposed) return;
    if (records.every(isSelfOnlyMutationRecord)) return;
    const containersChanged = syncObservedContainers();
    if (
      containersChanged ||
      observedContainers.size === 0 ||
      hasExpiredCooldown()
    ) {
      scheduleScan();
    }
  });

  if (observerTarget) {
    // Watch body for childList only (no heavy characterData on full document.body);
    // once caption containers mount, containerObserver observes them directly with characterData.
    bodyObserver.observe(observerTarget, {
      childList: true,
      subtree: true,
    });
  }

  // Pick up captions that were already mounted before initialization.
  syncObservedContainers();
  scheduleScan();

  return () => {
    if (disposed) return;
    disposed = true;
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
      debounceTimer = undefined;
    }
    debounceWindowStart = undefined;
    bodyObserver.disconnect();
    containerObserver.disconnect();
    observedContainers.clear();
    const activePort = port;
    resetPort("Live DOM subtitle translator disposed.");
    if (activePort) {
      try {
        activePort.disconnect();
      } catch {
        // Ignore already-closed ports.
      }
    }
    inFlightText.clear();
    failedCooldown.clear();
    cache.clear();
    clearAllInjectedNodes();
    styleEl?.remove();
    styleEl = undefined;
  };
}
