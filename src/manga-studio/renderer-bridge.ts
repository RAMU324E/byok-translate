import "../manga/manga-renderer.js";

import {
  buildMangaPdfFromProducer,
  buildMangaZipFromProducer,
  convertDataUrlToJpeg,
  sanitizeExportFilename,
  triggerBlobDownload,
  type JpegPageData,
} from "../content/features/manga/exporter";
import type { MangaUpscaleModel } from "../shared/types";
import type { StudioBook } from "./loader";

export type BubbleDirection = "auto" | "vertical" | "horizontal";
export type StudioExportFormat = "pdf" | "zip" | "cbz";
export type PageTranslationStatus =
  | "idle"
  | "translating"
  | "translated"
  | "wordless"
  | "upscaling"
  | "upscaled"
  | "error";

export interface EditableBubbleBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  originalText: string;
  direction: BubbleDirection;
  bgColor?: string;
  textColor?: string;
  isSolidBg?: boolean;
  bgStyle?: string | boolean;
  fontScale: number;
  isExtra?: boolean;
}

export interface StudioPageState {
  status: PageTranslationStatus;
  translatedDataUrl?: string;
  /** Pristine 2x upscaled background before bubble typesetting (used for zero-API local re-render). */
  upscaledBaseDataUrl?: string;
  upscaled?: boolean;
  translatedCount: number;
  editableBoxes: EditableBubbleBox[];
  initialEditableBoxes: EditableBubbleBox[];
  dirty: boolean;
  error?: string;
  failedOperation?: "translate" | "upscale";
}

export interface BackgroundMangaTranslateResponse {
  ok?: boolean;
  dataUrl?: string;
  translatedCount?: number;
  boxCount?: number;
  editableBoxes?: unknown[];
  upscaled?: boolean;
  upscaledBaseDataUrl?: string;
  upscaleModelUsed?: string;
  upscaleBackend?: string;
  upscaleDowngradedFrom?: string;
  error?: string;
}

export interface BackgroundMangaUpscaleResponse {
  ok?: boolean;
  dataUrl?: string;
  upscaled?: boolean;
  scale?: 1 | 2;
  effectiveModel?: string;
  backend?: string;
  downgradedFrom?: string;
  skippedReason?: string;
  elapsedMs?: number;
  error?: string;
}

export type RuntimeSendMessageFn = (
  message: Record<string, unknown>,
) => Promise<BackgroundMangaTranslateResponse | undefined>;

export type UpscaleRuntimeSendMessageFn = (
  message: Record<string, unknown>,
) => Promise<BackgroundMangaUpscaleResponse | undefined>;

export interface MangaRendererColorSpec {
  primary: string;
  secondary: string;
  isComplexBg?: boolean;
}

export interface MangaRendererBoxInput {
  bounding: [number, number, number, number];
  translatedText: string;
  originalText: string;
  orientation?: "vertical" | "horizontal";
  fontScale?: number;
  isExtra?: boolean;
  _bubbleId?: string;
}

export interface MangaRendererLike {
  renderPageBoxes(
    ctx: CanvasRenderingContext2D,
    boxes: MangaRendererBoxInput[],
    getColorsFn: (box: MangaRendererBoxInput) => MangaRendererColorSpec,
    options?: Record<string, unknown>,
  ): void;
}

export interface LocalRenderOptions {
  dir?: "vertical" | "horizontal" | "auto";
  fontFamily?: string;
  customFont?: string;
  fontScale?: number;
  /** Preferred 2x upscaled base image when the page was translated with 2x upscale enabled. */
  upscaledBaseDataUrl?: string;
  /** Optional encoding hint (e.g. "image/jpeg" for direct PDF baseline JPEG embedding). */
  outputMimeType?: "image/webp" | "image/jpeg";
  renderer?: MangaRendererLike;
  decodeToCanvas?: (
    dataUrl: string,
  ) => Promise<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }>;
}

export function createInitialPageState(): StudioPageState {
  return {
    status: "idle",
    translatedCount: 0,
    editableBoxes: [],
    initialEditableBoxes: [],
    dirty: false,
  };
}

export function clampBubbleFontScale(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 1.0;
  return Math.round(Math.max(0.75, Math.min(1.4, n)) * 100) / 100;
}

