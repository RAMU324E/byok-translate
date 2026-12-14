/**
 * MV3 Offscreen Document for local RT-DETR v4-s INT8 detection,
 * Big-3 Vision LLM translation (OpenAI / Claude / Gemini),
 * IndexedDB caching, and high-res Canvas manga rendering.
 */

import "../manga/manga-vision.js";
import "../manga/manga-renderer.js";
import { calcIoU, detectTextBoxes } from "../manga/detector";
import { detectWithCache, purgeDetectionCache } from "../manga/detection-cache";
import { configureMangaOrt, resolveMangaThreads } from "../manga/ort-runtime";
import {
  isIdenticalNormalizedText,
  isPageAlreadyTargetLanguage,
  type SameLangTextBox,
} from "../manga/same-lang";
import {
  probeUpscaleRuntime,
  scaleMangaBoxes,
  upscaleCanvas2x,
  type UpscaleResult,
} from "../manga/upscaler";
import type { MangaConfig, MangaUpscaleModel } from "../shared/types";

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
  upscaleModel?: MangaUpscaleModel;
}

interface TranslateMangaRequest {
  type: "byok_offscreen_translate_manga";
  cpuThreads?: MangaConfig["cpuThreads"];
  incognito?: boolean;
  imageDataUrl: string;
  preUpscaledDataUrl?: string;
  preUpscaledMeta?: {
    effectiveModel?: string;
    backend?: string;
    downgradedFrom?: string;
  };
  visionCfg: VisionCfg;
  renderOpts: RenderOptions;
  bypassCache?: boolean;
  includeEditableData?: boolean;
  skipSameLanguage?: boolean;
  maxOutputWidth?: number;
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

interface ProbeUpscaleRequest {
  type: "byok_offscreen_probe_upscale";
}

interface UpscaleMangaRequest {
  type: "byok_offscreen_upscale_manga";
  cpuThreads?: MangaConfig["cpuThreads"];
  imageDataUrl: string;
  upscaleModel: MangaUpscaleModel;
  ignoreResolutionCap?: boolean;
  maxOutputWidth?: number;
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
    incomplete?: boolean;
  }>;
  purgeVisionCache(maxAgeMs?: number): Promise<{ ok: boolean; removed: number; error?: string }>;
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

function resolveEffectiveMaxWidth(
  origWidth: number,
  maxOutputWidth?: number,
): number | null {
  if (
    typeof maxOutputWidth !== "number" ||
    !Number.isFinite(maxOutputWidth) ||
    maxOutputWidth <= 0
  ) {
    return null;
  }
  // Never shrink below the original image width; only cap oversized 2x output (SSAA supersampling)
  return Math.max(Math.round(maxOutputWidth), origWidth);
}

function downsampleCanvasToMaxWidth(
  src: HTMLCanvasElement,
  origWidth: number,
  maxOutputWidth?: number,
): HTMLCanvasElement {
  const effectiveMax = resolveEffectiveMaxWidth(origWidth, maxOutputWidth);
  if (!effectiveMax || src.width <= effectiveMax) {
    return src;
  }
  const outW = effectiveMax;
  const outH = Math.max(1, Math.round((src.height * outW) / src.width));
  const outCanvas = document.createElement("canvas");
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext("2d", { willReadFrequently: true });
  if (!outCtx) {
    outCanvas.width = 0;
    outCanvas.height = 0;
    return src;
  }
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = "high";
  outCtx.drawImage(src, 0, 0, outW, outH);
  return outCanvas;
}

function encodeCanvasToDataUrl(canvas: HTMLCanvasElement): string {
  // Use WebP (0.88) to cut 2x payload/decode overhead while preserving text & line sharpness; fallback to JPEG
  let dataUrl: string;
  try {
    dataUrl = canvas.toDataURL("image/webp", 0.88);
  } catch {
    dataUrl = "";
  }
  if (!dataUrl || !dataUrl.startsWith("data:image/webp")) {
    dataUrl = canvas.toDataURL("image/jpeg", 0.88);
  }
  return dataUrl;
}

async function handleTranslateManga(req: TranslateMangaRequest) {
  const t0 = performance.now();
  const releaseJob = await acquireOffscreenJobSlot();
  let canvas: HTMLCanvasElement | null = null;
  let upscaledCanvas: HTMLCanvasElement | null = null;
  try {
    const decoded = await decodeImageToCanvas(req.imageDataUrl);
    canvas = decoded.canvas;
    const ctx = decoded.ctx;

    configureMangaOrt(req.cpuThreads);
    const bypassCache = Boolean(req.bypassCache || req.meta?.bypassCache);
    const boxes = await detectWithCache(
      req.imageDataUrl,
      () => detectTextBoxes(decoded.canvas, 0.35),
      { bypassCache, incognito: req.incognito },
    );
    const vision = (globalThis as unknown as { BYOKMangaVision?: MangaVisionGlobal })
      .BYOKMangaVision;
    const renderer = (
      globalThis as unknown as { BYOKMangaRenderer?: MangaRendererGlobal }
    ).BYOKMangaRenderer;
    if (!vision || !renderer) {
      throw new Error("Manga vision/renderer runtime not loaded");
    }

    const requestedUpscale: MangaUpscaleModel = req.renderOpts.upscaleModel || "off";
    const ocrPromise = vision.runMangaOcrPipeline(ctx, boxes, calcIoU, {
      ...(req.meta ?? {}),
      incognito: req.incognito,
      ...(bypassCache ? { bypassCache: true } : {}),
      visionCfg: req.visionCfg,
    });
    const runFreshUpscale = (): Promise<UpscaleResult> =>
      upscaleCanvas2x(canvas!, requestedUpscale).catch((err: unknown) => ({
        canvas: canvas!,
        upscaled: false,
        scale: 1 as const,
        effectiveModel: "off" as const,
        backend: "none" as const,
        elapsedMs: 0,
        error: err instanceof Error ? err.message : String(err),
      }));

    let reusableBase: string | undefined;
    const resolvePreUpscaledOrRun = async (): Promise<UpscaleResult> => {
      if (
        typeof req.preUpscaledDataUrl === "string" &&
        req.preUpscaledDataUrl.startsWith("data:image/")
      ) {
        let preCanvas: HTMLCanvasElement | null = null;
        try {
          const decodedPre = await decodeImageToCanvas(req.preUpscaledDataUrl);
          preCanvas = decodedPre.canvas;
          const expectedMax = req.includeEditableData
            ? null
            : resolveEffectiveMaxWidth(canvas!.width, req.maxOutputWidth);
          const expectedW = expectedMax
            ? Math.min(canvas!.width * 2, expectedMax)
            : canvas!.width * 2;
          const expectedH = Math.max(
            1,
            Math.round((canvas!.height * expectedW) / canvas!.width),
          );
          const matchesFull2x =
            preCanvas.width === canvas!.width * 2 &&
            preCanvas.height === canvas!.height * 2;
          const matchesCapped =
            preCanvas.width === expectedW &&
            Math.abs(preCanvas.height - expectedH) <= 2;
          if (matchesFull2x || matchesCapped) {
            reusableBase = req.preUpscaledDataUrl;
            const meta = req.preUpscaledMeta;
            const effectiveModel =
              meta?.effectiveModel === "artcnn-c4f32" ||
              meta?.effectiveModel === "waifu2x-upconv7" ||
              meta?.effectiveModel === "span-ludvae"
                ? meta.effectiveModel
                : requestedUpscale;
            const backend =
              meta?.backend === "webgpu" || meta?.backend === "wasm"
                ? meta.backend
                : "wasm";
            const downgradedFrom =
              meta?.downgradedFrom === "artcnn-c4f32" ||
              meta?.downgradedFrom === "waifu2x-upconv7" ||
              meta?.downgradedFrom === "span-ludvae"
                ? meta.downgradedFrom
                : undefined;
            return {
              canvas: preCanvas,
              upscaled: true,
              scale: 2,
              effectiveModel,
              backend,
              elapsedMs: 0,
              ...(downgradedFrom ? { downgradedFrom } : {}),
            };
          }
          preCanvas.width = 0;
          preCanvas.height = 0;
          preCanvas = null;
        } catch {
          if (preCanvas) {
            preCanvas.width = 0;
            preCanvas.height = 0;
          }
        }
      }
      return runFreshUpscale();
    };

    const upscalePromise: Promise<UpscaleResult | null> =
      requestedUpscale !== "off"
        ? resolvePreUpscaledOrRun()
        : Promise.resolve(null);

    const [ocrSettled, upscaleSettled] = await Promise.allSettled([
      ocrPromise,
      upscalePromise,
    ]);
    const upscaleRes =
      upscaleSettled.status === "fulfilled" ? upscaleSettled.value : null;
    if (upscaleRes?.upscaled && upscaleRes.canvas !== canvas) {
      upscaledCanvas = upscaleRes.canvas;
    }
    if (ocrSettled.status === "rejected") {
      throw ocrSettled.reason;
    }
    const ocrRes = ocrSettled.value;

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
      !ocrRes.incomplete &&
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

    const isUpscaled = Boolean(upscaleRes?.upscaled && upscaledCanvas);
    if (isUpscaled && upscaledCanvas && !req.includeEditableData) {
      const converged = downsampleCanvasToMaxWidth(
        upscaledCanvas,
        canvas.width,
        req.maxOutputWidth,
      );
      if (converged !== upscaledCanvas) {
        reusableBase = undefined;
        upscaledCanvas.width = 0;
        upscaledCanvas.height = 0;
        upscaledCanvas = converged;
      }
    }
    const targetCanvas = isUpscaled ? upscaledCanvas! : canvas;
    const targetCtx = isUpscaled
      ? targetCanvas.getContext("2d", { willReadFrequently: true })
      : ctx;
    if (!targetCtx) {
      throw new Error("Target canvas 2D context unavailable");
    }
    const boxScale = isUpscaled ? targetCanvas.width / canvas.width : 1;

    const workingBoxes =
      isUpscaled && boxScale !== 1
        ? scaleMangaBoxes(boxesWithText, boxScale)
        : boxesWithText;

    let upscaledBaseDataUrl: string | undefined;
    if (req.includeEditableData && isUpscaled && workingBoxes.length > 0) {
      upscaledBaseDataUrl = reusableBase ?? encodeCanvasToDataUrl(targetCanvas);
    }

    // Snapshot editable box metadata & pristine colors BEFORE renderPageBoxes mutates canvas pixels
    let editableBoxes: Array<Record<string, unknown>> | undefined;
    if (req.includeEditableData) {
      const defaultScale = req.renderOpts.fontScale || 1.0;
      editableBoxes = workingBoxes.map((rawBox) => {
        const b = rawBox as {
          bounding?: [number, number, number, number];
          translatedText?: string;
          originalText?: string;
          orientation?: string;
          isExtra?: boolean;
          label?: number;
        };
        const bounding = Array.isArray(b.bounding) ? b.bounding : [0, 0, 0, 0];
        const colors = analyzeBoxColors(targetCtx, {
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
      ? workingBoxes
      : workingBoxes.filter((rawBox) => {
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
        targetCtx,
        boxesToRender,
        (b) => analyzeBoxColors(targetCtx, b),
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

    // Studio already uses the wordless result as its editable base.
    // Only reuse original formats that are safe for chapter export.
    const original = !isUpscaled && /^data:image\/(?:png|jpe?g|webp);base64,/i.test(req.imageDataUrl)
      ? req.imageDataUrl
      : undefined;
    const renderedDataUrl = boxesToRender.length
      ? encodeCanvasToDataUrl(targetCanvas)
      : reusableBase ?? original ?? encodeCanvasToDataUrl(targetCanvas);

    return {
      ok: true,
      dataUrl: renderedDataUrl,
      boxCount: boxes.length,
      translatedCount: boxesToRender.length,
      elapsedMs: Math.round(performance.now() - t0),
      upscaled: isUpscaled,
      ...(upscaleRes ? { upscaleModelUsed: upscaleRes.effectiveModel } : {}),
      ...(upscaleRes ? { upscaleBackend: upscaleRes.backend } : {}),
      ...(upscaleRes?.downgradedFrom
        ? { upscaleDowngradedFrom: upscaleRes.downgradedFrom }
        : {}),
      ...(upscaledBaseDataUrl ? { upscaledBaseDataUrl } : {}),
      ...(editableBoxes ? { editableBoxes } : {}),
      ...(ocrRes.incomplete ? { incomplete: true } : {}),
      ...(ocrRes.usage ? { usage: ocrRes.usage } : {}),
      ...(ocrRes.fromCache ? { fromCache: true } : {}),
    };
  } finally {
    if (upscaledCanvas && upscaledCanvas !== canvas) {
      upscaledCanvas.width = 0;
      upscaledCanvas.height = 0;
    }
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    releaseJob();
  }
}

async function handleUpscaleMangaOnly(req: UpscaleMangaRequest) {
  const t0 = performance.now();
  const releaseJob = await acquireOffscreenJobSlot();
  let canvas: HTMLCanvasElement | null = null;
  let upscaledCanvas: HTMLCanvasElement | null = null;
  try {
    configureMangaOrt(req.cpuThreads);
    const decoded = await decodeImageToCanvas(req.imageDataUrl);
    canvas = decoded.canvas;
    const res = await upscaleCanvas2x(canvas, req.upscaleModel || "off", {
      ignoreResolutionCap: req.ignoreResolutionCap,
    });
    if (res.canvas !== canvas) {
      upscaledCanvas = res.canvas;
    }
    if (res.upscaled && upscaledCanvas) {
      const converged = downsampleCanvasToMaxWidth(
        upscaledCanvas,
        canvas.width,
        req.maxOutputWidth,
      );
      if (converged !== upscaledCanvas) {
        upscaledCanvas.width = 0;
        upscaledCanvas.height = 0;
        upscaledCanvas = converged;
      }
    }
    const finalCanvas = upscaledCanvas ?? res.canvas;
    const dataUrl = res.upscaled ? encodeCanvasToDataUrl(finalCanvas) : "";
    return {
      ok: true,
      dataUrl,
      upscaled: res.upscaled,
      scale: res.scale,
      effectiveModel: res.effectiveModel,
      backend: res.backend,
      ...(res.downgradedFrom ? { downgradedFrom: res.downgradedFrom } : {}),
      ...(res.skippedReason ? { skippedReason: res.skippedReason } : {}),
      elapsedMs: Math.round(performance.now() - t0),
    };
  } finally {
    if (upscaledCanvas && upscaledCanvas !== canvas) {
      upscaledCanvas.width = 0;
      upscaledCanvas.height = 0;
    }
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
    const typed = msg as
      | TranslateMangaRequest
      | PurgeMangaCacheRequest
      | ProbeUpscaleRequest
      | UpscaleMangaRequest;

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

    if (typed.type === "byok_offscreen_probe_upscale") {
      void probeUpscaleRuntime()
        .then((res) => sendResponse({ ok: true, ...res, autoThreads: resolveMangaThreads(0) }))
        .catch((err: unknown) =>
          sendResponse({
            ok: false,
            webgpuAvailable: false,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
      return true;
    }

    if (typed.type === "byok_offscreen_upscale_manga") {
      void handleUpscaleMangaOnly(typed)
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
      const maxAgeMs = typed.maxAgeMs ?? 0;
      void Promise.all([
        vision?.purgeVisionCache?.(maxAgeMs) ??
          { ok: false, removed: 0, error: "Manga vision cache unavailable" },
        purgeDetectionCache(maxAgeMs),
      ])
        .then(([res]) => sendResponse(res))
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
