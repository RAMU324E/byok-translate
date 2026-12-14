/**
 * Clean RT-DETR v4-s INT8 local manga text-region detector (onnxruntime-web/wasm).
 * - Model: public/models/detector-v4-s-int8.onnx
 * - Classes: 0 = bubble contour (skipped), 1 = text_bubble, 2 = text_free
 * - Tall webtoon images (H > W * 1.85 && H > 1400) use a 1:1.45 sliding window
 *   with 30% overlap and edge-clipped fragment deduplication.
 */

import * as ort from "onnxruntime-web/webgpu";
import { runOrtSerialized } from "./ort-lock";
import { configureMangaOrt } from "./ort-runtime";

export interface DetectedBox {
  label: number;
  probability: number;
  area: number;
  bounding: [number, number, number, number];
  recoveredRow?: boolean;
  rowAnchor?: number;
}

const INPUT_SIZE = 640;
const MAX_WEBTOON_TILES = 64;
const MIN_TILE_OVERLAP = 64;
let sessionPromise: Promise<ort.InferenceSession> | null = null;

export function computeSlidingWindowTiles(
  w: number,
  h: number,
): { winH: number; step: number; tileYs: number[] } {
  let winH = Math.min(h, Math.max(Math.round(w * 1.45), 960));
  const minOverlap = Math.min(MIN_TILE_OVERLAP, Math.max(0, Math.floor(winH / 4)));
  let overlap = Math.max(minOverlap, Math.min(Math.round(winH * 0.3), 400));
  let idealStep = Math.max(1, winH - overlap);
  const rawTileCount = Math.ceil(Math.max(0, h - winH) / idealStep) + 1;

  if (rawTileCount > MAX_WEBTOON_TILES) {
    // Expand winH slightly when needed so MAX_WEBTOON_TILES still guarantees >= minOverlap (0 blind gaps)
    const minWinHForCap = Math.ceil(
      (h + (MAX_WEBTOON_TILES - 1) * minOverlap) / MAX_WEBTOON_TILES,
    );
    winH = Math.min(h, Math.max(winH, minWinHForCap));
    overlap = Math.max(minOverlap, Math.min(Math.round(winH * 0.3), 400));
    idealStep = Math.max(1, winH - overlap);
  }

  const maxStep = Math.max(1, winH - minOverlap);
  const step = Math.min(
    maxStep,
    Math.max(idealStep, Math.ceil(Math.max(0, h - winH) / Math.max(1, MAX_WEBTOON_TILES - 1))),
  );

  const tileYs: number[] = [];
  for (let y = 0; y < h; y += step) {
    const wy = Math.min(y, Math.max(0, h - winH));
    if (tileYs.length && tileYs[tileYs.length - 1] === wy) break;
    tileYs.push(wy);
    if (wy + winH >= h) break;
  }
  return { winH, step, tileYs };
}

export async function getDetectorSession(): Promise<ort.InferenceSession> {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const modelUrl = chrome.runtime.getURL("models/detector-v4-s-int8.onnx");
      const resp = await fetch(modelUrl);
      if (!resp.ok) {
        throw new Error(`Failed to fetch RT-DETR model (${resp.status})`);
      }
      const buf = new Uint8Array(await resp.arrayBuffer());
      return runOrtSerialized(() => {
        configureMangaOrt();
        return ort.InferenceSession.create(buf, {
          executionProviders: ["wasm"],
          graphOptimizationLevel: "all",
        });
      });
    })().catch((err) => {
      sessionPromise = null;
      throw err;
    });
  }
  return sessionPromise;
}

export async function releaseDetectorSession(): Promise<void> {
  const pending = sessionPromise;
  sessionPromise = null;
  if (!pending) return;
  try {
    const session = await pending;
    await (session as unknown as { release?: () => Promise<void> }).release?.();
  } catch {
    // ignore release errors
  }
}

export function calcIoU(
  boxA: readonly [number, number, number, number],
  boxB: readonly [number, number, number, number],
): number {
  const [ax, ay, aw, ah] = boxA;
  const [bx, by, bw, bh] = boxB;
  const ix1 = Math.max(ax, bx);
  const iy1 = Math.max(ay, by);
  const ix2 = Math.min(ax + aw, bx + bw);
  const iy2 = Math.min(ay + ah, by + bh);
  if (ix2 <= ix1 || iy2 <= iy1) return 0;
  const inter = (ix2 - ix1) * (iy2 - iy1);
  const areaA = Math.max(1, aw * ah);
  const areaB = Math.max(1, bw * bh);
  return inter / (areaA + areaB - inter);
}

