/**
 * Local 2x manga super-resolution engine (onnxruntime-web/webgpu + wasm fallback).
 *
 * Supported model tiers:
 * - artcnn-c4f32: 1-channel BT.709 Luma Y (193 KB), works on both WebGPU and WASM CPU.
 * - waifu2x-upconv7: 3-channel RGB (2.2 MB), requires WebGPU (auto-downgrades to artcnn-c4f32 on CPU).
 * - span-ludvae: 3-channel RGB (1.65 MB), requires WebGPU (auto-downgrades to artcnn-c4f32 on CPU).
 */

import * as ort from "onnxruntime-web/webgpu";
import type { MangaUpscaleModel } from "../shared/types";
import { runOrtSerialized } from "./ort-lock";

export type ActiveMangaUpscaleModel = Exclude<MangaUpscaleModel, "off">;
export type UpscaleBackend = "webgpu" | "wasm" | "none";
export type UpscaleSkipReason =
  | "too_small"
  | "already_hd"
  | "too_tall_webtoon"
  | "too_large";

export interface UpscaleModelSpec {
  id: ActiveMangaUpscaleModel;
  path: string;
  channels: 1 | 3;
  requiresWebGpu: boolean;
  tileSize: number;
  overlap: number;
}

export const UPSCALE_MODEL_SPECS: Readonly<
  Record<ActiveMangaUpscaleModel, UpscaleModelSpec>
> = {
  "artcnn-c4f32": {
    id: "artcnn-c4f32",
    path: "models/upscale/artcnn-c4f32-dn.onnx",
    channels: 1,
    requiresWebGpu: false,
    tileSize: 384,
    overlap: 16,
  },
  "waifu2x-upconv7": {
    id: "waifu2x-upconv7",
    path: "models/upscale/waifu2x-upconv7-art-n1.onnx",
    channels: 3,
    requiresWebGpu: true,
    tileSize: 384,
    overlap: 16,
  },
  "span-ludvae": {
    id: "span-ludvae",
    path: "models/upscale/span-hfa2k-ludvae.onnx",
    channels: 3,
    requiresWebGpu: true,
    tileSize: 384,
    overlap: 16,
  },
};

export interface UpscaleTile {
  inX: number;
  inY: number;
  inW: number;
  inH: number;
  outX: number;
  outY: number;
  cropX: number;
  cropY: number;
  cropW: number;
  cropH: number;
}

export interface UpscaleCanvasOptions {
  ignoreResolutionCap?: boolean;
}

export interface UpscaleResult {
  canvas: HTMLCanvasElement;
  upscaled: boolean;
  scale: 1 | 2;
  effectiveModel: MangaUpscaleModel;
  backend: UpscaleBackend;
  elapsedMs: number;
  downgradedFrom?: ActiveMangaUpscaleModel;
  skippedReason?: UpscaleSkipReason;
  error?: string;
}

interface ActiveSessionEntry {
  modelId: ActiveMangaUpscaleModel;
  backend: "webgpu" | "wasm";
  session: ort.InferenceSession;
}

// ITU-R BT.709 coefficients
const KR_709 = 0.2126;
const KG_709 = 0.7152;
const KB_709 = 0.0722;
const CB_SCALE = 2 * (1 - KB_709); // 1.8556
const CR_SCALE = 2 * (1 - KR_709); // 1.5748
const G_CB_COEFF = (KB_709 * CB_SCALE) / KG_709;
const G_CR_COEFF = (KR_709 * CR_SCALE) / KG_709;

let upscaleChain: Promise<unknown> = Promise.resolve();
let activeSession: ActiveSessionEntry | null = null;
let webgpuProbePromise: Promise<{ webgpuAvailable: boolean }> | null = null;
const webgpuFailedModels = new Set<ActiveMangaUpscaleModel>();

function runUpscaleSerialized<T>(fn: () => Promise<T>): Promise<T> {
  const next = upscaleChain.then(fn, fn);
  upscaleChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function clampByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

function clampUnit(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

export function shouldUpscaleCanvas(
  width: number,
  height: number,
  opts?: UpscaleCanvasOptions,
): { should: boolean; reason?: UpscaleSkipReason } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 32 || height < 32) {
    return { should: false, reason: "too_small" };
  }
  if (height > 3600 || height / Math.max(1, width) > 3.5) {
    return { should: false, reason: "too_tall_webtoon" };
  }
  if (width > 3600 || width * height > 6_000_000) {
    return { should: false, reason: "too_large" };
  }
  if (!opts?.ignoreResolutionCap && (width >= 1200 || width * height >= 1_800_000)) {
    return { should: false, reason: "already_hd" };
  }
  return { should: true };
}

