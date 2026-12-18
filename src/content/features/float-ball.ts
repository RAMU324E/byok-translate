import browser from "webextension-polyfill";

import { sendToBackground } from "../../shared/messages";
import type { MangaUpscaleModel, TranslationMode } from "../../shared/types";
import { createStyleEl, h, svgEl } from "../render/dom-builder";
import { setUiLocaleOverride, t } from "../../ui/shared/i18n";
import type { FeatureContext } from "./context";

const UPSCALE_OPTIONS: ReadonlyArray<{
  value: MangaUpscaleModel;
  labelKey:
    | "floatBall.upscaleOff"
    | "floatBall.upscaleArtcnn"
    | "floatBall.upscaleWaifu2x"
    | "floatBall.upscaleSpan";
}> = [
  { value: "off", labelKey: "floatBall.upscaleOff" },
  { value: "artcnn-c4f32", labelKey: "floatBall.upscaleArtcnn" },
  { value: "waifu2x-upconv7", labelKey: "floatBall.upscaleWaifu2x" },
  { value: "span-ludvae", labelKey: "floatBall.upscaleSpan" },
];

function normalizeUpscaleModel(value: unknown): MangaUpscaleModel {
  return value === "artcnn-c4f32" ||
    value === "waifu2x-upconv7" ||
    value === "span-ludvae"
    ? value
    : "off";
}

function labelForUpscaleModel(model: MangaUpscaleModel): string {
  const labelKey =
    UPSCALE_OPTIONS.find((opt) => opt.value === model)?.labelKey ??
    "floatBall.upscaleOff";
  return t(labelKey);
}

function formatRetryFailedLabel(count: number, uiLanguage?: string): string {
  try {
    const raw = (
      t as (
        key: string,
        values?: Record<string, string | number>,
      ) => string | undefined
    )("floatBall.retryFailed");
    if (
      typeof raw === "string" &&
      raw.trim().length > 0 &&
      raw !== "floatBall.retryFailed"
    ) {
      return raw.includes("{count}")
        ? raw.replaceAll("{count}", String(count))
        : `${raw} (${count})`;
    }
  } catch {
    // Key may not yet exist in i18n table; use locale-aware fallback.
  }
  if (uiLanguage === "en") {
    return `Retry failed (${count})`;
  }
  return `重试失败段 (${count})`;
}

export const FLOAT_BALL_POSITION_KEY = "floatBallPos";
export const FLOAT_BALL_TRANSLATE_MANGA_EVENT = "byok:translate-manga";
export const FLOAT_BALL_PICK_IMAGE_EVENT = "byok:pick-manga-image";
export const FLOAT_BALL_EXPORT_MANGA_EVENT = "byok:export-manga";
export const FLOAT_BALL_MANGA_EXPORT_STATE_EVENT = "byok:manga-export-state";
export const FLOAT_BALL_UPSCALE_SELECT_EVENT = "byok:manga-upscale-select";
export const FLOAT_BALL_UPSCALE_STATE_EVENT = "byok:manga-upscale-state";
export const FLOAT_DOCK_READY_EVENT = "byok:float-dock-ready";
export const MENU_CLOSE_DELAY_MS = 220;

export interface MangaUpscaleSelectDetail {
  model: MangaUpscaleModel;
  modeLabel: string;
  handled?: boolean;
}

export interface MangaUpscaleUiState {
  activeModel: MangaUpscaleModel;
  standaloneActive: boolean;
  done: number;
  succeeded?: number;
  total: number;
  busy: boolean;
}

export interface EdgeDockMangaSlotState {
  active: boolean;
  busy: boolean;
  badge?: string;
  translatedCount?: number;
}

export interface EdgeDockMangaSlotOptions {
  onClick: () => void;
  getState?: () => EdgeDockMangaSlotState;
  initialState?: EdgeDockMangaSlotState;
}

export interface EdgeDockMangaSlotHandle {
  button: HTMLButtonElement;
  setState(state: EdgeDockMangaSlotState): void;
  unmount(): void;
}

export interface EdgeDockBridge {
  mountMangaSlot(options: EdgeDockMangaSlotOptions): EdgeDockMangaSlotHandle;
  mountMangaButton(options: EdgeDockMangaSlotOptions): EdgeDockMangaSlotHandle;
}

interface FloatBallPosition {
  x: number;
  y: number;
  edge?: "left" | "right" | "free"; // Older versions saved only x and y.
}

type DockWindow = Window & {
  __byokEdgeDock?: EdgeDockBridge;
  __byokMangaExportCount?: number;
  __byokMangaUpscaleState?: MangaUpscaleUiState;
  __byokFloatBallHiddenOnPage?: boolean;
};

const hiddenDockPages = new Set<string>();
let wasGloballyDisabled = false;

function normalizeUpscaleUiState(raw: unknown): MangaUpscaleUiState | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Partial<MangaUpscaleUiState>;
  const activeModel = normalizeUpscaleModel(candidate.activeModel);
  const standaloneActive =
    Boolean(candidate.standaloneActive) && activeModel !== "off";
  const total =
    typeof candidate.total === "number" && Number.isFinite(candidate.total)
      ? Math.max(0, Math.floor(candidate.total))
      : 0;
  const rawDone =
    typeof candidate.done === "number" && Number.isFinite(candidate.done)
      ? Math.max(0, Math.floor(candidate.done))
      : 0;
  const done = total > 0 ? Math.min(total, rawDone) : rawDone;
  const succeeded =
    typeof candidate.succeeded === "number" &&
    Number.isFinite(candidate.succeeded)
      ? Math.min(done, Math.max(0, Math.floor(candidate.succeeded)))
      : undefined;
  const busy = standaloneActive && Boolean(candidate.busy);
  return {
    activeModel,
    standaloneActive,
    done,
    ...(succeeded !== undefined ? { succeeded } : {}),
    total,
    busy,
  };
}

interface RuntimeMessageEventLike {
  addListener?: (
    fn: (
      msg: unknown,
      sender?: unknown,
      sendResponse?: (response?: unknown) => void,
    ) => unknown,
  ) => void;
  removeListener?: (
    fn: (
      msg: unknown,
      sender?: unknown,
      sendResponse?: (response?: unknown) => void,
    ) => unknown,
  ) => void;
}

function getRuntimeOnMessage(): RuntimeMessageEventLike | undefined {
  const chromeOnMessage = (
    globalThis as unknown as {
      chrome?: { runtime?: { onMessage?: RuntimeMessageEventLike } };
    }
  ).chrome?.runtime?.onMessage;
  if (chromeOnMessage?.addListener) return chromeOnMessage;
  const browserOnMessage = (
    browser.runtime as unknown as { onMessage?: RuntimeMessageEventLike }
  )?.onMessage;
  if (browserOnMessage?.addListener) return browserOnMessage;
  return undefined;
}

function clearHiddenDockPages(): void {
  hiddenDockPages.clear();
  delete (window as DockWindow).__byokFloatBallHiddenOnPage;
  try {
    window.sessionStorage?.removeItem(getHiddenDockKey());
  } catch {
    // ignore
  }
}

function getHiddenDockKey(): string {
  try {
    return `byok:hidden-dock:${window.location.origin}${window.location.pathname}`;
  } catch {
    return "byok:hidden-dock:default";
  }
}