export function nmsBoxes(
  boxes: DetectedBox[],
  iouThreshold = 0.35,
): DetectedBox[] {
  const sorted = [...boxes].sort((a, b) => b.probability - a.probability);
  const kept: DetectedBox[] = [];
  for (const cand of sorted) {
    const [cx, cy, cw, ch] = cand.bounding;
    const cArea = Math.max(1, cw * ch);
    const suppressed = kept.some((k) => {
      const iou = calcIoU(cand.bounding, k.bounding);
      if (iou >= iouThreshold) return true;
      const [kx, ky, kw, kh] = k.bounding;
      const ix1 = Math.max(cx, kx);
      const iy1 = Math.max(cy, ky);
      const ix2 = Math.min(cx + cw, kx + kw);
      const iy2 = Math.min(cy + ch, ky + kh);
      if (ix2 <= ix1 || iy2 <= iy1) return false;
      const inter = (ix2 - ix1) * (iy2 - iy1);
      const minArea = Math.min(cArea, Math.max(1, kw * kh));
      return inter / minArea >= 0.72;
    });
    if (!suppressed) kept.push(cand);
  }
  return kept;
}

// Repeated headings and list rows can fall below the free-text threshold.
// Use only original detections as anchors. Never let a weak box displace one.
export function recoverAlignedRows(
  kept: DetectedBox[],
  candidates: DetectedBox[],
  w: number,
  h: number,
  rgb: Float32Array,
): DetectedBox[] {
  if (!candidates.length || kept.length > 10) return kept;
  const anchors = kept.filter(({ label, bounding: [, , bw, bh] }) =>
    label === 2 && bw >= 0.3 * w && bw >= 4 * bh,
  );
  if (anchors.length < 2) return kept;

  const plane = INPUT_SIZE * INPUT_SIZE;
  const result = [...kept];
  for (const row of candidates.sort((a, b) => b.probability - a.probability)) {
    const [x, y, bw, bh] = row.bounding;
    const aligned = anchors.find(({ bounding: [ax, ay, aw, ah] }) =>
      Math.abs(ax - x) <= Math.min(aw, bw) * 0.05 &&
      Math.min(aw, bw) >= Math.max(aw, bw) * 0.85 &&
      Math.min(ah, bh) >= Math.max(ah, bh) * 0.7 &&
      Math.abs(ay - y) <= Math.max(ah, bh) * 3,
    );
    if (!aligned || result.some((b) => calcIoU(b.bounding, row.bounding) > 0)) continue;

    // Reuse the detector input. Require broken strokes across the row, not
    // just blank paper, sparse grid lines or one isolated illustration.
    const left = Math.round(x * INPUT_SIZE / w);
    const right = Math.round((x + bw) * INPUT_SIZE / w);
    const top = Math.round(y * INPUT_SIZE / h);
    const bottom = Math.round((y + bh) * INPUT_SIZE / h);
    if (bottom - top < 8) continue;
    let textLines = 0;
    for (let py = top; py < bottom; py++) {
      let runs = 0;
      let dark = false;
      let first = right;
      let last = left;
      for (let px = left; px < right; px++) {
        const i = py * INPUT_SIZE + px;
        const ink = rgb[i]! + rgb[i + plane]! + rgb[i + 2 * plane]! < 1.5;
        if (ink && !dark) {
          if (runs === 0) first = px;
          last = px;
          runs++;
        }
        dark = ink;
      }
      if (runs >= (right - left) / 24 && last - first >= (right - left) * 0.6) textLines++;
    }
    // Uniform stripes or halftone fill the entire height, unlike separate glyphs.
    if (textLines < (bottom - top) / 3 || textLines > (bottom - top) * 0.85) continue;
    result.push({ ...row, recoveredRow: true, rowAnchor: kept.indexOf(aligned) });
    if (result.length >= kept.length + 2) break;
  }
  return result;
}

