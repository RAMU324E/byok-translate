// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { computeSlidingWindowTiles } from "./detector";
import { analyzeBoxColors } from "../offscreen/index";
import "./manga-vision.js";
import "./manga-renderer.js";
import "./manga-page-helper.js";

interface MangaVisionApi {
  DEFAULT_MAX_TOKENS: number;
  REASONING_MAX_TOKENS: number;
  splitOrigAndTranslation(payload: string): [string, string] | null;
  isReasoningCapableModel(model: string): boolean;
  isGeminiThinkingModel(model: string): boolean;
  isMemoryEchoTerm(
    orig: string,
    zh: string,
    meta?: { pageUrl?: string; pageOrder?: number } | null,
    injectedPages?: unknown[] | null,
  ): boolean;
  pushPageMemory(
    pairs: Array<{ text: string; zh: string }>,
    meta?: { pageUrl?: string; pageOrder?: number } | null,
  ): void;
  recognizeWithVisionLLM(
    ctx: CanvasRenderingContext2D,
    boxes: Array<{ bounding: [number, number, number, number]; label?: number; probability?: number }>,
    iouFn?: unknown,
    meta?: Record<string, unknown> | null,
  ): Promise<{
    hasKey: boolean;
    items: Array<{ text: string; zh: string; orientation?: string } | null>;
    extras: Array<{ text: string; zh: string; bounding: number[] }>;
    usage?: { requests: number; inputTokens: number };
    incomplete?: boolean;
    fromCache?: boolean;
    error?: string;
  } | null>;
  runMangaOcrPipeline(
    ctx: CanvasRenderingContext2D,
    boxes: Array<{ bounding: [number, number, number, number]; label?: number }>,
    iouFn?: unknown,
    meta?: Record<string, unknown> | null,
  ): Promise<{
    ocrTime: number;
    boxesWithText: Array<Record<string, unknown>>;
    error?: string;
  }>;
  purgeVisionCache(maxAgeMs?: number): Promise<{ ok: boolean; removed: number }>;
}

interface MangaRendererApi {
  eraseSolidBubbleContourAware(
    ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, primary: string,
  ): boolean;
  breakTextIntoVerticalColumns(text: string, maxRows: number): string[][];
  isTateChuYokoToken(tk: string): boolean;
  isSidewaysVerticalToken(tk: string): boolean;
  isMultiLineChatOrList(text: string, orig?: string): boolean;
  measureHorizontalFit(
    ctx: CanvasRenderingContext2D,
    text: string,
    bw: number,
    bh: number,
    maxSzCap?: number,
  ): { bestSz: number; bestLines: string[] };
  inpaintBoxBilinearEdge(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    readCtx?: CanvasRenderingContext2D,
  ): boolean;
  renderPageBoxes(
    ctx: CanvasRenderingContext2D,
    boxes: Array<Record<string, unknown>>,
    getColorsFn: (box: { bounding: [number, number, number, number] }) => {
      primary: string;
      secondary: string;
      isComplexBg?: boolean;
    },
    options?: Record<string, unknown>,
  ): void;
}

interface MangaPageHelperApi {
  isPlaceholderImageSrc(src: string): boolean;
  getComicLoomsBigImages(): HTMLImageElement[];
  discoverMangaImagesSmart(
    imgRule?: unknown,
    opts?: { strictChapter?: boolean },
  ): HTMLImageElement[];
  acquireMangaSlot(
    order?: number,
    maxConcurrency?: number,
    isPriority?: boolean,
    ele?: HTMLImageElement | null,
  ): Promise<(() => void) | null>;
}

