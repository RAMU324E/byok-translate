import {
  DEFAULT_SUBTITLE_MAX_WIDTH,
  DEFAULT_SUBTITLE_VERTICAL_MARGIN,
  SUBTITLE_MAX_WIDTH_MAX,
  SUBTITLE_MAX_WIDTH_MIN,
  SUBTITLE_VERTICAL_MARGIN_MAX,
  SUBTITLE_VERTICAL_MARGIN_MIN,
  type BilingualSubtitleCue,
  type SubtitleConfig,
} from "../../../shared/subtitle-types";

export const NATIVE_DOM_CAPTION_SELECTORS: readonly string[] = [
  // YouTube
  ".ytp-caption-window-container",
  ".caption-window",
  // Netflix
  ".player-timedtext",
  // Bilibili
  ".bpx-player-subtitle-panel-text",
  ".bpx-player-subtitle-wrap",
  ".bilibili-player-video-subtitle",
  // Prime Video
  ".atvwebplayersdk-captions-overlay",
  // Disney+
  ".dss-hls-subtitle-overlay",
  // HBO Max / Shaka
  '[data-testid="CueBoxContainer"]',
  ".shaka-text-container",
  // Hulu
  ".CaptionBox",
  // Video.js / Udemy / Coursera
  ".vjs-text-track-display",
  '[data-purpose="captions-cue-text"]',
  // Vimeo
  ".vp-captions",
  // Twitch
  ".player-captions-container",
  // JW Player
  ".jw-captions",
  // Plyr
  ".plyr__captions",
  // Bitmovin
  ".bmpui-ui-subtitle-overlay",
  ".bmpui-ui-viu-subtitle-overlay",
  // edX / Vidstack / Kaltura
  ".closed-captions",
  ".vds-captions",
  ".playkit-subtitles",
];

const NATIVE_CAPTIONS_STYLE_ATTR = "hide-native-captions";
const NATIVE_CAPTIONS_HTML_ATTR = "data-imt-hide-native-captions";
const NATIVE_CUE_MEDIA_ATTR = "data-imt-hide-cue";

const NATIVE_DOM_CAPTION_HIDE_CSS = `${NATIVE_DOM_CAPTION_SELECTORS.map(
  (selector) => `html[${NATIVE_CAPTIONS_HTML_ATTR}="true"] ${selector}`,
).join(",\n")} {\n  opacity: 0 !important;\n  visibility: hidden !important;\n  pointer-events: none !important;\n}\nvideo[${NATIVE_CUE_MEDIA_ATTR}="true"]::cue {\n  opacity: 0 !important;\n  color: transparent !important;\n  background: transparent !important;\n  text-shadow: none !important;\n}`;

const PLAYER_ROOT_SELECTORS =
  ".html5-video-player, .bpx-player-container, .bilibili-player-area, .video-js, .vp-player-inner, .video-player, .plyr, .jwplayer";

const CONTROL_BAR_CANDIDATE_SELECTORS: readonly string[] = [
  '[class*="group/controls"]',
  ".bpx-player-control-wrap",
  ".bpx-player-control-bottom",
  ".vp-controls",
  ".player-controls",
  ".plyr__controls",
  ".jw-controlbar",
  '[role="group"]:has([role="slider"])',
  '[role="slider"]',
];

const CONTROL_BAR_CLEARANCE_GAP_PX = 10;
const CONTROL_BAR_MAX_RATIO = 0.36;
const DRAG_THRESHOLD_PX = 3;
const DRAG_CLICK_SUPPRESS_MS = 400;
const YOUTUBE_CAPTION_Z_INDEX = "41";
const OVERLAY_DEFAULT_Z_INDEX = "2147483646";

function clampSubtitleMaxWidth(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_SUBTITLE_MAX_WIDTH;
  }
  return Math.max(
    SUBTITLE_MAX_WIDTH_MIN,
    Math.min(SUBTITLE_MAX_WIDTH_MAX, Math.round(value)),
  );
}

function clampSubtitleVerticalMargin(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_SUBTITLE_VERTICAL_MARGIN;
  }
  return Math.max(
    SUBTITLE_VERTICAL_MARGIN_MIN,
    Math.min(SUBTITLE_VERTICAL_MARGIN_MAX, Math.round(value)),
  );
}

function isElementLayoutPresent(
  element: Element,
  stopAt: Element | null,
): boolean {
  const view = element.ownerDocument?.defaultView ?? window;
  let current: Element | null = element;
  while (current) {
    try {
      const style = view.getComputedStyle(current);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        style.visibility === "collapse"
      ) {
        return false;
      }
    } catch {
      // Detached or unsupported node; assume present unless hidden attr is set.
    }
    if ((current as HTMLElement).hidden || current.getAttribute("aria-hidden") === "true") {
      return false;
    }
    if (current === stopAt) break;
    current = current.parentElement;
  }
  return true;
}

function isElementVisiblyRendered(
  element: Element,
  stopAt: Element | null,
): boolean {
  const view = element.ownerDocument?.defaultView ?? window;
  let current: Element | null = element;
  while (current) {
    try {
      const style = view.getComputedStyle(current);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        style.visibility === "collapse"
      ) {
        return false;
      }
      const opacity = Number.parseFloat(style.opacity);
      if (Number.isFinite(opacity) && opacity <= 0.05) {
        return false;
      }
    } catch {
      // Detached or unsupported node; assume visible unless hidden attr is set.
    }
    if ((current as HTMLElement).hidden || current.getAttribute("aria-hidden") === "true") {
      return false;
    }
    if (current === stopAt) break;
    current = current.parentElement;
  }
  return true;
}

