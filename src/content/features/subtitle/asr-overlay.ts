/**
 * Universal HTML5 Video Whisper ASR Overlay & Subtitle Utilities.
 * - Detects playable <video> elements on any site (YouTube, Bilibili, Udemy, Twitch, Vimeo, etc.)
 * - Embeds natively into recognized player bottom control bars (zero video obstruction, follows fullscreen & autohide)
 * - Falls back to a compact bottom-right auto-hiding pill on generic HTML5 videos (hidden unless pointer moves over player)
 * - Hides completely when Whisper ASR is not configured and no native subtitle session is active
 * - Builds Shadow DOM via DOM APIs (TrustedHTML-safe on YouTube and strict CSP pages)
 * - Invokes `byok-asr-req` background port -> Native Host -> Whisper ASR -> feeds bilingual cues into SubtitleEngine
 * - Clicking toggles bilingual subtitles when active; Shift+Click forces fresh re-transcription
 */

import "./byok-video.js";
import {
  DEFAULT_SUBTITLE_MAX_WIDTH,
  DEFAULT_SUBTITLE_VERTICAL_MARGIN,
  SUBTITLE_FONT_SIZE_MAX as FONT_SIZE_MAX,
  SUBTITLE_FONT_SIZE_MIN as FONT_SIZE_MIN,
  SUBTITLE_MAX_WIDTH_MAX as MAX_WIDTH_MAX,
  SUBTITLE_MAX_WIDTH_MIN as MAX_WIDTH_MIN,
  SUBTITLE_VERTICAL_MARGIN_MAX as VERTICAL_MARGIN_MAX,
  SUBTITLE_VERTICAL_MARGIN_MIN as VERTICAL_MARGIN_MIN,
  type SubtitleConfig,
  type SubtitleCue,
  type SubtitleDisplayMode,
} from "../../../shared/subtitle-types";
import { t } from "../../i18n-content";
import { getCuratedVideoSiteMount } from "./adapters";
import { isDescendantThroughShadow } from "./renderer";

interface ByokVideoApi {
  isPlayableVideoElement(video: HTMLVideoElement): boolean;
  extractVideoMediaInfo(video: HTMLVideoElement): {
    mediaUrl?: string;
    referer?: string;
    userAgent?: string;
  };
}

function getByokVideo(): ByokVideoApi | undefined {
  return (globalThis as unknown as { BYOKVideo?: ByokVideoApi }).BYOKVideo;
}

const COMMON_PLAYER_CONTAINER_SELECTOR = [
  ".plyr--video",
  ".plyr",
  ".video-js",
  "video-js",
  ".jw-wrapper",
  "#movie_player",
  ".html5-video-player",
  ".bpx-player-video-area",
  "#bilibili-player",
  "#player",
  "#html5video",
  ".video-player__container",
  "#vilos",
  ".video-player",
  "#video_player",
  ".fp-player",
].join(", ");

const FLOATING_AUTO_HIDE_MS = 2500;
const MENU_CLOSE_DELAY_MS = 450;
const LONG_PRESS_MS = 450;
const LONG_PRESS_MOVE_TOLERANCE_PX = 10;
const FONT_SIZE_STEP = 2;
const DEFAULT_MENU_FONT_SIZE = 24;
const MAX_WIDTH_STEP = 5;
const VERTICAL_MARGIN_STEP = 2;

function clampFontSize(size: number): number {
  if (!Number.isFinite(size)) return DEFAULT_MENU_FONT_SIZE;
  return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(size)));
}

function clampMaxWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_SUBTITLE_MAX_WIDTH;
  return Math.min(MAX_WIDTH_MAX, Math.max(MAX_WIDTH_MIN, Math.round(width)));
}

function clampVerticalMargin(margin: number): number {
  if (!Number.isFinite(margin)) return DEFAULT_SUBTITLE_VERTICAL_MARGIN;
  return Math.min(
    VERTICAL_MARGIN_MAX,
    Math.max(VERTICAL_MARGIN_MIN, Math.round(margin)),
  );
}

type ControlBarTheme =
  | "youtube"
  | "bilibili"
  | "twitter"
  | "vjs"
  | "twitch"
  | "vimeo"
  | "plyr"
  | "jw";

interface ControlBarMount {
  container: HTMLElement;
  insertBefore: Element | null;
  preferPrepend: boolean;
  theme: ControlBarTheme;
}

interface ControlBarRule {
  theme: ControlBarTheme;
  rootSelector: string;
  barSelectors: readonly string[];
  insertBeforeSelectors?: readonly string[];
  /** Optional hostname guard so generic container selectors never match unrelated sites. */
  hostPattern?: RegExp;
  /** When true, anchor directly in the parent of the matched insertBefore element (handles nested YouTube control groups). */
  useInsertBeforeParent?: boolean;
  preferPrepend?: boolean;
}

const PLAYER_CONTROL_BAR_RULES: readonly ControlBarRule[] = [
  {
    theme: "youtube",
    rootSelector: "#movie_player, .html5-video-player",
    barSelectors: [".ytp-right-controls-left", ".ytp-right-controls"],
    insertBeforeSelectors: [".ytp-subtitles-button", ".ytp-settings-button"],
    useInsertBeforeParent: true,
    preferPrepend: true,
  },
  {
    theme: "bilibili",
    rootSelector:
      "#bilibili-player, .bpx-player-container, .bpx-player-video-area, .bilibili-player",
    barSelectors: [
      ".bpx-player-control-bottom-right",
      ".bilibili-player-video-control-bottom-right",
    ],
    insertBeforeSelectors: [
      ".bpx-player-ctrl-subtitle",
      ".bpx-player-ctrl-quality",
    ],
    preferPrepend: true,
  },
  {
    theme: "twitter",
    hostPattern: /(?:^|\.)(?:x|twitter)\.com$/i,
    rootSelector:
      '[data-testid="videoPlayer"], [data-testid="videoComponent"], div:has(> video)',
    barSelectors: [
      '[class*="group/controls"] div:has(> button svg[data-icon="icon-settings"])',
      '[class*="group/controls"] div:has(> button svg[data-icon="icon-expand"])',
      '[class*="group/controls"] div:has(> button svg[data-icon="icon-collapse"])',
    ],
    insertBeforeSelectors: [
      'button:has(svg[data-icon*="caption" i])',
      'button:has(svg[data-icon*="subtitle" i])',
      'button:has(svg[data-icon="icon-settings"])',
      'button:has(svg[data-icon="icon-expand"])',
      'button:has(svg[data-icon="icon-collapse"])',
    ],
    preferPrepend: false,
  },
  {
    theme: "vjs",
    rootSelector: ".video-js, video-js",
    barSelectors: [".vjs-control-bar"],
    insertBeforeSelectors: [
      ".vjs-subs-caps-button",
      ".vjs-captions-button",
      ".vjs-fullscreen-control",
    ],
    preferPrepend: false,
  },
  {
    theme: "twitch",
    rootSelector:
      '.video-player__container, .video-player, [data-a-target="video-player"]',
    barSelectors: [".player-controls__right-control-group"],
    preferPrepend: true,
  },
  {
    theme: "vimeo",
    rootSelector: ".vp-player-layout, .player, #player, [data-player]",
    barSelectors: [
      '[class*="ControlBarButtonsAndMenus_module_wrapper"]',
      '[class*="ControlBarButtonsAndMenus_module_collapsibleContent"]',
      '[class*="PlayBar_module_rightControls"]',
      '[class*="ControlBar_module_right"]',
      ".vp-controls .vp-controls-wrapper",
      ".vp-controls",
    ],
    insertBeforeSelectors: [
      'button[aria-label*="CC" i]',
      'button[aria-label*="Caption" i]',
      'button[aria-label*="Subtitle" i]',
      '[data-testid="cc-button"]',
    ],
    preferPrepend: true,
  },
  {
    theme: "plyr",
    rootSelector: ".plyr--video, .plyr",
    barSelectors: [".plyr__controls"],
    insertBeforeSelectors: [
      '[data-plyr="captions"]',
      '[data-plyr="settings"]',
      '[data-plyr="fullscreen"]',
    ],
    preferPrepend: false,
  },
  {
    theme: "jw",
    rootSelector: ".jw-wrapper, .jwplayer",
    barSelectors: [".jw-controlbar .jw-button-container"],
    insertBeforeSelectors: [
      ".jw-icon-cc",
      ".jw-icon-settings",
      ".jw-icon-fullscreen",
    ],
    preferPrepend: false,
  },
];

const ALL_CONTROL_BAR_SELECTOR = PLAYER_CONTROL_BAR_RULES.flatMap(
  (rule) => rule.barSelectors,
).join(", ");

function getFullscreenElement(): Element | null {
  return (
    document.fullscreenElement ??
    (document as Document & { webkitFullscreenElement?: Element | null })
      .webkitFullscreenElement ??
    null
  );
}

/** Show a brief warm terracotta-accented status toast for subtitle actions. */
export function showSubtitleNotice(msg: string, isErr = false): void {
  document.querySelector('[data-byok="asr-toast"]')?.remove();
  const isLight = Boolean(
    window.matchMedia?.("(prefers-color-scheme: light)")?.matches,
  );
  const el = document.createElement("div");
  el.dataset.byok = "asr-toast";
  el.textContent = msg;
  const background = isErr
    ? "rgba(166, 46, 38, 0.95)"
    : isLight
      ? "rgba(250, 245, 238, 0.96)"
      : "rgba(30, 26, 23, 0.94)";
  const color = isErr ? "#fffaf6" : isLight ? "#241e1a" : "#faf4ee";
  const border = isErr
    ? "1px solid rgba(255, 224, 214, 0.35)"
    : isLight
      ? "1px solid rgba(181, 73, 53, 0.32)"
      : "1px solid rgba(212, 132, 106, 0.42)";
  el.style.cssText = [
    "position:fixed",
    "bottom:28px",
    "left:50%",
    "transform:translateX(-50%)",
    "z-index:2147483647",
    "max-width:440px",
    "padding:9px 16px",
    "border-radius:10px",
    `border:${border}`,
    "font:500 13px/1.45 system-ui,'PingFang SC',sans-serif",
    `color:${color}`,
    `background:${background}`,
    "backdrop-filter:blur(8px)",
    "box-shadow:0 8px 24px rgba(20,12,8,0.28)",
    "pointer-events:none",
  ].join(";");
  const fsEl = getFullscreenElement();
  const mountRoot =
    fsEl instanceof HTMLElement ? fsEl : document.documentElement;
  mountRoot.append(el);
  window.setTimeout(() => el.remove(), 3400);
}

function isValidMountContainer(
  candidate: Element | null,
  video: HTMLVideoElement,
): candidate is HTMLElement {
  return (
    candidate instanceof HTMLElement &&
    candidate !== video &&
    candidate.nodeName !== "VIDEO"
  );
}

function resolveControlBarMount(
  video: HTMLVideoElement,
): ControlBarMount | null {
  const fullscreen = getFullscreenElement();
  const fullscreenCoversVideo =
    fullscreen instanceof HTMLElement &&
    isDescendantThroughShadow(fullscreen, video);

  const hostname = window.location.hostname;
  for (const rule of PLAYER_CONTROL_BAR_RULES) {
    if (rule.hostPattern && !rule.hostPattern.test(hostname)) {
      continue;
    }
    let root: Element | null;
    try {
      root = video.closest(rule.rootSelector);
    } catch {
      continue;
    }
    if (!root) continue;

    // On YouTube Shorts or mini-players without a standard bottom control bar, skip.
    let bar: HTMLElement | null = null;
    for (const barSelector of rule.barSelectors) {
      try {
        const candidate = root.querySelector<HTMLElement>(barSelector);
        if (isValidMountContainer(candidate, video)) {
          bar = candidate;
          break;
        }
      } catch {
        // Ignore selector errors.
      }
    }
    if (!bar) continue;

    let container: HTMLElement = bar;
    let insertBefore: Element | null = null;

    if (rule.insertBeforeSelectors) {
      for (const anchorSelector of rule.insertBeforeSelectors) {
        try {
          const anchor: Element | null =
            bar.querySelector(anchorSelector) ??
            (rule.useInsertBeforeParent
              ? root.querySelector(anchorSelector)
              : null);
          if (!anchor) continue;
          if (
            rule.useInsertBeforeParent &&
            anchor.parentElement instanceof HTMLElement &&
            isValidMountContainer(anchor.parentElement, video) &&
            (anchor.parentElement === bar ||
              Boolean(anchor.closest(".ytp-right-controls")))
          ) {
            container = anchor.parentElement;
            insertBefore = anchor;
            break;
          }
          if (anchor.parentElement === bar) {
            insertBefore = anchor;
            break;
          }
          if (bar.contains(anchor)) {
            let directChild: Element | null = anchor;
            while (directChild && directChild.parentElement !== bar) {
              directChild = directChild.parentElement;
            }
            if (directChild && directChild.parentElement === bar) {
              insertBefore = directChild;
              break;
            }
          }
        } catch {
          // Ignore selector errors.
        }
      }
    }

    if (
      fullscreenCoversVideo &&
      fullscreen &&
      !isDescendantThroughShadow(fullscreen, container)
    ) {
      return null;
    }

    return {
      container,
      insertBefore,
      preferPrepend: Boolean(rule.preferPrepend),
      theme: rule.theme,
    };
  }
  return null;
}

