import {
  ASSISTANT_PORT_NAME,
  createAssistantClient,
  type AssistantClient,
  type AssistantRequest,
} from "../../shared/k-assistant";
import { detectLang } from "../../shared/lang";
import type { LangCode } from "../../shared/types";
import { createStyleEl, h, svgEl } from "../render/dom-builder";
import { languageName, setUiLocaleOverride, t } from "../../ui/shared/i18n";
import type { FeatureContext } from "./context";
import { withKDefaults } from "../../shared/k-types";

export interface SelectionAnchor {
  left: number;
  top: number;
  right: number;
  bottom: number;
  triggerLeft: number;
  triggerTop: number;
  pointerX?: number;
}

export interface PanelPlacement {
  left: number;
  top: number;
  side: "below" | "above";
  maxHeight: number;
}

const VIEWPORT_MARGIN = 10;
const PANEL_ANCHOR_GAP = 8;
const PANEL_MAX_WIDTH = 360;
const PANEL_MAX_HEIGHT = 420;

/**
 * Compute viewport-safe panel coordinates around a selection anchor.
 * Automatically flips above the selection when near the bottom of the viewport,
 * keeps the chosen side stable while streaming grows height, and strictly clamps
 * both axes inside the visible viewport.
 */
export function computePanelPosition(
  anchor: SelectionAnchor,
  panelWidth: number,
  panelHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  preferredSide?: "below" | "above",
): PanelPlacement {
  const safeViewportW = Math.max(200, viewportWidth || 1024);
  const safeViewportH = Math.max(200, viewportHeight || 768);
  const maxHeight = Math.max(
    120,
    Math.min(
      PANEL_MAX_HEIGHT,
      Math.round(safeViewportH * 0.6),
      safeViewportH - VIEWPORT_MARGIN * 2,
    ),
  );
  const clampedW = Math.min(
    Math.max(160, panelWidth || PANEL_MAX_WIDTH),
    Math.max(160, safeViewportW - VIEWPORT_MARGIN * 2),
  );
  const measuredH = Math.min(Math.max(panelHeight || 0, 80), maxHeight);
  const estimateH = Math.min(Math.max(measuredH, 160), maxHeight);

  const anchorTop = Math.max(0, Math.min(safeViewportH, anchor.top));
  const anchorBottom = Math.max(anchorTop, Math.min(safeViewportH, anchor.bottom));
  const anchorLeft = Math.max(0, Math.min(safeViewportW, anchor.left));
  const anchorRight = Math.max(anchorLeft, Math.min(safeViewportW, anchor.right));

  const spaceBelow = Math.max(
    0,
    safeViewportH - anchorBottom - PANEL_ANCHOR_GAP - VIEWPORT_MARGIN,
  );
  const spaceAbove = Math.max(
    0,
    anchorTop - PANEL_ANCHOR_GAP - VIEWPORT_MARGIN,
  );
  const minComfortableBelow = Math.min(220, Math.round(safeViewportH * 0.35));

  let side: "below" | "above";
  if (preferredSide === "above") {
    side = spaceAbove < 100 && spaceBelow > spaceAbove ? "below" : "above";
  } else if (preferredSide === "below") {
    side =
      measuredH <= spaceBelow || spaceAbove <= spaceBelow ? "below" : "above";
  } else if (
    estimateH <= spaceBelow &&
    spaceBelow >= minComfortableBelow
  ) {
    side = "below";
  } else if (estimateH <= spaceAbove) {
    side = "above";
  } else {
    side = spaceAbove > spaceBelow ? "above" : "below";
  }

  const chosenSpace = side === "above" ? spaceAbove : spaceBelow;
  const effectiveMaxHeight =
    chosenSpace >= 220 ? Math.min(maxHeight, Math.floor(chosenSpace)) : maxHeight;
  const clampedMeasuredH = Math.min(measuredH, effectiveMaxHeight);

  const rawTop =
    side === "above"
      ? anchorTop - PANEL_ANCHOR_GAP - clampedMeasuredH
      : anchorBottom + PANEL_ANCHOR_GAP;
  const maxTop = Math.max(
    VIEWPORT_MARGIN,
    safeViewportH - VIEWPORT_MARGIN - clampedMeasuredH,
  );
  const top = Math.round(
    Math.max(VIEWPORT_MARGIN, Math.min(rawTop, maxTop)),
  );

  const selectionWidth = anchorRight - anchorLeft;
  let rawLeft: number;
  if (selectionWidth <= clampedW) {
    rawLeft = anchorLeft + selectionWidth / 2 - clampedW / 2;
  } else if (
    typeof anchor.pointerX === "number" &&
    Number.isFinite(anchor.pointerX)
  ) {
    const clampedToSelection = Math.max(
      anchorLeft,
      Math.min(anchor.pointerX - clampedW / 2, anchorRight - clampedW),
    );
    rawLeft = clampedToSelection;
  } else {
    rawLeft = anchorLeft;
  }
  const maxLeft = Math.max(
    VIEWPORT_MARGIN,
    safeViewportW - VIEWPORT_MARGIN - clampedW,
  );
  const left = Math.round(
    Math.max(VIEWPORT_MARGIN, Math.min(rawLeft, maxLeft)),
  );

  return { left, top, side, maxHeight: effectiveMaxHeight };
}

