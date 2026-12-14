import browser from "webextension-polyfill";

import {
  createAssistantClient,
  runAssistant,
  type AssistantClient,
} from "../../../shared/k-assistant";
import { createStyleEl, h } from "../../render/dom-builder";
import { setUiLocaleOverride, t } from "../../../ui/shared/i18n";
import type { FeatureContext } from "../context";
import { withKDefaults } from "../../../shared/k-types";

type WritingAction = "summarize" | "polish" | "translate" | "suggestions";
type EditableTarget = HTMLInputElement | HTMLTextAreaElement | HTMLElement;

interface SavedInput {
  field: EditableTarget;
  start: number;
  end: number;
  range?: Range;
}

export interface AiWritingOptions {
  assistant?: AssistantClient;
}

let activeModalClose: (() => void) | undefined;

/** Register the page modal and the shortcut/context-menu message. */
export function init(
  ctx: FeatureContext,
  options: AiWritingOptions = {},
): () => void {
  const config = withKDefaults(ctx.config);
  if (!config.aiWriting.enabled) return () => undefined;
  const assistant = options.assistant ?? createAssistantClient();
  let closeModal: (() => void) | undefined;

  const open = (): void => {
    closeModal?.();
    closeModal = openAiWritingModal(ctx, assistant);
  };
  const listener = (message: unknown): void => {
    if (isRecord(message) && message.type === "openAiWriting") open();
  };
  browser.runtime.onMessage.addListener(listener);

  return () => {
    closeModal?.();
    browser.runtime.onMessage.removeListener(listener);
  };
}

