import type {
  BilingualSubtitleCue,
  SubtitleConfig,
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

const NATIVE_DOM_CAPTION_HIDE_CSS = `${NATIVE_DOM_CAPTION_SELECTORS.map(
  (selector) => `html[${NATIVE_CAPTIONS_HTML_ATTR}="true"] ${selector}`,
).join(",\n")} {\n  opacity: 0 !important;\n  visibility: hidden !important;\n  pointer-events: none !important;\n}`;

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
  private cues: readonly BilingualSubtitleCue[] = [];
  private style: SubtitleConfig;
  private playerFontScale = 1;
  private validFrom = Number.NaN;
  private validUntil = Number.NaN;
  private lastRenderKey = "";
  private frame?: number;
  private placementFrame?: number;
  private visible = true;
  private disposed = false;
  private nativeCaptionsSuppressed = false;
  private drag?: {
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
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
      .caption { position: absolute; left: 50%; transform: translateX(-50%); width: max-content; max-width: 92%; box-sizing: border-box; border-radius: 6px; padding: .24em .55em; text-align: center; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.35; text-shadow: 0 1px 2px #000; pointer-events: auto; cursor: move; user-select: none; }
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
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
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
      this.hideNativeTracks();
      if (textTracks && typeof textTracks.addEventListener === "function") {
        textTracks.addEventListener("addtrack", this.onTextTracksChanged);
        textTracks.addEventListener("change", this.onTextTracksChanged);
      }
      acquireNativeDomCaptionSuppression(doc);
    } else {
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
    this.style = { ...this.style, ...patch };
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
  }

  dispose(): void {
    this.disposed = true;
    this.stopFrame();
    if (this.placementFrame !== undefined) {
      cancelAnimationFrame(this.placementFrame);
      this.placementFrame = undefined;
    }
    this.resizeObserver?.disconnect();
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
    this.box.removeEventListener("pointerdown", this.onPointerDown);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    this.setNativeCaptionsSuppressed(false);
    this.host.remove();
  }

  private readonly onTimeUpdate = (): void => {
    this.renderAt(this.media.currentTime);
  };

  private readonly onPlay = (): void => {
    this.startFrame();
  };

  private readonly onPause = (): void => this.stopFrame();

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

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || event.target === this.closeButton) return;
    event.preventDefault();
    this.drag = {
      startX: event.clientX,
      startY: event.clientY,
      offsetX: this.style.offsetX,
      offsetY: this.style.offsetY,
    };
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.drag) return;
    const rawX = this.drag.offsetX + event.clientX - this.drag.startX;
    const rawY = this.drag.offsetY + event.clientY - this.drag.startY;
    const bounds = this.getDragBounds();
    this.style.offsetX = Math.min(bounds.maxX, Math.max(bounds.minX, rawX));
    this.style.offsetY = Math.min(bounds.maxY, Math.max(bounds.minY, rawY));
    this.applyStyle();
  };

  private readonly onPointerUp = (): void => {
    if (!this.drag) return;
    this.drag = undefined;
    this.options.onStyleChange?.({ ...this.style });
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
      hostRect.width || parsedWidth || Math.max(200, window.innerWidth);
    const hostHeight =
      hostRect.height || parsedHeight || Math.max(120, window.innerHeight);

    const boxRect = this.box.getBoundingClientRect();
    const boxWidth = Math.min(boxRect.width || 0, hostWidth);
    const boxHeight = Math.min(boxRect.height || 0, hostHeight);

    const maxHalfX = Math.max(0, (hostWidth - boxWidth) / 2);
    let minY: number;
    let maxY: number;
    if (this.style.position === "top") {
      const anchorY = hostHeight * 0.08;
      minY = -anchorY;
      maxY = Math.max(minY, hostHeight - anchorY - boxHeight);
    } else if (this.style.position === "center") {
      const anchorY = hostHeight * 0.46;
      minY = -anchorY;
      maxY = Math.max(minY, hostHeight - anchorY - boxHeight);
    } else {
      const bottomMargin = hostHeight * 0.08;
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

  private applyStyle(): void {
    this.applyFontSize();
    this.box.style.backgroundColor = hexToRgba(
      this.style.backgroundColor,
      this.style.backgroundOpacity,
    );
    this.sourceLine.style.color = this.style.sourceColor;
    this.translationLine.style.color = this.style.translationColor;
    this.box.style.left = `calc(50% + ${this.style.offsetX}px)`;
    this.box.style.transform = `translate(-50%, ${this.style.offsetY}px)`;
    this.box.style.top = "";
    this.box.style.bottom = "";
    if (this.style.position === "top") this.box.style.top = "8%";
    else if (this.style.position === "center") this.box.style.top = "46%";
    else this.box.style.bottom = "8%";
  }

  private updatePlacement(): void {
    const doc = this.media.ownerDocument ?? document;
    const fullscreen = getFullscreenElement(doc);
    const container =
      fullscreen &&
      fullscreen !== this.media &&
      isDescendantThroughShadow(fullscreen, this.media)
        ? fullscreen
        : doc.documentElement;
    if (this.host.parentElement !== container) container.append(this.host);
    const rect = this.media.getBoundingClientRect();
    const audioOnly = this.media instanceof HTMLAudioElement;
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
    this.host.style.left = `${audioOnly ? 0 : rect.left}px`;
    this.host.style.top = `${audioOnly ? 0 : rect.top}px`;
    this.host.style.width = `${audioOnly ? window.innerWidth : rect.width}px`;
    this.host.style.height = `${audioOnly ? window.innerHeight : rect.height}px`;
  }
}
