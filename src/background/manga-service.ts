/**
 * Background orchestrator for BYOK Manga Visual Translation:
 * - Single-instance MV3 Offscreen Document lifecycle guard
 * - Big-3 Vision API endpoint resolver (OpenAI Compatible / Claude / Gemini)
 * - Anti-hotlink image fetcher with dynamic 403/401 session DNR Referer self-healing (IDs 9501..9530)
 * - 30-min / full manga cache purge (IndexedDB + chapterMemories + open-tab broadcast)
 * - Sanitized BYOK Debug Log Center + optional Native Host file sink
 * - Right-click context menu ("翻译图片 / 还原图片")
 */

import browser from "webextension-polyfill";

import { loadConfig } from "../shared/config";
import { purgeDetectionCache } from "../manga/detection-cache";
import { sendTabMessageWithRecover } from "../shared/tab-messaging";
import type { Config, MangaUpscaleModel, ServiceConfig } from "../shared/types";
import {
  appendByokLog,
  clearByokLogs,
  getByokLogs,
  probeByokFileSink,
  setByokFileSink,
} from "../shared/byok-debug";
import { getPreset } from "./services/presets";
import { i18nText } from "./context-menus";
import { recordLocalCacheHit, recordUsage } from "./usage-stats";

const OFFSCREEN_PATH = "src/offscreen/offscreen.html";
const MANGA_CONTEXT_MENU_ID = "byok-translate-image";
const MANGA_FORCE_RETRANSLATE_CONTEXT_MENU_ID =
  "byok_force_retranslate_manga_image";
const DYNAMIC_DNR_MIN = 9501;
const DYNAMIC_DNR_MAX = 9530;
const BG_MANGA_CACHE_TTL_MS = 30 * 60 * 1000;
const BG_MANGA_CACHE_MAX_ENTRIES = 32;
const BG_MANGA_CACHE_MAX_CHARS = 48 * 1024 * 1024;
const BG_UPSCALE_BASE_CACHE_TTL_MS = 30 * 60 * 1000;
const BG_UPSCALE_BASE_CACHE_MAX_ENTRIES = 32;
const BG_UPSCALE_BASE_CACHE_MAX_CHARS = 48 * 1024 * 1024;
const WEB_UPSCALE_MAX_WIDTH = 1920;
const OFFSCREEN_IDLE_CLOSE_MS = 3 * 60 * 1000;
const IMAGE_FETCH_TIMEOUT_MS = 25_000;
let nextDynamicDnrId = DYNAMIC_DNR_MIN;
const dynamicDnrHostMap = new Map<string, number>();
const dynamicDnrIdToHost = new Map<number, string>();

interface BgMangaTranslateResult {
  ok?: boolean;
  incomplete?: boolean;
  dataUrl?: string;
  sameLanguage?: boolean;
  error?: string;
  translatedCount?: number;
  editableBoxes?: Array<Record<string, unknown>>;
  upscaled?: boolean;
  upscaleModelUsed?: string;
  upscaleBackend?: string;
  upscaleDowngradedFrom?: string;
  upscaledBaseDataUrl?: string;
  usage?: {
    requests?: number;
    inputTokens?: number;
    cachedTokens?: number;
    outputTokens?: number;
  };
  fromCache?: boolean;
}

function normalizeUpscaleModel(
  value: unknown,
  fallback: MangaUpscaleModel = "off",
): MangaUpscaleModel {
  if (
    value === "off" ||
    value === "artcnn-c4f32" ||
    value === "waifu2x-upconv7" ||
    value === "span-ludvae"
  ) {
    return value;
  }
  return fallback;
}

interface BgMangaCacheEntry {
  result: BgMangaTranslateResult;
  ts: number;
  size: number;
}

interface BgUpscaledBaseEntry {
  dataUrl: string;
  effectiveModel?: string;
  backend?: string;
  downgradedFrom?: string;
  ts: number;
  size: number;
}

interface BgUpscaleResult {
  ok?: boolean;
  dataUrl?: string;
  upscaled?: boolean;
  scale?: number;
  effectiveModel?: string;
  backend?: string;
  downgradedFrom?: string;
  skippedReason?: string;
  elapsedMs?: number;
  fromCache?: boolean;
  error?: string;
}

let bgMangaCacheGen = 0;
let bgMangaCacheTotalChars = 0;
const bgMangaResultCache = new Map<string, BgMangaCacheEntry>();
const bgMangaInFlight = new Map<string, Promise<BgMangaTranslateResult>>();
let bgUpscaledBaseCacheTotalChars = 0;
const bgUpscaledBaseCache = new Map<string, BgUpscaledBaseEntry>();
const bgUpscaleInFlight = new Map<string, Promise<BgUpscaleResult>>();

function isActiveUpscaleModel(
  value: unknown,
): value is "artcnn-c4f32" | "waifu2x-upconv7" | "span-ludvae" {
  return (
    value === "artcnn-c4f32" ||
    value === "waifu2x-upconv7" ||
    value === "span-ludvae"
  );
}

function isValidHttpImageUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function buildBgUpscaledBaseCacheKey(
  imageUrl: string,
  upscaleModel: MangaUpscaleModel,
): string {
  const normalizedUrl = imageUrl.trim();
  if (!isValidHttpImageUrl(normalizedUrl) || !isActiveUpscaleModel(upscaleModel)) {
    return "";
  }
  return JSON.stringify([normalizedUrl, upscaleModel]);
}

function getBgUpscaledBase(key: string): {
  dataUrl: string;
  effectiveModel?: string;
  backend?: string;
  downgradedFrom?: string;
} | null {
  if (!key) return null;
  const entry = bgUpscaledBaseCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > BG_UPSCALE_BASE_CACHE_TTL_MS) {
    bgUpscaledBaseCache.delete(key);
    bgUpscaledBaseCacheTotalChars = Math.max(
      0,
      bgUpscaledBaseCacheTotalChars - entry.size,
    );
    return null;
  }
  // Refresh LRU recency
  bgUpscaledBaseCache.delete(key);
  bgUpscaledBaseCache.set(key, entry);
  return {
    dataUrl: entry.dataUrl,
    effectiveModel: entry.effectiveModel,
    backend: entry.backend,
    downgradedFrom: entry.downgradedFrom,
  };
}

function setBgUpscaledBase(
  key: string,
  entry: {
    dataUrl: string;
    effectiveModel?: string;
    backend?: string;
    downgradedFrom?: string;
  },
  gen: number,
): void {
  if (!key || gen !== bgMangaCacheGen || !entry.dataUrl) return;
  const size = entry.dataUrl.length;
  if (size > BG_UPSCALE_BASE_CACHE_MAX_CHARS) return;
  const prev = bgUpscaledBaseCache.get(key);
  if (prev) {
    bgUpscaledBaseCache.delete(key);
    bgUpscaledBaseCacheTotalChars = Math.max(
      0,
      bgUpscaledBaseCacheTotalChars - prev.size,
    );
  }
  bgUpscaledBaseCache.set(key, {
    ...entry,
    ts: Date.now(),
    size,
  });
  bgUpscaledBaseCacheTotalChars += size;
  while (
    bgUpscaledBaseCache.size > BG_UPSCALE_BASE_CACHE_MAX_ENTRIES ||
    bgUpscaledBaseCacheTotalChars > BG_UPSCALE_BASE_CACHE_MAX_CHARS
  ) {
    const oldestKey = bgUpscaledBaseCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = bgUpscaledBaseCache.get(oldestKey);
    bgUpscaledBaseCache.delete(oldestKey);
    if (oldest) {
      bgUpscaledBaseCacheTotalChars = Math.max(
        0,
        bgUpscaledBaseCacheTotalChars - oldest.size,
      );
    }
  }
}

