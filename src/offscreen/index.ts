/**
 * MV3 Offscreen Document for local RT-DETR v4-s INT8 detection,
 * Big-3 Vision LLM translation (OpenAI / Claude / Gemini),
 * IndexedDB caching, and high-res Canvas manga rendering.
 */

import "../manga/manga-vision.js";
import "../manga/manga-renderer.js";
import { calcIoU, detectTextBoxes } from "../manga/detector";
import {
  isIdenticalNormalizedText,
  isPageAlreadyTargetLanguage,
  type SameLangTextBox,
} from "../manga/same-lang";

interface VisionCfg {
  providerKind: "openai-compatible" | "openai-responses" | "claude" | "gemini";
  apiUrl: string;
  key: string;
  model: string;
  targetLang: string;
  reasoningEffort: string;
  mangaGlossary: string;
}

interface RenderOptions {
  dir: "vertical" | "horizontal" | "auto";
  fontFamily: string;
  customFont: string;
  fontScale: number;
}

interface TranslateMangaRequest {
  type: "byok_offscreen_translate_manga";
  imageDataUrl: string;
  visionCfg: VisionCfg;
  renderOpts: RenderOptions;
  bypassCache?: boolean;
  includeEditableData?: boolean;
  skipSameLanguage?: boolean;
  meta?: {
    pageUrl?: string;
    pageOrder?: number;
    bypassCache?: boolean;
  };
}

interface PurgeMangaCacheRequest {
  type: "byok_offscreen_purge_manga_cache";
  maxAgeMs?: number;
}

interface MangaVisionGlobal {
  runMangaOcrPipeline(
    ctx: CanvasRenderingContext2D,
    boxes: unknown[],
    iouFn: (a: [number, number, number, number], b: [number, number, number, number]) => number,
    meta?: Record<string, unknown>,
  ): Promise<{
    ocrTime: number;
    boxesWithText: Array<Record<string, unknown>>;
    error?: string;
    usage?: {
      requests: number;
      inputTokens: number;
      cachedTokens: number;
      outputTokens: number;
    };
    fromCache?: boolean;
  }>;
  purgeVisionCache(maxAgeMs?: number): Promise<{ ok: boolean; removed: number }>;
}

interface MangaRendererGlobal {
  renderPageBoxes(
    ctx: CanvasRenderingContext2D,
    boxes: Array<Record<string, unknown>>,
    getColorsFn: (box: { bounding: [number, number, number, number] }) => {
      primary: string;
      secondary: string;
      isComplexBg?: boolean;
    },
    options: Record<string, unknown>,
  ): void;
}