export async function detectTextBoxes(
  sourceCanvas: HTMLCanvasElement,
  baseThreshold = 0.35,
): Promise<DetectedBox[]> {
  const session = await getDetectorSession();
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  if (w < 8 || h < 8) return [];

  const tileCanvas = document.createElement("canvas");
  tileCanvas.width = INPUT_SIZE;
  tileCanvas.height = INPUT_SIZE;
  const tileCtx = tileCanvas.getContext("2d", { willReadFrequently: true });
  if (!tileCtx) {
    tileCanvas.width = 0;
    tileCanvas.height = 0;
    return [];
  }

  interface RawDet extends DetectedBox {
    edgeClipped: boolean;
  }

  const plane = INPUT_SIZE * INPUT_SIZE;
  const f32 = new Float32Array(3 * plane);
  const rowCandidates: DetectedBox[] = [];

  const runTile = async (
    winY: number,
    winH: number,
    isTop: boolean,
    isBot: boolean,
  ): Promise<RawDet[]> => {
    tileCtx.clearRect(0, 0, INPUT_SIZE, INPUT_SIZE);
    tileCtx.drawImage(
      sourceCanvas,
      0,
      winY,
      w,
      winH,
      0,
      0,
      INPUT_SIZE,
      INPUT_SIZE,
    );
    const px = tileCtx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data;
    for (let p = 0; p < plane; p++) {
      const off = p * 4;
      f32[p] = px[off]! / 255;
      f32[plane + p] = px[off + 1]! / 255;
      f32[plane * 2 + p] = px[off + 2]! / 255;
    }

    const imgTensor = new ort.Tensor("float32", f32, [
      1,
      3,
      INPUT_SIZE,
      INPUT_SIZE,
    ]);
    const sizeTensor = new ort.Tensor(
      "int64",
      new BigInt64Array([BigInt(w), BigInt(winH)]),
      [1, 2],
    );

    let out: ort.InferenceSession.OnnxValueMapType | null = null;
    try {
      out = await runOrtSerialized(() =>
        session.run({
          images: imgTensor,
          orig_target_sizes: sizeTensor,
        }),
      );

      const labels = out.labels?.data as ArrayLike<number | bigint> | undefined;
      const boxes = out.boxes?.data as ArrayLike<number> | undefined;
      const scores = out.scores?.data as ArrayLike<number> | undefined;
      if (!labels || !boxes || !scores) return [];

      const res: RawDet[] = [];
      for (let i = 0; i < scores.length; i++) {
        const lbl = Number(labels[i]);
        const score = Number(scores[i]);
        if (lbl === 0) continue; // skip outer bubble contour
        const lx1 = Math.max(0, Math.min(w - 1, Math.round(boxes[i * 4]!)));
        const ly1 = Math.max(
          0,
          Math.min(winH - 1, Math.round(boxes[i * 4 + 1]!)),
        );
        const lx2 = Math.max(lx1 + 1, Math.min(w, Math.round(boxes[i * 4 + 2]!)));
        const ly2 = Math.max(
          ly1 + 1,
          Math.min(winH, Math.round(boxes[i * 4 + 3]!)),
        );
        const bw = lx2 - lx1;
        const bh = ly2 - ly1;
        if (bw < 6 || bh < 6) continue;

        const freeThr = bw * bh >= 2000 || Math.max(bw, bh) >= 80 ? 0.36 : 0.48;
        const thr =
          lbl === 2 ? Math.max(baseThreshold, freeThr) : Math.max(baseThreshold, 0.35);
        if (score < thr) {
          if (isTop && isBot && baseThreshold <= 0.35 && lbl === 2 && score >= 0.16 &&
            bw >= 0.3 * w && bw >= 4 * bh) {
            rowCandidates.push({ label: lbl, probability: score, area: bw * bh, bounding: [lx1, ly1, bw, bh] });
          }
          continue;
        }

        const edgeClipped =
          (!isTop && ly1 <= 12) || (!isBot && ly2 >= winH - 12);
        res.push({
          label: lbl,
          probability: score,
          area: bw * bh,
          edgeClipped,
          bounding: [lx1, winY + ly1, bw, bh],
        });
      }
      return res;
    } finally {
      (imgTensor as { dispose?: () => void }).dispose?.();
      (sizeTensor as { dispose?: () => void }).dispose?.();
      if (out) {
        for (const tensor of Object.values(out)) {
          (tensor as { dispose?: () => void } | undefined)?.dispose?.();
        }
      }
    }
  };

  let collected: DetectedBox[] = [];
  try {
    if (h > w * 1.85 && h > 1400) {
      const { winH, tileYs } = computeSlidingWindowTiles(w, h);

      const raw: RawDet[] = [];
      for (let ti = 0; ti < tileYs.length; ti++) {
        const wy = tileYs[ti]!;
        const wh = Math.min(winH, h - wy);
        const tileBoxes = await runTile(wy, wh, wy === 0, wy + wh >= h);
        raw.push(...tileBoxes);
        if (ti + 1 < tileYs.length) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }

      const intact = raw.filter((b) => !b.edgeClipped);
      for (const b of raw) {
        if (b.edgeClipped) {
          const [bx, by, bw, bh] = b.bounding;
          const replaced = intact.some((g) => {
            const [gx, gy, gw, gh] = g.bounding;
            const ix1 = Math.max(bx, gx);
            const iy1 = Math.max(by, gy);
            const ix2 = Math.min(bx + bw, gx + gw);
            const iy2 = Math.min(by + bh, gy + gh);
            if (ix2 <= ix1 || iy2 <= iy1) return false;
            const inter = (ix2 - ix1) * (iy2 - iy1);
            return inter / Math.max(1, Math.min(bw * bh, gw * gh)) >= 0.18;
          });
          if (replaced) continue;
        }
        collected.push({
          label: b.label,
          probability: b.probability,
          area: b.area,
          bounding: b.bounding,
        });
      }
    } else {
      const single = await runTile(0, h, true, true);
      collected = single.map((b) => ({
        label: b.label,
        probability: b.probability,
        area: b.area,
        bounding: b.bounding,
      }));
    }
  } finally {
    tileCanvas.width = 0;
    tileCanvas.height = 0;
  }
  return recoverAlignedRows(nmsBoxes(collected, 0.35), rowCandidates, w, h, f32);
}