function buildBgMangaCacheKey(
  imageUrl: string,
  visionCfg: ResolvedVisionConfig,
  renderOpts: {
    dir: string;
    fontFamily: string;
    customFont: string;
    fontScale: number;
    upscaleModel: MangaUpscaleModel;
  },
): string {
  const normalizedUrl = imageUrl.trim();
  if (!/^https?:\/\//i.test(normalizedUrl)) return "";
  return JSON.stringify([
    normalizedUrl,
    visionCfg.serviceId,
    visionCfg.providerKind,
    visionCfg.apiUrl,
    visionCfg.model,
    visionCfg.targetLang,
    visionCfg.reasoningEffort,
    visionCfg.mangaGlossary,
    renderOpts.dir,
    renderOpts.fontFamily,
    renderOpts.customFont,
    renderOpts.fontScale,
    renderOpts.upscaleModel,
  ]);
}

function getBgMangaCachedResult(key: string): BgMangaTranslateResult | null {
  if (!key) return null;
  const entry = bgMangaResultCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > BG_MANGA_CACHE_TTL_MS) {
    bgMangaResultCache.delete(key);
    bgMangaCacheTotalChars = Math.max(0, bgMangaCacheTotalChars - entry.size);
    return null;
  }
  // Refresh LRU recency
  bgMangaResultCache.delete(key);
  bgMangaResultCache.set(key, entry);
  return entry.result;
}

function setBgMangaCachedResult(
  key: string,
  result: BgMangaTranslateResult,
  gen: number,
): void {
  if (!key || gen !== bgMangaCacheGen) return;
  if (
    !result.ok ||
    result.incomplete ||
    result.sameLanguage ||
    !result.dataUrl ||
    !(
      (result.translatedCount && result.translatedCount > 0) ||
      Boolean(result.upscaled)
    )
  ) {
    return;
  }
  const size = result.dataUrl.length + (result.upscaledBaseDataUrl?.length ?? 0);
  if (size > BG_MANGA_CACHE_MAX_CHARS) return;
  const prev = bgMangaResultCache.get(key);
  if (prev) {
    bgMangaResultCache.delete(key);
    bgMangaCacheTotalChars = Math.max(0, bgMangaCacheTotalChars - prev.size);
  }
  bgMangaResultCache.set(key, { result, ts: Date.now(), size });
  bgMangaCacheTotalChars += size;
  while (
    bgMangaResultCache.size > BG_MANGA_CACHE_MAX_ENTRIES ||
    bgMangaCacheTotalChars > BG_MANGA_CACHE_MAX_CHARS
  ) {
    const oldestKey = bgMangaResultCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = bgMangaResultCache.get(oldestKey);
    bgMangaResultCache.delete(oldestKey);
    if (oldest) {
      bgMangaCacheTotalChars = Math.max(0, bgMangaCacheTotalChars - oldest.size);
    }
  }
}

export function purgeBgMangaMemoryCache(maxAgeMs = 0): void {
  bgMangaCacheGen += 1;
  bgMangaInFlight.clear();
  bgUpscaleInFlight.clear();
  if (!(maxAgeMs > 0)) {
    bgMangaResultCache.clear();
    bgMangaCacheTotalChars = 0;
    bgUpscaledBaseCache.clear();
    bgUpscaledBaseCacheTotalChars = 0;
    return;
  }
  const cutoff = Date.now() - maxAgeMs;
  for (const [k, entry] of bgMangaResultCache.entries()) {
    if (entry.ts >= cutoff) {
      bgMangaResultCache.delete(k);
      bgMangaCacheTotalChars = Math.max(0, bgMangaCacheTotalChars - entry.size);
    }
  }
  for (const [k, entry] of bgUpscaledBaseCache.entries()) {
    if (entry.ts >= cutoff) {
      bgUpscaledBaseCache.delete(k);
      bgUpscaledBaseCacheTotalChars = Math.max(
        0,
        bgUpscaledBaseCacheTotalChars - entry.size,
      );
    }
  }
}

export interface MangaCachePurgeResult {
  ok?: boolean;
  removed?: number;
  error?: string;
}

const MANGA_VISION_IDB_NAME = "imt_byok_vision_cache";
const MANGA_VISION_IDB_STORE = "pages";
const MANGA_PURGE_COALESCE_WINDOW_MS = 300;

interface InFlightExplicitMangaPurge {
  promise: Promise<MangaCachePurgeResult>;
  coalesced: boolean;
}

const inFlightExplicitMangaPurges = new Map<
  number,
  InFlightExplicitMangaPurge
>();
const recentExplicitMangaPurges = new Map<
  number,
  { completedAt: number; promise: Promise<MangaCachePurgeResult> }
>();

export function __resetMangaPurgeCoalesceForTest(): void {
  inFlightExplicitMangaPurges.clear();
  recentExplicitMangaPurges.clear();
}

function normalizePurgeMaxAgeMs(rawMaxAgeMs: unknown): number {
  return typeof rawMaxAgeMs === "number" && rawMaxAgeMs > 0 ? rawMaxAgeMs : 0;
}

async function purgeVisionIndexedDbFallback(maxAgeMs = 0): Promise<void> {
  if (typeof indexedDB === "undefined" || !indexedDB) return;
  await new Promise<void>((resolve) => {
    let db: IDBDatabase | null = null;
    const finish = () => {
      try {
        db?.close();
      } catch {
        // ignore
      }
      resolve();
    };
    try {
      const openReq = indexedDB.open(MANGA_VISION_IDB_NAME, 1);
      openReq.onupgradeneeded = () => {
        const upgDb = openReq.result;
        if (!upgDb.objectStoreNames.contains(MANGA_VISION_IDB_STORE)) {
          const store = upgDb.createObjectStore(MANGA_VISION_IDB_STORE, {
            keyPath: "key",
          });
          store.createIndex("ts", "ts", { unique: false });
        }
      };
      openReq.onerror = () => finish();
      openReq.onblocked = () => finish();
      openReq.onsuccess = () => {
        db = openReq.result;
        if (!db.objectStoreNames.contains(MANGA_VISION_IDB_STORE)) {
          finish();
          return;
        }
        try {
          const cutoff = maxAgeMs > 0 ? Date.now() - maxAgeMs : 0;
          const tx = db.transaction(MANGA_VISION_IDB_STORE, "readwrite");
          tx.oncomplete = () => finish();
          tx.onerror = () => finish();
          tx.onabort = () => finish();
          const store = tx.objectStore(MANGA_VISION_IDB_STORE);
          if (cutoff <= 0) {
            store.clear();
          } else {
            const curReq = store.openCursor();
            curReq.onsuccess = () => {
              const cursor = curReq.result;
              if (!cursor) return;
              const rec = cursor.value as { ts?: unknown } | undefined;
              if (rec && typeof rec.ts === "number" && rec.ts >= cutoff) {
                cursor.delete();
              }
              cursor.continue();
            };
          }
        } catch {
          finish();
        }
      };
    } catch {
      finish();
    }
  });
}