export function analyzeBoxColors(
  ctx: CanvasRenderingContext2D,
  box: { bounding: [number, number, number, number] },
): { primary: string; secondary: string; isComplexBg: boolean } {
  try {
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const [bx, by, bw, bh] = box.bounding;
    const x0 = Math.max(0, Math.floor(bx));
    const y0 = Math.max(0, Math.floor(by));
    const x1 = Math.min(cw, Math.max(x0 + 2, Math.ceil(bx + bw)));
    const y1 = Math.min(ch, Math.max(y0 + 2, Math.ceil(by + bh)));
    const outerPad = Math.min(3, Math.max(2, Math.round(Math.min(bw, bh) * 0.05)));
    const sx0 = Math.max(0, x0 - outerPad);
    const sy0 = Math.max(0, y0 - outerPad);
    const sx1 = Math.min(cw, x1 + outerPad);
    const sy1 = Math.min(ch, y1 + outerPad);
    const rw = sx1 - sx0;
    const rh = sy1 - sy0;
    if (rw < 2 || rh < 2) {
      return { primary: "rgb(255,255,255)", secondary: "rgb(18,18,18)", isComplexBg: false };
    }
    const data = ctx.getImageData(sx0, sy0, rw, rh).data;

    const innerLeft = x0 - sx0;
    const innerTop = y0 - sy0;
    const innerRight = x1 - sx0;
    const innerBottom = y1 - sy0;
    const innerMargin = 2;

    const totalPixels = rw * rh;
    const stride = totalPixels > 36000 ? 3 : totalPixels > 12000 ? 2 : 1;
    type BucketStat = { weight: number; sumR: number; sumG: number; sumB: number };
    const buckets = new Map<string, BucketStat>();
    let totalWeight = 0;

    const addSample = (px: number, py: number, weight: number): void => {
      const o = (py * rw + px) * 4;
      const r0 = data[o]!;
      const g0 = data[o + 1]!;
      const b0 = data[o + 2]!;
      let qr: number;
      let qg: number;
      let qb: number;
      if (r0 >= 238 && g0 >= 238 && b0 >= 238) {
        qr = 255;
        qg = 255;
        qb = 255;
      } else if (r0 <= 24 && g0 <= 24 && b0 <= 24) {
        qr = 0;
        qg = 0;
        qb = 0;
      } else {
        qr = Math.min(255, Math.round(r0 / 16) * 16);
        qg = Math.min(255, Math.round(g0 / 16) * 16);
        qb = Math.min(255, Math.round(b0 / 16) * 16);
      }
      const key = `${qr},${qg},${qb}`;
      const bucket = buckets.get(key);
      if (bucket) {
        bucket.weight += weight;
        bucket.sumR += r0 * weight;
        bucket.sumG += g0 * weight;
        bucket.sumB += b0 * weight;
      } else {
        buckets.set(key, {
          weight,
          sumR: r0 * weight,
          sumG: g0 * weight,
          sumB: b0 * weight,
        });
      }
      totalWeight += weight;
    };

    const deepL = innerLeft + innerMargin;
    const deepR = innerRight - innerMargin;
    const deepT = innerTop + innerMargin;
    const deepB = innerBottom - innerMargin;
    const perimStride = Math.min(stride, 2);

    for (let py = 0; py < rh; py++) {
      const inDeepY = py >= deepT && py < deepB;
      if (inDeepY) {
        if ((py - deepT) % stride !== 0 && py % perimStride !== 0) continue;
        const sampleInteriorRow = (py - deepT) % stride === 0;
        for (let px = 0; px < rw; px++) {
          const inDeepX = px >= deepL && px < deepR;
          if (!inDeepX) {
            if (py % perimStride === 0 && px % perimStride === 0) {
              addSample(px, py, 4);
            }
          } else if (sampleInteriorRow && (px - deepL) % stride === 0) {
            addSample(px, py, 1);
          }
        }
      } else if (py % perimStride === 0) {
        for (let px = 0; px < rw; px += perimStride) {
          addSample(px, py, 4);
        }
      }
    }

    if (!totalWeight) {
      return { primary: "rgb(255,255,255)", secondary: "rgb(18,18,18)", isComplexBg: false };
    }

    let first: BucketStat | null = null;
    let second: BucketStat | null = null;
    for (const stat of buckets.values()) {
      if (!first || stat.weight > first.weight) {
        second = first;
        first = stat;
      } else if (!second || stat.weight > second.weight) {
        second = stat;
      }
    }

    const bucketToRgb = (stat: BucketStat): string => {
      const ar = Math.round(stat.sumR / stat.weight);
      const ag = Math.round(stat.sumG / stat.weight);
      const ab = Math.round(stat.sumB / stat.weight);
      if (ar >= 244 && ag >= 244 && ab >= 244) return "rgb(255,255,255)";
      if (ar <= 5 && ag <= 5 && ab <= 5) return "rgb(0,0,0)";
      return `rgb(${ar},${ag},${ab})`;
    };

    const firstKey = first ? bucketToRgb(first) : "rgb(255,255,255)";
    const firstWeight = first ? first.weight : 0;
    const secondKey = second ? bucketToRgb(second) : "rgb(18,18,18)";
    const secondWeight = second ? second.weight : 0;

    const domRatio = firstWeight / totalWeight;
    const parseLum = (rgb: string) => {
      const m = rgb.match(/\d+/g);
      return m ? (Number(m[0]) * 299 + Number(m[1]) * 587 + Number(m[2]) * 114) / 1000 : 255;
    };
    const pLum = parseLum(firstKey);
    const sLum = secondWeight > 0 ? parseLum(secondKey) : pLum > 128 ? 0 : 255;
    let secondary =
      secondWeight > 0 ? secondKey : pLum > 128 ? "rgb(18,18,18)" : "rgb(255,255,255)";
    if (Math.abs(pLum - sLum) < 55) {
      secondary = pLum > 128 ? "rgb(18,18,18)" : "rgb(255,255,255)";
    }

    return {
      primary: firstKey,
      secondary,
      isComplexBg: domRatio < 0.45,
    };
  } catch {
    return { primary: "rgb(255,255,255)", secondary: "rgb(18,18,18)", isComplexBg: false };
  }
}

