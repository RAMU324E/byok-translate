import { installMainWorldInterceptor } from "./interceptor";

const CONTENT_SOURCE = "imt-subtitle-content";
const MAIN_SOURCE = "imt-subtitle-main";
const PROBE_DISPOSE_KEY = "__imtYouTubeCaptionProbeDispose";
const MAX_CAPTURE_CHARS = 8_000_000;
const YOUTUBE_TIMEDTEXT_RE =
  /(?:youtube\.com|youtubekids\.com|youtube-nocookie\.com|youtubeeducation\.com)\/api\/timedtext/i;

interface YouTubeCaptionTrack {
  baseUrl?: unknown;
  vssId?: unknown;
  languageCode?: unknown;
  kind?: unknown;
}

interface YouTubeAudioTrack {
  defaultCaptionTrackIndex?: unknown;
}

interface YouTubePlayerResponse {
  videoDetails?: { videoId?: unknown };
  captions?: {
    playerCaptionsTracklistRenderer?: {
      captionTracks?: YouTubeCaptionTrack[];
      audioTracks?: YouTubeAudioTrack[];
    };
  };
}

interface YouTubePlayerElement extends HTMLElement {
  getPlayerResponse?: () => YouTubePlayerResponse | undefined;
  getOption?: (module: string, option: string) => unknown;
}