async function broadcastMangaCachePurgedToTabs(maxAgeMs: number): Promise<void> {
  const tabs = await browser.tabs.query({}).catch(() => []);
  for (const tab of tabs) {
    if (tab.id !== undefined) {
      void browser.tabs
        .sendMessage(tab.id, {
          type: "byok_manga_cache_purged",
          maxAgeMs,
        })
        .catch(() => undefined);
    }
  }
}

interface InProcessMangaRuntime {
  dispatchMangaRuntimeMessage(msg: unknown): Promise<unknown> | null;
  retireInProcessMangaRuntime(): Promise<void>;
}

let inProcessRuntimePromise: Promise<InProcessMangaRuntime> | null = null;
let inProcessRuntimeLoaderOverride: (() => Promise<InProcessMangaRuntime>) | null = null;

export function __setInProcessMangaRuntimeForTest(
  loader: (() => Promise<InProcessMangaRuntime>) | null,
): void {
  inProcessRuntimeLoaderOverride = loader;
  inProcessRuntimePromise = null;
}

function installInProcessLogSink(): void {
  (
    globalThis as unknown as {
      __byokDirectLogSink?: (level: string, tag: string, msg: string) => void;
    }
  ).__byokDirectLogSink = (level, tag, msg) => {
    const normalizedLevel =
      level === "warn" || level === "error" ? level : "info";
    void appendByokLog(normalizedLevel, String(tag || "manga"), String(msg || ""));
  };
}

function loadInProcessMangaRuntime(): Promise<InProcessMangaRuntime> {
  if (inProcessRuntimeLoaderOverride) {
    installInProcessLogSink();
    if (!inProcessRuntimePromise) {
      inProcessRuntimePromise = inProcessRuntimeLoaderOverride().catch((err) => {
        inProcessRuntimePromise = null;
        throw err;
      });
    }
    return inProcessRuntimePromise;
  }
  if (__TARGET_BROWSER__ === "firefox") {
    installInProcessLogSink();
    if (!inProcessRuntimePromise) {
      inProcessRuntimePromise = import("../offscreen/runtime").catch((err) => {
        inProcessRuntimePromise = null;
        throw err;
      });
    }
    return inProcessRuntimePromise;
  }
  return Promise.reject(
    new Error("In-process manga runtime is unavailable on this browser target"),
  );
}

function useInProcessMangaRuntime(): boolean {
  if (inProcessRuntimeLoaderOverride) return true;
  return __TARGET_BROWSER__ === "firefox";
}

let offscreenCreating: Promise<void> | null = null;
let offscreenClosing: Promise<void> | null = null;
let offscreenJustCreated = false;
let offscreenInFlightCount = 0;
let retireWhenIdle = false;
let latestCpuThreads: Config["manga"]["cpuThreads"] | undefined;
let offscreenIdleTimer: ReturnType<typeof setTimeout> | null = null;

export const OFFSCREEN_IDLE_ALARM_NAME = "byok:offscreen-idle-close";

interface OptionalAlarmsApi {
  create?: (name: string, alarmInfo: { delayInMinutes: number }) => unknown;
  clear?: (name: string) => unknown;
  onAlarm?: {
    addListener?: (callback: (alarm: { name?: string }) => void) => void;
  };
}

function getOptionalAlarmsApi(): OptionalAlarmsApi | undefined {
  const chromeAlarms = (
    globalThis as unknown as { chrome?: { alarms?: OptionalAlarmsApi } }
  ).chrome?.alarms;
  if (chromeAlarms) return chromeAlarms;
  return (
    browser as unknown as { alarms?: OptionalAlarmsApi } | undefined
  )?.alarms;
}

function clearOffscreenIdleTimer(): void {
  if (offscreenIdleTimer !== null) {
    clearTimeout(offscreenIdleTimer);
    offscreenIdleTimer = null;
  }
  try {
    const alarms = getOptionalAlarmsApi();
    if (typeof alarms?.clear === "function") {
      void Promise.resolve(alarms.clear(OFFSCREEN_IDLE_ALARM_NAME)).catch(
        () => undefined,
      );
    }
  } catch {
    // ignore in environments without alarms permission/mock
  }
}

// ORT creates a fixed worker pool. Never tear it down during a translation.
export function onMangaThreadsChanged(threads: Config["manga"]["cpuThreads"]): void {
  // Latch the new value even if an older request is still downloading its image.
  latestCpuThreads = threads;
  retireMangaRuntime();
}

function retireMangaRuntime(): void {
  clearOffscreenIdleTimer();
  retireWhenIdle = offscreenInFlightCount > 0 || Boolean(offscreenCreating);
  if (retireWhenIdle || offscreenClosing) return;
  if (useInProcessMangaRuntime()) {
    const runtimePromise = inProcessRuntimePromise;
    if (!runtimePromise) return;
    offscreenClosing = runtimePromise
      .then((runtime) => runtime.retireInProcessMangaRuntime())
      .catch(() => undefined)
      .finally(() => {
        offscreenClosing = null;
      });
    return;
  }
  if (__TARGET_BROWSER__ !== "firefox") {
    if (!chrome.offscreen?.closeDocument) return;
    offscreenClosing = chrome.offscreen.closeDocument()
      .catch(() => undefined)
      .finally(() => {
        offscreenClosing = null;
      });
  }
}

function scheduleOffscreenIdleClose(): void {
  clearOffscreenIdleTimer();
  if (retireWhenIdle) {
    retireMangaRuntime();
    return;
  }
  offscreenIdleTimer = setTimeout(retireMangaRuntime, OFFSCREEN_IDLE_CLOSE_MS);
  try {
    const alarms = getOptionalAlarmsApi();
    if (typeof alarms?.create === "function") {
      void Promise.resolve(
        alarms.create(OFFSCREEN_IDLE_ALARM_NAME, {
          delayInMinutes: OFFSCREEN_IDLE_CLOSE_MS / 60_000,
        }),
      ).catch(() => undefined);
    }
  } catch {
    // ignore in environments without alarms permission/mock
  }
}

export async function ensureOffscreenDocument(): Promise<void> {
  clearOffscreenIdleTimer();
  if (offscreenClosing) {
    await offscreenClosing;
  }
  if (useInProcessMangaRuntime()) {
    await loadInProcessMangaRuntime();
    return;
  }
  if (__TARGET_BROWSER__ === "firefox") return;

  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_PATH);
  const runtimeAny = chrome.runtime as unknown as {
    getContexts?: (filter: {
      contextTypes?: string[];
      documentUrls?: string[];
    }) => Promise<unknown[]>;
  };

  if (typeof runtimeAny.getContexts === "function") {
    const existing = await runtimeAny.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [offscreenUrl],
    });
    if (existing.length > 0) return;
  }

  if (offscreenCreating) {
    await offscreenCreating;
    return;
  }

  offscreenCreating = (async () => {
    try {
      await chrome.offscreen.createDocument({
        url: OFFSCREEN_PATH,
        reasons: ["DOM_PARSER" as chrome.offscreen.Reason, "BLOBS" as chrome.offscreen.Reason],
        justification:
          "Run local RT-DETR manga text detection, Canvas rendering, and IndexedDB caching.",
      });
      offscreenJustCreated = true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.toLowerCase().includes("only a single offscreen")) {
        throw err;
      }
    }
  })().finally(() => {
    offscreenCreating = null;
  });

  await offscreenCreating;
}

const OFFSCREEN_TRANSIENT_ERR_RE =
  /receiving end does not exist|could not establish connection|message port closed/i;