function createMemoryCanvasCtx(
  width: number,
  height: number,
  fillRgba: [number, number, number, number] = [255, 255, 255, 255],
) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    pixels[i * 4] = fillRgba[0];
    pixels[i * 4 + 1] = fillRgba[1];
    pixels[i * 4 + 2] = fillRgba[2];
    pixels[i * 4 + 3] = fillRgba[3];
  }

  const fillRectPixels = (
    x: number,
    y: number,
    w: number,
    h: number,
    rgba: [number, number, number, number],
  ) => {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(width, Math.ceil(x + w));
    const y1 = Math.min(height, Math.ceil(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const o = (py * width + px) * 4;
        pixels[o] = rgba[0];
        pixels[o + 1] = rgba[1];
        pixels[o + 2] = rgba[2];
        pixels[o + 3] = rgba[3];
      }
    }
  };

  let curFontSize = 16;
  let fillStyle = "#ffffff";
  const ops: string[] = [];

  const ctx = {
    canvas: {
      width,
      height,
      toDataURL: () => "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
    },
    get font() {
      return `550 ${curFontSize}px sans-serif`;
    },
    set font(v: string) {
      const m = v.match(/(\d+(?:\.\d+)?)px/);
      if (m) curFontSize = Number(m[1]);
    },
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(v: string) {
      fillStyle = v;
    },
    strokeStyle: "#000000",
    lineWidth: 1,
    lineJoin: "round",
    lineCap: "butt",
    textAlign: "center",
    textBaseline: "middle",
    direction: "ltr",
    imageSmoothingEnabled: true,
    imageSmoothingQuality: "high",
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arcTo: vi.fn(),
    arc: vi.fn(),
    closePath: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    setLineDash: vi.fn(),
    strokeRect: vi.fn(),
    stroke: vi.fn(),
    drawImage: vi.fn(),
    fill: vi.fn(() => {
      ops.push("erase");
    }),
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
      ops.push("erase");
      const m = fillStyle.match(/\d+/g);
      if (m && m.length >= 3) {
        fillRectPixels(x, y, w, h, [Number(m[0]), Number(m[1]), Number(m[2]), 255]);
      }
    }),
    fillText: vi.fn((text: string) => {
      ops.push(`text:${text}`);
    }),
    strokeText: vi.fn((text: string) => {
      ops.push(`stroke:${text}`);
    }),
    measureText: vi.fn((str: string) => ({
      width: str.length * curFontSize * 0.65,
      actualBoundingBoxAscent: curFontSize * 0.78,
      actualBoundingBoxDescent: curFontSize * 0.22,
    })),
    getImageData: vi.fn((sx: number, sy: number, sw: number, sh: number) => {
      const out = new Uint8ClampedArray(sw * sh * 4);
      for (let py = 0; py < sh; py++) {
        const y = Math.min(height - 1, Math.max(0, sy + py));
        for (let px = 0; px < sw; px++) {
          const x = Math.min(width - 1, Math.max(0, sx + px));
          const so = (y * width + x) * 4;
          const doff = (py * sw + px) * 4;
          out[doff] = pixels[so]!;
          out[doff + 1] = pixels[so + 1]!;
          out[doff + 2] = pixels[so + 2]!;
          out[doff + 3] = pixels[so + 3]!;
        }
      }
      return { data: out, width: sw, height: sh };
    }),
    putImageData: vi.fn(
      (imgData: { data: Uint8ClampedArray; width: number; height: number }, dx: number, dy: number) => {
        ops.push("erase");
        for (let py = 0; py < imgData.height; py++) {
          const y = dy + py;
          if (y < 0 || y >= height) continue;
          for (let px = 0; px < imgData.width; px++) {
            const x = dx + px;
            if (x < 0 || x >= width) continue;
            const so = (py * imgData.width + px) * 4;
            const doff = (y * width + x) * 4;
            pixels[doff] = imgData.data[so]!;
            pixels[doff + 1] = imgData.data[so + 1]!;
            pixels[doff + 2] = imgData.data[so + 2]!;
            pixels[doff + 3] = imgData.data[so + 3]!;
          }
        }
      },
    ),
  };

  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    pixels,
    ops,
    fillRectPixels,
  };
}