/** Open one isolated AI-writing modal and return its disposer. */
export function openAiWritingModal(
  ctx: FeatureContext,
  assistant: AssistantClient = createAssistantClient(),
): () => void {
  activeModalClose?.();
  document.querySelector('[data-imt="ai-writing"]')?.remove();
  const config = withKDefaults(ctx.config);
  setUiLocaleOverride(config.uiLanguage);
  const captured = captureInput();
  const sourceText =
    captured?.text ?? window.getSelection()?.toString().trim() ?? "";

  const host = document.createElement("div");
  host.dataset.imt = "ai-writing";
  host.dataset.theme = config.uiTheme ?? "system";
  host.style.cssText = "position:fixed;inset:0;z-index:2147483647";
  const shadow = host.attachShadow({ mode: "open" });
  shadow.append(
    createStyleEl(modalStyles),
    h(
      "div",
      { class: "backdrop" },
      h(
        "section",
        {
          class: "modal",
          role: "dialog",
          "aria-modal": "true",
          "aria-labelledby": "imt-writing-title",
        },
        h(
          "header",
          undefined,
          h("h2", { id: "imt-writing-title" }),
          h(
            "button",
            {
              class: "close",
              type: "button",
              "data-command": "close",
              "aria-label": t("common.close"),
            },
            "×",
          ),
        ),
        h(
          "label",
          { class: "field" },
          h("span", { "data-label": "source" }),
          h("textarea", { class: "source" }),
        ),
        h("div", { class: "actions", role: "tablist" }),
        h(
          "label",
          { class: "field" },
          h("span", { "data-label": "prompt" }),
          h("textarea", { class: "prompt" }),
        ),
        h("button", { class: "run", type: "button", "data-command": "run" }),
        h("p", { class: "status", role: "status" }),
        h(
          "section",
          { class: "result-wrap", hidden: true },
          h("h3"),
          h("div", { class: "result", "aria-live": "polite" }),
          h(
            "footer",
            undefined,
            h("button", { type: "button", "data-command": "copy" }),
            h("button", { type: "button", "data-command": "insert" }),
          ),
        ),
      ),
    ),
  );

  const title = shadow.querySelector<HTMLHeadingElement>("h2")!;
  const source = shadow.querySelector<HTMLTextAreaElement>(".source")!;
  const prompt = shadow.querySelector<HTMLTextAreaElement>(".prompt")!;
  const actions = shadow.querySelector<HTMLElement>(".actions")!;
  const run = shadow.querySelector<HTMLButtonElement>('[data-command="run"]')!;
  const status = shadow.querySelector<HTMLElement>(".status")!;
  const resultWrap = shadow.querySelector<HTMLElement>(".result-wrap")!;
  const result = shadow.querySelector<HTMLElement>(".result")!;
  const resultTitle = shadow.querySelector<HTMLHeadingElement>("h3")!;
  const copy = shadow.querySelector<HTMLButtonElement>(
    '[data-command="copy"]',
  )!;
  const insert = shadow.querySelector<HTMLButtonElement>(
    '[data-command="insert"]',
  )!;

  title.textContent = t("writing.title");
  shadow.querySelector<HTMLElement>('[data-label="source"]')!.textContent =
    t("writing.source");
  shadow.querySelector<HTMLElement>('[data-label="prompt"]')!.textContent =
    t("writing.prompt");
  source.value = sourceText;
  run.textContent = t("common.run");
  resultTitle.textContent = t("writing.result");
  copy.textContent = t("common.copy");
  insert.textContent = t("common.insert");
  insert.disabled = !captured;

  const actionLabels: Record<WritingAction, string> = {
    summarize: t("writing.summarize"),
    polish: t("writing.polish"),
    translate: t("writing.translate"),
    suggestions: t("writing.suggestions"),
  };
  let activeAction: WritingAction = "summarize";
  let selectedResult = "";
  let requestNumber = 0;

  const selectAction = (action: WritingAction): void => {
    activeAction = action;
    prompt.value = config.aiWriting.prompts[action];
    for (const button of actions.querySelectorAll<HTMLButtonElement>(
      "button",
    )) {
      button.setAttribute(
        "aria-selected",
        String(button.dataset.action === action),
      );
    }
  };

  for (const action of Object.keys(actionLabels) as WritingAction[]) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.action = action;
    button.setAttribute("role", "tab");
    button.textContent = actionLabels[action];
    button.addEventListener("click", () => selectAction(action));
    actions.append(button);
  }
  selectAction(activeAction);

  const renderResults = (text: string): void => {
    result.replaceChildren();
    const values =
      activeAction === "suggestions" ? parseSuggestions(text) : [text.trim()];
    selectedResult = values[0] ?? "";
    for (const [index, value] of values.entries()) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "result-option";
      button.setAttribute("aria-pressed", String(index === 0));
      button.textContent = value;
      button.addEventListener("click", () => {
        selectedResult = value;
        for (const option of result.querySelectorAll<HTMLButtonElement>(
          "button",
        )) {
          option.setAttribute("aria-pressed", String(option === button));
        }
      });
      result.append(button);
    }
    resultWrap.hidden = false;
  };

  const generate = async (): Promise<void> => {
    const text = source.value.trim();
    if (!text) {
      status.textContent = t("writing.noText");
      return;
    }
    const currentRequest = ++requestNumber;
    run.disabled = true;
    status.textContent = t("common.loading");
    resultWrap.hidden = true;
    try {
      const response = await runAssistant(assistant, {
        kind: "writing",
        text,
        instruction: prompt.value.trim(),
        service: config.aiWriting.service ?? config.service,
        from: config.sourceLanguage,
        to: config.aiWriting.targetLanguage ?? config.targetLanguage,
      });
      if (currentRequest !== requestNumber) return;
      renderResults(response);
      status.textContent = "";
    } catch (error) {
      if (currentRequest === requestNumber) {
        const detail = error instanceof Error ? error.message.trim() : "";
        status.textContent = detail || t("common.failed");
      }
    } finally {
      if (currentRequest === requestNumber) run.disabled = false;
    }
  };

  const close = (): void => {
    requestNumber += 1;
    if (activeModalClose === close) activeModalClose = undefined;
    document.removeEventListener("keydown", onKeyDown, true);
    host.remove();
  };
  activeModalClose = close;
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") close();
  };

  shadow.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement)) return;
    if (target.dataset.command === "close") close();
    if (target.dataset.command === "run") void generate();
    if (target.dataset.command === "insert" && captured && selectedResult) {
      replaceCapturedInput(captured.saved, selectedResult);
      close();
    }
    if (target.dataset.command === "copy" && selectedResult) {
      void copyText(selectedResult)
        .then(() => {
          status.textContent = t("writing.copied");
        })
        .catch(() => {
          status.textContent = t("common.failed");
        });
    }
  });
  shadow
    .querySelector(".backdrop")!
    .addEventListener("pointerdown", (event) => {
      if (event.target === event.currentTarget) close();
    });
  document.addEventListener("keydown", onKeyDown, true);
  document.documentElement.append(host);
  source.focus();
  return close;
}

function captureInput(): { text: string; saved: SavedInput } | undefined {
  const active = document.activeElement;
  if (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement
  ) {
    const start = active.selectionStart ?? 0;
    const end = active.selectionEnd ?? start;
    const hasSelection = end > start;
    return {
      text: hasSelection ? active.value.slice(start, end) : active.value,
      saved: {
        field: active,
        start: hasSelection ? start : 0,
        end: hasSelection ? end : active.value.length,
      },
    };
  }
  if (active instanceof HTMLElement && active.isContentEditable) {
    const selection = window.getSelection();
    const rawRange =
      selection?.rangeCount && active.contains(selection.anchorNode)
        ? selection.getRangeAt(0)
        : undefined;
    const selectedRange =
      rawRange && !rawRange.collapsed ? rawRange.cloneRange() : undefined;
    return {
      text: selectedRange?.toString().trim() || active.textContent || "",
      saved: {
        field: active,
        start: 0,
        end: 0,
        range: selectedRange,
      },
    };
  }
  return undefined;
}