function resolveFloatingMountContainer(
  video: HTMLVideoElement,
): HTMLElement | null {
  const fullscreen = getFullscreenElement();
  if (
    isValidMountContainer(fullscreen, video) &&
    isDescendantThroughShadow(fullscreen, video)
  ) {
    return fullscreen;
  }

  const curated = getCuratedVideoSiteMount(window.location.hostname);
  if (curated?.containerSelector) {
    try {
      const matched = video.closest(curated.containerSelector);
      if (isValidMountContainer(matched, video)) return matched;
    } catch {
      // Ignore invalid selector and fall back.
    }
  }

  try {
    const common = video.closest(COMMON_PLAYER_CONTAINER_SELECTOR);
    if (isValidMountContainer(common, video)) return common;
  } catch {
    // Ignore selector errors.
  }

  return isValidMountContainer(video.parentElement, video)
    ? video.parentElement
    : null;
}

interface SavedPositionState {
  count: number;
  originalInlinePosition: string;
}

const modifiedContainerPositions = new WeakMap<
  HTMLElement,
  SavedPositionState
>();

function acquirePositionedContainer(container: HTMLElement): boolean {
  const existing = modifiedContainerPositions.get(container);
  if (existing) {
    existing.count += 1;
    return true;
  }
  try {
    if (window.getComputedStyle(container).position === "static") {
      const originalInlinePosition = container.style.position;
      container.style.position = "relative";
      modifiedContainerPositions.set(container, {
        count: 1,
        originalInlinePosition,
      });
      return true;
    }
  } catch {
    // Ignore detached or restricted element styles.
  }
  return false;
}

function releasePositionedContainer(container: HTMLElement | undefined): void {
  if (!container) return;
  const saved = modifiedContainerPositions.get(container);
  if (!saved) return;
  saved.count -= 1;
  if (saved.count <= 0) {
    modifiedContainerPositions.delete(container);
    try {
      container.style.position = saved.originalInlinePosition;
    } catch {
      // Ignore detached or restricted element styles.
    }
  }
}

export interface AsrOverlayOptions {
  enabled: boolean;
  /** Whether Whisper ASR API credentials are configured; defaults to true when omitted. */
  hasAsrConfigured?: boolean;
  onTrackReady(media: HTMLMediaElement, cues: SubtitleCue[]): void;
  onToggleVisibility?: (media: HTMLMediaElement, visible: boolean) => boolean;
  hasNativeSession?: (media: HTMLMediaElement) => boolean;
  isSessionVisible?: (media: HTMLMediaElement) => boolean;
  /** Whether this video currently exposes native captions that can be activated without Whisper ASR. */
  canActivateNativeSubtitles?: (media: HTMLMediaElement) => boolean;
  /** Attempt to capture/activate existing native CC tracks before falling back to Whisper ASR. */
  tryActivateNativeSubtitles?: (
    media: HTMLMediaElement,
  ) => Promise<boolean> | boolean;
  getCurrentCues?: (
    media: HTMLMediaElement,
  ) => readonly (SubtitleCue & { translation?: string })[];
  getSubtitleStyle?: () => Pick<SubtitleConfig, "mode" | "fontSize" | "autoScaleFont"> & {
    maxWidth?: number;
    verticalMargin?: number;
    position?: SubtitleConfig["position"];
  };
  onStylePatch?: (
    patch: Partial<
      Pick<
        SubtitleConfig,
        "mode" | "fontSize" | "maxWidth" | "verticalMargin" | "offsetY"
      >
    >,
  ) => void;
  onExportSrt?: (media: HTMLMediaElement) => boolean;
}

export type AsrOverlayDisposer = (() => void) & {
  syncVideo?: (media: HTMLMediaElement) => void;
  syncAll?: () => void;
  setHasAsrConfigured?: (configured: boolean) => void;
};

interface ShadowMenuRefs {
  menu: HTMLDivElement;
  modeHeadingEl: HTMLDivElement;
  modeButtons: Record<SubtitleDisplayMode, HTMLButtonElement>;
  fontLabelEl: HTMLSpanElement;
  fontDecBtn: HTMLButtonElement;
  fontValueEl: HTMLSpanElement;
  fontIncBtn: HTMLButtonElement;
  widthLabelEl: HTMLSpanElement;
  widthDecBtn: HTMLButtonElement;
  widthValueEl: HTMLSpanElement;
  widthIncBtn: HTMLButtonElement;
  marginRow: HTMLDivElement;
  marginLabelEl: HTMLSpanElement;
  marginDecBtn: HTMLButtonElement;
  marginValueEl: HTMLSpanElement;
  marginIncBtn: HTMLButtonElement;
  toggleActionBtn: HTMLButtonElement;
  exportSrtBtn: HTMLButtonElement;
  forceAsrBtn: HTMLButtonElement;
}

interface MountedAsrState {
  host: HTMLDivElement;
  menuPortal: HTMLDivElement;
  btn: HTMLButtonElement;
  labelEl: HTMLSpanElement;
  menuRefs: ShadowMenuRefs;
  menuOpen: boolean;
  menuOpenSource: "hover" | "explicit" | null;
  localMode: SubtitleDisplayMode;
  localFontSize: number;
  localMaxWidth: number;
  localVerticalMargin: number;
  baseCues: SubtitleCue[];
  status: "idle" | "busy" | "active" | "hidden";
  mediaKey: string;
  dockMode: "control-bar" | "floating";
  positionedContainer?: HTMLElement;
  hoverContainer?: HTMLElement;
  cleanupHover?: () => void;
  onMenuClosed?: () => void;
  closeMenu(): void;
  activePort?: { disconnect(): void };
  cleanupListeners(): void;
}

function normalizePageUrlForSourceKey(href: string): string {
  try {
    const parsed = new URL(href);
    parsed.hash = "";
    parsed.searchParams.delete("t");
    return parsed.toString();
  } catch {
    return href.split("#")[0] ?? href;
  }
}

function getVideoSourceKey(video: HTMLVideoElement): string {
  return `${normalizePageUrlForSourceKey(window.location.href)}\u0000${video.currentSrc || video.getAttribute("src") || video.src || ""}`;
}

function isYouTubeInlinePreviewVideo(video: HTMLVideoElement): boolean {
  try {
    return Boolean(video.closest("#inline-preview-player"));
  } catch {
    return false;
  }
}

function isTwitterSilentGifVideo(video: HTMLVideoElement): boolean {
  const src =
    video.currentSrc || video.getAttribute("src") || video.src || "";
  return /\/tweet_video\//i.test(src);
}

function isDecorativeLoopVideo(video: HTMLVideoElement): boolean {
  return (
    Boolean(video.loop && video.muted && !video.controls) ||
    isYouTubeInlinePreviewVideo(video) ||
    isTwitterSilentGifVideo(video)
  );
}

function nodeContainsVideo(node: Node): boolean {
  if (node.nodeName === "VIDEO") return true;
  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as Element;
    return (
      el.childElementCount > 0 && el.getElementsByTagName("video").length > 0
    );
  }
  return false;
}

function nodeContainsControlBar(node: Node): boolean {
  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  const el = node as Element;
  try {
    if (el.matches(ALL_CONTROL_BAR_SELECTOR)) return true;
    return el.childElementCount > 0 && Boolean(el.querySelector(ALL_CONTROL_BAR_SELECTOR));
  } catch {
    return false;
  }
}

const SHADOW_STYLES = `
:host {
  all: initial;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: system-ui, "PingFang SC", -apple-system, sans-serif;
}

.asr-pill {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: #ffffff;
  font: 600 12px/1.2 system-ui, "PingFang SC", sans-serif;
  letter-spacing: 0.01em;
  cursor: pointer;
  user-select: none;
  outline: none;
  box-sizing: border-box;
  transition: opacity 150ms ease, transform 120ms ease, background 150ms ease, border-color 150ms ease;
}

.asr-icon {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  display: block;
}

.asr-spinner {
  display: none;
  width: 14px;
  height: 14px;
  border-radius: 999px;
  border: 2px solid currentColor;
  border-top-color: transparent;
  flex-shrink: 0;
  animation: byok-asr-spin 0.8s linear infinite;
}

.asr-pill[data-busy="1"] .asr-icon {
  display: none;
}

.asr-pill[data-busy="1"] .asr-spinner {
  display: block;
}

@keyframes byok-asr-spin {
  to {
    transform: rotate(360deg);
  }
}

/* Native player bottom control bar mode (zero video obstruction) */
:host([data-dock="control-bar"]) {
  width: 100%;
  height: 100%;
}

:host([data-dock="control-bar"]) .asr-pill {
  width: 100%;
  height: 100%;
  min-width: 34px;
  min-height: 28px;
  padding: 0 6px;
  border-radius: 6px;
  color: rgba(255, 255, 255, 0.92);
  background: transparent;
  opacity: 0.9;
}

:host([data-dock="control-bar"]) .asr-label {
  display: none;
}

:host([data-dock="control-bar"]) .asr-icon {
  width: 22px;
  height: 22px;
}

:host([data-dock="control-bar"][data-player-theme="bilibili"]) .asr-icon,
:host([data-dock="control-bar"][data-player-theme="twitter"]) .asr-icon,
:host([data-dock="control-bar"][data-player-theme="vjs"]) .asr-icon,
:host([data-dock="control-bar"][data-player-theme="vimeo"]) .asr-icon,
:host([data-dock="control-bar"][data-player-theme="plyr"]) .asr-icon {
  width: 18px;
  height: 18px;
}

:host([data-dock="control-bar"][data-player-theme="twitter"]) .asr-pill {
  width: 36px;
  height: 36px;
  min-width: 36px;
  min-height: 36px;
  padding: 0;
  border-radius: 9999px;
  color: #ffffff;
  opacity: 1;
}

:host([data-dock="control-bar"][data-player-theme="twitter"]) .asr-icon {
  transition: transform 200ms ease;
}

:host([data-dock="control-bar"][data-player-theme="twitter"]) .asr-pill:hover,
:host([data-dock="control-bar"][data-player-theme="twitter"]) .asr-pill:focus-visible {
  background: rgba(255, 255, 255, 0.1);
}

:host([data-dock="control-bar"][data-player-theme="twitter"]) .asr-pill:hover .asr-icon {
  transform: scale(1.1);
}

:host([data-dock="control-bar"][data-player-theme="twitter"]) .asr-pill:active {
  background: rgba(255, 255, 255, 0.15);
  transform: none;
}

:host([data-dock="control-bar"][data-player-theme="twitter"]) .asr-pill[data-state="active"]::after {
  bottom: 5px;
  width: 12px;
  height: 2px;
}

:host([data-dock="control-bar"][data-player-theme="vimeo"]) .asr-pill {
  min-width: 28px;
  min-height: 24px;
  padding: 0 4px;
}

:host([data-dock="control-bar"]) .asr-pill:hover,
:host([data-dock="control-bar"]) .asr-pill:focus-visible {
  opacity: 1;
  background: rgba(255, 255, 255, 0.12);
}

:host([data-dock="control-bar"]) .asr-pill:active {
  transform: scale(0.94);
}

:host([data-dock="control-bar"]) .asr-pill[data-state="active"] {
  opacity: 1;
  color: #ffffff;
}

:host([data-dock="control-bar"]) .asr-pill[data-state="active"]::after {
  content: "";
  position: absolute;
  left: 50%;
  bottom: 4px;
  transform: translateX(-50%);
  width: 18px;
  height: 2.5px;
  border-radius: 2px;
  background: #e06b50;
}

:host([data-dock="control-bar"]) .asr-pill[data-state="hidden"] {
  opacity: 0.56;
}

:host([data-dock="control-bar"]) .asr-pill[data-state="hidden"]:hover {
  opacity: 0.92;
}

:host([data-dock="control-bar"]) .asr-pill:disabled {
  cursor: wait;
  opacity: 1;
}

/* Generic HTML5 video fallback: compact bottom-right pill, auto-hidden until pointer interacts */
:host([data-dock="floating"]) .asr-pill {
  padding: 4px 10px;
  border: 1px solid rgba(212, 132, 106, 0.45);
  border-radius: 999px;
  color: #faf4ee;
  background: rgba(30, 26, 23, 0.84);
  backdrop-filter: blur(8px);
  box-shadow: 0 4px 14px rgba(18, 12, 8, 0.34);
  opacity: 0;
  pointer-events: none;
  transform: translateY(4px);
}

:host([data-dock="floating"]) .asr-icon {
  width: 15px;
  height: 15px;
}

:host([data-dock="floating"][data-revealed="1"]) .asr-pill,
:host([data-dock="floating"]) .asr-pill[data-busy="1"],
:host([data-dock="floating"]) .asr-pill:focus-visible {
  opacity: 0.92;
  pointer-events: auto;
  transform: translateY(0);
}

:host([data-dock="floating"][data-revealed="1"]) .asr-pill:hover {
  opacity: 1;
  border-color: rgba(212, 132, 106, 0.82);
}

:host([data-dock="floating"]) .asr-pill[data-state="active"] {
  background: linear-gradient(135deg, rgba(181, 73, 53, 0.94), rgba(212, 132, 106, 0.9));
  border-color: rgba(255, 239, 230, 0.38);
  color: #fffaf6;
}

:host([data-dock="floating"]) .asr-pill[data-state="hidden"] {
  background: rgba(30, 26, 23, 0.72);
  border-style: dashed;
  border-color: rgba(212, 132, 106, 0.62);
  color: #e6d8cc;
}

:host([data-dock="floating"]) .asr-pill:active {
  transform: scale(0.96);
}

:host([data-dock="floating"]) .asr-pill:disabled {
  cursor: wait;
  opacity: 0.95;
}

@media (prefers-color-scheme: light) {
  :host([data-dock="floating"]) .asr-pill[data-state="idle"] {
    background: rgba(250, 246, 240, 0.9);
    color: #241e1a;
    border-color: rgba(181, 73, 53, 0.38);
    box-shadow: 0 4px 14px rgba(42, 26, 18, 0.18);
  }
}
`;