describe("manga engine, vision, renderer, offscreen & page-helper fixes", () => {
  const vision = (globalThis as unknown as { BYOKMangaVision: MangaVisionApi })
    .BYOKMangaVision;
  const renderer = (
    globalThis as unknown as { BYOKMangaRenderer: MangaRendererApi }
  ).BYOKMangaRenderer;
  const helper = (
    globalThis as unknown as { BYOKMangaPageHelper: MangaPageHelperApi }
  ).BYOKMangaPageHelper;

  beforeEach(async () => {
    await vision.purgeVisionCache(0);
  });

  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("detector sliding window guarantees >= 64px overlap and zero blind gaps even on 100k px webtoons", () => {
    for (const h of [5000, 20000, 50000, 100000]) {
      const { winH, step, tileYs } = computeSlidingWindowTiles(800, h);
      expect(step).toBeLessThanOrEqual(winH - 64);
      expect(tileYs[0]).toBe(0);
      expect(tileYs.at(-1)! + winH).toBeGreaterThanOrEqual(h);
      for (let i = 1; i < tileYs.length; i++) {
        const prevEnd = tileYs[i - 1]! + winH;
        const gap = tileYs[i]! - prevEnd;
        expect(gap).toBeLessThanOrEqual(-64);
      }
    }
  });

  it("manga-vision matches ||| before single |, classifies reasoning models safely, and restricts memory echo to injected pages", () => {
    expect(vision.splitOrigAndTranslation("A｜B ||| 甲与乙")).toEqual([
      "A｜B",
      "甲与乙",
    ]);
    expect(vision.splitOrigAndTranslation("foo | bar ||| 译文")).toEqual([
      "foo | bar",
      "译文",
    ]);
    expect(vision.splitOrigAndTranslation("orig || trans")).toEqual([
      "orig",
      "trans",
    ]);
    // Truncated trailing ||| / || or empty left side must return null instead of falling through to shorter pipes
    expect(vision.splitOrigAndTranslation("こんにちは |||")).toBeNull();
    expect(vision.splitOrigAndTranslation("こんにちは ||")).toBeNull();
    expect(vision.splitOrigAndTranslation("||| 译文")).toBeNull();
    expect(vision.splitOrigAndTranslation("|| 译文")).toBeNull();

    expect(vision.isReasoningCapableModel("gpt-4o")).toBe(false);
    expect(vision.isReasoningCapableModel("qwen2.5-vl:7b")).toBe(false);
    expect(vision.isReasoningCapableModel("gpt-5-mini")).toBe(true);
    expect(vision.isReasoningCapableModel("o3-mini")).toBe(true);
    expect(vision.isGeminiThinkingModel("gemini-2.0-flash")).toBe(false);
    expect(vision.isGeminiThinkingModel("gemini-2.5-flash")).toBe(true);
    expect(vision.isGeminiThinkingModel("gemini-3-flash")).toBe(true);

    // Memory echo must only check recent pages actually injected into memoryHint (strictly order < current, within last 6)
    const pageUrl = "https://manga.test/ch/1";
    for (let i = 0; i < 8; i++) {
      vision.pushPageMemory([{ text: `Term${i}`, zh: `术语${i}` }], {
        pageUrl,
        pageOrder: i,
      });
    }
    // Page 0 and Page 1 fell outside the last-6 window before Page 8 -> NOT an echo on Page 8
    expect(vision.isMemoryEchoTerm("Term0", "术语0", { pageUrl, pageOrder: 8 })).toBe(false);
    expect(vision.isMemoryEchoTerm("Term1", "术语1", { pageUrl, pageOrder: 8 })).toBe(false);
    // Page 7 IS in the injected window -> IS an echo
    expect(vision.isMemoryEchoTerm("Term7", "术语7", { pageUrl, pageOrder: 8 })).toBe(true);
    // Future page (order 7) is NOT injected when translating page 3 -> NOT an echo
    expect(vision.isMemoryEchoTerm("Term7", "术语7", { pageUrl, pageOrder: 3 })).toBe(false);
  });

  it("manga-vision omits reasoning_effort on gpt-4o, keeps deepseek-chat intact, parses array content, ignores prose preamble, and fails fast on Gemini safety block", async () => {
    mockVisionCanvas();

    const { ctx } = createMemoryCanvasCtx(800, 1000);
    const seenBodies: Array<Record<string, unknown>> = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      seenBodies.push(JSON.parse(String(init?.body || "{}")));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: [
                  {
                    type: "text",
                    text: "1. 以下是译文：\n#1 [V]: 行く｜ぞ ||| 走吧\n",
                  },
                ],
              },
            },
          ],
        }),
      } as unknown as Response;
    });

    const res = await vision.runMangaOcrPipeline(
      ctx,
      [{ bounding: [50, 50, 120, 180], label: 1 }],
      null,
      {
        visionCfg: {
          providerKind: "openai-compatible",
          apiUrl: "https://api.deepseek.com/v1/chat/completions",
          key: "sk-test",
          model: "deepseek-chat",
          targetLang: "zh-CN",
          reasoningEffort: "medium",
          mangaGlossary: "",
        },
      },
    );

    expect(seenBodies).toHaveLength(1);
    expect(seenBodies[0]!.model).toBe("deepseek-chat"); // NOT rewritten to deepseek-flash
    expect(seenBodies[0]!.reasoning_effort).toBeUndefined();
    expect(seenBodies[0]!.max_tokens).toBe(8192);
    expect(res.error).toBeUndefined();
    expect(res.boxesWithText).toHaveLength(1);
    expect(res.boxesWithText[0]!.originalText).toBe("行く｜ぞ");
    expect(res.boxesWithText[0]!.translatedText).toBe("走吧");

    // Gemini safety block in full-page @EXTRA mode (0 boxes) must fail fast in 1 call and propagate error
    fetchSpy.mockClear();
    fetchSpy.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        promptFeedback: { blockReason: "SAFETY" },
        candidates: [{ finishReason: "SAFETY" }],
      }),
    } as unknown as Response);

    const geminiRes = await vision.runMangaOcrPipeline(ctx, [], null, {
      visionCfg: {
        providerKind: "gemini",
        apiUrl: "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent",
        key: "gem-key",
        model: "gemini-2.0-flash",
        targetLang: "zh-CN",
        reasoningEffort: "medium",
        mangaGlossary: "",
      },
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1); // zero wasted retries
    const geminiReq = JSON.parse(String(fetchSpy.mock.calls[0]![1]?.body || "{}"));
    expect(geminiReq.generationConfig?.thinkingConfig).toBeUndefined(); // not attached on gemini-2.0-flash
    expect(geminiRes.boxesWithText).toHaveLength(0);
    expect(geminiRes.error).toContain("SAFETY");
  });

  it("analyzeBoxColors weights perimeter ring pixels so tight bold black kanji on a white bubble never invert to black", () => {
    const { ctx, fillRectPixels } = createMemoryCanvasCtx(100, 100, [255, 255, 255, 255]);
    // Box [20, 20, 40, 40] is 65% filled with bold black kanji inside, surrounded by white bubble interior
    fillRectPixels(23, 23, 34, 34, [10, 10, 10, 255]);
    const colors = analyzeBoxColors(ctx, { bounding: [20, 20, 40, 40] });
    expect(colors.primary).toBe("rgb(255,255,255)");
    expect(colors.secondary).toBe("rgb(10,10,10)");
  });

  it("renderer preserves !! / ??, supports 2-digit %/+ TCY tokens, fixes chat/list false positives, shrinks overflowing horizontal fit, and executes two-pass erase before text", () => {
    const cols = renderer.breakTextIntoVerticalColumns("什么！！真的？？50%和99+", 20);
    expect(cols[0]).toContain("！！");
    expect(cols[0]).toContain("？？");
    expect(cols[0]).toContain("50%");
    expect(cols[0]).toContain("99+");
    expect(renderer.isTateChuYokoToken("！！")).toBe(true);
    expect(renderer.isTateChuYokoToken("10%")).toBe(true);
    expect(renderer.isTateChuYokoToken("99%")).toBe(true);
    expect(renderer.isTateChuYokoToken("1+")).toBe(true);
    expect(renderer.isTateChuYokoToken("99+")).toBe(true);

    // Single-paragraph CJK+Latin dialogue with >= 5 spaces must NOT be treated as a multi-line chat/list
    expect(
      renderer.isMultiLineChatOrList("今天在 Twitter 上看到 OpenAI 的 GPT 模型发布了"),
    ).toBe(false);
    expect(renderer.isMultiLineChatOrList("第一条<br>第二条")).toBe(true);
    expect(renderer.isMultiLineChatOrList("1. 苹果\n2. 香蕉")).toBe(true);

    // Overflowing single long token in a narrow box must shrink down to HARD_MIN_FONT_SIZE (8)
    const { ctx: measureCtx } = createMemoryCanvasCtx(200, 200);
    const fit = renderer.measureHorizontalFit(
      measureCtx,
      "SUPERCALIFRAGILISTICEXPIALIDOCIOUS",
      60,
      80,
      48,
    );
    expect(fit.bestSz).toBe(8);

    // Two-pass renderPageBoxes: all erases happen BEFORE any text fillText
    const { ctx: pageCtx, ops } = createMemoryCanvasCtx(400, 400);
    renderer.renderPageBoxes(
      pageCtx,
      [
        { bounding: [20, 20, 100, 140], originalText: "あいう", translatedText: "你好世界", label: 1 },
        { bounding: [130, 20, 100, 140], originalText: "えおか", translatedText: "再见朋友", label: 1 },
      ],
      () => ({ primary: "rgb(255,255,255)", secondary: "rgb(18,18,18)", isComplexBg: false }),
      { dir: "vertical" },
    );
    const lastEraseIdx = ops.lastIndexOf("erase");
    const firstTextIdx = ops.findIndex((o) => o.startsWith("text:"));
    expect(lastEraseIdx).toBeGreaterThanOrEqual(0);
    expect(firstTextIdx).toBeGreaterThan(lastEraseIdx);
  });

  it("erases outlined lettering connected to a white ray even near the edge of a dark free-text box", () => {
    const { ctx, fillRectPixels } = createMemoryCanvasCtx(130, 180, [18, 18, 18, 255]);
    const white: [number, number, number, number] = [255, 255, 255, 255];
    fillRectPixels(0, 32, 50, 2, white);
    fillRectPixels(39, 30, 22, 116, white);
    fillRectPixels(43, 34, 14, 108, [18, 18, 18, 255]);
    const box = { bounding: [26, 25, 78, 130], originalText: "雨か？", translatedText: "下雨了？", label: 2 };
    renderer.renderPageBoxes(ctx, [box], () => ({ primary: "rgb(18,18,18)", secondary: "#fff" }));
    // Text drawing is mocked, so this samples the erased background including the outer shell.
    const erased = ctx.getImageData(39, 30, 22, 116).data;
    expect(erased.some((v, i) => i % 4 === 0 && v > 180)).toBe(false);
    expect(ctx.getImageData(16, 32, 1, 1).data[0]).toBe(255);
  });

  it("keeps a leading icon and through-lines while clearing strokes attached to the grid", () => {
    const { ctx, fillRectPixels } = createMemoryCanvasCtx(400, 120);
    const grid = [145, 145, 145, 255] as [number, number, number, number];
    const black = [0, 0, 0, 255] as [number, number, number, number];
    for (let x = 80; x <= 320; x += 60) fillRectPixels(x, 0, 1, 120, grid);
    fillRectPixels(0, 53, 400, 1, grid);
    fillRectPixels(25, 40, 25, 31, black);
    fillRectPixels(139, 43, 13, 24, black);
    renderer.renderPageBoxes(ctx, [{
      bounding: [20, 35, 350, 40], label: 2, pairedRow: true,
      originalText: "お知らせ", translatedText: "公告", orientation: "horizontal",
    }], () => ({ primary: "rgb(255,255,255)", secondary: "rgb(0,0,0)" }));
    const red = (x: number, y: number) => ctx.getImageData(x, y, 1, 1).data[0];
    expect(red(30, 45)).toBe(0);
    expect(red(140, 50)).toBe(145);
    expect(red(145, 53)).toBe(145);
    expect(red(145, 50)).toBe(255);
  });

  it("keeps a dark bubble's white border but cuts off a connected white stroke in its interior", () => {
    const { ctx, fillRectPixels } = createMemoryCanvasCtx(100, 120, [0, 0, 0, 255]);
    const white: [number, number, number, number] = [255, 255, 255, 255];
    fillRectPixels(10, 5, 3, 110, white);
    fillRectPixels(12, 60, 44, 2, white);
    fillRectPixels(52, 38, 4, 50, white);
    expect(renderer.eraseSolidBubbleContourAware(ctx, 10, 10, 80, 100, "rgb(0,0,0)")).toBe(true);
    expect(ctx.getImageData(11, 60, 1, 1).data[0]).toBe(255);
    expect(ctx.getImageData(53, 60, 1, 1).data[0]).toBe(0);
  });

  it("bilinear inpaint weights top/bottom over far right edge when availL === 0", () => {
    // Top & bottom borders are pure white (255), right border is pure black (0), box touches left edge (x = 0)
    const { ctx, pixels, fillRectPixels } = createMemoryCanvasCtx(80, 80, [255, 255, 255, 255]);
    fillRectPixels(40, 0, 40, 80, [0, 0, 0, 255]);
    // Put gray placeholder inside box [0, 20, 40, 40]
    fillRectPixels(0, 20, 40, 40, [128, 128, 128, 255]);

    const ok = renderer.inpaintBoxBilinearEdge(ctx, 0, 20, 40, 40);
    expect(ok).toBe(true);
    // Near top-left corner (x=1, y=21) should be predominantly white (close to top edge), NOT black from right edge at x=41
    const off = (21 * 80 + 1) * 4;
    expect(pixels[off]!).toBeGreaterThan(200);
  });

  it("page-helper accepts root-relative /images/p1.jpg, rejects undecoded data:image/ Comic Looms previews, and allows occasional double-page spreads in strictChapter", () => {
    expect(helper.isPlaceholderImageSrc("/images/p1.jpg")).toBe(false);
    expect(helper.isPlaceholderImageSrc("/")).toBe(true);
    expect(helper.isPlaceholderImageSrc("loading.gif")).toBe(true);

    // Undecoded data:image/ preview in Comic Looms must be rejected
    const host = document.createElement("div");
    host.id = "ehvp-base";
    const sr = host.attachShadow({ mode: "open" });
    sr.innerHTML =
      '<div class="ehvp-root"><div id="big-img-frame"><div class="bifm-container"></div></div></div>';
    const cont = sr.querySelector(".bifm-container")!;
    const previewImg = document.createElement("img");
    previewImg.src = "data:image/jpeg;base64," + "A".repeat(800);
    Object.defineProperty(previewImg, "naturalWidth", { value: 0 });
    Object.defineProperty(previewImg, "naturalHeight", { value: 0 });
    cont.append(previewImg);
    document.body.append(host);
    expect(helper.getComicLoomsBigImages()).toHaveLength(0);
    host.remove();

    // strictChapter allows 4 standard 800px pages + 1 double-page 1600px spread
    const wrap = document.createElement("div");
    const widths = [800, 800, 1600, 800, 800];
    widths.forEach((w, idx) => {
      const im = document.createElement("img");
      im.src = `https://manga.test/ch/p${idx + 1}.jpg`;
      Object.defineProperty(im, "complete", { value: true });
      Object.defineProperty(im, "naturalWidth", { value: w });
      Object.defineProperty(im, "naturalHeight", { value: 1200 });
      vi.spyOn(im, "getBoundingClientRect").mockReturnValue({
        x: 0,
        y: idx * 1250,
        left: 0,
        top: idx * 1250,
        right: w,
        bottom: idx * 1250 + 1200,
        width: w,
        height: 1200,
        toJSON: () => ({}),
      });
      wrap.append(im);
    });
    document.body.append(wrap);
    expect(helper.discoverMangaImagesSmart(null, { strictChapter: true })).toHaveLength(5);
  });

  function mockVisionCanvas() {
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      if (tag === "canvas") {
        const mem = createMemoryCanvasCtx(64, 64);
        return {
          width: 64,
          height: 64,
          getContext: () => mem.ctx,
          toDataURL: () => "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
        } as unknown as HTMLCanvasElement;
      }
      return origCreate(tag);
    }) as typeof document.createElement);
  }

  function mockVisionCache(options: { abort?: boolean; openError?: boolean } = {}) {
    const idbRecords = new Map<string, Record<string, unknown>>();
    const makeReq = <T,>(getVal: () => T) => {
      const req: {
        result?: T;
        onsuccess?: () => void;
        onerror?: () => void;
      } = {};
      queueMicrotask(() => {
        req.result = getVal();
        req.onsuccess?.();
      });
      return req;
    };
    const fakeDb = {
      objectStoreNames: { contains: () => true },
      createObjectStore: vi.fn(),
      close: vi.fn(),
      transaction: () => {
        const tx: {
          oncomplete?: () => void;
          onerror?: () => void;
          onabort?: () => void;
          objectStore: () => unknown;
        } = {
          objectStore: () => ({
            get: (key: string) => makeReq(() => idbRecords.get(key)),
            put: (rec: { key: string }) => {
              idbRecords.set(rec.key, { ...rec });
              const req = makeReq(() => rec.key);
              queueMicrotask(() => tx.oncomplete?.());
              return req;
            },
            count: () => makeReq(() => idbRecords.size),
            clear: () => {
              const req = makeReq(() => { if (!options.abort) idbRecords.clear(); });
              queueMicrotask(() => options.abort ? tx.onabort?.() : tx.oncomplete?.());
              return req;
            },
            openCursor: () => {
              const entries = idbRecords.entries();
              const pendingDeletes: string[] = [];
              const req: { result?: unknown; onsuccess?: () => void } = {};
              const next = () => queueMicrotask(() => {
                const entry = entries.next();
                if (entry.done) {
                  req.result = null;
                  req.onsuccess?.();
                  if (options.abort) return tx.onabort?.();
                  for (const key of pendingDeletes) idbRecords.delete(key);
                  return tx.oncomplete?.();
                }
                const [key, value] = entry.value;
                req.result = { value, delete: () => pendingDeletes.push(key), continue: next };
                req.onsuccess?.();
              });
              next();
              return req;
            },
            index: () => ({
              openCursor: () => makeReq(() => null),
            }),
          }),
        };
        return tx;
      },
    };
    const origIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
    (globalThis as { indexedDB?: unknown }).indexedDB = {
      open: () => {
        const req: {
          result?: unknown;
          onsuccess?: () => void;
          onupgradeneeded?: () => void;
          onerror?: () => void;
          onblocked?: () => void;
        } = {};
        queueMicrotask(() => {
          if (options.openError) return req.onerror?.();
          req.result = fakeDb;
          req.onsuccess?.();
        });
        return req;
      },
    };
    mockVisionCanvas();
    onTestFinished(async () => {
      await vision.purgeVisionCache(0);
      (fakeDb as { onclose?: () => void }).onclose?.();
      (globalThis as { indexedDB?: unknown }).indexedDB = origIndexedDb;
    });
    return idbRecords;
  }

  it("only counts committed vision cache deletions, including the exact 30-minute boundary", async () => {
    const records = mockVisionCache();
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now);
    const age = 30 * 60_000;
    records.set("old", { ts: now - age - 1 });
    records.set("boundary", { ts: now - age });
    records.set("recent", { ts: now });
    expect(await vision.purgeVisionCache(age)).toEqual({ ok: true, removed: 2 });
    expect([...records.keys()]).toEqual(["old"]);
    expect(await vision.purgeVisionCache(0)).toEqual({ ok: true, removed: 1 });
    expect(records.size).toBe(0);
  });

  it.each([0, 30 * 60_000])("does not count rolled-back vision deletions for age %i", async (age) => {
    const records = mockVisionCache({ abort: true });
    records.set("recent", { ts: Date.now() });
    expect(await vision.purgeVisionCache(age)).toMatchObject({ ok: false, removed: 0, error: expect.any(String) });
    expect(records.has("recent")).toBe(true);
  });

  it("reports an unavailable vision cache instead of a successful empty purge", async () => {
    mockVisionCache({ openError: true });
    expect(await vision.purgeVisionCache(0)).toMatchObject({ ok: false, removed: 0, error: expect.any(String) });
  });

  function mockBubblePage(count: number, replies: (string | number | Promise<string>)[]) {
    const records = mockVisionCache();
    const { ctx, fillRectPixels } = createMemoryCanvasCtx(800, 1000);
    const boxes = Array.from({ length: count }, (_, i) => ({
      bounding: [300, 10 + i * 80, 50, 65] as [number, number, number, number],
      label: 1, probability: 0.953,
    }));
    const prompts: string[] = [];
    const tokenLimits: (number | undefined)[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
      const body = JSON.parse(String(init?.body));
      const reply = replies[prompts.length] ?? "unparseable";
      prompts.push(body.messages.at(-1).content[0].text);
      tokenLimits.push(body.max_tokens);
      const content = await reply;
      if (typeof content === "number") return Response.json({ error: "unsupported" }, { status: content });
      return Response.json({
        choices: [{ message: { content } }],
        usage: { prompt_tokens: 10, completion_tokens: 3 },
      });
    });
    const run = (apiUrl = "https://vision.test/chat/completions", pageOrder = 0, incognito = false) => vision.recognizeWithVisionLLM(ctx, boxes, null, {
      pageUrl: "https://reader.test/chapter/1", pageOrder, incognito,
      visionCfg: { model: "gpt-4o-mini", apiUrl },
    });
    return { records, boxes, prompts, tokenLimits, run, fillRectPixels, ctx };
  }

  it.each([9, 10])("accepts missed headings and list rows on a %i-box page in one request", async (count) => {
    const { run, prompts, fillRectPixels } = mockBubblePage(count, [[
      ...Array.from({ length: count }, (_, i) => `#${i + 1}: 原文${i} ||| 译文${i}`),
      "@EXTRA [100,700,200,50] [H]: 小見出し ||| 小标题",
      "@EXTRA [100,800,200,50] [H]: 説明文 ||| 说明行",
      "@EXTRA [100,900,200,50] [H]: 空白 ||| 误报",
      "@EXTRA [375,10,63,65] [V]: 重なり ||| 重叠",
    ].join("\n")]);
    for (const [x, y] of [[80, 700], [80, 800], [300, 10]] as const) {
      fillRectPixels(x, y, 10, 40, [0, 0, 0, 255]);
    }
    const page = await run();
    expect(prompts[0]).not.toContain("不要输出 @EXTRA");
    expect(page?.extras.map((ex) => ex.zh)).toEqual(["小标题", "说明行"]);
    expect((await run())?.extras).toEqual(page?.extras);
    expect(prompts).toHaveLength(1);
  });

  it("numbers both recovered lines without splitting the original nine-box request", async () => {
    const normal = Array.from({ length: 9 }, (_, i) => `#${i + 1}: 原文${i} ||| 译文${i}`).join("\n");
    const { run, prompts, boxes, records, ctx } = mockBubblePage(11, [
      normal + "\n#10: 小見出し ||| 小标题",
      normal + "\n#10: 小見出し ||| 小标题\n#11: 説明文 ||| 说明行",
    ]);
    boxes.slice(-2).forEach((box, i) => Object.assign(box, {
      recoveredRow: true, rowAnchor: 7 + i, label: 2, probability: 0.2,
    }));
    expect((await run())?.incomplete).toBe(true);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("11 个编号框");
    expect(records.size).toBe(0);
    const complete = await run();
    expect(complete?.items.slice(-2).map((item) => item?.zh)).toEqual(["小标题", "说明行"]);
    expect((await run())?.fromCache).toBe(true);
    const pipeline = await vision.runMangaOcrPipeline(ctx, boxes, null, {
      visionCfg: { model: "gpt-4o-mini", apiUrl: "https://vision.test/chat/completions" },
    });
    expect(pipeline.boxesWithText.filter((box) => box.pairedRow).map((box) => box.translatedText))
      .toEqual(["译文7", "译文8", "小标题", "说明行"]);
    expect(prompts).toHaveLength(2);
  });

  it("accepts an explicit NONE for a recovered row without erasing or retrying it", async () => {
    const { run, boxes, prompts } = mockBubblePage(3, [
      "#1: 甲 ||| 一\n#2: 乙 ||| 二\n#3 [H]: NONE ||| NONE",
    ]);
    Object.assign(boxes[2]!, { recoveredRow: true, label: 2, probability: 0.2 });
    expect((await run())?.items[2]).toBeNull();
    expect((await run())?.fromCache).toBe(true);
    expect(prompts).toHaveLength(1);
  });

  it("keeps private manga requests out of stored translations and chapter context", async () => {
    const { run, records, prompts } = mockBubblePage(1, [
      "#1: 花子さん ||| 普通窗口译名", "#1: 花子さん ||| 私密窗口译名", "#1: 花子さん ||| 新的译名",
    ]);
    await run();
    expect((await run(undefined, 1, true))?.items[0]?.zh).toBe("私密窗口译名");
    expect(prompts[1]).not.toContain("普通窗口译名");
    expect((await run())?.items[0]?.zh).toBe("普通窗口译名");
    records.clear();
    await run(undefined, 2);
    expect(prompts[2]).not.toContain("私密窗口译名");
  });

  it("separates same-model endpoints in persistent results and chapter context", async () => {
    const { run, prompts } = mockBubblePage(1, ["#1: 花子さん ||| 第一服务", "#1: 花子さん ||| 第二服务"]);
    const other = "https://second.test/chat/completions";
    expect((await run())?.items[0]?.zh).toBe("第一服务");
    expect((await run(other, 1))?.items[0]?.zh).toBe("第二服务");
    expect(prompts[1]).not.toContain("第一服务");
    expect((await run())?.fromCache).toBe(true);
    expect(prompts).toHaveLength(2);
  });

  it("keeps pre-purge in-flight results out of IndexedDB and later page context", async () => {
    let finish!: (text: string) => void;
    const pending = new Promise<string>((resolve) => { finish = resolve; });
    const { run, prompts, records } = mockBubblePage(1, [pending, "#1: 花子さん ||| 新译名"]);
    const first = run();
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    await vision.purgeVisionCache(0);
    finish("#1: 花子さん ||| 旧译名");
    expect((await first)?.items[0]?.zh).toBe("旧译名");
    expect(records.size).toBe(0);
    expect((await run(undefined, 1))?.items[0]?.zh).toBe("新译名");
    expect(prompts[1]).not.toContain("旧译名");
  });

  it("recovers only missing #1 of the second six-box batch, preserving original indices and usage", async () => {
    const lines = Array.from({ length: 6 }, (_, i) => `#${i + 1} [V]: 原${i} ||| 译${i}`);
    const { boxes, run, prompts } = mockBubblePage(12, [
      lines.join("\n"), lines.slice(1).join("\n"), "#1 [V]: 今日は ||| 今天是授职仪式！",
    ]);
    boxes.reverse(); // Detection order is not reading order.
    const page = await run();
    expect(prompts).toHaveLength(3);
    expect(prompts.slice(0, 2).every((p) => p.includes("不要输出 @EXTRA"))).toBe(true);
    expect(prompts[2]).toContain("1 个编号框");
    expect(prompts[2]).toContain("不要输出 @EXTRA");
    expect(page?.items[5]?.zh).toBe("今天是授职仪式！");
    expect(page?.items[4]?.zh).toBe("译1");
    expect(page?.items.filter(Boolean)).toHaveLength(12);
    expect(page?.usage).toMatchObject({ requests: 3, inputTokens: 30 });
    expect((await run())?.fromCache).toBe(true);
    expect(prompts).toHaveLength(3);
  });

  it("handles Markdown-wrapped indices, ignores prose and only skips explicit NONE or non-bubble/weak detections", async () => {
    const { boxes, run, prompts } = mockBubblePage(6, [
      "### `#1 [V]: はい ||| 好的`\n```#2 [H]: 行く ||| 出发```\n**#3 [H]: NONE ||| NONE**\n### 4. 以下是译文：\n#99: 甲 ||| 乙",
      "#1: NONE",
    ]);
    boxes[4]!.label = 2;
    boxes[5]!.probability = 0.41;
    const page = await run();
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("1 个编号框");
    expect(page?.items.map((i) => i?.zh ?? null)).toEqual(["好的", "出发", null, null, null, null]);
    expect(page?.items[0]?.orientation).toBe("vertical");
    expect(page?.incomplete).toBeFalsy();
  });

  it("reuses compatible gateway options and drops a source-only fallback when repair confirms NONE", async () => {
    const { run, tokenLimits } = mockBubblePage(2, [
      400, "#1 [V]: 原文のみ\n### `#2` [H]: はい ||| 好的", "#1 [V]: NONE ||| NONE",
    ]);
    const page = await run();
    expect(tokenLimits).toEqual([8192, undefined, undefined]);
    expect(page?.items[0]).toBeNull();
    expect(page?.items[1]?.zh).toBe("好的");
    expect((await run())?.fromCache).toBe(true);
  });

  it("does not retry a failed repair or lose the other bubbles", async () => {
    const { run, prompts, records } = mockBubblePage(2, ["#2: 二 ||| 贰", 503]);
    const page = await run();
    expect(prompts).toHaveLength(2);
    expect(page?.incomplete).toBe(true);
    expect(page?.items[1]?.zh).toBe("贰");
    expect(records.size).toBe(0);
  });

  it("does not persist an unresolved high-confidence omission or reuse a legacy partial entry", async () => {
    const { records, run, prompts } = mockBubblePage(2, [
      "#2: 二 ||| 贰", "### Translation", "#1: 一 ||| 壹\n#2: 二 ||| 贰", "#1: 一 ||| 新\n#2: 二 ||| 贰",
    ]);
    const partial = await run();
    expect(partial?.items[1]?.zh).toBe("贰");
    expect(prompts).toHaveLength(2);
    expect(partial?.incomplete).toBe(true);
    expect(records.size).toBe(0);
    expect((await run())?.items[0]?.zh).toBe("壹");
    const [key] = [...records.keys()];
    records.set(key!, { key, items: partial?.items, extras: [], ts: Date.now() });
    expect((await run())?.items[0]?.zh).toBe("新");
    expect(prompts).toHaveLength(4);
  });

  it("bypasses IndexedDB vision cache when meta.bypassCache is true, calls VLM fresh, and overwrites the cached entry", async () => {
    const idbRecords = mockVisionCache();
    const { ctx } = createMemoryCanvasCtx(800, 1000);
    const boxes: Array<{ bounding: [number, number, number, number]; label: number }> = [
      { bounding: [60, 80, 140, 200], label: 1 },
    ];
    const visionCfg = {
      providerKind: "openai-compatible",
      apiUrl: "https://api.example.test/v1/chat/completions",
      key: "sk-cache-test",
      model: "gpt-4o-mini",
      targetLang: "zh-CN",
      reasoningEffort: "medium",
      mangaGlossary: "",
    };

    let callNum = 0;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      callNum += 1;
      const zhText = callNum === 1 ? "旧版译文" : "全新重翻译文";
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: `#1 [V]: 行くぞ ||| ${zhText}`,
              },
            },
          ],
        }),
      } as unknown as Response;
    });

    // 1. First run populates IDB cache
    const first = await vision.runMangaOcrPipeline(ctx, boxes, null, {
      visionCfg,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(first.boxesWithText[0]?.translatedText).toBe("旧版译文");
    expect(idbRecords.size).toBe(1);

    // 2. Second normal run hits IDB without calling VLM
    const second = await vision.runMangaOcrPipeline(ctx, boxes, null, {
      visionCfg,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(second.boxesWithText[0]?.translatedText).toBe("旧版译文");

    // 3. bypassCache: true skips IDB, calls VLM fresh, and overwrites IDB
    const forced = await vision.runMangaOcrPipeline(ctx, boxes, null, {
      visionCfg,
      bypassCache: true,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(forced.boxesWithText[0]?.translatedText).toBe("全新重翻译文");

    // 4. Subsequent normal run hits the freshly overwritten IDB entry
    const afterForce = await vision.runMangaOcrPipeline(ctx, boxes, null, {
      visionCfg,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(afterForce.boxesWithText[0]?.translatedText).toBe("全新重翻译文");
  });
});
