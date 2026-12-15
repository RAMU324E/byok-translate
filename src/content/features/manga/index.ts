/**
 * Clean-room BYOK Manga & Image Visual Translation Content Feature.
 * - Unified frosted terracotta edge-dock slot (with matching standalone fallback) on manga chapters
 * - Smart chapter discovery, cover-grid exclusion, 9 lazy-src attrs, weighted tall-webtoon concurrency
 * - Right-click "翻译图片 / 还原图片" on ANY website (including overlay-wrapped images)
 * - Viewport-gated centered loading spinner (guaranteed cleanup on finish/error)
 * - Alt-hold instant original image peek
 */

import "../../../manga/manga-page-helper.js";
import {
  getMangaSiteSelectorRules,
  isInvalidMangaImageSrc,
  matchMangaHost,
} from "../../../shared/manga-sites";
import { sendToBackground } from "../../../shared/messages";
import type { MangaUpscaleModel } from "../../../shared/types";
import { createStyleEl, h, svgEl } from "../../render/dom-builder";
import { setUiLocaleOverride, t } from "../../../ui/shared/i18n";
import type { FeatureContext } from "../context";
import {
  FLOAT_BALL_EXPORT_MANGA_EVENT,
  FLOAT_BALL_MANGA_EXPORT_STATE_EVENT,
  FLOAT_BALL_PICK_IMAGE_EVENT,
  FLOAT_BALL_UPSCALE_SELECT_EVENT,
  FLOAT_BALL_UPSCALE_STATE_EVENT,
  FLOAT_DOCK_READY_EVENT,
  type EdgeDockBridge,
  type EdgeDockMangaSlotHandle,
  type EdgeDockMangaSlotState,
  type MangaUpscaleSelectDetail,
  type MangaUpscaleUiState,
} from "../float-ball";
import {
  buildTranslatedMangaPdf,
  buildTranslatedMangaZip,
  sanitizeExportFilename,
  triggerBlobDownload,
  type MangaExportFormat,
} from "./exporter";
import { extractPrimaryImageFromHtml, findNextPageUrl } from "./lookahead";

interface MangaPageHelperApi {
  LAZY_SRC_ATTRS?: readonly string[];
  isPlaceholderImageSrc?(src: string): boolean;
  getComicLoomsShadowRoot?(): ShadowRoot | null;
  isComicLoomsOpen?(): boolean;
  isComicLoomsBigViewerOpen?(): boolean;
  getComicLoomsBigImages?(): HTMLImageElement[];
  isHiddenMangaImage?(img: Element | null): boolean;
  isDecorativeBackdropOrCoverImg?(img: Element | null): boolean;
  isStrictNonReaderPath?(): boolean;
  isBadMangaImgUrl?(url: string): boolean;
  isAdMangaAlt?(alt: string): boolean;
  isMangaCatalogOrDetailPage?(
    candidates?: number | readonly HTMLImageElement[],
  ): boolean;
  isBadMangaAncestor?(el: Element | null): boolean;
  isMultiColCoverGrid?(
    input: HTMLImageElement | readonly HTMLImageElement[],
  ): boolean;
  discoverMangaImagesSmart(
    imgRule?: { inValidSrcRegex?: string[] } | null,
    opts?: { strictChapter?: boolean },
    invalidRegexFn?: ((url: string) => boolean) | null,
  ): HTMLImageElement[];
  isAutoDetectedMangaPage(
    imgRule?: { inValidSrcRegex?: string[] } | null,
    invalidRegexFn?: ((url: string) => boolean) | null,
  ): boolean;
  getLazyImageSrc(
    img: HTMLImageElement,
    invalidRegexFn?: (url: string) => boolean,
  ): string | { src?: string; fromLazyAttr?: boolean; attrName?: string | null };
  resolveContextImageTarget(srcUrl?: string): HTMLImageElement | null;
  mountFixedImageSpinner(
    img: HTMLImageElement,
    spinnerEl: HTMLElement,
    boxW?: number,
    boxH?: number,
  ): boolean;
  resolvePreloadRootMargin(scope?: string): string;
  resolveMangaConcurrency(val?: number): number;
  getViewportPriorityBucket?(ele?: Element | null): number;
  acquireMangaSlot(
    order?: number,
    maxConcurrency?: number,
    isPriority?: boolean,
    ele?: HTMLImageElement | null,
  ): Promise<(() => void) | null>;
  cancelQueuedMangaSlots(): void;
}

type ActiveMangaUpscaleModel = Exclude<MangaUpscaleModel, "off">;

interface ImageRecord {
  origSrc: string;
  realOrigSrc: string;
  origSrcset: string;
  origDecodingAttr: string | null;
  pictureSources: Array<{ el: HTMLSourceElement; srcset: string }>;
  lazyAttrs: Array<[string, string]>;
  lazySourceAttr?: string;
  pairedBgEl: HTMLElement | null;
  origBgImage: string;
  translatedUrl: string;
  cacheGen: number;
  active: boolean;
  wordless?: boolean;
  upscaledOnly?: boolean;
  upscaledModel?: MangaUpscaleModel;
}

const DEFAULT_LAZY_SRC_ATTRS = [
  "data-original",
  "data-src",
  "data-lazy-src",
  "data-echo",
  "data-url",
  "data-img",
  "data-image",
  "data-actualsrc",
  "data-cfsrc",
] as const;

const CHAPTER_ATTR_FILTER: string[] = [
  "src",
  "srcset",
  "hidden",
  "class",
  "style",
  ...DEFAULT_LAZY_SRC_ATTRS,
];

const imageRecords = new WeakMap<HTMLImageElement, ImageRecord>();
const PAGE_URL_CACHE_MAX_ENTRIES = 48;
const PAGE_URL_CACHE_MAX_CHARS = 48 * 1024 * 1024;
const pageUrlCache = new Map<string, string>();
let pageUrlCacheChars = 0;
let cacheGeneration = 0;
let pageRenderKey: string | undefined;
let pageUpscaleModel: MangaUpscaleModel | undefined;

function mangaRenderKey({ manga, services, service, targetLanguage }: FeatureContext["config"]): string {
  // Background may fall back to another configured vision service. Never include credentials.
  return JSON.stringify([
    targetLanguage, manga.glossary, manga.direction, manga.fontFamily,
    manga.customFont, manga.fontScale, manga.visionService, service,
    Object.entries(services ?? {}).map(([id, svc]) => [
      id, svc.kind, svc.enabled, svc.baseUrl, svc.apiPath, svc.model, svc.reasoningEffort,
      Boolean(svc.apiKey?.trim()),
    ]),
  ]);
}

const SAME_LANGUAGE_URL_CACHE_MAX = 200;
const sameLanguageUrls = new Set<string>();

function rememberSameLanguageUrl(url: string): void {
  if (!url || (url.startsWith("data:image/") && url.length > 256)) return;
  if (sameLanguageUrls.has(url)) {
    sameLanguageUrls.delete(url);
  }
  sameLanguageUrls.add(url);
  while (sameLanguageUrls.size > SAME_LANGUAGE_URL_CACHE_MAX) {
    const oldest = sameLanguageUrls.values().next().value;
    if (oldest === undefined) break;
    sameLanguageUrls.delete(oldest);
  }
}

function clearSameLanguageUrls(): void {
  sameLanguageUrls.clear();
}

interface PersistedComicLoomsExportEntry {
  key: string;
  sortKey: number;
  isComicLooms: true;
  dataUrl: string;
  wordless?: boolean;
}

interface PersistedComicLoomsExportBucket {
  shadowRoot: ShadowRoot;
  cacheGen: number;
  records: Map<string, PersistedComicLoomsExportEntry>;
}

const persistedComicLoomsExports = new Map<
  string,
  PersistedComicLoomsExportBucket
>();

function clearPersistedComicLoomsExports(): void {
  persistedComicLoomsExports.clear();
}

function getPageUrlCache(url: string): string | undefined {
  if (!url || (url.startsWith("data:image/") && url.length > 256)) {
    return undefined;
  }
  const val = pageUrlCache.get(url);
  if (val !== undefined) {
    pageUrlCache.delete(url);
    pageUrlCache.set(url, val);
  }
  return val;
}

function setPageUrlCache(url: string, dataUrl: string): void {
  if (!url || !dataUrl) return;
  if (url.startsWith("data:image/") && url.length > 256) return;
  if (dataUrl.length > PAGE_URL_CACHE_MAX_CHARS) return;
  sameLanguageUrls.delete(url);
  const prev = pageUrlCache.get(url);
  if (prev !== undefined) {
    pageUrlCacheChars = Math.max(0, pageUrlCacheChars - prev.length);
    pageUrlCache.delete(url);
  }
  pageUrlCache.set(url, dataUrl);
  pageUrlCacheChars += dataUrl.length;
  while (
    pageUrlCache.size > PAGE_URL_CACHE_MAX_ENTRIES ||
    (pageUrlCache.size > 1 && pageUrlCacheChars > PAGE_URL_CACHE_MAX_CHARS)
  ) {
    const oldest = pageUrlCache.keys().next().value;
    if (oldest === undefined) break;
    const oldestVal = pageUrlCache.get(oldest);
    if (oldestVal !== undefined) {
      pageUrlCacheChars = Math.max(0, pageUrlCacheChars - oldestVal.length);
    }
    pageUrlCache.delete(oldest);
  }
}

function clearPageUrlCache(): void {
  pageUrlCache.clear();
  pageUrlCacheChars = 0;
}

function resolveSessionExportMaxChars(): number {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return 96 * 1024 * 1024;
  }
  const isCoarse = Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
  const shortSide = Math.min(
    window.screen?.width || window.innerWidth || 1024,
    window.screen?.height || window.innerHeight || 1024,
  );
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(
    navigator.userAgent || "",
  );
  return isCoarse || isMobileUa || shortSide <= 600
    ? 32 * 1024 * 1024
    : 96 * 1024 * 1024;
}

const AUTO_FOLLOW_STORAGE_KEY = "byok:manga-auto-follow";
const UPSCALE_FOLLOW_KEY = "byok:manga-upscale-follow";
const AUTO_FOLLOW_TTL_MS = 30 * 60 * 1000;

const NON_SERIES_SLUGS = new Set([
  "page",
  "pages",
  "popular",
  "latest",
  "recent",
  "search",
  "ranking",
  "rankings",
  "trending",
  "hot",
  "new",
  "top",
  "genre",
  "genres",
  "tag",
  "tags",
  "category",
  "categories",
  "list",
  "all",
  "updates",
  "bookmark",
  "bookmarks",
  "library",
  "history",
  "chapter",
  "chapters",
  "chap",
  "ch",
  "episode",
  "episodes",
  "ep",
  "read",
  "reader",
  "view",
  "viewer",
  "detail",
  "details",
  "info",
  "raw",
  "en",
  "ja",
  "jp",
  "zh",
  "ko",
]);

const CHAPTER_TAIL_PATTERN =
  "(?:chapter|chap|ch|episode|ep)[-_.]?\\d+(?:[._-]\\d+)*(?:[a-z])?(?:[-_](?:raw|en|eng|jp|ja|zh|cn|kr|v\\d+|end|final|part[-_]?\\d+|fix|fixed|uncensored|spoiler))*";
const CHAPTER_ONLY_SLUG_RE = new RegExp(
  `^(?:(?:vol|volume|v)[-_.]?\\d+[-_])?${CHAPTER_TAIL_PATTERN}$`,
  "i",
);
const SLUG_WITH_CHAPTER_SUFFIX_RE = new RegExp(
  `^(.+?)(?:[-_](?:vol|volume|v)[-_.]?\\d+)?[-_]${CHAPTER_TAIL_PATTERN}$`,
  "i",
);
const FLAT_CHAPTER_PATH_RE = new RegExp(
  `^\\/([^/]+?)(?:[-_](?:vol|volume|v)[-_.]?\\d+)?[-_]${CHAPTER_TAIL_PATTERN}(?:\\/.*)?$`,
  "i",
);

function normalizeSeriesSlug(rawSlug: string): string {
  if (!rawSlug || CHAPTER_ONLY_SLUG_RE.test(rawSlug)) return "";
  let slug = rawSlug;
  const stripped = slug.match(SLUG_WITH_CHAPTER_SUFFIX_RE);
  if (stripped) {
    slug = stripped[1]!;
  }
  if (!slug || NON_SERIES_SLUGS.has(slug) || CHAPTER_ONLY_SLUG_RE.test(slug)) {
    return "";
  }
  return slug;
}