const MENU_PORTAL_STYLES = `
:host {
  all: initial;
  font-family: system-ui, "PingFang SC", -apple-system, sans-serif;
}

/* Quick-control popover menu (Warm Charcoal + Terracotta accent) */
.asr-menu {
  position: fixed;
  left: 0;
  top: 0;
  z-index: 2147483647;
  min-width: 228px;
  width: max-content;
  max-width: 280px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: 10px;
  border: 1px solid rgba(255, 244, 236, 0.14);
  background: rgba(24, 21, 19, 0.96);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
  color: #f7efe8;
  font: 500 12px/1.35 system-ui, "PingFang SC", -apple-system, sans-serif;
  text-align: left;
  cursor: default;
  user-select: none;
  pointer-events: auto;
}

.asr-menu[hidden] {
  display: none;
}

/* Transparent hover bridge between icon button and portal popover (matches 6px gap + 2px seam) */
.asr-menu::after {
  content: "";
  position: absolute;
  left: -12px;
  right: -12px;
  top: 100%;
  height: 8px;
  background: transparent;
  pointer-events: auto;
}

.asr-menu[data-placement="below"]::after {
  top: auto;
  bottom: 100%;
}

.asr-menu-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.asr-menu-heading {
  font-size: 11px;
  font-weight: 500;
  color: rgba(247, 239, 232, 0.62);
  letter-spacing: 0.02em;
}

.asr-mode-group {
  display: grid;
  grid-template-columns: repeat(3, minmax(max-content, 1fr));
  gap: 4px;
  padding: 2px;
  border-radius: 7px;
  background: rgba(255, 244, 236, 0.06);
  border: 1px solid rgba(255, 244, 236, 0.08);
}

.asr-mode-btn {
  margin: 0;
  padding: 5px 6px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: rgba(247, 239, 232, 0.78);
  font: 500 11.5px/1.2 system-ui, "PingFang SC", -apple-system, sans-serif;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  outline: none;
  transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
}

.asr-mode-btn:hover {
  color: #fffaf6;
  background: rgba(255, 244, 236, 0.08);
}

.asr-mode-btn[data-active="1"] {
  background: rgba(212, 132, 106, 0.24);
  border-color: #c96146;
  color: #fff6ef;
  font-weight: 600;
}

.asr-mode-btn:focus-visible,
.asr-font-btn:focus-visible,
.asr-action-btn:focus-visible {
  outline: 1.5px solid #d4846a;
  outline-offset: 1px;
}

.asr-font-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.asr-font-row[hidden] {
  display: none;
}

.asr-menu-label {
  font-size: 12px;
  color: rgba(247, 239, 232, 0.84);
}

.asr-font-controls {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.asr-font-btn {
  width: 24px;
  height: 22px;
  margin: 0;
  padding: 0;
  border-radius: 6px;
  border: 1px solid rgba(255, 244, 236, 0.14);
  background: rgba(255, 244, 236, 0.06);
  color: #f7efe8;
  font: 600 13px/1 system-ui, -apple-system, sans-serif;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  outline: none;
  transition: background 120ms ease, border-color 120ms ease, opacity 120ms ease;
}

.asr-font-btn:hover:not(:disabled) {
  background: rgba(212, 132, 106, 0.22);
  border-color: rgba(212, 132, 106, 0.65);
}

.asr-font-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.asr-font-value {
  min-width: 36px;
  text-align: center;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: #fffaf6;
}

.asr-menu-divider {
  height: 1px;
  background: rgba(255, 244, 236, 0.1);
  margin: 0 -2px;
}

.asr-menu-actions {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.asr-action-btn {
  width: 100%;
  margin: 0;
  padding: 6px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #f7efe8;
  font: 500 12px/1.3 system-ui, "PingFang SC", -apple-system, sans-serif;
  text-align: left;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  cursor: pointer;
  outline: none;
  transition: background 120ms ease, color 120ms ease, opacity 120ms ease;
}

.asr-action-btn[hidden] {
  display: none;
}

.asr-action-btn:hover:not(:disabled) {
  background: rgba(212, 132, 106, 0.18);
  color: #fffaf6;
}

.asr-action-btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}
`;

function createSubtitleIconSvg(): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "asr-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");

  // Rounded caption frame
  const rect = document.createElementNS(NS, "rect");
  rect.setAttribute("x", "2.5");
  rect.setAttribute("y", "4.5");
  rect.setAttribute("width", "19");
  rect.setAttribute("height", "15");
  rect.setAttribute("rx", "2.6");
  rect.setAttribute("stroke", "currentColor");
  rect.setAttribute("stroke-width", "1.7");
  svg.append(rect);

  // Bilingual caption bars (source + translation lines)
  const line1 = document.createElementNS(NS, "path");
  line1.setAttribute("d", "M6.5 11.2h6.5M14.8 11.2h2.7M6.5 14.8h3.8M12 14.8h5.5");
  line1.setAttribute("stroke", "currentColor");
  line1.setAttribute("stroke-width", "1.65");
  line1.setAttribute("stroke-linecap", "round");
  svg.append(line1);

  // Small AI sparkle dot at top-right inside frame
  const spark = document.createElementNS(NS, "path");
  spark.setAttribute(
    "d",
    "M17.2 7.1l.45 1.15 1.15.45-1.15.45-.45 1.15-.45-1.15-1.15-.45 1.15-.45.45-1.15Z",
  );
  spark.setAttribute("fill", "currentColor");
  svg.append(spark);

  return svg;
}