async function sendOffscreenMessage<T>(
  payload: Record<string, unknown>,
): Promise<T | undefined> {
  offscreenInFlightCount++;
  clearOffscreenIdleTimer();
  try {
    if (useInProcessMangaRuntime()) {
      if (offscreenClosing) {
        await offscreenClosing;
      }
      const runtime = await loadInProcessMangaRuntime();
      const handled = runtime.dispatchMangaRuntimeMessage(payload);
      if (!handled) return undefined;
      return (await handled) as T | undefined;
    }

    await ensureOffscreenDocument();
    const maxAttempts = offscreenJustCreated ? 3 : 2;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const res = (await chrome.runtime.sendMessage(payload)) as T | undefined;
        if (res === undefined && attempt + 1 < maxAttempts) {
          await new Promise((r) => setTimeout(r, 120 * (attempt + 1)));
          await ensureOffscreenDocument();
          continue;
        }
        offscreenJustCreated = false;
        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (attempt + 1 < maxAttempts && OFFSCREEN_TRANSIENT_ERR_RE.test(msg)) {
          await new Promise((r) => setTimeout(r, 120 * (attempt + 1)));
          await ensureOffscreenDocument();
          continue;
        }
        throw err;
      }
    }
    return undefined;
  } finally {
    offscreenInFlightCount = Math.max(0, offscreenInFlightCount - 1);
    if (offscreenInFlightCount === 0) {
      scheduleOffscreenIdleClose();
    }
  }
}

async function detectStandalonePurgeTarget(): Promise<
  "in-process" | "active-offscreen" | "inactive-offscreen" | "stub-runtime"
> {
  if (useInProcessMangaRuntime()) {
    return "in-process";
  }
  if (__TARGET_BROWSER__ === "firefox") {
    return "inactive-offscreen";
  }

  const chromeAny = (
    globalThis as unknown as {
      chrome?: {
        offscreen?: { createDocument?: unknown };
        runtime?: {
          getURL?: (path: string) => string;
          getContexts?: (filter: {
            contextTypes?: string[];
            documentUrls?: string[];
          }) => Promise<unknown[]>;
        };
      };
    }
  ).chrome;

  if (typeof chromeAny?.offscreen?.createDocument !== "function") {
    return "stub-runtime";
  }
  if (offscreenCreating) {
    return "active-offscreen";
  }
  if (typeof chromeAny.runtime?.getContexts === "function") {
    try {
      const offscreenUrl =
        typeof chromeAny.runtime.getURL === "function"
          ? chromeAny.runtime.getURL(OFFSCREEN_PATH)
          : OFFSCREEN_PATH;
      const existing = await chromeAny.runtime.getContexts({
        contextTypes: ["OFFSCREEN_DOCUMENT"],
        documentUrls: [offscreenUrl],
      });
      return existing.length > 0 ? "active-offscreen" : "inactive-offscreen";
    } catch {
      return "inactive-offscreen";
    }
  }
  return "inactive-offscreen";
}