type MainWorldWindow = Window &
  typeof globalThis & {
    [PROBE_DISPOSE_KEY]?: () => void;
    ytInitialPlayerResponse?: YouTubePlayerResponse;
  };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function currentYouTubeVideoId(pageWindow: Window): string | undefined {
  try {
    const parsed = new URL(pageWindow.location.href);
    const watchId = parsed.searchParams.get("v");
    if (watchId) return watchId;
    const match = /^\/(?:shorts|live|embed)\/([^/?#]+)/.exec(parsed.pathname);
    return match?.[1];
  } catch {
    return undefined;
  }
}

function findRecentTimedtextUrl(
  pageWindow: Window,
  videoId?: string,
): string | null {
  let entries: PerformanceEntry[];
  try {
    entries = pageWindow.performance?.getEntriesByType?.("resource") ?? [];
  } catch {
    return null;
  }
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const name = entries[index]?.name;
    if (!name || !YOUTUBE_TIMEDTEXT_RE.test(name)) continue;
    if (!videoId) return name;
    try {
      const parsed = new URL(name, pageWindow.location.href);
      if (parsed.searchParams.get("v") === videoId) {
        return parsed.href;
      }
    } catch {
      // Ignore malformed entry URLs.
    }
  }
  return null;
}

function pickCaptionTrack(
  tracks: readonly YouTubeCaptionTrack[],
  activeTrack: Record<string, unknown> | null,
  defaultIndex: number | undefined,
): YouTubeCaptionTrack | undefined {
  const valid = tracks.filter(
    (track): track is YouTubeCaptionTrack & { baseUrl: string } =>
      typeof track.baseUrl === "string" && track.baseUrl.trim().length > 0,
  );
  if (!valid.length) return undefined;

  if (activeTrack) {
    const activeVss =
      typeof activeTrack.vssId === "string" ? activeTrack.vssId : undefined;
    if (activeVss) {
      const exact = valid.find((track) => track.vssId === activeVss);
      if (exact) return exact;
    }
    const activeLang =
      typeof activeTrack.languageCode === "string"
        ? activeTrack.languageCode
        : undefined;
    const activeKind =
      typeof activeTrack.kind === "string" ? activeTrack.kind : undefined;
    if (activeLang) {
      const byLangAndKind = valid.find(
        (track) =>
          track.languageCode === activeLang &&
          (activeKind ? track.kind === activeKind : track.kind !== "asr"),
      );
      if (byLangAndKind) return byLangAndKind;
      const byLang = valid.find((track) => track.languageCode === activeLang);
      if (byLang) return byLang;
    }
  }

  if (
    typeof defaultIndex === "number" &&
    Number.isInteger(defaultIndex) &&
    defaultIndex >= 0 &&
    defaultIndex < tracks.length
  ) {
    const candidate = tracks[defaultIndex];
    if (candidate && typeof candidate.baseUrl === "string" && candidate.baseUrl) {
      return candidate;
    }
  }

  const manualEnglish = valid.find(
    (track) =>
      typeof track.languageCode === "string" &&
      /^en(?:$|-)/i.test(track.languageCode) &&
      track.kind !== "asr",
  );
  if (manualEnglish) return manualEnglish;

  const anyEnglish = valid.find(
    (track) =>
      typeof track.languageCode === "string" &&
      /^en(?:$|-)/i.test(track.languageCode),
  );
  if (anyEnglish) return anyEnglish;

  return valid.find((track) => track.kind !== "asr") ?? valid[0];
}

function normalizeTimedtextUrl(baseUrl: string, originHref: string): string | null {
  try {
    const parsed = new URL(baseUrl, originHref);
    if (!parsed.searchParams.has("fmt")) {
      parsed.searchParams.set("fmt", "json3");
    }
    return parsed.href;
  } catch {
    return null;
  }
}

function resolvePlayerCaptionUrl(
  pageWindow: MainWorldWindow,
  videoId?: string,
): string | null {
  const player = pageWindow.document.querySelector<YouTubePlayerElement>(
    "#movie_player, .html5-video-player",
  );
  const candidates: Array<YouTubePlayerResponse | undefined> = [];
  try {
    candidates.push(player?.getPlayerResponse?.());
  } catch {
    // Ignore player getter errors.
  }
  candidates.push(pageWindow.ytInitialPlayerResponse);

  let activeTrack: Record<string, unknown> | null = null;
  try {
    const rawTrack = player?.getOption?.("captions", "track");
    if (isRecord(rawTrack)) activeTrack = rawTrack;
  } catch {
    // Ignore player option errors.
  }

  for (const response of candidates) {
    if (!response) continue;
    const responseVideoId =
      typeof response.videoDetails?.videoId === "string"
        ? response.videoDetails.videoId
        : undefined;
    if (videoId && responseVideoId && responseVideoId !== videoId) continue;

    const renderer = response.captions?.playerCaptionsTracklistRenderer;
    const tracks = Array.isArray(renderer?.captionTracks)
      ? renderer.captionTracks
      : [];
    if (!tracks.length) continue;

    const rawDefaultIndex = Array.isArray(renderer?.audioTracks)
      ? renderer.audioTracks[0]?.defaultCaptionTrackIndex
      : undefined;
    const defaultIndex =
      typeof rawDefaultIndex === "number" ? rawDefaultIndex : undefined;

    const chosen = pickCaptionTrack(tracks, activeTrack, defaultIndex);
    if (chosen && typeof chosen.baseUrl === "string") {
      return normalizeTimedtextUrl(chosen.baseUrl, pageWindow.location.href);
    }
  }
  return null;
}

const pageWindow = window as MainWorldWindow;
const nativeFetch =
  typeof pageWindow.fetch === "function"
    ? pageWindow.fetch.bind(pageWindow)
    : undefined;

installMainWorldInterceptor(pageWindow);

if (!pageWindow[PROBE_DISPOSE_KEY]) {
  let disposed = false;
  let probeInFlight = false;
  let inFlightVideoId: string | undefined;
  let hasPendingProbe = false;
  let pendingProbeVideoId: string | undefined;
  let activeBridgeId: string | undefined;

  const fetchCaptionText = async (url: string): Promise<string | null> => {
    if (!nativeFetch) return null;
    try {
      const response = await nativeFetch(url, { credentials: "same-origin" });
      if (!response.ok) return null;
      const body = await response.text();
      return body && body.length <= MAX_CAPTURE_CHARS ? body : null;
    } catch {
      return null;
    }
  };

  const runProbe = async (requestedVideoId?: string): Promise<void> => {
    if (disposed || !nativeFetch) return;
    const videoId = requestedVideoId || currentYouTubeVideoId(pageWindow);
    if (probeInFlight) {
      if (videoId !== inFlightVideoId) {
        hasPendingProbe = true;
        pendingProbeVideoId = videoId;
      }
      return;
    }
    probeInFlight = true;
    inFlightVideoId = videoId;
    let found = false;
    try {
      const urls: string[] = [];
      const recentUrl = findRecentTimedtextUrl(pageWindow, videoId);
      if (recentUrl) urls.push(recentUrl);
      const playerUrl = resolvePlayerCaptionUrl(pageWindow, videoId);
      if (playerUrl && !urls.includes(playerUrl)) urls.push(playerUrl);

      for (const url of urls) {
        if (disposed) return;
        const body = await fetchCaptionText(url);
        if (!body || disposed) continue;
        found = true;
        pageWindow.postMessage(
          {
            source: MAIN_SOURCE,
            type: "captured",
            capture: {
              adapterId: "youtube",
              format: "auto",
              url,
              body,
            },
          },
          "*",
        );
        break;
      }
    } finally {
      probeInFlight = false;
      inFlightVideoId = undefined;
      if (!disposed) {
        pageWindow.postMessage(
          {
            source: MAIN_SOURCE,
            type: "probe-youtube-captions-result",
            videoId,
            found,
          },
          "*",
        );
        if (hasPendingProbe) {
          const nextVideoId = pendingProbeVideoId;
          hasPendingProbe = false;
          pendingProbeVideoId = undefined;
          void runProbe(nextVideoId);
        }
      } else {
        hasPendingProbe = false;
        pendingProbeVideoId = undefined;
      }
    }
  };

  const onMessage = (event: MessageEvent<unknown>): void => {
    if (event.source !== pageWindow || !isRecord(event.data)) return;
    if (event.data.source !== CONTENT_SOURCE) return;
    const incomingBridgeId =
      typeof event.data.bridgeId === "string" && event.data.bridgeId
        ? event.data.bridgeId
        : undefined;
    if (event.data.type === "configure") {
      if (incomingBridgeId) {
        activeBridgeId = incomingBridgeId;
      }
      return;
    }
    if (event.data.type === "dispose") {
      if (
        activeBridgeId &&
        incomingBridgeId &&
        incomingBridgeId !== activeBridgeId
      ) {
        return;
      }
      dispose();
      return;
    }
    if (event.data.type === "probe-youtube-captions") {
      if (
        activeBridgeId &&
        incomingBridgeId &&
        incomingBridgeId !== activeBridgeId
      ) {
        return;
      }
      const videoId =
        typeof event.data.videoId === "string" ? event.data.videoId : undefined;
      void runProbe(videoId);
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    hasPendingProbe = false;
    pendingProbeVideoId = undefined;
    pageWindow.removeEventListener("message", onMessage);
    delete pageWindow[PROBE_DISPOSE_KEY];
  };

  pageWindow.addEventListener("message", onMessage);
  pageWindow[PROBE_DISPOSE_KEY] = dispose;
}