function normalizeDirection(value: unknown): BubbleDirection {
  const s = String(value || "").toLowerCase();
  if (s === "vertical" || s === "v") return "vertical";
  if (s === "horizontal" || s === "h") return "horizontal";
  return "auto";
}

/**
 * Normalize editable bubble metadata returned by background/offscreen into a consistent shape.
 * Supports both `{ x, y, w, h, text }` and `{ bounding: [x, y, w, h], translatedText }` inputs.
 */
export function normalizeEditableBoxes(raw: unknown): EditableBubbleBox[] {
  if (!Array.isArray(raw)) return [];
  const out: EditableBubbleBox[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const bounding = Array.isArray(rec.bounding) ? rec.bounding : null;
    const x = Number(bounding ? bounding[0] : rec.x);
    const y = Number(bounding ? bounding[1] : rec.y);
    const w = Number(bounding ? bounding[2] : rec.w);
    const h = Number(bounding ? bounding[3] : rec.h);
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(w) ||
      !Number.isFinite(h) ||
      w <= 0 ||
      h <= 0
    ) {
      continue;
    }

    const colorsObj =
      rec.colors && typeof rec.colors === "object"
        ? (rec.colors as Record<string, unknown>)
        : null;
    const bgColor =
      typeof rec.bgColor === "string" && rec.bgColor.trim()
        ? rec.bgColor.trim()
        : typeof colorsObj?.primary === "string"
          ? colorsObj.primary.trim()
          : undefined;
    const textColor =
      typeof rec.textColor === "string" && rec.textColor.trim()
        ? rec.textColor.trim()
        : typeof colorsObj?.secondary === "string"
          ? colorsObj.secondary.trim()
          : undefined;
    const isSolidBg =
      typeof rec.isSolidBg === "boolean"
        ? rec.isSolidBg
        : typeof colorsObj?.isComplexBg === "boolean"
          ? !colorsObj.isComplexBg
          : undefined;

    const text = String(rec.text ?? rec.translatedText ?? "");
    const originalText = String(rec.originalText ?? "");
    const id =
      typeof rec.id === "string" && rec.id.trim()
        ? rec.id.trim()
        : `bubble-${i + 1}`;

    out.push({
      id,
      x,
      y,
      w,
      h,
      text,
      originalText,
      direction: normalizeDirection(rec.direction ?? rec.orientation),
      bgColor,
      textColor,
      isSolidBg,
      bgStyle:
        typeof rec.bgStyle === "string" || typeof rec.bgStyle === "boolean"
          ? rec.bgStyle
          : undefined,
      fontScale: clampBubbleFontScale(rec.fontScale ?? 1.0),
      isExtra: Boolean(rec.isExtra),
    });
  }
  return out;
}

export function cloneEditableBoxes(
  boxes: readonly EditableBubbleBox[],
): EditableBubbleBox[] {
  return boxes.map((box) => ({ ...box }));
}

export function updateBubbleInList(
  boxes: readonly EditableBubbleBox[],
  bubbleId: string,
  patch: Partial<Pick<EditableBubbleBox, "text" | "direction" | "fontScale">>,
): EditableBubbleBox[] {
  return boxes.map((box) => {
    if (box.id !== bubbleId) return box;
    return {
      ...box,
      ...(patch.text !== undefined ? { text: patch.text } : {}),
      ...(patch.direction !== undefined
        ? { direction: normalizeDirection(patch.direction) }
        : {}),
      ...(patch.fontScale !== undefined
        ? { fontScale: clampBubbleFontScale(patch.fontScale) }
        : {}),
    };
  });
}

function defaultRuntimeSendMessage(
  message: Record<string, unknown>,
): Promise<BackgroundMangaTranslateResponse | undefined> {
  if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
    return Promise.reject(new Error("chrome.runtime.sendMessage is unavailable"));
  }
  return chrome.runtime.sendMessage(message) as Promise<
    BackgroundMangaTranslateResponse | undefined
  >;
}

export interface TranslatePageParams {
  bookId: string;
  pageKey: string;
  pageOrder: number;
  imageDataUrl: string;
  bypassCache?: boolean;
  upscaleModel?: MangaUpscaleModel;
  signal?: AbortSignal;
  sendMessage?: RuntimeSendMessageFn;
}