export function extractMangaSeriesKey(pathname: string): string {
  const normalized = (pathname || "")
    .split(/[?#]/)[0]!
    .replace(/\/+$/, "")
    .replace(/\.(?:html?|php)$/i, "");
  if (!normalized) return "";

  const ehMatch = normalized.match(/^\/s\/[a-z0-9]+\/(\d+)-\d+$/i);
  if (ehMatch) {
    return `/g/${ehMatch[1]}`;
  }

  const galleryMatch = normalized.match(/^\/g\/(\d+)(?:\/[a-f0-9]+)?$/i);
  if (galleryMatch) {
    return `/g/${galleryMatch[1]}`;
  }

  const pixivMatch = normalized.match(/^\/(?:[a-z]{2}\/)?artworks\/(\d+)$/i);
  if (pixivMatch) {
    return `/artworks/${pixivMatch[1]}`;
  }

  const stdMatch = normalized.match(
    /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/(manga|comic|comics|series|title|titles|manhwa|manhua|webtoon|book|books|work|works|doujin)\/([^/?#]+)(?:\/([^/?#]+))?(?:\/|$)/i,
  );
  if (stdMatch) {
    const kind = stdMatch[1]!.toLowerCase();
    const seg2 = stdMatch[2]!.toLowerCase();
    const seg3 = (stdMatch[3] || "").toLowerCase();

    if (NON_SERIES_SLUGS.has(seg2)) {
      if (seg3 && !/^\d+$/.test(seg3)) {
        const thirdSlug = normalizeSeriesSlug(seg3);
        if (thirdSlug) {
          return `/${kind}/${thirdSlug}`;
        }
      }
      return "";
    }

    const slug = normalizeSeriesSlug(seg2);
    if (!slug) {
      return "";
    }
    return `/${kind}/${slug}`;
  }

  const firstSeg = normalized.slice(1).split("/")[0]?.toLowerCase() ?? "";
  if (firstSeg && !CHAPTER_ONLY_SLUG_RE.test(firstSeg)) {
    const flatMatch = normalized.match(FLAT_CHAPTER_PATH_RE);
    if (flatMatch) {
      const seriesSlug = flatMatch[1]!.toLowerCase();
      if (
        seriesSlug &&
        !NON_SERIES_SLUGS.has(seriesSlug) &&
        !CHAPTER_ONLY_SLUG_RE.test(seriesSlug)
      ) {
        return `/flat/${seriesSlug}`;
      }
    }
  }

  return "";
}

interface AutoFollowState {
  host: string;
  seriesKey?: string;
  ts: number;
  seq: number;
}

function readAutoFollowSession(): AutoFollowState | null {
  try {
    const raw = window.sessionStorage?.getItem(AUTO_FOLLOW_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AutoFollowState>;
    if (
      typeof parsed?.host !== "string" ||
      parsed.host !== window.location.hostname ||
      typeof parsed.ts !== "number" ||
      Date.now() - parsed.ts > AUTO_FOLLOW_TTL_MS
    ) {
      return null;
    }
    const storedSeries =
      typeof parsed.seriesKey === "string" ? parsed.seriesKey : "";
    const currentSeries = extractMangaSeriesKey(window.location.pathname);
    if (storedSeries && currentSeries && storedSeries !== currentSeries) {
      return null;
    }
    const seq =
      typeof parsed.seq === "number" && Number.isFinite(parsed.seq) && parsed.seq >= 0
        ? Math.floor(parsed.seq)
        : 0;
    return {
      host: parsed.host,
      ...(storedSeries ? { seriesKey: storedSeries } : {}),
      ts: parsed.ts,
      seq,
    };
  } catch {
    return null;
  }
}

function writeAutoFollowSession(
  active: boolean,
  seq = 0,
  fallbackSeriesKey = "",
): void {
  try {
    if (!active) {
      window.sessionStorage?.removeItem(AUTO_FOLLOW_STORAGE_KEY);
      return;
    }
    const seriesKey =
      extractMangaSeriesKey(window.location.pathname) || fallbackSeriesKey;
    const payload: AutoFollowState = {
      host: window.location.hostname,
      ...(seriesKey ? { seriesKey } : {}),
      ts: Date.now(),
      seq: Math.max(0, Math.floor(seq)),
    };
    window.sessionStorage?.setItem(
      AUTO_FOLLOW_STORAGE_KEY,
      JSON.stringify(payload),
    );
  } catch {
    // ignore restricted sessionStorage contexts
  }
}

interface UpscaleFollowState {
  host: string;
  seriesKey?: string;
  model: ActiveMangaUpscaleModel;
  ts: number;
}

function readUpscaleFollowSession(): UpscaleFollowState | null {
  try {
    const raw = window.sessionStorage?.getItem(UPSCALE_FOLLOW_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UpscaleFollowState>;
    const model = normalizeMangaUpscaleModel(parsed?.model);
    if (
      model === "off" ||
      typeof parsed?.host !== "string" ||
      parsed.host !== window.location.hostname ||
      typeof parsed.ts !== "number" ||
      Date.now() - parsed.ts > AUTO_FOLLOW_TTL_MS
    ) {
      return null;
    }
    const storedSeries =
      typeof parsed.seriesKey === "string" ? parsed.seriesKey : "";
    const currentSeries = extractMangaSeriesKey(window.location.pathname);
    if (storedSeries && currentSeries && storedSeries !== currentSeries) {
      window.sessionStorage?.removeItem(UPSCALE_FOLLOW_KEY);
      return null;
    }
    return {
      host: parsed.host,
      ...(storedSeries ? { seriesKey: storedSeries } : {}),
      model,
      ts: parsed.ts,
    };
  } catch {
    return null;
  }
}

function writeUpscaleFollowSession(
  model: MangaUpscaleModel,
  fallbackSeriesKey = "",
): void {
  try {
    if (model === "off") {
      window.sessionStorage?.removeItem(UPSCALE_FOLLOW_KEY);
      return;
    }
    const seriesKey =
      extractMangaSeriesKey(window.location.pathname) || fallbackSeriesKey;
    const payload: UpscaleFollowState = {
      host: window.location.hostname,
      ...(seriesKey ? { seriesKey } : {}),
      model,
      ts: Date.now(),
    };
    window.sessionStorage?.setItem(UPSCALE_FOLLOW_KEY, JSON.stringify(payload));
  } catch {
    // ignore restricted sessionStorage contexts
  }
}

function resolveStandaloneUpscaleConcurrency(): number {
  if (typeof navigator === "undefined" || typeof window === "undefined") {
    return 2;
  }
  const ua = navigator.userAgent || "";
  const isCoarse = Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
  const shortSide = Math.min(
    window.screen?.width || window.innerWidth || 1024,
    window.screen?.height || window.innerHeight || 1024,
  );
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  return isMobileUa || (isCoarse && shortSide <= 600) ? 1 : 2;
}

function getHelper(): MangaPageHelperApi | undefined {
  return (
    globalThis as unknown as { BYOKMangaPageHelper?: MangaPageHelperApi }
  ).BYOKMangaPageHelper;
}

export function resolveRuntimeMangaConcurrency(configured: number): number {
  const base = Math.max(1, Math.round(configured || 10));
  if (typeof navigator === "undefined" || typeof window === "undefined") {
    return base;
  }
  const ua = navigator.userAgent || "";
  const isCoarse = Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
  const shortSide = Math.min(
    window.screen?.width || window.innerWidth || 1024,
    window.screen?.height || window.innerHeight || 1024,
  );
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  if (isMobileUa || isCoarse) {
    // Cap concurrent WASM/Canvas/VLM jobs on phones (3) and tablets (5) to avoid mobile OOM kills
    const cap = shortSide <= 600 ? 3 : 5;
    return Math.min(base, cap);
  }
  return base;
}

function showToast(text: string, isError = false): void {
  const prev = document.querySelector('[data-byok="manga-toast"]');
  prev?.remove();
  const el = document.createElement("div");
  el.dataset.byok = "manga-toast";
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
    isError
      ? "background:rgba(165,52,40,0.94);border:1px solid rgba(255,224,214,0.22)"
      : "background:rgba(28,24,22,0.92);border:1px solid rgba(220,200,185,0.16)",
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

function getRealImageUrlInfo(img: HTMLImageElement): {
  url: string;
  fromLazyAttr: boolean;
} {
  const helper = getHelper();
  const lazy = helper?.getLazyImageSrc?.(img);
  if (typeof lazy === "string") {
    if (lazy) return { url: lazy, fromLazyAttr: false };
  } else if (lazy?.src) {
    return { url: lazy.src, fromLazyAttr: Boolean(lazy.fromLazyAttr) };
  }
  return { url: img.src || img.currentSrc || "", fromLazyAttr: false };
}

function getRealImageUrl(img: HTMLImageElement): string {
  return getRealImageUrlInfo(img).url;
}

function createImageSpinner(
  img: HTMLImageElement,
  labelText?: string,
): (() => void) | null {
  const helper = getHelper();
  if (!helper?.mountFixedImageSpinner) return null;
  const spinner = document.createElement("div");
  spinner.dataset.byokSpinner = "1";
  spinner.style.cssText = [
    "display:flex",
    "flex-direction:column",
    "align-items:center",
    "justify-content:center",
    "gap:6px",
    "width:92px",
    "height:74px",
    "border-radius:12px",
    "background:rgba(28,24,22,0.88)",
    "border:1px solid rgba(220,200,185,0.16)",
    "color:#f4ede4",
    "font:500 12px/1.2 system-ui,'PingFang SC',sans-serif",
    "box-shadow:0 8px 24px rgba(14,10,8,0.36)",
    "backdrop-filter:blur(6px)",
    "-webkit-backdrop-filter:blur(6px)",
    "pointer-events:none",
    "z-index:2147483645",
  ].join(";");
  const labelSpan = h("span", undefined, labelText || t("mangaPage.detecting"));
  spinner.append(
    svgEl(
      "svg",
      {
        viewBox: "0 0 24 24",
        width: 24,
        height: 24,
        fill: "none",
        stroke: "#d4846a",
        "stroke-width": "2.4",
        "stroke-linecap": "round",
      },
      svgEl("circle", { cx: 12, cy: 12, r: 9, opacity: "0.25" }),
      svgEl(
        "path",
        { d: "M21 12a9 9 0 0 0-9-9" },
        svgEl("animateTransform", {
          attributeName: "transform",
          type: "rotate",
          from: "0 12 12",
          to: "360 12 12",
          dur: "0.85s",
          repeatCount: "indefinite",
        }),
      ),
    ),
    labelSpan,
  );
  const mounted = helper.mountFixedImageSpinner(img, spinner, 92, 74);
  if (!mounted) {
    spinner.remove();
    return null;
  }
  return () => {
    try {
      spinner.remove();
    } catch {
      // ignore
    }
  };
}

/** Wait briefly for an incomplete <img> to decode before local/blob capture. */
function waitForImageDecode(
  img: HTMLImageElement,
  timeoutMs = 6000,
): Promise<void> {
  if (img.complete) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.removeEventListener("load", finish);
      img.removeEventListener("error", finish);
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    img.addEventListener("load", finish, { once: true });
    img.addEventListener("error", finish, { once: true });
  });
}

/** Read a page-origin blob: URL directly in the content script (background SW cannot fetch page blob: URLs). */
async function readBlobUrlAsDataUrl(blobUrl: string): Promise<string> {
  try {
    const resp = await fetch(blobUrl);
    if (!resp.ok) return "";
    const blob = await resp.blob();
    if (!blob.size) return "";
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () =>
        resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => resolve("");
      reader.readAsDataURL(blob);
    });
  } catch {
    return "";
  }
}

/** Try fast same-origin canvas capture first (for blob:/canvas-readable images), fallback to background anti-hotlink fetch. */
export function tryCaptureDataUrlLocally(
  img: HTMLImageElement,
  expectedRealUrl?: string,
): string {
  try {
    const src = img.currentSrc || img.src || "";
    if (expectedRealUrl) {
      if (src !== expectedRealUrl) {
        let sameResolved = false;
        try {
          sameResolved =
            Boolean(src) &&
            new URL(src, window.location.href).href ===
              new URL(expectedRealUrl, window.location.href).href;
        } catch {
          sameResolved = false;
        }
        if (!sameResolved) return "";
      }
    }
    if (src.startsWith("data:image/")) return src;
    if (!img.complete || img.naturalWidth < 16 || img.naturalHeight < 16) {
      return "";
    }
    // Always let background fetch cross-origin URLs (faster & avoids tainted canvas)
    if (src.startsWith("http://") || src.startsWith("https://")) {
      const u = new URL(src, window.location.href);
      if (u.origin !== window.location.origin) return "";
    }
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    try {
      const ctx = c.getContext("2d");
      if (!ctx) return "";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0);
      return c.toDataURL("image/jpeg", 0.92);
    } finally {
      c.width = 0;
      c.height = 0;
    }
  } catch {
    return "";
  }
}

async function captureLocalOrBlobImageDataUrl(
  img: HTMLImageElement,
  realUrl: string,
): Promise<string> {
  // Never screenshot an already-translated <img> or return its translated data:image/ src
  if (img.dataset.byokTranslated === "1") {
    if (
      realUrl.startsWith("data:image/") &&
      realUrl !== (img.currentSrc || img.src)
    ) {
      return realUrl;
    }
    if (realUrl.startsWith("blob:")) {
      return await readBlobUrlAsDataUrl(realUrl);
    }
    return "";
  }
  if (realUrl.startsWith("data:image/")) return realUrl;
  const direct = tryCaptureDataUrlLocally(img, realUrl);
  if (direct) return direct;
  if (realUrl.startsWith("blob:")) {
    const fromBlob = await readBlobUrlAsDataUrl(realUrl);
    if (fromBlob) return fromBlob;
    await waitForImageDecode(img, 5000);
    return tryCaptureDataUrlLocally(img, realUrl);
  }
  return "";
}

/**
 * Detect twin CSS background-image display layers paired with visually hidden <img> tags
 * (e.g. X.com / react-native-web `<Image>` renders a sibling `<div style="background-image:url(...)">`
 * over an `<img style="opacity:0;z-index:-1">`).
 */
function findPairedBgDisplayEl(
  img: HTMLImageElement,
  origUrl?: string,
): HTMLElement | null {
  try {
    const cs = window.getComputedStyle(img);
    const imgHiddenByStyle =
      Number.parseFloat(cs.opacity || "1") < 0.05 || cs.zIndex === "-1";
    const candidates: Array<Element | null | undefined> = [
      img.previousElementSibling,
      img.nextElementSibling,
      img.parentElement,
    ];
    const normOrig = (origUrl || img.currentSrc || img.src || "").split("?")[0];
    for (const cand of candidates) {
      if (!(cand instanceof HTMLElement)) continue;
      const bg = window.getComputedStyle(cand).backgroundImage || cand.style.backgroundImage || "";
      if (!bg || bg === "none" || !bg.includes("url(")) continue;
      if (imgHiddenByStyle || (normOrig && bg.includes(normOrig))) {
        return cand;
      }
    }
  } catch {
    // ignore style errors in headless/jsdom environments
  }
  return null;
}

function applyTranslatedImage(
  img: HTMLImageElement,
  translatedUrl: string,
  realOrigUrl?: string,
  currentCacheGen = cacheGeneration,
  wordless = false,
  upscaleMeta?: { upscaledOnly?: boolean; upscaledModel?: MangaUpscaleModel },
): void {
  const existing = imageRecords.get(img);
  const origSrc = existing?.origSrc ?? img.getAttribute("src") ?? img.src ?? "";
  const realOrigSrc = existing?.realOrigSrc || realOrigUrl || origSrc;
  const origSrcset = existing?.origSrcset ?? img.getAttribute("srcset") ?? "";
  const origDecodingAttr =
    existing !== undefined
      ? existing.origDecodingAttr
      : img.getAttribute("decoding");
  const pictureSources: Array<{ el: HTMLSourceElement; srcset: string }> =
    existing?.pictureSources ? [...existing.pictureSources] : [];
  if (img.parentElement?.tagName === "PICTURE") {
    for (const child of Array.from(img.parentElement.children)) {
      if (child instanceof HTMLSourceElement) {
        const ss = child.getAttribute("srcset");
        if (ss !== null) {
          if (!pictureSources.some((entry) => entry.el === child)) {
            pictureSources.push({ el: child, srcset: ss });
          }
          child.removeAttribute("srcset");
        }
      }
    }
  }
  const lazyAttrNames = getHelper()?.LAZY_SRC_ATTRS ?? DEFAULT_LAZY_SRC_ATTRS;
  const lazyAttrs: Array<[string, string]> = existing?.lazyAttrs
    ? [...existing.lazyAttrs]
    : [];
  let lazySourceAttr = existing?.lazySourceAttr;
  for (const attr of lazyAttrNames) {
    const val = img.getAttribute(attr);
    if (val !== null) {
      if (!existing && !lazyAttrs.length) {
        const source = getHelper()?.getLazyImageSrc?.(img);
        if (typeof source === "object" && source?.src === realOrigSrc && source.attrName) {
          lazySourceAttr = source.attrName;
        }
      }
      if (!lazyAttrs.some(([k]) => k === attr)) {
        lazyAttrs.push([attr, val]);
      }
      img.removeAttribute(attr);
    }
  }
  const pairedBgEl =
    existing?.pairedBgEl?.isConnected
      ? existing.pairedBgEl
      : findPairedBgDisplayEl(img, realOrigSrc);
  const origBgImage =
    existing?.pairedBgEl === pairedBgEl && existing?.origBgImage
      ? existing.origBgImage
      : pairedBgEl
        ? pairedBgEl.style.backgroundImage ||
          window.getComputedStyle(pairedBgEl).backgroundImage ||
          ""
        : "";
  imageRecords.set(img, {
    origSrc,
    realOrigSrc,
    origSrcset,
    origDecodingAttr,
    pictureSources,
    lazyAttrs,
    lazySourceAttr,
    pairedBgEl,
    origBgImage,
    translatedUrl,
    cacheGen: currentCacheGen,
    active: true,
    ...(wordless ? { wordless: true } : {}),
    ...(upscaleMeta?.upscaledOnly
      ? {
          upscaledOnly: true,
          ...(upscaleMeta.upscaledModel
            ? { upscaledModel: upscaleMeta.upscaledModel }
            : {}),
        }
      : {}),
  });
  img.dataset.byokTranslated = "1";
  if (origSrcset) img.removeAttribute("srcset");
  img.decoding = "async";
  img.src = translatedUrl;
  if (pairedBgEl) {
    pairedBgEl.style.backgroundImage = `url("${translatedUrl}")`;
  }
}

function restoreOriginalImage(img: HTMLImageElement): boolean {
  const rec = imageRecords.get(img);
  if (!rec || !rec.active) return false;
  rec.active = false;
  delete img.dataset.byokTranslated;
  if (rec.origSrcset) {
    img.setAttribute("srcset", rec.origSrcset);
  }
  for (const { el, srcset } of rec.pictureSources) {
    if (el.isConnected) {
      el.setAttribute("srcset", srcset);
    }
  }
  for (const [attr, val] of rec.lazyAttrs) {
    img.setAttribute(attr, val);
  }
  if (rec.origDecodingAttr !== null) {
    img.setAttribute("decoding", rec.origDecodingAttr);
  } else {
    img.removeAttribute("decoding");
  }
  img.src = rec.realOrigSrc || rec.origSrc;
  if (rec.pairedBgEl?.isConnected) {
    rec.pairedBgEl.style.backgroundImage = rec.origBgImage;
  }
  return true;
}

export type MangaDisposer = (() => void) & { refresh?: () => void };

function normalizeMangaUpscaleModel(value: unknown): MangaUpscaleModel {
  return value === "artcnn-c4f32" ||
    value === "waifu2x-upconv7" ||
    value === "span-ludvae"
    ? value
    : "off";
}

function isCoarsePointer(): boolean {
  if (typeof window === "undefined") return false;
  const coarse = Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
  const mobileUa =
    typeof navigator !== "undefined" &&
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
  return coarse || mobileUa;
}

function labelForMangaUpscaleModel(model: MangaUpscaleModel): string {
  switch (model) {
    case "artcnn-c4f32":
      return t("floatBall.upscaleArtcnn");
    case "waifu2x-upconv7":
      return t("floatBall.upscaleWaifu2x");
    case "span-ludvae":
      return t("floatBall.upscaleSpan");
    default:
      return t("floatBall.upscaleOff");
  }
}

export function initManga(ctx: FeatureContext): MangaDisposer {
  setUiLocaleOverride(ctx.config.uiLanguage);
  if (!ctx.config.manga?.enabled) return () => undefined;

  let disposed = false;
  let chapterActive = false;
  let chapterRunId = 0;
  let chapterStartHref = "";
  let chapterStartSeriesKey = "";
  let chapterErrorShownForRun = -1;
  let upscaleDowngradeNotified = false;
  let lastSyncedConfig: FeatureContext["config"] | undefined;
  let lastSyncedConfigUpscale: MangaUpscaleModel = normalizeMangaUpscaleModel(
    ctx.config.manga?.upscaleModel,
  );
  let lastUpscaleModel: MangaUpscaleModel = lastSyncedConfigUpscale;
  let pendingUpscaleModelOverride: MangaUpscaleModel | null = null;
  let upscaleChapterActive = false;
  let activeStandaloneUpscaleModel: MangaUpscaleModel = "off";
  let upscaleRunId = 0;
  let upscaleStartHref = "";
  let upscaleStartSeriesKey = "";
  let upscaleTrackedImages: HTMLImageElement[] = [];
  let upscaleTrackedSet = new WeakSet<HTMLImageElement>();
  let upscaleTrackedOrigUrlMap = new WeakMap<HTMLImageElement, string>();
  let upscaleTotalCount = 0;
  let upscaleDoneCount = 0;
  let upscaleSucceededCount = 0;
  let upscaleSettledSet = new WeakSet<HTMLImageElement>();
  let upscaleSucceededSet = new WeakSet<HTMLImageElement>();
  let upscaleInFlightCount = 0;
  const upscaleInFlightImgs = new WeakSet<HTMLImageElement>();
  const activeUpscaleSpinners = new Set<() => void>();
  let upscaleDomObserver: MutationObserver | null = null;
  let upscaleComicLoomsObserver: MutationObserver | null = null;
  let upscaleComicLoomsRootObserver: MutationObserver | null = null;
  let upscaleObservedClTarget: Node | null = null;
  let upscaleObservedClRoot: Element | null = null;
  let upscaleRescanTimer: number | null = null;
  let upscaleLoadListener: ((event: Event) => void) | null = null;
  let upscaleRouteListener: (() => void) | null = null;
  let upscaleScrollListener: (() => void) | null = null;
  let upscaleAutoFollowTimers: number[] = [];
  const clearUpscaleAutoFollowTimers = (): void => {
    for (const id of upscaleAutoFollowTimers) window.clearTimeout(id);
    upscaleAutoFollowTimers = [];
  };
  let upscaleRunningJobs = 0;
  const upscaleJobQueue: Array<{
    runId: number;
    resolve: (release: (() => void) | null) => void;
  }> = [];
  let chapterScope = "all";
  let activeChapterCount = 0;
  let activePriorityCount = 0;
  const isChapterBusy = (): boolean => chapterActive && activeChapterCount > 0;
  const isMangaBusy = (): boolean => activePriorityCount > 0 || isChapterBusy();
  let doneCount = 0;
  let totalCount = 0;
  let sameLangCount = 0;
  let foreignTranslatedCount = 0;
  let sameLangCountedImgs = new WeakSet<HTMLImageElement>();
  let foreignCountedImgs = new WeakSet<HTMLImageElement>();
  const inFlightImgs = new WeakSet<HTMLImageElement>();
  const pendingChapterSources = new Map<string, HTMLImageElement>();
  const activeChapterSpinners = new Set<() => void>();
  const pendingSlotSpinnerMounts = new Map<HTMLImageElement, () => void>();
  let chapterObserver: IntersectionObserver | null = null;
  let chapterDomObserver: MutationObserver | null = null;
  let comicLoomsObserver: MutationObserver | null = null;
  let comicLoomsRootObserver: MutationObserver | null = null;
  let observedComicLoomsTarget: Node | null = null;
  let observedComicLoomsRoot: Element | null = null;
  let chapterRescanTimer: number | null = null;
  let chapterRescanDelayMs: number | null = null;
  let lastRescannedHref = window.location.href;
  let lastRefreshedHref = window.location.href;
  let lastRefreshedPathname = window.location.pathname;
  let chapterLoadListener: ((event: Event) => void) | null = null;
  let chapterRouteListener: (() => void) | null = null;
  let chapterScrollListener: (() => void) | null = null;
  let chapterScrollTimer: number | null = null;
  let uiUpdateBatchDepth = 0;
  let uiUpdateDirty = false;
  let domObserver: MutationObserver | null = null;
  let lookaheadAbort: AbortController | null = null;
  let lookaheadTimer: number | null = null;
  const prefetchedNextUrlMap = new Map<
    string,
    { imageUrl: string | null; followingUrl: string | null }
  >();
  const prefetchedImageUrls = new Set<string>();
  let trackedImages: HTMLImageElement[] = [];
  const detachedRestorableImgRefs = new Set<WeakRef<HTMLImageElement>>();
  const rememberDetachedRestorableImg = (img: HTMLImageElement): void => {
    if (!imageRecords.get(img)?.active) return;
    if (typeof WeakRef !== "function") return;
    detachedRestorableImgRefs.add(new WeakRef(img));
    if (detachedRestorableImgRefs.size > 64) {
      for (const ref of detachedRestorableImgRefs) {
        const derefImg = ref.deref();
        if (!derefImg || derefImg.isConnected || !imageRecords.get(derefImg)?.active) {
          detachedRestorableImgRefs.delete(ref);
        }
      }
    }
  };
  let trackedSet = new WeakSet<HTMLImageElement>();
  let settledChapterImgs = new WeakSet<HTMLImageElement>();
  let pendingObservedSet = new WeakSet<HTMLImageElement>();
  let trackedOrigUrlMap = new WeakMap<HTMLImageElement, string>();
  let chapterOrderMap = new WeakMap<HTMLImageElement, number>();
  let nextPageOrder = 0;
  let autoFollowTimers: number[] = [];
  const clearAutoFollowTimers = (): void => {
    for (const id of autoFollowTimers) window.clearTimeout(id);
    autoFollowTimers = [];
  };
  let buttonMounted = false;
  let dockedSlot: EdgeDockMangaSlotHandle | null = null;
  let buttonHost: HTMLDivElement | null = null;
  let standaloneDockEl: HTMLElement | null = null;
  let buttonEl: HTMLButtonElement | null = null;
  let badgeEl: HTMLSpanElement | null = null;

  // Exportable translated-page registry (persists across Comic Looms virtualized scroll unmount & live config refresh)
  const SESSION_EXPORT_MAX_PAGES = 160;
  const SESSION_EXPORT_MAX_CHARS = resolveSessionExportMaxChars();
  const getPageExportKey = (): string =>
    `${window.location.origin}${window.location.pathname}`;
  interface SessionExportRecord {
    key: string;
    sortKey: number;
    isComicLooms: boolean;
    dataUrl: string;
    img: HTMLImageElement | null;
    cacheGen: number;
    clShadow?: ShadowRoot | null;
    clPageKey?: string;
    wordless?: boolean;
  }
  const sessionTranslatedExports = new Map<string, SessionExportRecord>();
  const imgExportKeyMap = new WeakMap<HTMLImageElement, string>();
  let sessionExportChars = 0;
  let exportFallbackSeq = 0;
  let exportBusy = false;

  // Alt-hold original peek state
  let lastPointerX = 0;
  let lastPointerY = 0;
  let peekingImg: HTMLImageElement | null = null;
  const siteSelectorRules = getMangaSiteSelectorRules(window.location.hostname);

  const getExportablePageCount = (): number => {
    let hasAnyTranslatedText = false;
    for (const rec of sessionTranslatedExports.values()) {
      if (!rec.wordless) {
        hasAnyTranslatedText = true;
        break;
      }
    }
    return hasAnyTranslatedText ? sessionTranslatedExports.size : 0;
  };

  const extractUrlChapterKey = (rawUrl: string): string | null => {
    if (!rawUrl || rawUrl.startsWith("data:") || rawUrl.startsWith("blob:")) {
      return null;
    }
    try {
      const parsed = new URL(rawUrl, window.location.href);
      const queryKey =
        parsed.searchParams.get("chapterId") ||
        parsed.searchParams.get("chapter_id") ||
        parsed.searchParams.get("chapter");
      if (queryKey && /^\d+(?:\.\d+)?$/.test(queryKey.trim())) {
        return `q:${queryKey.trim()}`;
      }
      const chapterMatch = parsed.pathname.match(
        /(?:^|\/)(chapters?|ch|episodes?|ep)(?:\/|[-_])?(\d+(?:\.\d+)?)(?=\/|$)/i,
      );
      if (chapterMatch) {
        return `${chapterMatch[1]!.toLowerCase()}:${chapterMatch[2]}`;
      }
      const bookMatch = parsed.pathname.match(
        /(?:^|\/)(books?)(?:\/|[-_])?(\d+(?:\.\d+)?)(?=\/|$)/i,
      );
      if (bookMatch) {
        return `${bookMatch[1]!.toLowerCase()}:${bookMatch[2]}`;
      }
    } catch {
      // ignore invalid URL
    }
    return null;
  };

  const pickViewportActiveGroup = (
    groups: HTMLImageElement[][],
  ): HTMLImageElement[] => {
    const vh = window.innerHeight || 800;
    const vw = window.innerWidth || 1280;
    const vCenterY = vh / 2;
    const vCenterX = vw / 2;
    let bestVisibleGroup: HTMLImageElement[] | null = null;
    let bestVisibleOverlap = 0;
    let bestNearestGroup: HTMLImageElement[] | null = null;
    let bestNearestDist = Infinity;

    for (const group of groups) {
      let overlap = 0;
      let groupDist = Infinity;
      for (const img of group) {
        try {
          const r = img.getBoundingClientRect();
          if (r.width <= 0 && r.height <= 0) continue;
          const overlapH = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
          const overlapW = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
          if (overlapH > 0 && overlapW > 0) {
            overlap += overlapH * overlapW;
          }
          const dy =
            r.bottom <= 0
              ? vCenterY - r.bottom
              : r.top >= vh
                ? r.top - vCenterY
                : Math.abs((r.top + r.bottom) / 2 - vCenterY);
          const dx =
            r.right <= 0
              ? vCenterX - r.right
              : r.left >= vw
                ? r.left - vCenterX
                : 0;
          const dist = dx + dy;
          if (dist < groupDist) {
            groupDist = dist;
          }
        } catch {
          // ignore
        }
      }
      if (overlap > bestVisibleOverlap) {
        bestVisibleOverlap = overlap;
        bestVisibleGroup = group;
      }
      if (groupDist < bestNearestDist) {
        bestNearestDist = groupDist;
        bestNearestGroup = group;
      }
    }
    return bestVisibleGroup ?? bestNearestGroup ?? groups[groups.length - 1]!;
  };

  const resolveActiveChapterImages = (
    connected: HTMLImageElement[],
  ): HTMLImageElement[] => {
    if (connected.length <= 1) return connected;

    // 1. Prefer explicit chapter identifiers in original image URLs (e.g. Suwayomi /chapter/17/page/1 vs /chapter/18/page/1)
    const urlGroups = new Map<string, HTMLImageElement[]>();
    let allHaveUrlKey = true;
    for (const img of connected) {
      const rec = imageRecords.get(img);
      const origUrl =
        rec?.realOrigSrc ||
        rec?.origSrc ||
        trackedOrigUrlMap.get(img) ||
        getRealImageUrl(img);
      const key = extractUrlChapterKey(origUrl);
      if (!key) {
        allHaveUrlKey = false;
        break;
      }
      let arr = urlGroups.get(key);
      if (!arr) {
        arr = [];
        urlGroups.set(key, arr);
      }
      arr.push(img);
    }
    if (allHaveUrlKey) {
      if (urlGroups.size <= 1) return connected;
      return pickViewportActiveGroup(Array.from(urlGroups.values()));
    }

    // 2. Fallback to disjoint multi-image DOM chapter containers (e.g. seamless infinite-scroll waterfalls with opaque CDN URLs)
    const ancestorCounts = new Map<Element, number>();
    for (const img of connected) {
      let cur = img.parentElement;
      for (
        let depth = 0;
        depth < 8 && cur && cur !== document.body && cur !== document.documentElement;
        depth++
      ) {
        ancestorCounts.set(cur, (ancestorCounts.get(cur) ?? 0) + 1);
        cur = cur.parentElement;
      }
    }
    const domGroups = new Map<Element, HTMLImageElement[]>();
    for (const img of connected) {
      let cur = img.parentElement;
      let groupRoot: Element | null = null;
      for (
        let depth = 0;
        depth < 8 && cur && cur !== document.body && cur !== document.documentElement;
        depth++
      ) {
        if ((ancestorCounts.get(cur) ?? 0) > 1) {
          groupRoot = cur;
          break;
        }
        cur = cur.parentElement;
      }
      const rootKey = groupRoot ?? document.body ?? document.documentElement;
      if (!rootKey) continue;
      let arr = domGroups.get(rootKey);
      if (!arr) {
        arr = [];
        domGroups.set(rootKey, arr);
      }
      arr.push(img);
    }
    const multiImgContainers = Array.from(domGroups.entries()).filter(
      ([el, imgs]) =>
        el !== document.body && el !== document.documentElement && imgs.length >= 3,
    );
    if (multiImgContainers.length >= 2) {
      const hasNesting = multiImgContainers.some(([a], i) =>
        multiImgContainers.some(
          ([b], j) => i !== j && (a.contains(b) || b.contains(a)),
        ),
      );
      if (!hasNesting) {
        return pickViewportActiveGroup(
          multiImgContainers.map(([, imgs]) => imgs),
        );
      }
    }

    return connected;
  };

  const getChapterProgress = (): { done: number; total: number } => {
    if (!chapterActive) return { done: 0, total: 0 };
    if (getHelper()?.isComicLoomsOpen?.()) {
      return { done: Math.min(doneCount, totalCount), total: totalCount };
    }
    const connected = trackedImages.filter((im) => im.isConnected);
    if (connected.length === 0) {
      return { done: 0, total: 0 };
    }
    const activeImages = resolveActiveChapterImages(connected);
    let settled = 0;
    for (const img of activeImages) {
      if (settledChapterImgs.has(img)) settled++;
    }
    return { done: settled, total: activeImages.length };
  };

  const getSlotState = (): EdgeDockMangaSlotState => {
    const busy = isMangaBusy();
    const badge = isChapterBusy()
      ? (() => {
          const progress = getChapterProgress();
          return progress.total > 0
            ? `${progress.done}/${progress.total}`
            : undefined;
        })()
      : undefined;
    return {
      active: chapterActive,
      busy,
      badge,
      translatedCount: getExportablePageCount(),
    };
  };

  const syncExportState = (): void => {
    const count = getExportablePageCount();
    if (window === window.top) {
      (
        window as Window & { __byokMangaExportCount?: number }
      ).__byokMangaExportCount = count;
      window.dispatchEvent(
        new CustomEvent<{ count: number }>(FLOAT_BALL_MANGA_EXPORT_STATE_EVENT, {
          detail: { count },
        }),
      );
    }
  };

  const getEffectiveUpscaleModel = (): MangaUpscaleModel =>
    pendingUpscaleModelOverride !== null
      ? pendingUpscaleModelOverride
      : normalizeMangaUpscaleModel(ctx.config.manga?.upscaleModel);

  const getUpscaleUiState = (): MangaUpscaleUiState => {
    const activeModel: MangaUpscaleModel = chapterActive
      ? getEffectiveUpscaleModel()
      : upscaleChapterActive
        ? activeStandaloneUpscaleModel
        : "off";
    const standaloneActive = Boolean(
      !chapterActive &&
        upscaleChapterActive &&
        activeStandaloneUpscaleModel !== "off",
    );
    const total = standaloneActive ? upscaleTotalCount : 0;
    const done = standaloneActive
      ? Math.min(upscaleDoneCount, upscaleTotalCount)
      : 0;
    const succeeded = standaloneActive
      ? Math.min(upscaleSucceededCount, done)
      : 0;
    const busy =
      standaloneActive &&
      (upscaleRunningJobs > 0 ||
        upscaleJobQueue.length > 0 ||
        upscaleInFlightCount > 0 ||
        upscaleDoneCount < upscaleTotalCount);
    return {
      activeModel,
      standaloneActive,
      done,
      succeeded,
      total,
      busy,
    };
  };

  const emitUpscaleUiState = (): void => {
    if (window !== window.top) return;
    const state = getUpscaleUiState();
    (
      window as Window & { __byokMangaUpscaleState?: MangaUpscaleUiState }
    ).__byokMangaUpscaleState = state;
    window.dispatchEvent(
      new CustomEvent<MangaUpscaleUiState>(FLOAT_BALL_UPSCALE_STATE_EVENT, {
        detail: state,
      }),
    );
  };

  const markUpscaleSucceeded = (
    img: HTMLImageElement,
    runId: number,
  ): void => {
    if (disposed || !upscaleChapterActive || runId !== upscaleRunId) return;
    if (!upscaleTrackedSet.has(img)) return;
    if (upscaleSucceededSet.has(img)) return;
    upscaleSucceededSet.add(img);
    upscaleSucceededCount = Math.min(
      upscaleTotalCount,
      upscaleSucceededCount + 1,
    );
  };

  const markUpscaleSettled = (
    img: HTMLImageElement,
    runId: number,
  ): void => {
    if (disposed || !upscaleChapterActive || runId !== upscaleRunId) return;
    if (!upscaleTrackedSet.has(img)) return;
    if (upscaleSettledSet.has(img)) return;
    upscaleSettledSet.add(img);
    upscaleDoneCount = Math.min(upscaleTotalCount, upscaleDoneCount + 1);
    emitUpscaleUiState();
  };

  const persistUpscaleModelConfig = (model: MangaUpscaleModel): void => {
    const payload = {
      type: "setConfig" as const,
      patch: {
        manga: {
          upscaleModel: model,
        } as unknown as FeatureContext["config"]["manga"],
      },
    };
    void sendToBackground(payload).catch(() => {
      try {
        const res = chrome.runtime?.sendMessage?.(payload) as
          | Promise<unknown>
          | undefined;
        void res?.catch?.(() => undefined);
      } catch {
        // ignore in unit tests
      }
    });
  };

  const getComicLoomsImageIndex = (img: HTMLImageElement): number | null => {
    // Strictly gate on Comic Looms ShadowRoot ownership so generic [data-index] wrappers on normal sites never collide
    const clShadow = getHelper()?.getComicLoomsShadowRoot?.();
    if (!clShadow || img.getRootNode() !== clShadow) return null;
    const raw =
      img.getAttribute("d-index") ??
      img.getAttribute("data-index") ??
      img.closest?.("[d-index]")?.getAttribute("d-index") ??
      img.closest?.("[data-index]")?.getAttribute("data-index");
    if (raw !== null && raw !== undefined && /^\d+$/.test(raw.trim())) {
      const parsed = Number.parseInt(raw.trim(), 10);
      if (Number.isSafeInteger(parsed) && parsed >= 0) {
        return parsed;
      }
    }
    return null;
  };

  const recordExportableTranslation = (
    img: HTMLImageElement,
    translatedUrl: string,
    realOrigSrc: string,
    opts?: { wordless?: boolean; cacheGen?: number },
  ): void => {
    if (!translatedUrl.startsWith("data:image/")) return;
    const isWordless = Boolean(opts?.wordless);
    const recordCacheGen = opts?.cacheGen ?? cacheGeneration;
    const clIdx = getComicLoomsImageIndex(img);
    const isComicLooms = clIdx !== null;
    let key: string;
    let sortKey: number;
    if (isComicLooms) {
      key = `cl:${clIdx}`;
      sortKey = clIdx;
    } else if (realOrigSrc) {
      key = `url:${realOrigSrc}`;
      sortKey = chapterOrderMap.get(img) ?? 100_000 + exportFallbackSeq++;
    } else {
      key = imgExportKeyMap.get(img) ?? `dom:${exportFallbackSeq++}`;
      sortKey = chapterOrderMap.get(img) ?? 100_000 + exportFallbackSeq++;
    }

    const existing = sessionTranslatedExports.get(key);
    if (existing) {
      sessionExportChars = Math.max(
        0,
        sessionExportChars - existing.dataUrl.length,
      );
      sortKey = Math.min(existing.sortKey, sortKey);
      sessionTranslatedExports.delete(key);
    }
    const clShadowForRec = isComicLooms
      ? (getHelper()?.getComicLoomsShadowRoot?.() ?? null)
      : null;
    sessionTranslatedExports.set(key, {
      key,
      sortKey,
      isComicLooms,
      dataUrl: translatedUrl,
      img: isComicLooms ? null : img,
      cacheGen: recordCacheGen,
      ...(isComicLooms
        ? { clShadow: clShadowForRec, clPageKey: getPageExportKey() }
        : {}),
      ...(isWordless ? { wordless: true } : {}),
    });
    sessionExportChars += translatedUrl.length;
    imgExportKeyMap.set(img, key);

    if (isComicLooms && recordCacheGen === cacheGeneration) {
      const persisted = persistedComicLoomsExports.get(getPageExportKey());
      if (persisted && persisted.cacheGen === cacheGeneration) {
        persisted.records.set(key, {
          key,
          sortKey,
          isComicLooms: true,
          dataUrl: translatedUrl,
          ...(isWordless ? { wordless: true } : {}),
        });
      }
    }

    while (
      sessionTranslatedExports.size > SESSION_EXPORT_MAX_PAGES ||
      (sessionTranslatedExports.size > 1 &&
        sessionExportChars > SESSION_EXPORT_MAX_CHARS)
    ) {
      let evictKey: string | undefined;
      for (const [k, rec] of sessionTranslatedExports.entries()) {
        if (rec.wordless && k !== key) {
          evictKey = k;
          break;
        }
      }
      if (evictKey === undefined) {
        if (isWordless && sessionTranslatedExports.has(key)) {
          evictKey = key;
        } else {
          evictKey = sessionTranslatedExports.keys().next().value;
        }
      }
      if (evictKey === undefined) break;
      const evicted = sessionTranslatedExports.get(evictKey);
      if (evicted) {
        sessionExportChars = Math.max(
          0,
          sessionExportChars - evicted.dataUrl.length,
        );
        if (evicted.isComicLooms) {
          persistedComicLoomsExports
            .get(getPageExportKey())
            ?.records.delete(evictKey);
        }
        if (evicted.img && imgExportKeyMap.get(evicted.img) === evictKey) {
          imgExportKeyMap.delete(evicted.img);
        }
      }
      if (evictKey === key) {
        imgExportKeyMap.delete(img);
      }
      sessionTranslatedExports.delete(evictKey);
    }
    syncExportState();
  };

  const removeExportableTranslation = (img: HTMLImageElement): void => {
    const key = imgExportKeyMap.get(img);
    if (!key) return;
    imgExportKeyMap.delete(img);
    persistedComicLoomsExports.get(getPageExportKey())?.records.delete(key);
    const existing = sessionTranslatedExports.get(key);
    if (existing) {
      sessionExportChars = Math.max(
        0,
        sessionExportChars - existing.dataUrl.length,
      );
      sessionTranslatedExports.delete(key);
      syncExportState();
    }
  };

  const clearAllExportableTranslations = (clearPersisted = true): void => {
    if (clearPersisted) {
      persistedComicLoomsExports.delete(getPageExportKey());
    }
    if (sessionTranslatedExports.size === 0) return;
    sessionTranslatedExports.clear();
    sessionExportChars = 0;
    syncExportState();
  };

  const collectExportPages = (): Array<{ dataUrl: string }> => {
    const domOrderMap = new WeakMap<HTMLImageElement, number>();
    let domIdx = 0;
    for (const img of Array.from(
      document.querySelectorAll<HTMLImageElement>("img"),
    )) {
      domOrderMap.set(img, domIdx++);
    }
    // Partition Comic Looms and regular DOM records to keep strict weak ordering and prevent interleaving
    const clRecords: SessionExportRecord[] = [];
    const domRecords: SessionExportRecord[] = [];
    for (const rec of sessionTranslatedExports.values()) {
      if (rec.isComicLooms) clRecords.push(rec);
      else domRecords.push(rec);
    }
    clRecords.sort((a, b) => a.sortKey - b.sortKey);

    // Only use visual DOM order when every non-CL record points to a distinct connected <img>
    const seenDomIndices = new Set<number>();
    let canUseDomOrder = domRecords.length > 0;
    for (const rec of domRecords) {
      const idx = rec.img ? domOrderMap.get(rec.img) : undefined;
      if (idx === undefined || seenDomIndices.has(idx)) {
        canUseDomOrder = false;
        break;
      }
      seenDomIndices.add(idx);
    }
    domRecords.sort((a, b) => {
      if (canUseDomOrder) {
        const da = domOrderMap.get(a.img!)!;
        const db = domOrderMap.get(b.img!)!;
        if (da !== db) return da - db;
      }
      return a.sortKey - b.sortKey;
    });

    return [...clRecords, ...domRecords].map((rec) => ({
      dataUrl: rec.dataUrl,
    }));
  };

  const exportTranslatedManga = async (
    format: MangaExportFormat,
  ): Promise<void> => {
    if (disposed || exportBusy) return;
    stopImagePicker();
    const pages = getExportablePageCount() > 0 ? collectExportPages() : [];
    if (!pages.length) {
      showToast(t("mangaPage.exportEmpty"));
      return;
    }
    exportBusy = true;
    showToast(t("mangaPage.exporting", { count: pages.length }));
    try {
      const blob =
        format === "zip"
          ? buildTranslatedMangaZip(pages)
          : await buildTranslatedMangaPdf(pages);
      if (disposed) return;
      const filename = sanitizeExportFilename(
        document.title || window.location.hostname,
        format,
      );
      triggerBlobDownload(blob, filename);
      showToast(
        t("mangaPage.exportDone", {
          count: pages.length,
          format: format.toUpperCase(),
        }),
      );
    } catch (err) {
      if (disposed) return;
      showToast(
        t("mangaPage.exportFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        true,
      );
    } finally {
      exportBusy = false;
    }
  };

  const updateButtonUi = (): void => {
    if (uiUpdateBatchDepth > 0) {
      uiUpdateDirty = true;
      return;
    }
    const state = getSlotState();
    if (dockedSlot) {
      dockedSlot.setState(state);
      return;
    }
    if (!buttonEl || !badgeEl) return;
    buttonEl.setAttribute("aria-pressed", String(state.active));
    buttonEl.dataset.busy = state.busy ? "1" : "0";
    if (standaloneDockEl) {
      standaloneDockEl.dataset.active =
        state.active || state.busy ? "true" : "false";
    }
    if (state.badge) {
      badgeEl.textContent = state.badge;
      badgeEl.hidden = false;
    } else {
      badgeEl.textContent = "";
      badgeEl.hidden = true;
    }
  };

  const clearStaleImageRecordIfSwapped = (
    img: HTMLImageElement,
    currentUrl?: string,
  ): ImageRecord | undefined => {
    const existing = imageRecords.get(img);
    if (!existing) return undefined;
    const realUrl = currentUrl ?? getRealImageUrl(img);
    if (
      realUrl &&
      !realUrl.startsWith("data:image/") &&
      realUrl !== existing.translatedUrl &&
      realUrl !== existing.realOrigSrc &&
      realUrl !== existing.origSrc
    ) {
      imageRecords.delete(img);
      sameLangCountedImgs.delete(img);
      foreignCountedImgs.delete(img);
      delete img.dataset.byokTranslated;
      return undefined;
    }
    return existing;
  };

  const syncRenderConfigChange = (): void => {
    if (disposed) return;
    const configUpscale = normalizeMangaUpscaleModel(
      ctx.config.manga?.upscaleModel,
    );
    const configChanged =
      ctx.config !== lastSyncedConfig || configUpscale !== lastSyncedConfigUpscale;
    if (!configChanged) return;
    lastSyncedConfig = ctx.config;
    lastSyncedConfigUpscale = configUpscale;
    pendingUpscaleModelOverride = null;
    // The module-level URL and WeakMap caches outlive a feature remount.
    const key = mangaRenderKey(ctx.config);
    const renderChanged = pageRenderKey !== undefined && key !== pageRenderKey;
    const upscaleChanged =
      (pageUpscaleModel !== undefined && configUpscale !== pageUpscaleModel) ||
      configUpscale !== lastUpscaleModel;
    pageRenderKey = key;
    pageUpscaleModel = configUpscale;
    lastUpscaleModel = configUpscale;
    if (!renderChanged && !upscaleChanged) return;
    cacheGeneration += 1;
    clearPageUrlCache();
    if (renderChanged) clearSameLanguageUrls();
    clearPersistedComicLoomsExports();
    prefetchedImageUrls.clear();
    upscaleDowngradeNotified = false;
  };
  syncRenderConfigChange();

  const runBatchedUiUpdates = (fn: () => void): void => {
    uiUpdateBatchDepth++;
    try {
      fn();
    } finally {
      uiUpdateBatchDepth = Math.max(0, uiUpdateBatchDepth - 1);
      if (uiUpdateBatchDepth === 0 && uiUpdateDirty) {
        uiUpdateDirty = false;
        updateButtonUi();
      }
    }
  };

  const isImageInViewport = (img: HTMLImageElement): boolean => {
    const rect = img.getBoundingClientRect();
    const vh = window.innerHeight || 800;
    const vw = window.innerWidth || 1280;
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      rect.bottom > 0 &&
      rect.top < vh &&
      rect.right > 0 &&
      rect.left < vw
    );
  };

  const getImageViewportBucket = (img: HTMLImageElement): number => {
    const helperBucket = getHelper()?.getViewportPriorityBucket?.(img);
    if (typeof helperBucket === "number") return helperBucket;
    if (!img.isConnected || typeof img.getBoundingClientRect !== "function") {
      return 2;
    }
    try {
      const r = img.getBoundingClientRect();
      if (r.width < 10 && r.height < 10) return 2;
      const vh = window.innerHeight || 800;
      const vw = window.innerWidth || 1280;
      const horizVisible = r.right > 0 && r.left < vw;
      const vertVisible = r.bottom > 0 && r.top < vh;
      if (horizVisible && vertVisible) return 0;
      if (horizVisible) {
        if (r.top >= vh && r.top < vh * 3) return 1;
        if (r.bottom <= 0) return 3;
      } else if (vertVisible) {
        let rtl = Boolean(img.closest?.('[dir="rtl"]'));
        if (!rtl && typeof window.getComputedStyle === "function") {
          const selfStyle = window.getComputedStyle(img);
          const pStyle = img.parentElement
            ? window.getComputedStyle(img.parentElement)
            : null;
          rtl =
            selfStyle?.direction === "rtl" ||
            pStyle?.direction === "rtl" ||
            pStyle?.flexDirection === "row-reverse";
        }
        if (rtl) {
          if (r.right <= 0 && r.right > -vw * 2) return 1;
          if (r.left >= vw) return 3;
        } else {
          if (r.left >= vw && r.left < vw * 3) return 1;
          if (r.right <= 0) return 3;
        }
      }
    } catch {
      // ignore
    }
    return 2;
  };

  const sortDispatchByViewport = <T extends { img: HTMLImageElement; idx: number }>(
    items: T[],
  ): T[] => {
    if (items.length <= 1) return items;
    return items
      .map((item) => ({ item, bucket: getImageViewportBucket(item.img) }))
      .sort((a, b) => {
        if (a.bucket !== b.bucket) return a.bucket - b.bucket;
        return a.item.idx - b.item.idx;
      })
      .map((entry) => entry.item);
  };

  const translateSingleImage = async (
    img: HTMLImageElement,
    options: {
      pageOrder: number;
      isPriority: boolean;
      bypassCache?: boolean;
      forceRedraw?: boolean;
    },
  ): Promise<boolean> => {
    if (disposed || !img.isConnected) return false;
    if (inFlightImgs.has(img)) return false;
    syncRenderConfigChange();

    const bypassCache = Boolean(options.bypassCache);
    const forceRedraw = Boolean(options.forceRedraw);
    const isChapterTask = !options.isPriority || forceRedraw;
    const runId = chapterRunId;
    const reqGen = cacheGeneration;
    const currentUrl = getRealImageUrl(img);
    const existing = clearStaleImageRecordIfSwapped(img, currentUrl);
    const wasUpscaledOnly = Boolean(existing?.active && existing.upscaledOnly);
    const wasActiveTranslated = Boolean(
      existing?.active && !existing.upscaledOnly,
    );
    const realUrl = wasUpscaledOnly || wasActiveTranslated
      ? existing!.realOrigSrc || existing!.origSrc || currentUrl
      : currentUrl;

    if (
      !bypassCache &&
      !forceRedraw &&
      wasActiveTranslated &&
      existing!.cacheGen === cacheGeneration
    ) {
      if (existing!.translatedUrl) {
        recordExportableTranslation(
          img,
          existing!.translatedUrl,
          existing!.realOrigSrc || realUrl,
          existing!.wordless ? { wordless: true } : undefined,
        );
        if (!options.isPriority && chapterActive && runId === chapterRunId) {
          settledChapterImgs.add(img);
          doneCount = Math.min(totalCount, doneCount + 1);
        }
        updateButtonUi();
      }
      return true;
    }

    if (!realUrl) return false;
    if (
      img.dataset.byokTranslated === "1" &&
      !wasActiveTranslated &&
      !wasUpscaledOnly &&
      realUrl.startsWith("data:image/")
    ) {
      return false;
    }
    if (!options.isPriority && siteSelectorRules.length > 0 && isInvalidMangaImageSrc(realUrl, siteSelectorRules)) {
      return false;
    }

    let target = img;

    const handleSameLanguagePage = (
      targetUrl: string,
      activeRunId: number,
      isPriority: boolean,
      requestGen: number,
      fromCache: boolean,
    ): void => {
      if (!fromCache && requestGen === cacheGeneration) {
        rememberSameLanguageUrl(targetUrl);
      }
      if (!isPriority && chapterActive && activeRunId === chapterRunId) {
        if (!sameLangCountedImgs.has(target)) {
          sameLangCountedImgs.add(target);
          sameLangCount++;
        }
        const shouldTrip =
          (foreignTranslatedCount === 0 && sameLangCount >= 2) ||
          (sameLangCount >= 3 && sameLangCount >= foreignTranslatedCount * 2);
        if (shouldTrip) {
          clearAllExportableTranslations(true);
          stopChapterTranslation(true, true);
          showToast(t("mangaPage.sameLanguageStopped"));
        } else if (fromCache) {
          settledChapterImgs.add(target);
          doneCount = Math.min(totalCount, doneCount + 1);
          updateButtonUi();
        }
      }
    };

    if (!bypassCache && !forceRedraw) {
      // Fast in-page cache hit (invalidated when cacheGeneration bumps)
      const validExistingUrl =
        existing &&
        !existing.upscaledOnly &&
        existing.cacheGen === cacheGeneration
          ? existing.translatedUrl
          : "";
      const clIdx = getComicLoomsImageIndex(img);
      const clShadowNow =
        clIdx !== null ? (getHelper()?.getComicLoomsShadowRoot?.() ?? null) : null;
      const clCachedRec =
        clIdx !== null
          ? sessionTranslatedExports.get(`cl:${clIdx}`)
          : undefined;
      const clCachedUrl =
        clCachedRec &&
        !clCachedRec.wordless &&
        clCachedRec.cacheGen === cacheGeneration &&
        (!clCachedRec.clShadow || clCachedRec.clShadow === clShadowNow) &&
        (!clCachedRec.clPageKey || clCachedRec.clPageKey === getPageExportKey())
          ? clCachedRec.dataUrl
          : undefined;
      const cachedUrl = validExistingUrl || getPageUrlCache(realUrl) || clCachedUrl;
      if (cachedUrl) {
        const cachedWordless = Boolean(validExistingUrl && existing?.wordless);
        applyTranslatedImage(
          img,
          cachedUrl,
          realUrl,
          cacheGeneration,
          cachedWordless,
        );
        recordExportableTranslation(
          img,
          cachedUrl,
          realUrl,
          cachedWordless ? { wordless: true } : undefined,
        );
        if (!options.isPriority && chapterActive && runId === chapterRunId) {
          if (!cachedWordless && !foreignCountedImgs.has(img)) {
            foreignCountedImgs.add(img);
            foreignTranslatedCount++;
          }
          settledChapterImgs.add(img);
          doneCount = Math.min(totalCount, doneCount + 1);
        }
        updateButtonUi();
        return true;
      }
      if (!options.isPriority && sameLanguageUrls.has(realUrl)) {
        handleSameLanguagePage(realUrl, runId, false, reqGen, true);
        return true;
      }
    }

    const isTargetStillValid = (): boolean => {
      if (!img.isConnected) return false;
      const nowUrl = getRealImageUrl(img);
      if (nowUrl === realUrl) return true;
      if (
        (wasActiveTranslated || wasUpscaledOnly) &&
        existing &&
        imageRecords.get(img) === existing
      ) {
        if (
          nowUrl === existing.translatedUrl ||
          nowUrl === existing.realOrigSrc ||
          nowUrl === existing.origSrc ||
          (img.dataset.byokTranslated === "1" && nowUrl.startsWith("data:image/"))
        ) {
          return true;
        }
      }
      return false;
    };

    const helper = getHelper();
    const concurrency = resolveRuntimeMangaConcurrency(
      ctx.config.manga?.concurrency ?? 10,
    );

    inFlightImgs.add(img);
    if (isChapterTask) {
      activeChapterCount++;
    } else {
      activePriorityCount++;
    }
    updateButtonUi();

    let releaseSlot: (() => void) | null = null;
    let unmountSpinner: (() => void) | null = null;
    let handledSameLanguage = false;
    let completed = false;

    try {
      const spinnerLabel = forceRedraw ? t("manga.redrawing") : undefined;
      const mountSpinner = (): (() => void) | null => {
        if (unmountSpinner) return unmountSpinner;
        const rawUnmount = createImageSpinner(img, spinnerLabel);
        if (!rawUnmount) return null;
        if (isChapterTask) {
          let unmounted = false;
          const cleanup = (): void => {
            if (unmounted) return;
            unmounted = true;
            activeChapterSpinners.delete(cleanup);
            rawUnmount();
          };
          activeChapterSpinners.add(cleanup);
          return cleanup;
        }
        return rawUnmount;
      };

      // Mount spinner immediately for priority tasks or viewport-visible chapter pages;
      // offscreen queued pages stay listener-free until they enter the viewport or acquire a slot.
      if (options.isPriority || isImageInViewport(img)) {
        unmountSpinner = mountSpinner();
      } else if (isChapterTask) {
        pendingSlotSpinnerMounts.set(img, () => {
          if (disposed || !chapterActive || runId !== chapterRunId || !img.isConnected) {
            return;
          }
          unmountSpinner = mountSpinner();
        });
      }

      if (helper?.acquireMangaSlot) {
        releaseSlot = await helper.acquireMangaSlot(
          options.pageOrder,
          concurrency,
          options.isPriority,
          img,
        );
        pendingSlotSpinnerMounts.delete(img);
        if (!releaseSlot || disposed) return false;
        if (isChapterTask && (!chapterActive || runId !== chapterRunId)) {
          return false;
        }
      } else {
        pendingSlotSpinnerMounts.delete(img);
      }

      if (!isTargetStillValid()) {
        return false;
      }

      if (
        isChapterTask &&
        chapterActive &&
        runId === chapterRunId &&
        reqGen !== cacheGeneration
      ) {
        return false;
      }

      unmountSpinner = mountSpinner();

      const localDataUrl = await captureLocalOrBlobImageDataUrl(img, realUrl);
      if (disposed || !img.isConnected) return false;
      if (isChapterTask && (!chapterActive || runId !== chapterRunId)) {
        return false;
      }
      if (!isTargetStillValid()) {
        return false;
      }
      if (
        isChapterTask &&
        chapterActive &&
        runId === chapterRunId &&
        reqGen !== cacheGeneration
      ) {
        return false;
      }

      if (isChapterTask) pendingChapterSources.set(realUrl, img);
      const res = (await chrome.runtime.sendMessage({
        type: "byok_translate_manga_image",
        imageUrl: realUrl,
        imageDataUrl: localDataUrl,
        pageUrl: window.location.href,
        pageOrder: options.pageOrder,
        skipSameLanguage: isChapterTask,
        ...(pendingUpscaleModelOverride !== null
          ? { upscaleModel: pendingUpscaleModelOverride }
          : {}),
        ...(bypassCache ? { bypassCache: true } : {}),
      })) as
        | {
            ok?: boolean;
            dataUrl?: string;
            error?: string;
            translatedCount?: number;
            incomplete?: boolean;
            sameLanguage?: boolean;
            upscaled?: boolean;
            upscaleDowngradedFrom?: string;
          }
        | undefined;

      if (disposed) return false;

      if (
        res?.ok &&
        !res.incomplete &&
        res.dataUrl &&
        res.translatedCount &&
        res.translatedCount > 0 &&
        reqGen === cacheGeneration
      ) {
        setPageUrlCache(realUrl, res.dataUrl);
      }

      if (isChapterTask && (!chapterActive || runId !== chapterRunId)) {
        return false;
      }

      if (!isTargetStillValid()) {
        if (!isChapterTask || !res?.ok) return false;
        // Only search on a stale response. Use chapter discovery (including Comic Looms),
        // and never overwrite a page already claimed by another task.
        const replacement = discoverChapterImages().images.find(
          (candidate) =>
            candidate !== img && !trackedSet.has(candidate) &&
            !inFlightImgs.has(candidate) && getRealImageUrl(candidate) === realUrl,
        );
        if (!replacement) return false;
        target = replacement;
        trackChapterImage(target, realUrl, options.pageOrder);
      }

      if (isChapterTask && reqGen !== cacheGeneration) {
        // An old same-language decision also becomes invalid when the target changes.
        // The finally block will requeue the current page with the new configuration.
        return false;
      }

      if (res?.ok && res.sameLanguage) {
        handledSameLanguage = true;
        handleSameLanguagePage(realUrl, runId, !isChapterTask, reqGen, false);
        return true;
      }

      if (!res?.ok || !res.dataUrl) {
        if (res?.error) {
          if (!isChapterTask) {
            showToast(res.error, true);
          } else if (chapterErrorShownForRun !== runId) {
            chapterErrorShownForRun = runId;
            showToast(res.error, true);
          }
        }
        return false;
      }

      if (
        typeof res.upscaleDowngradedFrom === "string" &&
        res.upscaleDowngradedFrom &&
        !upscaleDowngradeNotified
      ) {
        upscaleDowngradeNotified = true;
        showToast(
          t("manga.upscaleDowngraded", { from: res.upscaleDowngradedFrom }),
        );
      }

      if (res.translatedCount && res.translatedCount > 0) {
        if (
          isChapterTask &&
          chapterActive &&
          runId === chapterRunId &&
          !foreignCountedImgs.has(target)
        ) {
          foreignCountedImgs.add(target);
          foreignTranslatedCount++;
        }
        // A partial render may be shown now, but must not seed the next run's image or export cache.
        applyTranslatedImage(target, res.dataUrl, realUrl, res.incomplete ? -1 : reqGen);
        if (!res.incomplete) {
          recordExportableTranslation(target, res.dataUrl, realUrl, { cacheGen: reqGen });
        }
      } else if (res.upscaled) {
        const isWordlessChapter =
          isChapterTask && chapterActive && runId === chapterRunId;
        applyTranslatedImage(target, res.dataUrl, realUrl, reqGen, true);
        recordExportableTranslation(target, res.dataUrl, realUrl, {
          ...(isWordlessChapter ? { wordless: true } : {}),
          cacheGen: reqGen,
        });
      } else if (!isChapterTask) {
        showToast(t("mangaPage.noTextFound"));
      } else if (chapterActive && runId === chapterRunId) {
        if (forceRedraw && wasActiveTranslated) {
          restoreOriginalImage(target);
        }
        recordExportableTranslation(target, res.dataUrl, realUrl, {
          wordless: true,
          cacheGen: reqGen,
        });
      }
      completed = true;
      return true;
    } catch (err) {
      if (!isChapterTask) {
        showToast(
          err instanceof Error ? err.message : t("mangaPage.requestFailed"),
          true,
        );
      }
      return false;
    } finally {
      pendingSlotSpinnerMounts.delete(img);
      if (unmountSpinner) {
        try {
          unmountSpinner();
        } catch {
          // ignore
        }
      }
      if (releaseSlot) {
        try {
          releaseSlot();
        } catch {
          // ignore
        }
      }
      inFlightImgs.delete(img);
      const clearedPendingSource = pendingChapterSources.get(realUrl) === img;
      if (clearedPendingSource) {
        pendingChapterSources.delete(realUrl);
      }
      if (isChapterTask) {
        if (runId === chapterRunId) {
          activeChapterCount = Math.max(0, activeChapterCount - 1);
        }
      } else {
        activePriorityCount = Math.max(0, activePriorityCount - 1);
      }
      const canFollowUp =
        isChapterTask &&
        !disposed &&
        chapterActive &&
        runId === chapterRunId;
      const swappedAfterFlight = canFollowUp && img.isConnected && hasImageSwappedToNewSource(img);
      const shouldRequeueForNewGen =
        canFollowUp &&
        !handledSameLanguage &&
        reqGen !== cacheGeneration &&
        (target !== img || (!swappedAfterFlight && isTargetStillValid()));
      if (
        isChapterTask &&
        chapterActive &&
        runId === chapterRunId &&
        !shouldRequeueForNewGen
      ) {
        if (completed || handledSameLanguage) {
          settledChapterImgs.add(target);
          doneCount = Math.min(totalCount, doneCount + 1);
        } else if (!isTargetStillValid()) {
          totalCount = Math.max(doneCount, totalCount - 1);
        }
        if (!img.isConnected) {
          trackedSet.delete(img);
          settledChapterImgs.delete(img);
          trackedImages = trackedImages.filter((item) => item !== img);
        }
      }
      updateButtonUi();
      if (swappedAfterFlight) {
        enqueueSwappedImages([img], chapterScope);
      }
      if (shouldRequeueForNewGen) {
        settledChapterImgs.delete(target);
        void translateSingleImage(target, {
          pageOrder: options.pageOrder,
          isPriority: isImageInViewport(target),
          forceRedraw: true,
        });
      } else if (
        clearedPendingSource &&
        canFollowUp &&
        !completed &&
        !handledSameLanguage &&
        target === img &&
        (!img.isConnected || getRealImageUrl(img) !== realUrl)
      ) {
        // A failed or rejected in-flight task cannot hand off to a replacement <img>
        // that enqueueChapterImages skipped while this source was pending; recover it now.
        const stranded = discoverChapterImages().images.filter(
          (candidate) =>
            candidate !== img &&
            candidate.isConnected &&
            !trackedSet.has(candidate) &&
            !inFlightImgs.has(candidate) &&
            getRealImageUrl(candidate) === realUrl,
        );
        if (stranded.length > 0) {
          enqueueChapterImages(stranded, chapterScope);
        }
      } else if (
        isChapterTask && !disposed && chapterActive && runId !== chapterRunId &&
        img.isConnected && trackedSet.has(img) && !pendingObservedSet.has(img) &&
        peekingImg !== img
      ) {
        // M was restarted while this node was busy. Recheck its current URL and reuse
        // the just-finished result only if the new run still wants the same page.
        void translateSingleImage(img, {
          pageOrder: chapterOrderMap.get(img) ?? 0,
          isPriority: false,
        });
      }
    }
  };

  const stopChapterTranslation = (
    restoreImages: boolean,
    clearAutoFollow = false,
  ): void => {
    if (clearAutoFollow) {
      writeAutoFollowSession(false);
      clearAutoFollowTimers();
      if (buttonMounted) {
        domObserver?.disconnect();
        domObserver = null;
      }
    }
    chapterRunId++;
    chapterActive = false;
    activeChapterCount = 0;
    chapterObserver?.disconnect();
    chapterObserver = null;
    chapterDomObserver?.disconnect();
    chapterDomObserver = null;
    comicLoomsObserver?.disconnect();
    comicLoomsObserver = null;
    observedComicLoomsTarget = null;
    comicLoomsRootObserver?.disconnect();
    comicLoomsRootObserver = null;
    observedComicLoomsRoot = null;
    if (lookaheadTimer !== null) {
      window.clearTimeout(lookaheadTimer);
      lookaheadTimer = null;
    }
    lookaheadAbort?.abort();
    lookaheadAbort = null;
    prefetchedNextUrlMap.clear();
    prefetchedImageUrls.clear();
    if (chapterLoadListener) {
      document.removeEventListener("load", chapterLoadListener, true);
      chapterLoadListener = null;
    }
    if (chapterRouteListener) {
      window.removeEventListener("hashchange", chapterRouteListener);
      window.removeEventListener("popstate", chapterRouteListener);
      chapterRouteListener = null;
    }
    if (chapterScrollListener) {
      window.removeEventListener("scroll", chapterScrollListener, true);
      chapterScrollListener = null;
    }
    if (chapterScrollTimer !== null) {
      window.clearTimeout(chapterScrollTimer);
      chapterScrollTimer = null;
    }
    if (chapterRescanTimer !== null) {
      window.clearTimeout(chapterRescanTimer);
      chapterRescanTimer = null;
      chapterRescanDelayMs = null;
    }
    pendingSlotSpinnerMounts.clear();
    getHelper()?.cancelQueuedMangaSlots?.();
    for (const unmount of Array.from(activeChapterSpinners)) {
      try {
        unmount();
      } catch {
        // ignore
      }
    }
    activeChapterSpinners.clear();
    pendingChapterSources.clear();
    if (restoreImages) {
      for (const img of trackedImages) {
        if (clearStaleImageRecordIfSwapped(img)?.active) restoreOriginalImage(img);
      }
      for (const ref of detachedRestorableImgRefs) {
        const img = ref.deref();
        if (img && clearStaleImageRecordIfSwapped(img)?.active) {
          restoreOriginalImage(img);
        }
      }
      clearAllExportableTranslations();
    }
    trackedImages = [];
    detachedRestorableImgRefs.clear();
    trackedSet = new WeakSet<HTMLImageElement>();
    settledChapterImgs = new WeakSet<HTMLImageElement>();
    pendingObservedSet = new WeakSet<HTMLImageElement>();
    trackedOrigUrlMap = new WeakMap<HTMLImageElement, string>();
    chapterOrderMap = new WeakMap<HTMLImageElement, number>();
    nextPageOrder = 0;
    doneCount = 0;
    totalCount = 0;
    sameLangCount = 0;
    foreignTranslatedCount = 0;
    sameLangCountedImgs = new WeakSet<HTMLImageElement>();
    foreignCountedImgs = new WeakSet<HTMLImageElement>();
    chapterStartSeriesKey = "";
    updateButtonUi();
    emitUpscaleUiState();
  };

  const discoverSiteSpecificImages = (): {
    images: HTMLImageElement[];
    skippedCoverGrid: boolean;
  } => {
    if (!siteSelectorRules.length) {
      return { images: [], skippedCoverGrid: false };
    }
    const helper = getHelper();
    const seen = new Set<HTMLImageElement>();
    const found: HTMLImageElement[] = [];
    let skippedCoverGrid = false;

    for (const rule of siteSelectorRules) {
      for (const selector of rule.imageSelectors) {
        let nodes: NodeListOf<Element>;
        try {
          nodes = document.querySelectorAll(selector);
        } catch {
          continue;
        }
        for (const node of nodes) {
          if (!(node instanceof HTMLImageElement) || seen.has(node)) continue;
          if (helper?.isBadMangaAncestor?.(node)) continue;
          if (helper?.isHiddenMangaImage?.(node)) continue;
          if (helper?.isDecorativeBackdropOrCoverImg?.(node)) continue;
          const { url: rawSrc, fromLazyAttr } = getRealImageUrlInfo(node);
          const recForCheck = imageRecords.get(node);
          const src = recForCheck?.upscaledOnly
            ? recForCheck.realOrigSrc || recForCheck.origSrc || rawSrc
            : rawSrc;
          if (
            !src ||
            helper?.isBadMangaImgUrl?.(src) ||
            isInvalidMangaImageSrc(src, siteSelectorRules)
          ) {
            continue;
          }
          if (helper?.isAdMangaAlt?.(node.getAttribute("alt") || "")) continue;
          if (!fromLazyAttr && node.complete) {
            if (
              node.naturalWidth > 0 &&
              (node.naturalWidth < 120 || node.naturalHeight < 120)
            ) {
              continue;
            }
            const r = node.getBoundingClientRect();
            if (r.height > 0 && r.width / r.height > 2.8 && r.height < 260) {
              continue;
            }
          }
          seen.add(node);
          found.push(node);
        }
      }
      if (found.length > 0) break;
    }

    if (
      found.length > 0 &&
      (helper?.isMultiColCoverGrid?.(found) ||
        (found.length < 3 && helper?.isMultiColCoverGrid?.(found[0]!)))
    ) {
      return { images: [], skippedCoverGrid: true };
    }

    found.sort((a, b) => {
      const pos = a.compareDocumentPosition(b);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });
    return { images: found, skippedCoverGrid };
  };

  const discoverChapterImages = (): {
    images: HTMLImageElement[];
    skippedCoverGrid: boolean;
  } => {
    const helper = getHelper();
    const clShadow = helper?.getComicLoomsShadowRoot?.();
    if (clShadow) {
      if (helper?.isComicLoomsBigViewerOpen?.()) {
        return {
          images: helper.getComicLoomsBigImages?.() ?? [],
          skippedCoverGrid: false,
        };
      }
      const clRoot = clShadow.querySelector(".ehvp-root");
      if (clRoot && !clRoot.classList.contains("ehvp-root-collapse")) {
        // Comic Looms is open in thumbnail-grid view; do not translate hidden host images behind it
        return { images: [], skippedCoverGrid: true };
      }
    }
    const siteDiscovery = discoverSiteSpecificImages();
    let images = siteDiscovery.images;
    let skippedCoverGrid = siteDiscovery.skippedCoverGrid;

    if (!images.length) {
      const smartImages = helper?.discoverMangaImagesSmart
        ? helper.discoverMangaImagesSmart(
            null,
            {},
            siteSelectorRules.length > 0
              ? (url) => isInvalidMangaImageSrc(url, siteSelectorRules)
              : null,
          )
        : Array.from(document.querySelectorAll("img")).filter(
            (img) => img.naturalWidth >= 300 && img.naturalHeight >= 300,
          );
      images = smartImages.filter((img) => {
        if (helper?.isBadMangaAncestor?.(img)) return false;
        const recForCheck = imageRecords.get(img);
        const checkUrl = recForCheck?.upscaledOnly
          ? recForCheck.realOrigSrc || recForCheck.origSrc || getRealImageUrl(img)
          : getRealImageUrl(img);
        if (
          siteSelectorRules.length > 0 &&
          isInvalidMangaImageSrc(checkUrl, siteSelectorRules)
        ) {
          return false;
        }
        return true;
      });
    }

    if (
      images.length > 0 &&
      (helper?.isMultiColCoverGrid?.(images) ||
        (images.length < 3 && helper?.isMultiColCoverGrid?.(images[0]!)) ||
        helper?.isMangaCatalogOrDetailPage?.(images))
    ) {
      images = [];
      skippedCoverGrid = true;
    }

    return { images, skippedCoverGrid };
  };

  const hasImageSwappedToNewSource = (img: HTMLImageElement): boolean => {
    if (!trackedSet.has(img) || inFlightImgs.has(img) || peekingImg === img) {
      return false;
    }
    const currentUrl = getRealImageUrl(img);
    if (!currentUrl || currentUrl.startsWith("data:image/")) {
      return false;
    }
    const rec = imageRecords.get(img);
    if (rec) {
      if (
        currentUrl === rec.translatedUrl ||
        currentUrl === rec.realOrigSrc ||
        currentUrl === rec.origSrc
      ) {
        return false;
      }
      return true;
    }
    const prevOrig = trackedOrigUrlMap.get(img);
    return Boolean(prevOrig && currentUrl !== prevOrig);
  };

  const trackChapterImage = (img: HTMLImageElement, url: string, order: number): void => {
    trackedSet.add(img);
    trackedOrigUrlMap.set(img, url);
    chapterOrderMap.set(img, order);
    trackedImages.push(img);
    if (trackedImages.length > 64) {
      const kept: HTMLImageElement[] = [];
      for (const item of trackedImages) {
        if (item.isConnected) {
          kept.push(item);
        } else {
          rememberDetachedRestorableImg(item);
          trackedSet.delete(item);
          settledChapterImgs.delete(item);
        }
      }
      trackedImages = kept;
    }
  };

  const enqueueChapterImages = (
    newImages: HTMLImageElement[],
    scope: string,
  ): void => {
    const toDispatch: Array<{ img: HTMLImageElement; idx: number }> = [];
    for (const img of newImages) {
      if (trackedSet.has(img)) continue;
      const existingRec = imageRecords.get(img);
      const url =
        (existingRec?.active && (existingRec.realOrigSrc || existingRec.origSrc)) ||
        getRealImageUrl(img);
      const pending = pendingChapterSources.get(url);
      if (pending && (!pending.isConnected || getRealImageUrl(pending) !== url)) continue;
      const idx = nextPageOrder++;
      trackChapterImage(img, url, idx);
      totalCount += 1;
      if (scope === "all") {
        toDispatch.push({ img, idx });
      } else {
        pendingObservedSet.add(img);
        chapterObserver?.observe(img);
      }
    }
    if (scope === "all" && toDispatch.length > 0) {
      runBatchedUiUpdates(() => {
        for (const item of sortDispatchByViewport(toDispatch)) {
          void translateSingleImage(item.img, {
            pageOrder: item.idx,
            isPriority: false,
          });
          if (!chapterActive) break;
        }
      });
    }
    if (newImages.length > 0 && chapterActive) {
      chapterStartHref = window.location.href;
      lastRescannedHref = window.location.href;
    }
    if (chapterActive) {
      writeAutoFollowSession(true, nextPageOrder, chapterStartSeriesKey);
    }
    updateButtonUi();
    if (chapterActive && newImages.length > 0) {
      scheduleSinglePageLookahead(chapterRunId);
    }
  };

  const enqueueSwappedImages = (
    swappedImages: HTMLImageElement[],
    scope: string,
  ): void => {
    const helper = getHelper();
    let enqueuedAny = false;
    const toDispatch: Array<{ img: HTMLImageElement; idx: number }> = [];
    for (const img of swappedImages) {
      const nextUrl = getRealImageUrl(img);
      if (!nextUrl || nextUrl.startsWith("data:image/")) continue;
      if (helper?.isPlaceholderImageSrc?.(nextUrl)) continue;
      if (
        siteSelectorRules.length > 0 &&
        isInvalidMangaImageSrc(nextUrl, siteSelectorRules)
      ) {
        continue;
      }
      const prevRec = imageRecords.get(img);
      if (
        prevRec?.pairedBgEl?.isConnected &&
        prevRec.pairedBgEl.style.backgroundImage.includes("data:image/")
      ) {
        prevRec.pairedBgEl.style.backgroundImage = prevRec.origBgImage;
      }
      imageRecords.delete(img);
      sameLangCountedImgs.delete(img);
      foreignCountedImgs.delete(img);
      settledChapterImgs.delete(img);
      delete img.dataset.byokTranslated;
      trackedOrigUrlMap.set(img, nextUrl);
      const idx = nextPageOrder++;
      chapterOrderMap.set(img, idx);
      enqueuedAny = true;
      if (scope === "all") {
        if (!pendingObservedSet.has(img)) {
          totalCount += 1;
        }
        pendingObservedSet.delete(img);
        toDispatch.push({ img, idx });
      } else {
        if (!pendingObservedSet.has(img)) {
          totalCount += 1;
        }
        chapterObserver?.unobserve(img);
        pendingObservedSet.add(img);
        chapterObserver?.observe(img);
      }
    }
    if (scope === "all" && toDispatch.length > 0) {
      runBatchedUiUpdates(() => {
        for (const item of sortDispatchByViewport(toDispatch)) {
          void translateSingleImage(item.img, {
            pageOrder: item.idx,
            isPriority: false,
          });
          if (!chapterActive) break;
        }
      });
    }
    if (enqueuedAny) {
      if (chapterActive) {
        chapterStartHref = window.location.href;
        lastRescannedHref = window.location.href;
        writeAutoFollowSession(true, nextPageOrder, chapterStartSeriesKey);
      }
      updateButtonUi();
      if (chapterActive) {
        scheduleSinglePageLookahead(chapterRunId);
      }
    }
  };

  const resolveLookaheadCount = (): number => {
    const shortSide = Math.min(
      window.screen?.width || window.innerWidth || 1024,
      window.screen?.height || window.innerHeight || 1024,
    );
    const isCoarse = Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
    const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(
      navigator.userAgent || "",
    );
    return isMobileUa || (isCoarse && shortSide <= 600) ? 2 : 3;
  };

  const isOwnMutationNode = (node: Node | null): boolean => {
    if (!(node instanceof Element)) return false;
    return Boolean(
      node.hasAttribute("data-byok") ||
        node.hasAttribute("data-byok-spinner") ||
        node.hasAttribute("data-imt"),
    );
  };

  const hasRelevantMangaMutation = (records: MutationRecord[]): boolean => {
    for (const rec of records) {
      if (rec.type === "attributes") {
        const target = rec.target;
        if (isOwnMutationNode(target)) continue;
        if (rec.attributeName === "class" || rec.attributeName === "style") {
          if (
            !(target instanceof HTMLImageElement) ||
            (chapterActive && trackedSet.has(target)) ||
            (upscaleChapterActive && upscaleTrackedSet.has(target)) ||
            inFlightImgs.has(target) ||
            upscaleInFlightImgs.has(target) ||
            peekingImg === target ||
            target.dataset.byokTranslated === "1"
          ) {
            continue;
          }
          return true;
        }
        if (target instanceof HTMLImageElement) {
          const record = imageRecords.get(target);
          if (
            inFlightImgs.has(target) ||
            upscaleInFlightImgs.has(target) ||
            peekingImg === target ||
            (target.dataset.byokTranslated === "1" &&
              target.getAttribute("src") === record?.translatedUrl &&
              !(record.lazySourceAttr === rec.attributeName && target.hasAttribute(rec.attributeName)))
          ) {
            continue;
          }
        }
        return true;
      }
      if (rec.type === "childList") {
        if (isOwnMutationNode(rec.target)) continue;
        const added = Array.from(rec.addedNodes);
        const removed = Array.from(rec.removedNodes);
        if (
          added.length + removed.length > 0 &&
          added.every(isOwnMutationNode) &&
          removed.every(isOwnMutationNode)
        ) {
          continue;
        }
        return true;
      }
    }
    return false;
  };

  const cancelSinglePageLookahead = (): void => {
    if (lookaheadTimer !== null) {
      window.clearTimeout(lookaheadTimer);
      lookaheadTimer = null;
    }
    lookaheadAbort?.abort();
    lookaheadAbort = null;
  };

  const prefetchSinglePageImage = async (
    imageUrl: string,
    pageUrl: string,
    runId: number,
    pageOrder: number,
    slotOrder: number,
    signal: AbortSignal,
  ): Promise<"ok" | "same_language" | "skip"> => {
    if (sameLanguageUrls.has(imageUrl)) {
      return "same_language";
    }
    if (
      disposed ||
      signal.aborted ||
      !chapterActive ||
      runId !== chapterRunId ||
      pageUrlCache.has(imageUrl) ||
      prefetchedImageUrls.has(imageUrl)
    ) {
      return "skip";
    }
    prefetchedImageUrls.add(imageUrl);
    const helper = getHelper();
    const concurrency = resolveRuntimeMangaConcurrency(
      ctx.config.manga?.concurrency ?? 10,
    );
    const reqGen = cacheGeneration;
    let releaseSlot: (() => void) | null = null;
    try {
      if (helper?.acquireMangaSlot) {
        releaseSlot = await helper.acquireMangaSlot(
          slotOrder,
          concurrency,
          false,
          null,
        );
        if (
          !releaseSlot ||
          disposed ||
          signal.aborted ||
          !chapterActive ||
          runId !== chapterRunId
        ) {
          prefetchedImageUrls.delete(imageUrl);
          return "skip";
        }
      }
      const res = (await chrome.runtime.sendMessage({
        type: "byok_translate_manga_image",
        imageUrl,
        imageDataUrl: "",
        pageUrl,
        pageOrder,
        skipSameLanguage: true,
      })) as
        | {
            ok?: boolean;
            dataUrl?: string;
            translatedCount?: number;
            incomplete?: boolean;
            sameLanguage?: boolean;
            upscaled?: boolean;
            upscaleDowngradedFrom?: string;
          }
        | undefined;
      if (!res?.ok || res.incomplete || reqGen !== cacheGeneration) {
        prefetchedImageUrls.delete(imageUrl);
        return "skip";
      }
      if (res.sameLanguage) {
        if (!disposed && reqGen === cacheGeneration) {
          rememberSameLanguageUrl(imageUrl);
        }
        return "same_language";
      }
      if (
        !disposed &&
        chapterActive &&
        runId === chapterRunId &&
        typeof res.upscaleDowngradedFrom === "string" &&
        res.upscaleDowngradedFrom &&
        !upscaleDowngradeNotified
      ) {
        upscaleDowngradeNotified = true;
        showToast(
          t("manga.upscaleDowngraded", { from: res.upscaleDowngradedFrom }),
        );
      }
      if (
        !disposed &&
        res.dataUrl &&
        res.translatedCount &&
        res.translatedCount > 0 &&
        reqGen === cacheGeneration
      ) {
        setPageUrlCache(imageUrl, res.dataUrl);
      }
      return "ok";
    } catch {
      // Allow retry when the user actually navigates to this page
      prefetchedImageUrls.delete(imageUrl);
      return "skip";
    } finally {
      if (releaseSlot) {
        try {
          releaseSlot();
        } catch {
          // ignore
        }
      }
    }
  };

  const scheduleSinglePageLookahead = (runId: number): void => {
    if (disposed || !chapterActive || runId !== chapterRunId) return;
    const helper = getHelper();
    // Mutually exclusive with Comic Looms: Comic Looms manages its own gallery fetching/rate-limiting
    if (helper?.isComicLoomsOpen?.() || helper?.isComicLoomsBigViewerOpen?.()) {
      cancelSinglePageLookahead();
      return;
    }
    if (trackedImages.filter((im) => im.isConnected).length !== 1) return;

    cancelSinglePageLookahead();
    const controller = new AbortController();
    lookaheadAbort = controller;

    // Delay briefly so the active page claims slot #0 and any SPA history.pushState settles first
    lookaheadTimer = window.setTimeout(() => {
      lookaheadTimer = null;
      void (async () => {
        const isStopped = (): boolean =>
          disposed ||
          controller.signal.aborted ||
          !chapterActive ||
          runId !== chapterRunId ||
          Boolean(
            getHelper()?.isComicLoomsOpen?.() ||
              getHelper()?.isComicLoomsBigViewerOpen?.(),
          );
        if (isStopped()) return;

        const firstNextUrl = findNextPageUrl(document, window.location.href);
        if (!firstNextUrl) return;

        const maxAhead = resolveLookaheadCount();
        const baseOrder = nextPageOrder;
        let nextUrl: string | null = firstNextUrl;
        const visited = new Set<string>([window.location.href]);
        let fetchedCount = 0;

        for (let step = 0; step < maxAhead && nextUrl; step++) {
          if (isStopped()) return;
          if (visited.has(nextUrl)) break;
          visited.add(nextUrl);

          // Already parsed this page earlier -> re-queue its image prefetch if previously aborted, without re-fetching HTML
          const cached:
            | { imageUrl: string | null; followingUrl: string | null }
            | undefined = prefetchedNextUrlMap.get(nextUrl);
          if (cached !== undefined) {
            if (cached.imageUrl && sameLanguageUrls.has(cached.imageUrl)) {
              controller.abort();
              return;
            }
            if (
              cached.imageUrl &&
              !pageUrlCache.has(cached.imageUrl) &&
              !prefetchedImageUrls.has(cached.imageUrl)
            ) {
              void prefetchSinglePageImage(
                cached.imageUrl,
                nextUrl,
                runId,
                baseOrder + step,
                100000 + step,
                controller.signal,
              ).then((status) => {
                if (status === "same_language") {
                  controller.abort();
                }
              });
            }
            nextUrl = cached.followingUrl;
            continue;
          }

          if (fetchedCount > 0) {
            // Polite spacing between lookahead HTML fetches to respect single-page reader rate limits
            await new Promise<void>((resolve) => {
              const id = window.setTimeout(resolve, 450);
              controller.signal.addEventListener(
                "abort",
                () => {
                  window.clearTimeout(id);
                  resolve();
                },
                { once: true },
              );
            });
            if (isStopped()) return;
          }

          let html = "";
          try {
            const resp = await fetch(nextUrl, {
              credentials: "include",
              signal: controller.signal,
            });
            if (!resp.ok) break;
            const ct = resp.headers.get("content-type") || "";
            if (ct && !/html|xml|text/i.test(ct)) break;
            html = await resp.text();
          } catch {
            break;
          }

          if (isStopped()) return;
          fetchedCount += 1;

          const { imageUrl, nextUrl: followingUrl } = extractPrimaryImageFromHtml(
            html,
            nextUrl,
            siteSelectorRules,
          );
          prefetchedNextUrlMap.set(nextUrl, { imageUrl, followingUrl });
          if (imageUrl) {
            if (sameLanguageUrls.has(imageUrl)) {
              controller.abort();
              return;
            }
            void prefetchSinglePageImage(
              imageUrl,
              nextUrl,
              runId,
              baseOrder + step,
              100000 + step,
              controller.signal,
            ).then((status) => {
              if (status === "same_language") {
                controller.abort();
              }
            });
          }
          nextUrl = followingUrl;
        }
      })();
    }, 350);
  };

  const attachComicLoomsObserver = (onMutation: () => void): void => {
    const sr = getHelper()?.getComicLoomsShadowRoot?.();
    if (!sr) return;
    const target: Node = sr.querySelector("#big-img-frame") ?? sr;
    if (!comicLoomsObserver || observedComicLoomsTarget !== target) {
      comicLoomsObserver?.disconnect();
      observedComicLoomsTarget = target;
      comicLoomsObserver = new MutationObserver((records) => {
        if (hasRelevantMangaMutation(records)) {
          onMutation();
        }
      });
      comicLoomsObserver.observe(target, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["src", "class"],
      });
    }
    const clRoot = sr.querySelector(".ehvp-root");
    if (clRoot && (!comicLoomsRootObserver || observedComicLoomsRoot !== clRoot)) {
      comicLoomsRootObserver?.disconnect();
      observedComicLoomsRoot = clRoot;
      comicLoomsRootObserver = new MutationObserver(() => {
        onMutation();
      });
      comicLoomsRootObserver.observe(clRoot, {
        attributes: true,
        attributeFilter: ["class"],
        subtree: false,
      });
    }
  };

  const drainUpscaleQueue = (): void => {
    const limit = resolveStandaloneUpscaleConcurrency();
    while (upscaleRunningJobs < limit && upscaleJobQueue.length > 0) {
      const item = upscaleJobQueue.shift()!;
      if (disposed || !upscaleChapterActive || item.runId !== upscaleRunId) {
        item.resolve(null);
        continue;
      }
      upscaleRunningJobs++;
      let released = false;
      item.resolve(() => {
        if (released) return;
        released = true;
        upscaleRunningJobs = Math.max(0, upscaleRunningJobs - 1);
        drainUpscaleQueue();
      });
    }
  };

  const acquireUpscaleSlot = (runId: number): Promise<(() => void) | null> =>
    new Promise((resolve) => {
      if (disposed || !upscaleChapterActive || runId !== upscaleRunId) {
        resolve(null);
        return;
      }
      upscaleJobQueue.push({ runId, resolve });
      drainUpscaleQueue();
    });

  const cancelQueuedUpscaleSlots = (): void => {
    while (upscaleJobQueue.length > 0) {
      const item = upscaleJobQueue.shift()!;
      item.resolve(null);
    }
  };

  const attachUpscaleComicLoomsObserver = (onMutation: () => void): void => {
    const sr = getHelper()?.getComicLoomsShadowRoot?.();
    if (!sr) return;
    const target: Node = sr.querySelector("#big-img-frame") ?? sr;
    if (!upscaleComicLoomsObserver || upscaleObservedClTarget !== target) {
      upscaleComicLoomsObserver?.disconnect();
      upscaleObservedClTarget = target;
      upscaleComicLoomsObserver = new MutationObserver((records) => {
        if (hasRelevantMangaMutation(records)) {
          onMutation();
        }
      });
      upscaleComicLoomsObserver.observe(target, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["src", "class"],
      });
    }
    const clRoot = sr.querySelector(".ehvp-root");
    if (
      clRoot &&
      (!upscaleComicLoomsRootObserver || upscaleObservedClRoot !== clRoot)
    ) {
      upscaleComicLoomsRootObserver?.disconnect();
      upscaleObservedClRoot = clRoot;
      upscaleComicLoomsRootObserver = new MutationObserver(() => {
        onMutation();
      });
      upscaleComicLoomsRootObserver.observe(clRoot, {
        attributes: true,
        attributeFilter: ["class"],
        subtree: false,
      });
    }
  };

  const stopStandaloneUpscale = (
    restoreStandaloneImages = true,
    clearFollow = true,
  ): void => {
    upscaleRunId++;
    upscaleChapterActive = false;
    activeStandaloneUpscaleModel = "off";
    if (clearFollow) {
      writeUpscaleFollowSession("off");
      clearUpscaleAutoFollowTimers();
    }
    upscaleDomObserver?.disconnect();
    upscaleDomObserver = null;
    upscaleComicLoomsObserver?.disconnect();
    upscaleComicLoomsObserver = null;
    upscaleObservedClTarget = null;
    upscaleComicLoomsRootObserver?.disconnect();
    upscaleComicLoomsRootObserver = null;
    upscaleObservedClRoot = null;
    if (upscaleRescanTimer !== null) {
      window.clearTimeout(upscaleRescanTimer);
      upscaleRescanTimer = null;
    }
    if (upscaleLoadListener) {
      document.removeEventListener("load", upscaleLoadListener, true);
      upscaleLoadListener = null;
    }
    if (upscaleRouteListener) {
      window.removeEventListener("hashchange", upscaleRouteListener);
      window.removeEventListener("popstate", upscaleRouteListener);
      upscaleRouteListener = null;
    }
    if (upscaleScrollListener) {
      window.removeEventListener("scroll", upscaleScrollListener);
      upscaleScrollListener = null;
    }
    cancelQueuedUpscaleSlots();
    for (const unmount of Array.from(activeUpscaleSpinners)) {
      try {
        unmount();
      } catch {
        // ignore
      }
    }
    activeUpscaleSpinners.clear();
    if (restoreStandaloneImages) {
      const candidates = new Set<HTMLImageElement>(upscaleTrackedImages);
      for (const img of getHelper()?.getComicLoomsBigImages?.() ?? []) {
        candidates.add(img);
      }
      for (const img of Array.from(
        document.querySelectorAll<HTMLImageElement>(
          'img[data-byok-translated="1"]',
        ),
      )) {
        candidates.add(img);
      }
      for (const img of candidates) {
        const rec = clearStaleImageRecordIfSwapped(img);
        if (rec?.active && rec.upscaledOnly) {
          restoreOriginalImage(img);
        }
      }
    }
    upscaleTrackedImages = [];
    upscaleTrackedSet = new WeakSet<HTMLImageElement>();
    upscaleTrackedOrigUrlMap = new WeakMap<HTMLImageElement, string>();
    upscaleTotalCount = 0;
    upscaleDoneCount = 0;
    upscaleSucceededCount = 0;
    upscaleSettledSet = new WeakSet<HTMLImageElement>();
    upscaleSucceededSet = new WeakSet<HTMLImageElement>();
    upscaleStartSeriesKey = "";
    emitUpscaleUiState();
  };

  // Readers may restore a lazy placeholder that discovery skips. Repair the visible
  // pixels before each debounced scan, without scheduling a job or counting it again.
  const reapplyRestoredImages = (
    images: HTMLImageElement[],
    standaloneOnly = false,
  ): void => {
    for (const img of images) {
      if (
        !img.isConnected || img === peekingImg ||
        inFlightImgs.has(img) || upscaleInFlightImgs.has(img)
      ) continue;
      const rec = imageRecords.get(img);
      if (!rec?.active || !rec.translatedUrl || (standaloneOnly && !rec.upscaledOnly)) continue;
      const src = img.getAttribute("src");
      if (src === rec.translatedUrl) {
        // A recycled page may supply its next lazy URL after we repaired the placeholder.
        if (rec.lazySourceAttr && img.hasAttribute(rec.lazySourceAttr)) {
          const helper = getHelper();
          const next = helper?.getLazyImageSrc?.(img, (url) => url === rec.translatedUrl);
          if (
            typeof next === "object" && next?.attrName === rec.lazySourceAttr &&
            next.src && next.src !== rec.realOrigSrc && next.src !== rec.origSrc
          ) {
            // Keep the placeholder + lazy attribute layout for subsequent page turns.
            img.setAttribute("src", helper?.isPlaceholderImageSrc?.(rec.origSrc) ? rec.origSrc : next.src);
          }
        }
        continue;
      }
      const url = getRealImageUrl(img);
      if (
        url === rec.realOrigSrc || url === rec.origSrc ||
        (src === rec.origSrc && img.src === url)
      ) {
        applyTranslatedImage(img, rec.translatedUrl, rec.realOrigSrc, rec.cacheGen, rec.wordless, rec);
      }
    }
  };

  const hasUpscaleImageSwapped = (img: HTMLImageElement): boolean => {
    if (
      !upscaleTrackedSet.has(img) ||
      upscaleInFlightImgs.has(img) ||
      inFlightImgs.has(img) ||
      peekingImg === img
    ) {
      return false;
    }
    const currentUrl = getRealImageUrl(img);
    if (!currentUrl || currentUrl.startsWith("data:image/")) {
      return false;
    }
    const rec = imageRecords.get(img);
    if (rec) {
      if (
        currentUrl === rec.translatedUrl ||
        currentUrl === rec.realOrigSrc ||
        currentUrl === rec.origSrc
      ) {
        return false;
      }
      return true;
    }
    const prevOrig = upscaleTrackedOrigUrlMap.get(img);
    return Boolean(prevOrig && currentUrl !== prevOrig);
  };

  const upscaleSingleImage = async (
    img: HTMLImageElement,
    model: ActiveMangaUpscaleModel,
    runId: number,
  ): Promise<boolean> => {
    if (disposed || !upscaleChapterActive || runId !== upscaleRunId) {
      return false;
    }
    if (upscaleInFlightImgs.has(img)) {
      return false;
    }
    if (!img.isConnected || inFlightImgs.has(img)) {
      markUpscaleSettled(img, runId);
      return false;
    }

    const currentUrl = getRealImageUrl(img);
    const existing = clearStaleImageRecordIfSwapped(img, currentUrl);
    // Never overwrite M-translated images
    if (existing?.active && !existing.upscaledOnly) {
      markUpscaleSettled(img, runId);
      return false;
    }
    // Skip if already upscaled with the same model
    if (
      existing?.active &&
      existing.upscaledOnly &&
      existing.upscaledModel === model
    ) {
      markUpscaleSucceeded(img, runId);
      markUpscaleSettled(img, runId);
      return true;
    }

    const origSrc = existing?.realOrigSrc || existing?.origSrc || currentUrl;
    if (!origSrc || !/^https?:\/\//i.test(origSrc)) {
      markUpscaleSettled(img, runId);
      return false;
    }
    if (
      siteSelectorRules.length > 0 &&
      isInvalidMangaImageSrc(origSrc, siteSelectorRules)
    ) {
      markUpscaleSettled(img, runId);
      return false;
    }

    const reqGen = cacheGeneration;
    const isTargetStillValid = (): boolean => {
      if (!img.isConnected) return false;
      const curRec = imageRecords.get(img);
      if (curRec?.active && !curRec.upscaledOnly) return false;
      const nowUrl = getRealImageUrl(img);
      if (nowUrl === origSrc) return true;
      if (existing && curRec === existing) {
        if (
          nowUrl === existing.translatedUrl ||
          nowUrl === existing.realOrigSrc ||
          nowUrl === existing.origSrc ||
          (img.dataset.byokTranslated === "1" &&
            nowUrl.startsWith("data:image/"))
        ) {
          return true;
        }
      }
      return false;
    };

    upscaleInFlightImgs.add(img);
    upscaleInFlightCount++;
    let releaseSlot: (() => void) | null = null;
    let unmountSpinner: (() => void) | null = null;

    try {
      releaseSlot = await acquireUpscaleSlot(runId);
      if (
        !releaseSlot ||
        disposed ||
        !upscaleChapterActive ||
        runId !== upscaleRunId ||
        !isTargetStillValid()
      ) {
        return false;
      }

      const rawUnmount = createImageSpinner(img, t("floatBall.upscaleLabel"));
      if (rawUnmount) {
        let unmounted = false;
        const cleanup = (): void => {
          if (unmounted) return;
          unmounted = true;
          activeUpscaleSpinners.delete(cleanup);
          rawUnmount();
        };
        activeUpscaleSpinners.add(cleanup);
        unmountSpinner = cleanup;
      }

      const res = (await chrome.runtime.sendMessage({
        type: "byok_upscale_manga_image",
        imageUrl: origSrc,
        pageUrl: window.location.href,
        upscaleModel: model,
      })) as
        | {
            ok?: boolean;
            upscaled?: boolean;
            dataUrl?: string;
            downgradedFrom?: string;
            skippedReason?: string;
            error?: string;
          }
        | undefined;

      if (
        disposed ||
        !upscaleChapterActive ||
        runId !== upscaleRunId ||
        !isTargetStillValid()
      ) {
        return false;
      }

      if (
        typeof res?.downgradedFrom === "string" &&
        res.downgradedFrom &&
        !upscaleDowngradeNotified
      ) {
        upscaleDowngradeNotified = true;
        showToast(t("manga.upscaleDowngraded", { from: res.downgradedFrom }));
      }

      if (res?.ok && res.upscaled && res.dataUrl) {
        applyTranslatedImage(img, res.dataUrl, origSrc, reqGen, true, {
          upscaledOnly: true,
          upscaledModel: model,
        });
        markUpscaleSucceeded(img, runId);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      if (unmountSpinner) {
        try {
          unmountSpinner();
        } catch {
          // ignore
        }
      }
      if (releaseSlot) {
        try {
          releaseSlot();
        } catch {
          // ignore
        }
      }
      upscaleInFlightImgs.delete(img);
      upscaleInFlightCount = Math.max(0, upscaleInFlightCount - 1);
      let requeuedForActiveRun = false;
      const isTrackedInActiveRun = upscaleTrackedSet.has(img);
      if (
        !disposed &&
        upscaleChapterActive &&
        activeStandaloneUpscaleModel !== "off" &&
        isTrackedInActiveRun &&
        img.isConnected &&
        !inFlightImgs.has(img)
      ) {
        if (hasUpscaleImageSwapped(img)) {
          const nextUrl = getRealImageUrl(img);
          if (
            nextUrl &&
            !nextUrl.startsWith("data:image/") &&
            !getHelper()?.isPlaceholderImageSrc?.(nextUrl)
          ) {
            const prevRec = imageRecords.get(img);
            if (
              prevRec?.pairedBgEl?.isConnected &&
              prevRec.pairedBgEl.style.backgroundImage.includes("data:image/")
            ) {
              prevRec.pairedBgEl.style.backgroundImage = prevRec.origBgImage;
            }
            imageRecords.delete(img);
            delete img.dataset.byokTranslated;
            upscaleTrackedOrigUrlMap.set(img, nextUrl);
            if (upscaleSucceededSet.delete(img)) {
              upscaleSucceededCount = Math.max(0, upscaleSucceededCount - 1);
            }
            upscaleSettledSet.delete(img);
            requeuedForActiveRun = true;
            emitUpscaleUiState();
            void upscaleSingleImage(
              img,
              activeStandaloneUpscaleModel,
              upscaleRunId,
            );
          }
        } else if (runId !== upscaleRunId) {
          const latestRec = imageRecords.get(img);
          const isMTranslated = Boolean(
            latestRec?.active && !latestRec.upscaledOnly,
          );
          const alreadyUpscaledWithActiveModel = Boolean(
            latestRec?.active &&
              latestRec.upscaledOnly &&
              latestRec.upscaledModel === activeStandaloneUpscaleModel,
          );
          if (!isMTranslated && !alreadyUpscaledWithActiveModel) {
            requeuedForActiveRun = true;
            void upscaleSingleImage(
              img,
              activeStandaloneUpscaleModel,
              upscaleRunId,
            );
          } else {
            if (alreadyUpscaledWithActiveModel) {
              markUpscaleSucceeded(img, upscaleRunId);
            }
            markUpscaleSettled(img, upscaleRunId);
          }
        }
      }
      if (!requeuedForActiveRun && !disposed && upscaleChapterActive) {
        if (isTrackedInActiveRun) {
          markUpscaleSettled(img, upscaleRunId);
        } else {
          emitUpscaleUiState();
        }
      }
    }
  };

  const stopUpscaleIfCrossSeries = (): boolean => {
    const currentSeries = extractMangaSeriesKey(window.location.pathname);
    if (
      upscaleStartSeriesKey &&
      currentSeries &&
      upscaleStartSeriesKey !== currentSeries
    ) {
      stopStandaloneUpscale(false, true);
      return true;
    }
    return false;
  };

  const startStandaloneUpscale = (
    model: ActiveMangaUpscaleModel,
    opts?: { silent?: boolean; modeLabel?: string },
  ): boolean => {
    if (disposed || chapterActive || getSiteDecision().excluded) return false;
    const helper = getHelper();
    const clBigOpen = Boolean(helper?.isComicLoomsBigViewerOpen?.());
    const previouslyUpscaledImgs = upscaleTrackedImages.filter(
      (im) => im.isConnected && imageRecords.get(im)?.upscaledOnly,
    );
    const { images: discoveredImages, skippedCoverGrid } =
      discoverChapterImages();
    const images = [...discoveredImages];
    if (previouslyUpscaledImgs.length > 0 && !skippedCoverGrid) {
      const existingSet = new Set(images);
      let added = false;
      for (const im of previouslyUpscaledImgs) {
        if (!existingSet.has(im)) {
          images.push(im);
          existingSet.add(im);
          added = true;
        }
      }
      if (added) {
        images.sort((a, b) => {
          const pos = a.compareDocumentPosition(b);
          if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
          if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
          return 0;
        });
      }
    }
    if (
      skippedCoverGrid ||
      helper?.isMangaCatalogOrDetailPage?.(images) ||
      (!images.length && !clBigOpen)
    ) {
      return false;
    }

    if (!buttonMounted) {
      mountMangaButton({ force: !opts?.silent });
    }

    // Stop any previous standalone run without restoring images so switching tiers doesn't flash
    stopStandaloneUpscale(false, false);

    upscaleRunId++;
    const activeRunId = upscaleRunId;
    upscaleChapterActive = true;
    activeStandaloneUpscaleModel = model;
    upscaleStartHref = window.location.href;
    upscaleStartSeriesKey = extractMangaSeriesKey(window.location.pathname);
    writeUpscaleFollowSession(model, upscaleStartSeriesKey);

    const enqueueUpscaleImages = (list: HTMLImageElement[]): void => {
      const freshImgs: HTMLImageElement[] = [];
      for (const img of list) {
        if (upscaleTrackedSet.has(img)) continue;
        upscaleTrackedSet.add(img);
        const rec = imageRecords.get(img);
        const orig = rec?.realOrigSrc || rec?.origSrc || getRealImageUrl(img);
        upscaleTrackedOrigUrlMap.set(img, orig);
        upscaleTrackedImages.push(img);
        if (upscaleTrackedImages.length > 96) {
          upscaleTrackedImages = upscaleTrackedImages.filter(
            (item) => item.isConnected,
          );
        }
        upscaleTotalCount += 1;
        freshImgs.push(img);
      }
      if (freshImgs.length > 0 && upscaleChapterActive && activeRunId === upscaleRunId) {
        upscaleStartHref = window.location.href;
        writeUpscaleFollowSession(model, upscaleStartSeriesKey);
        emitUpscaleUiState();
      }
      for (const img of freshImgs) {
        void upscaleSingleImage(img, model, activeRunId);
        if (!upscaleChapterActive || activeRunId !== upscaleRunId) break;
      }
    };

    enqueueUpscaleImages(images);
    emitUpscaleUiState();

    const scheduleUpscaleRescan = (): void => {
      if (disposed || !upscaleChapterActive || activeRunId !== upscaleRunId) {
        return;
      }
      if (stopUpscaleIfCrossSeries()) return;
      attachUpscaleComicLoomsObserver(scheduleUpscaleRescan);
      if (upscaleRescanTimer !== null) return;
      upscaleRescanTimer = window.setTimeout(() => {
        upscaleRescanTimer = null;
        if (disposed || !upscaleChapterActive || activeRunId !== upscaleRunId) {
          return;
        }
        if (stopUpscaleIfCrossSeries()) return;
        attachUpscaleComicLoomsObserver(scheduleUpscaleRescan);
        reapplyRestoredImages(upscaleTrackedImages, true);
        const { images: latest, skippedCoverGrid: latestSkipped } =
          discoverChapterImages();
        const clOpen = Boolean(getHelper()?.isComicLoomsOpen?.());
        const hasVisibleTracked = upscaleTrackedImages.some(
          (im) => im.isConnected && !getHelper()?.isHiddenMangaImage?.(im),
        );
        if (
          latest.length === 0 &&
          !clOpen &&
          !hasVisibleTracked &&
          window.location.href !== upscaleStartHref &&
          (latestSkipped || getHelper()?.isMangaCatalogOrDetailPage?.(0))
        ) {
          stopStandaloneUpscale(false, true);
          return;
        }
        const swapped = latest.filter((im) => hasUpscaleImageSwapped(im));
        for (const im of swapped) {
          const nextUrl = getRealImageUrl(im);
          if (!nextUrl || nextUrl.startsWith("data:image/")) continue;
          if (getHelper()?.isPlaceholderImageSrc?.(nextUrl)) continue;
          imageRecords.delete(im);
          delete im.dataset.byokTranslated;
          upscaleTrackedOrigUrlMap.set(im, nextUrl);
          const wasSettled = upscaleSettledSet.delete(im);
          const wasSucceeded = upscaleSucceededSet.delete(im);
          if (wasSettled) {
            upscaleTotalCount += 1;
          } else if (wasSucceeded) {
            upscaleSucceededCount = Math.max(0, upscaleSucceededCount - 1);
          }
          emitUpscaleUiState();
          void upscaleSingleImage(im, model, activeRunId);
        }
        const fresh = latest.filter((im) => !upscaleTrackedSet.has(im));
        if (fresh.length > 0) {
          enqueueUpscaleImages(fresh);
        }
      }, 350);
    };

    if (document.documentElement) {
      upscaleDomObserver = new MutationObserver((records) => {
        if (hasRelevantMangaMutation(records)) {
          scheduleUpscaleRescan();
        }
      });
      upscaleDomObserver.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: CHAPTER_ATTR_FILTER,
      });
    }
    attachUpscaleComicLoomsObserver(scheduleUpscaleRescan);

    upscaleLoadListener = (event: Event) => {
      const target = event.target;
      if (
        !(target instanceof HTMLImageElement) ||
        target.dataset.byokTranslated === "1" ||
        upscaleInFlightImgs.has(target)
      ) {
        return;
      }
      scheduleUpscaleRescan();
    };
    document.addEventListener("load", upscaleLoadListener, true);

    upscaleRouteListener = () => {
      scheduleUpscaleRescan();
    };
    window.addEventListener("hashchange", upscaleRouteListener);
    window.addEventListener("popstate", upscaleRouteListener);

    upscaleScrollListener = () => {
      scheduleUpscaleRescan();
    };
    window.addEventListener("scroll", upscaleScrollListener, { passive: true });

    if (!opts?.silent) {
      const mode = opts?.modeLabel || labelForMangaUpscaleModel(model);
      showToast(
        isCoarsePointer()
          ? t("floatBall.upscaleStarted", { mode })
          : t("floatBall.upscaleStartedAlt", { mode }),
      );
    }
    return true;
  };

  const retriggerActiveChapterForUpscale = (): void => {
    if (disposed || !chapterActive) return;
    const toRedraw = trackedImages.filter((img) => {
      if (
        !img.isConnected ||
        inFlightImgs.has(img) ||
        pendingObservedSet.has(img) ||
        sameLangCountedImgs.has(img)
      ) {
        return false;
      }
      const realUrl = getRealImageUrl(img);
      const origUrl = trackedOrigUrlMap.get(img);
      if (
        (realUrl && sameLanguageUrls.has(realUrl)) ||
        (origUrl && sameLanguageUrls.has(origUrl))
      ) {
        return false;
      }
      return true;
    });
    if (toRedraw.length === 0) return;
    const visibleToRedraw: HTMLImageElement[] = [];
    const offscreenToRedraw: HTMLImageElement[] = [];
    for (const img of toRedraw) {
      if (isImageInViewport(img)) {
        visibleToRedraw.push(img);
      } else {
        offscreenToRedraw.push(img);
      }
    }
    for (const img of toRedraw) {
      settledChapterImgs.delete(img);
    }
    doneCount = Math.max(0, doneCount - toRedraw.length);
    runBatchedUiUpdates(() => {
      updateButtonUi();
      for (const img of visibleToRedraw) {
        const idx = chapterOrderMap.get(img) ?? 0;
        void translateSingleImage(img, {
          pageOrder: idx,
          isPriority: true,
          forceRedraw: true,
        });
        if (!chapterActive) break;
      }
      const sortedOffscreen = sortDispatchByViewport(
        offscreenToRedraw.map((img) => ({
          img,
          idx: chapterOrderMap.get(img) ?? 0,
        })),
      );
      for (const item of sortedOffscreen) {
        if (!chapterActive) break;
        void translateSingleImage(item.img, {
          pageOrder: item.idx,
          isPriority: false,
          forceRedraw: true,
        });
      }
    });
  };

  const stopIfCrossSeries = (): boolean => {
    const currentSeries = extractMangaSeriesKey(window.location.pathname);
    if (
      chapterStartSeriesKey &&
      currentSeries &&
      chapterStartSeriesKey !== currentSeries
    ) {
      clearAllExportableTranslations(true);
      stopChapterTranslation(false, false);
      return true;
    }
    return false;
  };

  const startChapterTranslation = (opts?: {
    silent?: boolean;
    initialSeq?: number;
  }): boolean => {
    syncRenderConfigChange();
    const helper = getHelper();
    const clBigOpen = Boolean(helper?.isComicLoomsBigViewerOpen?.());
    const previouslyUpscaledImgs = upscaleTrackedImages.filter(
      (im) => im.isConnected && imageRecords.get(im)?.upscaledOnly,
    );
    const handoffUpscaleModel = upscaleChapterActive
      ? activeStandaloneUpscaleModel
      : "off";
    const { images: discoveredImages, skippedCoverGrid } =
      discoverChapterImages();
    const images = [...discoveredImages];
    if (previouslyUpscaledImgs.length > 0) {
      const existingSet = new Set(images);
      let added = false;
      for (const im of previouslyUpscaledImgs) {
        if (!existingSet.has(im)) {
          images.push(im);
          existingSet.add(im);
          added = true;
        }
      }
      if (added) {
        images.sort((a, b) => {
          const pos = a.compareDocumentPosition(b);
          if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
          if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
          return 0;
        });
      }
    }

    if (!images.length && !clBigOpen) {
      if (!opts?.silent) {
        showToast(
          getSiteDecision().matched || skippedCoverGrid
            ? t("mangaPage.noChapterSkippedCovers")
            : t("mangaPage.noChapterFound"),
        );
      }
      return false;
    }

    // Seamless handoff from standalone 2x upscale -> M translation:
    // Stop standalone queue WITHOUT restoring images (zero visual flash) so M translates every page
    // using pristine 1x origSrc and hits background bgUpscaledBaseCache!
    if (upscaleChapterActive) {
      stopStandaloneUpscale(false, true);
      if (
        handoffUpscaleModel !== "off" &&
        normalizeMangaUpscaleModel(ctx.config.manga?.upscaleModel) !==
          handoffUpscaleModel
      ) {
        pendingUpscaleModelOverride = handoffUpscaleModel;
      }
    }

    // Ensure the M button & progress badge are visible even on manually triggered non-whitelisted sites
    if (!buttonMounted) {
      mountMangaButton({ force: !opts?.silent });
    }

    chapterRunId++;
    chapterActive = true;
    activeChapterCount = 0;
    chapterStartHref = window.location.href;
    lastRescannedHref = window.location.href;
    chapterStartSeriesKey = extractMangaSeriesKey(window.location.pathname);
    trackedImages = [];
    detachedRestorableImgRefs.clear();
    trackedSet = new WeakSet<HTMLImageElement>();
    settledChapterImgs = new WeakSet<HTMLImageElement>();
    pendingObservedSet = new WeakSet<HTMLImageElement>();
    trackedOrigUrlMap = new WeakMap<HTMLImageElement, string>();
    chapterOrderMap = new WeakMap<HTMLImageElement, number>();
    pendingSlotSpinnerMounts.clear();
    nextPageOrder = opts?.initialSeq ?? 0;
    totalCount = 0;
    doneCount = 0;
    sameLangCount = 0;
    foreignTranslatedCount = 0;
    sameLangCountedImgs = new WeakSet<HTMLImageElement>();
    foreignCountedImgs = new WeakSet<HTMLImageElement>();

    const scope = ctx.config.manga?.preloadScreens || "all";
    chapterScope = scope;

    chapterObserver?.disconnect();
    chapterObserver = null;
    if (scope !== "all") {
      const rootMargin =
        helper?.resolvePreloadRootMargin?.(scope) || "4000px 0px 8000px 0px";
      chapterObserver = new IntersectionObserver(
        (entries) => {
          if (!chapterActive) return;
          const intersecting: Array<{ img: HTMLImageElement; idx: number }> = [];
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const img = entry.target as HTMLImageElement;
            chapterObserver?.unobserve(img);
            pendingObservedSet.delete(img);
            intersecting.push({ img, idx: chapterOrderMap.get(img) ?? 0 });
          }
          runBatchedUiUpdates(() => {
            for (const item of sortDispatchByViewport(intersecting)) {
              void translateSingleImage(item.img, {
                pageOrder: item.idx,
                isPriority: false,
              });
              if (!chapterActive) break;
            }
          });
        },
        { rootMargin },
      );
    }

    enqueueChapterImages(images, scope);
    emitUpscaleUiState();

    // Watch for dynamically mounted / lazy-populated / in-place src-swapped / route-switched chapter pages
    // (e.g. React/Next.js virtualized readers, E-Hentai AJAX page swaps, Comic Looms Shadow DOM, MangaDex single-page mode)
    const activeRunId = chapterRunId;
    const scheduleChapterRescan = (urgent = false): void => {
      if (disposed || !chapterActive || activeRunId !== chapterRunId) return;
      if (stopIfCrossSeries()) return;
      attachComicLoomsObserver(scheduleChapterRescan);
      if (getHelper()?.isComicLoomsOpen?.()) {
        cancelSinglePageLookahead();
      }
      const targetDelay = urgent ? 40 : 100;
      if (chapterRescanTimer !== null) {
        if (
          chapterRescanDelayMs === null ||
          targetDelay >= chapterRescanDelayMs
        ) {
          return;
        }
        window.clearTimeout(chapterRescanTimer);
        chapterRescanTimer = null;
      }
      chapterRescanDelayMs = targetDelay;
      chapterRescanTimer = window.setTimeout(() => {
        chapterRescanTimer = null;
        chapterRescanDelayMs = null;
        if (disposed || !chapterActive || activeRunId !== chapterRunId) return;
        if (stopIfCrossSeries()) return;
        lastRescannedHref = window.location.href;
        attachComicLoomsObserver(scheduleChapterRescan);
        if (getHelper()?.isComicLoomsOpen?.()) {
          cancelSinglePageLookahead();
        }
        reapplyRestoredImages(trackedImages);
        const { images: latest, skippedCoverGrid } = discoverChapterImages();
        const clOpen = Boolean(getHelper()?.isComicLoomsOpen?.());
        const hasAnyConnectedTrackedImg = trackedImages.some(
          (im) => im.isConnected,
        );
        const hasVisibleTrackedImg = trackedImages.some(
          (im) => im.isConnected && !getHelper()?.isHiddenMangaImage?.(im),
        );
        if (
          latest.length === 0 &&
          !clOpen &&
          !hasVisibleTrackedImg &&
          window.location.href !== chapterStartHref &&
          (skippedCoverGrid || getHelper()?.isMangaCatalogOrDetailPage?.(0))
        ) {
          clearAllExportableTranslations(true);
          stopChapterTranslation(false, false);
          return;
        }
        if (
          window.location.href !== chapterStartHref &&
          trackedImages.length > 0 &&
          !hasAnyConnectedTrackedImg &&
          latest.length > 0 &&
          (trackedImages.length > 1 ||
            latest.length > 1 ||
            foreignTranslatedCount > 0)
        ) {
          for (const prevImg of trackedImages) {
            rememberDetachedRestorableImg(prevImg);
          }
          trackedImages = [];
          trackedSet = new WeakSet<HTMLImageElement>();
          settledChapterImgs = new WeakSet<HTMLImageElement>();
          doneCount = 0;
          totalCount = 0;
          sameLangCount = 0;
          foreignTranslatedCount = 0;
          sameLangCountedImgs = new WeakSet<HTMLImageElement>();
          foreignCountedImgs = new WeakSet<HTMLImageElement>();
        }
        const fresh = latest.filter((img) => !trackedSet.has(img));
        const swapped = latest.filter((img) => hasImageSwappedToNewSource(img));
        if (swapped.length > 0) {
          enqueueSwappedImages(swapped, scope);
        }
        if (fresh.length > 0) {
          enqueueChapterImages(fresh, scope);
        }
      }, targetDelay);
    };

    chapterDomObserver?.disconnect();
    if (document.documentElement) {
      chapterDomObserver = new MutationObserver((records) => {
        if (hasRelevantMangaMutation(records)) {
          scheduleChapterRescan(false);
        }
      });
      chapterDomObserver.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: CHAPTER_ATTR_FILTER,
      });
    }
    attachComicLoomsObserver(scheduleChapterRescan);

    // Note: single-page lookahead is already triggered inside enqueueChapterImages()
    // when images.length === 1 and Comic Looms is not open.

    if (chapterLoadListener) {
      document.removeEventListener("load", chapterLoadListener, true);
    }
    chapterLoadListener = (event: Event) => {
      const target = event.target;
      if (
        !(target instanceof HTMLImageElement) ||
        target.dataset.byokTranslated === "1" ||
        inFlightImgs.has(target)
      ) {
        return;
      }
      scheduleChapterRescan(false);
    };
    document.addEventListener("load", chapterLoadListener, true);

    if (chapterRouteListener) {
      window.removeEventListener("hashchange", chapterRouteListener);
      window.removeEventListener("popstate", chapterRouteListener);
    }
    chapterRouteListener = () => {
      scheduleChapterRescan(true);
    };
    window.addEventListener("hashchange", chapterRouteListener);
    window.addEventListener("popstate", chapterRouteListener);

    if (chapterScrollListener) {
      window.removeEventListener("scroll", chapterScrollListener, true);
    }
    if (chapterScrollTimer !== null) {
      window.clearTimeout(chapterScrollTimer);
      chapterScrollTimer = null;
    }
    chapterScrollListener = () => {
      if (disposed || !chapterActive || activeRunId !== chapterRunId) return;
      if (chapterScrollTimer !== null) return;
      chapterScrollTimer = window.setTimeout(() => {
        chapterScrollTimer = null;
        if (disposed || !chapterActive || activeRunId !== chapterRunId) return;
        if (pendingSlotSpinnerMounts.size > 0) {
          for (const [pendingImg, mountPendingSpinner] of Array.from(
            pendingSlotSpinnerMounts.entries(),
          )) {
            if (!pendingImg.isConnected) {
              pendingSlotSpinnerMounts.delete(pendingImg);
              continue;
            }
            if (isImageInViewport(pendingImg)) {
              pendingSlotSpinnerMounts.delete(pendingImg);
              mountPendingSpinner();
            }
          }
        }
        if (isChapterBusy()) {
          updateButtonUi();
        }
        if (window.location.href !== lastRescannedHref) {
          scheduleChapterRescan(true);
        }
      }, 100);
    };
    window.addEventListener("scroll", chapterScrollListener, {
      capture: true,
      passive: true,
    });
    return true;
  };

  const toggleChapterTranslation = (): void => {
    if (chapterActive) {
      stopChapterTranslation(true, true);
    } else {
      startChapterTranslation();
    }
  };

  const unmountStandaloneButton = (): void => {
    buttonHost?.remove();
    buttonHost = null;
    standaloneDockEl = null;
    buttonEl = null;
    badgeEl = null;
  };

  const pruneDisconnectedDockSlot = (): void => {
    if (dockedSlot && !dockedSlot.button.isConnected) {
      dockedSlot = null;
      buttonEl = null;
      buttonMounted = false;
    }
  };

  const attachToEdgeDock = (dock: EdgeDockBridge): boolean => {
    pruneDisconnectedDockSlot();
    if (disposed || dockedSlot) return false;
    unmountStandaloneButton();
    dockedSlot = dock.mountMangaSlot({
      onClick: toggleChapterTranslation,
      initialState: getSlotState(),
    });
    buttonEl = dockedSlot.button;
    buttonMounted = true;
    updateButtonUi();
    syncExportState();
    emitUpscaleUiState();
    return true;
  };

  const mountMangaButton = (opts?: { force?: boolean }): void => {
    pruneDisconnectedDockSlot();
    if (buttonMounted || window !== window.top) return;
    if (ctx.config.floatBall?.enabled === false) return;

    const win = window as Window & {
      __byokEdgeDock?: EdgeDockBridge;
      __byokFloatBallHiddenOnPage?: boolean;
    };
    const existingDock = win.__byokEdgeDock;
    if (existingDock && attachToEdgeDock(existingDock)) {
      return;
    }
    if (!opts?.force && win.__byokFloatBallHiddenOnPage) {
      return;
    }

    buttonHost = document.createElement("div");
    buttonHost.dataset.byok = "manga-button";
    const side = ctx.config.floatBall.position === "left" ? "left" : "right";
    buttonHost.dataset.side = side;
    buttonHost.dataset.theme = ctx.config.uiTheme ?? "system";
    buttonHost.style.cssText = [
      "position:fixed",
      "top:50%",
      side === "left" ? "left:0" : "right:0",
      "transform:translateY(-50%)",
      "z-index:2147483647",
    ].join(";");

    const shadow = buttonHost.attachShadow({ mode: "open" });
    const standaloneCss = `
        :host {
          color-scheme: light dark;
          font-family: system-ui, -apple-system, "PingFang SC", "Segoe UI", sans-serif;
          --md-dock-bg: rgba(253, 250, 245, 0.92);
          --md-dock-border: rgba(140, 120, 102, 0.24);
          --md-text: #26211e;
          --md-hover: rgba(181, 73, 53, 0.08);
          --md-accent: #b54935;
          --md-active-bg: rgba(181, 73, 53, 0.12);
          --md-accent-ring: rgba(181, 73, 53, 0.34);
          --md-badge-bg: #b54935;
          --md-badge-text: #faf6f0;
          --md-shadow: 0 8px 22px rgba(38, 28, 20, 0.12), 0 1px 3px rgba(38, 28, 20, 0.08);
        }
        :host([data-theme="dark"]) {
          --md-dock-bg: rgba(28, 25, 23, 0.90);
          --md-dock-border: rgba(220, 200, 185, 0.14);
          --md-text: #ece6df;
          --md-hover: rgba(212, 132, 106, 0.12);
          --md-accent: #d4846a;
          --md-active-bg: rgba(212, 132, 106, 0.16);
          --md-accent-ring: rgba(212, 132, 106, 0.36);
          --md-badge-bg: #d4846a;
          --md-badge-text: #1c1917;
          --md-shadow: 0 10px 26px rgba(0, 0, 0, 0.42), 0 2px 6px rgba(0, 0, 0, 0.28);
        }
        @media (prefers-color-scheme: dark) {
          :host(:not([data-theme="light"])) {
            --md-dock-bg: rgba(28, 25, 23, 0.90);
            --md-dock-border: rgba(220, 200, 185, 0.14);
            --md-text: #ece6df;
            --md-hover: rgba(212, 132, 106, 0.12);
            --md-accent: #d4846a;
            --md-active-bg: rgba(212, 132, 106, 0.16);
            --md-accent-ring: rgba(212, 132, 106, 0.36);
            --md-badge-bg: #d4846a;
            --md-badge-text: #1c1917;
            --md-shadow: 0 10px 26px rgba(0, 0, 0, 0.42), 0 2px 6px rgba(0, 0, 0, 0.28);
          }
        }
        .wrap { position: relative; display: inline-flex; align-items: center; }
        .dock {
          position: relative;
          width: 35px;
          padding: 4px 3px 4px 4px;
          box-sizing: border-box;
          display: flex;
          flex-direction: column;
          align-items: center;
          border-radius: 10px 0 0 10px;
          border: 1px solid var(--md-dock-border);
          border-right: 0;
          background: var(--md-dock-bg);
          backdrop-filter: blur(12px);
          -webkit-backdrop-filter: blur(12px);
          box-shadow: var(--md-shadow);
          opacity: 0.9;
          transition:
            opacity 160ms ease,
            box-shadow 160ms ease;
        }
        :host([data-side="left"]) .dock {
          padding: 4px 4px 4px 3px;
          border-radius: 0 10px 10px 0;
          border-right: 1px solid var(--md-dock-border);
          border-left: 0;
        }
        .wrap:hover .dock,
        .wrap:focus-within .dock,
        .dock[data-active="true"] {
          opacity: 1;
        }
        .slot { position: relative; display: grid; place-items: center; }
        .m-btn {
          width: 28px;
          height: 28px;
          border: 0;
          border-radius: 8px;
          padding: 0;
          cursor: pointer;
          touch-action: manipulation;
          display: grid;
          place-items: center;
          color: var(--md-text);
          background: transparent;
          transition: background-color 140ms ease, color 140ms ease, box-shadow 140ms ease, transform 120ms ease;
        }
        @media (pointer: coarse) {
          .dock {
            width: 40px;
            padding: 5px 4px;
          }
          .m-btn {
            width: 32px;
            height: 32px;
          }
        }
        .m-btn:hover,
        .m-btn:focus-visible {
          background: var(--md-hover);
          color: var(--md-accent);
          outline: none;
        }
        .m-btn:active { transform: scale(0.94); }
        .m-btn[aria-pressed="true"] {
          background: var(--md-active-bg);
          color: var(--md-accent);
        }
        .m-btn[data-busy="1"] {
          box-shadow: 0 0 0 1.5px var(--md-accent-ring);
          animation: byokTerracottaPulse 1.3s ease-in-out infinite;
        }
        .m-label {
          font-size: 13px;
          font-weight: 700;
          line-height: 1;
          letter-spacing: -0.02em;
          font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
          pointer-events: none;
        }
        .m-dot {
          position: absolute;
          top: 2px;
          right: 2px;
          width: 5px;
          height: 5px;
          border-radius: 50%;
          background: var(--md-accent);
          display: none;
          pointer-events: none;
        }
        .m-btn[aria-pressed="true"] + .m-dot { display: block; }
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
          color: var(--md-badge-text);
          background: var(--md-badge-bg);
          box-shadow: 0 2px 8px rgba(38, 28, 20, 0.22);
          white-space: nowrap;
          pointer-events: none;
        }
        :host([data-side="left"]) .m-badge {
          left: 34px;
          right: auto;
        }
        @media (pointer: coarse) {
          .m-badge {
            right: 44px;
          }
          :host([data-side="left"]) .m-badge {
            left: 44px;
            right: auto;
          }
        }
        .m-badge[hidden] { display: none; }
        @keyframes byokTerracottaPulse {
          0%, 100% { box-shadow: 0 0 0 1px var(--md-accent-ring); }
          50% { box-shadow: 0 0 0 3.5px transparent; }
        }
        @media print { :host { display: none !important; } }
      `;
    shadow.append(
      createStyleEl(standaloneCss),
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
        ),
      ),
    );

    standaloneDockEl = shadow.querySelector<HTMLElement>(".dock");
    buttonEl = shadow.querySelector<HTMLButtonElement>(".m-btn");
    badgeEl = shadow.querySelector<HTMLSpanElement>(".m-badge");
    buttonEl?.addEventListener("click", toggleChapterTranslation);

    document.documentElement.append(buttonHost);
    buttonMounted = true;
    updateButtonUi();
  };

  // Decide whether to show the manga translation control on this page (dynamic for SPA path-scoped rules)
  const getSiteDecision = () =>
    matchMangaHost(
      window.location.hostname,
      ctx.config.manga?.customSites || "",
      {
        host: window.location.host,
        pathname: window.location.pathname,
        protocol: window.location.protocol,
      },
    );

  const tryAutoFollowStart = (): boolean => {
    if (disposed || chapterActive || getSiteDecision().excluded) return false;
    const session = readAutoFollowSession();
    if (!session) return false;
    const started = startChapterTranslation({
      silent: true,
      initialSeq: session.seq,
    });
    if (started) {
      clearAutoFollowTimers();
    }
    return started;
  };

  const tryUpscaleFollowStart = (): boolean => {
    if (
      disposed ||
      chapterActive ||
      upscaleChapterActive ||
      getSiteDecision().excluded
    ) {
      return false;
    }
    if (readAutoFollowSession()) return false;
    const session = readUpscaleFollowSession();
    if (!session) return false;
    const started = startStandaloneUpscale(session.model, { silent: true });
    if (started) {
      clearUpscaleAutoFollowTimers();
    }
    return started;
  };

  let autoCheckTimer: number | null = null;
  const checkAutoManga = (): void => {
    if (disposed || getSiteDecision().excluded) return;
    if (!buttonMounted) {
      const helper = getHelper();
      if (helper?.isAutoDetectedMangaPage?.()) {
        mountMangaButton();
      }
    }
    if (!chapterActive) {
      if (!tryAutoFollowStart() && !upscaleChapterActive) {
        tryUpscaleFollowStart();
      }
    }
  };

  const onWindowLoad = (): void => {
    if (!tryAutoFollowStart()) {
      tryUpscaleFollowStart();
    }
  };

  const armAutoFollowAndObserver = (isInitialMount: boolean): void => {
    if (disposed || window !== window.top) return;
    const decision = getSiteDecision();
    if (decision.excluded) return;
    const hasAutoFollow = Boolean(readAutoFollowSession());
    const hasUpscaleFollow = !hasAutoFollow && Boolean(readUpscaleFollowSession());
    const onStrictNonReaderPath = Boolean(getHelper()?.isStrictNonReaderPath?.());
    if (
      decision.matched ||
      ((hasAutoFollow || hasUpscaleFollow) && !onStrictNonReaderPath)
    ) {
      mountMangaButton();
    }
    if (hasAutoFollow && !onStrictNonReaderPath && !chapterActive) {
      clearAutoFollowTimers();
      if (!tryAutoFollowStart()) {
        if (isInitialMount) {
          window.addEventListener("load", onWindowLoad, { once: true });
        }
        for (const delay of [300, 1100, 2600]) {
          autoFollowTimers.push(
            window.setTimeout(() => {
              tryAutoFollowStart();
            }, delay),
          );
        }
      }
    } else if (
      hasUpscaleFollow &&
      !onStrictNonReaderPath &&
      !chapterActive &&
      !upscaleChapterActive
    ) {
      clearUpscaleAutoFollowTimers();
      if (!tryUpscaleFollowStart()) {
        if (isInitialMount) {
          window.addEventListener("load", onWindowLoad, { once: true });
        }
        for (const delay of [300, 1100, 2600]) {
          upscaleAutoFollowTimers.push(
            window.setTimeout(() => {
              tryUpscaleFollowStart();
            }, delay),
          );
        }
      }
    }
    const needsObserver =
      (!decision.matched && !onStrictNonReaderPath && !buttonMounted) ||
      (hasAutoFollow && !chapterActive && !onStrictNonReaderPath) ||
      (hasUpscaleFollow &&
        !chapterActive &&
        !upscaleChapterActive &&
        !onStrictNonReaderPath);
    if (needsObserver) {
      if (!decision.matched) {
        if (isInitialMount) {
          autoCheckTimer = window.setTimeout(checkAutoManga, 1200);
        } else {
          checkAutoManga();
        }
      }
      if (!domObserver && document.documentElement) {
        domObserver = new MutationObserver(() => {
          const sessionStillActive = Boolean(readAutoFollowSession());
          const upscaleSessionStillActive = Boolean(readUpscaleFollowSession());
          if (
            buttonMounted &&
            (!sessionStillActive || chapterActive) &&
            (!upscaleSessionStillActive || chapterActive || upscaleChapterActive)
          ) {
            domObserver?.disconnect();
            domObserver = null;
            return;
          }
          if (autoCheckTimer !== null) window.clearTimeout(autoCheckTimer);
          autoCheckTimer = window.setTimeout(checkAutoManga, 450);
        });
        domObserver.observe(document.documentElement, {
          childList: true,
          subtree: true,
        });
      }
    }
  };

  armAutoFollowAndObserver(true);
  emitUpscaleUiState();

  const onFloatDockReady = (event: Event): void => {
    const wasDocked = Boolean(dockedSlot);
    pruneDisconnectedDockSlot();
    if (disposed || window !== window.top || dockedSlot) {
      return;
    }
    if (ctx.config.floatBall?.enabled === false) {
      return;
    }
    const decision = getSiteDecision();
    if (decision.excluded) return;
    const shouldAttach =
      wasDocked ||
      buttonMounted ||
      decision.matched ||
      Boolean(getHelper()?.isAutoDetectedMangaPage?.()) ||
      chapterActive ||
      upscaleChapterActive;
    if (!shouldAttach) return;
    const detail = (event as CustomEvent<EdgeDockBridge | undefined>).detail;
    const dock =
      detail ??
      (window as Window & { __byokEdgeDock?: EdgeDockBridge }).__byokEdgeDock;
    if (dock) {
      attachToEdgeDock(dock);
    }
  };
  window.addEventListener(FLOAT_DOCK_READY_EVENT, onFloatDockReady);

  // Interactive single-image picker (for mobile browsers without extension context menus, and desktop quick-pick)
  let pickerActive = false;
  let pickerBypassCache = false;
  let pickerBanner: HTMLDivElement | null = null;
  let pickerOutline: HTMLDivElement | null = null;
  let pickerDownPos: { x: number; y: number } | null = null;
  let pickerMoveRaf: number | null = null;
  let pickerMovePending: { x: number; y: number; event: PointerEvent } | null =
    null;

  const isPointInRect = (r: DOMRect, x: number, y: number): boolean =>
    x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

  const isVisiblePickableImg = (
    img: HTMLImageElement,
    rect?: DOMRect,
  ): boolean => {
    if (!img.isConnected) return false;
    const r = rect ?? img.getBoundingClientRect();
    if (r.width < 40 || r.height < 40) return false;
    try {
      if (window.getComputedStyle(img).visibility === "hidden") return false;
    } catch {
      // ignore
    }
    return Boolean(getRealImageUrl(img) || imageRecords.has(img));
  };

  const isOwnUiEvent = (e: Event): boolean => {
    if (pickerBanner && e.target instanceof Node && pickerBanner.contains(e.target)) {
      return true;
    }
    const path = typeof e.composedPath === "function" ? e.composedPath() : [];
    for (const node of path) {
      if (pickerBanner && node === pickerBanner) return true;
      if (node instanceof HTMLElement) {
        if (
          node.dataset.imt === "float-ball" ||
          node.dataset.byok === "manga-button" ||
          node.dataset.byok === "manga-picker-banner"
        ) {
          return true;
        }
      }
    }
    return false;
  };

  const findPickableImageAt = (
    x: number,
    y: number,
    event?: Event,
  ): HTMLImageElement | null => {
    const path =
      typeof event?.composedPath === "function" ? event.composedPath() : [];
    for (const node of path) {
      if (node instanceof HTMLImageElement && isVisiblePickableImg(node)) {
        return node;
      }
    }
    const clShadow = getHelper()?.getComicLoomsShadowRoot?.();
    const clStack = clShadow?.elementsFromPoint?.(x, y) ?? [];
    const stack = clStack.length
      ? [...clStack, ...(document.elementsFromPoint?.(x, y) ?? [])]
      : (document.elementsFromPoint?.(x, y) ?? []);
    for (const el of stack) {
      if (el instanceof HTMLImageElement) {
        const r = el.getBoundingClientRect();
        if (isPointInRect(r, x, y) && isVisiblePickableImg(el, r)) {
          return el;
        }
      }
      if (el instanceof HTMLElement) {
        if (el.tagName === "PICTURE" || el.tagName === "FIGURE") {
          const inner = el.querySelector<HTMLImageElement>("img");
          if (inner) {
            const r = inner.getBoundingClientRect();
            if (isPointInRect(r, x, y) && isVisiblePickableImg(inner, r)) {
              return inner;
            }
          }
        }
        const parentPic = el.closest?.("picture, figure");
        if (parentPic) {
          const inner = parentPic.querySelector<HTMLImageElement>("img");
          if (inner) {
            const r = inner.getBoundingClientRect();
            if (isPointInRect(r, x, y) && isVisiblePickableImg(inner, r)) {
              return inner;
            }
          }
        }
        const siblingImg =
          el.previousElementSibling instanceof HTMLImageElement
            ? el.previousElementSibling
            : el.nextElementSibling instanceof HTMLImageElement
              ? el.nextElementSibling
              : null;
        if (siblingImg) {
          const r = siblingImg.getBoundingClientRect();
          if (isPointInRect(r, x, y) && isVisiblePickableImg(siblingImg, r)) {
            return siblingImg;
          }
        }
      }
    }
    // Fallback: hit-test visible <img> bounding boxes (handles transparent overlays / note containers / Comic Looms Shadow DOM)
    let bestImg: HTMLImageElement | null = null;
    let bestArea = Infinity;
    const allCandidateImgs = [
      ...(getHelper()?.getComicLoomsBigImages?.() ?? []),
      ...Array.from(document.querySelectorAll("img")),
    ];
    for (const img of allCandidateImgs) {
      if (!img.isConnected) continue;
      const r = img.getBoundingClientRect();
      if (r.width < 40 || r.height < 40 || !isPointInRect(r, x, y)) continue;
      if (!isVisiblePickableImg(img, r)) continue;
      const area = r.width * r.height;
      if (area < bestArea) {
        bestArea = area;
        bestImg = img;
      }
    }
    return bestImg;
  };

  const updatePickerOutline = (img: HTMLImageElement | null): void => {
    if (!pickerOutline) return;
    if (!img) {
      pickerOutline.style.display = "none";
      return;
    }
    const r = img.getBoundingClientRect();
    if (r.width < 40 || r.height < 40) {
      pickerOutline.style.display = "none";
      return;
    }
    pickerOutline.style.display = "block";
    pickerOutline.style.left = `${Math.round(r.left)}px`;
    pickerOutline.style.top = `${Math.round(r.top)}px`;
    pickerOutline.style.width = `${Math.round(r.width)}px`;
    pickerOutline.style.height = `${Math.round(r.height)}px`;
  };

  const onPickerPointerDown = (e: PointerEvent): void => {
    if (!pickerActive || !e.isPrimary) return;
    if (isOwnUiEvent(e)) return;
    pickerDownPos = { x: e.clientX, y: e.clientY };
  };

  const onPickerPointerMove = (e: PointerEvent): void => {
    if (!pickerActive || e.pointerType === "touch") return;
    if (isOwnUiEvent(e)) {
      pickerMovePending = null;
      updatePickerOutline(null);
      return;
    }
    pickerMovePending = { x: e.clientX, y: e.clientY, event: e };
    if (pickerMoveRaf !== null) return;
    pickerMoveRaf = window.requestAnimationFrame(() => {
      pickerMoveRaf = null;
      if (!pickerActive || !pickerMovePending) return;
      const { x, y, event } = pickerMovePending;
      pickerMovePending = null;
      updatePickerOutline(findPickableImageAt(x, y, event));
    });
  };

  const onPickerScroll = (): void => {
    if (!pickerActive) return;
    updatePickerOutline(null);
  };

  const onPickerMouseBlock = (e: MouseEvent): void => {
    if (!pickerActive) return;
    if (isOwnUiEvent(e)) return;
    // Prevent viewers like Comic Looms (#big-img-frame mouseup -> hidden) from closing on pick tap
    e.stopPropagation();
    e.stopImmediatePropagation();
  };

  const onPickerClick = (e: MouseEvent): void => {
    if (!pickerActive) return;
    if (isOwnUiEvent(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    const down = pickerDownPos;
    pickerDownPos = null;
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 18) {
      return;
    }

    const targetImg = findPickableImageAt(e.clientX, e.clientY, e);
    if (!targetImg) {
      showToast(t("mangaPage.pickerNoImage"));
      return;
    }

    const bypassCache = pickerBypassCache;
    stopImagePicker();
    if (bypassCache) {
      void translateSingleImage(targetImg, {
        pageOrder: -1,
        isPriority: true,
        bypassCache: true,
      });
      return;
    }
    clearStaleImageRecordIfSwapped(targetImg, getRealImageUrl(targetImg));
    if (
      !imageRecords.get(targetImg)?.upscaledOnly &&
      restoreOriginalImage(targetImg)
    ) {
      removeExportableTranslation(targetImg);
      updateButtonUi();
      return;
    }
    void translateSingleImage(targetImg, { pageOrder: -1, isPriority: true });
  };

  const onPickerKeyDown = (e: KeyboardEvent): void => {
    if (pickerActive && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      stopImagePicker();
    }
  };

  const stopImagePicker = (): void => {
    if (!pickerActive) return;
    pickerActive = false;
    pickerBypassCache = false;
    pickerDownPos = null;
    pickerMovePending = null;
    if (pickerMoveRaf !== null) {
      window.cancelAnimationFrame(pickerMoveRaf);
      pickerMoveRaf = null;
    }
    pickerBanner?.remove();
    pickerBanner = null;
    pickerOutline?.remove();
    pickerOutline = null;
    document.removeEventListener("pointerdown", onPickerPointerDown, true);
    document.removeEventListener("pointermove", onPickerPointerMove, true);
    document.removeEventListener("scroll", onPickerScroll, true);
    document.removeEventListener("mousedown", onPickerMouseBlock, true);
    document.removeEventListener("mouseup", onPickerMouseBlock, true);
    document.removeEventListener("click", onPickerClick, true);
    document.removeEventListener("keydown", onPickerKeyDown, true);
  };

  const startImagePicker = (): void => {
    if (disposed || window !== window.top) return;
    if (pickerActive) {
      stopImagePicker();
      return;
    }
    for (const stale of Array.from(
      document.querySelectorAll(
        '[data-byok="manga-picker-banner"], [data-byok="manga-picker-outline"]',
      ),
    )) {
      stale.remove();
    }
    pickerActive = true;
    pickerBypassCache = false;
    pickerDownPos = null;

    pickerOutline = document.createElement("div");
    pickerOutline.dataset.byok = "manga-picker-outline";
    pickerOutline.style.cssText = [
      "position:fixed",
      "display:none",
      "z-index:2147483645",
      "pointer-events:none",
      "box-sizing:border-box",
      "border:2.5px solid #d46348",
      "background:rgba(212,99,72,0.10)",
      "border-radius:6px",
      "transition:left 60ms ease,top 60ms ease,width 60ms ease,height 60ms ease",
    ].join(";");
    document.documentElement.append(pickerOutline);

    pickerBanner = document.createElement("div");
    pickerBanner.dataset.byok = "manga-picker-banner";
    pickerBanner.setAttribute("role", "status");
    pickerBanner.style.cssText = [
      "position:fixed",
      "top:max(14px,env(safe-area-inset-top,14px))",
      "left:50%",
      "transform:translateX(-50%)",
      "z-index:2147483647",
      "box-sizing:border-box",
      "display:inline-flex",
      "align-items:center",
      "gap:10px",
      "max-width:calc(100vw - 24px)",
      "padding:8px 12px 8px 14px",
      "border-radius:999px",
      "background:rgba(28,24,22,0.94)",
      "border:1px solid rgba(212,132,106,0.38)",
      "color:#faf6f0",
      "font:500 13px/1.35 system-ui,'PingFang SC',sans-serif",
      "box-shadow:0 8px 24px rgba(14,10,8,0.36)",
      "backdrop-filter:blur(10px)",
      "-webkit-backdrop-filter:blur(10px)",
    ].join(";");
    pickerBanner.addEventListener("click", (e) => {
      e.stopPropagation();
    });

    const label = document.createElement("span");
    label.textContent = t("mangaPage.pickerPrompt");
    label.style.cssText = "white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";

    const bypassBtn = document.createElement("button");
    bypassBtn.type = "button";
    bypassBtn.dataset.byokPickerBypass = "1";
    bypassBtn.setAttribute("aria-pressed", "false");
    bypassBtn.textContent = t("mangaPage.pickerBypassCache");
    const syncBypassBtnStyle = (): void => {
      bypassBtn.setAttribute("aria-pressed", String(pickerBypassCache));
      bypassBtn.style.cssText = [
        "flex:none",
        "margin:0",
        "border-radius:999px",
        "padding:5px 10px",
        "cursor:pointer",
        "white-space:nowrap",
        "font:600 12px/1.2 system-ui,'PingFang SC',sans-serif",
        "transition:background-color 140ms ease,border-color 140ms ease,color 140ms ease",
        pickerBypassCache
          ? "border:1px solid #d4846a;background:rgba(181,73,53,0.88);color:#faf6f0"
          : "border:1px solid rgba(250,246,240,0.22);background:rgba(250,246,240,0.08);color:rgba(250,246,240,0.86)",
      ].join(";");
    };
    syncBypassBtnStyle();
    bypassBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      pickerBypassCache = !pickerBypassCache;
      syncBypassBtnStyle();
    });

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.textContent = t("mangaPage.pickerCancel");
    cancelBtn.style.cssText = [
      "flex:none",
      "border:0",
      "margin:0",
      "border-radius:999px",
      "padding:6px 12px",
      "cursor:pointer",
      "background:#b54935",
      "color:#faf6f0",
      "font:600 12px/1.2 system-ui,'PingFang SC',sans-serif",
    ].join(";");
    cancelBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      stopImagePicker();
    });

    pickerBanner.append(label, bypassBtn, cancelBtn);
    document.documentElement.append(pickerBanner);

    document.addEventListener("pointerdown", onPickerPointerDown, true);
    document.addEventListener("pointermove", onPickerPointerMove, true);
    document.addEventListener("scroll", onPickerScroll, true);
    document.addEventListener("mousedown", onPickerMouseBlock, true);
    document.addEventListener("mouseup", onPickerMouseBlock, true);
    document.addEventListener("click", onPickerClick, true);
    document.addEventListener("keydown", onPickerKeyDown, true);
  };

  const getMangaPageState = () => {
    const helper = getHelper();
    const uiState = getUpscaleUiState();
    const decision = getSiteDecision();
    const exportCount = getExportablePageCount();
    const isMangaPage = Boolean(
      !decision.excluded &&
        (decision.matched ||
          buttonMounted ||
          chapterActive ||
          upscaleChapterActive ||
          exportCount > 0 ||
          helper?.isAutoDetectedMangaPage?.() ||
          helper?.isComicLoomsBigViewerOpen?.()),
    );
    const progress = getChapterProgress();
    return {
      isMangaPage,
      chapterActive,
      chapterBusy: isChapterBusy(),
      chapterDone: progress.done,
      chapterTotal: progress.total,
      exportCount,
      activeUpscaleModel: uiState.activeModel,
      standaloneUpscaleActive: uiState.standaloneActive,
      upscaleDone: uiState.done,
      upscaleSucceeded: uiState.succeeded ?? uiState.done,
      upscaleTotal: uiState.total,
      upscaleBusy: uiState.busy,
    };
  };

  const applyUpscaleModelSelection = (
    rawModel: MangaUpscaleModel,
    rawModeLabel?: string,
  ): { handled: boolean; started: boolean; toastMessage?: string } => {
    const nextModel = normalizeMangaUpscaleModel(rawModel);
    const modeLabel = rawModeLabel || labelForMangaUpscaleModel(nextModel);
    const prevModel = lastUpscaleModel;

    pendingUpscaleModelOverride = nextModel;
    if (
      nextModel !== prevModel ||
      (pageUpscaleModel !== undefined && nextModel !== pageUpscaleModel)
    ) {
      lastUpscaleModel = nextModel;
      pageUpscaleModel = nextModel;
      cacheGeneration += 1;
      clearPageUrlCache();
      clearPersistedComicLoomsExports();
      prefetchedImageUrls.clear();
      upscaleDowngradeNotified = false;
    }

    if (nextModel === "off") {
      if (chapterActive) {
        if (upscaleChapterActive) {
          stopStandaloneUpscale(false, true);
        } else {
          writeUpscaleFollowSession("off");
        }
        const toastMessage = t("floatBall.upscaleSwitched", {
          mode: modeLabel || labelForMangaUpscaleModel("off"),
        });
        showToast(toastMessage);
        emitUpscaleUiState();
        return { handled: true, started: false, toastMessage };
      }
      if (upscaleChapterActive) {
        stopStandaloneUpscale(true, true);
        const toastMessage = t("floatBall.upscaleStopped");
        showToast(toastMessage);
        emitUpscaleUiState();
        return { handled: true, started: false, toastMessage };
      }
      let restoredAnyUpscaled = false;
      const candidates = new Set<HTMLImageElement>([
        ...(getHelper()?.getComicLoomsBigImages?.() ?? []),
        ...Array.from(
          document.querySelectorAll<HTMLImageElement>(
            'img[data-byok-translated="1"]',
          ),
        ),
      ]);
      for (const img of candidates) {
        if (clearStaleImageRecordIfSwapped(img)?.upscaledOnly && restoreOriginalImage(img)) {
          restoredAnyUpscaled = true;
        }
      }
      writeUpscaleFollowSession("off");
      emitUpscaleUiState();
      if (restoredAnyUpscaled) {
        const toastMessage = t("floatBall.upscaleStopped");
        showToast(toastMessage);
        return { handled: true, started: false, toastMessage };
      }
      return { handled: false, started: false };
    }

    if (chapterActive) {
      const toastMessage = t("floatBall.upscaleSwitched", { mode: modeLabel });
      showToast(toastMessage);
      if (nextModel !== prevModel) {
        retriggerActiveChapterForUpscale();
      }
      emitUpscaleUiState();
      return { handled: true, started: true, toastMessage };
    }

    const started = startStandaloneUpscale(nextModel, {
      silent: false,
      modeLabel,
    });
    emitUpscaleUiState();
    if (started) {
      return {
        handled: true,
        started: true,
        toastMessage: isCoarsePointer()
          ? t("floatBall.upscaleStarted", { mode: modeLabel })
          : t("floatBall.upscaleStartedAlt", { mode: modeLabel }),
      };
    }
    return { handled: false, started: false };
  };

  // Right-click "翻译图片 / 还原图片" + force re-translate + cache purge + popup controls listener
  const onRuntimeMessage = (
    msg: unknown,
    _sender?: unknown,
    sendResponse?: (response?: unknown) => void,
  ): void => {
    if (!msg || typeof msg !== "object") return;
    const data = msg as {
      type?: string;
      srcUrl?: string;
      bypassCache?: boolean;
      model?: unknown;
      format?: unknown;
    };

    if (data.type === "byok_context_translate_image") {
      const helper = getHelper();
      const targetImg = helper?.resolveContextImageTarget
        ? helper.resolveContextImageTarget(data.srcUrl)
        : null;
      if (!targetImg) {
        if (window === window.top) {
          showToast(t("mangaPage.targetNotFound"), true);
        }
        return;
      }
      if (data.bypassCache) {
        void translateSingleImage(targetImg, {
          pageOrder: -1,
          isPriority: true,
          bypassCache: true,
        });
        return;
      }
      clearStaleImageRecordIfSwapped(targetImg, getRealImageUrl(targetImg));
      if (
        !imageRecords.get(targetImg)?.upscaledOnly &&
        restoreOriginalImage(targetImg)
      ) {
        removeExportableTranslation(targetImg);
        updateButtonUi();
        return;
      }
      void translateSingleImage(targetImg, { pageOrder: -1, isPriority: true });
      return;
    }

    if (data.type === "byok_manga_get_state") {
      if (window === window.top) {
        sendResponse?.(getMangaPageState());
      }
      return;
    }

    if (data.type === "byok_manga_set_upscale") {
      if (window === window.top) {
        const model = normalizeMangaUpscaleModel(data.model);
        persistUpscaleModelConfig(model);
        const result = applyUpscaleModelSelection(model);
        if (!result.handled && model !== "off") {
          showToast(
            t("floatBall.upscaleSwitched", {
              mode: labelForMangaUpscaleModel(model),
            }),
          );
        }
        sendResponse?.({
          ok: true,
          started: result.started,
          state: getMangaPageState(),
        });
      }
      return;
    }

    if (data.type === "byok_manga_export") {
      if (window === window.top) {
        const format: MangaExportFormat =
          data.format === "zip" ? "zip" : "pdf";
        void exportTranslatedManga(format);
        sendResponse?.({ ok: true });
      }
      return;
    }

    if (data.type === "byok_manga_toggle_chapter") {
      if (window === window.top) {
        if (chapterActive) {
          stopChapterTranslation(true, true);
        } else {
          startChapterTranslation();
        }
        sendResponse?.({ ok: true, state: getMangaPageState() });
      }
      return;
    }

    if (data.type === "byok_manga_pick_image") {
      if (window === window.top) {
        startImagePicker();
      }
      return;
    }

    if (data.type === "byok_manga_cache_purged") {
      cacheGeneration++;
      clearPageUrlCache();
      clearSameLanguageUrls();
      clearPersistedComicLoomsExports();
      prefetchedNextUrlMap.clear();
      prefetchedImageUrls.clear();
      clearAllExportableTranslations(true);
      updateButtonUi();
      return;
    }

    if (data.type === "imt:spa-url-changed") {
      handleSpaUrlChanged();
    }
  };

  const handleSpaUrlChanged = (): void => {
    if (disposed) return;
    if (chapterActive) {
      if (stopIfCrossSeries()) return;
      chapterRouteListener?.();
    } else if (upscaleChapterActive) {
      if (stopUpscaleIfCrossSeries()) return;
      upscaleRouteListener?.();
    } else if (!getSiteDecision().excluded) {
      armAutoFollowAndObserver(false);
    }
  };

  const onFloatBallUpscaleSelect = (e: Event): void => {
    if (disposed || window !== window.top) return;
    const detail = (
      e as CustomEvent<MangaUpscaleSelectDetail | undefined>
    ).detail;
    if (!detail) return;
    const result = applyUpscaleModelSelection(detail.model, detail.modeLabel);
    if (result.handled) {
      e.preventDefault();
      detail.handled = true;
    }
  };

  const onFloatBallManga = (e: Event): void => {
    if (window !== window.top) return;
    e.preventDefault();
    if (chapterActive) {
      stopChapterTranslation(true, true);
    } else {
      startChapterTranslation();
    }
  };

  const onFloatBallPickImage = (e: Event): void => {
    if (window !== window.top) return;
    e.preventDefault();
    startImagePicker();
  };

  const onFloatBallExportManga = (e: Event): void => {
    if (window !== window.top) return;
    e.preventDefault();
    const format =
      (e as CustomEvent<{ format?: MangaExportFormat } | undefined>).detail
        ?.format === "zip"
        ? "zip"
        : "pdf";
    void exportTranslatedManga(format);
  };

  window.addEventListener("byok:translate-manga", onFloatBallManga);
  window.addEventListener(FLOAT_BALL_PICK_IMAGE_EVENT, onFloatBallPickImage);
  window.addEventListener(
    FLOAT_BALL_EXPORT_MANGA_EVENT,
    onFloatBallExportManga,
  );
  window.addEventListener(
    FLOAT_BALL_UPSCALE_SELECT_EVENT,
    onFloatBallUpscaleSelect,
  );

  try {
    chrome.runtime?.onMessage?.addListener(onRuntimeMessage);
  } catch {
    // ignore in unit tests
  }

  // Alt-hold instant original peek
  const onPointerMove = (e: PointerEvent): void => {
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
  };

  let peekBadgeEl: HTMLDivElement | null = null;
  const hidePeekBadge = (): void => {
    if (peekBadgeEl) {
      peekBadgeEl.remove();
      peekBadgeEl = null;
    }
  };
  const showPeekBadge = (): void => {
    if (peekBadgeEl?.isConnected) return;
    const badge = document.createElement("div");
    badge.setAttribute("data-byok", "peek-badge");
    badge.textContent =
      ctx.config.uiLanguage === "en" ? "Original" : "原图对比";
    Object.assign(badge.style, {
      position: "fixed",
      top: "14px",
      left: "50%",
      transform: "translateX(-50%)",
      zIndex: "2147483647",
      padding: "4px 12px",
      borderRadius: "999px",
      background: "rgba(18, 22, 30, 0.82)",
      color: "#fff",
      fontSize: "12px",
      fontWeight: "600",
      lineHeight: "1.4",
      letterSpacing: "0.02em",
      boxShadow: "0 4px 14px rgba(0, 0, 0, 0.28)",
      pointerEvents: "none",
      userSelect: "none",
    });
    (document.documentElement || document.body)?.appendChild(badge);
    peekBadgeEl = badge;
  };

  const restorePeek = (): void => {
    hidePeekBadge();
    if (!peekingImg) return;
    const rec = clearStaleImageRecordIfSwapped(peekingImg);
    if (!rec) {
      // A reader reused the node while its src mutations were ignored during Alt peek.
      peekingImg = null;
      chapterRouteListener?.();
      upscaleRouteListener?.();
      return;
    }
    if (rec.active && rec.translatedUrl) {
      for (const { el } of rec.pictureSources) {
        if (el.isConnected) {
          el.removeAttribute("srcset");
        }
      }
      peekingImg.src = rec.translatedUrl;
      if (rec.pairedBgEl?.isConnected) {
        rec.pairedBgEl.style.backgroundImage = `url("${rec.translatedUrl}")`;
      }
    }
    peekingImg = null;
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== "Alt") {
      if (peekingImg) {
        restorePeek();
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      if (peekingImg) restorePeek();
      return;
    }
    if (e.repeat) {
      if (peekingImg) {
        e.preventDefault();
      }
      return;
    }
    const target =
      (typeof e.composedPath === "function" ? e.composedPath()[0] : null) ??
      e.target ??
      document.activeElement;
    if (
      target instanceof HTMLElement &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable)
    ) {
      return;
    }

    const findPeekCandidate = (): HTMLImageElement | null => {
      const clShadow = getHelper()?.getComicLoomsShadowRoot?.();
      const clStack =
        clShadow?.elementsFromPoint?.(lastPointerX, lastPointerY) ?? [];
      const stack = clStack.length
        ? [
            ...clStack,
            ...(document.elementsFromPoint?.(lastPointerX, lastPointerY) ?? []),
          ]
        : (document.elementsFromPoint?.(lastPointerX, lastPointerY) ?? []);
      for (const el of stack) {
        if (el instanceof HTMLImageElement) {
          const rec = imageRecords.get(el);
          if (rec?.active && (rec.realOrigSrc || rec.origSrc)) {
            return el;
          }
        }
      }
      // Bounding-box fallback for overlay-covered translated images
      let bestImg: HTMLImageElement | null = null;
      let bestArea = Infinity;
      const candidates = [
        ...(getHelper()?.getComicLoomsBigImages?.() ?? []),
        ...Array.from(
          document.querySelectorAll<HTMLImageElement>(
            'img[data-byok-translated="1"]',
          ),
        ),
      ];
      for (const img of candidates) {
        if (!img.isConnected) continue;
        const rec = imageRecords.get(img);
        if (!rec?.active || !(rec.realOrigSrc || rec.origSrc)) continue;
        const r = img.getBoundingClientRect();
        if (
          r.width < 16 ||
          r.height < 16 ||
          !isPointInRect(r, lastPointerX, lastPointerY)
        ) {
          continue;
        }
        const area = r.width * r.height;
        if (area < bestArea) {
          bestArea = area;
          bestImg = img;
        }
      }
      return bestImg;
    };

    const targetImg = findPeekCandidate();
    if (!targetImg) return;
    if (peekingImg && peekingImg !== targetImg) {
      restorePeek();
    }
    const rec = clearStaleImageRecordIfSwapped(targetImg);
    const peekSrc = rec?.realOrigSrc || rec?.origSrc;
    if (rec?.active && peekSrc) {
      e.preventDefault();
      peekingImg = targetImg;
      for (const { el: srcEl, srcset } of rec.pictureSources) {
        if (srcEl.isConnected) {
          srcEl.setAttribute("srcset", srcset);
        }
      }
      targetImg.src = peekSrc;
      if (rec.pairedBgEl?.isConnected) {
        rec.pairedBgEl.style.backgroundImage = rec.origBgImage;
      }
      showPeekBadge();
    }
  };

  const onKeyUp = (e: KeyboardEvent): void => {
    if (e.key === "Alt") {
      if (peekingImg) {
        e.preventDefault();
      }
      restorePeek();
    }
  };

  const onVisibilityChange = (): void => {
    if (document.hidden) restorePeek();
  };

  // Touch double-tap on translated manga images toggles original / translated view (mobile Alt-peek equivalent)
  let lastTouchTap: { time: number; x: number; y: number; img: HTMLImageElement } | null = null;
  let touchStartPos: { id: number; x: number; y: number } | null = null;

  const findTranslatedMangaImgAt = (
    x: number,
    y: number,
    event?: Event,
  ): HTMLImageElement | null => {
    const path =
      typeof event?.composedPath === "function" ? event.composedPath() : [];
    for (const node of path) {
      if (node instanceof HTMLImageElement && imageRecords.has(node)) {
        return node;
      }
    }
    const clShadow = getHelper()?.getComicLoomsShadowRoot?.();
    const clStack = clShadow?.elementsFromPoint?.(x, y) ?? [];
    const stack = clStack.length
      ? [...clStack, ...(document.elementsFromPoint?.(x, y) ?? [])]
      : (document.elementsFromPoint?.(x, y) ?? []);
    for (const el of stack) {
      if (el instanceof HTMLImageElement && imageRecords.has(el)) {
        return el;
      }
    }
    return null;
  };

  const onTouchPointerDown = (e: PointerEvent): void => {
    if (e.pointerType !== "touch" || !e.isPrimary) return;
    touchStartPos = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };

  const onTouchPointerUp = (e: PointerEvent): void => {
    if (pickerActive || e.pointerType !== "touch" || !e.isPrimary) return;
    const start = touchStartPos;
    touchStartPos = null;
    if (!start || start.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 16) return;

    const img = findTranslatedMangaImgAt(e.clientX, e.clientY, e);
    if (!img) {
      lastTouchTap = null;
      return;
    }
    const now = Date.now();
    if (
      lastTouchTap &&
      lastTouchTap.img === img &&
      now - lastTouchTap.time <= 320 &&
      Math.hypot(e.clientX - lastTouchTap.x, e.clientY - lastTouchTap.y) <= 28
    ) {
      lastTouchTap = null;
      const rec = clearStaleImageRecordIfSwapped(img);
      if (!rec) return;
      if (rec.active) {
        restoreOriginalImage(img);
        if (!rec.upscaledOnly) {
          removeExportableTranslation(img);
        }
        updateButtonUi();
      } else if (rec.translatedUrl) {
        applyTranslatedImage(
          img,
          rec.translatedUrl,
          rec.realOrigSrc,
          rec.cacheGen,
          Boolean(rec.wordless),
          rec.upscaledOnly
            ? { upscaledOnly: true, upscaledModel: rec.upscaledModel }
            : undefined,
        );
        if (!rec.upscaledOnly) {
          recordExportableTranslation(
            img,
            rec.translatedUrl,
            rec.realOrigSrc,
            rec.wordless ? { wordless: true } : undefined,
          );
        }
        updateButtonUi();
      }
      return;
    }
    lastTouchTap = { time: now, x: e.clientX, y: e.clientY, img };
  };

  // Re-seed exportable translations if initManga remounted after a live config refresh while images stayed translated
  if (window === window.top) {
    const clShadow = getHelper()?.getComicLoomsShadowRoot?.() ?? null;
    const persisted = persistedComicLoomsExports.get(getPageExportKey());
    if (persisted) {
      if (
        persisted.cacheGen === cacheGeneration &&
        clShadow &&
        persisted.shadowRoot === clShadow &&
        clShadow.host?.isConnected
      ) {
        for (const rec of persisted.records.values()) {
          if (
            sessionTranslatedExports.size >= SESSION_EXPORT_MAX_PAGES ||
            (sessionTranslatedExports.size > 0 &&
              sessionExportChars + rec.dataUrl.length > SESSION_EXPORT_MAX_CHARS)
          ) {
            break;
          }
          sessionTranslatedExports.set(rec.key, {
            key: rec.key,
            sortKey: rec.sortKey,
            isComicLooms: true,
            dataUrl: rec.dataUrl,
            img: null,
            cacheGen: persisted.cacheGen,
            clShadow: persisted.shadowRoot,
            clPageKey: getPageExportKey(),
            ...(rec.wordless ? { wordless: true } : {}),
          });
          sessionExportChars += rec.dataUrl.length;
        }
        if (sessionTranslatedExports.size > 0) {
          syncExportState();
        }
      } else if (
        persisted.cacheGen !== cacheGeneration ||
        !persisted.shadowRoot.host?.isConnected
      ) {
        persistedComicLoomsExports.delete(getPageExportKey());
      }
    }

    const existingTranslatedImgs = [
      ...(getHelper()?.getComicLoomsBigImages?.() ?? []),
      ...Array.from(
        document.querySelectorAll<HTMLImageElement>(
          'img[data-byok-translated="1"]',
        ),
      ),
    ];
    for (const img of existingTranslatedImgs) {
      const rec = imageRecords.get(img);
      if (rec?.active && rec.translatedUrl && !rec.upscaledOnly) {
        recordExportableTranslation(
          img,
          rec.translatedUrl,
          rec.realOrigSrc,
          {
            ...(rec.wordless ? { wordless: true } : {}),
            cacheGen: rec.cacheGen,
          },
        );
      }
    }
  }

  document.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("pointerdown", onTouchPointerDown, { passive: true });
  document.addEventListener("pointerup", onTouchPointerUp, { passive: true });
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("keyup", onKeyUp, true);
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("blur", restorePeek);
  window.addEventListener("imt:spa-url-changed", handleSpaUrlChanged);

  const dispose: MangaDisposer = () => {
    disposed = true;
    stopImagePicker();
    restorePeek();
    clearAutoFollowTimers();
    clearUpscaleAutoFollowTimers();
    stopStandaloneUpscale(false, false);
    const clShadow = getHelper()?.getComicLoomsShadowRoot?.() ?? null;
    if (window === window.top && clShadow && clShadow.host?.isConnected) {
      const savedCl = new Map<string, PersistedComicLoomsExportEntry>();
      for (const rec of sessionTranslatedExports.values()) {
        if (rec.isComicLooms && rec.cacheGen === cacheGeneration) {
          savedCl.set(rec.key, {
            key: rec.key,
            sortKey: rec.sortKey,
            isComicLooms: true,
            dataUrl: rec.dataUrl,
            ...(rec.wordless ? { wordless: true } : {}),
          });
        }
      }
      if (savedCl.size > 0) {
        persistedComicLoomsExports.set(getPageExportKey(), {
          shadowRoot: clShadow,
          cacheGen: cacheGeneration,
          records: savedCl,
        });
      } else {
        persistedComicLoomsExports.delete(getPageExportKey());
      }
    }
    stopChapterTranslation(false, false);
    clearAllExportableTranslations(false);
    if (autoCheckTimer !== null) window.clearTimeout(autoCheckTimer);
    domObserver?.disconnect();
    dockedSlot?.unmount();
    dockedSlot = null;
    unmountStandaloneButton();
    buttonMounted = false;
    try {
      chrome.runtime?.onMessage?.removeListener(onRuntimeMessage);
    } catch {
      // ignore
    }
    document.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("pointerdown", onTouchPointerDown);
    document.removeEventListener("pointerup", onTouchPointerUp);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("keyup", onKeyUp, true);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("load", onWindowLoad);
    window.removeEventListener("blur", restorePeek);
    window.removeEventListener("imt:spa-url-changed", handleSpaUrlChanged);
    window.removeEventListener("byok:translate-manga", onFloatBallManga);
    window.removeEventListener(FLOAT_BALL_PICK_IMAGE_EVENT, onFloatBallPickImage);
    window.removeEventListener(
      FLOAT_BALL_EXPORT_MANGA_EVENT,
      onFloatBallExportManga,
    );
    window.removeEventListener(
      FLOAT_BALL_UPSCALE_SELECT_EVENT,
      onFloatBallUpscaleSelect,
    );
    window.removeEventListener(FLOAT_DOCK_READY_EVENT, onFloatDockReady);
  };
  dispose.refresh = () => {
    pruneDisconnectedDockSlot();
    syncRenderConfigChange();
    const hrefChanged = window.location.href !== lastRefreshedHref;
    const pathChanged = window.location.pathname !== lastRefreshedPathname;
    if (hrefChanged) {
      lastRefreshedHref = window.location.href;
    }
    if (pathChanged) {
      lastRefreshedPathname = window.location.pathname;
      if (!chapterActive && !upscaleChapterActive) {
        clearAllExportableTranslations(false);
      } else {
        // Purge Comic Looms exports from any previous gallery path/shadowRoot while preserving same-series chapters
        const curKey = getPageExportKey();
        const curShadow = getHelper()?.getComicLoomsShadowRoot?.() ?? null;
        let removedAny = false;
        for (const [k, rec] of Array.from(sessionTranslatedExports.entries())) {
          if (
            rec.isComicLooms &&
            ((rec.clPageKey && rec.clPageKey !== curKey) ||
              (rec.clShadow && rec.clShadow !== curShadow))
          ) {
            sessionExportChars = Math.max(
              0,
              sessionExportChars - rec.dataUrl.length,
            );
            sessionTranslatedExports.delete(k);
            removedAny = true;
          }
        }
        if (removedAny) syncExportState();
      }
    }
    const decision = getSiteDecision();
    if (decision.excluded) {
      if (chapterActive) stopChapterTranslation(true, true);
      if (upscaleChapterActive) stopStandaloneUpscale(true, true);
      dockedSlot?.unmount();
      dockedSlot = null;
      unmountStandaloneButton();
      buttonEl = null;
      buttonMounted = false;
      emitUpscaleUiState();
      return;
    }
    const shouldMountButton = Boolean(
      window === window.top &&
        (decision.matched ||
          Boolean(getHelper()?.isAutoDetectedMangaPage?.()) ||
          chapterActive ||
          upscaleChapterActive),
    );
    if (ctx.config.floatBall?.enabled === false) {
      dockedSlot?.unmount();
      dockedSlot = null;
      unmountStandaloneButton();
      buttonEl = null;
      buttonMounted = false;
    } else if (hrefChanged && buttonMounted && !shouldMountButton) {
      dockedSlot?.unmount();
      dockedSlot = null;
      unmountStandaloneButton();
      buttonEl = null;
      buttonMounted = false;
    } else if (!buttonMounted && shouldMountButton) {
      mountMangaButton();
    }
    if (hrefChanged) {
      handleSpaUrlChanged();
    }
    emitUpscaleUiState();
  };
  return dispose;
}