export interface DictionaryPart {
  partOfSpeech: string;
  definitions: string[];
  examples: string[];
}

export interface DictionaryResult {
  word: string;
  phonetic?: string;
  parts: DictionaryPart[];
}

export interface SelectionOptions {
  assistant?: AssistantClient;
  speech?: SpeechSynthesis;
}

export const DICTIONARY_PROMPT = `Return ONLY raw compact JSON (no markdown fences, no commentary) with exact keys: {"word":"","phonetic":"","parts":[{"partOfSpeech":"","definitions":[""],"examples":[""]}]}. Format "phonetic" as standard IPA wrapped in slashes (e.g. "/kəmˈpaɪld/", or kana reading for Japanese words). Localize "partOfSpeech" into the target language (e.g. "形容词", "动词" for Chinese; "adj.", "verb" for English). Give 1-2 crisp, accurate definitions in the target language without wordy filler or redundant synonym notes. Each "examples" array (at most 1 short item per part) must hold one natural, idiomatic sentence in the original word's language followed by its concise target-language translation in parentheses (e.g. "The compiled binary runs twice as fast. （编译后的二进制文件运行速度快了一倍。）").`;

const SELECTION_TIMEOUT_MS = 35_000;
const TERMINAL_API_ERROR_RE =
  /\b(401|403|429)\b|unauthorized|forbidden|invalid[\s_-]?api[\s_-]?key|api[\s_-]?key|rate[\s_-]?limit|quota|insufficient_quota/i;

function isTerminalApiError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  return TERMINAL_API_ERROR_RE.test(msg);
}

function isCancelledError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

interface CancellableStream {
  promise: Promise<string>;
  cancel(): void;
}