export function computeUpscaleTiles(
  width: number,
  height: number,
  tileSize = 384,
  overlap = 16,
): UpscaleTile[] {
  if (width <= 0 || height <= 0) return [];
  const safeTile = Math.max(1, Math.floor(tileSize));
  const safeOverlap = Math.max(0, Math.floor(overlap));
  const tiles: UpscaleTile[] = [];

  for (let y0 = 0; y0 < height; y0 += safeTile) {
    const y1 = Math.min(height, y0 + safeTile);
    const inY = Math.max(0, y0 - safeOverlap);
    const inEndY = Math.min(height, y1 + safeOverlap);
    const inH = inEndY - inY;
    const cropY = (y0 - inY) * 2;
    const cropH = (y1 - y0) * 2;
    const outY = y0 * 2;

    for (let x0 = 0; x0 < width; x0 += safeTile) {
      const x1 = Math.min(width, x0 + safeTile);
      const inX = Math.max(0, x0 - safeOverlap);
      const inEndX = Math.min(width, x1 + safeOverlap);
      const inW = inEndX - inX;
      const cropX = (x0 - inX) * 2;
      const cropW = (x1 - x0) * 2;
      const outX = x0 * 2;

      tiles.push({
        inX,
        inY,
        inW,
        inH,
        outX,
        outY,
        cropX,
        cropY,
        cropW,
        cropH,
      });
    }
  }

  return tiles;
}

export function isNearlyGrayscaleImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): boolean {
  const safeW = Math.max(0, Math.floor(width));
  const maxRows = safeW > 0 ? Math.floor(data.length / (4 * safeW)) : 0;
  const safeH = Math.min(Math.max(0, Math.floor(height)), maxRows);
  if (safeW <= 0 || safeH <= 0) return true;

  const stepX = Math.max(1, Math.floor(safeW / 64));
  const stepY = Math.max(1, Math.floor(safeH / 64));
  let sampled = 0;
  let grayCount = 0;
  let vividCount = 0;

  for (let y = 0; y < safeH; y += stepY) {
    const rowOff = y * safeW;
    for (let x = 0; x < safeW; x += stepX) {
      const off = (rowOff + x) * 4;
      const r = data[off]!;
      const g = data[off + 1]!;
      const b = data[off + 2]!;
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      const chroma = maxC - minC;
      if (chroma <= 10) {
        grayCount++;
      } else if (chroma >= 40) {
        vividCount++;
      }
      sampled++;
    }
  }

  if (sampled <= 0) return true;
  if (vividCount / sampled >= 0.002) return false;
  return grayCount / sampled >= 0.98;
}

export function rgbToYcbcrBt709(
  r: number,
  g: number,
  b: number,
): [number, number, number] {
  const rf = clampUnit(r / 255);
  const gf = clampUnit(g / 255);
  const bf = clampUnit(b / 255);
  const y = KR_709 * rf + KG_709 * gf + KB_709 * bf;
  const cb = (bf - y) / CB_SCALE + 0.5;
  const cr = (rf - y) / CR_SCALE + 0.5;
  return [y, cb, cr];
}

export function ycbcrBt709ToRgb(
  y: number,
  cb: number,
  cr: number,
): [number, number, number] {
  const cb0 = cb - 0.5;
  const cr0 = cr - 0.5;
  const rf = y + CR_SCALE * cr0;
  const gf = y - G_CB_COEFF * cb0 - G_CR_COEFF * cr0;
  const bf = y + CB_SCALE * cb0;
  return [clampByte(rf * 255), clampByte(gf * 255), clampByte(bf * 255)];
}

function deepCloneValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => deepCloneValue(item)) as unknown as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = deepCloneValue(v);
    }
    return out as T;
  }
  return value;
}