function runExplicitMangaCachePurge(
  rawMaxAgeMs: unknown,
): Promise<MangaCachePurgeResult> {
  const maxAgeMs = normalizePurgeMaxAgeMs(rawMaxAgeMs);
  const existing = inFlightExplicitMangaPurges.get(maxAgeMs);
  if (existing) {
    return existing.promise;
  }

  purgeBgMangaMemoryCache(maxAgeMs);
  const record: InFlightExplicitMangaPurge = {
    coalesced: false,
    promise: Promise.resolve({ ok: false }),
  };

  const task = (async (): Promise<MangaCachePurgeResult> => {
    try {
      const [res] = await Promise.all([
        sendOffscreenMessage<MangaCachePurgeResult>({
          type: "byok_offscreen_purge_manga_cache",
          maxAgeMs,
        }).catch(
          (err: unknown): MangaCachePurgeResult => ({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          }),
        ),
        purgeDetectionCache(maxAgeMs).catch(() => undefined),
      ]);

      await broadcastMangaCachePurgedToTabs(maxAgeMs);

      if (res?.ok !== true) {
        return {
          ok: false,
          error:
            res?.error || "Offscreen failed to confirm manga cache purge",
        };
      }
      void appendByokLog(
        "info",
        "manga:cache",
        `purged maxAgeMs=${maxAgeMs} removed=${res.removed ?? 0}`,
      );
      return res;
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  })().finally(() => {
    if (inFlightExplicitMangaPurges.get(maxAgeMs) === record) {
      inFlightExplicitMangaPurges.delete(maxAgeMs);
      if (!record.coalesced) {
        recentExplicitMangaPurges.set(maxAgeMs, {
          completedAt: Date.now(),
          promise: record.promise,
        });
      }
    }
  });

  record.promise = task;
  inFlightExplicitMangaPurges.set(maxAgeMs, record);
  return task;
}

/**
 * Sync manga caches when global `clearCache` is invoked:
 * - Yields one macrotask so a companion `byok_purge_manga_cache` dispatched in `Promise.all`
 *   registers first; coalesces onto that shared promise so `removed` count is preserved
 *   and tab broadcasts are never duplicated.
 * - When running standalone, never cold-spawns an MV3 Offscreen Document if none is open;
 *   if an Offscreen Document (or in-process runtime) is already active, routes through
 *   `sendOffscreenMessage` so `offscreenInFlightCount` and idle close timers stay balanced.
 */
export async function coalesceOrRunMangaCachePurge(
  rawMaxAgeMs: unknown = 0,
): Promise<void> {
  const maxAgeMs = normalizePurgeMaxAgeMs(rawMaxAgeMs);

  const immediateInFlight = inFlightExplicitMangaPurges.get(maxAgeMs);
  if (immediateInFlight) {
    immediateInFlight.coalesced = true;
    const res = await immediateInFlight.promise.catch(() => undefined);
    if (res?.ok !== true) {
      await purgeVisionIndexedDbFallback(maxAgeMs);
    }
    return;
  }

  // Yield one macrotask so any companion `byok_purge_manga_cache` from Promise.all registers first.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));

  const postYieldInFlight = inFlightExplicitMangaPurges.get(maxAgeMs);
  if (postYieldInFlight) {
    postYieldInFlight.coalesced = true;
    const res = await postYieldInFlight.promise.catch(() => undefined);
    if (res?.ok !== true) {
      await purgeVisionIndexedDbFallback(maxAgeMs);
    }
    return;
  }

  const recent = recentExplicitMangaPurges.get(maxAgeMs);
  if (
    recent &&
    Date.now() - recent.completedAt <= MANGA_PURGE_COALESCE_WINDOW_MS
  ) {
    recentExplicitMangaPurges.delete(maxAgeMs);
    const res = await recent.promise.catch(() => undefined);
    if (res?.ok !== true) {
      await purgeVisionIndexedDbFallback(maxAgeMs);
    }
    return;
  }

  purgeBgMangaMemoryCache(maxAgeMs);

  const purgePersistentAndRuntime = async (): Promise<void> => {
    let runtimePurged = false;
    try {
      const target = await detectStandalonePurgeTarget();
      if (target === "in-process" || target === "active-offscreen") {
        const res = await sendOffscreenMessage<MangaCachePurgeResult>({
          type: "byok_offscreen_purge_manga_cache",
          maxAgeMs,
        });
        runtimePurged = res?.ok === true;
      } else if (target === "stub-runtime") {
        const chromeSend = (
          globalThis as unknown as {
            chrome?: {
              runtime?: { sendMessage?: (msg: unknown) => Promise<unknown> };
            };
          }
        ).chrome?.runtime?.sendMessage;
        const sendFn =
          typeof chromeSend === "function"
            ? chromeSend
            : typeof browser?.runtime?.sendMessage === "function"
              ? browser.runtime.sendMessage.bind(browser.runtime)
              : undefined;
        if (sendFn) {
          const res = (await sendFn({
            type: "byok_offscreen_purge_manga_cache",
            maxAgeMs,
          })) as MangaCachePurgeResult | undefined;
          runtimePurged = res?.ok === true;
        }
      }
    } catch {
      // Offscreen or test stub runtime may be unavailable; fall back to direct IDB clear.
    }

    if (!runtimePurged) {
      await purgeVisionIndexedDbFallback(maxAgeMs);
    }
  };

  await Promise.allSettled([
    purgeDetectionCache(maxAgeMs),
    purgePersistentAndRuntime(),
    broadcastMangaCachePurgedToTabs(maxAgeMs),
  ]);
}

export interface ResolvedVisionConfig {
  serviceId?: string;
  providerKind: "openai-compatible" | "openai-responses" | "claude" | "gemini";
  apiUrl: string;
  key: string;
  model: string;
  targetLang: string;
  reasoningEffort: string;
  mangaGlossary: string;
}

function joinOpenAiEndpoint(baseUrl: string, apiPath?: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  if (/\/chat\/completions$/i.test(base)) return base;
  const path = (apiPath || "/chat/completions").trim();
  const norm = path.startsWith("/") ? path : `/${path}`;
  if (base.endsWith(norm)) return base;
  return `${base}${norm}`;
}

function joinOpenAiResponsesEndpoint(baseUrl: string, apiPath?: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  if (/\/responses$/i.test(base)) return base;
  const path = (apiPath || "/responses").trim();
  const norm = path.startsWith("/") ? path : `/${path}`;
  if (base.endsWith(norm)) return base;
  return `${base}${norm}`;
}

function joinClaudeEndpoint(baseUrl?: string): string {
  const base = (baseUrl || "https://api.anthropic.com/v1").trim().replace(/\/+$/, "");
  if (/\/messages$/i.test(base)) return base;
  return `${base}/messages`;
}

function joinGeminiEndpoint(baseUrl: string | undefined, model: string): string {
  const base = (
    baseUrl || "https://generativelanguage.googleapis.com/v1beta/models"
  )
    .trim()
    .replace(/\/+$/, "");
  if (base.includes(":generateContent")) return base;
  const encodedModel = encodeURIComponent(model);
  if (/\/models$/i.test(base)) {
    return `${base}/${encodedModel}:generateContent`;
  }
  return `${base}/models/${encodedModel}:generateContent`;
}

function isAiVisionCandidate(id: string, svc: ServiceConfig): boolean {
  const kind = svc.kind || id;
  if (
    kind === "claude" ||
    kind === "gemini" ||
    kind === "openai-compatible" ||
    kind === "openai-responses"
  ) {
    return true;
  }
  return Boolean(getPreset(id) ?? getPreset(kind));
}

export function resolveVisionConfig(config: Config): ResolvedVisionConfig | null {
  const preferredOrder = [
    config.manga.visionService,
    config.service,
    "openai-compatible",
    "openai-responses",
    "gemini",
    "claude",
  ].filter(Boolean);

  let chosenId = "";
  let chosenSvc: ServiceConfig | undefined;

  for (const id of preferredOrder) {
    const svc = config.services[id];
    if (!svc || !isAiVisionCandidate(id, svc)) continue;
    const isOllama = id === "ollama" || String(svc.kind || "") === "ollama";
    const explicitlyChosen =
      id === config.manga.visionService || id === config.service;
    if (svc.apiKey?.trim() || (isOllama && (explicitlyChosen || svc.enabled))) {
      chosenId = id;
      chosenSvc = svc;
      break;
    }
  }

  if (!chosenSvc) {
    // Fallback: scan all services for any AI provider with an API key
    for (const [id, svc] of Object.entries(config.services)) {
      if (isAiVisionCandidate(id, svc) && svc.apiKey?.trim()) {
        chosenId = id;
        chosenSvc = svc;
        break;
      }
    }
  }

  if (!chosenSvc) {
    // Final fallback: enabled keyless local Ollama
    const ollamaSvc = config.services.ollama;
    if (ollamaSvc && ollamaSvc.enabled === true) {
      chosenId = "ollama";
      chosenSvc = ollamaSvc;
    }
  }

  if (!chosenSvc) return null;

  const kind = chosenSvc.kind || chosenId;
  const targetLang = config.targetLanguage || "zh-CN";
  const effort = chosenSvc.reasoningEffort || "medium";
  const mangaGlossary = config.manga.glossary || "";

  if (kind === "claude") {
    const model = chosenSvc.model?.trim() || "claude-sonnet-4-20250514";
    return {
      serviceId: chosenId,
      providerKind: "claude",
      apiUrl: joinClaudeEndpoint(chosenSvc.baseUrl),
      key: chosenSvc.apiKey?.trim() || "",
      model,
      targetLang,
      reasoningEffort: effort,
      mangaGlossary,
    };
  }

  if (kind === "gemini") {
    const model = chosenSvc.model?.trim() || "gemini-2.5-flash";
    return {
      serviceId: chosenId,
      providerKind: "gemini",
      apiUrl: joinGeminiEndpoint(chosenSvc.baseUrl, model),
      key: chosenSvc.apiKey?.trim() || "",
      model,
      targetLang,
      reasoningEffort: effort,
      mangaGlossary,
    };
  }

  if (kind === "openai-responses") {
    const baseUrl =
      chosenSvc.baseUrl?.trim() || "https://api.openai.com/v1";
    const model = chosenSvc.model?.trim() || "gpt-5-mini";
    return {
      serviceId: chosenId,
      providerKind: "openai-responses",
      apiUrl: joinOpenAiResponsesEndpoint(baseUrl, chosenSvc.apiPath),
      key: chosenSvc.apiKey?.trim() || "",
      model,
      targetLang,
      reasoningEffort: effort,
      mangaGlossary,
    };
  }

  const preset = getPreset(chosenId) ?? getPreset(kind);
  const baseUrl =
    chosenSvc.baseUrl?.trim() ||
    preset?.baseUrl ||
    "https://api.openai.com/v1";
  const model =
    chosenSvc.model?.trim() ||
    preset?.defaultModel ||
    "gpt-4o-mini";

  return {
    serviceId: chosenId,
    providerKind: "openai-compatible",
    apiUrl: joinOpenAiEndpoint(baseUrl, chosenSvc.apiPath),
    key: chosenSvc.apiKey?.trim() || "",
    model,
    targetLang,
    reasoningEffort: effort,
    mangaGlossary,
  };
}

/**
 * Dynamically install a rolling session DNR Referer rule (9501..9530) when an image CDN
 * rejects extension background fetch with 403/401 hotlink protection.
 */
async function installDynamicRefererRule(
  imageUrl: string,
  pageReferer: string,
): Promise<boolean> {
  if (!chrome.declarativeNetRequest?.updateSessionRules) return false;
  try {
    const parsedImg = new URL(imageUrl);
    if (parsedImg.protocol !== "http:" && parsedImg.protocol !== "https:") {
      return false;
    }
    const imgHost = parsedImg.hostname;
    const refUrl = new URL(pageReferer);
    if (!imgHost || (refUrl.protocol !== "http:" && refUrl.protocol !== "https:")) {
      return false;
    }
    const cleanReferer = `${refUrl.origin}/`;
    let ruleId = dynamicDnrHostMap.get(imgHost);
    if (!ruleId) {
      ruleId = nextDynamicDnrId++;
      if (nextDynamicDnrId > DYNAMIC_DNR_MAX) nextDynamicDnrId = DYNAMIC_DNR_MIN;
      const evictedHost = dynamicDnrIdToHost.get(ruleId);
      if (evictedHost && evictedHost !== imgHost) {
        dynamicDnrHostMap.delete(evictedHost);
      }
      dynamicDnrHostMap.set(imgHost, ruleId);
      dynamicDnrIdToHost.set(ruleId, imgHost);
    }
    let initiatorHost: string | undefined;
    try {
      const originUrl =
        chrome.runtime?.getURL?.("/") ?? browser.runtime?.getURL?.("/");
      if (originUrl && originUrl.startsWith("moz-extension://")) {
        initiatorHost = new URL(originUrl).hostname || undefined;
      }
    } catch {
      initiatorHost = undefined;
    }
    if (!initiatorHost) {
      initiatorHost = (chrome.runtime as unknown as { id?: string } | undefined)?.id;
    }
    if (!initiatorHost) {
      try {
        const originUrl =
          chrome.runtime?.getURL?.("/") ?? browser.runtime?.getURL?.("/");
        initiatorHost = originUrl ? new URL(originUrl).hostname || undefined : undefined;
      } catch {
        initiatorHost = undefined;
      }
    }
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [ruleId],
      addRules: [
        {
          id: ruleId,
          priority: 2,
          action: {
            type: "modifyHeaders",
            requestHeaders: [
              {
                header: "Referer",
                operation: "set",
                value: cleanReferer,
              },
            ],
          },
          condition: {
            urlFilter: `||${imgHost}/`,
            ...(initiatorHost ? { initiatorDomains: [initiatorHost] } : {}),
            resourceTypes: ["xmlhttprequest", "image", "other"],
          },
        },
      ],
    });
    return true;
  } catch {
    return false;
  }
}

