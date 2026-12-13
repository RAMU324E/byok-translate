import browser from "webextension-polyfill";

import { isSameLang, normalizeLang } from "../../../shared/lang";
import {
  DEFAULT_SUBTITLE_CONFIG,
  type BilingualSubtitleCue,
  type SubtitleConfig,
  type SubtitleCue,
} from "../../../shared/subtitle-types";
import type { LangCode } from "../../../shared/types";
import { setUiLocaleOverride, t } from "../../../ui/shared/i18n";
import { detectTextLanguage } from "../../extract/language";
import type { FeatureContext } from "../context";
import {
  matchingSubtitleAdapters,
  SubtitleCaptureHub,
  type SubtitleCueTrack,
} from "./adapters";
import { initVideoAsrOverlay, showSubtitleNotice } from "./asr-overlay";
import {
  disposeEarlySubtitleCapture,
  installCaptureBridge,
  requestYouTubeCaptionProbe,
} from "./capture-bridge";
import { SubtitleEngine } from "./engine";
import { subtitleText } from "./i18n";
import { initLiveDomSubtitles } from "./live-dom";
import { serializeSrt } from "./parsers";
import { SubtitleRenderer } from "./renderer";

export const TOGGLE_SUBTITLE_PRETRANSLATION_MESSAGE =
  "toggleVideoSubtitlePreTranslation";
export const YOUTUBE_INITIAL_CC_FALLBACK_DELAY_MS = 2_500;

export type SubtitleDisposer = (() => void) & { refresh?: () => void };

const DOMESTIC_CHINESE_VIDEO_SITES = [
  "bilibili.com",
  "b23.tv",
  "acfun.cn",
  "iqiyi.com",
  "youku.com",
  "v.qq.com",
  "qq.com",
  "mgtv.com",
  "douyin.com",
  "ixigua.com",
  "kuaishou.com",
  "douyu.com",
  "huya.com",
  "weibo.com",
  "xiaohongshu.com",
  "zhihu.com",
  "baidu.com",
  "cctv.com",
  "sohu.com",
  "163.com",
  "le.com",
  "pptv.com",
  "1905.com",
  "miguvideo.com",
  "haokan.baidu.com",
] as const;

/** Return true when `hostname` matches any domain entry in `sites` (exact or subdomain). */
export function matchesSubtitleSiteList(
  hostname: string,
  sites?: readonly string[],
): boolean {
  const host = hostname.trim().toLocaleLowerCase();
  if (!host || !sites?.length) return false;
  return sites.some((site) => {
    const normalized = site.trim().replace(/^\*\./, "").toLocaleLowerCase();
    if (!normalized) return false;
    return host === normalized || host.endsWith(`.${normalized}`);
  });
}

/** Return true when `hostname` belongs to a domestic Chinese video/social site or `.cn` domain. */
export function isDomesticChineseVideoSite(hostname: string): boolean {
  const host = hostname.trim().toLocaleLowerCase();
  if (!host) return false;
  if (host.endsWith(".cn")) return true;
  return DOMESTIC_CHINESE_VIDEO_SITES.some(
    (site) => host === site || host.endsWith(`.${site}`),
  );
}

/** Return true when the configured target language is Simplified or Traditional Chinese. */
export function isChineseTargetLanguage(lang?: string): boolean {
  const normalized = (lang ?? "").trim().toLowerCase();
  return (
    normalized === "zh" ||
    normalized === "zh-cn" ||
    normalized === "zh-tw" ||
    normalized === "zh-hans" ||
    normalized === "zh-hant" ||
    normalized.startsWith("zh-")
  );
}