function findPlayerRootForMedia(media: HTMLMediaElement): Element | null {
  try {
    const known = media.closest(PLAYER_ROOT_SELECTORS);
    if (known) return known;
  } catch {
    // Ignore selector errors.
  }
  const doc = media.ownerDocument ?? document;
  const mediaRect = media.getBoundingClientRect();
  let best: Element | null = media.parentElement;
  let current = media.parentElement;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if (current === doc.body || current === doc.documentElement) break;
    const rect = current.getBoundingClientRect();
    if (
      mediaRect.height > 0 &&
      rect.height > Math.max(mediaRect.height * 1.35, mediaRect.height + 120)
    ) {
      break;
    }
    best = current;
    current = current.parentElement;
  }
  return best;
}

const nativeDomSuppressionCounts = new WeakMap<Document, number>();

function acquireNativeDomCaptionSuppression(doc: Document): void {
  const next = (nativeDomSuppressionCounts.get(doc) ?? 0) + 1;
  nativeDomSuppressionCounts.set(doc, next);
  doc.documentElement?.setAttribute(NATIVE_CAPTIONS_HTML_ATTR, "true");
  const existing = doc.querySelector<HTMLStyleElement>(
    `style[data-imt="${NATIVE_CAPTIONS_STYLE_ATTR}"]`,
  );
  if (!existing) {
    const mountTarget = doc.head ?? doc.documentElement;
    if (mountTarget) {
      const style = doc.createElement("style");
      style.dataset.imt = NATIVE_CAPTIONS_STYLE_ATTR;
      style.textContent = NATIVE_DOM_CAPTION_HIDE_CSS;
      mountTarget.appendChild(style);
    }
  }
}

function releaseNativeDomCaptionSuppression(doc: Document): void {
  const prev = nativeDomSuppressionCounts.get(doc) ?? 0;
  const next = Math.max(0, prev - 1);
  if (next === 0) {
    nativeDomSuppressionCounts.delete(doc);
    doc.documentElement?.removeAttribute(NATIVE_CAPTIONS_HTML_ATTR);
    doc
      .querySelector(`style[data-imt="${NATIVE_CAPTIONS_STYLE_ATTR}"]`)
      ?.remove();
  } else {
    nativeDomSuppressionCounts.set(doc, next);
  }
}

/** Check whether `node` is a descendant of `root`, traversing open/closed shadow hosts. */
export function isDescendantThroughShadow(
  root: Node,
  node: Node | null,
): boolean {
  let current: Node | null = node;
  while (current) {
    if (current === root) return true;
    current =
      current.parentNode ??
      (current.nodeType === 11 ? (current as ShadowRoot).host : null);
  }
  return false;
}

function getFullscreenElement(doc: Document): Element | null {
  return (
    doc.fullscreenElement ??
    (doc as Document & { webkitFullscreenElement?: Element | null })
      .webkitFullscreenElement ??
    null
  );
}

export interface SubtitleRendererOptions {
  experimental?: boolean;
  experimentalLabel?: string;
  onStyleChange?(style: SubtitleConfig): void;
  onClose?(): void;
}

/** Convert a six-digit CSS hex color and opacity to rgba. */
export function hexToRgba(hex: string, opacity: number): string {
  const match = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
  if (!match) return `rgba(8, 8, 8, ${Math.min(1, Math.max(0, opacity))})`;
  return `rgba(${Number.parseInt(match[1], 16)}, ${Number.parseInt(match[2], 16)}, ${Number.parseInt(match[3], 16)}, ${Math.min(1, Math.max(0, opacity))})`;
}

/** Shadow-DOM subtitle overlay anchored to one video or audio timeline. */
export class SubtitleRenderer {
  readonly host: HTMLElement;

  private readonly root: ShadowRoot;
  private readonly box: HTMLElement;
  private readonly closeButton: HTMLButtonElement;
  private readonly sourceLine: HTMLElement;
  private readonly translationLine: HTMLElement;
  private readonly badge: HTMLElement;
  private readonly nativeTrackModes = new Map<TextTrack, TextTrackMode>();
  private readonly resizeObserver?: ResizeObserver;
  private controlBarObserver?: MutationObserver;
  private observedPlayerRoot: Element | null = null;
  private observedControlEl: Element | null = null;
  private cues: readonly BilingualSubtitleCue[] = [];
  private style: SubtitleConfig;
  private playerFontScale = 1;
  private hostScaleX = 1;
  private hostScaleY = 1;
  private lastHostHeight = 0;
  private controlBarClearance = 0;
  private validFrom = Number.NaN;
  private validUntil = Number.NaN;
  private lastRenderKey = "";
  private frame?: number;
  private placementFrame?: number;
  private visible = true;
  private disposed = false;
  private nativeCaptionsSuppressed = false;
  private displayedOffsetFromBaseY = 0;
  private suppressNextClick = false;
  private suppressClickTimer?: ReturnType<typeof setTimeout>;
  private drag?: {
    pointerId: number;
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
    originalOffsetX: number;
    originalOffsetY: number;
    active: boolean;
    movedY: boolean;
  };