export function scaleMangaBoxes<T extends Record<string, unknown>>(
  boxes: T[],
  factor: number,
): T[] {
  return boxes.map((box) => {
    const cloned = deepCloneValue(box) as Record<string, unknown>;
    if (Array.isArray(cloned.bounding) && cloned.bounding.length >= 4) {
      const [bx, by, bw, bh] = cloned.bounding;
      const sx = Math.round(Number(bx) * factor);
      const sy = Math.round(Number(by) * factor);
      const sw = Math.max(1, Math.round(Number(bw) * factor));
      const sh = Math.max(1, Math.round(Number(bh) * factor));
      cloned.bounding = [sx, sy, sw, sh];
      if (typeof cloned.area === "number") {
        cloned.area = sw * sh;
      }
    }
    if (Array.isArray(cloned.polygon)) {
      cloned.polygon = cloned.polygon.map((pt) => {
        if (Array.isArray(pt) && pt.length >= 2) {
          return [
            Math.round(Number(pt[0]) * factor),
            Math.round(Number(pt[1]) * factor),
          ];
        }
        return pt;
      });
    }
    return cloned as T;
  });
}

interface NavigatorWithGpu {
  gpu?: {
    requestAdapter?: () => Promise<{
      requestDevice?: () => Promise<{ destroy?: () => void } | null>;
    } | null>;
  };
}

export async function probeUpscaleRuntime(): Promise<{ webgpuAvailable: boolean }> {
  if (!webgpuProbePromise) {
    webgpuProbePromise = (async () => {
      try {
        const nav = (globalThis as unknown as { navigator?: NavigatorWithGpu })
          .navigator;
        const gpu = nav?.gpu;
        if (!gpu || typeof gpu.requestAdapter !== "function") {
          return { webgpuAvailable: false };
        }
        const adapter = await gpu.requestAdapter();
        if (!adapter) {
          return { webgpuAvailable: false };
        }
        if (typeof adapter.requestDevice === "function") {
          const device = await adapter.requestDevice();
          if (!device) {
            return { webgpuAvailable: false };
          }
          try {
            device.destroy?.();
          } catch {
            // ignore
          }
        }
        return { webgpuAvailable: true };
      } catch {
        return { webgpuAvailable: false };
      }
    })();
  }
  return webgpuProbePromise;
}

async function releaseActiveSession(): Promise<void> {
  const prev = activeSession;
  activeSession = null;
  if (!prev) return;
  try {
    await runOrtSerialized(async () => {
      await (prev.session as { release?: () => Promise<void> | void }).release?.();
    });
  } catch {
    // ignore release errors
  }
}

export async function releaseUpscalerSession(): Promise<void> {
  await runUpscaleSerialized(async () => {
    await releaseActiveSession();
  });
}

export async function resetUpscalerStateForTests(): Promise<void> {
  await releaseUpscalerSession();
  webgpuProbePromise = null;
  webgpuFailedModels.clear();
}

async function getOrCreateSession(
  modelId: ActiveMangaUpscaleModel,
  backend: "webgpu" | "wasm",
): Promise<ort.InferenceSession> {
  if (
    activeSession &&
    activeSession.modelId === modelId &&
    activeSession.backend === backend
  ) {
    return activeSession.session;
  }

  await releaseActiveSession();

  const spec = UPSCALE_MODEL_SPECS[modelId];
  const modelUrl =
    typeof chrome !== "undefined" && chrome.runtime?.getURL
      ? chrome.runtime.getURL(spec.path)
      : spec.path;
  const resp = await fetch(modelUrl);
  if (!resp.ok) {
    throw new Error(`Failed to fetch upscale model ${modelId} (${resp.status})`);
  }
  const buf = new Uint8Array(await resp.arrayBuffer());
  const session = await runOrtSerialized(() => {
    if (ort.env?.wasm) {
      if (typeof chrome !== "undefined" && chrome.runtime?.getURL) {
        ort.env.wasm.wasmPaths = chrome.runtime.getURL("wasm/");
      }
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
    }
    return ort.InferenceSession.create(buf, {
      executionProviders: [backend],
      graphOptimizationLevel: "all",
    });
  });

  activeSession = { modelId, backend, session };
  return session;
}

async function readTensorFloatData(tensor: ort.Tensor): Promise<ArrayLike<number>> {
  const withGetData = tensor as unknown as {
    getData?: () => Promise<ArrayLike<number>>;
    data?: ArrayLike<number>;
  };
  if (typeof withGetData.getData === "function") {
    return await withGetData.getData();
  }
  return withGetData.data as ArrayLike<number>;
}