const MAX_CONCURRENT_OFFSCREEN_JOBS = 4;
let activeOffscreenJobs = 0;
const offscreenJobWaiters: Array<() => void> = [];

function acquireOffscreenJobSlot(): Promise<() => void> {
  return new Promise((resolve) => {
    const grant = () => {
      activeOffscreenJobs++;
      let released = false;
      resolve(() => {
        if (released) return;
        released = true;
        activeOffscreenJobs = Math.max(0, activeOffscreenJobs - 1);
        const next = offscreenJobWaiters.shift();
        if (next) next();
      });
    };
    if (activeOffscreenJobs < MAX_CONCURRENT_OFFSCREEN_JOBS) {
      grant();
    } else {
      offscreenJobWaiters.push(grant);
    }
  });
}

async function decodeImageToCanvas(
  dataUrl: string,
): Promise<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Image decode failed in offscreen"));
    el.src = dataUrl;
  });
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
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
}

async function handleTranslateManga(req: TranslateMangaRequest) {
  const t0 = performance.now();
  const releaseJob = await acquireOffscreenJobSlot();
  let canvas: HTMLCanvasElement | null = null;
  try {
    const decoded = await decodeImageToCanvas(req.imageDataUrl);
    canvas = decoded.canvas;
    const ctx = decoded.ctx;

    const boxes = await detectTextBoxes(canvas, 0.35);
    const vision = (globalThis as unknown as { BYOKMangaVision?: MangaVisionGlobal })
      .BYOKMangaVision;
    const renderer = (
      globalThis as unknown as { BYOKMangaRenderer?: MangaRendererGlobal }
    ).BYOKMangaRenderer;
    if (!vision || !renderer) {
      throw new Error("Manga vision/renderer runtime not loaded");
    }

    const bypassCache = Boolean(req.bypassCache || req.meta?.bypassCache);
    const ocrRes = await vision.runMangaOcrPipeline(ctx, boxes, calcIoU, {
      ...(req.meta ?? {}),
      ...(bypassCache ? { bypassCache: true } : {}),
      visionCfg: req.visionCfg,
    });

    const boxesWithText = ocrRes.boxesWithText || [];
    if (ocrRes.error && boxesWithText.length === 0) {
      return {
        ok: false,
        error: ocrRes.error,
        boxCount: boxes.length,
        translatedCount: 0,
        elapsedMs: Math.round(performance.now() - t0),
        ...(ocrRes.usage ? { usage: ocrRes.usage } : {}),
      };
    }

    if (
      req.skipSameLanguage &&
      !req.includeEditableData &&
      boxesWithText.length > 0 &&
      isPageAlreadyTargetLanguage(
        boxesWithText as ReadonlyArray<SameLangTextBox>,
        req.visionCfg.targetLang,
      )
    ) {
      return {
        ok: true,
        dataUrl: "",
        sameLanguage: true,
        boxCount: boxes.length,
        translatedCount: 0,
        elapsedMs: Math.round(performance.now() - t0),
        ...(ocrRes.usage ? { usage: ocrRes.usage } : {}),
        ...(ocrRes.fromCache ? { fromCache: true } : {}),
      };
    }

    // Snapshot editable box metadata & pristine colors BEFORE renderPageBoxes mutates canvas pixels
    let editableBoxes: Array<Record<string, unknown>> | undefined;
    if (req.includeEditableData) {
      const defaultScale = req.renderOpts.fontScale || 1.0;
      editableBoxes = boxesWithText.map((rawBox) => {
        const b = rawBox as {
          bounding?: [number, number, number, number];
          translatedText?: string;
          originalText?: string;
          orientation?: string;
          isExtra?: boolean;
          label?: number;
        };
        const bounding = Array.isArray(b.bounding) ? b.bounding : [0, 0, 0, 0];
        const colors = analyzeBoxColors(ctx, {
          bounding: bounding as [number, number, number, number],
        });
        return {
          bounding,
          x: bounding[0],
          y: bounding[1],
          w: bounding[2],
          h: bounding[3],
          text: String(b.translatedText || ""),
          originalText: String(b.originalText || ""),
          direction:
            b.orientation === "vertical" || b.orientation === "horizontal"
              ? b.orientation
              : "auto",
          isExtra: Boolean(b.isExtra),
          label: typeof b.label === "number" ? b.label : 1,
          fontScale: defaultScale,
          bgColor: colors.primary,
          textColor: colors.secondary,
          isSolidBg: !colors.isComplexBg,
          bgStyle: colors.isComplexBg ? "complex" : "solid",
        };
      });
    }

    const boxesToRender = req.includeEditableData
      ? boxesWithText
      : boxesWithText.filter((rawBox) => {
          const b = rawBox as {
            originalText?: unknown;
            translatedText?: unknown;
            untranslatedFallback?: boolean;
          };
          if (b.untranslatedFallback) return true;
          return !isIdenticalNormalizedText(b.originalText, b.translatedText);
        });

    if (boxesToRender.length > 0) {
      renderer.renderPageBoxes(
        ctx,
        boxesToRender,
        (b) => analyzeBoxColors(ctx, b),
        {
          dir: req.renderOpts.dir || "vertical",
          fontFamily: req.renderOpts.fontFamily || "default",
          customFont: req.renderOpts.customFont || "",
          fontScale: req.renderOpts.fontScale || 1.0,
          align: "center",
          isRtl: false,
        },
      );
    }

    // Use WebP (0.92) for smaller transfer payload with lossless-like text crispness; fallback to JPEG
    let renderedDataUrl = "";
    try {
      renderedDataUrl = canvas.toDataURL("image/webp", 0.92);
    } catch {
      renderedDataUrl = "";
    }
    if (!renderedDataUrl || !renderedDataUrl.startsWith("data:image/webp")) {
      renderedDataUrl = canvas.toDataURL("image/jpeg", 0.92);
    }

    return {
      ok: true,
      dataUrl: renderedDataUrl,
      boxCount: boxes.length,
      translatedCount: boxesToRender.length,
      elapsedMs: Math.round(performance.now() - t0),
      ...(editableBoxes ? { editableBoxes } : {}),
      ...(ocrRes.usage ? { usage: ocrRes.usage } : {}),
      ...(ocrRes.fromCache ? { fromCache: true } : {}),
    };
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    releaseJob();
  }
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage?.addListener) {
  chrome.runtime.onMessage.addListener((msg: unknown, _sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return false;
    const typed = msg as TranslateMangaRequest | PurgeMangaCacheRequest;

    if (typed.type === "byok_offscreen_translate_manga") {
      void handleTranslateManga(typed)
        .then((res) => sendResponse(res))
        .catch((err: unknown) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
      return true;
    }

    if (typed.type === "byok_offscreen_purge_manga_cache") {
      const vision = (globalThis as unknown as { BYOKMangaVision?: MangaVisionGlobal })
        .BYOKMangaVision;
      if (!vision?.purgeVisionCache) {
        sendResponse({ ok: true, removed: 0 });
        return false;
      }
      void vision
        .purgeVisionCache(typed.maxAgeMs ?? 0)
        .then((res) => sendResponse(res))
        .catch((err: unknown) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
      return true;
    }

    return false;
  });
}