function isDockHiddenForCurrentPage(): boolean {
  const key = getHiddenDockKey();
  if (hiddenDockPages.has(key)) return true;
  try {
    return window.sessionStorage?.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function isFloatBallHiddenForCurrentPage(): boolean {
  return isDockHiddenForCurrentPage();
}

function markDockHiddenForCurrentPage(): void {
  const key = getHiddenDockKey();
  hiddenDockPages.add(key);
  (window as DockWindow).__byokFloatBallHiddenOnPage = true;
  try {
    window.sessionStorage?.setItem(key, "1");
  } catch {
    // ignore storage restrictions
  }
}

/** Reset SPA hidden-dock state for the current page (used by tests). */
export function resetHiddenDockPages(): void {
  wasGloballyDisabled = false;
  clearHiddenDockPages();
}

function showDockToast(text: string): void {
  const prev = document.querySelector('[data-byok="dock-toast"]');
  prev?.remove();
  const el = document.createElement("div");
  el.dataset.byok = "dock-toast";
  el.textContent = text;
  el.style.cssText = [
    "position:fixed",
    "bottom:24px",
    "left:50%",
    "transform:translateX(-50%)",
    "z-index:2147483647",
    "max-width:min(420px,calc(100vw - 24px))",
    "padding:9px 16px",
    "border-radius:10px",
    "font:500 13px/1.45 system-ui,'PingFang SC',sans-serif",
    "color:#faf6f0",
    "background:rgba(28,24,22,0.92)",
    "border:1px solid rgba(220,200,185,0.16)",
    "backdrop-filter:blur(8px)",
    "-webkit-backdrop-filter:blur(8px)",
    "box-shadow:0 8px 24px rgba(18,12,10,0.30)",
    "pointer-events:none",
    "transition:opacity 180ms ease",
  ].join(";");
  document.documentElement.append(el);
  window.setTimeout(() => {
    el.style.opacity = "0";
    window.setTimeout(() => el.remove(), 220);
  }, 3200);
}

function isPosition(value: unknown): value is FloatBallPosition {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<FloatBallPosition>;
  return (
    Number.isFinite(candidate.x) &&
    Number.isFinite(candidate.y) &&
    (candidate.edge === undefined ||
      candidate.edge === "left" ||
      candidate.edge === "right" ||
      candidate.edge === "free")
  );
}

const EDGE_SNAP_PX = 20;

function viewportSize() {
  // innerWidth/Height include classic scrollbars, unlike fixed positioning.
  return {
    width: document.documentElement.clientWidth || window.innerWidth,
    height: document.documentElement.clientHeight || window.innerHeight,
  };
}

export type FloatBallDisposer = (() => void) & { refresh?: () => void };

/** Mount the frosted terracotta edge-dock capsule and quick-action menu. */
export function init(ctx: FeatureContext): FloatBallDisposer {
  setUiLocaleOverride(ctx.config.uiLanguage);
  if (window !== window.top) return () => undefined;
  const dockWindow = window as DockWindow;
  if (!ctx.config.floatBall.enabled) {
    wasGloballyDisabled = true;
    dockWindow.__byokFloatBallHiddenOnPage = false;
    return () => undefined;
  }
  if (wasGloballyDisabled) {
    clearHiddenDockPages();
    wasGloballyDisabled = false;
  }
  if (isDockHiddenForCurrentPage()) {
    dockWindow.__byokFloatBallHiddenOnPage = true;
    let restoredDispose: FloatBallDisposer | null = null;
    const runtimeOnMessage = getRuntimeOnMessage();
    const onHiddenRestoreMessage = (
      msg: unknown,
      _sender?: unknown,
      sendResponse?: (response?: unknown) => void,
    ): void => {
      if (
        !msg ||
        typeof msg !== "object" ||
        (msg as { type?: unknown }).type !== "byok_float_ball_restore_page"
      ) {
        return;
      }
      clearHiddenDockPages();
      try {
        runtimeOnMessage?.removeListener?.(onHiddenRestoreMessage);
      } catch {
        // ignore
      }
      if (!restoredDispose) {
        restoredDispose = init(ctx);
      }
      sendResponse?.({ ok: true });
    };
    try {
      runtimeOnMessage?.addListener?.(onHiddenRestoreMessage);
    } catch {
      // ignore
    }
    const hiddenDispose: FloatBallDisposer = () => {
      try {
        runtimeOnMessage?.removeListener?.(onHiddenRestoreMessage);
      } catch {
        // ignore
      }
      restoredDispose?.();
      restoredDispose = null;
    };
    hiddenDispose.refresh = () => {
      restoredDispose?.refresh?.();
    };
    return hiddenDispose;
  }
  dockWindow.__byokFloatBallHiddenOnPage = false;

  // Remove any stale orphaned dock left by a previous extension reload before mounting.
  document.querySelectorAll('[data-imt="float-ball"]').forEach((el) => el.remove());

  const host = document.createElement("div");
  host.dataset.imt = "float-ball";
  host.dataset.side = ctx.config.floatBall.position;
  host.dataset.theme = ctx.config.uiTheme ?? "system";
  host.style.cssText = [
    "position:fixed",
    "top:50%",
    ctx.config.floatBall.position === "left" ? "left:0" : "right:0",
    "transform:translateY(-50%)",
    "z-index:2147483647",
  ].join(";");

  const shadow = host.attachShadow({ mode: "open" });
  const floatBallCss = `
      :host {
        color-scheme: light dark;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI Variable", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif;
        -webkit-font-smoothing: antialiased;
        --fb-dock-bg: rgba(252, 250, 247, 0.94);
        --fb-dock-border: rgba(38, 33, 30, 0.11);
        --fb-surface: rgba(255, 253, 250, 0.98);
        --fb-border: rgba(38, 33, 30, 0.12);
        --fb-text: #24201d;
        --fb-muted: #766d66;
        --fb-hover: rgba(38, 33, 30, 0.06);
        --fb-accent: #b54935;
        --fb-active-bg: rgba(181, 73, 53, 0.1);
        --fb-active-text: #b54935;
        --fb-accent-ring: rgba(181, 73, 53, 0.34);
        --fb-divider: rgba(38, 33, 30, 0.08);
        --fb-badge-bg: #b54935;
        --fb-badge-text: #faf6f0;
        --fb-dock-shadow: -2px 4px 16px rgba(20, 16, 12, 0.12);
        --fb-shadow: 0 8px 24px rgba(20, 16, 12, 0.14), 0 1px 3px rgba(20, 16, 12, 0.06);
      }
      :host([data-theme="dark"]) {
        --fb-dock-bg: rgba(28, 27, 26, 0.92);
        --fb-dock-border: rgba(255, 255, 255, 0.1);
        --fb-surface: rgba(30, 29, 28, 0.96);
        --fb-border: rgba(255, 255, 255, 0.1);
        --fb-text: #e8e5e0;
        --fb-muted: #98928b;
        --fb-hover: rgba(255, 255, 255, 0.08);
        --fb-accent: #d4846a;
        --fb-active-bg: rgba(212, 132, 106, 0.14);
        --fb-active-text: #e0967e;
        --fb-accent-ring: rgba(212, 132, 106, 0.36);
        --fb-divider: rgba(255, 255, 255, 0.08);
        --fb-badge-bg: #d4846a;
        --fb-badge-text: #1c1917;
        --fb-dock-shadow: -2px 6px 20px rgba(0, 0, 0, 0.38);
        --fb-shadow: 0 10px 28px rgba(0, 0, 0, 0.48), 0 1px 4px rgba(0, 0, 0, 0.28);
      }
      @media (prefers-color-scheme: dark) {
        :host(:not([data-theme="light"])) {
          --fb-dock-bg: rgba(28, 27, 26, 0.92);
          --fb-dock-border: rgba(255, 255, 255, 0.1);
          --fb-surface: rgba(30, 29, 28, 0.96);
          --fb-border: rgba(255, 255, 255, 0.1);
          --fb-text: #e8e5e0;
          --fb-muted: #98928b;
          --fb-hover: rgba(255, 255, 255, 0.08);
          --fb-accent: #d4846a;
          --fb-active-bg: rgba(212, 132, 106, 0.14);
          --fb-active-text: #e0967e;
          --fb-accent-ring: rgba(212, 132, 106, 0.36);
          --fb-divider: rgba(255, 255, 255, 0.08);
          --fb-badge-bg: #d4846a;
          --fb-badge-text: #1c1917;
          --fb-dock-shadow: -2px 6px 20px rgba(0, 0, 0, 0.38);
          --fb-shadow: 0 10px 28px rgba(0, 0, 0, 0.48), 0 1px 4px rgba(0, 0, 0, 0.28);
        }
      }
      button { font: inherit; }
      .wrap {
        position: relative;
        display: inline-flex;
        align-items: center;
      }
      .dock {
        position: relative;
        width: 34px;
        padding: 4px 3px 4px 4px;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 3px;
        border-radius: 10px 0 0 10px;
        border: 1px solid var(--fb-dock-border);
        border-right: 0;
        background: var(--fb-dock-bg);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        box-shadow: var(--fb-dock-shadow);
        opacity: 0.78;
        transition: opacity 150ms ease, box-shadow 150ms ease;
      }
      :host([data-side="left"]) .dock {
        padding: 4px 4px 4px 3px;
        border-radius: 0 10px 10px 0;
        border-right: 1px solid var(--fb-dock-border);
        border-left: 0;
      }
      :host([data-positioned="true"]) .dock {
        padding: 4px;
        border-radius: 10px;
        border: 1px solid var(--fb-dock-border);
      }
      .wrap:hover .dock,
      .wrap:focus-within .dock,
      .dock[data-active="true"] {
        opacity: 1;
      }
      .slot {
        position: relative;
        display: grid;
        place-items: center;
      }
      .slot[hidden],
      .slot-divider[hidden] {
        display: none;
      }
      .slot-divider {
        width: 18px;
        height: 1px;
        background: var(--fb-divider);
        pointer-events: none;
      }
      .ball,
      .m-btn {
        position: relative;
        width: 28px;
        height: 28px;
        border: 0;
        border-radius: 8px;
        color: var(--fb-text);
        background: transparent;
        display: grid;
        place-items: center;
        padding: 0;
        user-select: none;
        transition:
          background-color 140ms ease,
          color 140ms ease,
          box-shadow 140ms ease,
          transform 120ms ease;
      }
      .ball {
        cursor: grab;
        touch-action: none;
      }
      .m-btn {
        cursor: pointer;
        touch-action: manipulation;
      }
      .ball:hover,
      .ball:focus-visible,
      .m-btn:hover,
      .m-btn:focus-visible {
        background: var(--fb-hover);
        color: var(--fb-text);
        outline: none;
      }
      .ball:active {
        cursor: grabbing;
        transform: scale(0.94);
      }
      .m-btn:active {
        transform: scale(0.94);
      }
      .ball[aria-pressed="true"] {
        background: var(--fb-active-bg);
      }
      .m-btn[aria-pressed="true"] {
        background: var(--fb-active-bg);
        color: var(--fb-accent);
      }
      .ball[data-busy="true"],
      .m-btn[data-busy="1"] {
        box-shadow: 0 0 0 1.5px var(--fb-accent-ring);
        animation: fbTerracottaPulse 1.3s ease-in-out infinite;
      }
      .icon {
        display: block;
        width: 17px;
        height: 17px;
        pointer-events: none;
      }
      .m-label {
        font-size: 13px;
        font-weight: 700;
        line-height: 1;
        letter-spacing: -0.02em;
        font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
        pointer-events: none;
      }
      .status-dot,
      .m-dot {
        position: absolute;
        top: 2px;
        right: 2px;
        width: 5px;
        height: 5px;
        border-radius: 50%;
        background: var(--fb-accent);
        display: none;
        pointer-events: none;
      }
      .ball[aria-pressed="true"] + .status-dot,
      .m-btn[aria-pressed="true"] + .m-dot {
        display: block;
      }
      .m-badge {
        position: absolute;
        top: 50%;
        right: 34px;
        transform: translateY(-50%);
        padding: 1px 6px;
        border-radius: 999px;
        font-size: 10px;
        font-weight: 600;
        line-height: 1.35;
        letter-spacing: 0.01em;
        color: var(--fb-badge-text);
        background: var(--fb-badge-bg);
        box-shadow: 0 2px 8px rgba(38, 28, 20, 0.22);
        white-space: nowrap;
        pointer-events: none;
      }
      :host([data-side="left"]) .m-badge {
        left: 34px;
        right: auto;
      }
      .m-badge[hidden] {
        display: none;
      }
      .upscale-badge {
        width: 28px;
        min-height: 18px;
        padding: 1px 2px;
        box-sizing: border-box;
        border: 1px solid transparent;
        border-radius: 6px;
        background: transparent;
        color: var(--fb-muted);
        font-size: 9px;
        font-weight: 700;
        line-height: 1.2;
        letter-spacing: -0.02em;
        cursor: pointer;
        user-select: none;
        touch-action: manipulation;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        transition:
          background-color 140ms ease,
          border-color 140ms ease,
          color 140ms ease,
          box-shadow 140ms ease,
          transform 120ms ease;
      }
      .upscale-badge[hidden] {
        display: none;
      }
      .upscale-badge:hover,
      .upscale-badge:focus-visible {
        background: var(--fb-hover);
        color: var(--fb-text);
        outline: none;
      }
      .upscale-badge[data-active="1"] {
        border-color: var(--fb-accent-ring);
        background: var(--fb-active-bg);
        color: var(--fb-active-text);
      }
      .upscale-badge[data-active="1"]:hover,
      .upscale-badge[data-active="1"]:focus-visible {
        background: var(--fb-active-bg);
        color: var(--fb-active-text);
      }
      .upscale-badge:active {
        transform: scale(0.94);
      }
      .upscale-badge[data-busy="1"] {
        box-shadow: 0 0 0 1px var(--fb-accent-ring);
        animation: fbTerracottaPulse 1.3s ease-in-out infinite;
      }
      .menu-divider {
        width: 18px;
        height: 1px;
        background: var(--fb-divider);
        pointer-events: none;
      }
      .menu-divider[hidden] {
        display: none;
      }
      .menu-btn {
        width: 28px;
        height: 20px;
        padding: 0;
        box-sizing: border-box;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: var(--fb-muted);
        cursor: pointer;
        user-select: none;
        touch-action: manipulation;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition:
          background-color 140ms ease,
          color 140ms ease,
          transform 120ms ease;
      }
      .menu-btn[hidden] {
        display: none;
      }
      .menu-btn:hover,
      .menu-btn:focus-visible {
        background: var(--fb-hover);
        color: var(--fb-text);
        outline: none;
      }
      .menu-btn[aria-expanded="true"] {
        background: var(--fb-active-bg);
        color: var(--fb-active-text);
      }
      .menu-btn:active {
        transform: scale(0.94);
      }
      .menu-btn svg {
        display: block;
        width: 14px;
        height: 14px;
        pointer-events: none;
      }
      .menu {
        position: absolute;
        right: 40px;
        top: 50%;
        transform: translateY(-50%);
        min-width: 176px;
        max-width: calc(100vw - 16px);
        max-height: calc(100vh - 24px);
        overflow-y: auto;
        box-sizing: border-box;
        padding: 4px;
        border: 1px solid var(--fb-border);
        border-radius: 8px;
        background: var(--fb-surface);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        box-shadow: var(--fb-shadow);
      }
      :host([data-side="left"]) .menu {
        left: 40px;
        right: auto;
      }
      .menu[hidden],
      .menu button[hidden] {
        display: none;
      }
      .menu button {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        width: 100%;
        border: 0;
        border-radius: 5px;
        padding: 5px 9px;
        color: var(--fb-text);
        background: transparent;
        text-align: left;
        font-size: 12px;
        font-weight: 450;
        line-height: 1.4;
        cursor: pointer;
        white-space: nowrap;
        transition: background-color 100ms ease, color 100ms ease;
      }
      .menu button:hover,
      .menu button:focus-visible {
        background: var(--fb-hover);
        color: var(--fb-text);
        outline: none;
      }
      .menu button[aria-checked="true"] {
        background: var(--fb-active-bg);
        color: var(--fb-active-text);
        font-weight: 550;
      }
      .menu .divider {
        height: 1px;
        margin: 3px 6px;
        background: var(--fb-divider);
      }
      .upscale-row {
        padding: 4px 6px 5px;
        box-sizing: border-box;
      }
      .upscale-row[hidden] {
        display: none;
      }
      .upscale-label {
        font-size: 11px;
        font-weight: 500;
        line-height: 1.3;
        color: var(--fb-muted);
        margin-bottom: 4px;
        padding: 0 2px;
        user-select: none;
      }
      .upscale-seg {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 3px;
        width: 100%;
        box-sizing: border-box;
      }
      .menu button.upscale-btn {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 0;
        width: 100%;
        min-width: 0;
        height: 26px;
        min-height: 26px;
        padding: 0 3px;
        box-sizing: border-box;
        border: 1px solid var(--fb-divider);
        border-radius: 5px;
        font-size: 11px;
        font-weight: 500;
        line-height: 1;
        text-align: center;
        color: var(--fb-muted);
        background: transparent;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .menu button.upscale-btn:hover,
      .menu button.upscale-btn:focus-visible {
        background: var(--fb-hover);
        color: var(--fb-text);
      }
      .menu button.upscale-btn.active,
      .menu button.upscale-btn[aria-pressed="true"] {
        background: var(--fb-active-bg);
        color: var(--fb-active-text);
        border-color: var(--fb-accent-ring);
        font-weight: 600;
      }
      @media (pointer: coarse) {
        .dock {
          width: 40px;
          padding: 5px 4px;
          opacity: 0.88;
        }
        .ball,
        .m-btn {
          width: 32px;
          height: 32px;
        }
        .upscale-badge {
          width: 32px;
          min-height: 20px;
          font-size: 10px;
        }
        .menu-btn {
          width: 32px;
          height: 22px;
        }
        .m-badge {
          right: 44px;
        }
        :host([data-side="left"]) .m-badge {
          left: 44px;
          right: auto;
        }
        .menu {
          right: 44px;
          min-width: 176px;
        }
        :host([data-side="left"]) .menu {
          left: 44px;
          right: auto;
        }
        .menu button {
          min-height: 38px;
          font-size: 13.5px;
        }
        .menu button.upscale-btn {
          height: 30px;
          min-height: 30px;
          font-size: 11.5px;
          padding: 0 2px;
        }
      }
      @keyframes fbTerracottaPulse {
        0%, 100% { box-shadow: 0 0 0 1px var(--fb-accent-ring); }
        50% { box-shadow: 0 0 0 3.5px transparent; }
      }
      @media print { :host { display: none !important; } }
    `;
  shadow.append(
    createStyleEl(floatBallCss),
    h(
      "div",
      { class: "wrap" },
      h(
        "div",
        { class: "dock", "data-active": "false" },
        h(
          "div",
          { class: "slot" },
          h(
            "button",
            {
              class: "ball",
              type: "button",
              title: t("floatBall.toggleTitle"),
              "aria-label": t("floatBall.toggleAria"),
              "aria-haspopup": "menu",
              "aria-expanded": "false",
            },
            svgEl(
              "svg",
              {
                class: "icon",
                viewBox: "0 0 24 24",
                width: 18,
                height: 18,
                "aria-hidden": "true",
              },
              svgEl("rect", {
                x: 3,
                y: 4,
                width: 11,
                height: 9,
                rx: 2.5,
                fill: "#d95f43",
              }),
              svgEl("rect", {
                x: 10,
                y: 11,
                width: 11,
                height: 9,
                rx: 2.5,
                fill: "currentColor",
              }),
            ),
          ),
          h("span", { class: "status-dot", "aria-hidden": "true" }),
        ),
        h("div", { class: "slot-divider", hidden: true, "aria-hidden": "true" }),
        h(
          "div",
          { class: "slot manga-slot", hidden: true },
          h(
            "button",
            {
              class: "m-btn",
              type: "button",
              title: t("floatBall.mangaTitle"),
              "aria-label": t("floatBall.mangaAria"),
              "aria-pressed": "false",
              "data-busy": "0",
            },
            h("span", { class: "m-label", "aria-hidden": "true" }, "M"),
          ),
          h("span", { class: "m-dot", "aria-hidden": "true" }),
          h("span", { class: "m-badge", hidden: true }),
        ),
        h(
          "button",
          {
            class: "upscale-badge",
            type: "button",
            hidden: true,
            "data-active": "0",
            "data-busy": "0",
            "aria-label": t("floatBall.upscaleLabel"),
          },
          "2×",
        ),
        h("div", { class: "menu-divider", hidden: true, "aria-hidden": "true" }),
        h(
          "button",
          {
            class: "menu-btn",
            type: "button",
            hidden: true,
            title: t("floatBall.openMenu"),
            "aria-label": t("floatBall.openMenu"),
            "aria-haspopup": "menu",
            "aria-expanded": "false",
          },
          svgEl(
            "svg",
            {
              viewBox: "0 0 16 16",
              width: 14,
              height: 14,
              "aria-hidden": "true",
            },
            svgEl("circle", { cx: 3.5, cy: 8, r: 1.4, fill: "currentColor" }),
            svgEl("circle", { cx: 8, cy: 8, r: 1.4, fill: "currentColor" }),
            svgEl("circle", { cx: 12.5, cy: 8, r: 1.4, fill: "currentColor" }),
          ),
        ),
      ),
      h(
        "div",
        { class: "menu", role: "menu", hidden: true },
        h(
          "button",
          { type: "button", role: "menuitem", "data-action": "toggle-mode" },
          t("floatBall.switchToTranslationOnly"),
        ),
        h("button", {
          type: "button",
          role: "menuitem",
          "data-action": "retry-failed",
          hidden: true,
        }),
        h(
          "button",
          { type: "button", role: "menuitem", "data-action": "translate-manga" },
          t("floatBall.translateManga"),
        ),
        h(
          "button",
          { type: "button", role: "menuitem", "data-action": "pick-image" },
          t("floatBall.pickImage"),
        ),
        h("button", {
          type: "button",
          role: "menuitem",
          "data-action": "export-manga-pdf",
          hidden: true,
        }),
        h("button", {
          type: "button",
          role: "menuitem",
          "data-action": "export-manga-zip",
          hidden: true,
        }),
        h(
          "div",
          {
            class: "upscale-row",
            role: "group",
            "aria-label": t("floatBall.upscaleLabel"),
            hidden: true,
          },
          h("div", { class: "upscale-label" }, t("floatBall.upscaleLabel")),
          h(
            "div",
            { class: "upscale-seg" },
            h(
              "button",
              {
                type: "button",
                class: "upscale-btn",
                "data-action": "set-upscale",
                "data-upscale": "off",
                "aria-pressed": "true",
              },
              t("floatBall.upscaleOff"),
            ),
            h(
              "button",
              {
                type: "button",
                class: "upscale-btn",
                "data-action": "set-upscale",
                "data-upscale": "artcnn-c4f32",
                "aria-pressed": "false",
              },
              t("floatBall.upscaleArtcnn"),
            ),
            h(
              "button",
              {
                type: "button",
                class: "upscale-btn",
                "data-action": "set-upscale",
                "data-upscale": "waifu2x-upconv7",
                "aria-pressed": "false",
              },
              t("floatBall.upscaleWaifu2x"),
            ),
            h(
              "button",
              {
                type: "button",
                class: "upscale-btn",
                "data-action": "set-upscale",
                "data-upscale": "span-ludvae",
                "aria-pressed": "false",
              },
              t("floatBall.upscaleSpan"),
            ),
          ),
        ),
        h("div", { class: "divider", role: "separator" }),
        h(
          "button",
          {
            type: "button",
            role: "menuitemcheckbox",
            "aria-checked": "false",
            "data-action": "always-site",
          },
          t("floatBall.alwaysSite"),
        ),
        h(
          "button",
          {
            type: "button",
            role: "menuitemcheckbox",
            "aria-checked": "false",
            "data-action": "never-site",
          },
          t("floatBall.neverSite"),
        ),
        h("div", { class: "divider", role: "separator" }),
        h(
          "button",
          { type: "button", role: "menuitem", "data-action": "hide-page" },
          t("floatBall.hidePage"),
        ),
        h(
          "button",
          { type: "button", role: "menuitem", "data-action": "settings" },
          t("floatBall.openSettings"),
        ),
      ),
    ),
  );

  const wrap = shadow.querySelector<HTMLElement>(".wrap")!;
  const dock = shadow.querySelector<HTMLElement>(".dock")!;
  const button = shadow.querySelector<HTMLButtonElement>(".ball")!;
  const slotDivider = shadow.querySelector<HTMLElement>(".slot-divider")!;
  const mangaSlot = shadow.querySelector<HTMLElement>(".manga-slot")!;
  const mangaButton = shadow.querySelector<HTMLButtonElement>(".m-btn")!;
  const mangaBadge = shadow.querySelector<HTMLSpanElement>(".m-badge")!;
  const upscaleBadge = shadow.querySelector<HTMLButtonElement>(".upscale-badge")!;
  const menuDivider = shadow.querySelector<HTMLElement>(".menu-divider")!;
  const menuBtn = shadow.querySelector<HTMLButtonElement>(".menu-btn")!;
  const menu = shadow.querySelector<HTMLElement>(".menu")!;
  const toggleModeBtn = menu.querySelector<HTMLButtonElement>(
    '[data-action="toggle-mode"]',
  )!;
  const retryFailedBtn = menu.querySelector<HTMLButtonElement>(
    '[data-action="retry-failed"]',
  )!;
  const translateMangaBtn = menu.querySelector<HTMLButtonElement>(
    '[data-action="translate-manga"]',
  )!;
  const exportMangaPdfBtn = menu.querySelector<HTMLButtonElement>(
    '[data-action="export-manga-pdf"]',
  )!;
  const exportMangaZipBtn = menu.querySelector<HTMLButtonElement>(
    '[data-action="export-manga-zip"]',
  )!;
  const alwaysSiteBtn = menu.querySelector<HTMLButtonElement>(
    '[data-action="always-site"]',
  )!;
  const neverSiteBtn = menu.querySelector<HTMLButtonElement>(
    '[data-action="never-site"]',
  )!;
  const upscaleRow = menu.querySelector<HTMLElement>(".upscale-row")!;
  const upscaleLabel = menu.querySelector<HTMLElement>(".upscale-label")!;
  const upscaleButtons = Array.from(
    menu.querySelectorAll<HTMLButtonElement>('[data-action="set-upscale"]'),
  );

  let disposed = false;
  let lastSyncedConfig = ctx.config;
  let lastSyncedUpscaleModel: MangaUpscaleModel = normalizeUpscaleModel(
    ctx.config.manga?.upscaleModel,
  );
  let currentMode: TranslationMode = ctx.config.translationMode ?? "dual";
  let currentUpscaleModel: MangaUpscaleModel = lastSyncedUpscaleModel;
  let upscaleUiState: MangaUpscaleUiState | null = normalizeUpscaleUiState(
    dockWindow.__byokMangaUpscaleState,
  );
  let lastActiveUpscaleTier: Exclude<MangaUpscaleModel, "off"> =
    upscaleUiState && upscaleUiState.activeModel !== "off"
      ? upscaleUiState.activeModel
      : currentUpscaleModel !== "off"
        ? currentUpscaleModel
        : "artcnn-c4f32";
  let alwaysSites = [...(ctx.config.alwaysTranslateSites ?? [])];
  let neverSites = [...(ctx.config.neverTranslateSites ?? [])];

  let ballBusy = false;
  let reportedErrorCount: number | null = null;
  let mangaMounted = false;
  let mangaActive = false;
  let mangaBusy = false;
  let mangaTranslatedCount = Math.max(
    0,
    Math.floor((window as DockWindow).__byokMangaExportCount ?? 0),
  );
  let mangaClickHandler: (() => void) | null = null;
  let anchorPosition: FloatBallPosition | undefined;

  const getDockRect = (): DOMRect => {
    const hostRect = host.getBoundingClientRect();
    if (hostRect.width > 0 || hostRect.height > 0) return hostRect;
    return button.getBoundingClientRect();
  };

  const applyPosition = (
    position: FloatBallPosition,
    mode: "drag" | "drop" | "restore" | "resize",
  ): FloatBallPosition => {
    const rect = getDockRect();
    const viewport = viewportSize();
    const maxX = Math.max(0, viewport.width - (rect.width || 36));
    const maxY = Math.max(0, viewport.height - (rect.height || 36));
    let x = Math.max(0, Math.min(maxX, position.x));
    const y = Math.max(0, Math.min(maxY, position.y));
    // Infer docking only on release or when reading a legacy position. A
    // temporarily clamped free position must stay free when the window grows.
    let edge = position.edge ?? "free";
    if (mode === "drop" || (mode === "restore" && !position.edge)) {
      if (x <= EDGE_SNAP_PX) edge = "left";
      else if (maxX - x <= EDGE_SNAP_PX) edge = "right";
    }
    if (edge === "left") x = 0;
    if (edge === "right") x = maxX;
    if (mode === "drop") anchorPosition = { x, y, edge };
    if (mode === "restore") anchorPosition = { ...position, edge };
    // Let CSS follow a scrollbar appearing after layout, even without resize.
    const atRight = edge === "right" || (edge === "free" && x === maxX);
    host.style.left = atRight ? "auto" : `${x}px`;
    host.style.right = atRight ? "0px" : "auto";
    host.style.top = `${y}px`;
    host.style.transform = "none";
    host.dataset.positioned = "true";
    host.dataset.side =
      edge === "free" ? (x < maxX / 2 ? "left" : "right") : edge;
    return { x, y, edge };
  };

  const positionMenu = (): void => {
    menu.style.top = "50%";
    menu.style.left = "";
    menu.style.right = "";
    menu.style.transform = "translateY(-50%)";
    const { width: viewportWidth, height: viewportHeight } = viewportSize();
    const wrapRect = wrap.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();

    if (viewportHeight > 0 && menuRect.height > 0) {
      const margin = 12;
      const desiredTop =
        wrapRect.top + wrapRect.height / 2 - menuRect.height / 2;
      const maxTop = Math.max(margin, viewportHeight - margin - menuRect.height);
      const clampedTop = Math.max(margin, Math.min(maxTop, desiredTop));
      menu.style.top = `${Math.round(clampedTop - wrapRect.top)}px`;
      menu.style.transform = "none";
    }

    if (viewportWidth > 0 && menuRect.width > 0) {
      const horizontalMargin = 8;
      const gap = 6;
      const menuWidth = menuRect.width;
      const maxLeft = Math.max(
        horizontalMargin,
        viewportWidth - menuWidth - horizontalMargin,
      );
      const leftOfDock = wrapRect.left - gap - menuWidth;
      const rightOfDock = wrapRect.right + gap;
      const preferRight = host.dataset.side === "left";

      let desiredLeft: number;
      if (preferRight) {
        if (rightOfDock + menuWidth <= viewportWidth - horizontalMargin) {
          desiredLeft = rightOfDock;
        } else if (leftOfDock >= horizontalMargin) {
          desiredLeft = leftOfDock;
        } else {
          desiredLeft = rightOfDock;
        }
      } else {
        if (leftOfDock >= horizontalMargin) {
          desiredLeft = leftOfDock;
        } else if (rightOfDock + menuWidth <= viewportWidth - horizontalMargin) {
          desiredLeft = rightOfDock;
        } else {
          desiredLeft = leftOfDock;
        }
      }

      const clampedLeft = Math.max(
        horizontalMargin,
        Math.min(maxLeft, desiredLeft),
      );
      menu.style.left = `${Math.round(clampedLeft - wrapRect.left)}px`;
      menu.style.right = "auto";
    }
  };

  const clampDockIntoViewport = (): void => {
    if (anchorPosition) {
      applyPosition(anchorPosition, "resize");
    } else if (host.dataset.positioned === "true") {
      const rect = getDockRect();
      applyPosition({ x: rect.left, y: rect.top }, "resize");
    } else {
      const viewportHeight = viewportSize().height;
      const rect = getDockRect();
      if (
        viewportHeight > 0 &&
        rect.height > 0 &&
        (rect.top < 0 || rect.bottom > viewportHeight)
      ) {
        host.style.top = `${Math.max(0, Math.min(viewportHeight - rect.height, rect.top))}px`;
        host.style.transform = "none";
      }
    }
    if (!menu.hidden) {
      positionMenu();
    }
  };

  const syncDockActive = (): void => {
    const quickMode = Boolean(ctx.config.floatBall?.showUpscaleButton);
    const activeUpscaleModel =
      upscaleUiState !== null
        ? upscaleUiState.activeModel
        : currentUpscaleModel;
    const active =
      !menu.hidden ||
      ctx.isTranslated() ||
      ballBusy ||
      (mangaMounted &&
        (mangaActive ||
          mangaBusy ||
          Boolean(upscaleUiState?.standaloneActive) ||
          (quickMode &&
            ctx.config.manga?.enabled !== false &&
            activeUpscaleModel !== "off")));
    dock.dataset.active = active ? "true" : "false";
  };

  const syncMenuButton = (): void => {
    const showMenuBtn = Boolean(ctx.config.floatBall?.showMenuButton);
    const wasHidden = menuBtn.hidden;
    menuBtn.hidden = !showMenuBtn;
    menuDivider.hidden = !showMenuBtn;
    const openMenuLabel = t("floatBall.openMenu");
    menuBtn.title = openMenuLabel;
    menuBtn.setAttribute("aria-label", openMenuLabel);
    if (wasHidden !== menuBtn.hidden && !disposed) {
      clampDockIntoViewport();
    }
  };

  const syncUpscaleBadge = (): void => {
    const quickMode = Boolean(ctx.config.floatBall?.showUpscaleButton);
    const mangaAllowed = mangaMounted && ctx.config.manga?.enabled !== false;
    const wasHidden = upscaleBadge.hidden;

    if (quickMode) {
      upscaleBadge.hidden = !mangaAllowed;
      if (mangaAllowed) {
        const activeModel =
          upscaleUiState !== null
            ? upscaleUiState.activeModel
            : currentUpscaleModel;
        const isActive = activeModel !== "off";
        upscaleBadge.dataset.active = isActive ? "1" : "0";
        upscaleBadge.setAttribute("aria-pressed", String(isActive));
        if (
          isActive &&
          upscaleUiState?.standaloneActive &&
          upscaleUiState.busy &&
          upscaleUiState.total > 0
        ) {
          upscaleBadge.dataset.busy = "1";
          upscaleBadge.textContent = `${upscaleUiState.done}/${upscaleUiState.total}`;
          const progressTitle = t("floatBall.upscaleProgress", {
            done: upscaleUiState.done,
            total: upscaleUiState.total,
          });
          upscaleBadge.title = progressTitle;
          upscaleBadge.setAttribute("aria-label", progressTitle);
        } else {
          upscaleBadge.dataset.busy = "0";
          upscaleBadge.textContent = "2×";
          const quickTitle = t("floatBall.quickUpscaleTitle");
          upscaleBadge.title = quickTitle;
          upscaleBadge.setAttribute("aria-label", quickTitle);
        }
      } else {
        upscaleBadge.dataset.active = "0";
        upscaleBadge.dataset.busy = "0";
        upscaleBadge.setAttribute("aria-pressed", "false");
        upscaleBadge.textContent = "2×";
        const quickTitle = t("floatBall.quickUpscaleTitle");
        upscaleBadge.title = quickTitle;
        upscaleBadge.setAttribute("aria-label", quickTitle);
      }
    } else {
      upscaleBadge.removeAttribute("aria-pressed");
      const show =
        mangaAllowed &&
        Boolean(upscaleUiState?.standaloneActive) &&
        !mangaActive;
      upscaleBadge.hidden = !show;
      if (show && upscaleUiState) {
        upscaleBadge.dataset.active = "1";
        const isBusy =
          upscaleUiState.busy ||
          (upscaleUiState.total > 0 &&
            upscaleUiState.done < upscaleUiState.total);
        upscaleBadge.dataset.busy = isBusy ? "1" : "0";
        upscaleBadge.textContent =
          isBusy && upscaleUiState.total > 0
            ? `${upscaleUiState.done}/${upscaleUiState.total}`
            : "2×";
        const statusTitle =
          upscaleUiState.total > 0
            ? isBusy
              ? t("floatBall.upscaleProgress", {
                  done: upscaleUiState.done,
                  total: upscaleUiState.total,
                })
              : t("floatBall.upscaleDone", {
                  count: upscaleUiState.succeeded ?? upscaleUiState.done,
                })
            : t("floatBall.upscaleLabel");
        upscaleBadge.title = statusTitle;
        upscaleBadge.setAttribute("aria-label", statusTitle);
      } else {
        upscaleBadge.dataset.active = "0";
        upscaleBadge.dataset.busy = "0";
        upscaleBadge.textContent = "2×";
        upscaleBadge.title = t("floatBall.upscaleLabel");
        upscaleBadge.setAttribute("aria-label", t("floatBall.upscaleLabel"));
      }
    }

    if (wasHidden !== upscaleBadge.hidden && !disposed) {
      clampDockIntoViewport();
    }
  };

  const resolveErrorCount = (): number => {
    const stateCtx = ctx as FeatureContext & {
      getPageState?: () => { errors?: number } | undefined;
    };
    const fromCtx = stateCtx.getPageState?.()?.errors;
    if (typeof fromCtx === "number" && Number.isFinite(fromCtx)) {
      return Math.max(0, Math.floor(fromCtx));
    }
    if (reportedErrorCount !== null) {
      return reportedErrorCount;
    }
    return document.querySelectorAll('[data-imt="error"]').length;
  };

  const syncMenuLabels = (): void => {
    const hostname = window.location.hostname;
    const isAlways = Boolean(hostname) && alwaysSites.includes(hostname);
    const isNever = Boolean(hostname) && neverSites.includes(hostname);

    toggleModeBtn.textContent =
      currentMode === "translation"
        ? t("floatBall.switchToDual")
        : t("floatBall.switchToTranslationOnly");

    const errorCount = resolveErrorCount();
    retryFailedBtn.hidden = errorCount <= 0;
    if (errorCount > 0) {
      retryFailedBtn.textContent = formatRetryFailedLabel(
        errorCount,
        ctx.config.uiLanguage,
      );
    }
    alwaysSiteBtn.textContent = isAlways
      ? t("floatBall.cancelAlwaysSite")
      : t("floatBall.alwaysSite");
    alwaysSiteBtn.setAttribute("aria-checked", String(isAlways));
    neverSiteBtn.textContent = isNever
      ? t("floatBall.cancelNeverSite")
      : t("floatBall.neverSite");
    neverSiteBtn.setAttribute("aria-checked", String(isNever));

    const hasTranslatedManga =
      mangaTranslatedCount > 0 && ctx.config.manga?.enabled !== false;
    exportMangaPdfBtn.hidden = !hasTranslatedManga;
    exportMangaZipBtn.hidden = !hasTranslatedManga;
    if (hasTranslatedManga) {
      exportMangaPdfBtn.textContent = t("floatBall.exportMangaPdf", {
        count: mangaTranslatedCount,
      });
      exportMangaZipBtn.textContent = t("floatBall.exportMangaZip", {
        count: mangaTranslatedCount,
      });
    }

    upscaleRow.hidden = !mangaMounted || ctx.config.manga?.enabled === false;
    if (upscaleUiState?.standaloneActive && upscaleUiState.total > 0) {
      if (upscaleUiState.busy || upscaleUiState.done < upscaleUiState.total) {
        upscaleLabel.textContent = t("floatBall.upscaleProgress", {
          done: upscaleUiState.done,
          total: upscaleUiState.total,
        });
      } else {
        upscaleLabel.textContent = t("floatBall.upscaleDone", {
          count: upscaleUiState.succeeded ?? upscaleUiState.done,
        });
      }
    } else {
      upscaleLabel.textContent = t("floatBall.upscaleLabel");
    }
    const displayedUpscaleModel: MangaUpscaleModel =
      upscaleUiState !== null ? upscaleUiState.activeModel : currentUpscaleModel;
    for (const btn of upscaleButtons) {
      const active = btn.dataset.upscale === displayedUpscaleModel;
      btn.setAttribute("aria-pressed", String(active));
      btn.classList.toggle("active", active);
    }
    syncMenuButton();
  };

  const syncBallState = (busy = false): void => {
    ballBusy = busy;
    const translated = ctx.isTranslated();
    button.setAttribute("aria-pressed", String(translated));
    button.dataset.busy = busy ? "true" : "false";
    syncDockActive();
  };

  const syncFromConfig = (): void => {
    if (disposed) return;
    lastSyncedConfig = ctx.config;
    const syncedUpscaleModel = normalizeUpscaleModel(
      ctx.config.manga?.upscaleModel,
    );
    lastSyncedUpscaleModel = syncedUpscaleModel;
    currentMode = ctx.config.translationMode ?? "dual";
    currentUpscaleModel = syncedUpscaleModel;
    if (syncedUpscaleModel !== "off") {
      lastActiveUpscaleTier = syncedUpscaleModel;
    }
    alwaysSites = [...(ctx.config.alwaysTranslateSites ?? [])];
    neverSites = [...(ctx.config.neverTranslateSites ?? [])];
    host.dataset.theme = ctx.config.uiTheme ?? "system";
    syncMenuLabels();
    syncUpscaleBadge();
    syncBallState(ballBusy);
  };

  const syncConfigIfChanged = (): void => {
    if (ctx.config !== lastSyncedConfig) {
      syncFromConfig();
      return;
    }
    const nextUpscaleModel = normalizeUpscaleModel(
      ctx.config.manga?.upscaleModel,
    );
    if (nextUpscaleModel !== lastSyncedUpscaleModel) {
      lastSyncedUpscaleModel = nextUpscaleModel;
      currentUpscaleModel = nextUpscaleModel;
      if (nextUpscaleModel !== "off") {
        lastActiveUpscaleTier = nextUpscaleModel;
      }
    }
  };

  const applyMangaState = (state: EdgeDockMangaSlotState): void => {
    mangaActive = Boolean(state.active);
    mangaBusy = Boolean(state.busy);
    mangaButton.setAttribute("aria-pressed", String(mangaActive));
    mangaButton.dataset.busy = mangaBusy ? "1" : "0";
    if (state.badge) {
      mangaBadge.textContent = state.badge;
      mangaBadge.hidden = false;
    } else {
      mangaBadge.textContent = "";
      mangaBadge.hidden = true;
    }
    if (typeof state.translatedCount === "number") {
      mangaTranslatedCount = Math.max(0, Math.floor(state.translatedCount));
      syncMenuLabels();
    }
    syncUpscaleBadge();
    syncDockActive();
  };

  const unmountMangaSlot = (): void => {
    if (!mangaMounted) return;
    mangaMounted = false;
    mangaClickHandler = null;
    mangaActive = false;
    mangaBusy = false;
    upscaleUiState = null;
    slotDivider.hidden = true;
    mangaSlot.hidden = true;
    upscaleRow.hidden = true;
    translateMangaBtn.hidden = false;
    mangaButton.setAttribute("aria-pressed", "false");
    mangaButton.dataset.busy = "0";
    mangaBadge.textContent = "";
    mangaBadge.hidden = true;
    syncUpscaleBadge();
    syncMenuLabels();
    syncDockActive();
    if (!disposed) {
      clampDockIntoViewport();
    }
  };

  const mountMangaSlot = (
    options: EdgeDockMangaSlotOptions,
  ): EdgeDockMangaSlotHandle => {
    mangaMounted = true;
    mangaClickHandler = options.onClick;
    if (upscaleUiState === null && dockWindow.__byokMangaUpscaleState) {
      upscaleUiState = normalizeUpscaleUiState(
        dockWindow.__byokMangaUpscaleState,
      );
      if (upscaleUiState && upscaleUiState.activeModel !== "off") {
        lastActiveUpscaleTier = upscaleUiState.activeModel;
      }
    }
    slotDivider.hidden = false;
    mangaSlot.hidden = false;
    upscaleRow.hidden = ctx.config.manga?.enabled === false;
    translateMangaBtn.hidden = true;
    const initial = options.initialState ?? options.getState?.();
    if (initial) {
      applyMangaState(initial);
    } else {
      applyMangaState({ active: false, busy: false });
    }
    syncMenuLabels();
    syncUpscaleBadge();
    clampDockIntoViewport();

    const handle: EdgeDockMangaSlotHandle = {
      button: mangaButton,
      setState: (state) => {
        if (disposed || !mangaMounted || mangaClickHandler !== options.onClick) {
          return;
        }
        applyMangaState(state);
      },
      unmount: () => {
        if (mangaClickHandler === options.onClick) {
          unmountMangaSlot();
        }
      },
    };
    return handle;
  };

  const dockBridge: EdgeDockBridge = {
    mountMangaSlot,
    mountMangaButton: mountMangaSlot,
  };

  syncMenuLabels();
  syncUpscaleBadge();
  syncBallState(false);
  document.documentElement.append(host);

  let positionTouched = false;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  let busyTimer: ReturnType<typeof setTimeout> | undefined;
  let drag:
    | {
        pointerId: number;
        startX: number;
        startY: number;
        left: number;
        top: number;
        moved: boolean;
      }
    | undefined;
  let suppressClick = false;

  const cancelCloseTimer = (): void => {
    if (closeTimer !== undefined) {
      clearTimeout(closeTimer);
      closeTimer = undefined;
    }
  };

  const openMenu = (): void => {
    cancelCloseTimer();
    if (drag?.moved) return;
    syncConfigIfChanged();
    syncMenuLabels();
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
    menuBtn.setAttribute("aria-expanded", "true");
    positionMenu();
    syncDockActive();
  };

  const closeMenu = (): void => {
    cancelCloseTimer();
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
    menuBtn.setAttribute("aria-expanded", "false");
    syncDockActive();
  };

  const scheduleCloseMenu = (): void => {
    cancelCloseTimer();
    closeTimer = setTimeout(() => {
      closeTimer = undefined;
      if (!disposed) closeMenu();
    }, MENU_CLOSE_DELAY_MS);
  };

  const pulseBusy = (): void => {
    if (busyTimer !== undefined) clearTimeout(busyTimer);
    syncBallState(true);
    busyTimer = setTimeout(() => {
      busyTimer = undefined;
      if (!disposed) syncBallState(false);
    }, 320);
  };

  let longPressTimer: ReturnType<typeof setTimeout> | undefined;
  let lastTouchAt = 0;

  const cancelLongPress = (): void => {
    if (longPressTimer !== undefined) {
      clearTimeout(longPressTimer);
      longPressTimer = undefined;
    }
  };

  const onViewportResize = (): void => {
    if (disposed) return;
    clampDockIntoViewport();
  };

  void browser.storage.local
    .get(FLOAT_BALL_POSITION_KEY)
    .then((stored) => {
      const position = stored[FLOAT_BALL_POSITION_KEY];
      if (!disposed && !positionTouched && isPosition(position)) {
        applyPosition(position, "restore");
      }
    })
    .catch(() => undefined);

  let longPressOpenedAt = 0;

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    if (event.pointerType === "touch") {
      lastTouchAt = Date.now();
    }
    suppressClick = false;
    positionTouched = true;
    const rect = getDockRect();
    drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      left: rect.left,
      top: rect.top,
      moved: false,
    };
    button.setPointerCapture?.(event.pointerId);
    cancelLongPress();
    if (event.pointerType === "touch") {
      longPressTimer = setTimeout(() => {
        longPressTimer = undefined;
        if (!disposed && drag && !drag.moved) {
          suppressClick = true;
          longPressOpenedAt = Date.now();
          openMenu();
        }
      }, 420);
    }
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (dx * dx + dy * dy >= 64) {
      cancelLongPress();
      drag.moved = true;
      closeMenu();
    }
    if (drag.moved) {
      applyPosition({ x: drag.left + dx, y: drag.top + dy }, "drag");
    }
  };

  const onPointerUp = (event: PointerEvent): void => {
    if (event.pointerType === "touch") {
      lastTouchAt = Date.now();
    }
    if (!drag || drag.pointerId !== event.pointerId) return;
    cancelLongPress();
    const completedDrag = drag;
    drag = undefined;
    button.releasePointerCapture?.(event.pointerId);
    if (!completedDrag.moved) return;

    suppressClick = true;
    const left = completedDrag.left + event.clientX - completedDrag.startX;
    const top = completedDrag.top + event.clientY - completedDrag.startY;
    const position = applyPosition({ x: left, y: top }, "drop");
    void browser.storage.local
      .set({ [FLOAT_BALL_POSITION_KEY]: position })
      .catch(() => undefined);
  };

  const isContextInvalidated = (): boolean => {
    try {
      const rt = (
        globalThis as unknown as { chrome?: { runtime?: { id?: string } } }
      ).chrome?.runtime;
      return Boolean(rt && !rt.id);
    } catch {
      return true;
    }
  };

  const onClick = (): void => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    closeMenu();
    if (isContextInvalidated()) {
      showDockToast(t("floatBall.contextInvalidated"));
      return;
    }
    try {
      ctx.toggleTranslate();
    } finally {
      pulseBusy();
    }
  };

  const onMangaSlotClick = (): void => {
    closeMenu();
    if (isContextInvalidated()) {
      showDockToast(t("floatBall.contextInvalidated"));
      return;
    }
    mangaClickHandler?.();
  };

  const selectUpscaleTier = (nextModel: MangaUpscaleModel): void => {
    currentUpscaleModel = nextModel;
    if (nextModel !== "off") {
      lastActiveUpscaleTier = nextModel;
    }
    if (upscaleUiState !== null) {
      upscaleUiState =
        nextModel === "off"
          ? {
              activeModel: "off",
              standaloneActive: false,
              done: 0,
              succeeded: 0,
              total: 0,
              busy: false,
            }
          : {
              ...upscaleUiState,
              activeModel: nextModel,
            };
    }
    syncMenuLabels();
    syncUpscaleBadge();
    syncDockActive();
    void sendToBackground({
      type: "setConfig",
      patch: {
        manga: {
          upscaleModel: nextModel,
        } as unknown as FeatureContext["config"]["manga"],
      },
    }).catch(() => undefined);
    const modeLabel = labelForUpscaleModel(nextModel);
    const detail: MangaUpscaleSelectDetail = {
      model: nextModel,
      modeLabel,
    };
    const selectEvent = new CustomEvent<MangaUpscaleSelectDetail>(
      FLOAT_BALL_UPSCALE_SELECT_EVENT,
      {
        detail,
        cancelable: true,
      },
    );
    const notPrevented = window.dispatchEvent(selectEvent);
    if (notPrevented && !detail.handled) {
      showDockToast(t("floatBall.upscaleSwitched", { mode: modeLabel }));
    }
  };

  const onUpscaleBadgeClick = (event: MouseEvent): void => {
    event.stopPropagation();
    if (ctx.config.floatBall?.showUpscaleButton) {
      closeMenu();
      if (isContextInvalidated()) {
        showDockToast(t("floatBall.contextInvalidated"));
        return;
      }
      syncConfigIfChanged();
      const activeModel =
        upscaleUiState !== null
          ? upscaleUiState.activeModel
          : currentUpscaleModel;
      if (activeModel !== "off") {
        selectUpscaleTier("off");
      } else {
        selectUpscaleTier(lastActiveUpscaleTier);
      }
      return;
    }
    if (menu.hidden) openMenu();
    else closeMenu();
  };

  const onMenuBtnClick = (event: MouseEvent): void => {
    event.stopPropagation();
    if (menu.hidden) openMenu();
    else closeMenu();
  };

  const onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    if (Date.now() - longPressOpenedAt < 800) {
      return;
    }
    if (menu.hidden) openMenu();
    else closeMenu();
  };

  const onTouchInteraction = (): void => {
    lastTouchAt = Date.now();
  };

  const onMouseEnter = (): void => {
    if (Date.now() - lastTouchAt < 800) return;
    openMenu();
  };

  const onMouseLeave = (): void => {
    scheduleCloseMenu();
  };

  const onBallKeyDown = (event: KeyboardEvent): void => {
    if (
      event.key === "ArrowDown" ||
      event.key === "ContextMenu" ||
      (event.key === "F10" && event.shiftKey)
    ) {
      event.preventDefault();
      openMenu();
      const firstItem = menu.querySelector<HTMLButtonElement>(
        "button:not([hidden]):not(:disabled)",
      );
      firstItem?.focus();
    }
  };

  const onFocusIn = (): void => {
    cancelCloseTimer();
  };

  const onFocusOut = (event: FocusEvent): void => {
    const related = event.relatedTarget;
    if (related instanceof Node && shadow.contains(related)) return;
    scheduleCloseMenu();
  };

  const triggerMangaTranslate = (): void => {
    if (ctx.config.manga && !ctx.config.manga.enabled) {
      showDockToast(t("floatBall.mangaDisabled"));
      return;
    }
    const mangaEvent = new CustomEvent(FLOAT_BALL_TRANSLATE_MANGA_EVENT, {
      cancelable: true,
    });
    const notHandled = window.dispatchEvent(mangaEvent);
    if (notHandled) {
      if (mangaMounted && mangaClickHandler) {
        mangaClickHandler();
        return;
      }
      const mangaBtn = document
        .querySelector<HTMLElement>('[data-byok="manga-button"]')
        ?.shadowRoot?.querySelector<HTMLButtonElement>(".m-btn");
      if (mangaBtn) {
        mangaBtn.click();
        return;
      }
      showDockToast(t("floatBall.mangaDisabled"));
    }
  };

  const triggerPickImage = (): void => {
    if (ctx.config.manga && !ctx.config.manga.enabled) {
      showDockToast(t("floatBall.mangaDisabled"));
      return;
    }
    const pickEvent = new CustomEvent(FLOAT_BALL_PICK_IMAGE_EVENT, {
      cancelable: true,
    });
    const notHandled = window.dispatchEvent(pickEvent);
    if (notHandled) {
      showDockToast(t("floatBall.mangaDisabled"));
    }
  };

  const triggerExportManga = (format: "pdf" | "zip"): void => {
    if (ctx.config.manga && !ctx.config.manga.enabled) {
      showDockToast(t("floatBall.mangaDisabled"));
      return;
    }
    const exportEvent = new CustomEvent<{ format: "pdf" | "zip" }>(
      FLOAT_BALL_EXPORT_MANGA_EVENT,
      {
        detail: { format },
        cancelable: true,
      },
    );
    const notHandled = window.dispatchEvent(exportEvent);
    if (notHandled) {
      showDockToast(t("floatBall.mangaDisabled"));
    }
  };

  const onMenuClick = (event: Event): void => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement)) return;
    const action = target.dataset.action;
    syncConfigIfChanged();
    closeMenu();

    if (action === "settings") {
      if (isContextInvalidated()) {
        showDockToast(t("selection.contextInvalidated"));
        return;
      }
      void sendToBackground({ type: "openOptions" })
        .catch(() => undefined)
        .then((result) => {
          if (!result?.opened && !disposed) showDockToast(t("floatBall.settingsFailed"));
        });
      return;
    }

    if (action === "toggle-mode") {
      currentMode = currentMode === "translation" ? "dual" : "translation";
      syncMenuLabels();
      void sendToBackground({
        type: "setConfig",
        patch: { translationMode: currentMode },
      }).catch(() => undefined);
      if (!ctx.isTranslated()) ctx.toggleTranslate();
      syncBallState(false);
      return;
    }

    if (action === "retry-failed") {
      const retryCtx = ctx as FeatureContext & {
        retryAllFailed?: () => void;
      };
      if (typeof retryCtx.retryAllFailed === "function") {
        retryCtx.retryAllFailed();
      } else {
        const retryEvent = new CustomEvent("imt:page-controller-command", {
          detail: { command: "retryAllFailed" },
          cancelable: true,
        });
        const notPrevented = window.dispatchEvent(retryEvent);
        if (notPrevented) {
          try {
            void (
              browser.runtime.sendMessage as (
                message: unknown,
              ) => Promise<unknown>
            )({
              type: "pageControllerCommand",
              command: "retryAllFailed",
            }).catch(() => undefined);
          } catch {
            // ignore in detached or mocked contexts
          }
        }
      }
      pulseBusy();
      return;
    }

    if (action === "translate-manga") {
      triggerMangaTranslate();
      return;
    }

    if (action === "pick-image") {
      triggerPickImage();
      return;
    }

    if (action === "export-manga-pdf") {
      triggerExportManga("pdf");
      return;
    }

    if (action === "export-manga-zip") {
      triggerExportManga("zip");
      return;
    }

    if (action === "set-upscale") {
      const nextModel = normalizeUpscaleModel(target.dataset.upscale);
      selectUpscaleTier(nextModel);
      return;
    }

    if (action === "always-site") {
      const hostname = window.location.hostname;
      if (!hostname) return;
      const wasAlways = alwaysSites.includes(hostname);
      alwaysSites = wasAlways
        ? alwaysSites.filter((site) => site !== hostname)
        : Array.from(new Set([...alwaysSites, hostname]));
      if (!wasAlways) {
        neverSites = neverSites.filter((site) => site !== hostname);
      }
      syncMenuLabels();
      void sendToBackground({
        type: "setConfig",
        patch: {
          alwaysTranslateSites: alwaysSites,
          neverTranslateSites: neverSites,
        },
      }).catch(() => undefined);
      if (!wasAlways && !ctx.isTranslated()) ctx.toggleTranslate();
      syncBallState(false);
      return;
    }

    if (action === "never-site") {
      const hostname = window.location.hostname;
      if (!hostname) return;
      const wasNever = neverSites.includes(hostname);
      neverSites = wasNever
        ? neverSites.filter((site) => site !== hostname)
        : Array.from(new Set([...neverSites, hostname]));
      if (!wasNever) {
        alwaysSites = alwaysSites.filter((site) => site !== hostname);
      }
      syncMenuLabels();
      void sendToBackground({
        type: "setConfig",
        patch: {
          alwaysTranslateSites: alwaysSites,
          neverTranslateSites: neverSites,
        },
      }).catch(() => undefined);
      if (!wasNever && ctx.isTranslated()) ctx.toggleTranslate();
      syncBallState(false);
      return;
    }

    if (action === "hide-page") {
      markDockHiddenForCurrentPage();
      if (dockWindow.__byokEdgeDock === dockBridge) {
        delete dockWindow.__byokEdgeDock;
      }
      host.hidden = true;
      host.style.display = "none";
    }
  };

  const onDocumentPointerDown = (event: PointerEvent): void => {
    if (!event.composedPath().includes(host)) closeMenu();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && !menu.hidden) {
      const activeEl = shadow.activeElement;
      closeMenu();
      if (activeEl instanceof Node && menu.contains(activeEl)) {
        button.focus();
      }
    }
  };

  const onPointerCancel = (): void => {
    cancelLongPress();
    suppressClick = false;
    drag = undefined;
  };

  const onPageStateChanged = (event: Event): void => {
    if (disposed) return;
    if (event instanceof CustomEvent && event.detail && typeof event.detail === "object") {
      const detail = event.detail as {
        active?: unknown;
        errors?: unknown;
        state?: { errors?: unknown };
      };
      const errorsVal =
        typeof detail.errors === "number"
          ? detail.errors
          : typeof detail.state?.errors === "number"
            ? detail.state.errors
            : undefined;
      if (errorsVal !== undefined && Number.isFinite(errorsVal)) {
        reportedErrorCount = Math.max(0, Math.floor(errorsVal));
      } else if (detail.active === false) {
        reportedErrorCount = 0;
      } else if (detail.active === true) {
        reportedErrorCount = null;
      }
    }
    syncMenuLabels();
    syncBallState(false);
  };

  const onMangaExportState = (event: Event): void => {
    if (disposed) return;
    const count = (event as CustomEvent<{ count?: number } | undefined>).detail
      ?.count;
    if (typeof count === "number" && Number.isFinite(count)) {
      mangaTranslatedCount = Math.max(0, Math.floor(count));
      syncMenuLabels();
    }
  };

  const onMangaUpscaleState = (event: Event): void => {
    if (disposed) return;
    const detail = (
      event as CustomEvent<MangaUpscaleUiState | null | undefined>
    ).detail;
    upscaleUiState = normalizeUpscaleUiState(detail);
    if (upscaleUiState && upscaleUiState.activeModel !== "off") {
      lastActiveUpscaleTier = upscaleUiState.activeModel;
    }
    syncMenuLabels();
    syncUpscaleBadge();
    syncDockActive();
  };

  const runtimeOnMessage = getRuntimeOnMessage();
  const onRuntimeMessage = (
    msg: unknown,
    _sender?: unknown,
    sendResponse?: (response?: unknown) => void,
  ): void => {
    if (disposed || !msg || typeof msg !== "object") {
      return;
    }
    const msgType = (msg as { type?: unknown }).type;
    if (msgType === "pageTranslationState") {
      const errorsVal = (
        msg as { state?: { errors?: unknown } }
      ).state?.errors;
      if (typeof errorsVal === "number" && Number.isFinite(errorsVal)) {
        reportedErrorCount = Math.max(0, Math.floor(errorsVal));
        syncMenuLabels();
      }
      return;
    }
    if (msgType !== "byok_float_ball_restore_page") {
      return;
    }
    clearHiddenDockPages();
    dockWindow.__byokFloatBallHiddenOnPage = false;
    if (host.hidden || host.style.display === "none") {
      host.hidden = false;
      host.style.display = "";
      dockWindow.__byokEdgeDock = dockBridge;
      window.dispatchEvent(
        new CustomEvent<EdgeDockBridge>(FLOAT_DOCK_READY_EVENT, {
          detail: dockBridge,
        }),
      );
      clampDockIntoViewport();
    }
    sendResponse?.({ ok: true });
  };

  button.addEventListener("pointerdown", onPointerDown);
  button.addEventListener("click", onClick);
  button.addEventListener("contextmenu", onContextMenu);
  button.addEventListener("keydown", onBallKeyDown);
  mangaButton.addEventListener("click", onMangaSlotClick);
  upscaleBadge.addEventListener("click", onUpscaleBadgeClick);
  menuBtn.addEventListener("click", onMenuBtnClick);
  wrap.addEventListener("touchstart", onTouchInteraction, { passive: true });
  wrap.addEventListener("touchend", onTouchInteraction, { passive: true });
  wrap.addEventListener("mouseenter", onMouseEnter);
  wrap.addEventListener("mouseleave", onMouseLeave);
  wrap.addEventListener("focusin", onFocusIn);
  wrap.addEventListener("focusout", onFocusOut);
  menu.addEventListener("click", onMenuClick);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerCancel);
  window.addEventListener("resize", onViewportResize, { passive: true });
  window.addEventListener("orientationchange", onViewportResize, { passive: true });
  window.addEventListener("imt:page-state-changed", onPageStateChanged);
  window.addEventListener(
    FLOAT_BALL_MANGA_EXPORT_STATE_EVENT,
    onMangaExportState,
  );
  window.addEventListener(
    FLOAT_BALL_UPSCALE_STATE_EVENT,
    onMangaUpscaleState,
  );
  try {
    runtimeOnMessage?.addListener?.(onRuntimeMessage);
  } catch {
    // ignore in unit tests
  }
  document.addEventListener("pointerdown", onDocumentPointerDown);
  document.addEventListener("keydown", onKeyDown);

  dockWindow.__byokEdgeDock = dockBridge;
  window.dispatchEvent(
    new CustomEvent<EdgeDockBridge>(FLOAT_DOCK_READY_EVENT, {
      detail: dockBridge,
    }),
  );

  const dispose: FloatBallDisposer = () => {
    disposed = true;
    upscaleUiState = null;
    cancelCloseTimer();
    cancelLongPress();
    if (busyTimer !== undefined) clearTimeout(busyTimer);
    unmountMangaSlot();
    if (dockWindow.__byokEdgeDock === dockBridge) {
      delete dockWindow.__byokEdgeDock;
    }
    button.removeEventListener("pointerdown", onPointerDown);
    button.removeEventListener("click", onClick);
    button.removeEventListener("contextmenu", onContextMenu);
    button.removeEventListener("keydown", onBallKeyDown);
    mangaButton.removeEventListener("click", onMangaSlotClick);
    upscaleBadge.removeEventListener("click", onUpscaleBadgeClick);
    menuBtn.removeEventListener("click", onMenuBtnClick);
    wrap.removeEventListener("touchstart", onTouchInteraction);
    wrap.removeEventListener("touchend", onTouchInteraction);
    wrap.removeEventListener("mouseenter", onMouseEnter);
    wrap.removeEventListener("mouseleave", onMouseLeave);
    wrap.removeEventListener("focusin", onFocusIn);
    wrap.removeEventListener("focusout", onFocusOut);
    menu.removeEventListener("click", onMenuClick);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerCancel);
    window.removeEventListener("resize", onViewportResize);
    window.removeEventListener("orientationchange", onViewportResize);
    window.removeEventListener("imt:page-state-changed", onPageStateChanged);
    window.removeEventListener(
      FLOAT_BALL_MANGA_EXPORT_STATE_EVENT,
      onMangaExportState,
    );
    window.removeEventListener(
      FLOAT_BALL_UPSCALE_STATE_EVENT,
      onMangaUpscaleState,
    );
    try {
      runtimeOnMessage?.removeListener?.(onRuntimeMessage);
    } catch {
      // ignore
    }
    document.removeEventListener("pointerdown", onDocumentPointerDown);
    document.removeEventListener("keydown", onKeyDown);
    host.remove();
  };
  dispose.refresh = syncFromConfig;
  return dispose;
}
