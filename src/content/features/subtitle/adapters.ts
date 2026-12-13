import type {
  SubtitleCapture,
  SubtitleCapturePattern,
  SubtitleCue,
  SubtitleNetworkFormat,
} from "../../../shared/subtitle-types";
import { cleanSubtitleText, parseCapturedSubtitle } from "./parsers";
import { buildPortedSubtitleAdapters } from "./ported-adapters";

export interface SubtitleCueTrack {
  adapterId: string;
  cues: SubtitleCue[];
  media?: HTMLMediaElement;
  experimental?: boolean;
  url?: string;
  lang?: string;
  isAsr?: boolean;
  isIncremental?: boolean;
}

export interface SubtitleCueSource {
  subscribe(listener: (track: SubtitleCueTrack) => void): () => void;
}

export interface SubtitleAdapterContext {
  document: Document;
  captures: SubtitleCaptureHub;
}

export interface SubtitleMountConfig {
  videoSelector?: string;
  containerSelector?: string;
  controlBarSelector?: string;
  insertBeforeSelector?: string;
  asrCompatible?: boolean;
}

export interface SubtitleAdapter {
  id: string;
  experimental?: boolean;
  mountConfig?: SubtitleMountConfig;
  capturePatterns: SubtitleCapturePattern[];
  matches(url: URL): boolean;
  hook(context: SubtitleAdapterContext): SubtitleCueSource;
}

type CaptureListener = (capture: SubtitleCapture) => void;

/** Fan captured responses out to the adapter that requested each URL pattern. */
export class SubtitleCaptureHub {
  private readonly listeners = new Map<string, Set<CaptureListener>>();

  subscribe(adapterId: string, listener: CaptureListener): () => void {
    const listeners = this.listeners.get(adapterId) ?? new Set();
    listeners.add(listener);
    this.listeners.set(adapterId, listeners);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.listeners.delete(adapterId);
    };
  }

  emit(capture: SubtitleCapture): void {
    for (const listener of this.listeners.get(capture.adapterId) ?? []) {
      listener(capture);
    }
  }
}

function hostMatches(
  url: URL,
  hosts: readonly string[],
  hostPattern?: RegExp,
): boolean {
  if (hostPattern && hostPattern.test(url.hostname)) return true;
  return hosts.some(
    (host) => url.hostname === host || url.hostname.endsWith(`.${host}`),
  );
}

