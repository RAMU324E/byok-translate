import {
  getInPlaceOriginalValue,
  isActiveInPlaceTextNode,
} from "../render/inject";
import { notifyUrlCheck } from "./url-change";

export interface MutationObserverOptions {
  debounceMs?: number;
  streamingStableMs?: number;
  excludeSelectors?: readonly string[];
  aiStreamingSelectors?: readonly string[];
  onUrlChange?: (url: string) => void;
}

interface StabilityState {
  lengths: number[];
  times: number[];
  lastLen: number;
  lastText: string;
  count: number;
  firstAt: number;
  lastAt: number;
}

const STREAMING_WINDOW_MS = 1_500;
const OSCILLATION_WINDOW_MS = 7_000;
const OSCILLATION_MIN_COUNT = 6;
const OSCILLATION_MAX_DELTA = 4;
const MAX_AI_STREAMING_DEFERS = 5;

const BLOCK_LIKE_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "DD",
  "DETAILS",
  "DIALOG",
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
  "TABLE",
  "TBODY",
  "TD",
  "TFOOT",
  "TH",
  "THEAD",
  "TR",
  "UL",
]);

function owningElement(node: Node): Element | null {
  return node.nodeType === Node.ELEMENT_NODE
    ? (node as Element)
    : node.parentElement;
}

const IGNORED_IMT_SELECTOR =
  '[data-imt]:not([data-imt="source"]), [data-imt-dynamic-skip="true"], [data-byok], [data-byok-spinner]';

function isExtensionOwnedElement(node: Node): boolean {
  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  const el = node as Element;
  return (
    el.hasAttribute("data-imt") ||
    el.hasAttribute("data-byok") ||
    el.hasAttribute("data-byok-spinner")
  );
}

function isIgnored(node: Node, excludeSelectors: readonly string[]): boolean {
  if (isActiveInPlaceTextNode(node)) {
    return true;
  }
  const element = owningElement(node);
  if (!element) {
    return false;
  }
  if (
    element.matches(IGNORED_IMT_SELECTOR) ||
    element.closest(IGNORED_IMT_SELECTOR)
  ) {
    return true;
  }
  return excludeSelectors.some((selector) => {
    try {
      return element.matches(selector) || element.closest(selector) !== null;
    } catch {
      return false;
    }
  });
}

function getAiStreamingState(
  element: Element,
  selectors: readonly string[],
): { ancestorActive: boolean; documentActive: boolean } {
  if (!selectors.length) {
    return { ancestorActive: false, documentActive: false };
  }
  let ancestorActive = false;
  let documentActive = false;
  const doc = element.ownerDocument;
  for (const selector of selectors) {
    try {
      if (element.matches(selector) || element.closest(selector) !== null) {
        ancestorActive = true;
        documentActive = true;
        break;
      }
      if (!documentActive && doc?.querySelector(selector) !== null) {
        documentActive = true;
      }
    } catch {
      // Ignore invalid selectors.
    }
  }
  return { ancestorActive, documentActive };
}

function readSourceText(element: Element): string {
  let result = "";
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      result += getInPlaceOriginalValue(node) ?? node.nodeValue ?? "";
      return;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      if (el.hasAttribute("data-byok") || el.hasAttribute("data-byok-spinner")) {
        return;
      }
      const imt = el.getAttribute("data-imt");
      if (imt !== null && imt !== "source") return;
      for (let child = el.firstChild; child; child = child.nextSibling) {
        walk(child);
      }
    }
  };
  walk(element);
  return result;
}

function isStrictlyMonotonicIncreasing(values: readonly number[]): boolean {
  if (values.length < 2) return false;
  for (let i = 1; i < values.length; i += 1) {
    if (values[i]! <= values[i - 1]!) {
      return false;
    }
  }
  return true;
}

function isInPlaceTextChildList(record: MutationRecord): boolean {
  if (record.type !== "childList") return false;
  if (record.target.nodeType !== Node.ELEMENT_NODE) return false;

  const relevantAdded = [...record.addedNodes].filter((node) => {
    if (node.nodeType !== Node.ELEMENT_NODE) return true;
    return !isExtensionOwnedElement(node);
  });
  if (relevantAdded.length === 0) return false;

  const hasBlockAddition = relevantAdded.some(
    (node) =>
      node.nodeType === Node.ELEMENT_NODE &&
      BLOCK_LIKE_TAGS.has((node as Element).tagName.toUpperCase()),
  );
  if (hasBlockAddition) return false;

  // Adding/replacing text nodes or inline token spans inside the same container.
  return relevantAdded.some(
    (node) =>
      node.nodeType === Node.TEXT_NODE || node.nodeType === Node.ELEMENT_NODE,
  );
}