function replaceCapturedInput(saved: SavedInput, text: string): void {
  const { field } = saved;
  field.focus();
  if (
    field instanceof HTMLInputElement ||
    field instanceof HTMLTextAreaElement
  ) {
    try {
      field.setSelectionRange(saved.start, saved.end);
    } catch {
      // Ignore input types that do not support selection ranges.
    }
    let inserted: boolean;
    try {
      inserted = document.execCommand("insertText", false, text);
    } catch {
      inserted = false;
    }
    if (!inserted) {
      field.setRangeText(text, saved.start, saved.end, "end");
      field.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: text,
        }),
      );
    }
    return;
  }

  const selection = window.getSelection();
  const range = saved.range ? saved.range.cloneRange() : document.createRange();
  if (!saved.range) range.selectNodeContents(field);
  selection?.removeAllRanges();
  selection?.addRange(range);
  let inserted: boolean;
  try {
    inserted = document.execCommand("insertText", false, text);
  } catch {
    inserted = false;
  }
  if (inserted) return;
  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  selection?.removeAllRanges();
  selection?.addRange(range);
  field.dispatchEvent(
    new InputEvent("input", {
      bubbles: true,
      inputType: "insertText",
      data: text,
    }),
  );
}

export function parseSuggestions(text: string): string[] {
  try {
    const parsed: unknown = JSON.parse(
      text.replace(/^```json\s*|\s*```$/g, ""),
    );
    if (Array.isArray(parsed)) {
      return parsed
        .filter((item): item is string => typeof item === "string")
        .slice(0, 3);
    }
  } catch {
    // Numbered or newline-delimited output is also accepted.
  }
  return text
    .split(/\n+/)
    .map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, "").trim())
    .filter(Boolean)
    .slice(0, 3);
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
  const area = document.createElement("textarea");
  area.dataset.imt = "ai-writing-copy";
  area.value = text;
  area.style.cssText = "position:fixed;left:-10000px;top:0";
  document.body.append(area);
  area.select();
  try {
    if (!document.execCommand("copy")) {
      throw new Error("Copy command rejected.");
    }
  } finally {
    area.remove();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const modalStyles = `
  :host {
    color-scheme: light dark;
    font: 14px/1.5 system-ui, -apple-system, "PingFang SC", "Segoe UI", sans-serif;
    --aw-backdrop: rgb(26 20 16 / 46%);
    --aw-surface: #fbf8f3;
    --aw-surface-2: #f3ede4;
    --aw-border: #dfd6ca;
    --aw-text: #221d1a;
    --aw-muted: #6e635b;
    --aw-accent: #b54935;
    --aw-accent-text: #faf6f0;
  }
  :host([data-theme="dark"]) {
    --aw-backdrop: rgb(8 6 5 / 64%);
    --aw-surface: #1e1b19;
    --aw-surface-2: #282421;
    --aw-border: #3a332e;
    --aw-text: #ece6df;
    --aw-muted: #a89f96;
    --aw-accent: #d4846a;
    --aw-accent-text: #1c1917;
  }
  @media (prefers-color-scheme: dark) {
    :host(:not([data-theme="light"])) {
      --aw-backdrop: rgb(8 6 5 / 64%);
      --aw-surface: #1e1b19;
      --aw-surface-2: #282421;
      --aw-border: #3a332e;
      --aw-text: #ece6df;
      --aw-muted: #a89f96;
      --aw-accent: #d4846a;
      --aw-accent-text: #1c1917;
    }
  }
  * { box-sizing: border-box; }
  .backdrop { display:grid; place-items:center; width:100%; height:100%; padding:20px; background:var(--aw-backdrop); backdrop-filter:blur(4px); }
  .modal { display:grid; gap:12px; width:min(680px, 96vw); max-height:90vh; overflow:auto; padding:18px; border-radius:10px; border:1px solid var(--aw-border); color:var(--aw-text); background:var(--aw-surface); box-shadow:0 24px 64px rgb(0 0 0 / 32%); }
  header, footer, .actions { display:flex; align-items:center; gap:8px; }
  header { justify-content:space-between; }
  h2, h3 { margin:0; font-weight:600; }
  button, textarea { font:inherit; }
  button { border:1px solid var(--aw-border); border-radius:7px; padding:7px 11px; color:var(--aw-text); background:var(--aw-surface-2); cursor:pointer; }
  button[aria-selected=true], button[aria-pressed=true], .run { border-color:var(--aw-accent); color:var(--aw-accent-text); background:var(--aw-accent); font-weight:550; }
  button:disabled { opacity:.55; cursor:default; }
  .close { border:0; font-size:20px; background:transparent; color:var(--aw-muted); }
  .field { display:grid; gap:5px; color:var(--aw-muted); font-size:13px; }
  textarea { width:100%; min-height:74px; padding:9px; border:1px solid var(--aw-border); border-radius:7px; color:var(--aw-text); background:var(--aw-surface-2); resize:vertical; }
  .source { min-height:100px; }
  .actions { flex-wrap:wrap; }
  .status { min-height:20px; margin:0; color:var(--aw-muted); }
  .result-wrap { display:grid; gap:8px; }
  .result { display:grid; gap:7px; }
  .result-option { width:100%; text-align:left; white-space:pre-wrap; }
  footer { justify-content:flex-end; }
`;