function buildShadowUi(
  host: HTMLDivElement,
  menuPortal: HTMLDivElement,
): {
  btn: HTMLButtonElement;
  labelEl: HTMLSpanElement;
  menuRefs: ShadowMenuRefs;
} {
  const shadow = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = SHADOW_STYLES;

  const btn = document.createElement("button");
  btn.className = "asr-pill";
  btn.type = "button";
  btn.dataset.state = "idle";
  btn.setAttribute("aria-haspopup", "menu");
  btn.setAttribute("aria-expanded", "false");

  const icon = createSubtitleIconSvg();
  const spinner = document.createElement("span");
  spinner.className = "asr-spinner";
  spinner.setAttribute("aria-hidden", "true");

  const labelEl = document.createElement("span");
  labelEl.className = "asr-label";
  labelEl.textContent = "AI 字幕";

  btn.append(icon, spinner, labelEl);
  shadow.append(style, btn);

  const portalShadow = menuPortal.attachShadow({ mode: "open" });
  const portalStyle = document.createElement("style");
  portalStyle.textContent = MENU_PORTAL_STYLES;

  const menu = document.createElement("div");
  menu.className = "asr-menu";
  menu.setAttribute("role", "menu");
  menu.hidden = true;
  menu.dataset.open = "0";

  // Section 1: Display mode segmented row
  const modeSection = document.createElement("div");
  modeSection.className = "asr-menu-section";

  const modeHeadingEl = document.createElement("div");
  modeHeadingEl.className = "asr-menu-heading";
  modeHeadingEl.textContent = t("subtitle.menuMode");

  const modeGroup = document.createElement("div");
  modeGroup.className = "asr-mode-group";
  modeGroup.setAttribute("role", "group");

  const createModeButton = (
    mode: SubtitleDisplayMode,
    text: string,
  ): HTMLButtonElement => {
    const modeBtn = document.createElement("button");
    modeBtn.className = "asr-mode-btn";
    modeBtn.type = "button";
    modeBtn.dataset.mode = mode;
    modeBtn.dataset.active = mode === "dual" ? "1" : "0";
    modeBtn.setAttribute("aria-pressed", mode === "dual" ? "true" : "false");
    modeBtn.textContent = text;
    return modeBtn;
  };

  const modeButtons: Record<SubtitleDisplayMode, HTMLButtonElement> = {
    dual: createModeButton("dual", t("subtitle.menuDual")),
    "translation-only": createModeButton(
      "translation-only",
      t("subtitle.menuTranslationOnly"),
    ),
    "source-only": createModeButton("source-only", t("subtitle.menuSourceOnly")),
  };
  modeGroup.append(
    modeButtons.dual,
    modeButtons["translation-only"],
    modeButtons["source-only"],
  );
  modeSection.append(modeHeadingEl, modeGroup);

  // Section 2: Font size row
  const fontRow = document.createElement("div");
  fontRow.className = "asr-font-row";

  const fontLabelEl = document.createElement("span");
  fontLabelEl.className = "asr-menu-label";
  fontLabelEl.textContent = t("subtitle.menuFontSize");

  const fontControls = document.createElement("div");
  fontControls.className = "asr-font-controls";

  const fontDecBtn = document.createElement("button");
  fontDecBtn.className = "asr-font-btn";
  fontDecBtn.type = "button";
  fontDecBtn.dataset.fontAction = "decrease";
  fontDecBtn.textContent = "−";
  fontDecBtn.title = t("subtitle.menuFontDecrease");
  fontDecBtn.setAttribute("aria-label", t("subtitle.menuFontDecrease"));

  const fontValueEl = document.createElement("span");
  fontValueEl.className = "asr-font-value";
  fontValueEl.textContent = `${DEFAULT_MENU_FONT_SIZE}px`;

  const fontIncBtn = document.createElement("button");
  fontIncBtn.className = "asr-font-btn";
  fontIncBtn.type = "button";
  fontIncBtn.dataset.fontAction = "increase";
  fontIncBtn.textContent = "+";
  fontIncBtn.title = t("subtitle.menuFontIncrease");
  fontIncBtn.setAttribute("aria-label", t("subtitle.menuFontIncrease"));

  fontControls.append(fontDecBtn, fontValueEl, fontIncBtn);
  fontRow.append(fontLabelEl, fontControls);

  // Section 2b: Line width row
  const widthRow = document.createElement("div");
  widthRow.className = "asr-font-row";

  const widthLabelEl = document.createElement("span");
  widthLabelEl.className = "asr-menu-label";
  widthLabelEl.textContent = t("subtitle.menuMaxWidth");

  const widthControls = document.createElement("div");
  widthControls.className = "asr-font-controls";

  const widthDecBtn = document.createElement("button");
  widthDecBtn.className = "asr-font-btn";
  widthDecBtn.type = "button";
  widthDecBtn.dataset.widthAction = "decrease";
  widthDecBtn.textContent = "−";
  widthDecBtn.title = t("subtitle.menuMaxWidthDecrease");
  widthDecBtn.setAttribute("aria-label", t("subtitle.menuMaxWidthDecrease"));

  const widthValueEl = document.createElement("span");
  widthValueEl.className = "asr-font-value";
  widthValueEl.textContent = `${DEFAULT_SUBTITLE_MAX_WIDTH}%`;

  const widthIncBtn = document.createElement("button");
  widthIncBtn.className = "asr-font-btn";
  widthIncBtn.type = "button";
  widthIncBtn.dataset.widthAction = "increase";
  widthIncBtn.textContent = "+";
  widthIncBtn.title = t("subtitle.menuMaxWidthIncrease");
  widthIncBtn.setAttribute("aria-label", t("subtitle.menuMaxWidthIncrease"));

  widthControls.append(widthDecBtn, widthValueEl, widthIncBtn);
  widthRow.append(widthLabelEl, widthControls);

  // Section 2c: Vertical height / margin row
  const marginRow = document.createElement("div");
  marginRow.className = "asr-font-row";

  const marginLabelEl = document.createElement("span");
  marginLabelEl.className = "asr-menu-label";
  marginLabelEl.textContent = t("subtitle.menuVerticalMargin");

  const marginControls = document.createElement("div");
  marginControls.className = "asr-font-controls";

  const marginDecBtn = document.createElement("button");
  marginDecBtn.className = "asr-font-btn";
  marginDecBtn.type = "button";
  marginDecBtn.dataset.marginAction = "decrease";
  marginDecBtn.textContent = "−";
  marginDecBtn.title = t("subtitle.menuVerticalMarginDecrease");
  marginDecBtn.setAttribute(
    "aria-label",
    t("subtitle.menuVerticalMarginDecrease"),
  );

  const marginValueEl = document.createElement("span");
  marginValueEl.className = "asr-font-value";
  marginValueEl.textContent = `${DEFAULT_SUBTITLE_VERTICAL_MARGIN}%`;

  const marginIncBtn = document.createElement("button");
  marginIncBtn.className = "asr-font-btn";
  marginIncBtn.type = "button";
  marginIncBtn.dataset.marginAction = "increase";
  marginIncBtn.textContent = "+";
  marginIncBtn.title = t("subtitle.menuVerticalMarginIncrease");
  marginIncBtn.setAttribute(
    "aria-label",
    t("subtitle.menuVerticalMarginIncrease"),
  );

  marginControls.append(marginDecBtn, marginValueEl, marginIncBtn);
  marginRow.append(marginLabelEl, marginControls);

  const divider = document.createElement("div");
  divider.className = "asr-menu-divider";

  // Section 3: Quick actions
  const actionsWrap = document.createElement("div");
  actionsWrap.className = "asr-menu-actions";

  const createActionButton = (
    action: string,
    text: string,
  ): HTMLButtonElement => {
    const actionBtn = document.createElement("button");
    actionBtn.className = "asr-action-btn";
    actionBtn.type = "button";
    actionBtn.setAttribute("role", "menuitem");
    actionBtn.dataset.action = action;
    actionBtn.textContent = text;
    return actionBtn;
  };

  const toggleActionBtn = createActionButton(
    "toggle",
    t("subtitle.menuEnable"),
  );
  const exportSrtBtn = createActionButton(
    "export-srt",
    t("subtitle.menuExportSrt"),
  );
  const forceAsrBtn = createActionButton(
    "force-asr",
    t("subtitle.menuForceAsr"),
  );

  actionsWrap.append(toggleActionBtn, exportSrtBtn, forceAsrBtn);
  menu.append(modeSection, fontRow, widthRow, marginRow, divider, actionsWrap);

  portalShadow.append(portalStyle, menu);
  return {
    btn,
    labelEl,
    menuRefs: {
      menu,
      modeHeadingEl,
      modeButtons,
      fontLabelEl,
      fontDecBtn,
      fontValueEl,
      fontIncBtn,
      widthLabelEl,
      widthDecBtn,
      widthValueEl,
      widthIncBtn,
      marginRow,
      marginLabelEl,
      marginDecBtn,
      marginValueEl,
      marginIncBtn,
      toggleActionBtn,
      exportSrtBtn,
      forceAsrBtn,
    },
  };
}

function isFixedPositionSafeAncestor(el: HTMLElement): boolean {
  try {
    const style = window.getComputedStyle(el);
    const hasTransform =
      Boolean(style.transform && style.transform !== "none") ||
      Boolean(style.filter && style.filter !== "none") ||
      Boolean(
        style.backdropFilter && style.backdropFilter !== "none",
      ) ||
      Boolean(style.perspective && style.perspective !== "none");
    const hasContain = Boolean(
      style.contain &&
        style.contain !== "none" &&
        style.contain !== "style" &&
        style.contain !== "size",
    );
    return !hasTransform && !hasContain;
  } catch {
    return false;
  }
}

function findTwitterHoverRoot(video: HTMLVideoElement): HTMLElement | null {
  if (!/(?:^|\.)(?:x|twitter)\.com$/i.test(window.location.hostname)) {
    return null;
  }
  const vRect = video.getBoundingClientRect();
  let cur = video.parentElement;
  let best: HTMLElement | null = null;
  for (let depth = 0; depth < 4 && cur; depth += 1) {
    if (!isFixedPositionSafeAncestor(cur)) {
      return null;
    }
    const r = cur.getBoundingClientRect();
    const matchesPlayerBox =
      vRect.width === 0 ||
      (Math.abs(r.width - vRect.width) <= 32 &&
        Math.abs(r.height - vRect.height) <= 32);
    if (matchesPlayerBox) {
      best = cur;
      try {
        if (depth >= 2 && window.getComputedStyle(cur).isolation === "auto") {
          return cur;
        }
      } catch {
        // Continue scanning up to depth 3.
      }
    }
    cur = cur.parentElement;
  }
  return best;
}

function hasTwitterGroupControlsShell(video: HTMLVideoElement): boolean {
  if (!/(?:^|\.)(?:x|twitter)\.com$/i.test(window.location.hostname)) {
    return false;
  }
  const root =
    video.closest(
      '[data-testid="videoPlayer"], [data-testid="videoComponent"]',
    ) ?? video.parentElement;
  return Boolean(root?.querySelector('[class*="group/controls"]'));
}

function getPortalMountRoot(video?: HTMLVideoElement): HTMLElement {
  const fsEl = getFullscreenElement();
  if (fsEl instanceof HTMLElement) return fsEl;
  const ytPlayer = video?.closest(".html5-video-player");
  if (ytPlayer instanceof HTMLElement && ytPlayer.isConnected) {
    try {
      const style = window.getComputedStyle(ytPlayer);
      const rect = ytPlayer.getBoundingClientRect();
      if (
        (style.transform === "none" || !style.transform) &&
        (rect.height === 0 || rect.height >= 280)
      ) {
        return ytPlayer;
      }
    } catch {
      // Fall back to documentElement if computed style is unavailable.
    }
  }
  return document.documentElement;
}

function isEventInsideElement(el: HTMLElement, event: Event): boolean {
  if (typeof event.composedPath === "function") {
    const path = event.composedPath();
    if (path.includes(el)) return true;
    if (el.shadowRoot && path.includes(el.shadowRoot)) return true;
  }
  const target = event.target;
  return (
    target instanceof Node &&
    (el.contains(target) || (el.shadowRoot?.contains(target) ?? false))
  );
}

function isEventInsideHost(
  host: HTMLElement,
  menuPortal: HTMLElement,
  event: Event,
): boolean {
  return (
    isEventInsideElement(host, event) ||
    isEventInsideElement(menuPortal, event)
  );
}

function positionMenuInViewport(
  host: HTMLElement,
  menu: HTMLDivElement,
): void {
  const vw = window.innerWidth || document.documentElement.clientWidth || 0;
  const vh = window.innerHeight || document.documentElement.clientHeight || 0;
  const hostRect = host.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const menuWidth = menuRect.width || 228;
  const menuHeight = menuRect.height || 180;
  const gap = 6;
  const margin = 8;

  let left = hostRect.right + 20 - menuWidth;
  if (vw > 0) {
    const maxLeft = Math.max(margin, vw - menuWidth - margin);
    left = Math.min(maxLeft, Math.max(margin, left));
  } else {
    left = Math.max(margin, left);
  }

  const fitsAbove = hostRect.top >= menuHeight + 16 || vh <= 0;
  if (fitsAbove && vh > 0) {
    const maxBottom = Math.max(margin, vh - menuHeight - margin);
    const bottom = Math.min(maxBottom, Math.max(margin, vh - hostRect.top + gap));
    menu.dataset.placement = "above";
    menu.style.left = `${Math.round(left)}px`;
    menu.style.right = "auto";
    menu.style.top = "auto";
    menu.style.bottom = `${Math.round(bottom)}px`;
  } else if (vh > 0) {
    const maxTop = Math.max(margin, vh - menuHeight - margin);
    const top = Math.min(maxTop, Math.max(margin, hostRect.bottom + gap));
    menu.dataset.placement = "below";
    menu.style.left = `${Math.round(left)}px`;
    menu.style.right = "auto";
    menu.style.bottom = "auto";
    menu.style.top = `${Math.round(top)}px`;
  } else {
    menu.dataset.placement = "above";
    menu.style.left = `${Math.round(left)}px`;
    menu.style.right = "auto";
    menu.style.top = "auto";
    menu.style.bottom = `${margin}px`;
  }
}

function applyHostDockStyle(
  host: HTMLDivElement,
  dockMode: "control-bar" | "floating",
  theme?: ControlBarTheme,
): void {
  host.dataset.dock = dockMode;
  if (dockMode === "control-bar") {
    if (theme) {
      host.dataset.playerTheme = theme;
    } else {
      delete host.dataset.playerTheme;
    }
    delete host.dataset.revealed;
    const isYouTube = theme === "youtube";
    const isVimeo = theme === "vimeo";
    const isTwitter = theme === "twitter";
    host.style.cssText = [
      "position:relative",
      "overflow:visible",
      "display:inline-flex",
      "align-items:center",
      "justify-content:center",
      isYouTube ? "vertical-align:top" : "vertical-align:middle",
      isVimeo ? "height:24px" : isTwitter ? "height:36px" : "height:100%",
      isYouTube
        ? "width:44px"
        : isVimeo
          ? "width:30px"
          : "width:36px",
      isYouTube
        ? "min-width:40px"
        : isVimeo
          ? "min-width:28px"
          : isTwitter
            ? "min-width:36px"
            : "min-width:32px",
      "padding:0",
      isYouTube || isTwitter ? "margin:0" : "margin:0 2px",
      "border:0",
      "background-color:transparent",
      isTwitter ? "pointer-events:inherit" : "pointer-events:auto",
      "flex:0 0 auto",
      "z-index:auto",
    ].join(";");
  } else {
    delete host.dataset.playerTheme;
    host.dataset.revealed = host.dataset.revealed === "1" ? "1" : "0";
    host.style.cssText = [
      "position:absolute",
      "bottom:48px",
      "right:12px",
      "overflow:visible",
      "z-index:2147483640",
      host.dataset.revealed === "1" ? "pointer-events:auto" : "pointer-events:none",
    ].join(";");
  }
}