export type TranslatePageOutcome =
  | {
      ok: true;
      status: "translated" | "wordless";
      dataUrl?: string;
      translatedCount: number;
      editableBoxes: EditableBubbleBox[];
      upscaled?: boolean;
      upscaledBaseDataUrl?: string;
      upscaleModelUsed?: string;
      upscaleBackend?: string;
      upscaleDowngradedFrom?: string;
    }
  | {
      ok: false;
      cancelled?: boolean;
      error: string;
    };

/**
 * Translate a single studio page via background `byok_translate_manga_image`,
 * requesting editable bubble metadata for zero-cost local re-rendering.
 */
export async function translateStudioPage(
  params: TranslatePageParams,
): Promise<TranslatePageOutcome> {
  if (params.signal?.aborted) {
    return { ok: false, cancelled: true, error: "Cancelled" };
  }

  const send = params.sendMessage ?? defaultRuntimeSendMessage;
  const payload: Record<string, unknown> = {
    type: "byok_translate_manga_image",
    imageUrl: params.pageKey,
    imageDataUrl: params.imageDataUrl,
    pageUrl: `local://manga-studio/${params.bookId}`,
    pageOrder: params.pageOrder,
    bypassCache: Boolean(params.bypassCache),
    includeEditableData: true,
    ...(params.upscaleModel !== undefined
      ? { upscaleModel: params.upscaleModel }
      : {}),
  };

  let response: BackgroundMangaTranslateResponse | undefined;
  try {
    response = await send(payload);
  } catch (err) {
    if (params.signal?.aborted) {
      return { ok: false, cancelled: true, error: "Cancelled" };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  if (params.signal?.aborted) {
    return { ok: false, cancelled: true, error: "Cancelled" };
  }

  if (!response || !response.ok) {
    return {
      ok: false,
      error: response?.error || "Translation returned an empty response",
    };
  }

  const editableBoxes = normalizeEditableBoxes(response.editableBoxes);
  const translatedCount =
    typeof response.translatedCount === "number"
      ? response.translatedCount
      : editableBoxes.length;

  if (translatedCount <= 0) {
    const upscaledWordlessDataUrl =
      response.upscaled && response.dataUrl ? response.dataUrl : undefined;
    const upscaledBase =
      response.upscaledBaseDataUrl || upscaledWordlessDataUrl;
    return {
      ok: true,
      status: "wordless",
      dataUrl: upscaledWordlessDataUrl,
      translatedCount: 0,
      editableBoxes: [],
      upscaled: Boolean(response.upscaled),
      upscaledBaseDataUrl: upscaledBase,
      upscaleModelUsed: response.upscaleModelUsed,
      upscaleBackend: response.upscaleBackend,
      upscaleDowngradedFrom: response.upscaleDowngradedFrom,
    };
  }

  return {
    ok: true,
    status: "translated",
    dataUrl: response.dataUrl,
    translatedCount,
    editableBoxes,
    upscaled: Boolean(response.upscaled),
    upscaledBaseDataUrl: response.upscaledBaseDataUrl,
    upscaleModelUsed: response.upscaleModelUsed,
    upscaleBackend: response.upscaleBackend,
    upscaleDowngradedFrom: response.upscaleDowngradedFrom,
  };
}

export interface BatchTranslationOptions {
  book: StudioBook;
  pageIndices: readonly number[];
  concurrency?: number;
  bypassCache?: boolean;
  upscaleModel?: MangaUpscaleModel;
  signal?: AbortSignal;
  sendMessage?: RuntimeSendMessageFn;
  onPageStart?: (index: number) => void;
  onPageDone?: (
    index: number,
    outcome: Extract<TranslatePageOutcome, { ok: true }>,
  ) => void;
  onPageError?: (index: number, error: string) => void;
  onProgress?: (stats: BatchTranslationProgress) => void;
}

export interface BatchTranslationProgress {
  done: number;
  total: number;
  translated: number;
  wordless: number;
  failed: number;
  cancelled: boolean;
  downgradedFrom?: string;
}

/**
 * Translate a batch of studio pages with bounded concurrency and cooperative AbortSignal cancellation.
 */
export async function runBatchPageTranslation(
  options: BatchTranslationOptions,
): Promise<BatchTranslationProgress> {
  const queue = Array.from(
    new Set(
      options.pageIndices.filter(
        (idx) => idx >= 0 && idx < options.book.pages.length,
      ),
    ),
  );
  const total = queue.length;
  const stats: BatchTranslationProgress = {
    done: 0,
    total,
    translated: 0,
    wordless: 0,
    failed: 0,
    cancelled: false,
  };
  if (!total) return stats;

  const boundedConcurrency = Math.max(
    1,
    Math.min(6, Math.round(options.concurrency ?? 3)),
  );
  const workerCount = Math.min(boundedConcurrency, total);
  let cursor = 0;

  const emitProgress = () => {
    options.onProgress?.({ ...stats });
  };

  const worker = async (): Promise<void> => {
    while (cursor < queue.length) {
      if (options.signal?.aborted) {
        stats.cancelled = true;
        return;
      }
      const index = queue[cursor++]!;
      const descriptor = options.book.pages[index];
      if (!descriptor) continue;

      options.onPageStart?.(index);
      let origDataUrl: string;
      try {
        origDataUrl = await options.book.loadPageDataUrl(index);
      } catch (err) {
        if (options.signal?.aborted) {
          stats.cancelled = true;
          return;
        }
        const msg = err instanceof Error ? err.message : String(err);
        stats.failed += 1;
        stats.done += 1;
        options.onPageError?.(index, msg);
        emitProgress();
        continue;
      }

      if (options.signal?.aborted) {
        stats.cancelled = true;
        return;
      }

      const pageKey = `local://manga-studio/${options.book.bookId}/${index + 1}/${encodeURIComponent(descriptor.path)}`;
      const outcome = await translateStudioPage({
        bookId: options.book.bookId,
        pageKey,
        pageOrder: index,
        imageDataUrl: origDataUrl,
        bypassCache: options.bypassCache,
        upscaleModel: options.upscaleModel,
        signal: options.signal,
        sendMessage: options.sendMessage,
      });

      if (!outcome.ok && outcome.cancelled) {
        stats.cancelled = true;
        return;
      }

      if (outcome.ok) {
        if (outcome.upscaleDowngradedFrom && !stats.downgradedFrom) {
          stats.downgradedFrom = outcome.upscaleDowngradedFrom;
        }
        if (outcome.status === "translated") {
          stats.translated += 1;
        } else {
          stats.wordless += 1;
        }
        stats.done += 1;
        options.onPageDone?.(index, outcome);
      } else {
        stats.failed += 1;
        stats.done += 1;
        options.onPageError?.(index, outcome.error);
      }
      emitProgress();
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (options.signal?.aborted) {
    stats.cancelled = true;
  }
  return stats;
}

export interface SinglePageUpscaleParams {
  imageDataUrl: string;
  upscaleModel: MangaUpscaleModel;
  ignoreResolutionCap?: boolean;
  signal?: AbortSignal;
  sendMessage?: UpscaleRuntimeSendMessageFn;
}

export type SinglePageUpscaleOutcome =
  | {
      ok: true;
      upscaled: true;
      dataUrl: string;
      scale: 2;
      effectiveModel?: string;
      backend?: string;
      downgradedFrom?: string;
      elapsedMs?: number;
    }
  | {
      ok: true;
      upscaled: false;
      skippedReason?: string;
      effectiveModel?: string;
      backend?: string;
      downgradedFrom?: string;
      elapsedMs?: number;
    }
  | {
      ok: false;
      cancelled?: boolean;
      error: string;
    };

/**
 * Upscale a single manga page locally (2x) via background `byok_upscale_manga_image`
 * with ZERO VLM API calls.
 */
export async function runSinglePageUpscale(
  params: SinglePageUpscaleParams,
): Promise<SinglePageUpscaleOutcome> {
  if (params.signal?.aborted) {
    return { ok: false, cancelled: true, error: "Cancelled" };
  }

  const send =
    params.sendMessage ??
    (defaultRuntimeSendMessage as unknown as UpscaleRuntimeSendMessageFn);
  const payload = {
    type: "byok_upscale_manga_image",
    imageDataUrl: params.imageDataUrl,
    upscaleModel: params.upscaleModel,
    ignoreResolutionCap: Boolean(params.ignoreResolutionCap),
  };

  let response: BackgroundMangaUpscaleResponse | undefined;
  try {
    response = await send(payload);
  } catch (err) {
    if (params.signal?.aborted) {
      return { ok: false, cancelled: true, error: "Cancelled" };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  if (params.signal?.aborted) {
    return { ok: false, cancelled: true, error: "Cancelled" };
  }

  if (!response || !response.ok) {
    return {
      ok: false,
      error: response?.error || "Upscale returned an empty response",
    };
  }

  if (response.upscaled && response.dataUrl) {
    return {
      ok: true,
      upscaled: true,
      dataUrl: response.dataUrl,
      scale: 2,
      effectiveModel: response.effectiveModel,
      backend: response.backend,
      downgradedFrom: response.downgradedFrom,
      elapsedMs: response.elapsedMs,
    };
  }

  return {
    ok: true,
    upscaled: false,
    skippedReason: response.skippedReason,
    effectiveModel: response.effectiveModel,
    backend: response.backend,
    downgradedFrom: response.downgradedFrom,
    elapsedMs: response.elapsedMs,
  };
}

export interface BatchUpscaleOptions {
  book: StudioBook;
  pageIndices: readonly number[];
  upscaleModel: MangaUpscaleModel;
  ignoreResolutionCap?: boolean;
  concurrency?: number;
  signal?: AbortSignal;
  sendMessage?: UpscaleRuntimeSendMessageFn;
  onPageStart?: (index: number) => void;
  onPageDone?: (
    index: number,
    outcome: Extract<SinglePageUpscaleOutcome, { ok: true }>,
  ) => void;
  onPageError?: (index: number, error: string) => void;
  onProgress?: (stats: BatchUpscaleProgress) => void;
}

export interface BatchUpscaleProgress {
  done: number;
  total: number;
  upscaled: number;
  skipped: number;
  failed: number;
  cancelled: boolean;
  downgradedFrom?: string;
}

/**
 * Run local 2x super-resolution across a batch of studio pages with ZERO VLM API calls.
 */
export async function runBatchPageUpscale(
  options: BatchUpscaleOptions,
): Promise<BatchUpscaleProgress> {
  const queue = Array.from(
    new Set(
      options.pageIndices.filter(
        (idx) => idx >= 0 && idx < options.book.pages.length,
      ),
    ),
  );
  const total = queue.length;
  const stats: BatchUpscaleProgress = {
    done: 0,
    total,
    upscaled: 0,
    skipped: 0,
    failed: 0,
    cancelled: false,
  };
  if (!total) return stats;

  const boundedConcurrency = Math.max(
    1,
    Math.min(2, Math.round(options.concurrency ?? 1)),
  );
  const workerCount = Math.min(boundedConcurrency, total);
  let cursor = 0;

  const emitProgress = () => {
    options.onProgress?.({ ...stats });
  };

  const worker = async (): Promise<void> => {
    while (cursor < queue.length) {
      if (options.signal?.aborted) {
        stats.cancelled = true;
        return;
      }
      const index = queue[cursor++]!;
      const descriptor = options.book.pages[index];
      if (!descriptor) continue;

      options.onPageStart?.(index);
      let origDataUrl: string;
      try {
        origDataUrl = await options.book.loadPageDataUrl(index);
      } catch (err) {
        if (options.signal?.aborted) {
          stats.cancelled = true;
          return;
        }
        const msg = err instanceof Error ? err.message : String(err);
        stats.failed += 1;
        stats.done += 1;
        options.onPageError?.(index, msg);
        emitProgress();
        continue;
      }

      if (options.signal?.aborted) {
        stats.cancelled = true;
        return;
      }

      const outcome = await runSinglePageUpscale({
        imageDataUrl: origDataUrl,
        upscaleModel: options.upscaleModel,
        ignoreResolutionCap: Boolean(options.ignoreResolutionCap),
        signal: options.signal,
        sendMessage: options.sendMessage,
      });

      if (!outcome.ok && outcome.cancelled) {
        stats.cancelled = true;
        return;
      }

      if (outcome.ok) {
        if (outcome.downgradedFrom && !stats.downgradedFrom) {
          stats.downgradedFrom = outcome.downgradedFrom;
        }
        if (outcome.upscaled) {
          stats.upscaled += 1;
        } else {
          stats.skipped += 1;
        }
        stats.done += 1;
        options.onPageDone?.(index, outcome);
      } else {
        stats.failed += 1;
        stats.done += 1;
        options.onPageError?.(index, outcome.error);
      }
      emitProgress();
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (options.signal?.aborted) {
    stats.cancelled = true;
  }
  return stats;
}

/** Lightweight perimeter/interior color sampler matching offscreen's analyzeBoxColors fallback. */
function sampleBoxColorsFromCanvas(
  ctx: CanvasRenderingContext2D,
  box: { bounding: [number, number, number, number] },
): MangaRendererColorSpec {
  try {
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const [bx, by, bw, bh] = box.bounding;
    const x0 = Math.max(0, Math.floor(bx));
    const y0 = Math.max(0, Math.floor(by));
    const x1 = Math.min(cw, Math.max(x0 + 2, Math.ceil(bx + bw)));
    const y1 = Math.min(ch, Math.max(y0 + 2, Math.ceil(by + bh)));
    const rw = x1 - x0;
    const rh = y1 - y0;
    if (rw < 2 || rh < 2) {
      return {
        primary: "rgb(255,255,255)",
        secondary: "rgb(18,18,18)",
        isComplexBg: false,
      };
    }
    const data = ctx.getImageData(x0, y0, rw, rh).data;
    const buckets = new Map<
      string,
      { weight: number; r: number; g: number; b: number }
    >();
    let totalWeight = 0;
    const step = rw * rh > 24000 ? 3 : 2;
    for (let py = 0; py < rh; py += step) {
      const isEdgeY = py <= 2 || py >= rh - 3;
      for (let px = 0; px < rw; px += step) {
        const isEdge = isEdgeY || px <= 2 || px >= rw - 3;
        const weight = isEdge ? 4 : 1;
        const o = (py * rw + px) * 4;
        const r = data[o]!;
        const g = data[o + 1]!;
        const b = data[o + 2]!;
        const qr =
          r >= 238 && g >= 238 && b >= 238
            ? 255
            : r <= 24 && g <= 24 && b <= 24
              ? 0
              : Math.min(255, Math.round(r / 16) * 16);
        const qg =
          r >= 238 && g >= 238 && b >= 238
            ? 255
            : r <= 24 && g <= 24 && b <= 24
              ? 0
              : Math.min(255, Math.round(g / 16) * 16);
        const qb =
          r >= 238 && g >= 238 && b >= 238
            ? 255
            : r <= 24 && g <= 24 && b <= 24
              ? 0
              : Math.min(255, Math.round(b / 16) * 16);
        const key = `${qr},${qg},${qb}`;
        const cur = buckets.get(key);
        if (cur) {
          cur.weight += weight;
          cur.r += r * weight;
          cur.g += g * weight;
          cur.b += b * weight;
        } else {
          buckets.set(key, {
            weight,
            r: r * weight,
            g: g * weight,
            b: b * weight,
          });
        }
        totalWeight += weight;
      }
    }
    let first: { weight: number; r: number; g: number; b: number } | null = null;
    for (const stat of buckets.values()) {
      if (!first || stat.weight > first.weight) first = stat;
    }
    if (!first || !totalWeight) {
      return {
        primary: "rgb(255,255,255)",
        secondary: "rgb(18,18,18)",
        isComplexBg: false,
      };
    }
    const ar = Math.round(first.r / first.weight);
    const ag = Math.round(first.g / first.weight);
    const ab = Math.round(first.b / first.weight);
    const lum = (ar * 299 + ag * 587 + ab * 114) / 1000;
    const primary =
      ar >= 244 && ag >= 244 && ab >= 244
        ? "rgb(255,255,255)"
        : ar <= 5 && ag <= 5 && ab <= 5
          ? "rgb(0,0,0)"
          : `rgb(${ar},${ag},${ab})`;
    return {
      primary,
      secondary: lum > 128 ? "rgb(18,18,18)" : "rgb(255,255,255)",
      isComplexBg: first.weight / totalWeight < 0.45,
    };
  } catch {
    return {
      primary: "rgb(255,255,255)",
      secondary: "rgb(18,18,18)",
      isComplexBg: false,
    };
  }
}

async function defaultDecodeImageToCanvas(
  dataUrl: string,
): Promise<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }> {
  const img = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () =>
        reject(new Error("Failed to decode original page image"));
      img.src = dataUrl;
    });
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (w < 1 || h < 1) {
      throw new Error("Original page image has invalid dimensions");
    }
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      canvas.width = 0;
      canvas.height = 0;
      throw new Error("Canvas 2D context unavailable");
    }
    try {
      ctx.drawImage(img, 0, 0, w, h);
    } catch (err) {
      canvas.width = 0;
      canvas.height = 0;
      throw err;
    }
    return { canvas, ctx };
  } finally {
    img.onload = null;
    img.onerror = null;
    try {
      img.src = "";
    } catch {
      // ignore
    }
  }
}

function getGlobalMangaRenderer(): MangaRendererLike | undefined {
  return (
    globalThis as unknown as { BYOKMangaRenderer?: MangaRendererLike }
  ).BYOKMangaRenderer;
}

/**
 * Zero-cost local bubble re-render:
 * Draws the user's edited speech bubbles directly onto a fresh copy of the original image
 * using `BYOKMangaRenderer.renderPageBoxes` in-process with ZERO API calls.
 */
export async function rerenderPageWithBubbles(
  originalDataUrl: string,
  bubbles: readonly EditableBubbleBox[],
  options: LocalRenderOptions = {},
): Promise<{ dataUrl: string; elapsedMs: number; renderedCount: number }> {
  const t0 = performance.now();
  const renderer = options.renderer ?? getGlobalMangaRenderer();
  if (!renderer || typeof renderer.renderPageBoxes !== "function") {
    throw new Error("Local BYOKMangaRenderer is unavailable");
  }

  const decode = options.decodeToCanvas ?? defaultDecodeImageToCanvas;
  const baseImageDataUrl = options.upscaledBaseDataUrl || originalDataUrl;
  const { canvas, ctx } = await decode(baseImageDataUrl);

  try {
    const activeBubbles = bubbles.filter((b) => b.text.trim().length > 0);
    const bubbleById = new Map<string, EditableBubbleBox>();
    for (const b of activeBubbles) {
      bubbleById.set(b.id, b);
    }

    const baseDir = options.dir ?? "vertical";
    const baseFontScale = clampBubbleFontScale(options.fontScale ?? 1.0);
    const hasExplicitVertical = activeBubbles.some(
      (b) => b.direction === "vertical",
    );
    // In manga-renderer.js, options.dir === "horizontal" overrides box.orientation === "vertical".
    // When any bubble explicitly requests vertical, run page mode as "auto" and pin default boxes to horizontal.
    const effectivePageDir =
      baseDir === "horizontal" && hasExplicitVertical ? "auto" : baseDir;

    const toRendererBox = (b: EditableBubbleBox): MangaRendererBoxInput => {
      let orientation: "vertical" | "horizontal" | undefined;
      if (b.direction === "vertical" || b.direction === "horizontal") {
        orientation = b.direction;
      } else if (baseDir === "horizontal" && hasExplicitVertical) {
        orientation = "horizontal";
      }
      return {
        bounding: [b.x, b.y, b.w, b.h],
        translatedText: b.text,
        originalText: b.originalText,
        orientation,
        fontScale: clampBubbleFontScale(b.fontScale),
        isExtra: Boolean(b.isExtra),
        _bubbleId: b.id,
      };
    };

    const getColorsFn = (box: MangaRendererBoxInput): MangaRendererColorSpec => {
      const source = box._bubbleId ? bubbleById.get(box._bubbleId) : undefined;
      if (source?.bgColor && source?.textColor) {
        return {
          primary: source.bgColor,
          secondary: source.textColor,
          isComplexBg: source.isSolidBg === false,
        };
      }
      return sampleBoxColorsFromCanvas(ctx, box);
    };

    if (activeBubbles.length > 0) {
      // Single holistic pass across all page bubbles so two-pass erase, page vertical
      // consensus, median font normalization, and adjacent collision resolution stay intact.
      // Per-bubble fontScale is carried on each box object for manga-renderer.js.
      renderer.renderPageBoxes(
        ctx,
        activeBubbles.map(toRendererBox),
        getColorsFn,
        {
          dir: effectivePageDir,
          fontFamily: options.fontFamily || "default",
          customFont: options.customFont || "",
          fontScale: baseFontScale,
          align: "center",
          isRtl: false,
        },
      );
    }

    let renderedDataUrl = "";
    if (options.outputMimeType === "image/jpeg") {
      renderedDataUrl = canvas.toDataURL("image/jpeg", 0.92);
    } else {
      try {
        renderedDataUrl = canvas.toDataURL("image/webp", 0.92);
      } catch {
        renderedDataUrl = "";
      }
      if (!renderedDataUrl || !renderedDataUrl.startsWith("data:image/webp")) {
        renderedDataUrl = canvas.toDataURL("image/jpeg", 0.92);
      }
    }

    return {
      dataUrl: renderedDataUrl,
      elapsedMs: Math.max(0, Math.round(performance.now() - t0)),
      renderedCount: activeBubbles.length,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export interface StudioExportOptions {
  onProgress?: (done: number, total: number) => void;
  convertPage?: (dataUrl: string) => Promise<JpegPageData>;
  renderOptions?: Omit<LocalRenderOptions, "upscaledBaseDataUrl">;
  now?: Date;
  signal?: AbortSignal;
}

export interface StudioExportResult {
  blob: Blob;
  filename: string;
  pageCount: number;
  translatedPageCount: number;
}

function throwIfExportAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  if (signal.reason instanceof Error) throw signal.reason;
  throw new DOMException("Export cancelled", "AbortError");
}

/**
 * Export ALL pages of a StudioBook in exact natural order as `.pdf`, `.zip`, or `.cbz`.
 * Translated pages emit their `translatedDataUrl`; wordless or untranslated pages fall back
 * to their clean original image so the exported volume is 100% complete.
 * Streams strictly one page at a time to avoid materializing full-book DataURL arrays in RAM.
 */
export async function exportStudioBook(
  book: StudioBook,
  pageStates: ReadonlyMap<number, StudioPageState>,
  format: StudioExportFormat,
  options: StudioExportOptions = {},
): Promise<StudioExportResult> {
  const total = book.pages.length;
  if (!total) {
    throw new Error("No pages to export");
  }
  throwIfExportAborted(options.signal);

  let translatedPageCount = 0;
  const effectiveRenderOptions: LocalRenderOptions | undefined =
    format === "pdf"
      ? { ...options.renderOptions, outputMimeType: "image/jpeg" }
      : options.renderOptions;

  // Include pending edits even after switching pages. Produce strictly one page
  // at a time without retaining previous page DataURLs or canvases in memory.
  const getPageImage = async (index: number): Promise<string> => {
    throwIfExportAborted(options.signal);
    const state = pageStates.get(index);
    if (state?.dirty && state.editableBoxes.length) {
      const base =
        state.upscaledBaseDataUrl || (await book.loadPageDataUrl(index));
      throwIfExportAborted(options.signal);
      const result = await rerenderPageWithBubbles(
        base,
        state.editableBoxes,
        effectiveRenderOptions,
      );
      translatedPageCount++;
      return result.dataUrl;
    }
    if (state?.translatedDataUrl) {
      translatedPageCount++;
      return state.translatedDataUrl;
    }
    return book.loadPageDataUrl(index);
  };

  if (format === "pdf") {
    const totalSteps = total * 2;
    const baseConvert = options.convertPage ?? convertDataUrlToJpeg;
    const blob = await buildMangaPdfFromProducer(
      total,
      async (index) => {
        const dataUrl = await getPageImage(index);
        options.onProgress?.(index * 2 + 1, totalSteps);
        return { dataUrl };
      },
      {
        signal: options.signal,
        convertPage: async (dataUrl) => {
          throwIfExportAborted(options.signal);
          return baseConvert(dataUrl);
        },
        onProgress: (donePages) => {
          options.onProgress?.(donePages * 2, totalSteps);
        },
      },
    );
    const filename = sanitizeExportFilename(book.title, "pdf");
    return { blob, filename, pageCount: total, translatedPageCount };
  }

  const mimeType =
    format === "cbz" ? "application/vnd.comicbook+zip" : "application/zip";
  const blob = await buildMangaZipFromProducer(
    total,
    async (index) => ({ dataUrl: await getPageImage(index) }),
    {
      mimeType,
      now: options.now,
      signal: options.signal,
      onProgress: options.onProgress,
    },
  );
  const zipFilename = sanitizeExportFilename(book.title, "zip");
  const filename =
    format === "cbz" ? zipFilename.replace(/\.zip$/i, ".cbz") : zipFilename;

  return { blob, filename, pageCount: total, translatedPageCount };
}

export async function downloadStudioBook(
  book: StudioBook,
  pageStates: ReadonlyMap<number, StudioPageState>,
  format: StudioExportFormat,
  options: StudioExportOptions = {},
): Promise<StudioExportResult> {
  const result = await exportStudioBook(book, pageStates, format, options);
  triggerBlobDownload(result.blob, result.filename);
  return result;
}
