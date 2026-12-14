// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ortState = vi.hoisted(() => ({
  createMock: vi.fn(),
  env: {
    wasm: {
      wasmPaths: "",
      numThreads: 0,
      proxy: true,
    },
  },
}));

vi.mock("onnxruntime-web/webgpu", () => {
  class MockTensor {
    type: string;
    data: Float32Array;
    dims: number[];
    dispose = vi.fn();

    constructor(type: string, data: Float32Array, dims: number[]) {
      this.type = type;
      this.data = data;
      this.dims = dims;
    }
  }

  return {
    env: ortState.env,
    Tensor: MockTensor,
    InferenceSession: {
      create: ortState.createMock,
    },
  };
});

import { runOrtSerialized } from "./ort-lock";
import {
  UPSCALE_MODEL_SPECS,
  computeUpscaleTiles,
  isNearlyGrayscaleImageData,
  probeUpscaleRuntime,
  resetUpscalerStateForTests,
  rgbToYcbcrBt709,
  scaleMangaBoxes,
  shouldUpscaleCanvas,
  upscaleCanvas2x,
  ycbcrBt709ToRgb,
} from "./upscaler";

interface MemoryCanvasBacking {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

function installMemoryCanvasMock(): WeakMap<HTMLCanvasElement, MemoryCanvasBacking> {
  const store = new WeakMap<HTMLCanvasElement, MemoryCanvasBacking>();

  const ensureBacking = (canvas: HTMLCanvasElement): MemoryCanvasBacking => {
    const w = Math.max(0, canvas.width);
    const h = Math.max(0, canvas.height);
    let b = store.get(canvas);
    if (!b || b.width !== w || b.height !== h) {
      b = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
      store.set(canvas, b);
    }
    return b;
  };

  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
    kind: string,
  ) {
    if (kind !== "2d") return null;
    const canvas = this;
    const ctx = {
      canvas,
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      createImageData(w: number, h: number) {
        return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
      },
      getImageData(sx: number, sy: number, sw: number, sh: number) {
        const b = ensureBacking(canvas);
        const out = new Uint8ClampedArray(sw * sh * 4);
        for (let y = 0; y < sh; y++) {
          for (let x = 0; x < sw; x++) {
            const srcX = sx + x;
            const srcY = sy + y;
            if (srcX >= 0 && srcX < b.width && srcY >= 0 && srcY < b.height) {
              const sOff = (srcY * b.width + srcX) * 4;
              const dOff = (y * sw + x) * 4;
              out[dOff] = b.data[sOff]!;
              out[dOff + 1] = b.data[sOff + 1]!;
              out[dOff + 2] = b.data[sOff + 2]!;
              out[dOff + 3] = b.data[sOff + 3]!;
            }
          }
        }
        return { width: sw, height: sh, data: out };
      },
      putImageData(img: { width: number; height: number; data: Uint8ClampedArray }, dx: number, dy: number) {
        const b = ensureBacking(canvas);
        for (let y = 0; y < img.height; y++) {
          for (let x = 0; x < img.width; x++) {
            const dstX = dx + x;
            const dstY = dy + y;
            if (dstX >= 0 && dstX < b.width && dstY >= 0 && dstY < b.height) {
              const sOff = (y * img.width + x) * 4;
              const dOff = (dstY * b.width + dstX) * 4;
              b.data[dOff] = img.data[sOff]!;
              b.data[dOff + 1] = img.data[sOff + 1]!;
              b.data[dOff + 2] = img.data[sOff + 2]!;
              b.data[dOff + 3] = img.data[sOff + 3]!;
            }
          }
        }
      },
      drawImage(
        src: HTMLCanvasElement,
        sx: number,
        sy: number,
        sw: number,
        sh: number,
        dx: number,
        dy: number,
        dw: number,
        dh: number,
      ) {
        const sb = ensureBacking(src);
        const db = ensureBacking(canvas);
        for (let y = 0; y < dh; y++) {
          const srcY = Math.min(sb.height - 1, Math.max(0, sy + Math.floor((y * sh) / Math.max(1, dh))));
          for (let x = 0; x < dw; x++) {
            const srcX = Math.min(sb.width - 1, Math.max(0, sx + Math.floor((x * sw) / Math.max(1, dw))));
            const dstX = dx + x;
            const dstY = dy + y;
            if (dstX >= 0 && dstX < db.width && dstY >= 0 && dstY < db.height) {
              const sOff = (srcY * sb.width + srcX) * 4;
              const dOff = (dstY * db.width + dstX) * 4;
              db.data[dOff] = sb.data[sOff]!;
              db.data[dOff + 1] = sb.data[sOff + 1]!;
              db.data[dOff + 2] = sb.data[sOff + 2]!;
              db.data[dOff + 3] = sb.data[sOff + 3]!;
            }
          }
        }
      },
    };
    return ctx as unknown as CanvasRenderingContext2D;
  });

  return store;
}