function extractYouTubeVideoId(href: string): string | undefined {
  try {
    const parsed = new URL(href);
    const watchId = parsed.searchParams.get("v");
    if (watchId) return watchId;
    const match = /^\/(?:shorts|live|embed)\/([^/?#]+)/.exec(parsed.pathname);
    return match?.[1];
  } catch {
    return undefined;
  }
}

function getSpaUrlKey(href: string): string {
  try {
    const parsed = new URL(href);
    const hashRoute = parsed.hash.startsWith("#/") ? parsed.hash : "";
    return `${parsed.origin}${parsed.pathname}${parsed.search}${hashRoute}`;
  } catch {
    return href.split("#")[0] ?? href;
  }
}

function resolveTrackLanguage(
  track: SubtitleCueTrack,
  trackUrl?: string,
): LangCode {
  if (trackUrl) {
    try {
      const parsed = new URL(trackUrl, window.location.href);
      const tlang = parsed.searchParams.get("tlang");
      if (tlang) {
        const normalizedTlang = normalizeLang(tlang);
        if (normalizedTlang !== "auto") return normalizedTlang;
      }
    } catch {
      // Ignore malformed track URLs.
    }
  }

  if (track.lang) {
    const fromMeta = normalizeLang(track.lang);
    if (fromMeta !== "auto") return fromMeta;
  }

  if (trackUrl) {
    try {
      const parsed = new URL(trackUrl, window.location.href);
      const urlLang = parsed.searchParams.get("lang");
      if (urlLang) {
        const normalizedUrlLang = normalizeLang(urlLang);
        if (normalizedUrlLang !== "auto") return normalizedUrlLang;
      }
    } catch {
      // Ignore malformed track URLs.
    }
  }

  const sample = track.cues
    .slice(0, 15)
    .map((cue) => cue.text)
    .join(" ")
    .trim();
  if (!sample) return "auto";
  return detectTextLanguage(sample);
}

export interface SubtitleSession {
  engine: SubtitleEngine;
  renderer: SubtitleRenderer;
  fingerprint: string;
  adapterId: string;
  baseCues: readonly BilingualSubtitleCue[];
  latestCues: readonly BilingualSubtitleCue[];
  offsetSec: number;
  visible: boolean;
  setTimeOffset(offsetSec: number): void;
  setVisible(visible: boolean): void;
  syncAdVisibility?(): void;
  dispose(): void;
}

function resolveConfig(ctx: FeatureContext): SubtitleConfig {
  const raw = ctx.config.subtitle as FeatureContext["config"]["subtitle"] &
    Partial<SubtitleConfig>;
  return { ...DEFAULT_SUBTITLE_CONFIG, ...raw };
}

function cueFingerprint(cues: readonly SubtitleCue[]): string {
  return cues
    .map((cue) => `${cue.start}|${cue.end}|${cue.text}`)
    .join("\u0000");
}

function shiftBilingualCues(
  cues: readonly BilingualSubtitleCue[],
  offsetSec: number,
): BilingualSubtitleCue[] {
  if (!offsetSec) return cues.map((cue) => ({ ...cue }));
  return cues.map((cue) => {
    const start = Math.max(0, cue.start + offsetSec);
    const end = Math.max(start + 0.1, cue.end + offsetSec);
    return { ...cue, start, end };
  });
}

function isEditableEventTarget(event: KeyboardEvent): boolean {
  const candidates: unknown[] = [event.target];
  if (typeof event.composedPath === "function") {
    const first = event.composedPath()[0];
    if (first && first !== event.target) candidates.unshift(first);
  }
  return candidates.some((node) => {
    if (!(node instanceof Element)) return false;
    const tag = node.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (node instanceof HTMLElement && node.isContentEditable) return true;
    const attr = node.getAttribute("contenteditable");
    return attr !== null && attr.toLowerCase() !== "false";
  });
}

/** Build a UTF-8 BOM-prefixed bilingual SRT string from live subtitle cues. */
export function buildBilingualSrtWithBom(
  cues: readonly BilingualSubtitleCue[],
): string {
  if (!cues.length) return "";
  return `\uFEFF${serializeSrt(cues, "bilingual")}`;
}

function persistConfig(config: SubtitleConfig): void {
  try {
    void browser.runtime
      .sendMessage({ type: "setConfig", patch: { subtitle: config } })
      .catch(() => undefined);
  } catch {
    // Ignore invalidated extension context.
  }
}

/** Initialize network and TextTrack subtitle adapters for the current page. */
export function initSubtitles(ctx: FeatureContext): SubtitleDisposer {
  setUiLocaleOverride(ctx.config.uiLanguage);
  let config = resolveConfig(ctx);
  const hostname = window.location.hostname;
  const isYouTube =
    /(^|\.)youtube\.com$|(^|\.)youtubekids\.com$|(^|\.)youtube-nocookie\.com$|(^|\.)youtubeeducation\.com$/.test(
      hostname,
    );
  const isNeverSite = matchesSubtitleSiteList(
    hostname,
    ctx.config.neverTranslateSites,
  );
  if (!config.enabled || isNeverSite || (isYouTube && !config.youtube)) {
    disposeEarlySubtitleCapture();
    return () => undefined;
  }

  const adapters = matchingSubtitleAdapters(window.location.href);
  const captureHub = new SubtitleCaptureHub();
  const sessions = new Map<HTMLMediaElement, SubtitleSession>();
  let userHiddenByMedia = new WeakMap<HTMLMediaElement, boolean>();
  const unsubscribers: Array<() => void> = [];
  let activeMedia: HTMLMediaElement | null = null;
  let lastCaptureByAdapter: { adapterId: string; url: string } | null = null;

  const isUserHidden = (media: HTMLMediaElement): boolean =>
    userHiddenByMedia.get(media) ?? false;

  const setUserHidden = (media: HTMLMediaElement, hidden: boolean): void => {
    userHiddenByMedia.set(media, hidden);
  };

  const findSessionMedia = (
    targetSession: SubtitleSession,
  ): HTMLMediaElement | undefined => {
    for (const [media, session] of sessions) {
      if (session === targetSession) return media;
    }
    return undefined;
  };

  const getActiveSession = (): SubtitleSession | undefined => {
    if (activeMedia && sessions.has(activeMedia)) {
      return sessions.get(activeMedia);
    }
    for (const [media, session] of sessions) {
      if (!media.paused && !media.ended) return session;
    }
    let last: SubtitleSession | undefined;
    for (const session of sessions.values()) last = session;
    return last;
  };

  let disposed = false;
  let pendingTrack: SubtitleCueTrack | null = null;
  let pendingMediaObserver: MutationObserver | null = null;
  let detachObserver: MutationObserver | null = null;
  let youtubeFallbackTimer: ReturnType<typeof setTimeout> | undefined;
  let currentYouTubeVideoId = isYouTube
    ? extractYouTubeVideoId(window.location.href)
    : undefined;
  let currentNonYtUrlKey = getSpaUrlKey(window.location.href);
  let capturedForCurrentVideo = false;
  let youtubeAdShowing = false;
  const probedYouTubeKeys = new Set<string>();

  let observedCcButton: HTMLElement | null = null;
  let ccButtonObserver: MutationObserver | null = null;
  let observedPlayerEl: HTMLElement | null = null;
  let adPlayerObserver: MutationObserver | null = null;
  let youtubeMountObserver: MutationObserver | null = null;

  const clearPendingMediaObserver = (): void => {
    pendingMediaObserver?.disconnect();
    pendingMediaObserver = null;
  };

  const clearDetachObserver = (): void => {
    detachObserver?.disconnect();
    detachObserver = null;
  };

  const clearYouTubeObservers = (): void => {
    ccButtonObserver?.disconnect();
    ccButtonObserver = null;
    observedCcButton = null;
    adPlayerObserver?.disconnect();
    adPlayerObserver = null;
    observedPlayerEl = null;
    youtubeMountObserver?.disconnect();
    youtubeMountObserver = null;
  };

  const pruneDetachedSessions = (): void => {
    if (disposed) return;
    for (const [media, session] of sessions) {
      if (!media.isConnected) {
        session.dispose();
        sessions.delete(media);
        if (activeMedia === media) activeMedia = null;
      }
    }
    if (sessions.size === 0) {
      clearDetachObserver();
    }
  };

  const ensureDetachObserver = (): void => {
    if (
      disposed ||
      detachObserver ||
      sessions.size === 0 ||
      !document.documentElement
    ) {
      return;
    }
    detachObserver = new MutationObserver((records) => {
      if (disposed || sessions.size === 0) {
        clearDetachObserver();
        return;
      }
      if (records.some((record) => record.removedNodes.length > 0)) {
        pruneDetachedSessions();
      }
    });
    detachObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  };

  const clearYouTubeFallbackTimer = (): void => {
    if (youtubeFallbackTimer !== undefined) {
      clearTimeout(youtubeFallbackTimer);
      youtubeFallbackTimer = undefined;
    }
  };

  const scheduleYouTubeCcFallback = (allowMissingButtonRetry = true): void => {
    if (!isYouTube || disposed) return;
    clearYouTubeFallbackTimer();
    youtubeFallbackTimer = setTimeout(() => {
      youtubeFallbackTimer = undefined;
      if (
        disposed ||
        capturedForCurrentVideo ||
        sessions.size > 0 ||
        youtubeAdShowing
      ) {
        return;
      }
      const ccButton = document.querySelector<HTMLElement>(
        ".ytp-subtitles-button",
      );
      if (!ccButton) {
        if (allowMissingButtonRetry) {
          scheduleYouTubeCcFallback(false);
        }
        return;
      }
      if (ccButton.getAttribute("aria-pressed") !== "true") return;
      const probeKey = currentYouTubeVideoId ?? window.location.href;
      if (probedYouTubeKeys.has(probeKey)) return;
      probedYouTubeKeys.add(probeKey);
      requestYouTubeCaptionProbe(currentYouTubeVideoId);
    }, YOUTUBE_INITIAL_CC_FALLBACK_DELAY_MS);
  };

  const handleYouTubeCcStateChange = (ccBtn: HTMLElement): void => {
    if (disposed) return;
    const pressed = ccBtn.getAttribute("aria-pressed");
    if (pressed === "false") {
      for (const [media, session] of sessions) {
        setUserHidden(media, true);
        if (session.visible) session.setVisible(false);
      }
    } else if (pressed === "true") {
      for (const [media, session] of sessions) {
        setUserHidden(media, false);
        if (!session.visible) session.setVisible(true);
      }
    }
  };

  const checkYouTubeAdState = (playerEl: HTMLElement | null): void => {
    const nextAdShowing = Boolean(
      playerEl &&
        (playerEl.classList.contains("ad-showing") ||
          playerEl.classList.contains("ad-interrupting")),
    );
    if (nextAdShowing === youtubeAdShowing) return;
    youtubeAdShowing = nextAdShowing;
    for (const session of sessions.values()) {
      session.syncAdVisibility?.();
    }
    if (!nextAdShowing && !capturedForCurrentVideo && sessions.size === 0) {
      scheduleYouTubeCcFallback(true);
    }
  };

  const syncYouTubeObservers = (): void => {
    if (!isYouTube || disposed) return;

    if (observedCcButton && !observedCcButton.isConnected) {
      ccButtonObserver?.disconnect();
      ccButtonObserver = null;
      observedCcButton = null;
    }
    const ccBtn = document.querySelector<HTMLElement>(".ytp-subtitles-button");
    if (ccBtn && ccBtn !== observedCcButton) {
      ccButtonObserver?.disconnect();
      observedCcButton = ccBtn;
      ccButtonObserver = new MutationObserver(() => {
        if (!disposed) handleYouTubeCcStateChange(ccBtn);
      });
      ccButtonObserver.observe(ccBtn, {
        attributes: true,
        attributeFilter: ["aria-pressed"],
      });
    }

    if (observedPlayerEl && !observedPlayerEl.isConnected) {
      adPlayerObserver?.disconnect();
      adPlayerObserver = null;
      observedPlayerEl = null;
    }
    const playerEl =
      (window.location.pathname.startsWith("/shorts/")
        ? document.querySelector<HTMLElement>("#shorts-player")
        : null) ??
      document.querySelector<HTMLElement>("#movie_player, .html5-video-player");
    if (!playerEl) {
      adPlayerObserver?.disconnect();
      adPlayerObserver = null;
      observedPlayerEl = null;
      checkYouTubeAdState(null);
    } else if (playerEl !== observedPlayerEl) {
      adPlayerObserver?.disconnect();
      observedPlayerEl = playerEl;
      adPlayerObserver = new MutationObserver(() => {
        if (!disposed) checkYouTubeAdState(playerEl);
      });
      adPlayerObserver.observe(playerEl, {
        attributes: true,
        attributeFilter: ["class"],
      });
      checkYouTubeAdState(playerEl);
    }

    if (observedCcButton && observedPlayerEl) {
      youtubeMountObserver?.disconnect();
      youtubeMountObserver = null;
    } else if (!youtubeMountObserver && document.documentElement) {
      youtubeMountObserver = new MutationObserver(() => {
        if (disposed) {
          youtubeMountObserver?.disconnect();
          youtubeMountObserver = null;
          return;
        }
        syncYouTubeObservers();
      });
      youtubeMountObserver.observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
    }
  };

  const acceptTrack = (track: SubtitleCueTrack): void => {
    if (disposed || !track.cues.length) return;
    pruneDetachedSessions();

    const effectiveUrl =
      track.url ??
      (lastCaptureByAdapter?.adapterId === track.adapterId
        ? lastCaptureByAdapter.url
        : undefined);

    // P0-7: Reject YouTube ad/prefetch subtitle captures belonging to a different video ID.
    const isYouTubeAdapter =
      track.adapterId === "youtube" ||
      track.adapterId === "youtube-subtitle" ||
      track.adapterId === "youtubeeducation";
    if (isYouTubeAdapter && effectiveUrl && currentYouTubeVideoId) {
      try {
        const capturedVideoId = new URL(
          effectiveUrl,
          window.location.href,
        ).searchParams.get("v");
        if (capturedVideoId && capturedVideoId !== currentYouTubeVideoId) {
          return;
        }
      } catch {
        // Ignore malformed track URLs.
      }
    }

    capturedForCurrentVideo = true;
    clearYouTubeFallbackTimer();
    if (isYouTube) syncYouTubeObservers();

    const media =
      track.media ??
      document.querySelector<HTMLMediaElement>("video, audio") ??
      undefined;

    // P0-2: Skip same-language / Chinese-variant tracks (except user-triggered BYOK ASR).
    if (track.adapterId !== "byok-asr") {
      const target = normalizeLang(ctx.config.targetLanguage);
      if (target !== "auto") {
        const detectedLang = resolveTrackLanguage(track, effectiveUrl);
        if (
          detectedLang !== "auto" &&
          isSameLang(
            detectedLang,
            target,
            ctx.config.translationLanguagePairs ?? [],
          )
        ) {
          pendingTrack = null;
          clearPendingMediaObserver();
          if (media) {
            const existingSameLang = sessions.get(media);
            if (existingSameLang) {
              existingSameLang.dispose();
              sessions.delete(media);
              if (activeMedia === media) activeMedia = null;
              if (sessions.size === 0) clearDetachObserver();
            }
          }
          return;
        }
      }
    }

    if (!media) {
      pendingTrack = effectiveUrl ? { ...track, url: effectiveUrl } : track;
      if (!pendingMediaObserver && document.documentElement) {
        pendingMediaObserver = new MutationObserver(() => {
          if (disposed || !pendingTrack) {
            clearPendingMediaObserver();
            return;
          }
          const found = document.querySelector<HTMLMediaElement>("video, audio");
          if (!found) return;
          const nextTrack = pendingTrack;
          pendingTrack = null;
          clearPendingMediaObserver();
          acceptTrack({ ...nextTrack, media: found });
        });
        pendingMediaObserver.observe(document.documentElement, {
          childList: true,
          subtree: true,
        });
      }
      return;
    }

    pendingTrack = null;
    clearPendingMediaObserver();
    activeMedia = media;

    if (track.adapterId === "byok-asr") {
      setUserHidden(media, false);
    }

    const existing = sessions.get(media);
    // P1-2: Live / HLS incremental segment append without tearing down the session.
    if (
      track.isIncremental &&
      existing &&
      existing.adapterId === track.adapterId
    ) {
      void existing.engine.appendCues(track.cues).catch(() => undefined);
      return;
    }

    const fingerprint = cueFingerprint(track.cues);
    if (existing?.fingerprint === fingerprint) {
      // Do NOT resurrect subtitles if the user hid them.
      return;
    }
    existing?.dispose();

    const engine = new SubtitleEngine(ctx, {
      preTranslation: config.preTranslation,
    });
    const initialVisible = !isUserHidden(media);
    const initialMediaSrc = media.currentSrc || media.getAttribute("src") || "";
    const initialPageHref = window.location.href;

    const renderer = new SubtitleRenderer(media, config, {
      experimental: track.experimental,
      experimentalLabel: subtitleText("experimental"),
      onStyleChange: (style) => {
        config = style;
        for (const s of sessions.values()) {
          if (s.renderer !== renderer) s.renderer.updateStyle(style);
        }
        persistConfig(config);
      },
      onClose: () => {
        setUserHidden(media, true);
        session.setVisible(false);
      },
    });

    const updateRollingWindow = (): void => {
      void engine
        .updateCurrentTime(Math.max(0, media.currentTime - session.offsetSec))
        .catch(() => undefined);
    };

    const syncRenderer = (): void => {
      session.latestCues = shiftBilingualCues(
        session.baseCues,
        session.offsetSec,
      );
      const effectiveVisible = session.visible && !youtubeAdShowing;
      renderer.setVisible(effectiveVisible);
      renderer.setNativeCaptionsSuppressed(effectiveVisible);
      renderer.setCues(effectiveVisible ? session.latestCues : []);
    };

    const onMediaEmptied = (): void => {
      if (disposed || sessions.get(media) !== session) return;
      if (youtubeAdShowing) return;
      if (
        isYouTube &&
        extractYouTubeVideoId(window.location.href) === currentYouTubeVideoId
      ) {
        return;
      }
      const nextSrc = media.currentSrc || media.getAttribute("src") || "";
      if (!nextSrc || nextSrc === initialMediaSrc) return;
      if (
        nextSrc.startsWith("blob:") &&
        initialMediaSrc.startsWith("blob:") &&
        window.location.href === initialPageHref
      ) {
        return;
      }
      session.dispose();
      sessions.delete(media);
      userHiddenByMedia.delete(media);
      if (activeMedia === media) activeMedia = null;
      if (sessions.size === 0) clearDetachObserver();
    };

    const session: SubtitleSession = {
      engine,
      renderer,
      fingerprint,
      adapterId: track.adapterId,
      baseCues: track.cues,
      latestCues: track.cues,
      offsetSec: 0,
      visible: initialVisible,
      setTimeOffset: (nextOffsetSec: number) => {
        session.offsetSec = Math.round(nextOffsetSec * 10) / 10;
        syncRenderer();
        updateRollingWindow();
      },
      setVisible: (visible: boolean) => {
        session.visible = visible;
        syncRenderer();
      },
      syncAdVisibility: () => {
        syncRenderer();
      },
      dispose: () => {
        unsubscribe();
        media.removeEventListener("timeupdate", updateRollingWindow);
        media.removeEventListener("seeking", updateRollingWindow);
        media.removeEventListener("emptied", onMediaEmptied);
        engine.dispose();
        renderer.dispose();
      },
    };

    const unsubscribe = engine.subscribe((cues) => {
      session.baseCues = cues;
      syncRenderer();
    });
    media.addEventListener("timeupdate", updateRollingWindow);
    media.addEventListener("seeking", updateRollingWindow);
    media.addEventListener("emptied", onMediaEmptied);
    sessions.set(media, session);
    ensureDetachObserver();
    syncRenderer();
    // Seed initial playhead before load() so paused videos opened mid-stream
    // (e.g. ?t=1800) prioritize translating cues around currentTime immediately.
    void engine
      .updateCurrentTime(Math.max(0, media.currentTime - session.offsetSec))
      .catch(() => undefined);
    void engine
      .load(track.cues)
      .then(updateRollingWindow)
      .catch(() => undefined);
  };

  for (const adapter of adapters) {
    const source = adapter.hook({ document, captures: captureHub });
    unsubscribers.push(source.subscribe(acceptTrack));
  }
  const capturePatterns = adapters.flatMap(
    (adapter) => adapter.capturePatterns,
  );
  const disposeBridge = installCaptureBridge(capturePatterns, (capture) => {
    lastCaptureByAdapter = { adapterId: capture.adapterId, url: capture.url };
    try {
      captureHub.emit(capture);
    } finally {
      lastCaptureByAdapter = null;
    }
  });
  const isAlwaysSite = matchesSubtitleSiteList(
    hostname,
    ctx.config.alwaysTranslateSites,
  );
  const suppressDomesticAsr =
    isDomesticChineseVideoSite(hostname) &&
    isChineseTargetLanguage(ctx.config.targetLanguage) &&
    !isAlwaysSite;
  const disposeAsr = initVideoAsrOverlay({
    enabled: config.asrEnabled !== false && !suppressDomesticAsr,
    onTrackReady: (media, cues) =>
      acceptTrack({
        adapterId: "byok-asr",
        media,
        cues,
        experimental: false,
      }),
    onToggleVisibility: (media, visible) => {
      const session = sessions.get(media);
      if (!session) return false;
      activeMedia = media;
      setUserHidden(media, !visible);
      session.setVisible(visible);
      return true;
    },
    hasNativeSession: (media) => sessions.has(media),
    isSessionVisible: (media) => sessions.get(media)?.visible ?? false,
    getCurrentCues: (media) => sessions.get(media)?.latestCues ?? [],
  });

  const disposeLiveDom = initLiveDomSubtitles(ctx, {
    hasActiveSession: () => [...sessions.values()].some((s) => s.visible),
  });

  const onYouTubeNavigate = (): void => {
    if (!isYouTube || disposed) return;
    const nextVideoId = extractYouTubeVideoId(window.location.href);
    if (nextVideoId === currentYouTubeVideoId) return;
    if (currentYouTubeVideoId) {
      probedYouTubeKeys.delete(currentYouTubeVideoId);
    }
    currentYouTubeVideoId = nextVideoId;
    capturedForCurrentVideo = false;
    youtubeAdShowing = false;
    userHiddenByMedia = new WeakMap();
    pendingTrack = null;
    clearPendingMediaObserver();
    for (const session of sessions.values()) session.dispose();
    sessions.clear();
    activeMedia = null;
    clearDetachObserver();
    syncYouTubeObservers();
    scheduleYouTubeCcFallback(true);
  };

  const onSpaNavigate = (): void => {
    if (disposed) return;
    pruneDetachedSessions();
    if (isYouTube) {
      onYouTubeNavigate();
      return;
    }
    const nextUrlKey = getSpaUrlKey(window.location.href);
    if (nextUrlKey !== currentNonYtUrlKey) {
      currentNonYtUrlKey = nextUrlKey;
      userHiddenByMedia = new WeakMap();
      pendingTrack = null;
      clearPendingMediaObserver();
      for (const session of sessions.values()) session.dispose();
      sessions.clear();
      activeMedia = null;
      clearDetachObserver();
    }
  };

  const onYouTubeCcClick = (event: Event): void => {
    if (disposed) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const btn = target.closest<HTMLElement>(".ytp-subtitles-button");
    if (!btn) return;
    syncYouTubeObservers();
    const before = btn.getAttribute("aria-pressed");
    queueMicrotask(() => {
      if (!disposed && btn.getAttribute("aria-pressed") !== before) {
        handleYouTubeCcStateChange(btn);
      }
    });
  };

  window.addEventListener("popstate", onSpaNavigate);
  window.addEventListener("hashchange", onSpaNavigate);
  window.addEventListener("imt:spa-url-changed", onSpaNavigate);
  document.addEventListener("imt:spa-url-changed", onSpaNavigate);
  if (isYouTube) {
    window.addEventListener("yt-navigate-finish", onYouTubeNavigate);
    document.addEventListener("click", onYouTubeCcClick, true);
    syncYouTubeObservers();
    scheduleYouTubeCcFallback(true);
  }

  // Keyboard shortcuts for BOTH native captured subtitles and ASR tracks:
  // Alt+[ (-0.5s), Alt+] (+0.5s), Alt+\ (reset 0s),
  // Alt+Shift+D (export bilingual SRT with UTF-8 BOM),
  // Alt+Shift+S (toggle subtitle visibility)
  const onKeyDown = (e: KeyboardEvent): void => {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    if (isEditableEventTarget(e)) return;

    const session = getActiveSession();
    if (!session) return;

    if (e.shiftKey && e.code === "KeyS") {
      e.preventDefault();
      const nextVisible = !session.visible;
      const sessionMedia = findSessionMedia(session);
      if (sessionMedia) setUserHidden(sessionMedia, !nextVisible);
      session.setVisible(nextVisible);
      return;
    }

    if (!session.latestCues.length) return;

    if (e.shiftKey && e.code === "KeyD") {
      e.preventDefault();
      const content = buildBilingualSrtWithBom(session.latestCues);
      if (!content) return;
      const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(document.title || "subtitles").replace(/[\\/:*?"<>|]+/g, "_").slice(0, 60)}.srt`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showSubtitleNotice(
        t("subtitle.exportedSrt", { count: String(session.latestCues.length) }),
      );
      return;
    }

    if (e.shiftKey) return;
    if (
      e.code === "BracketLeft" ||
      e.code === "BracketRight" ||
      e.code === "Backslash"
    ) {
      e.preventDefault();
      const nextOffset =
        e.code === "BracketLeft"
          ? session.offsetSec - 0.5
          : e.code === "BracketRight"
            ? session.offsetSec + 0.5
            : 0;
      session.setTimeOffset(nextOffset);
      showSubtitleNotice(
        session.offsetSec === 0
          ? t("subtitle.offsetReset")
          : t("subtitle.offsetChanged", {
              offset: `${session.offsetSec > 0 ? "+" : ""}${session.offsetSec.toFixed(1)}`,
            }),
      );
    }
  };
  document.addEventListener("keydown", onKeyDown, true);

  const onMessage = (message: unknown): undefined => {
    if (typeof message !== "object" || message === null || !("type" in message)) {
      return undefined;
    }
    const type = (message as { type: unknown }).type;
    if (type === "imt:spa-url-changed") {
      onSpaNavigate();
      return undefined;
    }
    if (type !== TOGGLE_SUBTITLE_PRETRANSLATION_MESSAGE) {
      return undefined;
    }
    config = { ...config, preTranslation: !config.preTranslation };
    persistConfig(config);
    for (const session of sessions.values()) {
      void Promise.resolve(
        session.engine.setPreTranslation(config.preTranslation),
      ).catch(() => undefined);
    }
    return undefined;
  };
  const onControllerToggle = (): void => {
    config = { ...config, preTranslation: !config.preTranslation };
    persistConfig(config);
    for (const session of sessions.values()) {
      void Promise.resolve(
        session.engine.setPreTranslation(config.preTranslation),
      ).catch(() => undefined);
    }
  };
  browser.runtime.onMessage.addListener(onMessage);
  document.addEventListener(
    "imt:video-subtitle-pretranslation",
    onControllerToggle,
  );

  const dispose: SubtitleDisposer = () => {
    disposed = true;
    clearYouTubeFallbackTimer();
    clearPendingMediaObserver();
    clearDetachObserver();
    clearYouTubeObservers();
    pendingTrack = null;
    window.removeEventListener("popstate", onSpaNavigate);
    window.removeEventListener("hashchange", onSpaNavigate);
    window.removeEventListener("imt:spa-url-changed", onSpaNavigate);
    document.removeEventListener("imt:spa-url-changed", onSpaNavigate);
    if (isYouTube) {
      window.removeEventListener("yt-navigate-finish", onYouTubeNavigate);
      document.removeEventListener("click", onYouTubeCcClick, true);
    }
    document.removeEventListener("keydown", onKeyDown, true);
    browser.runtime.onMessage.removeListener(onMessage);
    document.removeEventListener(
      "imt:video-subtitle-pretranslation",
      onControllerToggle,
    );
    disposeLiveDom();
    disposeAsr();
    disposeBridge();
    for (const unsubscribe of unsubscribers) unsubscribe();
    for (const session of sessions.values()) session.dispose();
    sessions.clear();
  };

  dispose.refresh = () => {
    if (disposed) return;
    config = resolveConfig(ctx);
    setUiLocaleOverride(ctx.config.uiLanguage);
    for (const session of sessions.values()) {
      session.renderer.updateStyle(config);
      void Promise.resolve(
        session.engine.setPreTranslation(config.preTranslation),
      ).catch(() => undefined);
    }
    onSpaNavigate();
  };

  return dispose;
}

export const init = initSubtitles;