function readWindowHref(root: Node): { win: Window | null; href: string | null } {
  try {
    const doc =
      root.nodeType === Node.DOCUMENT_NODE
        ? (root as Document)
        : root.ownerDocument;
    const win = doc?.defaultView ?? null;
    const href = win?.location?.href ?? null;
    return { win, href };
  } catch {
    return { win: null, href: null };
  }
}

/** Observe page changes, excluding extension-owned and configured subtrees. */
export function observeMutations(
  root: Node,
  onChanged: (nodes: Node[]) => void,
  options: MutationObserverOptions = {},
): () => void {
  const debounceMs = options.debounceMs ?? 100;
  const streamingStableMs = options.streamingStableMs ?? 800;
  const aiStreamingStableMs = Math.max(streamingStableMs * 2, 1600);
  const excludeSelectors = options.excludeSelectors ?? [];
  const aiStreamingSelectors = options.aiStreamingSelectors ?? [];
  const pending = new Set<Node>();
  const stabilityMap = new WeakMap<Element, StabilityState>();
  const stabilityTimers = new Map<Element, ReturnType<typeof setTimeout>>();
  const streamingDefers = new WeakMap<Element, number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastBaseUrl = readWindowHref(root).href?.split("#")[0] ?? null;

  const checkUrlChange = (): void => {
    const { win, href } = readWindowHref(root);
    if (!href) return;
    const baseUrl = href.split("#")[0] ?? href;
    if (lastBaseUrl !== null && baseUrl !== lastBaseUrl) {
      lastBaseUrl = baseUrl;
      options.onUrlChange?.(href);
      if (win) {
        notifyUrlCheck(win);
      }
    } else if (lastBaseUrl === null) {
      lastBaseUrl = baseUrl;
    }
  };

  const flush = (): void => {
    timer = undefined;
    if (pending.size === 0) {
      return;
    }
    const nodes = [...pending];
    pending.clear();
    onChanged(nodes);
  };

  const schedule = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    timer = setTimeout(flush, debounceMs);
  };

  const removeFromPending = (element: Element): void => {
    for (const existing of [...pending]) {
      if (existing === element || element.contains(existing)) {
        pending.delete(existing);
      }
    }
  };

  const cancelStabilityTimer = (element: Element): void => {
    const handle = stabilityTimers.get(element);
    if (handle !== undefined) {
      clearTimeout(handle);
      stabilityTimers.delete(element);
    }
  };

  const scheduleStabilityFlush = (
    element: Element,
    delayMs = streamingStableMs,
  ): void => {
    cancelStabilityTimer(element);
    const handle = setTimeout(() => {
      stabilityTimers.delete(element);
      if (!element.isConnected || isIgnored(element, excludeSelectors)) {
        streamingDefers.delete(element);
        return;
      }
      if (aiStreamingSelectors.length > 0) {
        const streaming = getAiStreamingState(element, aiStreamingSelectors);
        const defers = streamingDefers.get(element) ?? 0;
        if (streaming.ancestorActive && defers < MAX_AI_STREAMING_DEFERS) {
          streamingDefers.set(element, defers + 1);
          scheduleStabilityFlush(element, streamingStableMs);
          return;
        }
      }
      streamingDefers.delete(element);
      onChanged([element]);
    }, delayMs);
    stabilityTimers.set(element, handle);
  };

  const queue = (node: Node): void => {
    if (isIgnored(node, excludeSelectors)) {
      return;
    }
    for (const existing of pending) {
      if (existing === node || existing.contains(node)) {
        return;
      }
      if (node.contains(existing)) {
        pending.delete(existing);
      }
    }
    pending.add(node);
    schedule();
  };

  const seedAddedSubtree = (node: Node, now: number): void => {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    if (stabilityMap.has(el)) return;
    const text = readSourceText(el);
    if (!text.length) return;
    stabilityMap.set(el, {
      lengths: [text.length],
      times: [now],
      lastLen: text.length,
      lastText: text,
      count: 1,
      firstAt: now,
      lastAt: now,
    });
  };

  const handleInPlaceTextMutation = (
    element: Element,
    nodeToQueue: Node,
  ): void => {
    if (isIgnored(element, excludeSelectors)) {
      return;
    }
    const now = Date.now();
    const text = readSourceText(element);
    const len = text.length;
    const prev = stabilityMap.get(element);
    const streaming = getAiStreamingState(element, aiStreamingSelectors);
    const isAiStreaming = streaming.ancestorActive || streaming.documentActive;

    if (!prev) {
      stabilityMap.set(element, {
        lengths: [len],
        times: [now],
        lastLen: len,
        lastText: text,
        count: 1,
        firstAt: now,
        lastAt: now,
      });
      if (isAiStreaming) {
        streamingDefers.set(element, 0);
        removeFromPending(element);
        scheduleStabilityFlush(element, aiStreamingStableMs);
        return;
      }
      queue(nodeToQueue);
      return;
    }

    if (text === prev.lastText) {
      return;
    }

    const prevLastLen = prev.lastLen;
    const prevLastAt = prev.lastAt;

    // Keep sliding window of mutations within OSCILLATION_WINDOW_MS (7000ms).
    while (
      prev.times.length > 0 &&
      now - prev.times[0]! > OSCILLATION_WINDOW_MS
    ) {
      prev.times.shift();
      prev.lengths.shift();
    }
    prev.times.push(now);
    prev.lengths.push(len);
    prev.lastLen = len;
    prev.lastText = text;
    prev.count = prev.times.length;
    prev.firstAt = prev.times[0]!;
    prev.lastAt = now;

    // Case C: Rapidly oscillating small-delta container (live clocks, timers, tickers, counters).
    const firstLen = prev.lengths[0]!;
    if (
      prev.count >= OSCILLATION_MIN_COUNT &&
      now - prev.firstAt <= OSCILLATION_WINDOW_MS &&
      Math.abs(len - firstLen) <= OSCILLATION_MAX_DELTA &&
      !isStrictlyMonotonicIncreasing(prev.lengths)
    ) {
      element.setAttribute("data-imt-dynamic-skip", "true");
      cancelStabilityTimer(element);
      removeFromPending(element);
      return;
    }

    // Case B: Monotonically growing text in the same container or active AI streaming indicator.
    const withinStreamWindow = now - prevLastAt <= STREAMING_WINDOW_MS;
    if (
      isAiStreaming ||
      (withinStreamWindow &&
        ((prevLastLen > 0 && len > prevLastLen) || stabilityTimers.has(element)))
    ) {
      streamingDefers.set(element, 0);
      removeFromPending(element);
      scheduleStabilityFlush(
        element,
        isAiStreaming ? aiStreamingStableMs : streamingStableMs,
      );
      return;
    }

    // Case A: Ordinary static or one-off text update -> flush at fast debounceMs.
    queue(nodeToQueue);
  };

  const observer = new MutationObserver((records) => {
    checkUrlChange();
    const now = Date.now();
    for (const record of records) {
      if (isIgnored(record.target, excludeSelectors)) {
        continue;
      }

      if (record.type === "characterData") {
        if (isActiveInPlaceTextNode(record.target)) {
          continue;
        }
        const owner = owningElement(record.target);
        if (owner) {
          handleInPlaceTextMutation(owner, record.target);
        } else {
          queue(record.target);
        }
        continue;
      }

      if (isInPlaceTextChildList(record)) {
        const targetEl = record.target as Element;
        const firstAdded = [...record.addedNodes].find(
          (node) => !isIgnored(node, excludeSelectors),
        );
        handleInPlaceTextMutation(targetEl, firstAdded ?? targetEl);
        continue;
      }

      for (const node of record.addedNodes) {
        if (isExtensionOwnedElement(node)) {
          continue;
        }
        if (!isIgnored(node, excludeSelectors)) {
          seedAddedSubtree(node, now);
          if (
            node.nodeType === Node.ELEMENT_NODE &&
            aiStreamingSelectors.length > 0
          ) {
            const addedEl = node as Element;
            const streaming = getAiStreamingState(addedEl, aiStreamingSelectors);
            if (streaming.ancestorActive) {
              streamingDefers.set(addedEl, 0);
              removeFromPending(addedEl);
              scheduleStabilityFlush(addedEl, aiStreamingStableMs);
              continue;
            }
          }
          queue(node);
        }
      }

      if (
        record.addedNodes.length === 0 &&
        [...record.removedNodes].some(
          (node) =>
            !isExtensionOwnedElement(node) && !isIgnored(node, excludeSelectors),
        )
      ) {
        queue(record.target);
      }
    }
  });

  observer.observe(root, {
    characterData: true,
    childList: true,
    subtree: true,
  });

  return () => {
    observer.disconnect();
    pending.clear();
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    for (const handle of stabilityTimers.values()) {
      clearTimeout(handle);
    }
    stabilityTimers.clear();
  };
}