function createSolidCanvas(
  width: number,
  height: number,
  rgba: [number, number, number, number],
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    img.data[i * 4] = rgba[0];
    img.data[i * 4 + 1] = rgba[1];
    img.data[i * 4 + 2] = rgba[2];
    img.data[i * 4 + 3] = rgba[3];
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function makeNearest2xSession(channels: 1 | 3, colorJitter = 0) {
  const disposedOutputs: Array<ReturnType<typeof vi.fn>> = [];
  const release = vi.fn(async () => undefined);
  const run = vi.fn(async (feeds: Record<string, { data: Float32Array; dims: number[] }>) => {
    const input = feeds.input!;
    const [, c, inH, inW] = input.dims as [number, number, number, number];
    expect(c).toBe(channels);
    const outH = inH * 2;
    const outW = inW * 2;
    const inPlane = inH * inW;
    const outPlane = outH * outW;
    const outData = new Float32Array(c * outPlane);
    for (let ch = 0; ch < c; ch++) {
      for (let y = 0; y < outH; y++) {
        const sy = Math.floor(y / 2);
        for (let x = 0; x < outW; x++) {
          const sx = Math.floor(x / 2);
          let val = input.data[ch * inPlane + sy * inW + sx]!;
          if (colorJitter !== 0 && ch === 1) {
            val = Math.min(1, val + colorJitter);
          }
          outData[ch * outPlane + y * outW + x] = val;
        }
      }
    }
    const dispose = vi.fn();
    disposedOutputs.push(dispose);
    return {
      output: {
        data: outData,
        dims: [1, c, outH, outW],
        dispose,
      },
    };
  });

  return {
    session: {
      inputNames: ["input"],
      outputNames: ["output"],
      run,
      release,
    },
    run,
    release,
    disposedOutputs,
  };
}

describe("upscaler pure helpers", () => {
  it("shouldUpscaleCanvas allows HD and normal webtoon slices while enforcing canvas/OOM hard limits", () => {
    expect(shouldUpscaleCanvas(16, 100)).toEqual({ should: false, reason: "too_small" });
    expect(shouldUpscaleCanvas(100, 31)).toEqual({ should: false, reason: "too_small" });

    // Extreme single-strip webtoons exceeding WebP/Canvas 16,383px 2x output ceiling
    expect(shouldUpscaleCanvas(800, 7501)).toEqual({
      should: false,
      reason: "too_tall_webtoon",
    });
    expect(shouldUpscaleCanvas(800, 9000, { ignoreResolutionCap: true })).toEqual({
      should: false,
      reason: "too_tall_webtoon",
    });

    // Hard OOM / canvas safety ceiling (width > 7500 or pixels > 6MP)
    expect(shouldUpscaleCanvas(7501, 500)).toEqual({
      should: false,
      reason: "too_large",
    });
    expect(shouldUpscaleCanvas(4000, 3000, { ignoreResolutionCap: true })).toEqual({
      should: false,
      reason: "too_large",
    });
    expect(shouldUpscaleCanvas(2500, 2500)).toEqual({
      should: false,
      reason: "too_large",
    });

    // HD manga pages and typical webtoon slices MUST be upscaled when enabled
    expect(shouldUpscaleCanvas(1200, 1400)).toEqual({ should: true });
    expect(shouldUpscaleCanvas(1351, 1920)).toEqual({ should: true });
    expect(shouldUpscaleCanvas(1800, 2400)).toEqual({ should: true });
    expect(shouldUpscaleCanvas(800, 3000)).toEqual({ should: true });
    expect(shouldUpscaleCanvas(800, 6000)).toEqual({ should: true });
    expect(shouldUpscaleCanvas(800, 1200)).toEqual({ should: true });
    expect(shouldUpscaleCanvas(32, 32)).toEqual({ should: true });
  });

  it("computeUpscaleTiles covers exact 2x output with zero gaps and clamped overlaps", () => {
    // Small single-tile image
    const single = computeUpscaleTiles(200, 300, 384, 16);
    expect(single).toEqual([
      {
        inX: 0,
        inY: 0,
        inW: 200,
        inH: 300,
        outX: 0,
        outY: 0,
        cropX: 0,
        cropY: 0,
        cropW: 400,
        cropH: 600,
      },
    ]);

    // Non-divisible manga dimensions (800 x 1334)
    const w = 800;
    const h = 1334;
    const tiles = computeUpscaleTiles(w, h, 384, 16);
    expect(tiles.length).toBe(3 * 4);

    const outW = w * 2;
    const outH = h * 2;
    const hits = new Uint8Array(outW * outH);

    for (const t of tiles) {
      expect(t.inX).toBeGreaterThanOrEqual(0);
      expect(t.inY).toBeGreaterThanOrEqual(0);
      expect(t.inX + t.inW).toBeLessThanOrEqual(w);
      expect(t.inY + t.inH).toBeLessThanOrEqual(h);
      expect(t.cropX).toBeGreaterThanOrEqual(0);
      expect(t.cropY).toBeGreaterThanOrEqual(0);
      expect(t.cropX + t.cropW).toBeLessThanOrEqual(t.inW * 2);
      expect(t.cropY + t.cropH).toBeLessThanOrEqual(t.inH * 2);

      for (let y = 0; y < t.cropH; y++) {
        const rowOff = (t.outY + y) * outW + t.outX;
        for (let x = 0; x < t.cropW; x++) {
          hits[rowOff + x]! += 1;
        }
      }
    }

    // Every single output pixel must be written exactly once
    for (let i = 0; i < hits.length; i++) {
      if (hits[i] !== 1) {
        throw new Error(`Pixel ${i} hit count was ${hits[i]} instead of 1`);
      }
    }

    expect(computeUpscaleTiles(0, 100)).toEqual([]);
  });

  it("isNearlyGrayscaleImageData distinguishes grayscale from color images", () => {
    const w = 100;
    const h = 100;
    const bw = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const base = (i * 13) % 240;
      bw[i * 4] = base;
      bw[i * 4 + 1] = Math.min(255, base + 4);
      bw[i * 4 + 2] = Math.min(255, base + 8);
      bw[i * 4 + 3] = 255;
    }
    expect(isNearlyGrayscaleImageData(bw, w, h)).toBe(true);

    const color = new Uint8ClampedArray(bw);
    // Make 5% of pixels strongly colored
    for (let i = 0; i < w * h; i += 20) {
      color[i * 4] = 240;
      color[i * 4 + 1] = 20;
      color[i * 4 + 2] = 20;
    }
    expect(isNearlyGrayscaleImageData(color, w, h)).toBe(false);
  });

  it("isNearlyGrayscaleImageData vetoes vivid spot colors and samples 800x1200 in 2D without column aliasing", () => {
    const w = 800;
    const h = 1200;
    const page = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      page[i * 4] = 230;
      page[i * 4 + 1] = 230;
      page[i * 4 + 2] = 230;
      page[i * 4 + 3] = 255;
    }
    // Pure B&W 800x1200 manga page -> true
    expect(isNearlyGrayscaleImageData(page, w, h)).toBe(true);

    // Add a 1% vivid red spot-color block (e.g. red SFX/stamp: 80x120 = 9600 / 960000 = 1%)
    const spot = new Uint8ClampedArray(page);
    for (let y = 200; y < 320; y++) {
      for (let x = 200; x < 280; x++) {
        const off = (y * w + x) * 4;
        spot[off] = 220;
        spot[off + 1] = 25;
        spot[off + 2] = 25;
      }
    }
    // Even though 99% of pixels are grayscale, vivid spot-color veto must return false
    expect(isNearlyGrayscaleImageData(spot, w, h)).toBe(false);
  });

  it("retains thin color accents between sampling grid lines in both orientations", () => {
    const w = 768;
    const h = 384;
    for (const vertical of [true, false]) {
      const page = new Uint8ClampedArray(w * h * 4).fill(255);
      for (let y = vertical ? 10 : 121; y < (vertical ? 374 : 124); y++) {
        for (let x = vertical ? 244 : 10; x < (vertical ? 249 : 758); x++) {
          const off = (y * w + x) * 4;
          page[off + 1] = page[off + 2] = 0;
        }
      }
      expect(isNearlyGrayscaleImageData(page, w, h)).toBe(false);
    }
  });

  it("runOrtSerialized enforces strict mutual exclusion without interleaving", async () => {
    const events: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;

    const p1 = runOrtSerialized(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      events.push("start:1");
      await new Promise((r) => setTimeout(r, 25));
      events.push("end:1");
      inFlight--;
      return "one";
    });

    const p2 = runOrtSerialized(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      events.push("start:2");
      await new Promise((r) => setTimeout(r, 5));
      events.push("end:2");
      inFlight--;
      return "two";
    });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe("one");
    expect(r2).toBe("two");
    expect(maxInFlight).toBe(1);
    expect(events).toEqual(["start:1", "end:1", "start:2", "end:2"]);

    // Queue must continue cleanly after a rejected task
    await expect(
      runOrtSerialized(async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    await expect(runOrtSerialized(async () => "recovered")).resolves.toBe("recovered");
  });

  it("BT.709 RGB <-> YCbCr round-trips accurately across colors and clamps bounds", () => {
    const samples: Array<[number, number, number]> = [
      [0, 0, 0],
      [255, 255, 255],
      [128, 128, 128],
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [230, 145, 70],
      [35, 190, 210],
      [175, 42, 198],
    ];

    for (const [r, g, b] of samples) {
      const [y, cb, cr] = rgbToYcbcrBt709(r, g, b);
      if (r === g && g === b) {
        expect(cb).toBeCloseTo(0.5, 6);
        expect(cr).toBeCloseTo(0.5, 6);
      }
      const [r2, g2, b2] = ycbcrBt709ToRgb(y, cb, cr);
      expect(Math.abs(r2 - r)).toBeLessThanOrEqual(1);
      expect(Math.abs(g2 - g)).toBeLessThanOrEqual(1);
      expect(Math.abs(b2 - b)).toBeLessThanOrEqual(1);
    }

    expect(ycbcrBt709ToRgb(2.0, 1.5, 1.5)).toEqual([255, 255, 255]);
    expect(ycbcrBt709ToRgb(-1.0, -0.5, -0.5)).toEqual([0, 0, 0]);
  });

  it("scaleMangaBoxes deep-clones without mutating original boxes and scales bounding & polygon", () => {
    const original = [
      {
        label: 1,
        area: 200,
        bounding: [10, 20, 10, 20] as [number, number, number, number],
        polygon: [
          [10, 20],
          [20, 20],
          [20, 40],
          [10, 40],
        ],
        translatedText: "你好",
        meta: { nested: [1, 2] },
      },
      {
        label: 2,
        bounding: [1, 2, 0.2, 0.2] as [number, number, number, number],
      },
    ];

    const scaled = scaleMangaBoxes(original, 2);

    // Original must remain untouched
    expect(original[0]!.bounding).toEqual([10, 20, 10, 20]);
    expect(original[0]!.area).toBe(200);
    expect(original[0]!.polygon).toEqual([
      [10, 20],
      [20, 20],
      [20, 40],
      [10, 40],
    ]);

    expect(scaled[0]!.bounding).toEqual([20, 40, 20, 40]);
    expect(scaled[0]!.area).toBe(800);
    expect(scaled[0]!.polygon).toEqual([
      [20, 40],
      [40, 40],
      [40, 80],
      [20, 80],
    ]);
    expect(scaled[0]!.translatedText).toBe("你好");
    expect(scaled[0]!.meta).not.toBe(original[0]!.meta);

    // Minimum width/height clamped to >= 1
    expect(scaled[1]!.bounding).toEqual([2, 4, 1, 1]);
  });

  it("exposes expected model specs", () => {
    expect(UPSCALE_MODEL_SPECS["artcnn-c4f32"].channels).toBe(1);
    expect(UPSCALE_MODEL_SPECS["artcnn-c4f32"].requiresWebGpu).toBe(false);
    expect(UPSCALE_MODEL_SPECS["waifu2x-upconv7"].channels).toBe(3);
    expect(UPSCALE_MODEL_SPECS["waifu2x-upconv7"].requiresWebGpu).toBe(true);
    expect(UPSCALE_MODEL_SPECS["span-ludvae"].channels).toBe(3);
    expect(UPSCALE_MODEL_SPECS["span-ludvae"].requiresWebGpu).toBe(true);
  });
});