function disposeTensorSafe(tensor: unknown): void {
  try {
    (tensor as { dispose?: () => void } | null | undefined)?.dispose?.();
  } catch {
    // ignore
  }
}

async function runTiledInference(
  srcCanvas: HTMLCanvasElement,
  srcData: Uint8ClampedArray,
  isGray: boolean,
  spec: UpscaleModelSpec,
  session: ort.InferenceSession,
): Promise<HTMLCanvasElement> {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const outW = w * 2;
  const outH = h * 2;

  const outCanvas = document.createElement("canvas");
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext("2d", { willReadFrequently: true });
  if (!outCtx) {
    outCanvas.width = 0;
    outCanvas.height = 0;
    throw new Error("Upscale output Canvas 2D context unavailable");
  }

  const inputName = session.inputNames?.[0] || "input";
  const outputName = session.outputNames?.[0] || "output";
  const tiles = computeUpscaleTiles(w, h, spec.tileSize, spec.overlap);

  try {
    if (spec.channels === 1) {
      const outLuma = new Float32Array(outW * outH);

      for (let ti = 0; ti < tiles.length; ti++) {
        const tile = tiles[ti]!;
        const plane = tile.inW * tile.inH;
        const inBuf = new Float32Array(plane);

        for (let ry = 0; ry < tile.inH; ry++) {
          const srcRow = (tile.inY + ry) * w + tile.inX;
          const dstRow = ry * tile.inW;
          for (let rx = 0; rx < tile.inW; rx++) {
            const sOff = (srcRow + rx) * 4;
            const r = srcData[sOff]! / 255;
            const g = srcData[sOff + 1]! / 255;
            const b = srcData[sOff + 2]! / 255;
            inBuf[dstRow + rx] = KR_709 * r + KG_709 * g + KB_709 * b;
          }
        }

        const inputTensor = new ort.Tensor("float32", inBuf, [
          1,
          1,
          tile.inH,
          tile.inW,
        ]);
        let outMap: ort.InferenceSession.OnnxValueMapType | null = null;
        try {
          const outData = await runOrtSerialized(async () => {
            outMap = await session.run({ [inputName]: inputTensor });
            const outTensor = outMap[outputName] ?? Object.values(outMap)[0];
            if (!outTensor) {
              throw new Error(`Upscale model ${spec.id} returned empty output`);
            }
            return readTensorFloatData(outTensor);
          });
          const tileOutW = tile.inW * 2;
          for (let ry = 0; ry < tile.cropH; ry++) {
            const srcRowOff = (tile.cropY + ry) * tileOutW + tile.cropX;
            const dstRowOff = (tile.outY + ry) * outW + tile.outX;
            for (let rx = 0; rx < tile.cropW; rx++) {
              outLuma[dstRowOff + rx] = outData[srcRowOff + rx]!;
            }
          }
        } finally {
          disposeTensorSafe(inputTensor);
          if (outMap) {
            for (const tensor of Object.values(outMap)) {
              disposeTensorSafe(tensor);
            }
          }
        }

        if (ti + 1 < tiles.length) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }

      const outImgData = outCtx.createImageData(outW, outH);
      const dst = outImgData.data;

      if (isGray) {
        const total = outW * outH;
        for (let p = 0; p < total; p++) {
          const yByte = clampByte(outLuma[p]! * 255);
          const o = p * 4;
          dst[o] = yByte;
          dst[o + 1] = yByte;
          dst[o + 2] = yByte;
          dst[o + 3] = 255;
        }
      } else {
        const chromaCanvas = document.createElement("canvas");
        chromaCanvas.width = outW;
        chromaCanvas.height = outH;
        try {
          const chromaCtx = chromaCanvas.getContext("2d", {
            willReadFrequently: true,
          });
          if (!chromaCtx) {
            throw new Error("Chroma upscale Canvas 2D context unavailable");
          }
          chromaCtx.imageSmoothingEnabled = true;
          chromaCtx.imageSmoothingQuality = "high";
          chromaCtx.drawImage(srcCanvas, 0, 0, w, h, 0, 0, outW, outH);
          const chromaData = chromaCtx.getImageData(0, 0, outW, outH).data;
          const total = outW * outH;
          for (let p = 0; p < total; p++) {
            const o = p * 4;
            const [, cb, cr] = rgbToYcbcrBt709(
              chromaData[o]!,
              chromaData[o + 1]!,
              chromaData[o + 2]!,
            );
            const [r, g, b] = ycbcrBt709ToRgb(clampUnit(outLuma[p]!), cb, cr);
            dst[o] = r;
            dst[o + 1] = g;
            dst[o + 2] = b;
            dst[o + 3] = chromaData[o + 3]!;
          }
        } finally {
          chromaCanvas.width = 0;
          chromaCanvas.height = 0;
        }
      }

      outCtx.putImageData(outImgData, 0, 0);
      return outCanvas;
    }

    // 3-channel RGB models (waifu2x-upconv7 / span-ludvae)
    const outImgData = outCtx.createImageData(outW, outH);
    const dst = outImgData.data;

    for (let ti = 0; ti < tiles.length; ti++) {
      const tile = tiles[ti]!;
      const plane = tile.inW * tile.inH;
      const inBuf = new Float32Array(3 * plane);

      for (let ry = 0; ry < tile.inH; ry++) {
        const srcRow = (tile.inY + ry) * w + tile.inX;
        const dstRow = ry * tile.inW;
        for (let rx = 0; rx < tile.inW; rx++) {
          const sOff = (srcRow + rx) * 4;
          const p = dstRow + rx;
          inBuf[p] = srcData[sOff]! / 255;
          inBuf[plane + p] = srcData[sOff + 1]! / 255;
          inBuf[plane * 2 + p] = srcData[sOff + 2]! / 255;
        }
      }

      const inputTensor = new ort.Tensor("float32", inBuf, [
        1,
        3,
        tile.inH,
        tile.inW,
      ]);
      let outMap: ort.InferenceSession.OnnxValueMapType | null = null;
      try {
        const outData = await runOrtSerialized(async () => {
          outMap = await session.run({ [inputName]: inputTensor });
          const outTensor = outMap[outputName] ?? Object.values(outMap)[0];
          if (!outTensor) {
            throw new Error(`Upscale model ${spec.id} returned empty output`);
          }
          return readTensorFloatData(outTensor);
        });
        const tileOutW = tile.inW * 2;
        const tileOutH = tile.inH * 2;
        const outPlane = tileOutW * tileOutH;

        for (let ry = 0; ry < tile.cropH; ry++) {
          const srcRowOff = (tile.cropY + ry) * tileOutW + tile.cropX;
          const dstRowOff = (tile.outY + ry) * outW + tile.outX;
          for (let rx = 0; rx < tile.cropW; rx++) {
            const sp = srcRowOff + rx;
            const rF = clampUnit(outData[sp]!);
            const gF = clampUnit(outData[outPlane + sp]!);
            const bF = clampUnit(outData[outPlane * 2 + sp]!);
            const dOff = (dstRowOff + rx) * 4;
            if (isGray) {
              const lum = clampByte(
                (KR_709 * rF + KG_709 * gF + KB_709 * bF) * 255,
              );
              dst[dOff] = lum;
              dst[dOff + 1] = lum;
              dst[dOff + 2] = lum;
              dst[dOff + 3] = 255;
            } else {
              dst[dOff] = clampByte(rF * 255);
              dst[dOff + 1] = clampByte(gF * 255);
              dst[dOff + 2] = clampByte(bF * 255);
              dst[dOff + 3] = 255;
            }
          }
        }
      } finally {
        disposeTensorSafe(inputTensor);
        if (outMap) {
          for (const tensor of Object.values(outMap)) {
            disposeTensorSafe(tensor);
          }
        }
      }

      if (ti + 1 < tiles.length) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    outCtx.putImageData(outImgData, 0, 0);
    return outCanvas;
  } catch (err) {
    outCanvas.width = 0;
    outCanvas.height = 0;
    throw err;
  }
}

export async function upscaleCanvas2x(
  srcCanvas: HTMLCanvasElement,
  modelId: MangaUpscaleModel,
  opts?: UpscaleCanvasOptions,
): Promise<UpscaleResult> {
  if (modelId === "off") {
    return {
      canvas: srcCanvas,
      upscaled: false,
      scale: 1,
      effectiveModel: "off",
      backend: "none",
      elapsedMs: 0,
    };
  }

  const t0 = performance.now();
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const check = shouldUpscaleCanvas(w, h, opts);
  if (!check.should) {
    return {
      canvas: srcCanvas,
      upscaled: false,
      scale: 1,
      effectiveModel: "off",
      backend: "none",
      elapsedMs: Math.round(performance.now() - t0),
      skippedReason: check.reason,
    };
  }

  const srcCtx = srcCanvas.getContext("2d", { willReadFrequently: true });
  if (!srcCtx) {
    throw new Error("Source Canvas 2D context unavailable");
  }
  const srcData = srcCtx.getImageData(0, 0, w, h).data;
  const isGray = isNearlyGrayscaleImageData(srcData, w, h);

  return runUpscaleSerialized(async (): Promise<UpscaleResult> => {
    const { webgpuAvailable } = await probeUpscaleRuntime();
    const requestedSpec = UPSCALE_MODEL_SPECS[modelId];
    const modelCanUseWebGpu = webgpuAvailable && !webgpuFailedModels.has(modelId);

    let effectiveModel: ActiveMangaUpscaleModel = modelId;
    let backend: "webgpu" | "wasm" = modelCanUseWebGpu ? "webgpu" : "wasm";
    let downgradedFrom: ActiveMangaUpscaleModel | undefined;

    if (requestedSpec.requiresWebGpu && !modelCanUseWebGpu) {
      effectiveModel = "artcnn-c4f32";
      backend =
        webgpuAvailable && !webgpuFailedModels.has("artcnn-c4f32")
          ? "webgpu"
          : "wasm";
      downgradedFrom = modelId;
    }

    const executeAttempt = async (
      attemptModel: ActiveMangaUpscaleModel,
      attemptBackend: "webgpu" | "wasm",
    ): Promise<HTMLCanvasElement> => {
      const session = await getOrCreateSession(attemptModel, attemptBackend);
      return runTiledInference(
        srcCanvas,
        srcData,
        isGray,
        UPSCALE_MODEL_SPECS[attemptModel],
        session,
      );
    };

    try {
      const outCanvas = await executeAttempt(effectiveModel, backend);
      return {
        canvas: outCanvas,
        upscaled: true,
        scale: 2,
        effectiveModel,
        backend,
        elapsedMs: Math.round(performance.now() - t0),
        ...(downgradedFrom ? { downgradedFrom } : {}),
      };
    } catch (firstErr) {
      if (backend !== "webgpu") {
        await releaseActiveSession();
        throw firstErr;
      }

      // Isolate WebGPU failure to this model so other models keep WebGPU acceleration.
      console.warn(
        `[BYOK Upscaler] WebGPU inference failed for "${effectiveModel}", falling back:`,
        firstErr,
      );
      await releaseActiveSession();
      webgpuFailedModels.add(effectiveModel);

      const fallbackModel: ActiveMangaUpscaleModel = "artcnn-c4f32";
      const fallbackDowngradedFrom =
        effectiveModel !== fallbackModel ? modelId : downgradedFrom;

      // If another model failed on WebGPU, try artcnn-c4f32 on WebGPU first if not failed; else WASM.
      if (
        effectiveModel !== fallbackModel &&
        webgpuAvailable &&
        !webgpuFailedModels.has(fallbackModel)
      ) {
        try {
          const outCanvas = await executeAttempt(fallbackModel, "webgpu");
          return {
            canvas: outCanvas,
            upscaled: true,
            scale: 2,
            effectiveModel: fallbackModel,
            backend: "webgpu",
            elapsedMs: Math.round(performance.now() - t0),
            ...(fallbackDowngradedFrom
              ? { downgradedFrom: fallbackDowngradedFrom }
              : {}),
          };
        } catch (gpuFallbackErr) {
          console.warn(
            `[BYOK Upscaler] WebGPU fallback failed for "${fallbackModel}", retrying on WASM:`,
            gpuFallbackErr,
          );
          await releaseActiveSession();
          webgpuFailedModels.add(fallbackModel);
        }
      }

      try {
        const outCanvas = await executeAttempt(fallbackModel, "wasm");
        return {
          canvas: outCanvas,
          upscaled: true,
          scale: 2,
          effectiveModel: fallbackModel,
          backend: "wasm",
          elapsedMs: Math.round(performance.now() - t0),
          ...(fallbackDowngradedFrom
            ? { downgradedFrom: fallbackDowngradedFrom }
            : {}),
        };
      } catch (fallbackErr) {
        await releaseActiveSession();
        throw fallbackErr;
      }
    }
  });
}
