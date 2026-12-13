import {
  ASSISTANT_PORT_NAME,
  createAssistantClient,
  type AssistantClient,
  type AssistantRequest,
} from "../../shared/k-assistant";
import { detectLang } from "../../shared/lang";
import type { LangCode } from "../../shared/types";
import { languageName, setUiLocaleOverride, t } from "../../ui/shared/i18n";
import type { FeatureContext } from "./context";
import { withKDefaults } from "../../shared/k-types";

interface SelectionPosition {
  left: number;
  top: number;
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

function selectionPosition(
  selection: Selection,
  event: MouseEvent,
): SelectionPosition {
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  const left = rect.width || rect.height ? rect.right : event.clientX;
  const top = rect.width || rect.height ? rect.bottom : event.clientY;
  return {
    left: Math.max(8, Math.min(window.innerWidth - 40, left + 6)),
    top: Math.max(8, Math.min(window.innerHeight - 40, top + 6)),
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

function supportsAiDictionary(config: ReturnType<typeof withKDefaults>): boolean {
  const serviceId = config.service ?? "google";
  const kind = config.services?.[serviceId]?.kind ?? serviceId;
  return AI_DICTIONARY_KINDS.has(kind);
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
    position: SelectionPosition,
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
      `left:${position.left}px`,
      `top:${position.top}px`,
      "z-index:2147483647",
    ].join(";");

    const shadow = selectionHost.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        :host {
          color-scheme: light dark;
          font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          --sel-bg: #fffdf9;
          --sel-text: #26211e;
          --sel-border: #e6dfd5;
          --sel-btn-bg: #f3eee6;
          --sel-btn-hover: #efe9df;
          --sel-accent: #b54935;
          --sel-accent-hover: #9b3b2a;
          --sel-accent-text: #fffcf8;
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
          --sel-accent-hover: #c57258;
          --sel-accent-text: #1c1917;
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
            --sel-accent-hover: #c57258;
            --sel-accent-text: #1c1917;
            --sel-shadow: 0 10px 28px rgb(0 0 0 / 48%);
          }
        }
        button { font: inherit; }
        .trigger {
          width: 30px;
          height: 30px;
          border: 0;
          border-radius: 50%;
          color: var(--sel-accent-text);
          background: var(--sel-accent);
          box-shadow: 0 3px 10px rgb(0 0 0 / 24%);
          cursor: pointer;
          padding: 0;
        }
        .trigger:hover { background: var(--sel-accent-hover); }
        .panel {
          width: min(320px, calc(100vw - 24px));
          max-height: min(60vh, 420px);
          overflow-y: auto;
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
        .result { margin: 0 0 10px; white-space: pre-wrap; overflow-wrap: anywhere; }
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
        .actions { display: flex; justify-content: flex-end; gap: 6px; }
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
            font-size: 14px;
          }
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
      </style>
      <button class="trigger" type="button" title="${t("selection.translate")}" aria-label="${t("selection.translate")}">${t("selection.triggerBadge")}</button>
      <section class="panel" aria-live="polite" hidden>
        <div class="result"></div>
        <div class="actions">
          <button type="button" data-action="retry" hidden>${t("selection.retry")}</button>
          <button type="button" data-action="read">${t("selection.read")}</button>
          <button type="button" data-action="copy">${t("common.copy")}</button>
          <button type="button" data-action="close">${t("common.close")}</button>
        </div>
      </section>
    `;

    const trigger = shadow.querySelector<HTMLButtonElement>(".trigger")!;
    const panel = shadow.querySelector<HTMLElement>(".panel")!;
    const result = shadow.querySelector<HTMLElement>(".result")!;
    const retryBtn = shadow.querySelector<HTMLButtonElement>(
      'button[data-action="retry"]',
    )!;
    host = selectionHost;
    document.documentElement.append(selectionHost);

    const setLoadingUi = (): void => {
      result.classList.remove("is-error");
      result.classList.add("is-loading");
      retryBtn.hidden = true;
      result.replaceChildren();
      const spinner = document.createElement("span");
      spinner.className = "sel-spin";
      spinner.setAttribute("aria-hidden", "true");
      result.append(spinner, document.createTextNode(t("selection.translating")));
    };

    const setErrorUi = (message: string): void => {
      result.classList.remove("is-loading");
      result.classList.add("is-error");
      result.textContent = message;
      retryBtn.hidden = false;
    };

    trigger.addEventListener("pointerdown", (event) => event.preventDefault());
    const translate = (forceRetry = false): void => {
      if (!panel.hidden && !forceRetry) return;
      trigger.hidden = true;
      panel.hidden = false;
      // Keep the expanded panel inside narrow mobile/tablet viewports
      const panelWidth = Math.min(320, Math.max(200, window.innerWidth - 24));
      const clampedLeft = Math.max(
        8,
        Math.min(position.left, window.innerWidth - panelWidth - 12),
      );
      const clampedTop = Math.max(
        8,
        Math.min(position.top, window.innerHeight - 160),
      );
      selectionHost.style.left = `${clampedLeft}px`;
      selectionHost.style.top = `${clampedTop}px`;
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
      const isAi = supportsAiDictionary(config);
      const useDictionary =
        config.selection.dictionary && isSingleWord(text) && isAi;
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
      };

      const shouldNotFallback = (err: unknown): boolean =>
        isStale() ||
        isCancelledError(err) ||
        isExtensionContextInvalidated(err) ||
        isTerminalApiError(err);

      const runStreaming = async (): Promise<string> => {
        let canStream = false;
        try {
          canStream = await assistant.supportsStreaming!(config.service);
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
          service: config.service,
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
              service: config.service,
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

    showIcon(text, selectionPosition(selection, event));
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
    showIcon(
      text,
      {
        left: Math.max(8, window.innerWidth - 352),
        top: Math.max(8, window.innerHeight - 220),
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
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      selectionDirty = false;
      if (!rect.width && !rect.height) return;
      // Place slightly below the selection handles on touch devices so OS toolbar doesn't collide
      showIcon(text, {
        left: Math.max(8, Math.min(window.innerWidth - 44, rect.right + 4)),
        top: Math.max(8, Math.min(window.innerHeight - 48, rect.bottom + 12)),
      });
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