export function initVideoAsrOverlay(opts: AsrOverlayOptions): AsrOverlayDisposer {
  if (!opts.enabled) return () => undefined;

  let hasAsrConfigured = opts.hasAsrConfigured ?? true;
  const mounted = new Map<HTMLVideoElement, MountedAsrState>();
  const activePorts = new Set<{ disconnect(): void }>();
  let disposed = false;

  const applyButtonVisual = (
    state: MountedAsrState,
    status: MountedAsrState["status"],
    retranscribing = false,
  ): void => {
    const { btn, labelEl } = state;
    btn.dataset.state = status;
    btn.dataset.busy = status === "busy" ? "1" : "0";
    btn.disabled = status === "busy";
    let labelText: string;
    let titleText: string;
    if (status === "busy") {
      labelText = retranscribing
        ? t("subtitle.asrRetranscribing")
        : t("subtitle.asrTranscribing");
      titleText = t("subtitle.asrBusyTitle");
    } else if (status === "active") {
      labelText = t("subtitle.asrActive");
      titleText = t("subtitle.asrActiveTitle");
    } else if (status === "hidden") {
      labelText = t("subtitle.asrHidden");
      titleText = t("subtitle.asrHiddenTitle");
    } else {
      labelText = t("subtitle.asrIdle");
      titleText = t("subtitle.asrIdleTitle");
    }
    labelEl.textContent = labelText;
    btn.title = titleText;
    btn.setAttribute("aria-label", labelText);
    if (state.dockMode === "floating" && status === "busy") {
      state.host.dataset.revealed = "1";
      state.host.style.pointerEvents = "auto";
    }
  };

  const getEffectiveStyle = (
    state: MountedAsrState,
  ): Pick<
    SubtitleConfig,
    "mode" | "fontSize" | "autoScaleFont" | "maxWidth" | "verticalMargin" | "position"
  > => {
    const provided = opts.getSubtitleStyle?.();
    if (provided) {
      return {
        mode: provided.mode,
        fontSize: clampFontSize(provided.fontSize),
        autoScaleFont: provided.autoScaleFont,
        maxWidth: clampMaxWidth(provided.maxWidth ?? state.localMaxWidth),
        verticalMargin: clampVerticalMargin(
          provided.verticalMargin ?? state.localVerticalMargin,
        ),
        position: provided.position ?? "bottom",
      };
    }
    return {
      mode: state.localMode,
      fontSize: clampFontSize(state.localFontSize),
      autoScaleFont: false,
      maxWidth: clampMaxWidth(state.localMaxWidth),
      verticalMargin: clampVerticalMargin(state.localVerticalMargin),
      position: "bottom",
    };
  };

  const syncMenuUi = (
    video: HTMLVideoElement,
    state: MountedAsrState,
  ): void => {
    const {
      modeHeadingEl,
      modeButtons,
      fontLabelEl,
      fontDecBtn,
      fontValueEl,
      fontIncBtn,
      widthLabelEl,
      widthDecBtn,
      widthValueEl,
      widthIncBtn,
      marginRow,
      marginLabelEl,
      marginDecBtn,
      marginValueEl,
      marginIncBtn,
      toggleActionBtn,
      exportSrtBtn,
      forceAsrBtn,
    } = state.menuRefs;

    const { mode, fontSize, autoScaleFont, maxWidth, verticalMargin, position } =
      getEffectiveStyle(state);
    state.localMode = mode;
    state.localFontSize = fontSize;
    state.localMaxWidth = maxWidth;
    state.localVerticalMargin = verticalMargin;

    modeHeadingEl.textContent = t("subtitle.menuMode");
    modeButtons.dual.textContent = t("subtitle.menuDual");
    modeButtons["translation-only"].textContent = t(
      "subtitle.menuTranslationOnly",
    );
    modeButtons["source-only"].textContent = t("subtitle.menuSourceOnly");
    for (const [btnMode, modeBtn] of Object.entries(modeButtons) as Array<
      [SubtitleDisplayMode, HTMLButtonElement]
    >) {
      const active = btnMode === mode;
      modeBtn.dataset.active = active ? "1" : "0";
      modeBtn.setAttribute("aria-pressed", active ? "true" : "false");
    }

    fontLabelEl.textContent = t(autoScaleFont ? "features.subtitleBaseFontSize" : "subtitle.menuFontSize");
    fontValueEl.textContent = `${fontSize}px`;
    const decLabel = t("subtitle.menuFontDecrease");
    const incLabel = t("subtitle.menuFontIncrease");
    fontDecBtn.title = decLabel;
    fontDecBtn.setAttribute("aria-label", decLabel);
    fontIncBtn.title = incLabel;
    fontIncBtn.setAttribute("aria-label", incLabel);
    fontDecBtn.disabled = fontSize <= FONT_SIZE_MIN;
    fontIncBtn.disabled = fontSize >= FONT_SIZE_MAX;

    widthLabelEl.textContent = t("subtitle.menuMaxWidth");
    widthValueEl.textContent = `${maxWidth}%`;
    const widthDecLabel = t("subtitle.menuMaxWidthDecrease");
    const widthIncLabel = t("subtitle.menuMaxWidthIncrease");
    widthDecBtn.title = widthDecLabel;
    widthDecBtn.setAttribute("aria-label", widthDecLabel);
    widthIncBtn.title = widthIncLabel;
    widthIncBtn.setAttribute("aria-label", widthIncLabel);
    widthDecBtn.disabled = maxWidth <= MAX_WIDTH_MIN;
    widthIncBtn.disabled = maxWidth >= MAX_WIDTH_MAX;

    marginRow.hidden = position === "center";
    marginLabelEl.textContent = t("subtitle.menuVerticalMargin");
    marginValueEl.textContent = `${verticalMargin}%`;
    const marginDecLabel = t(
      position === "top"
        ? "subtitle.menuVerticalMarginIncrease"
        : "subtitle.menuVerticalMarginDecrease",
    );
    const marginIncLabel = t(
      position === "top"
        ? "subtitle.menuVerticalMarginDecrease"
        : "subtitle.menuVerticalMarginIncrease",
    );
    marginDecBtn.title = marginDecLabel;
    marginDecBtn.setAttribute("aria-label", marginDecLabel);
    marginIncBtn.title = marginIncLabel;
    marginIncBtn.setAttribute("aria-label", marginIncLabel);
    marginDecBtn.disabled = verticalMargin <= VERTICAL_MARGIN_MIN;
    marginIncBtn.disabled = verticalMargin >= VERTICAL_MARGIN_MAX;

    if (state.status === "busy") {
      toggleActionBtn.textContent = t("subtitle.asrTranscribing");
      toggleActionBtn.disabled = true;
    } else if (state.status === "active") {
      toggleActionBtn.textContent = t("subtitle.menuHide");
      toggleActionBtn.disabled = false;
    } else if (state.status === "hidden") {
      toggleActionBtn.textContent = t("subtitle.menuShow");
      toggleActionBtn.disabled = false;
    } else {
      toggleActionBtn.textContent = t("subtitle.menuEnable");
      toggleActionBtn.disabled = false;
    }

    const cues = opts.getCurrentCues?.(video) ?? state.baseCues;
    const hasCues = cues.length > 0;
    exportSrtBtn.textContent = t("subtitle.menuExportSrt");
    exportSrtBtn.disabled = !hasCues;
    exportSrtBtn.dataset.disabled = hasCues ? "0" : "1";

    forceAsrBtn.textContent = t("subtitle.menuForceAsr");
    forceAsrBtn.hidden = !hasAsrConfigured;
    forceAsrBtn.disabled = !hasAsrConfigured || state.status === "busy";

    state.btn.setAttribute("aria-expanded", state.menuOpen ? "true" : "false");
  };

  const syncHostVisibility = (
    video: HTMLVideoElement,
    state: MountedAsrState,
  ): void => {
    const hasNative = Boolean(opts.hasNativeSession?.(video));
    if (state.status !== "busy") {
      if (hasNative) {
        const visible = opts.isSessionVisible?.(video) ?? true;
        const nextStatus = visible ? "active" : "hidden";
        if (state.status !== nextStatus) {
          state.status = nextStatus;
          applyButtonVisual(state, nextStatus);
        }
      } else if (state.baseCues.length === 0 && state.status !== "idle") {
        state.status = "idle";
        applyButtonVisual(state, "idle");
      }
    }

    const shouldShow =
      hasAsrConfigured ||
      hasNative ||
      Boolean(opts.canActivateNativeSubtitles?.(video)) ||
      state.baseCues.length > 0 ||
      state.status === "busy";

    if (!shouldShow && state.menuOpen) {
      state.closeMenu();
    }

    const nextVisible = shouldShow ? "1" : "0";
    if (state.host.dataset.visible !== nextVisible) {
      state.host.dataset.visible = nextVisible;
    }
    const nextDisplay = !shouldShow
      ? "none"
      : state.dockMode === "control-bar"
        ? "inline-flex"
        : "block";
    if (state.host.style.display !== nextDisplay) {
      state.host.style.display = nextDisplay;
    }
    syncMenuUi(video, state);
  };

  const attachFloatingHover = (
    container: HTMLElement,
    state: MountedAsrState,
  ): void => {
    if (state.hoverContainer === container && state.cleanupHover) return;
    state.cleanupHover?.();
    state.hoverContainer = container;

    let hideTimer: ReturnType<typeof setTimeout> | undefined;
    let pointerOverHost = false;
    let pointerOverContainer = false;

    const clearHideTimer = (): void => {
      if (hideTimer !== undefined) {
        clearTimeout(hideTimer);
        hideTimer = undefined;
      }
    };

    const setRevealed = (revealed: boolean): void => {
      if (state.dockMode !== "floating") return;
      const keep =
        revealed ||
        state.status === "busy" ||
        pointerOverHost ||
        state.menuOpen;
      state.host.dataset.revealed = keep ? "1" : "0";
      state.host.style.pointerEvents = keep ? "auto" : "none";
    };

    const revealTemporarily = (): void => {
      setRevealed(true);
      clearHideTimer();
      if (!pointerOverHost && state.status !== "busy" && !state.menuOpen) {
        hideTimer = setTimeout(() => {
          hideTimer = undefined;
          setRevealed(false);
        }, FLOATING_AUTO_HIDE_MS);
      }
    };

    const onContainerPointerMove = (): void => {
      pointerOverContainer = true;
      revealTemporarily();
    };
    const onContainerMouseEnter = (): void => {
      pointerOverContainer = true;
      revealTemporarily();
    };
    const onContainerMouseLeave = (): void => {
      pointerOverContainer = false;
      clearHideTimer();
      pointerOverHost = false;
      setRevealed(false);
    };
    const onHostMouseEnter = (): void => {
      pointerOverHost = true;
      clearHideTimer();
      setRevealed(true);
    };
    const onHostMouseLeave = (): void => {
      pointerOverHost = false;
      revealTemporarily();
    };

    state.onMenuClosed = () => {
      if (state.dockMode !== "floating") return;
      if (!pointerOverContainer && !pointerOverHost) {
        clearHideTimer();
        setRevealed(false);
      } else {
        revealTemporarily();
      }
    };

    container.addEventListener("pointermove", onContainerPointerMove, {
      passive: true,
    });
    container.addEventListener("mouseenter", onContainerMouseEnter);
    container.addEventListener("mouseleave", onContainerMouseLeave);
    state.host.addEventListener("mouseenter", onHostMouseEnter);
    state.host.addEventListener("mouseleave", onHostMouseLeave);
    setRevealed(false);

    state.cleanupHover = () => {
      clearHideTimer();
      container.removeEventListener("pointermove", onContainerPointerMove);
      container.removeEventListener("mouseenter", onContainerMouseEnter);
      container.removeEventListener("mouseleave", onContainerMouseLeave);
      state.host.removeEventListener("mouseenter", onHostMouseEnter);
      state.host.removeEventListener("mouseleave", onHostMouseLeave);
      state.hoverContainer = undefined;
      state.onMenuClosed = undefined;
      state.cleanupHover = undefined;
    };
  };

  const placeHostInControlBar = (
    host: HTMLDivElement,
    mount: ControlBarMount,
  ): void => {
    const { container, insertBefore, preferPrepend } = mount;
    if (insertBefore && insertBefore.parentElement === container) {
      if (host.parentElement === container && host.nextSibling === insertBefore) {
        return;
      }
      container.insertBefore(host, insertBefore);
      return;
    }
    if (host.parentElement === container) return;
    if (preferPrepend && container.firstChild) {
      container.insertBefore(host, container.firstChild);
    } else {
      container.append(host);
    }
  };

  const syncMountContainer = (
    video: HTMLVideoElement,
    state: MountedAsrState,
  ): void => {
    const controlBar = resolveControlBarMount(video);
    if (controlBar) {
      if (state.dockMode !== "control-bar") {
        state.closeMenu();
      }
      state.cleanupHover?.();
      releasePositionedContainer(state.positionedContainer);
      state.positionedContainer = undefined;
      const needsDockStyle =
        state.dockMode !== "control-bar" ||
        state.host.dataset.playerTheme !== controlBar.theme;
      state.dockMode = "control-bar";
      if (needsDockStyle) {
        applyHostDockStyle(state.host, "control-bar", controlBar.theme);
      }
      placeHostInControlBar(state.host, controlBar);
      syncHostVisibility(video, state);
      return;
    }

    // On X/Twitter, once `.group/controls` exists, X unmounts the right-hand icon buttons
    // whenever the pointer leaves the player. Stay in dormant `control-bar` mode rather than
    // downgrading to a floating black pill that would flash or close an open menu.
    if (hasTwitterGroupControlsShell(video)) {
      state.cleanupHover?.();
      releasePositionedContainer(state.positionedContainer);
      state.positionedContainer = undefined;
      if (
        state.dockMode !== "control-bar" ||
        state.host.dataset.playerTheme !== "twitter"
      ) {
        state.dockMode = "control-bar";
        applyHostDockStyle(state.host, "control-bar", "twitter");
      }
      if (state.host.isConnected) {
        state.host.remove();
      }
      return;
    }

    const container = resolveFloatingMountContainer(video);
    if (!container) return;
    const dockChanged = state.dockMode !== "floating";
    if (dockChanged) {
      state.closeMenu();
    }
    state.dockMode = "floating";
    if (dockChanged) {
      applyHostDockStyle(state.host, "floating");
    }
    if (state.host.parentElement !== container) {
      releasePositionedContainer(state.positionedContainer);
      state.positionedContainer = acquirePositionedContainer(container)
        ? container
        : undefined;
      container.append(state.host);
    }
    attachFloatingHover(container, state);
    syncHostVisibility(video, state);
  };

  const unmountVideo = (
    video: HTMLVideoElement,
    state: MountedAsrState,
  ): void => {
    state.closeMenu();
    state.cleanupHover?.();
    state.cleanupListeners();
    if (state.activePort) {
      activePorts.delete(state.activePort);
      try {
        state.activePort.disconnect();
      } catch {
        // ignore
      }
      state.activePort = undefined;
    }
    state.host.remove();
    state.menuPortal.remove();
    releasePositionedContainer(state.positionedContainer);
    state.positionedContainer = undefined;
    mounted.delete(video);
  };

  const resetVideoStateIfSourceChanged = (
    video: HTMLVideoElement,
    state: MountedAsrState,
  ): void => {
    const nextKey = getVideoSourceKey(video);
    if (nextKey === state.mediaKey) return;
    state.closeMenu();
    state.mediaKey = nextKey;
    if (state.activePort) {
      activePorts.delete(state.activePort);
      try {
        state.activePort.disconnect();
      } catch {
        // ignore
      }
      state.activePort = undefined;
    }
    if (state.baseCues.length || state.status !== "idle") {
      state.baseCues = [];
      state.status = "idle";
      applyButtonVisual(state, "idle");
    }
    syncHostVisibility(video, state);
  };

  const mountButtonOnVideo = (video: HTMLVideoElement): void => {
    if (disposed || mounted.has(video) || isDecorativeLoopVideo(video)) return;
    const controlBar = resolveControlBarMount(video);
    const twitterControlsShell =
      !controlBar && hasTwitterGroupControlsShell(video);
    const floatingContainer =
      controlBar || twitterControlsShell
        ? null
        : resolveFloatingMountContainer(video);
    if (!controlBar && !twitterControlsShell && !floatingContainer) return;

    const host = document.createElement("div");
    host.dataset.byok = "video-asr-btn";
    const menuPortal = document.createElement("div");
    menuPortal.dataset.byok = "video-asr-menu-portal";
    menuPortal.style.cssText =
      "position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;overflow:visible;";
    const { btn, labelEl, menuRefs } = buildShadowUi(host, menuPortal);
    getPortalMountRoot(video).append(menuPortal);

    const dockMode: "control-bar" | "floating" =
      controlBar || twitterControlsShell ? "control-bar" : "floating";
    applyHostDockStyle(
      host,
      dockMode,
      controlBar?.theme ?? (twitterControlsShell ? "twitter" : undefined),
    );

    const positionedContainer =
      !controlBar && floatingContainer && acquirePositionedContainer(floatingContainer)
        ? floatingContainer
        : undefined;

    const initialStyle = opts.getSubtitleStyle?.();
    let closeMenuTimer: ReturnType<typeof setTimeout> | undefined;
    let longPressTimer: ReturnType<typeof setTimeout> | undefined;
    let suppressClickTimer: ReturnType<typeof setTimeout> | undefined;
    let suppressNextClick = false;
    let suppressNextContextMenu = false;
    let longPressOrigin: { x: number; y: number } | null = null;
    let outsideListenersAttached = false;

    const clearCloseMenuTimer = (): void => {
      if (closeMenuTimer !== undefined) {
        clearTimeout(closeMenuTimer);
        closeMenuTimer = undefined;
      }
    };

    const clearLongPressTimer = (): void => {
      if (longPressTimer !== undefined) {
        clearTimeout(longPressTimer);
        longPressTimer = undefined;
      }
      longPressOrigin = null;
    };

    const clearSuppressClickTimer = (): void => {
      if (suppressClickTimer !== undefined) {
        clearTimeout(suppressClickTimer);
        suppressClickTimer = undefined;
      }
    };

    const onDocumentOutsidePointerDown = (e: Event): void => {
      if (!state.menuOpen) return;
      if (!isEventInsideHost(host, menuPortal, e)) {
        closeMenu();
      }
    };

    const onDocumentOutsideClick = (e: Event): void => {
      if (!state.menuOpen) return;
      if (!isEventInsideHost(host, menuPortal, e)) {
        closeMenu();
      }
    };

    const onDocumentKeyDown = (e: KeyboardEvent): void => {
      if (!state.menuOpen) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
      }
    };

    const onViewportChange = (): void => {
      if (!state.menuOpen) return;
      if (!host.isConnected) {
        closeMenu();
        return;
      }
      positionMenuInViewport(host, menuRefs.menu);
    };

    let twitterHoverBridgeRoot: HTMLElement | null = null;
    const onTwitterHoverRootLeave = (e: Event): void => {
      if (!state.menuOpen) return;
      const related = (e as MouseEvent).relatedTarget;
      if (
        related instanceof Node &&
        (isDescendantThroughShadow(menuPortal, related) ||
          isDescendantThroughShadow(menuRefs.menu, related))
      ) {
        e.stopImmediatePropagation();
      }
    };

    const attachTwitterHoverRootGuard = (): void => {
      const nextRoot = findTwitterHoverRoot(video);
      if (twitterHoverBridgeRoot === nextRoot) return;
      detachTwitterHoverRootGuard(false);
      if (!nextRoot) return;
      twitterHoverBridgeRoot = nextRoot;
      nextRoot.addEventListener("pointerout", onTwitterHoverRootLeave, true);
      nextRoot.addEventListener("pointerleave", onTwitterHoverRootLeave, true);
      nextRoot.addEventListener("mouseout", onTwitterHoverRootLeave, true);
      nextRoot.addEventListener("mouseleave", onTwitterHoverRootLeave, true);
    };

    const detachTwitterHoverRootGuard = (notifyIfOutside: boolean): void => {
      const root = twitterHoverBridgeRoot;
      if (!root) return;
      twitterHoverBridgeRoot = null;
      root.removeEventListener("pointerout", onTwitterHoverRootLeave, true);
      root.removeEventListener("pointerleave", onTwitterHoverRootLeave, true);
      root.removeEventListener("mouseout", onTwitterHoverRootLeave, true);
      root.removeEventListener("mouseleave", onTwitterHoverRootLeave, true);
      if (notifyIfOutside && root.isConnected) {
        let stillHovered: boolean;
        try {
          stillHovered = root.matches(":hover");
        } catch {
          stillHovered = false;
        }
        if (!stillHovered && typeof PointerEvent !== "undefined") {
          root.dispatchEvent(
            new PointerEvent("pointerout", { bubbles: true }),
          );
          root.dispatchEvent(
            new PointerEvent("pointerleave", { bubbles: false }),
          );
        }
      }
    };

    const detachOutsideListeners = (): void => {
      detachTwitterHoverRootGuard(true);
      if (!outsideListenersAttached) return;
      outsideListenersAttached = false;
      document.removeEventListener(
        "pointerdown",
        onDocumentOutsidePointerDown,
        true,
      );
      document.removeEventListener("click", onDocumentOutsideClick, true);
      document.removeEventListener("keydown", onDocumentKeyDown, true);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };

    const attachOutsideListeners = (): void => {
      if (outsideListenersAttached) return;
      outsideListenersAttached = true;
      document.addEventListener(
        "pointerdown",
        onDocumentOutsidePointerDown,
        true,
      );
      document.addEventListener("click", onDocumentOutsideClick, true);
      document.addEventListener("keydown", onDocumentKeyDown, true);
      window.addEventListener("resize", onViewportChange);
      window.addEventListener("scroll", onViewportChange, {
        capture: true,
        passive: true,
      });
    };

    const closeMenu = (): void => {
      clearCloseMenuTimer();
      detachOutsideListeners();
      if (!state.menuOpen && menuRefs.menu.hidden) return;
      state.menuOpen = false;
      state.menuOpenSource = null;
      menuRefs.menu.hidden = true;
      menuRefs.menu.dataset.open = "0";
      delete menuRefs.menu.dataset.placement;
      menuRefs.menu.style.left = "";
      menuRefs.menu.style.right = "";
      menuRefs.menu.style.top = "";
      menuRefs.menu.style.bottom = "";
      btn.setAttribute("aria-expanded", "false");
      if (state.dockMode === "floating") {
        host.style.zIndex = "2147483640";
        state.onMenuClosed?.();
      }
    };

    const isHostFadedOut = (): boolean => {
      let cur: HTMLElement | null = host;
      for (let depth = 0; depth < 6 && cur; depth += 1) {
        try {
          const style = window.getComputedStyle(cur);
          if (
            style.display === "none" ||
            style.visibility === "hidden" ||
            Number.parseFloat(style.opacity || "1") <= 0.05
          ) {
            return true;
          }
        } catch {
          break;
        }
        cur = cur.parentElement;
      }
      return false;
    };

    const openMenu = (source: "hover" | "explicit"): void => {
      if (disposed || host.dataset.visible === "0") return;
      if (source === "hover" && isHostFadedOut()) return;
      clearCloseMenuTimer();
      for (const [, other] of mounted) {
        if (other !== state && other.menuOpen) {
          other.closeMenu();
        }
      }
      const mountRoot = getPortalMountRoot(video);
      if (menuPortal.parentElement !== mountRoot) {
        mountRoot.append(menuPortal);
      }
      state.menuOpen = true;
      state.menuOpenSource =
        state.menuOpenSource === "explicit" ? "explicit" : source;
      if (state.dockMode === "floating") {
        host.dataset.revealed = "1";
        host.style.pointerEvents = "auto";
        host.style.zIndex = "2147483647";
      }
      syncMenuUi(video, state);
      menuRefs.menu.hidden = false;
      menuRefs.menu.dataset.open = "1";
      positionMenuInViewport(host, menuRefs.menu);
      attachTwitterHoverRootGuard();
      attachOutsideListeners();
    };

    const scheduleHoverClose = (): void => {
      if (!state.menuOpen || state.menuOpenSource !== "hover") return;
      clearCloseMenuTimer();
      closeMenuTimer = setTimeout(() => {
        closeMenuTimer = undefined;
        if (!state.menuOpen || state.menuOpenSource !== "hover") return;
        try {
          if (host.matches(":hover") || menuRefs.menu.matches(":hover")) {
            return;
          }
        } catch {
          // Ignore :hover pseudo-class errors in headless/synthetic DOMs.
        }
        closeMenu();
      }, MENU_CLOSE_DELAY_MS);
    };

    const onSourceChange = (): void => {
      if (disposed) return;
      if (isDecorativeLoopVideo(video)) {
        unmountVideo(video, state);
        return;
      }
      resetVideoStateIfSourceChanged(video, state);
    };
    video.addEventListener("emptied", onSourceChange);
    video.addEventListener("loadstart", onSourceChange);

    const onHostMenuMouseEnter = (): void => {
      clearCloseMenuTimer();
      if (!state.menuOpen) {
        openMenu("hover");
      }
    };
    const onHostMenuMouseLeave = (e: MouseEvent): void => {
      const related = e.relatedTarget;
      if (
        related instanceof Node &&
        (isDescendantThroughShadow(menuPortal, related) ||
          isDescendantThroughShadow(menuRefs.menu, related))
      ) {
        return;
      }
      scheduleHoverClose();
    };
    const onMenuMouseEnter = (): void => {
      clearCloseMenuTimer();
    };
    const onMenuPointerMove = (): void => {
      clearCloseMenuTimer();
    };
    const onMenuMouseLeave = (e: MouseEvent): void => {
      const related = e.relatedTarget;
      if (related instanceof Node && isDescendantThroughShadow(host, related)) {
        return;
      }
      scheduleHoverClose();
    };

    host.addEventListener("mouseenter", onHostMenuMouseEnter);
    host.addEventListener("mouseleave", onHostMenuMouseLeave);
    menuRefs.menu.addEventListener("mouseenter", onMenuMouseEnter);
    menuRefs.menu.addEventListener("pointermove", onMenuPointerMove);
    menuRefs.menu.addEventListener("mouseleave", onMenuMouseLeave);

    const state: MountedAsrState = {
      host,
      menuPortal,
      btn,
      labelEl,
      menuRefs,
      menuOpen: false,
      menuOpenSource: null,
      localMode: initialStyle?.mode ?? "dual",
      localFontSize: clampFontSize(
        initialStyle?.fontSize ?? DEFAULT_MENU_FONT_SIZE,
      ),
      localMaxWidth: clampMaxWidth(
        initialStyle?.maxWidth ?? DEFAULT_SUBTITLE_MAX_WIDTH,
      ),
      localVerticalMargin: clampVerticalMargin(
        initialStyle?.verticalMargin ?? DEFAULT_SUBTITLE_VERTICAL_MARGIN,
      ),
      baseCues: [],
      status: "idle",
      mediaKey: getVideoSourceKey(video),
      dockMode,
      positionedContainer,
      closeMenu,
      cleanupListeners: () => {
        clearCloseMenuTimer();
        clearLongPressTimer();
        clearSuppressClickTimer();
        detachOutsideListeners();
        host.removeEventListener("mouseenter", onHostMenuMouseEnter);
        host.removeEventListener("mouseleave", onHostMenuMouseLeave);
        menuRefs.menu.removeEventListener("mouseenter", onMenuMouseEnter);
        menuRefs.menu.removeEventListener("pointermove", onMenuPointerMove);
        menuRefs.menu.removeEventListener("mouseleave", onMenuMouseLeave);
        video.removeEventListener("emptied", onSourceChange);
        video.removeEventListener("loadstart", onSourceChange);
      },
    };
    applyButtonVisual(state, "idle");
    mounted.set(video, state);

    const requestAsr = (force: boolean): void => {
      if (!hasAsrConfigured || disposed || mounted.get(video) !== state || !video.isConnected) return;
      const requestMediaKey = getVideoSourceKey(video);
      state.mediaKey = requestMediaKey;
      const previousStatus = state.baseCues.length ? state.status : "idle";
      state.status = "busy";
      applyButtonVisual(state, "busy", force);
      syncHostVisibility(video, state);

      const helper = getByokVideo();
      const mediaInfo = helper?.extractVideoMediaInfo?.(video) ?? {
        mediaUrl: video.currentSrc || video.src || "",
        referer: window.location.href,
        userAgent: navigator.userAgent,
      };

      try {
        const port = chrome.runtime.connect({ name: "byok-asr-req" });
        activePorts.add(port);
        state.activePort = port;
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          activePorts.delete(port);
          if (state.activePort === port) state.activePort = undefined;
          try {
            port.disconnect();
          } catch {
            // ignore
          }
        };

        port.onMessage.addListener((raw: unknown) => {
          finish();
          if (disposed || mounted.get(video) !== state || !video.isConnected) {
            return;
          }
          if (
            state.mediaKey !== requestMediaKey ||
            getVideoSourceKey(video) !== requestMediaKey
          ) {
            resetVideoStateIfSourceChanged(video, state);
            return;
          }
          const res = raw as
            | {
                ok?: boolean;
                subtitleItems?: Array<{
                  start: number;
                  end: number;
                  text: string;
                }>;
                fromCache?: boolean;
                error?: string;
              }
            | undefined;
          if (
            !res?.ok ||
            !Array.isArray(res.subtitleItems) ||
            !res.subtitleItems.length
          ) {
            state.status = previousStatus === "busy" ? "idle" : previousStatus;
            applyButtonVisual(state, state.status);
            syncHostVisibility(video, state);
            showSubtitleNotice(
              res?.error || t("subtitle.asrFailed"),
              true,
            );
            return;
          }
          state.baseCues = res.subtitleItems.map((it, idx) => ({
            id: `asr-${idx}`,
            start: Number(it.start) || 0,
            end: Number(it.end) || 0,
            text: String(it.text || "").trim(),
          }));
          opts.onTrackReady(video, state.baseCues);
          state.status = "active";
          applyButtonVisual(state, "active");
          syncHostVisibility(video, state);
          showSubtitleNotice(
            t("subtitle.asrLoaded", {
              count: String(state.baseCues.length),
              cached: res.fromCache ? t("subtitle.asrCachedTag") : "",
            }),
          );
        });

        port.onDisconnect.addListener(() => {
          if (!settled) {
            finish();
            if (disposed || mounted.get(video) !== state || !video.isConnected) {
              return;
            }
            if (
              state.mediaKey !== requestMediaKey ||
              getVideoSourceKey(video) !== requestMediaKey
            ) {
              resetVideoStateIfSourceChanged(video, state);
              return;
            }
            state.status = previousStatus === "busy" ? "idle" : previousStatus;
            applyButtonVisual(state, state.status);
            syncHostVisibility(video, state);
          }
        });

        port.postMessage({
          url: window.location.href,
          mediaUrl: mediaInfo.mediaUrl || "",
          referer: mediaInfo.referer || window.location.href,
          userAgent: mediaInfo.userAgent || navigator.userAgent,
          force,
        });
      } catch (err) {
        state.status = previousStatus === "busy" ? "idle" : previousStatus;
        applyButtonVisual(state, state.status);
        syncHostVisibility(video, state);
        showSubtitleNotice(
          err instanceof Error ? err.message : t("subtitle.asrDisconnected"),
          true,
        );
      }
    };

    const runPrimaryButtonAction = (forceAsr: boolean): void => {
      resetVideoStateIfSourceChanged(video, state);
      if (state.status === "busy") return;

      if (forceAsr) {
        requestAsr(true);
        return;
      }

      if (opts.hasNativeSession?.(video)) {
        const nextVisible = !(
          opts.isSessionVisible?.(video) ?? state.status === "active"
        );
        if (opts.onToggleVisibility?.(video, nextVisible)) {
          state.status = nextVisible ? "active" : "hidden";
          applyButtonVisual(state, state.status);
          syncHostVisibility(video, state);
          showSubtitleNotice(
            nextVisible
              ? t("subtitle.asrRestoredNotice")
              : t("subtitle.asrHiddenNotice"),
          );
          return;
        }
      }

      if (state.status === "active" && state.baseCues.length) {
        opts.onToggleVisibility?.(video, false);
        state.status = "hidden";
        applyButtonVisual(state, "hidden");
        syncHostVisibility(video, state);
        showSubtitleNotice(t("subtitle.asrHiddenNotice"));
        return;
      }

      if (state.status === "hidden" && state.baseCues.length) {
        const restored = opts.onToggleVisibility?.(video, true) ?? false;
        if (!restored) {
          opts.onTrackReady(video, state.baseCues);
        }
        state.status = "active";
        applyButtonVisual(state, "active");
        syncHostVisibility(video, state);
        showSubtitleNotice(t("subtitle.asrRestoredNotice"));
        return;
      }

      if (!opts.hasNativeSession && opts.onToggleVisibility) {
        const nextVisible = state.status === "hidden";
        if (opts.onToggleVisibility(video, nextVisible)) {
          state.status = nextVisible ? "active" : "hidden";
          applyButtonVisual(state, state.status);
          syncHostVisibility(video, state);
          showSubtitleNotice(
            nextVisible
              ? t("subtitle.asrRestoredNotice")
              : t("subtitle.asrHiddenNotice"),
          );
          return;
        }
      }

      if (opts.tryActivateNativeSubtitles) {
        const probeResult = opts.tryActivateNativeSubtitles(video);
        if (typeof probeResult === "boolean") {
          if (opts.hasNativeSession?.(video)) {
            const visible = opts.isSessionVisible?.(video) ?? true;
            state.status = visible ? "active" : "hidden";
            applyButtonVisual(state, state.status);
            syncHostVisibility(video, state);
            return;
          }
          if (probeResult) {
            return;
          }
          if (hasAsrConfigured) {
            requestAsr(false);
          }
          return;
        }

        const requestMediaKey = getVideoSourceKey(video);
        state.mediaKey = requestMediaKey;
        const previousStatus = state.baseCues.length ? state.status : "idle";
        state.status = "busy";
        applyButtonVisual(state, "busy", false);
        syncHostVisibility(video, state);

        void probeResult
          .then((activated) => {
            if (disposed || mounted.get(video) !== state || !video.isConnected) {
              return;
            }
            if (
              state.mediaKey !== requestMediaKey ||
              getVideoSourceKey(video) !== requestMediaKey
            ) {
              resetVideoStateIfSourceChanged(video, state);
              return;
            }
            if (opts.hasNativeSession?.(video)) {
              const visible = opts.isSessionVisible?.(video) ?? true;
              state.status = visible ? "active" : "hidden";
              applyButtonVisual(state, state.status);
              syncHostVisibility(video, state);
              return;
            }
            if (activated) {
              state.status = previousStatus;
              applyButtonVisual(state, state.status);
              syncHostVisibility(video, state);
              return;
            }
            state.status = previousStatus;
            if (hasAsrConfigured) {
              requestAsr(false);
            } else {
              applyButtonVisual(state, state.status);
              syncHostVisibility(video, state);
            }
          })
          .catch(() => {
            if (disposed || mounted.get(video) !== state || !video.isConnected) {
              return;
            }
            if (
              state.mediaKey !== requestMediaKey ||
              getVideoSourceKey(video) !== requestMediaKey
            ) {
              resetVideoStateIfSourceChanged(video, state);
              return;
            }
            state.status = previousStatus;
            if (hasAsrConfigured) {
              requestAsr(false);
            } else {
              applyButtonVisual(state, state.status);
              syncHostVisibility(video, state);
            }
          });
        return;
      }

      if (hasAsrConfigured) {
        requestAsr(false);
      }
    };

    // Single click on icon button keeps exact existing behavior
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      if (suppressNextClick) {
        suppressNextClick = false;
        if (!suppressNextContextMenu) clearSuppressClickTimer();
        return;
      }
      runPrimaryButtonAction(e.shiftKey);
    });

    // Right-click on icon button opens/toggles quick popover cleanly
    btn.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      clearLongPressTimer();
      if (suppressNextContextMenu) {
        suppressNextContextMenu = false;
        if (!suppressNextClick) clearSuppressClickTimer();
        return;
      }
      if (state.menuOpen && state.menuOpenSource === "explicit") {
        closeMenu();
      } else {
        openMenu("explicit");
      }
    });

    // Touch long-press (~450ms) on icon button opens/toggles quick popover
    const startLongPress = (clientX: number, clientY: number): void => {
      if (longPressTimer !== undefined) return;
      longPressOrigin = { x: clientX, y: clientY };
      longPressTimer = setTimeout(() => {
        longPressTimer = undefined;
        longPressOrigin = null;
        suppressNextClick = true;
        suppressNextContextMenu = true;
        clearSuppressClickTimer();
        suppressClickTimer = setTimeout(() => {
          suppressClickTimer = undefined;
          suppressNextClick = false;
          suppressNextContextMenu = false;
        }, 500);
        if (state.menuOpen && state.menuOpenSource === "explicit") {
          closeMenu();
        } else {
          openMenu("explicit");
        }
      }, LONG_PRESS_MS);
    };

    const checkLongPressMove = (clientX: number, clientY: number): void => {
      if (!longPressOrigin) return;
      if (
        Math.hypot(clientX - longPressOrigin.x, clientY - longPressOrigin.y) >
        LONG_PRESS_MOVE_TOLERANCE_PX
      ) {
        clearLongPressTimer();
      }
    };

    btn.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "touch") {
        startLongPress(e.clientX, e.clientY);
      }
    });
    btn.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch") {
        checkLongPressMove(e.clientX, e.clientY);
      }
    });
    btn.addEventListener("pointerup", clearLongPressTimer);
    btn.addEventListener("pointercancel", clearLongPressTimer);
    btn.addEventListener(
      "touchstart",
      (e) => {
        const touch = e.touches[0];
        if (e.touches.length === 1 && touch) {
          startLongPress(touch.clientX, touch.clientY);
        } else {
          clearLongPressTimer();
        }
      },
      { passive: true },
    );
    btn.addEventListener(
      "touchmove",
      (e) => {
        const touch = e.touches[0];
        if (touch) checkLongPressMove(touch.clientX, touch.clientY);
      },
      { passive: true },
    );
    btn.addEventListener("touchend", clearLongPressTimer);
    btn.addEventListener("touchcancel", clearLongPressTimer);

    // Event isolation inside popover so player hotkeys/click/fullscreen never trigger
    for (const evtName of [
      "click",
      "dblclick",
      "mousedown",
      "pointerdown",
      "mouseup",
      "pointerup",
      "keydown",
      "keyup",
      "contextmenu",
    ] as const) {
      menuRefs.menu.addEventListener(evtName, (e) => {
        e.stopPropagation();
        if (evtName === "keydown" && (e as KeyboardEvent).key === "Escape") {
          e.preventDefault();
          closeMenu();
        }
      });
    }

    // Section 1: Display mode segmented buttons
    for (const [modeKey, modeBtn] of Object.entries(
      menuRefs.modeButtons,
    ) as Array<[SubtitleDisplayMode, HTMLButtonElement]>) {
      modeBtn.addEventListener("click", (e) => {
        e.preventDefault();
        state.localMode = modeKey;
        opts.onStylePatch?.({ mode: modeKey });
        syncMenuUi(video, state);
      });
    }

    // Section 2: Font size - / +
    const adjustFontSize = (delta: number): void => {
      const current = getEffectiveStyle(state).fontSize;
      const next = clampFontSize(current + delta);
      if (next === current) return;
      state.localFontSize = next;
      opts.onStylePatch?.({ fontSize: next });
      syncMenuUi(video, state);
    };

    menuRefs.fontDecBtn.addEventListener("click", (e) => {
      e.preventDefault();
      adjustFontSize(-FONT_SIZE_STEP);
    });
    menuRefs.fontIncBtn.addEventListener("click", (e) => {
      e.preventDefault();
      adjustFontSize(FONT_SIZE_STEP);
    });

    // Section 2b: Line width - / +
    const adjustMaxWidth = (delta: number): void => {
      const current = getEffectiveStyle(state).maxWidth;
      const next = clampMaxWidth(current + delta);
      if (next === current) return;
      state.localMaxWidth = next;
      opts.onStylePatch?.({ maxWidth: next });
      syncMenuUi(video, state);
    };

    menuRefs.widthDecBtn.addEventListener("click", (e) => {
      e.preventDefault();
      adjustMaxWidth(-MAX_WIDTH_STEP);
    });
    menuRefs.widthIncBtn.addEventListener("click", (e) => {
      e.preventDefault();
      adjustMaxWidth(MAX_WIDTH_STEP);
    });

    // Section 2c: Vertical height / margin - / +
    const adjustVerticalMargin = (delta: number): void => {
      const current = getEffectiveStyle(state).verticalMargin;
      const next = clampVerticalMargin(current + delta);
      if (next === current) return;
      state.localVerticalMargin = next;
      opts.onStylePatch?.({ verticalMargin: next, offsetY: 0 });
      syncMenuUi(video, state);
    };

    menuRefs.marginDecBtn.addEventListener("click", (e) => {
      e.preventDefault();
      adjustVerticalMargin(-VERTICAL_MARGIN_STEP);
    });
    menuRefs.marginIncBtn.addEventListener("click", (e) => {
      e.preventDefault();
      adjustVerticalMargin(VERTICAL_MARGIN_STEP);
    });

    // Section 3: Quick action buttons
    menuRefs.toggleActionBtn.addEventListener("click", (e) => {
      e.preventDefault();
      closeMenu();
      runPrimaryButtonAction(false);
    });
    menuRefs.exportSrtBtn.addEventListener("click", (e) => {
      e.preventDefault();
      if (menuRefs.exportSrtBtn.disabled) return;
      closeMenu();
      opts.onExportSrt?.(video);
    });
    menuRefs.forceAsrBtn.addEventListener("click", (e) => {
      e.preventDefault();
      if (!hasAsrConfigured || state.status === "busy") return;
      closeMenu();
      requestAsr(true);
    });

    if (controlBar) {
      placeHostInControlBar(host, controlBar);
    } else if (floatingContainer) {
      floatingContainer.append(host);
      attachFloatingHover(floatingContainer, state);
    }
    syncHostVisibility(video, state);
  };

  const onFullscreenChange = (): void => {
    if (disposed) return;
    for (const [video, state] of mounted) {
      state.closeMenu();
      if (!video.isConnected) {
        unmountVideo(video, state);
        continue;
      }
      syncMountContainer(video, state);
    }
  };

  const scanVideos = (): void => {
    if (disposed) return;
    for (const [video, state] of mounted) {
      if (!video.isConnected || isDecorativeLoopVideo(video)) {
        unmountVideo(video, state);
      } else {
        resetVideoStateIfSourceChanged(video, state);
        syncMountContainer(video, state);
      }
    }

    const helper = getByokVideo();
    const curated = getCuratedVideoSiteMount(window.location.hostname);
    const seen = new Set<HTMLVideoElement>();
    const videos: HTMLVideoElement[] = [];

    if (curated?.videoSelector) {
      try {
        for (const el of document.querySelectorAll<HTMLVideoElement>(
          curated.videoSelector,
        )) {
          if (el.nodeName === "VIDEO" && !seen.has(el)) {
            seen.add(el);
            videos.push(el);
          }
        }
      } catch {
        // Ignore invalid selector and fall back to generic query.
      }
    }

    for (const v of document.querySelectorAll("video")) {
      if (!seen.has(v)) {
        seen.add(v);
        videos.push(v);
      }
    }

    for (const v of videos) {
      if (isDecorativeLoopVideo(v)) continue;
      const playable = helper?.isPlayableVideoElement
        ? helper.isPlayableVideoElement(v)
        : v.getBoundingClientRect().width >= 200 &&
          v.getBoundingClientRect().height >= 120;
      if (playable) {
        mountButtonOnVideo(v);
      }
    }
  };

  let scanTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleScan = (): void => {
    if (disposed || scanTimer !== undefined) return;
    scanTimer = setTimeout(() => {
      scanTimer = undefined;
      scanVideos();
    }, 250);
  };

  const onMediaEvent = (event: Event): void => {
    if (event.target instanceof HTMLVideoElement) {
      scheduleScan();
    }
  };

  const onRouteChange = (): void => {
    for (const [video, state] of mounted) {
      state.closeMenu();
      resetVideoStateIfSourceChanged(video, state);
    }
    if (mounted.size > 0 || document.getElementsByTagName("video").length > 0) {
      scheduleScan();
    }
  };

  let observer: MutationObserver | undefined;
  if (typeof MutationObserver !== "undefined" && document.documentElement) {
    observer = new MutationObserver((records) => {
      if (disposed) return;
      let needsControlBarWatch = false;
      for (const state of mounted.values()) {
        if (state.dockMode === "floating" || !state.host.isConnected) {
          needsControlBarWatch = true;
          break;
        }
      }
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (needsControlBarWatch && nodeContainsControlBar(node)) {
            if (scanTimer !== undefined) {
              clearTimeout(scanTimer);
              scanTimer = undefined;
            }
            scanVideos();
            return;
          }
          if (nodeContainsVideo(node)) {
            scheduleScan();
            return;
          }
        }
        if (mounted.size > 0 && record.removedNodes.length > 0) {
          scheduleScan();
          return;
        }
      }
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }

  document.addEventListener("fullscreenchange", onFullscreenChange);
  document.addEventListener("webkitfullscreenchange", onFullscreenChange);
  document.addEventListener("loadedmetadata", onMediaEvent, true);
  document.addEventListener("play", onMediaEvent, true);
  window.addEventListener("popstate", onRouteChange);
  window.addEventListener("hashchange", onRouteChange);
  window.addEventListener("yt-navigate-finish", onRouteChange);
  scanVideos();

  const dispose: AsrOverlayDisposer = () => {
    disposed = true;
    if (scanTimer !== undefined) {
      clearTimeout(scanTimer);
      scanTimer = undefined;
    }
    observer?.disconnect();
    document.removeEventListener("fullscreenchange", onFullscreenChange);
    document.removeEventListener("webkitfullscreenchange", onFullscreenChange);
    document.removeEventListener("loadedmetadata", onMediaEvent, true);
    document.removeEventListener("play", onMediaEvent, true);
    window.removeEventListener("popstate", onRouteChange);
    window.removeEventListener("hashchange", onRouteChange);
    window.removeEventListener("yt-navigate-finish", onRouteChange);
    for (const port of activePorts) {
      try {
        port.disconnect();
      } catch {
        // ignore
      }
    }
    activePorts.clear();
    for (const [video, state] of [...mounted]) {
      unmountVideo(video, state);
    }
  };

  dispose.syncVideo = (media: HTMLMediaElement) => {
    if (disposed || !(media instanceof HTMLVideoElement)) return;
    const state = mounted.get(media);
    if (state) {
      resetVideoStateIfSourceChanged(media, state);
      syncHostVisibility(media, state);
    } else if (media.isConnected) {
      scheduleScan();
    }
  };

  dispose.syncAll = () => {
    if (disposed) return;
    for (const [video, state] of mounted) {
      resetVideoStateIfSourceChanged(video, state);
      syncHostVisibility(video, state);
    }
  };

  dispose.setHasAsrConfigured = (configured: boolean) => {
    if (disposed || hasAsrConfigured === configured) return;
    hasAsrConfigured = configured;
    for (const [video, state] of mounted) {
      syncHostVisibility(video, state);
    }
  };

  return dispose;
}
