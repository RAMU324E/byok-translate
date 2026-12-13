/**
 * Universal HTML5 Video Whisper ASR Overlay & Subtitle Utilities.
 * - Detects playable <video> elements on any site (YouTube, Bilibili, Hanime1, Iwara, NicoNico, Twitch, etc.)
 * - Uses curated video-site mount selectors & fullscreen tracking so the "AI 字幕" pill stays visible
 * - Invokes `byok-asr-req` background port -> Native Host -> Whisper ASR -> feeds bilingual cues into SubtitleEngine
 * - Clicking "AI 字幕 ✓" toggles visibility; Shift+Click forces fresh re-transcription
 */

import "./byok-video.js";
import type { SubtitleCue } from "../../../shared/subtitle-types";
import { t } from "../../../ui/shared/i18n";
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

function resolveMountContainer(video: HTMLVideoElement): HTMLElement | null {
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
  onTrackReady(media: HTMLMediaElement, cues: SubtitleCue[]): void;
  onToggleVisibility?: (media: HTMLMediaElement, visible: boolean) => boolean;
  hasNativeSession?: (media: HTMLMediaElement) => boolean;
  isSessionVisible?: (media: HTMLMediaElement) => boolean;
  getCurrentCues?: (
    media: HTMLMediaElement,
  ) => readonly (SubtitleCue & { translation?: string })[];
}