  constructor(
    private readonly media: HTMLMediaElement,
    style: SubtitleConfig,
    private readonly options: SubtitleRendererOptions = {},
  ) {
    this.style = { ...style };
    this.host = document.createElement("div");
    this.host.dataset.imt = "subtitle-overlay";
    this.host.style.cssText =
      "position:fixed;pointer-events:none;z-index:2147483646;overflow:hidden;";
    this.root = this.host.attachShadow({ mode: "open" });

    const sheet = document.createElement("style");
    sheet.textContent = `
      :host { all: initial; }
      .frame { position: absolute; inset: 0; pointer-events: none; font-family: system-ui, sans-serif; }
      .caption { position: absolute; left: 50%; transform: translateX(-50%); width: max-content; max-width: 90%; box-sizing: border-box; border-radius: 6px; padding: .24em .55em; text-align: center; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.35; text-shadow: 0 1px 2px #000; pointer-events: auto; cursor: move; user-select: none; touch-action: none; transition: bottom 160ms ease, transform 160ms ease; }
      .caption[data-dragging="true"] { transition: none; }
      .caption[hidden] { display: none; }
      .source, .translation { display: block; }
      .source[hidden], .translation[hidden] { display: none; }
      .badge { position: absolute; right: 6px; top: -20px; border-radius: 3px; padding: 1px 4px; background: #b45309; color: white; font: 10px/1.4 system-ui, sans-serif; }
      .badge[hidden] { display: none; }
      .close-btn { position: absolute; top: -10px; right: -10px; width: 20px; height: 20px; border: 1px solid rgba(255, 255, 255, 0.25); border-radius: 999px; padding: 0; background: rgba(20, 20, 20, 0.85); color: #fff; font: 600 13px/18px system-ui, sans-serif; text-align: center; cursor: pointer; opacity: 0; transition: opacity 150ms ease, background 150ms ease; pointer-events: auto; }
      .caption:hover .close-btn, .close-btn:focus-visible { opacity: 1; }
      .close-btn:hover { background: rgba(181, 73, 53, 0.95); }
    `;
    const frame = document.createElement("div");
    frame.className = "frame";
    this.box = document.createElement("div");
    this.box.className = "caption";
    this.box.hidden = true;
    this.closeButton = document.createElement("button");
    this.closeButton.className = "close-btn";
    this.closeButton.type = "button";
    this.closeButton.title = "Hide subtitles";
    this.closeButton.setAttribute("aria-label", "Hide subtitles");
    this.closeButton.textContent = "×";
    this.badge = document.createElement("span");
    this.badge.className = "badge";
    this.badge.hidden = !options.experimental;
    this.badge.textContent = options.experimentalLabel ?? "Experimental";
    this.sourceLine = document.createElement("span");
    this.sourceLine.className = "source";
    this.translationLine = document.createElement("span");
    this.translationLine.className = "translation";
    this.box.append(
      this.closeButton,
      this.badge,
      this.sourceLine,
      this.translationLine,
    );
    frame.append(this.box);
    this.root.append(sheet, frame);
    document.documentElement.append(this.host);

    this.setNativeCaptionsSuppressed(true);
    this.applyStyle();
    this.updatePlacement();
    this.media.addEventListener("timeupdate", this.onTimeUpdate);
    this.media.addEventListener("seeking", this.onTimeUpdate);
    this.media.addEventListener("play", this.onPlay);
    this.media.addEventListener("pause", this.onPause);
    window.addEventListener("resize", this.onPlacementChange);
    window.addEventListener("scroll", this.onPlacementChange, {
      capture: true,
      passive: true,
    });
    document.addEventListener("fullscreenchange", this.onPlacementChange);
    document.addEventListener("webkitfullscreenchange", this.onPlacementChange);
    this.closeButton.addEventListener("pointerdown", this.onClosePointerDown);
    this.closeButton.addEventListener("click", this.onCloseClick);
    this.box.addEventListener("pointerdown", this.onPointerDown);
    this.box.addEventListener("click", this.onBoxClick);
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("pointercancel", this.onPointerCancel);
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.updatePlacement());
      this.resizeObserver.observe(media);
    }
    if (!this.media.paused && !this.media.ended) {
      this.startFrame();
    }
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.host.style.display = visible ? "" : "none";
    this.setNativeCaptionsSuppressed(visible);
    if (!visible) {
      if (this.drag) this.finishDrag(false);
      this.stopFrame();
      return;
    }
    this.updatePlacement();
    this.renderAt(this.media.currentTime, true);
    if (!this.media.paused && !this.media.ended) {
      this.startFrame();
    }
  }

  setNativeCaptionsSuppressed(suppressed: boolean): void {
    if (suppressed === this.nativeCaptionsSuppressed) return;
    this.nativeCaptionsSuppressed = suppressed;
    const doc = this.media.ownerDocument ?? document;
    const textTracks = this.media.textTracks;
    if (suppressed) {
      this.media.setAttribute(NATIVE_CUE_MEDIA_ATTR, "true");
      this.hideNativeTracks();
      if (textTracks && typeof textTracks.addEventListener === "function") {
        textTracks.addEventListener("addtrack", this.onTextTracksChanged);
        textTracks.addEventListener("change", this.onTextTracksChanged);
      }
      acquireNativeDomCaptionSuppression(doc);
    } else {
      this.media.removeAttribute(NATIVE_CUE_MEDIA_ATTR);
      if (textTracks && typeof textTracks.removeEventListener === "function") {
        textTracks.removeEventListener("addtrack", this.onTextTracksChanged);
        textTracks.removeEventListener("change", this.onTextTracksChanged);
      }
      this.restoreNativeTracks();
      releaseNativeDomCaptionSuppression(doc);
    }
  }

  setCues(cues: readonly BilingualSubtitleCue[]): void {
    this.cues = cues;
    this.validFrom = Number.NaN;
    this.validUntil = Number.NaN;
    this.lastRenderKey = "";
    this.renderAt(this.media.currentTime);
  }

  updateStyle(patch: Partial<SubtitleConfig>): void {
    const positionChanged =
      patch.position !== undefined && patch.position !== this.style.position;
    this.style = { ...this.style, ...patch };
    if (positionChanged) {
      this.updatePlacement();
    }
    this.applyStyle();
    this.lastRenderKey = "";
    this.renderAt(this.media.currentTime, true);
  }

  renderAt(currentTime: number, force = false): void {
    if (
      !force &&
      currentTime >= this.validFrom &&
      currentTime < this.validUntil
    ) {
      return;
    }

    const active: BilingualSubtitleCue[] = [];
    let validFrom = -Infinity;
    let validUntil = Infinity;
    for (const item of this.cues) {
      if (item.start <= currentTime && currentTime < item.end) {
        active.push(item);
        if (item.start > validFrom) validFrom = item.start;
        if (item.end < validUntil) validUntil = item.end;
      } else if (item.end <= currentTime) {
        if (item.end > validFrom) validFrom = item.end;
      } else if (item.start > currentTime) {
        if (item.start < validUntil) validUntil = item.start;
      }
    }
    this.validFrom = validFrom;
    this.validUntil = validUntil;

    const sourceText = active.map((cue) => cue.text).join("\n");
    const translatedParts = active
      .map((cue) => cue.translation)
      .filter((part): part is string => part !== undefined && part.length > 0);
    const translationText = translatedParts.join("\n");
    const renderKey = `${this.style.mode}\u0000${active.length}\u0000${sourceText}\u0000${translationText}`;
    if (!force && renderKey === this.lastRenderKey) return;
    this.lastRenderKey = renderKey;

    const hideSource = this.style.mode === "translation-only";
    const hideTranslation =
      this.style.mode === "source-only" || translationText.length === 0;
    const hasVisibleContent =
      (!hideSource && Boolean(sourceText)) ||
      (!hideTranslation && Boolean(translationText));
    this.box.hidden = !hasVisibleContent;
    if (!hasVisibleContent) return;

    this.sourceLine.textContent = sourceText;
    this.translationLine.textContent = translationText;
    this.sourceLine.hidden = hideSource;
    this.translationLine.hidden = hideTranslation;
    this.applyBottomPosition();
  }

  dispose(): void {
    this.disposed = true;
    this.stopFrame();
    if (this.placementFrame !== undefined) {
      cancelAnimationFrame(this.placementFrame);
      this.placementFrame = undefined;
    }
    this.resizeObserver?.disconnect();
    this.detachControlBarObservers();
    this.media.removeEventListener("timeupdate", this.onTimeUpdate);
    this.media.removeEventListener("seeking", this.onTimeUpdate);
    this.media.removeEventListener("play", this.onPlay);
    this.media.removeEventListener("pause", this.onPause);
    window.removeEventListener("resize", this.onPlacementChange);
    window.removeEventListener("scroll", this.onPlacementChange, true);
    document.removeEventListener("fullscreenchange", this.onPlacementChange);
    document.removeEventListener(
      "webkitfullscreenchange",
      this.onPlacementChange,
    );
    this.closeButton.removeEventListener("pointerdown", this.onClosePointerDown);
    this.closeButton.removeEventListener("click", this.onCloseClick);
    if (this.drag) this.finishDrag(false);
    if (this.suppressClickTimer !== undefined) {
      clearTimeout(this.suppressClickTimer);
      this.suppressClickTimer = undefined;
    }
    this.suppressNextClick = false;
    this.box.removeEventListener("pointerdown", this.onPointerDown);
    this.box.removeEventListener("click", this.onBoxClick);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("pointercancel", this.onPointerCancel);
    this.setNativeCaptionsSuppressed(false);
    this.host.remove();
  }

  private readonly onTimeUpdate = (): void => {
    this.renderAt(this.media.currentTime);
  };

  private readonly onPlay = (): void => {
    this.startFrame();
    this.onPlacementChange();
  };

  private readonly onPause = (): void => {
    this.stopFrame();
    this.onPlacementChange();
  };

  private readonly onPlacementChange = (): void => {
    if (this.disposed || this.placementFrame !== undefined) return;
    this.placementFrame = requestAnimationFrame(() => {
      this.placementFrame = undefined;
      if (!this.disposed) this.updatePlacement();
    });
  };

  private readonly onTextTracksChanged = (): void => {
    if (!this.nativeCaptionsSuppressed || this.disposed) return;
    this.hideNativeTracks();
  };

  private readonly onClosePointerDown = (event: PointerEvent): void => {
    event.stopPropagation();
  };

  private readonly onCloseClick = (event: MouseEvent): void => {
    event.stopPropagation();
    event.preventDefault();
    this.options.onClose?.();
  };

  private readonly onBoxClick = (event: MouseEvent): void => {
    if (!this.suppressNextClick) return;
    this.suppressNextClick = false;
    if (this.suppressClickTimer !== undefined) {
      clearTimeout(this.suppressClickTimer);
      this.suppressClickTimer = undefined;
    }
    event.stopPropagation();
    event.preventDefault();
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (this.suppressClickTimer !== undefined) {
      clearTimeout(this.suppressClickTimer);
      this.suppressClickTimer = undefined;
    }
    this.suppressNextClick = false;
    if (this.drag || event.button !== 0 || event.target === this.closeButton) {
      return;
    }
    const pointerId =
      typeof event.pointerId === "number" ? event.pointerId : -1;
    if (
      pointerId !== -1 &&
      typeof this.box.setPointerCapture === "function"
    ) {
      try {
        this.box.setPointerCapture(pointerId);
      } catch {
        // Synthetic or detached pointer events may reject capture.
      }
    }
    this.drag = {
      pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: this.style.offsetX,
      offsetY: this.displayedOffsetFromBaseY,
      originalOffsetX: this.style.offsetX,
      originalOffsetY: this.style.offsetY,
      active: false,
      movedY: false,
    };
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.drag) return;
    if (
      this.drag.pointerId !== -1 &&
      typeof event.pointerId === "number" &&
      event.pointerId !== this.drag.pointerId
    ) {
      return;
    }
    const dx = (event.clientX - this.drag.startX) / this.hostScaleX;
    const dy = (event.clientY - this.drag.startY) / this.hostScaleY;
    if (!this.drag.active) {
      if (Math.hypot(event.clientX - this.drag.startX, event.clientY - this.drag.startY) < DRAG_THRESHOLD_PX) return;
      this.drag.active = true;
      this.box.dataset.dragging = "true";
    }
    if (dy !== 0) {
      this.drag.movedY = true;
    }
    const rawX = this.drag.offsetX + dx;
    const bounds = this.getDragBounds();
    this.style.offsetX =
      Math.round(Math.min(bounds.maxX, Math.max(bounds.minX, rawX)) * 10) / 10;
    if (this.drag.movedY) {
      const rawY = this.drag.offsetY + dy;
      this.style.offsetY =
        Math.round(Math.min(bounds.maxY, Math.max(bounds.minY, rawY)) * 10) / 10;
    }
    this.applyStyle();
  };

  private finishDrag(commit: boolean): void {
    const drag = this.drag;
    if (!drag) return;
    if (
      drag.pointerId !== -1 &&
      typeof this.box.releasePointerCapture === "function"
    ) {
      try {
        if (this.box.hasPointerCapture?.(drag.pointerId) !== false) {
          this.box.releasePointerCapture(drag.pointerId);
        }
      } catch {
        // Pointer capture may already have been released.
      }
    }
    delete this.box.dataset.dragging;
    this.drag = undefined;
    if (!drag.active) return;
    if (commit) {
      this.suppressNextClick = true;
      if (this.suppressClickTimer !== undefined) {
        clearTimeout(this.suppressClickTimer);
      }
      this.suppressClickTimer = setTimeout(() => {
        this.suppressNextClick = false;
        this.suppressClickTimer = undefined;
      }, DRAG_CLICK_SUPPRESS_MS);
      this.applyStyle();
      this.options.onStyleChange?.({ ...this.style });
    } else {
      this.style.offsetX = drag.originalOffsetX;
      this.style.offsetY = drag.originalOffsetY;
      this.applyStyle();
    }
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!this.drag) return;
    if (
      this.drag.pointerId !== -1 &&
      typeof event.pointerId === "number" &&
      event.pointerId !== this.drag.pointerId
    ) {
      return;
    }
    this.finishDrag(true);
  };

  private readonly onPointerCancel = (event: PointerEvent): void => {
    if (!this.drag) return;
    if (
      this.drag.pointerId !== -1 &&
      typeof event.pointerId === "number" &&
      event.pointerId !== this.drag.pointerId
    ) {
      return;
    }
    this.finishDrag(false);
  };

  private getDragBounds(): {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  } {
    const hostRect = this.host.getBoundingClientRect();
    const parsedWidth = Number.parseFloat(this.host.style.width) || 0;
    const parsedHeight = Number.parseFloat(this.host.style.height) || 0;
    const hostWidth =
      hostRect.width / this.hostScaleX ||
      parsedWidth ||
      Math.max(200, window.innerWidth);
    const hostHeight =
      hostRect.height / this.hostScaleY ||
      parsedHeight ||
      Math.max(120, window.innerHeight);

    const boxRect = this.box.getBoundingClientRect();
    const boxWidth = Math.min(boxRect.width / this.hostScaleX || 0, hostWidth);
    const boxHeight = Math.min(boxRect.height / this.hostScaleY || 0, hostHeight);

    const marginRatio =
      clampSubtitleVerticalMargin(this.style.verticalMargin) / 100;
    const maxHalfX = Math.max(0, (hostWidth - boxWidth) / 2);
    let minY: number;
    let maxY: number;
    if (this.style.position === "top") {
      const anchorY = hostHeight * marginRatio;
      minY = -anchorY;
      maxY = Math.max(minY, hostHeight - anchorY - boxHeight);
    } else if (this.style.position === "center") {
      const anchorY = hostHeight * 0.46;
      minY = -anchorY;
      maxY = Math.max(minY, hostHeight - anchorY - boxHeight);
    } else {
      const bottomMargin = hostHeight * marginRatio;
      maxY = bottomMargin;
      minY = Math.min(maxY, -(hostHeight - bottomMargin - boxHeight));
    }

    return { minX: -maxHalfX, maxX: maxHalfX, minY, maxY };
  }

  private startFrame(): void {
    if (!this.visible || this.disposed) return;
    const tick = (): void => {
      if (!this.visible || this.disposed) {
        this.frame = undefined;
        return;
      }
      this.renderAt(this.media.currentTime);
      if (!this.media.paused && !this.media.ended) {
        this.frame = requestAnimationFrame(tick);
      } else {
        this.frame = undefined;
      }
    };
    this.stopFrame();
    tick();
  }

  private stopFrame(): void {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
  }

  private hideNativeTracks(): void {
    const textTracks = this.media.textTracks;
    if (!textTracks) return;
    for (let index = 0; index < textTracks.length; index += 1) {
      const track = textTracks[index];
      if (!track) continue;
      if (!this.nativeTrackModes.has(track)) {
        this.nativeTrackModes.set(track, track.mode);
      }
      if (track.mode !== "hidden") {
        try {
          track.mode = "hidden";
        } catch {
          // Some managed players expose a read-only TextTrack.
        }
      }
    }
  }

  private restoreNativeTracks(): void {
    for (const [track, mode] of this.nativeTrackModes) {
      try {
        track.mode = mode;
      } catch {
        // A detached native track may reject writes.
      }
    }
    this.nativeTrackModes.clear();
  }

  private applyFontSize(): void {
    const base = this.style.fontSize;
    const size = this.style.autoScaleFont ? Math.round(base * this.playerFontScale) : base;
    this.box.style.fontSize = `${Math.max(10, size)}px`;
  }

  private applyBottomPosition(): void {
    this.box.style.top = "";
    this.box.style.bottom = "";
    let effectiveOffsetY = this.style.offsetY;
    const marginPct = clampSubtitleVerticalMargin(this.style.verticalMargin);
    const boxHeight = this.box.hidden
      ? 0
      : this.box.getBoundingClientRect().height / this.hostScaleY || 0;
    if (this.style.position === "top") {
      this.box.style.top = `${marginPct}%`;
      if (this.lastHostHeight > 0) {
        const anchorY = this.lastHostHeight * (marginPct / 100);
        const minY = -anchorY;
        const maxY =
          boxHeight > 0
            ? Math.max(minY, this.lastHostHeight - anchorY - boxHeight)
            : Number.POSITIVE_INFINITY;
        effectiveOffsetY = Math.min(maxY, Math.max(minY, effectiveOffsetY));
      }
      this.displayedOffsetFromBaseY = effectiveOffsetY;
    } else if (this.style.position === "center") {
      this.box.style.top = "46%";
      if (this.lastHostHeight > 0 && boxHeight > 0) {
        const anchorY = this.lastHostHeight * 0.46;
        const minY = -anchorY;
        const maxY = Math.max(minY, this.lastHostHeight - anchorY - boxHeight);
        effectiveOffsetY = Math.min(maxY, Math.max(minY, effectiveOffsetY));
      }
      this.displayedOffsetFromBaseY = effectiveOffsetY;
    } else {
      const baseBottomPx =
        this.lastHostHeight > 0 ? this.lastHostHeight * (marginPct / 100) : 0;
      const restingBottomPx = baseBottomPx - this.style.offsetY;
      const needsClearance =
        (!this.drag || !this.drag.active || !this.drag.movedY) &&
        this.controlBarClearance > 0 &&
        (this.lastHostHeight <= 0
          ? this.style.offsetY >= 0
          : restingBottomPx < this.controlBarClearance);
      if (needsClearance) {
        const activeBottomPx = Math.round(this.controlBarClearance);
        this.box.style.bottom = `${activeBottomPx}px`;
        effectiveOffsetY = 0;
        if (this.lastHostHeight > 0 && boxHeight > 0) {
          const minY = Math.min(
            activeBottomPx,
            -(this.lastHostHeight - activeBottomPx - boxHeight),
          );
          effectiveOffsetY = Math.max(minY, 0);
        }
        const displayedBottomPx = activeBottomPx - effectiveOffsetY;
        this.displayedOffsetFromBaseY =
          Math.round((baseBottomPx - displayedBottomPx) * 10) / 10;
      } else {
        this.box.style.bottom = `${marginPct}%`;
        if (this.lastHostHeight > 0) {
          const maxY = baseBottomPx;
          const minY =
            boxHeight > 0
              ? Math.min(maxY, -(this.lastHostHeight - baseBottomPx - boxHeight))
              : Number.NEGATIVE_INFINITY;
          effectiveOffsetY = Math.min(maxY, Math.max(minY, effectiveOffsetY));
        }
        this.displayedOffsetFromBaseY = effectiveOffsetY;
      }
    }
    this.box.style.transform = `translate(-50%, ${effectiveOffsetY}px)`;
  }

  private applyStyle(): void {
    this.applyFontSize();
    this.box.style.maxWidth = `${clampSubtitleMaxWidth(this.style.maxWidth)}%`;
    this.box.style.backgroundColor = hexToRgba(
      this.style.backgroundColor,
      this.style.backgroundOpacity,
    );
    this.sourceLine.style.color = this.style.sourceColor;
    this.translationLine.style.color = this.style.translationColor;
    this.box.style.left = `calc(50% + ${this.style.offsetX}px)`;
    this.applyBottomPosition();
  }

  private detachControlBarObservers(): void {
    this.controlBarObserver?.disconnect();
    this.controlBarObserver = undefined;
    if (this.observedPlayerRoot) {
      this.observedPlayerRoot.removeEventListener("pointerenter", this.onPlacementChange);
      this.observedPlayerRoot.removeEventListener("pointerleave", this.onPlacementChange);
      this.observedPlayerRoot.removeEventListener("pointermove", this.onPlacementChange);
      this.observedPlayerRoot.removeEventListener("transitionend", this.onPlacementChange);
      this.observedPlayerRoot.removeEventListener("animationend", this.onPlacementChange);
      this.observedPlayerRoot = null;
    }
    if (this.observedControlEl) {
      this.observedControlEl.removeEventListener("transitionend", this.onPlacementChange);
      this.observedControlEl.removeEventListener("animationend", this.onPlacementChange);
      this.observedControlEl = null;
    }
  }

  private ensureControlBarObservers(playerRoot: Element | null, controlEl: Element | null): void {
    if (playerRoot === this.observedPlayerRoot && controlEl === this.observedControlEl) {
      return;
    }
    this.detachControlBarObservers();
    if (!playerRoot) return;
    this.observedPlayerRoot = playerRoot;
    this.observedControlEl = controlEl;
    playerRoot.addEventListener("pointerenter", this.onPlacementChange, { passive: true });
    playerRoot.addEventListener("pointerleave", this.onPlacementChange, { passive: true });
    playerRoot.addEventListener("pointermove", this.onPlacementChange, { passive: true });
    playerRoot.addEventListener("transitionend", this.onPlacementChange, { passive: true });
    playerRoot.addEventListener("animationend", this.onPlacementChange, { passive: true });
    if (controlEl && controlEl !== playerRoot) {
      controlEl.addEventListener("transitionend", this.onPlacementChange, { passive: true });
      controlEl.addEventListener("animationend", this.onPlacementChange, { passive: true });
    }
    if (typeof MutationObserver !== "undefined") {
      this.controlBarObserver = new MutationObserver(() => this.onPlacementChange());
      this.controlBarObserver.observe(playerRoot, {
        attributes: true,
        attributeFilter: ["class", "style"],
      });
      if (controlEl && controlEl !== playerRoot) {
        this.controlBarObserver.observe(controlEl, {
          attributes: true,
          attributeFilter: ["class", "style", "hidden", "aria-hidden"],
        });
      }
    }
  }

  private measureControlBarClearance(
    hostRect: DOMRect,
  ): { clearance: number; playerRoot: Element | null; controlEl: Element | null } {
    if (
      this.style.position !== "bottom" ||
      this.media instanceof HTMLAudioElement ||
      hostRect.height <= 0
    ) {
      return { clearance: 0, playerRoot: null, controlEl: null };
    }

    const maxClearance = hostRect.height * CONTROL_BAR_MAX_RATIO;

    // 1. YouTube player: mirrors native `.ytp-caption-window-bottom` autohide transitions.
    const ytPlayer = this.media.closest(".html5-video-player");
    if (ytPlayer) {
      const chromeBottom = ytPlayer.querySelector(".ytp-chrome-bottom");
      const progressBar = ytPlayer.querySelector(".ytp-progress-bar-container");
      const progressPadding = ytPlayer.querySelector(".ytp-progress-bar-padding");
      if (ytPlayer.classList.contains("ytp-autohide")) {
        return { clearance: 0, playerRoot: ytPlayer, controlEl: chromeBottom };
      }
      let barHeight = 0;
      for (const el of [chromeBottom, progressBar, progressPadding]) {
        if (!el || !isElementLayoutPresent(el, ytPlayer)) continue;
        const cr = el.getBoundingClientRect();
        if (cr.height > 0 && cr.top < hostRect.bottom) {
          barHeight = Math.max(barHeight, cr.height, hostRect.bottom - cr.top);
        }
      }
      if (barHeight <= 0) {
        barHeight = ytPlayer.classList.contains("ytp-big-mode") ? 80 : 60;
      }
      return {
        clearance: Math.min(maxClearance, barHeight + CONTROL_BAR_CLEARANCE_GAP_PX),
        playerRoot: ytPlayer,
        controlEl: chromeBottom,
      };
    }

    // 2. Video.js player: lifts above `.vjs-control-bar` while user is active or paused.
    const vjsPlayer = this.media.closest(".video-js");
    if (vjsPlayer) {
      const controlBar = vjsPlayer.querySelector(".vjs-control-bar");
      if (
        vjsPlayer.classList.contains("vjs-user-inactive") &&
        vjsPlayer.classList.contains("vjs-playing")
      ) {
        return { clearance: 0, playerRoot: vjsPlayer, controlEl: controlBar };
      }
      if (controlBar && isElementVisiblyRendered(controlBar, vjsPlayer)) {
        const cr = controlBar.getBoundingClientRect();
        if (cr.height > 0 && cr.top < hostRect.bottom) {
          const dist = Math.max(cr.height, hostRect.bottom - cr.top);
          return {
            clearance: Math.min(maxClearance, dist + CONTROL_BAR_CLEARANCE_GAP_PX),
            playerRoot: vjsPlayer,
            controlEl: controlBar,
          };
        }
      }
      return { clearance: 0, playerRoot: vjsPlayer, controlEl: controlBar };
    }

    // 3. Generic player bottom control bars (Bilibili, Vimeo, Twitch, Plyr, JW, X/Twitter, etc.).
    const playerRoot = findPlayerRootForMedia(this.media);
    if (!playerRoot) {
      return { clearance: 0, playerRoot: null, controlEl: null };
    }

    let fallbackControlEl: Element | null = null;
    for (const selector of CONTROL_BAR_CANDIDATE_SELECTORS) {
      let candidates: NodeListOf<Element>;
      try {
        candidates = playerRoot.querySelectorAll(selector);
      } catch {
        continue;
      }
      for (const candidate of candidates) {
        if (!fallbackControlEl) fallbackControlEl = candidate;
        if (!isElementVisiblyRendered(candidate, playerRoot)) {
          continue;
        }
        const cr = candidate.getBoundingClientRect();
        if (
          cr.height > 0 &&
          cr.top >= hostRect.top + hostRect.height * 0.5 &&
          cr.top < hostRect.bottom
        ) {
          const dist = Math.max(0, hostRect.bottom - cr.top);
          return {
            clearance: Math.min(maxClearance, dist + CONTROL_BAR_CLEARANCE_GAP_PX),
            playerRoot,
            controlEl: candidate,
          };
        }
      }
    }

    return { clearance: 0, playerRoot, controlEl: fallbackControlEl };
  }

  private updatePlacement(): void {
    const doc = this.media.ownerDocument ?? document;
    const fullscreen = getFullscreenElement(doc);
    const audioOnly = this.media instanceof HTMLAudioElement;
    const ytPlayer = !audioOnly
      ? this.media.closest(".html5-video-player")
      : null;
    let mountInYtPlayer = false;
    if (
      ytPlayer &&
      ytPlayer !== this.media &&
      (!fullscreen ||
        fullscreen === ytPlayer ||
        isDescendantThroughShadow(fullscreen, ytPlayer))
    ) {
      try {
        const pos = (doc.defaultView ?? window).getComputedStyle(ytPlayer).position;
        mountInYtPlayer =
          pos === "relative" ||
          pos === "absolute" ||
          pos === "fixed" ||
          pos === "sticky";
      } catch {
        mountInYtPlayer = false;
      }
    }
    const container = mountInYtPlayer
      ? ytPlayer!
      : fullscreen &&
          fullscreen !== this.media &&
          isDescendantThroughShadow(fullscreen, this.media)
        ? fullscreen
        : doc.documentElement;
    if (this.host.parentElement !== container) container.append(this.host);
    const rect = this.media.getBoundingClientRect();
    // Use the displayed player size, independent of stream resolution. Scale
    // two thirds of the way from the 1280×720 baseline, bounded for mini/4K players.
    const ratio = !audioOnly && rect.width > 0 && rect.height > 0
      ? Math.min(rect.width / 1280, rect.height / 720)
      : 1;
    const scale = Math.max(0.75, Math.min(5 / 3, 1 + (ratio - 1) * 2 / 3));
    if (scale !== this.playerFontScale) {
      this.playerFontScale = scale;
      if (this.style.autoScaleFont) this.applyFontSize();
    }
    let scaleX = 1;
    let scaleY = 1;
    if (mountInYtPlayer) {
      const playerRect = ytPlayer!.getBoundingClientRect();
      const layoutW = (ytPlayer as HTMLElement).offsetWidth;
      const layoutH = (ytPlayer as HTMLElement).offsetHeight;
      scaleX =
        layoutW > 0 && playerRect.width > 0 ? playerRect.width / layoutW : 1;
      scaleY =
        layoutH > 0 && playerRect.height > 0 ? playerRect.height / layoutH : 1;
      const borderLeft = (ytPlayer as HTMLElement).clientLeft || 0;
      const borderTop = (ytPlayer as HTMLElement).clientTop || 0;
      this.hostScaleX = scaleX;
      this.hostScaleY = scaleY;
      this.lastHostHeight = rect.height / scaleY;
      this.host.style.position = "absolute";
      this.host.style.zIndex = YOUTUBE_CAPTION_Z_INDEX;
      this.host.style.left = `${(rect.left - playerRect.left) / scaleX - borderLeft}px`;
      this.host.style.top = `${(rect.top - playerRect.top) / scaleY - borderTop}px`;
      this.host.style.width = `${rect.width / scaleX}px`;
      this.host.style.height = `${this.lastHostHeight}px`;
    } else {
      this.hostScaleX = 1;
      this.hostScaleY = 1;
      this.lastHostHeight = audioOnly ? window.innerHeight : rect.height;
      this.host.style.position = "fixed";
      this.host.style.zIndex = OVERLAY_DEFAULT_Z_INDEX;
      this.host.style.left = `${audioOnly ? 0 : rect.left}px`;
      this.host.style.top = `${audioOnly ? 0 : rect.top}px`;
      this.host.style.width = `${audioOnly ? window.innerWidth : rect.width}px`;
      this.host.style.height = `${this.lastHostHeight}px`;
    }

    const { clearance: rawClearance, playerRoot, controlEl } =
      this.measureControlBarClearance(rect);
    const clearance = rawClearance / scaleY;
    this.ensureControlBarObservers(playerRoot, controlEl);
    if (Math.abs(clearance - this.controlBarClearance) >= 1) {
      this.controlBarClearance = clearance;
    }
    this.applyBottomPosition();
  }
}