const STORYBOARD_VTT_URL_RE =
  /(?:thumb|thumbnail|storyboard|sprite|trickplay|preview|bif)[^/]*\.vtt(?:$|[?#])/i;
const INCREMENTAL_VTT_PATH_RE =
  /(?:^|[/_-])(?:seg(?:ment)?|chunk|frag(?:ment)?)[_-]?\d*[^/]*\.(?:vtt|webvtt)(?:$|[?#])/i;

/** Return true when a VTT URL looks like a thumbnail/storyboard sprite track. */
export function isStoryboardVttUrl(url: string): boolean {
  return STORYBOARD_VTT_URL_RE.test(url);
}

function extractCaptureMetadata(
  adapterId: string,
  rawUrl: string,
): Pick<SubtitleCueTrack, "url" | "lang" | "isAsr" | "isIncremental"> {
  let lang: string | undefined;
  let isAsr: boolean | undefined;
  let isIncremental = false;
  try {
    const parsed = new URL(rawUrl, "https://example.invalid");
    const params = parsed.searchParams;
    const isYouTubeTimedtext =
      adapterId === "youtube" ||
      adapterId === "youtube-subtitle" ||
      adapterId === "youtubeeducation" ||
      /\/api\/timedtext/i.test(parsed.pathname);
    const tlang = params.get("tlang")?.trim();
    const paramLang = params.get("lang")?.trim();
    lang = tlang || paramLang || undefined;
    const kind = params.get("kind")?.trim().toLowerCase();
    if (kind === "asr") {
      isAsr = true;
    } else if (isYouTubeTimedtext) {
      isAsr = false;
    }
    isIncremental =
      params.has("sq") || INCREMENTAL_VTT_PATH_RE.test(parsed.pathname);
  } catch {
    isIncremental = INCREMENTAL_VTT_PATH_RE.test(rawUrl);
  }
  return {
    url: rawUrl,
    lang,
    isAsr,
    isIncremental,
  };
}

function mediaCandidateMetrics(
  el: HTMLMediaElement,
  viewportW: number,
  viewportH: number,
): {
  isPlaying: boolean;
  isVisible: boolean;
  visibleArea: number;
  totalArea: number;
} {
  const rect = el.getBoundingClientRect();
  const width = Math.max(0, rect.width);
  const height = Math.max(0, rect.height);
  const totalArea = width * height;
  const intersectW = Math.max(
    0,
    Math.min(rect.right, viewportW) - Math.max(rect.left, 0),
  );
  const intersectH = Math.max(
    0,
    Math.min(rect.bottom, viewportH) - Math.max(rect.top, 0),
  );
  const visibleArea = intersectW * intersectH;
  const isVisible = visibleArea > 0;
  const isPlaying = !el.paused && !el.ended && el.readyState >= 2;
  return { isPlaying, isVisible, visibleArea, totalArea };
}

function compareMediaCandidates(
  a: HTMLMediaElement,
  b: HTMLMediaElement,
  viewportW: number,
  viewportH: number,
): number {
  const ma = mediaCandidateMetrics(a, viewportW, viewportH);
  const mb = mediaCandidateMetrics(b, viewportW, viewportH);
  const aActiveVisible = ma.isVisible && ma.isPlaying ? 1 : 0;
  const bActiveVisible = mb.isVisible && mb.isPlaying ? 1 : 0;
  if (bActiveVisible !== aActiveVisible) return bActiveVisible - aActiveVisible;
  const aVisible = ma.isVisible ? 1 : 0;
  const bVisible = mb.isVisible ? 1 : 0;
  if (bVisible !== aVisible) return bVisible - aVisible;
  const aPlaying = ma.isPlaying ? 1 : 0;
  const bPlaying = mb.isPlaying ? 1 : 0;
  if (bPlaying !== aPlaying) return bPlaying - aPlaying;
  if (mb.visibleArea !== ma.visibleArea) return mb.visibleArea - ma.visibleArea;
  return mb.totalArea - ma.totalArea;
}

export function largestMedia(
  document: Document,
  videoSelector?: string,
): HTMLMediaElement | undefined {
  const win = document.defaultView ?? window;
  const viewportW =
    win.innerWidth || document.documentElement?.clientWidth || 1920;
  const viewportH =
    win.innerHeight || document.documentElement?.clientHeight || 1080;

  if (videoSelector) {
    try {
      const preferred = Array.from(
        document.querySelectorAll<HTMLMediaElement>(videoSelector),
      ).filter((el) => el.nodeName === "VIDEO" || el.nodeName === "AUDIO");
      if (preferred.length) {
        preferred.sort((a, b) =>
          compareMediaCandidates(a, b, viewportW, viewportH),
        );
        return preferred[0];
      }
    } catch {
      // Fall back to generic video/audio query.
    }
  }
  const videos = Array.from(document.querySelectorAll("video"));
  if (videos.length) {
    videos.sort((a, b) => compareMediaCandidates(a, b, viewportW, viewportH));
    return videos[0];
  }
  const audios = Array.from(document.querySelectorAll("audio"));
  if (audios.length) {
    audios.sort((a, b) => compareMediaCandidates(a, b, viewportW, viewportH));
    return audios[0];
  }
  return undefined;
}

interface NetworkAdapterOptions {
  path?: RegExp;
  hostPattern?: RegExp;
  experimental?: boolean;
  mountConfig?: SubtitleMountConfig;
}

function networkAdapter(
  id: string,
  hosts: readonly string[],
  urlPattern: string,
  format: SubtitleNetworkFormat,
  options: NetworkAdapterOptions = {},
): SubtitleAdapter {
  const mountConfig = options.mountConfig
    ? { asrCompatible: true, ...options.mountConfig }
    : undefined;
  return {
    id,
    experimental: options.experimental,
    mountConfig,
    capturePatterns: [{ adapterId: id, urlPattern, format }],
    matches: (url) =>
      hostMatches(url, hosts, options.hostPattern) &&
      (!options.path || options.path.test(url.pathname)),
    hook: ({ document, captures }) => ({
      subscribe: (listener) =>
        captures.subscribe(id, (capture) => {
          if (isStoryboardVttUrl(capture.url)) return;
          const cues = parseCapturedSubtitle(capture.format, capture.body);
          if (cues.length) {
            const metadata = extractCaptureMetadata(id, capture.url);
            listener({
              adapterId: id,
              cues,
              media: largestMedia(document, mountConfig?.videoSelector),
              experimental: options.experimental,
              ...metadata,
            });
          }
        }),
    }),
  };
}

/** Convert browser TextTrack cues to the engine's serializable cue shape. */
export function textTrackCues(track: Pick<TextTrack, "cues">): SubtitleCue[] {
  const cues = track.cues;
  if (!cues) return [];
  const output: SubtitleCue[] = [];
  for (let index = 0; index < cues.length; index += 1) {
    const cue = cues[index];
    if (!cue || !("text" in cue) || typeof cue.text !== "string") continue;
    const text = cleanSubtitleText(cue.text);
    if (cue.endTime <= cue.startTime || !text) continue;
    output.push({
      id: cue.id || String(index + 1),
      start: cue.startTime,
      end: cue.endTime,
      text,
    });
  }
  return output;
}

function isCaptionTrackKind(kind: string | undefined): boolean {
  const normalized = (kind ?? "").toLowerCase();
  return normalized === "subtitles" || normalized === "captions";
}

function trackSource(document: Document): SubtitleCueSource {
  return {
    subscribe(listener) {
      const modes = new Map<TextTrack, TextTrackMode>();
      const hashes = new WeakMap<TextTrack, string>();
      const listenedElements = new Set<HTMLTrackElement>();
      const listenedTracks = new Set<TextTrack>();
      const listenedTrackLists = new Set<TextTrackList>();

      const emitIfChanged = (
        track: TextTrack,
        media: HTMLMediaElement,
        trackElement?: HTMLTrackElement,
      ): void => {
        const cues = textTrackCues(track);
        if (!cues.length) return;
        const hash = cues
          .map((cue) => `${cue.start}|${cue.end}|${cue.text}`)
          .join("\u0000");
        if (hashes.get(track) === hash) return;
        hashes.set(track, hash);
        const lang =
          track.language?.trim() || trackElement?.srclang?.trim() || undefined;
        const url = trackElement?.src || undefined;
        listener({
          adapterId: "generic-track",
          cues,
          media,
          url,
          lang,
        });
      };

      const watchTrack = (
        track: TextTrack,
        trackElement?: HTMLTrackElement,
      ): void => {
        if (
          !listenedTracks.has(track) &&
          typeof track.addEventListener === "function"
        ) {
          listenedTracks.add(track);
          track.addEventListener("cuechange", scan);
        }
        if (trackElement && !listenedElements.has(trackElement)) {
          listenedElements.add(trackElement);
          trackElement.addEventListener("load", scan);
        }
      };

      const scan = (): void => {
        const videos = document.getElementsByTagName("video");
        const audios = document.getElementsByTagName("audio");
        if (videos.length === 0 && audios.length === 0) return;

        const mediaElements: HTMLMediaElement[] = [
          ...Array.from(videos),
          ...Array.from(audios),
        ];

        for (const media of mediaElements) {
          const elementByTrack = new Map<TextTrack, HTMLTrackElement>();
          const orderedTracks: TextTrack[] = [];
          const seenTracks = new Set<TextTrack>();

          for (const el of media.querySelectorAll("track")) {
            const trackElement = el as HTMLTrackElement;
            if (!isCaptionTrackKind(trackElement.kind)) continue;
            let track: TextTrack;
            try {
              track = trackElement.track;
            } catch {
              continue;
            }
            if (!track) continue;
            elementByTrack.set(track, trackElement);
            if (!seenTracks.has(track)) {
              seenTracks.add(track);
              orderedTracks.push(track);
            }
          }

          let trackList: TextTrackList | undefined;
          try {
            trackList = media.textTracks;
          } catch {
            trackList = undefined;
          }
          if (trackList) {
            if (
              !listenedTrackLists.has(trackList) &&
              typeof trackList.addEventListener === "function"
            ) {
              listenedTrackLists.add(trackList);
              trackList.addEventListener("change", scan);
              trackList.addEventListener("addtrack", scan);
            }
            for (let i = 0; i < trackList.length; i += 1) {
              const track = trackList[i];
              if (!track || !isCaptionTrackKind(track.kind)) continue;
              if (!seenTracks.has(track)) {
                seenTracks.add(track);
                orderedTracks.push(track);
              }
            }
          }

          if (!orderedTracks.length) continue;

          // Inspect active ("showing") or already-loaded ("hidden" with cues) tracks
          // without forcing "showing" -> "hidden" or triggering loads on disabled tracks.
          const activeTracks = orderedTracks.filter(
            (track) =>
              track.mode === "showing" ||
              (track.mode === "hidden" && (track.cues?.length ?? 0) > 0),
          );

          if (activeTracks.length) {
            for (const track of activeTracks) {
              const trackElement = elementByTrack.get(track);
              watchTrack(track, trackElement);
              emitIfChanged(track, media, trackElement);
            }
            continue;
          }

          // Fallback: if no track is active yet, load only the explicit `default` track.
          const defaultTrack = orderedTracks.find(
            (track) => elementByTrack.get(track)?.default === true,
          );
          if (defaultTrack) {
            const trackElement = elementByTrack.get(defaultTrack);
            if (defaultTrack.mode === "disabled") {
              if (!modes.has(defaultTrack)) {
                modes.set(defaultTrack, defaultTrack.mode);
              }
              try {
                defaultTrack.mode = "hidden";
              } catch {
                // A managed player may expose a read-only mode.
              }
            }
            watchTrack(defaultTrack, trackElement);
            emitIfChanged(defaultTrack, media, trackElement);
          }
        }
      };

      const observer = new MutationObserver(scan);
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["src", "kind", "default"],
      });
      const interval = window.setInterval(scan, 1_000);
      scan();
      return () => {
        observer.disconnect();
        window.clearInterval(interval);
        for (const el of listenedElements) {
          el.removeEventListener("load", scan);
        }
        listenedElements.clear();
        for (const track of listenedTracks) {
          try {
            track.removeEventListener("cuechange", scan);
          } catch {
            // Ignore detached tracks.
          }
        }
        listenedTracks.clear();
        for (const trackList of listenedTrackLists) {
          try {
            trackList.removeEventListener("change", scan);
            trackList.removeEventListener("addtrack", scan);
          } catch {
            // Ignore detached track lists.
          }
        }
        listenedTrackLists.clear();
        for (const [track, mode] of modes) {
          try {
            track.mode = mode;
          } catch {
            // A detached native track may reject writes.
          }
        }
      };
    },
  };
}

const VTT_PATTERN = "(?:\\.vtt(?:$|[?#])|subtitle|caption|texttrack)";
const VTT_SRT_PATTERN =
  "(?:\\.(?:vtt|srt|webvtt)(?:$|[?#])|subtitle|caption|texttrack)";
const TTML_PATTERN =
  "(?:\\.ttml(?:$|[?#])|\\.dfxp(?:$|[?#])|timedtext|subtitle)";

export const SUBTITLE_ADAPTERS: readonly SubtitleAdapter[] = [
  networkAdapter(
    "youtube",
    [
      "youtube.com",
      "youtubekids.com",
      "youtube-nocookie.com",
      "youtubeeducation.com",
    ],
    "(?:youtube\\.com|youtubekids\\.com|youtube-nocookie\\.com|youtubeeducation\\.com)/api/timedtext",
    "auto",
    {
      mountConfig: {
        videoSelector: "video.html5-main-video, video",
        containerSelector: "#movie_player, .html5-video-player",
        controlBarSelector: ".ytp-right-controls",
      },
    },
  ),
  networkAdapter(
    "netflix",
    ["netflix.com"],
    "(?:[?&]o=|timedtext|\\.dfxp(?:$|[?#])|\\.ttml(?:$|[?#]))",
    "ttml",
  ),
  networkAdapter(
    "primevideo",
    [
      "primevideo.com",
      "amazon.com",
      "amazon.co.uk",
      "amazon.de",
      "amazon.co.jp",
    ],
    TTML_PATTERN,
    "ttml",
  ),
  networkAdapter("disneyplus", ["disneyplus.com"], VTT_PATTERN, "auto", {
    experimental: true,
  }),
  networkAdapter(
    "hbomax",
    ["max.com", "hbomax.com", "hbogoasia.com", "hbogoasia.tw"],
    VTT_PATTERN,
    "auto",
    { experimental: true },
  ),
  networkAdapter("hulu", ["hulu.com"], VTT_PATTERN, "auto", {
    experimental: true,
  }),
  networkAdapter("coursera", ["coursera.org"], VTT_PATTERN, "auto"),
  networkAdapter("udemy", ["udemy.com"], VTT_PATTERN, "auto"),
  networkAdapter("edx", ["edx.org"], VTT_PATTERN, "auto"),
  networkAdapter("khanacademy", ["khanacademy.org"], VTT_PATTERN, "auto"),
  networkAdapter("ted", ["ted.com"], VTT_PATTERN, "auto"),
  networkAdapter("vimeo", ["vimeo.com"], VTT_PATTERN, "auto"),
  networkAdapter("linkedin-learning", ["linkedin.com"], VTT_PATTERN, "auto", {
    path: /^\/learning(?:\/|$)/,
  }),
  networkAdapter(
    "bilibili",
    ["bilibili.com", "bilivideo.com", "hdslb.com"],
    "(?:api\\.bilibili\\.com/x/player/|(?:hdslb|bilivideo)\\.com/.+\\.json|subtitle_url)",
    "bilibili-json",
    {
      mountConfig: {
        videoSelector: ".bpx-player-video-wrap video, video",
        containerSelector: ".bpx-player-video-area, #bilibili-player",
        controlBarSelector: ".bpx-player-control-bottom-right",
      },
    },
  ),
  networkAdapter("twitter", ["twitter.com", "x.com"], VTT_PATTERN, "auto"),
  networkAdapter("facebook", ["facebook.com", "fb.watch"], VTT_PATTERN, "auto"),
  networkAdapter("dailymotion", ["dailymotion.com"], VTT_PATTERN, "auto"),
  // Curated v1 video & anime/streaming adapters (native subtitles + BYOK ASR mount metadata)
  networkAdapter("hanime1", ["hanime1.me", "hanime1.com"], VTT_SRT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: ".plyr__video-wrapper video, video#player, video",
      containerSelector: ".plyr--video",
      controlBarSelector: ".plyr__controls",
      insertBeforeSelector: '[data-plyr="fullscreen"]',
    },
  }),
  networkAdapter("iwara", ["iwara.tv"], VTT_SRT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: ".video-js video, video",
      containerSelector: ".video-js",
      controlBarSelector: ".vjs-control-bar",
      insertBeforeSelector: ".vjs-fullscreen-control",
    },
  }),
  networkAdapter("nicovideo", ["nicovideo.jp"], VTT_SRT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: "video",
      containerSelector: "[class*='PlayerContainer'], .MainVideoPlayer",
      controlBarSelector: ".ControllerContainer-right",
    },
  }),
  networkAdapter("bahamut-ani", ["ani.gamer.com.tw"], VTT_SRT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: ".video-js video, video",
      containerSelector: ".video-js",
      controlBarSelector: ".vjs-control-bar",
      insertBeforeSelector: ".vjs-fullscreen-control",
    },
  }),
  networkAdapter(
    "pornhub",
    ["pornhub.com", "pornhubpremium.com"],
    VTT_SRT_PATTERN,
    "auto",
    {
      mountConfig: {
        videoSelector: "video",
        containerSelector: "#player",
        controlBarSelector: ".mhp1138_controlBar",
      },
    },
  ),
  networkAdapter(
    "xvideos",
    ["xvideos.com", "xvideos2.com", "xvideos3.com", "xnxx.com"],
    VTT_SRT_PATTERN,
    "auto",
    {
      mountConfig: {
        videoSelector: "#html5video video, video",
        containerSelector: "#html5video",
        controlBarSelector: "#html5video .buttons-bar",
      },
    },
  ),
  networkAdapter("spankbang", ["spankbang.com"], VTT_SRT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: ".video-js video, video",
      containerSelector: ".video-js",
      controlBarSelector: ".vjs-control-bar",
      insertBeforeSelector: ".vjs-fullscreen-control",
    },
  }),
  networkAdapter("jable", ["jable.tv", "fs1.app"], VTT_SRT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: ".plyr__video-wrapper video, video",
      containerSelector: ".plyr--video",
      controlBarSelector: ".plyr__controls",
      insertBeforeSelector: '[data-plyr="fullscreen"]',
    },
  }),
  networkAdapter(
    "missav",
    ["missav.com", "missav.ws", "missav.ai", "missav.live", "missav123.com"],
    VTT_SRT_PATTERN,
    "auto",
    {
      hostPattern: /(?:^|\.)missav[0-9]*\.[a-z]{2,}$/i,
      mountConfig: {
        videoSelector: ".plyr__video-wrapper video, video",
        containerSelector: ".plyr--video",
        controlBarSelector: ".plyr__controls",
        insertBeforeSelector: '[data-plyr="captions"], [data-plyr="fullscreen"]',
      },
    },
  ),
  networkAdapter("twitch", ["twitch.tv"], VTT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: "video",
      containerSelector: ".video-player__container",
      controlBarSelector: ".player-controls__right-control-group",
    },
  }),
  networkAdapter("kick", ["kick.com"], VTT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: "video",
      containerSelector: ".video-js, [data-vjs-player]",
      controlBarSelector: ".vjs-control-bar",
      insertBeforeSelector: ".vjs-fullscreen-control",
    },
  }),
  networkAdapter("odysee", ["odysee.com"], VTT_SRT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: ".video-js video, video",
      containerSelector: ".video-js",
      controlBarSelector: ".vjs-control-bar",
      insertBeforeSelector: ".vjs-fullscreen-control",
    },
  }),
  networkAdapter(
    "hianime",
    [
      "hianime.to",
      "hianimez.to",
      "aniwatchtv.to",
      "kaido.to",
      "9animetv.to",
      "megacloud.tv",
      "megacloud.blog",
      "rabbitstream.net",
      "vidplay.online",
    ],
    VTT_SRT_PATTERN,
    "auto",
    {
      mountConfig: {
        videoSelector: ".jw-wrapper video, video",
        containerSelector: ".jw-wrapper",
        controlBarSelector: ".jw-button-container",
        insertBeforeSelector: ".jw-icon-cc, .jw-icon-fullscreen",
      },
    },
  ),
  networkAdapter("rule34video", ["rule34video.com"], VTT_SRT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: "video",
      containerSelector: ".fp-player, .flowplayer",
      controlBarSelector: ".fp-controls",
    },
  }),
  networkAdapter(
    "reddit",
    ["reddit.com"],
    "(?:\\.vtt(?:$|[?#])|v\\.redd\\.it/.+\\.vtt|subtitle|caption)",
    "auto",
    {
      mountConfig: {
        videoSelector: "shreddit-player-2 video, video",
        containerSelector: "shreddit-player-2, .media-element",
        controlBarSelector: ".disappearing-controls",
      },
    },
  ),
  networkAdapter(
    "crunchyroll",
    ["crunchyroll.com"],
    "(?:\\.vtt(?:$|[?#])|\\.ass(?:$|[?#])|subtitle|timedtext)",
    "auto",
    {
      mountConfig: {
        videoSelector: "#vilos video, video",
        containerSelector: "#vilos",
        controlBarSelector: "[data-testid='vilos-controls'], #vilos",
      },
    },
  ),
  networkAdapter(
    "tver",
    ["tver.jp"],
    "(?:track.*(?:[0-9a-z]{12}\\.vtt|[0-9a-z-]{36}\\?ts=)|\\.vtt(?:$|[?#]))",
    "auto",
    {
      mountConfig: {
        videoSelector: "video",
        containerSelector: "[class^='PlayerLayout_container']",
        controlBarSelector: "[class^='VodController_buttons']",
        insertBeforeSelector: "[class*='VodController_subtitle']",
      },
    },
  ),
  networkAdapter(
    "hstream",
    ["hstream.moe"],
    "(?:/texttrack/.*\\.(?:vtt|webvtt)|\\.vtt(?:$|[?#]))",
    "auto",
    {
      mountConfig: {
        videoSelector: "video-js video, video",
        containerSelector: "video-js[id^='vjs_video'], .video-container",
        controlBarSelector: ".vjs-control-bar",
        insertBeforeSelector: ".vjs-playback-rate",
      },
    },
  ),
  networkAdapter("rumble", ["rumble.com"], VTT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: "video",
      containerSelector: ".video-player",
      controlBarSelector:
        ".videoPlayer-Rumble-cls > div > div:nth-child(5) > div:nth-child(3)",
      insertBeforeSelector: "[title='Playback settings']",
    },
  }),
  networkAdapter("vk", ["vk.com", "vkvideo.ru"], VTT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: ".videoplayer_media_provider video, video",
      containerSelector: "#video_player, .videoplayer_media_provider",
      controlBarSelector: ".videoplayer_controls",
      insertBeforeSelector: ".videoplayer_btn_subtitles",
    },
  }),
  ...buildPortedSubtitleAdapters(networkAdapter),
  {
    id: "generic-track",
    capturePatterns: [],
    matches: () => true,
    hook: ({ document }) => trackSource(document),
  },
];

export function matchingSubtitleAdapters(
  value: string | URL,
): SubtitleAdapter[] {
  let url: URL;
  try {
    url = value instanceof URL ? value : new URL(value);
  } catch {
    return [];
  }
  return SUBTITLE_ADAPTERS.filter((adapter) => adapter.matches(url));
}

export function getCuratedVideoSiteMount(
  value: string | URL,
): SubtitleMountConfig | undefined {
  const normalized =
    typeof value === "string" && value.trim() && !value.includes("://")
      ? `https://${value.trim()}/`
      : value;
  const matched = matchingSubtitleAdapters(normalized).find(
    (adapter) => adapter.id !== "generic-track" && adapter.mountConfig,
  );
  return matched?.mountConfig;
}