function streamViaAssistantPort(
  request: AssistantRequest,
  onPartial: (text: string) => void,
): CancellableStream {
  const runtime = (
    globalThis as unknown as {
      chrome?: {
        runtime?: {
          connect(options: { name: string }): {
            postMessage(message: unknown): void;
            disconnect(): void;
            onMessage: {
              addListener(listener: (message: unknown) => void): void;
              removeListener(listener: (message: unknown) => void): void;
            };
            onDisconnect: { addListener(listener: () => void): void };
          };
        };
      };
    }
  ).chrome?.runtime;
  if (!runtime?.connect) {
    return {
      promise: Promise.reject(new Error("Extension runtime is unavailable.")),
      cancel: () => undefined,
    };
  }

  const requestId = `sel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const port = runtime.connect({ name: ASSISTANT_PORT_NAME });
  let settled = false;
  let latestText = "";

  const disconnectSafely = (): void => {
    try {
      port.disconnect();
    } catch {
      // ignore already-disconnected port
    }
  };

  let rejectPromise: ((error: Error) => void) | undefined;
  const promise = new Promise<string>((resolve, reject) => {
    rejectPromise = reject;
    const onMessage = (message: unknown): void => {
      if (!isRecord(message) || message.type !== "assistantPartial") return;
      if (message.requestId !== requestId) return;
      if (typeof message.error === "string" && message.error) {
        settled = true;
        port.onMessage.removeListener(onMessage);
        disconnectSafely();
        reject(new Error(message.error));
        return;
      }
      if (typeof message.text === "string") {
        latestText = message.text;
        onPartial(message.text);
      }
      if (message.done === true) {
        settled = true;
        port.onMessage.removeListener(onMessage);
        disconnectSafely();
        resolve(latestText);
      }
    };

    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(() => {
      port.onMessage.removeListener(onMessage);
      if (!settled) {
        settled = true;
        reject(new Error("Assistant stream disconnected."));
      }
    });
    port.postMessage({ type: "assistantRequest", requestId, request });
  });

  return {
    promise,
    cancel: () => {
      if (settled) return;
      settled = true;
      disconnectSafely();
      rejectPromise?.(
        new DOMException("Assistant request cancelled.", "AbortError"),
      );
    },
  };
}

function isExtensionContextInvalidated(error?: unknown): boolean {
  if (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/Extension context invalidated/i.test(msg)) return true;
  }
  try {
    const rt = (
      globalThis as unknown as { chrome?: { runtime?: { id?: string } } }
    ).chrome?.runtime;
    return Boolean(rt && !rt.id);
  } catch {
    return true;
  }
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  onTimeout?: () => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout?.();
      reject(new Error(t("selection.timeout")));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function isEditable(node: Node | null): boolean {
  const element = node instanceof Element ? node : node?.parentElement;
  return Boolean(
    element?.closest(
      "input, textarea, [contenteditable]:not([contenteditable='false'])",
    ),
  );
}

function normalizeRect(
  rect: Pick<DOMRect, "right" | "bottom" | "width" | "height"> &
    Partial<Pick<DOMRect, "left" | "top">>,
): { left: number; top: number; right: number; bottom: number; width: number; height: number } {
  const width = Number.isFinite(rect.width) ? rect.width : 0;
  const height = Number.isFinite(rect.height) ? rect.height : 0;
  const right = Number.isFinite(rect.right) ? rect.right : 0;
  const bottom = Number.isFinite(rect.bottom) ? rect.bottom : 0;
  const left =
    typeof rect.left === "number" && Number.isFinite(rect.left)
      ? rect.left
      : right - width;
  const top =
    typeof rect.top === "number" && Number.isFinite(rect.top)
      ? rect.top
      : bottom - height;
  return { left, top, right, bottom, width, height };
}

function viewportSize(): { width: number; height: number } {
  const docEl = document.documentElement;
  return {
    width: docEl?.clientWidth || window.innerWidth,
    height: docEl?.clientHeight || window.innerHeight,
  };
}

function getLastLineRect(range: Range): ReturnType<typeof normalizeRect> | undefined {
  if (typeof range.getClientRects !== "function") return undefined;
  const rects = Array.from(range.getClientRects());
  const nonCollapsed = rects.filter((r) => r.width > 0 && r.height > 0);
  const list =
    nonCollapsed.length > 0
      ? nonCollapsed
      : rects.filter((r) => r.width > 0 || r.height > 0);
  if (list.length === 0) return undefined;
  return normalizeRect(list[list.length - 1]!);
}

function selectionAnchor(
  selection: Selection,
  event?: MouseEvent,
  touchOffsetY = 6,
): SelectionAnchor {
  const { width: vw, height: vh } = viewportSize();
  const range = selection.getRangeAt(0);
  const bounding = normalizeRect(range.getBoundingClientRect());
  const hasRect = bounding.width > 0 || bounding.height > 0;
  const lastLine = hasRect ? getLastLineRect(range) : undefined;
  const triggerAnchor = lastLine ?? bounding;

  const hasPointer = Boolean(
    event && (event.clientX !== 0 || event.clientY !== 0),
  );
  const fallbackX = hasPointer ? event!.clientX : Math.max(8, vw - 40);
  const fallbackY = hasPointer ? event!.clientY : Math.max(8, vh - 40);
  const rawTriggerLeft = hasRect ? triggerAnchor.right : fallbackX;
  const rawTriggerTop = hasRect ? triggerAnchor.bottom : fallbackY;

  return {
    left: hasRect ? bounding.left : fallbackX,
    top: hasRect ? bounding.top : fallbackY,
    right: hasRect ? bounding.right : fallbackX,
    bottom: hasRect ? bounding.bottom : fallbackY,
    triggerLeft: Math.max(8, Math.min(vw - 40, rawTriggerLeft + 6)),
    triggerTop: Math.max(8, Math.min(vh - 40, rawTriggerTop + touchOffsetY)),
    pointerX: hasPointer ? event!.clientX : undefined,
  };
}

function formatResultText(container: HTMLElement): string {
  if (container.children.length === 0) {
    return (container.textContent ?? "").trim();
  }
  const lines: string[] = [];
  const collect = (node: Element): void => {
    if (node.children.length === 0) {
      const text = (node.textContent ?? "").trim();
      if (text) lines.push(text);
      return;
    }
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = (child.nodeValue ?? "").trim();
        if (text) lines.push(text);
      } else if (child instanceof Element) {
        collect(child);
      }
    }
  };
  collect(container);
  return lines.join("\n").trim();
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall back to execCommand copy when clipboard API is blocked.
    }
  }

  const textarea = document.createElement("textarea");
  textarea.dataset.imt = "selection-copy";
  textarea.value = text;
  textarea.style.cssText = "position:fixed;left:-10000px;top:0";
  document.body.append(textarea);
  textarea.select();
  try {
    if (!document.execCommand("copy")) {
      throw new Error("Copy command rejected.");
    }
  } finally {
    textarea.remove();
  }
}

const AI_DICTIONARY_KINDS = new Set([
  "openai-compatible",
  "openai-responses",
  "claude",
  "gemini",
  "azure-openai",
]);

function resolveSelectionServiceId(
  config: ReturnType<typeof withKDefaults>,
  ruleService?: string,
): string {
  return ruleService?.trim() || config.service || "google";
}

function supportsAiDictionary(
  config: ReturnType<typeof withKDefaults>,
  serviceId: string,
): boolean {
  const kind = config.services?.[serviceId]?.kind ?? serviceId;
  return AI_DICTIONARY_KINDS.has(kind);
}

function supportsGoogleDictionary(
  config: ReturnType<typeof withKDefaults>,
  serviceId: string,
): boolean {
  const kind = config.services?.[serviceId]?.kind ?? serviceId;
  return kind === "google";
}

/** Install selection translation and its isolated mini panel. */
export function init(
  ctx: FeatureContext,
  options: SelectionOptions = {},
): () => void {
  const config = withKDefaults(ctx.config);
  setUiLocaleOverride(config.uiLanguage);
  if (
    !config.selection.enabled ||
    !matchesSite(location.href, config.selection.enabledPatterns)
  ) {
    return () => undefined;
  }

  const customAssistant = options.assistant;
  const assistant = customAssistant ?? createAssistantClient();
  const speech = options.speech ?? globalThis.speechSynthesis;

  let host: HTMLDivElement | null = null;
  let cleanupHostListeners: (() => void) | undefined;
  let requestNumber = 0;
  let cancelActiveStream: (() => void) | undefined;
  let copyResetTimer: ReturnType<typeof setTimeout> | undefined;
  let touchSelectionTimer: ReturnType<typeof setTimeout> | undefined;
  let lastTouchEndAt = 0;
  let selectionDirty = false;

  const clearTouchSelectionTimer = (): void => {
    if (touchSelectionTimer !== undefined) {
      clearTimeout(touchSelectionTimer);
      touchSelectionTimer = undefined;
    }
  };

  const close = (): void => {
    requestNumber += 1;
    cancelActiveStream?.();
    cancelActiveStream = undefined;
    cleanupHostListeners?.();
    cleanupHostListeners = undefined;
    clearTouchSelectionTimer();
    selectionDirty = false;
    if (copyResetTimer !== undefined) {
      clearTimeout(copyResetTimer);
      copyResetTimer = undefined;
    }
    host?.remove();
    host = null;
  };

  const showIcon = (
    text: string,
    anchor: SelectionAnchor,
    openImmediately = false,
  ): void => {
    close();
    const selectionHost = document.createElement("div");
    selectionHost.dataset.imt = "selection";
    if (config.uiTheme === "light" || config.uiTheme === "dark") {
      selectionHost.dataset.theme = config.uiTheme;
    }
    selectionHost.style.cssText = [
      "position:fixed",
      `left:${anchor.triggerLeft}px`,
      `top:${anchor.triggerTop}px`,
      "z-index:2147483647",
    ].join(";");

    const shadow = selectionHost.attachShadow({ mode: "open" });
    const selectionCss = `
        :host {
          color-scheme: light dark;
          font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          --sel-bg: #fffdf9;
          --sel-text: #26211e;
          --sel-border: #e6dfd5;
          --sel-btn-bg: #f3eee6;
          --sel-btn-hover: #efe9df;
          --sel-accent: #b54935;
          --sel-trigger-bg: #ffffff;
          --sel-trigger-border: #d0d7de;
          --sel-trigger-fg: #242a32;
          --sel-trigger-accent: #b54935;
          --sel-shadow: 0 8px 24px rgb(38 33 30 / 18%);
        }
        :host([data-theme="light"]) {
          color-scheme: light;
        }
        :host([data-theme="dark"]) {
          color-scheme: dark;
          --sel-bg: #221f1d;
          --sel-text: #ece6df;
          --sel-border: #3a332f;
          --sel-btn-bg: #2b2623;
          --sel-btn-hover: #352f2b;
          --sel-accent: #d4846a;
          --sel-trigger-bg: #242a32;
          --sel-trigger-border: #47505a;
          --sel-trigger-fg: #f4f6f8;
          --sel-trigger-accent: #f2af91;
          --sel-shadow: 0 10px 28px rgb(0 0 0 / 48%);
        }
        @media (prefers-color-scheme: dark) {
          :host(:not([data-theme="light"])) {
            --sel-bg: #221f1d;
            --sel-text: #ece6df;
            --sel-border: #3a332f;
            --sel-btn-bg: #2b2623;
            --sel-btn-hover: #352f2b;
            --sel-accent: #d4846a;
            --sel-trigger-bg: #242a32;
            --sel-trigger-border: #47505a;
            --sel-trigger-fg: #f4f6f8;
            --sel-trigger-accent: #f2af91;
            --sel-shadow: 0 10px 28px rgb(0 0 0 / 48%);
          }
        }
        button { font: inherit; }
        .trigger {
          display: grid;
          place-items: center;
          box-sizing: border-box;
          width: 28px;
          height: 28px;
          border: 1px solid var(--sel-trigger-border);
          border-radius: 8px;
          color: var(--sel-trigger-fg);
          background: var(--sel-trigger-bg);
          box-shadow: 0 2px 6px rgb(0 0 0 / 20%);
          cursor: pointer;
          padding: 0;
        }
        .trigger svg { pointer-events: none; }
        .trigger:hover { border-color: var(--sel-trigger-accent); }
        .trigger:focus-visible { outline: 2px solid var(--sel-trigger-accent); outline-offset: 2px; }
        .panel {
          display: flex;
          flex-direction: column;
          box-sizing: border-box;
          width: min(360px, calc(100vw - 20px));
          max-height: min(60vh, 420px, calc(100vh - 20px));
          overflow: hidden;
          border: 1px solid var(--sel-border);
          border-radius: 10px;
          padding: 12px;
          color: var(--sel-text);
          background: var(--sel-bg);
          box-shadow: var(--sel-shadow);
          font-size: 14px;
          line-height: 1.5;
        }
        .panel[hidden], .trigger[hidden], button[hidden] { display: none; }
        .result {
          flex: 1 1 auto;
          min-height: 0;
          overflow-y: auto;
          margin: 0 0 10px;
          white-space: pre-wrap;
          overflow-wrap: anywhere;
        }
        .result.is-loading { display: inline-flex; align-items: center; gap: 7px; opacity: 0.85; }
        .result.is-error { color: #d95f43; }
        .sel-spin {
          width: 13px;
          height: 13px;
          border: 1.8px solid rgba(140, 125, 114, 0.35);
          border-top-color: var(--sel-accent);
          border-radius: 50%;
          box-sizing: border-box;
          animation: sel-spin 0.72s linear infinite;
          flex-shrink: 0;
        }
        @keyframes sel-spin { to { transform: rotate(360deg); } }
        .actions { flex-shrink: 0; display: flex; justify-content: flex-end; gap: 6px; }
        .actions button {
          border: 1px solid var(--sel-border);
          border-radius: 6px;
          padding: 4px 8px;
          color: var(--sel-text);
          background: var(--sel-btn-bg);
          cursor: pointer;
        }
        .actions button:hover { background: var(--sel-btn-hover); }
        @media (pointer: coarse) {
          .trigger {
            width: 36px;
            height: 36px;
          }
          .trigger svg { width: 21px; height: 21px; }
          .actions button {
            min-height: 34px;
            padding: 6px 10px;
          }
        }
        @media print {
          :host,
          .trigger,
          .panel {
            display: none !important;
          }
        }
      `;
    shadow.append(
      createStyleEl(selectionCss),
      h(
        "button",
        {
          class: "trigger",
          type: "button",
          title: t("selection.translate"),
          "aria-label": t("selection.translate"),
        },
        svgEl(
          "svg",
          {
            "aria-hidden": "true",
            width: 18,
            height: 18,
            viewBox: "0 0 18 18",
            fill: "none",
            stroke: "currentColor",
            "stroke-width": "1.5",
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          },
          svgEl("path", {
            d: "M1 4.5h10.4M6.2 2v2.5M9.3 4.5C8.5 8 6.4 10.4 2.1 13M3.5 6.7Q5 9.5 8.1 11.4",
          }),
          svgEl("path", {
            stroke: "var(--sel-trigger-accent)",
            d: "M9.2 16.1l3.6-9 3.8 9M10.6 13.3h4.6",
          }),
        ),
      ),
      h(
        "section",
        { class: "panel", "aria-live": "polite", hidden: true },
        h("div", { class: "result" }),
        h(
          "div",
          { class: "actions" },
          h(
            "button",
            { type: "button", "data-action": "retry", hidden: true },
            t("selection.retry"),
          ),
          h("button", { type: "button", "data-action": "read" }, t("selection.read")),
          h("button", { type: "button", "data-action": "copy" }, t("common.copy")),
          h("button", { type: "button", "data-action": "close" }, t("common.close")),
        ),
      ),
    );

    const trigger = shadow.querySelector<HTMLButtonElement>(".trigger")!;
    const panel = shadow.querySelector<HTMLElement>(".panel")!;
    const result = shadow.querySelector<HTMLElement>(".result")!;
    const retryBtn = shadow.querySelector<HTMLButtonElement>(
      'button[data-action="retry"]',
    )!;
    host = selectionHost;
    document.documentElement.append(selectionHost);

    let lockedSide: "below" | "above" | undefined;
    let pendingRepositionRaf: number | undefined;
    const repositionPanel = (): void => {
      if (host !== selectionHost || panel.hidden) return;
      const { width: vw, height: vh } = viewportSize();
      const rect = panel.getBoundingClientRect();
      const measuredW =
        rect.width > 0
          ? rect.width
          : panel.offsetWidth > 0
            ? panel.offsetWidth
            : Math.min(PANEL_MAX_WIDTH, Math.max(200, vw - 20));
      const measuredH =
        rect.height > 0
          ? rect.height
          : panel.offsetHeight > 0
            ? panel.offsetHeight
            : 120;
      const placement = computePanelPosition(
        anchor,
        measuredW,
        measuredH,
        vw,
        vh,
        lockedSide,
      );
      lockedSide = placement.side;
      panel.dataset.side = placement.side;
      const nextMaxHeight = `${placement.maxHeight}px`;
      if (panel.style.maxHeight !== nextMaxHeight) {
        panel.style.maxHeight = nextMaxHeight;
      }
      selectionHost.style.left = `${placement.left}px`;
      selectionHost.style.top = `${placement.top}px`;
    };

    const scheduleReposition = (): void => {
      if (pendingRepositionRaf !== undefined) return;
      if (typeof requestAnimationFrame === "function") {
        pendingRepositionRaf = requestAnimationFrame(() => {
          pendingRepositionRaf = undefined;
          repositionPanel();
        });
      } else {
        repositionPanel();
      }
    };

    const onWindowResize = (): void => scheduleReposition();
    window.addEventListener("resize", onWindowResize);
    let resizeObserver: ResizeObserver | undefined;
    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(() => scheduleReposition());
      resizeObserver.observe(panel);
    }
    cleanupHostListeners = () => {
      if (
        pendingRepositionRaf !== undefined &&
        typeof cancelAnimationFrame === "function"
      ) {
        cancelAnimationFrame(pendingRepositionRaf);
      }
      pendingRepositionRaf = undefined;
      window.removeEventListener("resize", onWindowResize);
      resizeObserver?.disconnect();
      resizeObserver = undefined;
    };

    const setLoadingUi = (): void => {
      result.classList.remove("is-error");
      result.classList.add("is-loading");
      retryBtn.hidden = true;
      result.replaceChildren();
      const spinner = document.createElement("span");
      spinner.className = "sel-spin";
      spinner.setAttribute("aria-hidden", "true");
      result.append(spinner, document.createTextNode(t("selection.translating")));
      repositionPanel();
    };

    const setErrorUi = (message: string): void => {
      result.classList.remove("is-loading");
      result.classList.add("is-error");
      result.textContent = message;
      retryBtn.hidden = false;
      repositionPanel();
    };

    trigger.addEventListener("pointerdown", (event) => event.preventDefault());
    const translate = (forceRetry = false): void => {
      if (!panel.hidden && !forceRetry) return;
      trigger.hidden = true;
      panel.hidden = false;
      if (isExtensionContextInvalidated()) {
        setErrorUi(t("selection.contextInvalidated"));
        return;
      }
      setLoadingUi();
      cancelActiveStream?.();
      cancelActiveStream = undefined;
      const currentRequest = ++requestNumber;
      let timedOut = false;
      const isStale = (): boolean =>
        timedOut || host !== selectionHost || requestNumber !== currentRequest;
      const effectiveService = resolveSelectionServiceId(config, ctx.rule?.service);
      const isAi = supportsAiDictionary(config, effectiveService);
      const useDictionary =
        config.selection.dictionary &&
        isSingleWord(text) &&
        (isAi || supportsGoogleDictionary(config, effectiveService));
      const useStreamingTranslate =
        !useDictionary &&
        isAi &&
        typeof assistant.stream === "function" &&
        typeof assistant.supportsStreaming === "function";

      const fallbackTranslate = (): Promise<string> =>
        ctx.translateText(
          text,
          config.sourceLanguage,
          config.targetLanguage,
        );

      const onPartial = (partial: string): void => {
        if (isStale()) return;
        const trimmed = partial.trim();
        if (!trimmed) return;
        result.classList.remove("is-loading", "is-error");
        result.textContent = partial;
        repositionPanel();
      };

      const shouldNotFallback = (err: unknown): boolean =>
        isStale() ||
        isCancelledError(err) ||
        isExtensionContextInvalidated(err) ||
        isTerminalApiError(err);

      const runStreaming = async (): Promise<string> => {
        let canStream: boolean;
        try {
          canStream = await assistant.supportsStreaming!(effectiveService);
        } catch (err) {
          if (shouldNotFallback(err)) throw err;
          return fallbackTranslate();
        }
        if (isStale()) {
          throw new DOMException("Selection request cancelled.", "AbortError");
        }
        if (!canStream) {
          return fallbackTranslate();
        }
        const request: AssistantRequest = {
          kind: "translate",
          text,
          service: effectiveService,
          from: config.sourceLanguage,
          to: config.targetLanguage,
        };
        try {
          if (!customAssistant) {
            const handle = streamViaAssistantPort(request, onPartial);
            cancelActiveStream = handle.cancel;
            try {
              return await handle.promise;
            } finally {
              if (cancelActiveStream === handle.cancel) {
                cancelActiveStream = undefined;
              }
            }
          }
          return await assistant.stream!(request, onPartial);
        } catch (err) {
          if (shouldNotFallback(err)) throw err;
          return fallbackTranslate();
        }
      };

      const targetLabel = `${languageName(config.targetLanguage)} (${config.targetLanguage})`;
      const rawRequest = useDictionary
        ? assistant
            .complete({
              kind: "dictionary",
              text,
              instruction: `${DICTIONARY_PROMPT} Target language: ${targetLabel}. Write "partOfSpeech", every definition, and every parenthetical example translation strictly in ${targetLabel}.`,
              service: effectiveService,
              from: config.sourceLanguage,
              to: config.targetLanguage,
            })
            .catch((err) => {
              if (shouldNotFallback(err)) {
                throw err;
              }
              return fallbackTranslate();
            })
        : useStreamingTranslate
          ? runStreaming()
          : fallbackTranslate();

      void withTimeout(rawRequest, SELECTION_TIMEOUT_MS, () => {
        timedOut = true;
        cancelActiveStream?.();
        cancelActiveStream = undefined;
      })
        .then((translation) => {
          if (host === selectionHost && requestNumber === currentRequest) {
            result.classList.remove("is-loading", "is-error");
            retryBtn.hidden = true;
            const dictionary =
              config.selection.dictionary && isSingleWord(text)
                ? parseDictionaryResponse(translation)
                : undefined;
            if (dictionary) renderDictionary(result, dictionary);
            else result.textContent = translation;
            repositionPanel();
            if (config.selection.autoRead) {
              speakText(
                text,
                config.sourceLanguage,
                config.selection.voiceByLanguage,
                speech,
              );
            }
          }
        })
        .catch((err) => {
          if (host === selectionHost && requestNumber === currentRequest) {
            if (isExtensionContextInvalidated(err)) {
              setErrorUi(t("selection.contextInvalidated"));
            } else {
              const detail = err instanceof Error ? err.message.trim() : "";
              setErrorUi(detail || t("selection.failed"));
            }
          }
        });
    };

    trigger.addEventListener("click", () => translate(false));
    if (config.selection.triggerMode === "icon-hover") {
      trigger.addEventListener("pointerenter", () => translate(false));
    }
    if (openImmediately || config.selection.triggerMode === "direct") {
      translate(false);
    }

    shadow.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof HTMLButtonElement)) return;
      if (target.dataset.action === "close") close();
      if (target.dataset.action === "retry") translate(true);
      if (target.dataset.action === "copy") {
        const translation = formatResultText(result);
        if (!translation) return;
        void copyText(translation)
          .then(() => {
            if (host !== selectionHost) return;
            target.textContent = t("writing.copied");
            if (copyResetTimer !== undefined) clearTimeout(copyResetTimer);
            copyResetTimer = setTimeout(() => {
              copyResetTimer = undefined;
              if (host === selectionHost) {
                target.textContent = t("common.copy");
              }
            }, 1_500);
          })
          .catch(() => undefined);
      }
      if (target.dataset.action === "read") {
        speakText(
          text,
          config.sourceLanguage,
          config.selection.voiceByLanguage,
          speech,
        );
      }
    });
  };

  const onMouseUp = (event: MouseEvent): void => {
    const eventTarget = event.target;
    if (
      !(eventTarget instanceof Node) ||
      isEditable(eventTarget) ||
      (eventTarget instanceof Element && eventTarget.closest("[data-imt]"))
    ) {
      return;
    }

    const selection = window.getSelection();
    const text = selection?.toString().trim() ?? "";
    if (
      !selection ||
      selection.rangeCount === 0 ||
      !text ||
      isEditable(selection.anchorNode) ||
      isEditable(selection.focusNode)
    ) {
      close();
      return;
    }

    showIcon(text, selectionAnchor(selection, event));
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (host && !event.composedPath().includes(host)) close();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") close();
  };

  const onContextMenuSelection = (event: Event): void => {
    if (!(event instanceof CustomEvent)) return;
    const detail = event.detail as { text?: unknown } | undefined;
    const text = typeof detail?.text === "string" ? detail.text.trim() : "";
    if (!text) return;
    event.preventDefault();
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const rect = normalizeRect(sel.getRangeAt(0).getBoundingClientRect());
      if (rect.width > 0 || rect.height > 0) {
        showIcon(text, selectionAnchor(sel), true);
        return;
      }
    }
    const { width: vw, height: vh } = viewportSize();
    const fallbackLeft = Math.max(VIEWPORT_MARGIN, vw - 372);
    const fallbackTop = Math.max(VIEWPORT_MARGIN, vh - 240);
    showIcon(
      text,
      {
        left: fallbackLeft,
        top: fallbackTop,
        right: fallbackLeft,
        bottom: fallbackTop,
        triggerLeft: fallbackLeft,
        triggerTop: fallbackTop,
      },
      true,
    );
  };

  const isCoarsePointer = (): boolean =>
    Boolean(window.matchMedia?.("(pointer: coarse)")?.matches) ||
    Date.now() - lastTouchEndAt < 1500;

  const handleTouchSelection = (): void => {
    if (!isCoarsePointer() || !selectionDirty) return;
    clearTouchSelectionTimer();
    touchSelectionTimer = setTimeout(() => {
      touchSelectionTimer = undefined;
      if (!selectionDirty) return;
      const selection = window.getSelection();
      const text = selection?.toString().trim() ?? "";
      if (
        !selection ||
        selection.rangeCount === 0 ||
        !text ||
        isEditable(selection.anchorNode) ||
        isEditable(selection.focusNode)
      ) {
        selectionDirty = false;
        return;
      }
      const rect = normalizeRect(selection.getRangeAt(0).getBoundingClientRect());
      selectionDirty = false;
      if (!rect.width && !rect.height) return;
      // Place slightly below the selection handles on touch devices so OS toolbar doesn't collide
      showIcon(text, selectionAnchor(selection, undefined, 12));
    }, 260);
  };

  const onTouchEnd = (event: TouchEvent): void => {
    const eventTarget = event.target;
    if (host && event.composedPath().includes(host)) return;
    if (
      eventTarget instanceof Node &&
      (isEditable(eventTarget) ||
        (eventTarget instanceof Element && eventTarget.closest("[data-imt]")))
    ) {
      return;
    }
    lastTouchEndAt = Date.now();
    if (selectionDirty) {
      handleTouchSelection();
    }
  };

  const onSelectionChange = (): void => {
    selectionDirty = true;
    if (!isCoarsePointer()) return;
    handleTouchSelection();
  };

  document.addEventListener("mouseup", onMouseUp);
  document.addEventListener("touchend", onTouchEnd, { passive: true });
  document.addEventListener("selectionchange", onSelectionChange);
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("imt:translate-selection", onContextMenuSelection);

  return () => {
    close();
    document.removeEventListener("mouseup", onMouseUp);
    document.removeEventListener("touchend", onTouchEnd);
    document.removeEventListener("selectionchange", onSelectionChange);
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener(
      "imt:translate-selection",
      onContextMenuSelection,
    );
  };
}

const CJK_SCRIPT_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

export function isSingleWord(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const chars = Array.from(trimmed);
  if (chars.length > 30) return false;
  if (CJK_SCRIPT_RE.test(trimmed)) {
    return chars.length <= 4 && /^[\p{L}\p{M}]+$/u.test(trimmed);
  }
  return /^[\p{L}\p{M}]+(?:[-'’][\p{L}\p{M}]+)*$/u.test(trimmed);
}

export function parseDictionaryResponse(
  response: string,
): DictionaryResult | undefined {
  try {
    const value: unknown = JSON.parse(
      response.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ""),
    );
    if (!isRecord(value) || typeof value.word !== "string") return undefined;
    const rawParts = Array.isArray(value.parts) ? value.parts : [];
    const parts = rawParts.flatMap((part) => {
      if (!isRecord(part) || typeof part.partOfSpeech !== "string") return [];
      return [
        {
          partOfSpeech: part.partOfSpeech,
          definitions: stringList(part.definitions),
          examples: stringList(part.examples),
        },
      ];
    });
    if (!parts.length) return undefined;
    return {
      word: value.word,
      phonetic: typeof value.phonetic === "string" ? value.phonetic : undefined,
      parts,
    };
  } catch {
    return undefined;
  }
}

function renderDictionary(
  container: HTMLElement,
  dictionary: DictionaryResult,
): void {
  container.replaceChildren();
  const heading = document.createElement("strong");
  heading.textContent = dictionary.word;
  container.append(heading);
  if (dictionary.phonetic) {
    const phonetic = document.createElement("p");
    phonetic.textContent = t("selection.phoneticLine", {
      value: dictionary.phonetic,
    });
    container.append(phonetic);
  }
  for (const part of dictionary.parts) {
    const section = document.createElement("section");
    const label = document.createElement("b");
    label.textContent = part.partOfSpeech;
    section.append(label);
    if (part.definitions.length) {
      const definitions = document.createElement("ul");
      for (const definition of part.definitions) {
        const item = document.createElement("li");
        item.textContent = definition;
        definitions.append(item);
      }
      section.append(definitions);
    }
    for (const example of part.examples) {
      const item = document.createElement("p");
      item.textContent = t("selection.exampleLine", { value: example });
      section.append(item);
    }
    container.append(section);
  }
}

export function selectVoice(
  voices: readonly SpeechSynthesisVoice[],
  language: string,
  preferredName?: string,
): SpeechSynthesisVoice | undefined {
  if (preferredName) {
    const preferred = voices.find((voice) => voice.name === preferredName);
    if (preferred) return preferred;
  }
  const normalized = language.toLowerCase();
  return (
    voices.find((voice) => voice.lang.toLowerCase() === normalized) ??
    voices.find((voice) =>
      voice.lang.toLowerCase().startsWith(normalized.split("-")[0]!),
    ) ??
    voices.find((voice) => voice.default) ??
    voices[0]
  );
}

function detectSpeechLanguage(text: string): string {
  const detected = detectLang(text);
  if (detected !== "auto") return detected;
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return "ja";
  if (/\p{Script=Hangul}/u.test(text)) return "ko";
  if (/\p{Script=Han}/u.test(text)) return "zh-CN";
  if (/\p{Script=Cyrillic}/u.test(text)) return "ru";
  if (/\p{Script=Arabic}/u.test(text)) return "ar";
  if (/\p{Script=Thai}/u.test(text)) return "th";
  const docLang = document.documentElement.lang?.trim() || "";
  if (/\p{Script=Latin}/u.test(text)) {
    const base = docLang.toLowerCase().split("-")[0] ?? "";
    if (["en", "fr", "de", "es", "pt", "it", "vi"].includes(base)) {
      return docLang;
    }
    return "en";
  }
  return docLang || "en";
}

export function speakText(
  text: string,
  language: LangCode,
  voiceByLanguage: Readonly<Record<string, string>>,
  speech: SpeechSynthesis | undefined = globalThis.speechSynthesis,
): void {
  if (!speech || typeof SpeechSynthesisUtterance === "undefined") return;
  const resolvedLang =
    language === "auto" ? detectSpeechLanguage(text) : language;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = resolvedLang;
  const voice = selectVoice(
    speech.getVoices(),
    utterance.lang,
    voiceByLanguage[resolvedLang] ?? voiceByLanguage[language],
  );
  if (voice) utterance.voice = voice;
  speech.cancel();
  speech.speak(utterance);
}

export function matchesSite(url: string, patterns: readonly string[]): boolean {
  if (!patterns.length || patterns.includes("<all_urls>")) return true;
  let hostname = url;
  try {
    hostname = new URL(url).hostname;
  } catch {
    // Tests and user-entered hostnames can be matched directly.
  }
  return patterns.some((pattern) => {
    const escaped = pattern
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replaceAll("*", ".*");
    const regex = new RegExp(`^${escaped}$`, "i");
    return regex.test(url) || regex.test(hostname);
  });
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