function sniffImageMime(bytes: Uint8Array): string | null {
  if (bytes.length < 4) return null;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  // PNG: 89 50 4E 47
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  // GIF: GIF8
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return "image/gif";
  }
  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  // BMP: BM
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "image/bmp";
  }
  // AVIF / HEIF: ....ftyp
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    return "image/avif";
  }
  return null;
}

async function blobToDataUrl(blob: Blob, headerContentType = ""): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const rawCt = (headerContentType || blob.type || "")
    .split(";")[0]!
    .trim()
    .toLowerCase();
  const isGenericBinary =
    !rawCt ||
    rawCt === "application/octet-stream" ||
    rawCt === "binary/octet-stream";

  if (!isGenericBinary && !rawCt.startsWith("image/")) {
    throw new Error(`Non-image response (${rawCt})`);
  }

  let mime = rawCt.startsWith("image/") ? rawCt : "";
  if (isGenericBinary) {
    const sniffed = sniffImageMime(bytes);
    if (!sniffed) {
      throw new Error("Response is not a valid image");
    }
    mime = sniffed;
  }

  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

export async function fetchImageWithAntiHotlink(
  imageUrl: string,
  pageReferer?: string,
): Promise<string> {
  if (imageUrl.startsWith("data:image/")) return imageUrl;

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(imageUrl);
  } catch {
    throw new Error("Invalid image URL");
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error(`Unsupported image URL protocol: ${parsedUrl.protocol}`);
  }

  const fetchWithTimeout = async (
    cacheMode: RequestCache = "force-cache",
  ): Promise<{ resp: Response; clear: () => void }> => {
    const ctrl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        ctrl.abort();
      } catch {
        // ignore
      }
    }, IMAGE_FETCH_TIMEOUT_MS);
    const clear = () => clearTimeout(timer);
    try {
      const resp = await fetch(imageUrl, {
        credentials: "include",
        cache: cacheMode,
        signal: ctrl.signal,
      });
      return { resp, clear };
    } catch (err) {
      clear();
      if (timedOut) {
        throw new Error(`Image fetch timed out (${IMAGE_FETCH_TIMEOUT_MS / 1000}s)`);
      }
      throw err;
    }
  };

  let handle = await fetchWithTimeout("force-cache");
  try {
    if ((handle.resp.status === 403 || handle.resp.status === 401) && pageReferer) {
      const installed = await installDynamicRefererRule(imageUrl, pageReferer);
      if (installed) {
        handle.clear();
        void appendByokLog(
          "info",
          "manga:dnr",
          `403/401 self-heal DNR Referer installed for ${parsedUrl.hostname}`,
        );
        handle = await fetchWithTimeout("reload");
      }
    }

    if (!handle.resp.ok) {
      throw new Error(`Image fetch failed (${handle.resp.status})`);
    }
    const headerCt = handle.resp.headers?.get?.("content-type") || "";
    const normalizedCt = headerCt.split(";")[0]!.trim().toLowerCase();
    if (
      normalizedCt &&
      !normalizedCt.startsWith("image/") &&
      normalizedCt !== "application/octet-stream" &&
      normalizedCt !== "binary/octet-stream"
    ) {
      throw new Error(`Non-image response (${normalizedCt})`);
    }

    const blob = await handle.resp.blob();
    if (!blob.size) throw new Error("Empty image response");
    return await blobToDataUrl(blob, headerCt);
  } finally {
    handle.clear();
  }
}

let contextMenuRegisterChain: Promise<void> = Promise.resolve();

export function registerMangaContextMenu(): Promise<void> {
  contextMenuRegisterChain = contextMenuRegisterChain
    .catch(() => undefined)
    .then(async () => {
      try {
        if (!chrome.contextMenus?.create) return;
        const removeMenuItem = (id: string): Promise<void> =>
          new Promise<void>((resolve) => {
            if (typeof chrome.contextMenus.remove !== "function") {
              resolve();
              return;
            }
            try {
              chrome.contextMenus.remove(id, () => {
                void chrome.runtime?.lastError;
                resolve();
              });
            } catch {
              resolve();
            }
          });
        const createMenuItem = (
          props: Parameters<typeof chrome.contextMenus.create>[0],
        ): Promise<void> =>
          new Promise<void>((resolve) => {
            try {
              chrome.contextMenus.create(props, () => {
                void chrome.runtime?.lastError;
                resolve();
              });
            } catch {
              resolve();
            }
          });

        const menuDefs: Array<Parameters<typeof chrome.contextMenus.create>[0]> = [
          {
            id: MANGA_CONTEXT_MENU_ID,
            title: i18nText("ctxTranslateImage", "翻译图片 / 还原图片"),
            contexts: ["image"],
          },
          {
            id: MANGA_FORCE_RETRANSLATE_CONTEXT_MENU_ID,
            title: i18nText(
              "ctxForceRetranslateImage",
              "强制重翻此图（跳过缓存）",
            ),
            contexts: ["image"],
          },
        ];

        await Promise.all(menuDefs.map((def) => removeMenuItem(def.id!)));
        await Promise.all(menuDefs.map((def) => createMenuItem(def)));
      } catch {
        // ignore
      }
    });
  return contextMenuRegisterChain;
}