interface MountedAsrState {
  host: HTMLDivElement;
  btn: HTMLButtonElement;
  baseCues: SubtitleCue[];
  status: "idle" | "busy" | "active" | "hidden";
  mediaKey: string;
  positionedContainer?: HTMLElement;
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

function isDecorativeLoopVideo(video: HTMLVideoElement): boolean {
  return (
    Boolean(video.loop && video.muted && !video.controls) ||
    isYouTubeInlinePreviewVideo(video)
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

export function initVideoAsrOverlay(opts: AsrOverlayOptions): () => void {
  if (!opts.enabled) return () => undefined;

  const mounted = new Map<HTMLVideoElement, MountedAsrState>();
  const activePorts = new Set<{ disconnect(): void }>();
  let disposed = false;

  const syncMountContainer = (
    video: HTMLVideoElement,
    state: MountedAsrState,
  ): void => {
    const container = resolveMountContainer(video);
    if (!container) return;
    if (state.host.parentElement !== container) {
      releasePositionedContainer(state.positionedContainer);
      state.positionedContainer = acquirePositionedContainer(container)
        ? container
        : undefined;
      container.append(state.host);
    }
  };

  const applyButtonVisual = (
    btn: HTMLButtonElement,
    status: MountedAsrState["status"],
    retranscribing = false,
  ): void => {
    btn.dataset.state = status;
    btn.dataset.busy = status === "busy" ? "1" : "0";
    btn.disabled = status === "busy";
    if (status === "busy") {
      btn.textContent = retranscribing
        ? t("subtitle.asrRetranscribing")
        : t("subtitle.asrTranscribing");
      btn.title = t("subtitle.asrBusyTitle");
    } else if (status === "active") {
      btn.textContent = t("subtitle.asrActive");
      btn.title = t("subtitle.asrActiveTitle");
    } else if (status === "hidden") {
      btn.textContent = t("subtitle.asrHidden");
      btn.title = t("subtitle.asrHiddenTitle");
    } else {
      btn.textContent = t("subtitle.asrIdle");
      btn.title = t("subtitle.asrIdleTitle");
    }
  };

  const unmountVideo = (
    video: HTMLVideoElement,
    state: MountedAsrState,
  ): void => {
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
      applyButtonVisual(state.btn, "idle");
    }
  };

  const mountButtonOnVideo = (video: HTMLVideoElement): void => {
    if (disposed || mounted.has(video) || isDecorativeLoopVideo(video)) return;
    const container = resolveMountContainer(video);
    if (!container) return;
    const positionedContainer = acquirePositionedContainer(container)
      ? container
      : undefined;

    const host = document.createElement("div");
    host.dataset.byok = "video-asr-btn";
    host.style.cssText = [
      "position:absolute",
      "top:12px",
      "right:12px",
      "z-index:2147483640",
      "pointer-events:auto",
    ].join(";");

    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        .asr-pill {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 5px 12px;
          border: 1px solid rgba(212, 132, 106, 0.45);
          border-radius: 999px;
          color: #faf4ee;
          background: rgba(30, 26, 23, 0.84);
          backdrop-filter: blur(8px);
          font: 600 12px/1.2 system-ui, "PingFang SC", sans-serif;
          letter-spacing: 0.01em;
          cursor: pointer;
          opacity: 0.56;
          transition: opacity 160ms ease, transform 120ms ease, background 160ms ease, border-color 160ms ease;
          box-shadow: 0 4px 14px rgba(18, 12, 8, 0.34);
        }
        .asr-pill::before {
          content: "";
          width: 6px;
          height: 6px;
          border-radius: 999px;
          background: #d4846a;
          flex-shrink: 0;
        }
        .asr-pill:hover,
        .asr-pill[data-busy="1"],
        .asr-pill[data-state="active"] {
          opacity: 1;
        }
        .asr-pill:hover {
          border-color: rgba(212, 132, 106, 0.82);
        }
        .asr-pill[data-state="active"] {
          background: linear-gradient(135deg, rgba(181, 73, 53, 0.94), rgba(212, 132, 106, 0.9));
          border-color: rgba(255, 239, 230, 0.38);
          color: #fffaf6;
        }
        .asr-pill[data-state="active"]::before {
          background: #fff4ec;
        }
        .asr-pill[data-state="hidden"] {
          background: rgba(30, 26, 23, 0.7);
          border-style: dashed;
          border-color: rgba(212, 132, 106, 0.62);
          color: #e6d8cc;
          opacity: 0.72;
        }
        .asr-pill[data-state="hidden"]::before {
          background: rgba(212, 132, 106, 0.5);
        }
        .asr-pill:active {
          transform: scale(0.96);
        }
        .asr-pill:disabled {
          cursor: wait;
          opacity: 0.92;
        }
        @media (prefers-color-scheme: light) {
          .asr-pill[data-state="idle"] {
            background: rgba(250, 246, 240, 0.88);
            color: #241e1a;
            border-color: rgba(181, 73, 53, 0.38);
            box-shadow: 0 4px 14px rgba(42, 26, 18, 0.18);
          }
          .asr-pill[data-state="idle"]::before {
            background: #b54935;
          }
        }
      </style>
      <button class="asr-pill" type="button" data-state="idle">AI 字幕</button>
    `;

    const btn = shadow.querySelector<HTMLButtonElement>(".asr-pill")!;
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
    const state: MountedAsrState = {
      host,
      btn,
      baseCues: [],
      status: "idle",
      mediaKey: getVideoSourceKey(video),
      positionedContainer,
      cleanupListeners: () => {
        video.removeEventListener("emptied", onSourceChange);
        video.removeEventListener("loadstart", onSourceChange);
      },
    };
    applyButtonVisual(btn, "idle");
    mounted.set(video, state);

    const requestAsr = (force: boolean): void => {
      const requestMediaKey = getVideoSourceKey(video);
      state.mediaKey = requestMediaKey;
      const previousStatus = state.baseCues.length ? state.status : "idle";
      state.status = "busy";
      applyButtonVisual(btn, "busy", force);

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
          if (disposed || state.mediaKey !== requestMediaKey) return;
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
            applyButtonVisual(btn, state.status);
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
          applyButtonVisual(btn, "active");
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
            if (disposed || state.mediaKey !== requestMediaKey) return;
            state.status = previousStatus === "busy" ? "idle" : previousStatus;
            applyButtonVisual(btn, state.status);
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
        applyButtonVisual(btn, state.status);
        showSubtitleNotice(
          err instanceof Error ? err.message : t("subtitle.asrDisconnected"),
          true,
        );
      }
    };

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      resetVideoStateIfSourceChanged(video, state);
      if (state.status === "busy") return;

      if (e.shiftKey) {
        requestAsr(true);
        return;
      }

      if (opts.hasNativeSession?.(video)) {
        const nextVisible = !(
          opts.isSessionVisible?.(video) ?? state.status === "active"
        );
        if (opts.onToggleVisibility?.(video, nextVisible)) {
          state.status = nextVisible ? "active" : "hidden";
          applyButtonVisual(btn, state.status);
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
        applyButtonVisual(btn, "hidden");
        showSubtitleNotice(t("subtitle.asrHiddenNotice"));
        return;
      }

      if (state.status === "hidden" && state.baseCues.length) {
        const restored = opts.onToggleVisibility?.(video, true) ?? false;
        if (!restored) {
          opts.onTrackReady(video, state.baseCues);
        }
        state.status = "active";
        applyButtonVisual(btn, "active");
        showSubtitleNotice(t("subtitle.asrRestoredNotice"));
        return;
      }

      if (!opts.hasNativeSession && opts.onToggleVisibility) {
        const nextVisible = state.status === "hidden";
        if (opts.onToggleVisibility(video, nextVisible)) {
          state.status = nextVisible ? "active" : "hidden";
          applyButtonVisual(btn, state.status);
          showSubtitleNotice(
            nextVisible
              ? t("subtitle.asrRestoredNotice")
              : t("subtitle.asrHiddenNotice"),
          );
          return;
        }
      }

      requestAsr(false);
    });

    container.append(host);
  };

  const onFullscreenChange = (): void => {
    if (disposed) return;
    for (const [video, state] of mounted) {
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
      for (const record of records) {
        if (mounted.size > 0 && record.removedNodes.length > 0) {
          scheduleScan();
          return;
        }
        for (const node of record.addedNodes) {
          if (nodeContainsVideo(node)) {
            scheduleScan();
            return;
          }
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

  return () => {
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
}