describe("upscaler runtime, session lifecycle & downgrade", () => {
  const originalNavigatorGpu = (navigator as unknown as { gpu?: unknown }).gpu;
  const originalChrome = (globalThis as unknown as { chrome?: unknown }).chrome;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    vi.restoreAllMocks();
    ortState.createMock.mockReset();
    installMemoryCanvasMock();

    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        getURL: (p: string) => `chrome-extension://test/${p}`,
      },
    };

    fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    } as unknown as Response);

    Object.defineProperty(navigator, "gpu", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    await resetUpscalerStateForTests();
  });

  afterEach(async () => {
    await resetUpscalerStateForTests();
    Object.defineProperty(navigator, "gpu", {
      value: originalNavigatorGpu,
      configurable: true,
      writable: true,
    });
    (globalThis as unknown as { chrome?: unknown }).chrome = originalChrome;
    fetchSpy.mockRestore();
  });

  it("returns immediately when modelId is off", async () => {
    const canvas = createSolidCanvas(64, 64, [120, 120, 120, 255]);
    const res = await upscaleCanvas2x(canvas, "off");
    expect(res.upscaled).toBe(false);
    expect(res.scale).toBe(1);
    expect(res.canvas).toBe(canvas);
    expect(res.effectiveModel).toBe("off");
    expect(res.backend).toBe("none");
    expect(ortState.createMock).not.toHaveBeenCalled();
  });

  it("does not allocate a full pixel copy for a queued page", async () => {
    const first = createSolidCanvas(64, 64, [25, 25, 25, 255]);
    const next = createSolidCanvas(64, 64, [50, 50, 50, 255]);
    const read = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    const mock = makeNearest2xSession(1);
    let resume!: () => void;
    ortState.createMock.mockImplementationOnce(() => new Promise((resolve) => {
      resume = () => resolve(mock.session);
    }));
    const running = upscaleCanvas2x(first, "artcnn-c4f32");
    await vi.waitFor(() => expect(resume).toBeDefined());
    const ctx = next.getContext("2d")!;
    const pixels = vi.spyOn(ctx, "getImageData");
    read.mockReturnValueOnce(ctx);
    const queued = upscaleCanvas2x(next, "artcnn-c4f32");
    expect(pixels).not.toHaveBeenCalled();
    resume();
    expect((await running).upscaled).toBe(true);
    expect((await queued).upscaled).toBe(true);
    expect(pixels).toHaveBeenCalledOnce();
  });

  it("downgrades WebGPU-only models to artcnn-c4f32 on WASM when WebGPU is unavailable", async () => {
    expect(await probeUpscaleRuntime()).toEqual({ webgpuAvailable: false });

    const mock = makeNearest2xSession(1);
    ortState.createMock.mockResolvedValueOnce(mock.session);

    const canvas = createSolidCanvas(64, 48, [180, 90, 40, 255]);
    const res = await upscaleCanvas2x(canvas, "waifu2x-upconv7");

    expect(res.upscaled).toBe(true);
    expect(res.scale).toBe(2);
    expect(res.effectiveModel).toBe("artcnn-c4f32");
    expect(res.downgradedFrom).toBe("waifu2x-upconv7");
    expect(res.backend).toBe("wasm");
    expect(res.canvas.width).toBe(128);
    expect(res.canvas.height).toBe(96);
    expect(ortState.env.wasm.wasmPaths).toBe("chrome-extension://test/wasm/");
    expect(ortState.env.wasm.numThreads).toBe(1);
    expect(ortState.env.wasm.proxy).toBe(false);

    expect(ortState.createMock).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      expect.objectContaining({ executionProviders: ["wasm"] }),
    );
    expect(mock.run).toHaveBeenCalledTimes(1);
    expect(mock.disposedOutputs[0]).toHaveBeenCalledTimes(1);

    // Check reconstructed color pixel roughly matches source color
    const outData = res.canvas.getContext("2d")!.getImageData(0, 0, 1, 1).data;
    expect(Math.abs(outData[0]! - 180)).toBeLessThanOrEqual(2);
    expect(Math.abs(outData[1]! - 90)).toBeLessThanOrEqual(2);
    expect(Math.abs(outData[2]! - 40)).toBeLessThanOrEqual(2);
  });

  it.each(["artcnn-c4f32", "span-ludvae", "waifu2x-upconv7"] as const)(
    "preserves transparent paper, opaque ink and partial opacity with %s",
    async (model) => {
      Object.defineProperty(navigator, "gpu", {
        value: { requestAdapter: async () => ({}) },
        configurable: true,
      });
      const mock = makeNearest2xSession(UPSCALE_MODEL_SPECS[model].channels);
      ortState.createMock.mockResolvedValueOnce(mock.session);
      const canvas = createSolidCanvas(160, 200, [0, 0, 0, 0]);
      const ctx = canvas.getContext("2d")!;
      const ink = ctx.createImageData(40, 80);
      for (let i = 0; i < 40 * 80; i++) {
        ink.data[i * 4 + 3] = i % 40 < 20 ? 255 : 128;
        if (model === "waifu2x-upconv7") ink.data[i * 4] = 255;
      }
      ctx.putImageData(ink, 30, 20);
      const result = await upscaleCanvas2x(canvas, model);
      expect(result.effectiveModel).toBe(model);
      const output = result.canvas.getContext("2d")!;
      expect(output.getImageData(0, 0, 1, 1).data[3]).toBe(0);
      expect(output.getImageData(80, 80, 1, 1).data[3]).toBe(255);
      expect(output.getImageData(120, 80, 1, 1).data[3]).toBe(128);
    },
  );

  it("runs 3-channel RGB on WebGPU when available and locks grayscale output to prevent color fringe", async () => {
    const destroy = vi.fn();
    Object.defineProperty(navigator, "gpu", {
      value: {
        requestAdapter: vi.fn(async () => ({
          requestDevice: vi.fn(async () => ({ destroy })),
        })),
      },
      configurable: true,
      writable: true,
    });

    expect(await probeUpscaleRuntime()).toEqual({ webgpuAvailable: true });
    expect(destroy).toHaveBeenCalledTimes(1);

    // Inject green channel color fringe (+0.2) from mocked RGB model
    const mock = makeNearest2xSession(3, 0.2);
    ortState.createMock.mockResolvedValueOnce(mock.session);

    const grayCanvas = createSolidCanvas(64, 64, [100, 100, 100, 255]);
    const res = await upscaleCanvas2x(grayCanvas, "span-ludvae");

    expect(res.upscaled).toBe(true);
    expect(res.effectiveModel).toBe("span-ludvae");
    expect(res.backend).toBe("webgpu");
    expect(res.downgradedFrom).toBeUndefined();
    expect(res.canvas.width).toBe(128);
    expect(res.canvas.height).toBe(128);

    const px = res.canvas.getContext("2d")!.getImageData(0, 0, 1, 1).data;
    // Grayscale lock must eliminate the green fringe (R === G === B)
    expect(px[0]).toBe(px[1]);
    expect(px[1]).toBe(px[2]);
  });

  it("isolates single-model WebGPU failure without poisoning WebGPU for artcnn-c4f32, and falls back to WASM when WebGPU fails globally", async () => {
    Object.defineProperty(navigator, "gpu", {
      value: {
        requestAdapter: vi.fn(async () => ({
          requestDevice: vi.fn(async () => ({ destroy: vi.fn() })),
        })),
      },
      configurable: true,
      writable: true,
    });

    const failingRelease = vi.fn(async () => undefined);
    const failingSession = {
      inputNames: ["input"],
      outputNames: ["output"],
      run: vi.fn(async () => {
        throw new Error("Shape mismatch on span model");
      }),
      release: failingRelease,
    };
    const artcnnWebGpuFallback = makeNearest2xSession(1);

    ortState.createMock
      .mockResolvedValueOnce(failingSession)
      .mockResolvedValueOnce(artcnnWebGpuFallback.session);

    const canvas = createSolidCanvas(48, 48, [150, 150, 150, 255]);
    const res = await upscaleCanvas2x(canvas, "span-ludvae");

    expect(failingRelease).toHaveBeenCalledTimes(1);
    expect(res.upscaled).toBe(true);
    expect(res.effectiveModel).toBe("artcnn-c4f32");
    expect(res.downgradedFrom).toBe("span-ludvae");
    expect(res.backend).toBe("webgpu");
    // Probe stays healthy for other models
    expect(await probeUpscaleRuntime()).toEqual({ webgpuAvailable: true });

    // Now simulate full WebGPU device loss across both waifu2x and artcnn WebGPU fallback -> falls back to WASM
    await resetUpscalerStateForTests();
    const failRelease1 = vi.fn(async () => undefined);
    const failRelease2 = vi.fn(async () => undefined);
    const fail1 = {
      inputNames: ["input"],
      outputNames: ["output"],
      run: vi.fn(async () => {
        throw new Error("WebGPU device lost");
      }),
      release: failRelease1,
    };
    const fail2 = {
      inputNames: ["input"],
      outputNames: ["output"],
      run: vi.fn(async () => {
        throw new Error("WebGPU device lost");
      }),
      release: failRelease2,
    };
    const wasmFallback = makeNearest2xSession(1);
    ortState.createMock
      .mockResolvedValueOnce(fail1)
      .mockResolvedValueOnce(fail2)
      .mockResolvedValueOnce(wasmFallback.session);

    const res2 = await upscaleCanvas2x(canvas, "waifu2x-upconv7");
    expect(failRelease1).toHaveBeenCalledTimes(1);
    expect(failRelease2).toHaveBeenCalledTimes(1);
    expect(res2.upscaled).toBe(true);
    expect(res2.effectiveModel).toBe("artcnn-c4f32");
    expect(res2.downgradedFrom).toBe("waifu2x-upconv7");
    expect(res2.backend).toBe("wasm");
  });

  it("releases previous active session when switching models", async () => {
    Object.defineProperty(navigator, "gpu", {
      value: {
        requestAdapter: vi.fn(async () => ({
          requestDevice: vi.fn(async () => ({ destroy: vi.fn() })),
        })),
      },
      configurable: true,
      writable: true,
    });

    const first = makeNearest2xSession(1);
    const second = makeNearest2xSession(3);
    ortState.createMock
      .mockResolvedValueOnce(first.session)
      .mockResolvedValueOnce(second.session);

    const canvas = createSolidCanvas(40, 40, [80, 120, 160, 255]);
    await upscaleCanvas2x(canvas, "artcnn-c4f32");
    expect(first.release).not.toHaveBeenCalled();

    await upscaleCanvas2x(canvas, "waifu2x-upconv7");
    expect(first.release).toHaveBeenCalledTimes(1);
    expect(second.release).not.toHaveBeenCalled();
  });
});