export function registerMangaBackgroundHandlers(): void {
  void registerMangaContextMenu();

  try {
    getOptionalAlarmsApi()?.onAlarm?.addListener?.((alarm) => {
      if (alarm?.name !== OFFSCREEN_IDLE_ALARM_NAME) return;
      if (offscreenInFlightCount === 0 && !offscreenCreating) {
        retireMangaRuntime();
      }
    });
  } catch {
    // ignore in tests
  }

  try {
    chrome.contextMenus?.onClicked?.addListener((info, tab) => {
      const clickInfo = info as {
        menuItemId: string | number;
        srcUrl?: string;
        frameId?: number;
      };
      const isNormal = clickInfo.menuItemId === MANGA_CONTEXT_MENU_ID;
      const isForce =
        clickInfo.menuItemId === MANGA_FORCE_RETRANSLATE_CONTEXT_MENU_ID;
      if ((!isNormal && !isForce) || !tab?.id) return;
      const payload = isForce
        ? {
            type: "byok_context_translate_image",
            srcUrl: clickInfo.srcUrl || "",
            bypassCache: true,
          }
        : {
            type: "byok_context_translate_image",
            srcUrl: clickInfo.srcUrl || "",
          };
      const options =
        typeof clickInfo.frameId === "number"
          ? { frameId: clickInfo.frameId }
          : undefined;
      void sendTabMessageWithRecover(tab.id, payload, options).catch(
        () => undefined,
      );
    });
  } catch {
    // ignore in tests
  }

  chrome.runtime.onMessage.addListener((msg: unknown, sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return false;
    const raw = msg as Record<string, unknown>;
    const type = raw.type;

    const isExtensionPageSender = (): boolean => {
      const extPrefix = chrome.runtime.getURL("");
      const senderUrl = (sender as { url?: string } | undefined)?.url;
      return Boolean(senderUrl && extPrefix && senderUrl.startsWith(extPrefix));
    };

    if (type === "byok_translate_manga_image") {
      void (async () => {
        try {
          const config = await loadConfig();
          if (!config.manga.enabled) {
            return { ok: false, error: "漫画/图片视觉翻译已在设置中关闭" };
          }
          const visionCfg = resolveVisionConfig(config);
          if (!visionCfg) {
            return {
              ok: false,
              error:
                "未检测到已配置 API Key 的 AI 视觉服务，请先在「翻译服务」中填写 OpenAI / DeepSeek / Claude / Gemini 密钥",
            };
          }

          let imageDataUrl = String(raw.imageDataUrl || "");
          if (imageDataUrl && !imageDataUrl.startsWith("data:image/")) {
            imageDataUrl = "";
          }
          const imageUrl = String(raw.imageUrl || "");
          const pageReferer =
            String(raw.pageUrl || "") || sender.tab?.url || "";
          const configuredUpscale = normalizeUpscaleModel(
            config.manga.upscaleModel,
            "off",
          );
          const upscaleModel =
            raw.upscaleModel !== undefined
              ? normalizeUpscaleModel(raw.upscaleModel, configuredUpscale)
              : configuredUpscale;
          const renderOpts = {
            dir: config.manga.direction || "vertical",
            fontFamily: config.manga.fontFamily || "default",
            customFont: config.manga.customFont || "",
            fontScale: config.manga.fontScale ?? 1.0,
            upscaleModel,
          };

          const bypassCache = Boolean(raw.bypassCache);
          const includeEditableData = Boolean(raw.includeEditableData);
          const skipSameLanguage =
            Boolean(raw.skipSameLanguage) && !includeEditableData;
          const isIncognito = Boolean(
            (sender.tab as { incognito?: boolean } | undefined)?.incognito,
          );
          const cacheKey = isIncognito
            ? ""
            : buildBgMangaCacheKey(imageUrl, visionCfg, renderOpts);
          const inFlightKey = cacheKey
            ? `${cacheKey}:ssl=${skipSameLanguage ? 1 : 0}`
            : "";
          if (cacheKey && !bypassCache) {
            const cached = getBgMangaCachedResult(cacheKey);
            if (cached && (!includeEditableData || Array.isArray(cached.editableBoxes))) {
              if (!isIncognito) {
                recordLocalCacheHit({
                  serviceId: visionCfg.serviceId || visionCfg.providerKind,
                  scene: "manga",
                  count: 1,
                });
              }
              return cached;
            }
            if (!includeEditableData && inFlightKey) {
              const existingInFlight = bgMangaInFlight.get(inFlightKey);
              if (existingInFlight) {
                try {
                  const joined = await existingInFlight;
                  if (joined.ok || !imageDataUrl) {
                    return joined;
                  }
                } catch (err) {
                  if (!imageDataUrl) throw err;
                }
              }
            }
          }

          const reqGen = bgMangaCacheGen;
          const runTranslate = async (): Promise<BgMangaTranslateResult> => {
            if (!imageDataUrl && imageUrl) {
              imageDataUrl = await fetchImageWithAntiHotlink(
                imageUrl,
                pageReferer,
              );
            }
            if (!imageDataUrl) {
              return { ok: false, error: "缺少有效图片数据" };
            }

            const preUpscaled =
              upscaleModel !== "off" && !bypassCache && !isIncognito
                ? getBgUpscaledBase(
                    buildBgUpscaledBaseCacheKey(imageUrl, upscaleModel),
                  )
                : null;

            const res = await sendOffscreenMessage<BgMangaTranslateResult>({
              type: "byok_offscreen_translate_manga",
              cpuThreads: latestCpuThreads ?? config.manga.cpuThreads,
              incognito: isIncognito,
              imageDataUrl,
              visionCfg,
              renderOpts,
              ...(preUpscaled
                ? {
                    preUpscaledDataUrl: preUpscaled.dataUrl,
                    preUpscaledMeta: {
                      ...(preUpscaled.effectiveModel
                        ? { effectiveModel: preUpscaled.effectiveModel }
                        : {}),
                      ...(preUpscaled.backend
                        ? { backend: preUpscaled.backend }
                        : {}),
                      ...(preUpscaled.downgradedFrom
                        ? { downgradedFrom: preUpscaled.downgradedFrom }
                        : {}),
                    },
                  }
                : {}),
              ...(bypassCache ? { bypassCache: true } : {}),
              ...(includeEditableData ? { includeEditableData: true } : {}),
              ...(skipSameLanguage ? { skipSameLanguage: true } : {}),
              ...(!isExtensionPageSender()
                ? { maxOutputWidth: WEB_UPSCALE_MAX_WIDTH }
                : {}),
              meta: {
                pageUrl: pageReferer,
                pageOrder:
                  typeof raw.pageOrder === "number" ? raw.pageOrder : -1,
                ...(bypassCache ? { bypassCache: true } : {}),
              },
            });
            const finalRes =
              res ?? { ok: false, error: "Offscreen returned empty response" };
            if (!isIncognito) {
              const usageSvcId = visionCfg.serviceId || visionCfg.providerKind;
              if (finalRes.fromCache) {
                recordLocalCacheHit({
                  serviceId: usageSvcId,
                  scene: "manga",
                  count: 1,
                });
              } else if (finalRes.usage) {
                recordUsage({
                  serviceId: usageSvcId,
                  scene: "manga",
                  requests: finalRes.usage.requests ?? 1,
                  inputTokens: finalRes.usage.inputTokens ?? 0,
                  cachedTokens: finalRes.usage.cachedTokens ?? 0,
                  outputTokens: finalRes.usage.outputTokens ?? 0,
                });
              }
            }
            if (cacheKey) {
              setBgMangaCachedResult(cacheKey, finalRes, reqGen);
            }
            return finalRes;
          };

          if (inFlightKey && !bypassCache && !includeEditableData) {
            const task = runTranslate().finally(() => {
              if (bgMangaInFlight.get(inFlightKey) === task) {
                bgMangaInFlight.delete(inFlightKey);
              }
            });
            bgMangaInFlight.set(inFlightKey, task);
            return await task;
          }

          return await runTranslate();
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          void appendByokLog("error", "manga:bg", `translate failed: ${errMsg}`);
          return { ok: false, error: errMsg };
        }
      })().then((res) => sendResponse(res));
      return true;
    }

    if (type === "byok_probe_upscale_runtime") {
      if (!isExtensionPageSender()) {
        sendResponse({ ok: false, error: "Forbidden sender" });
        return false;
      }
      void (async () => {
        try {
          const res = await sendOffscreenMessage<{
            ok?: boolean;
            webgpuAvailable?: boolean;
            autoThreads?: number;
            error?: string;
          }>({
            type: "byok_offscreen_probe_upscale",
          });
          return (
            res ?? {
              ok: false,
              webgpuAvailable: false,
              error: "Offscreen returned empty response",
            }
          );
        } catch (err) {
          return {
            ok: false,
            webgpuAvailable: false,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      })().then((res) => sendResponse(res));
      return true;
    }

    if (type === "byok_upscale_manga_image") {
      const fromExtensionPage = isExtensionPageSender();
      void (async () => {
        try {
          const config = await loadConfig();
          const configuredUpscale = normalizeUpscaleModel(
            config.manga.upscaleModel,
            "off",
          );
          const upscaleModel =
            raw.upscaleModel !== undefined
              ? normalizeUpscaleModel(
                  raw.upscaleModel,
                  fromExtensionPage ? configuredUpscale : "off",
                )
              : configuredUpscale;

          const imageUrl = String(raw.imageUrl || "").trim();
          const pageReferer =
            String(raw.pageUrl || "") || sender.tab?.url || "";
          const ignoreResolutionCap = fromExtensionPage
            ? Boolean(raw.ignoreResolutionCap)
            : false;

          let imageDataUrl = "";
          if (fromExtensionPage) {
            const rawDataUrl = String(raw.imageDataUrl || "");
            if (rawDataUrl.startsWith("data:image/")) {
              imageDataUrl = rawDataUrl;
            }
          } else {
            if (config.manga.enabled !== true) {
              return { ok: false, error: "Forbidden" };
            }
            if (!isActiveUpscaleModel(upscaleModel)) {
              return { ok: false, error: "Invalid upscale model" };
            }
            if (!isValidHttpImageUrl(imageUrl)) {
              return { ok: false, error: "Invalid image URL" };
            }
          }

          const isIncognito = Boolean(
            (sender.tab as { incognito?: boolean } | undefined)?.incognito,
          );
          const baseCacheKey =
            !isIncognito &&
            !ignoreResolutionCap &&
            !imageDataUrl &&
            isValidHttpImageUrl(imageUrl) &&
            isActiveUpscaleModel(upscaleModel)
              ? buildBgUpscaledBaseCacheKey(imageUrl, upscaleModel)
              : "";

          if (baseCacheKey) {
            const cachedBase = getBgUpscaledBase(baseCacheKey);
            if (cachedBase) {
              return {
                ok: true,
                dataUrl: cachedBase.dataUrl,
                upscaled: true,
                scale: 2,
                effectiveModel: cachedBase.effectiveModel ?? upscaleModel,
                backend: cachedBase.backend ?? "wasm",
                ...(cachedBase.downgradedFrom
                  ? { downgradedFrom: cachedBase.downgradedFrom }
                  : {}),
                fromCache: true,
              };
            }
            const existingInFlight = bgUpscaleInFlight.get(baseCacheKey);
            if (existingInFlight) {
              return await existingInFlight;
            }
          }

          const reqGen = bgMangaCacheGen;
          const runUpscale = async (): Promise<BgUpscaleResult> => {
            if (!imageDataUrl && imageUrl) {
              imageDataUrl = await fetchImageWithAntiHotlink(
                imageUrl,
                pageReferer,
              );
            }
            if (!imageDataUrl) {
              return { ok: false, error: "缺少有效图片数据" };
            }

            const res = await sendOffscreenMessage<BgUpscaleResult>({
              type: "byok_offscreen_upscale_manga",
              cpuThreads: latestCpuThreads ?? config.manga.cpuThreads,
              imageDataUrl,
              upscaleModel,
              ...(ignoreResolutionCap ? { ignoreResolutionCap: true } : {}),
              ...(!isExtensionPageSender()
                ? { maxOutputWidth: WEB_UPSCALE_MAX_WIDTH }
                : {}),
            });
            const finalRes =
              res ?? { ok: false, error: "Offscreen returned empty response" };
            if (
              baseCacheKey &&
              finalRes.ok &&
              finalRes.upscaled &&
              finalRes.dataUrl
            ) {
              setBgUpscaledBase(
                baseCacheKey,
                {
                  dataUrl: finalRes.dataUrl,
                  effectiveModel: finalRes.effectiveModel,
                  backend: finalRes.backend,
                  downgradedFrom: finalRes.downgradedFrom,
                },
                reqGen,
              );
            }
            return finalRes;
          };

          if (baseCacheKey) {
            const task = runUpscale().finally(() => {
              if (bgUpscaleInFlight.get(baseCacheKey) === task) {
                bgUpscaleInFlight.delete(baseCacheKey);
              }
            });
            bgUpscaleInFlight.set(baseCacheKey, task);
            return await task;
          }

          return await runUpscale();
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          void appendByokLog(
            "error",
            "manga:upscale",
            `upscale failed: ${errMsg}`,
          );
          return { ok: false, error: errMsg };
        }
      })().then((res) => sendResponse(res));
      return true;
    }

    if (type === "byok_purge_manga_cache") {
      void runExplicitMangaCachePurge(raw.maxAgeMs).then((res) =>
        sendResponse(res),
      );
      return true;
    }

    if (type === "byok_debug_log") {
      if (!isExtensionPageSender()) {
        sendResponse({ ok: false, error: "Forbidden" });
        return false;
      }
      const entry = raw.entry as
        | { level?: "info" | "warn" | "error"; tag?: string; msg?: string }
        | undefined;
      if (entry?.msg) {
        void appendByokLog(
          entry.level || "info",
          entry.tag || "byok",
          entry.msg,
        );
      }
      sendResponse({ ok: true });
      return false;
    }

    if (type === "byok_debug_get") {
      if (!isExtensionPageSender()) {
        sendResponse({ ok: false, error: "Forbidden" });
        return false;
      }
      void getByokLogs().then((data) => sendResponse({ ok: true, ...data }));
      return true;
    }

    if (type === "byok_debug_clear") {
      if (!isExtensionPageSender()) {
        sendResponse({ ok: false, error: "Forbidden" });
        return false;
      }
      void clearByokLogs().then(() => sendResponse({ ok: true }));
      return true;
    }

    if (type === "byok_debug_file_toggle") {
      if (!isExtensionPageSender()) {
        sendResponse({ ok: false, error: "Forbidden" });
        return false;
      }
      void setByokFileSink(Boolean(raw.enabled)).then((res) =>
        sendResponse(res),
      );
      return true;
    }

    if (type === "byok_debug_file_probe") {
      if (!isExtensionPageSender()) {
        sendResponse({ ok: false, error: "Forbidden" });
        return false;
      }
      void probeByokFileSink().then((res) => sendResponse(res));
      return true;
    }

    return false;
  });
}
