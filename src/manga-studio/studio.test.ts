import { h, render } from "preact";
import { describe, expect, it, vi } from "vitest";

const browserMock = vi.hoisted(() => ({
  runtime: {
    sendMessage: vi.fn(async () => undefined),
  },
  storage: {
    local: {
      get: vi.fn(async () => ({})),
      set: vi.fn(async () => undefined),
    },
    onChanged: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
  },
}));

vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import { buildZipBlob, readZipEntries } from "../shared/zip";
import { t as sharedT, type I18nKey, type UiLocale } from "../ui/shared/i18n";
import { studioT } from "./i18n";
import {
  computeBubbleHighlightStyle,
  formatSinglePageTranslateNotice,
  formatSinglePageUpscaleNotice,
  formatUpscaleSkipReason,
  getInitialInspectorOpen,
  MangaStudioApp,
  STUDIO_ARCHIVE_ACCEPT,
  STUDIO_IMAGE_ACCEPT,
  STUDIO_MOBILE_BREAKPOINT_PX,
} from "./index";
import {
  bytesToDataUrl,
  computePdfRenderScale,
  isSupportedMangaImagePath,
  loadImageFilesBook,
  loadStudioBookFromFiles,
  loadZipBookFromBytes,
  mimeTypeForPath,
} from "./loader";
import {
  createInitialPageState,
  exportStudioBook,
  normalizeEditableBoxes,
  rerenderPageWithBubbles,
  runBatchPageTranslation,
  runBatchPageUpscale,
  runSinglePageUpscale,
  translateStudioPage,
  updateBubbleInList,
  type MangaRendererBoxInput,
  type MangaRendererLike,
  type StudioPageState,
} from "./renderer-bridge";

/** Minimal valid baseline RGB JPEG (1x1) with SOF0 + EOI so PDF exporter accepts it directly. */
function makeMinimalBaselineJpeg(width = 100, height = 140, markerByte = 0x11): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xc0, // SOF0 (Baseline DCT)
    0x00, 0x11, // length = 17 (8 + 3*3)
    0x08, // 8-bit precision
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x03, // 3 components (RGB/YCbCr)
    0x01, 0x11, 0x00,
    0x02, 0x11, 0x00,
    0x03, 0x11, 0x00,
    0xff, 0xda, // SOS
    0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
    markerByte,
    0xff, 0xd9, // EOI
  ]);
}

async function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error("FileReader failed"));
    reader.readAsArrayBuffer(blob);
  });
}

function makeFileWithBytes(
  bytes: Uint8Array,
  name: string,
  type: string,
  relativePath?: string,
): { file: File; relativePath?: string } {
  const file = new File([bytes as BlobPart], name, { type });
  if (typeof file.arrayBuffer !== "function") {
    Object.defineProperty(file, "arrayBuffer", {
      value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    });
  }
  return { file, relativePath };
}

describe("Local Manga Studio — Loader", () => {
  it("loads .zip/.cbz lazily in natural page order while skipping __MACOSX, dot-files, and non-images", async () => {
    const p1Bytes = makeMinimalBaselineJpeg(800, 1200, 0x01);
    const p2Bytes = makeMinimalBaselineJpeg(800, 1200, 0x02);
    const p10Bytes = makeMinimalBaselineJpeg(800, 1200, 0x10);
    const junkBytes = new TextEncoder().encode("not an image");

    const archiveBlob = buildZipBlob(
      [
        { name: "ch01/p10.jpg", bytes: p10Bytes },
        { name: "__MACOSX/ch01/._p1.jpg", bytes: p1Bytes },
        { name: "ch01/.DS_Store", bytes: junkBytes },
        { name: "ch01/ComicInfo.xml", bytes: junkBytes },
        { name: "ch01/p2.jpg", bytes: p2Bytes },
        { name: "ch01/p1.jpg", bytes: p1Bytes },
        { name: "ch01/.hidden.png", bytes: p1Bytes },
      ],
      { mimeType: "application/vnd.comicbook+zip" },
    );
    const archiveBytes = await blobToUint8Array(archiveBlob);

    const book = loadZipBookFromBytes(archiveBytes, "OnePiece_Vol01.cbz");
    expect(book.sourceKind).toBe("cbz");
    expect(book.title).toBe("OnePiece_Vol01");
    expect(book.pages.map((p) => p.name)).toEqual(["p1.jpg", "p2.jpg", "p10.jpg"]);
    expect(book.pages.map((p) => p.path)).toEqual([
      "ch01/p1.jpg",
      "ch01/p2.jpg",
      "ch01/p10.jpg",
    ]);

    // Lazy extraction on demand
    const dataUrlPage2 = await book.loadPageDataUrl(1);
    expect(dataUrlPage2).toBe(bytesToDataUrl(p2Bytes, "image/jpeg"));

    const dataUrlPage10 = await book.loadPageDataUrl(2);
    expect(dataUrlPage10).toBe(bytesToDataUrl(p10Bytes, "image/jpeg"));

    await book.dispose();
    await expect(book.loadPageDataUrl(0)).rejects.toThrow(/disposed/i);
  });

  it("loads multi-image files / folders in natural order and skips hidden/non-image entries", async () => {
    const img2 = makeMinimalBaselineJpeg(600, 900, 0x22);
    const img10 = makeMinimalBaselineJpeg(600, 900, 0xaa);
    const img1 = makeMinimalBaselineJpeg(600, 900, 0x11);

    const inputs = [
      makeFileWithBytes(img10, "p10.jpg", "image/jpeg", "Vol03/p10.jpg"),
      makeFileWithBytes(
        new TextEncoder().encode("notes"),
        "readme.txt",
        "text/plain",
        "Vol03/readme.txt",
      ),
      makeFileWithBytes(img2, "p2.jpg", "image/jpeg", "Vol03/p2.jpg"),
      makeFileWithBytes(img1, "._p1.jpg", "image/jpeg", "__MACOSX/Vol03/._p1.jpg"),
      makeFileWithBytes(img1, "p1.jpg", "image/jpeg", "Vol03/p1.jpg"),
    ];

    const book = loadImageFilesBook(inputs);
    expect(book.sourceKind).toBe("images");
    expect(book.title).toBe("Vol03");
    expect(book.pages.map((p) => p.name)).toEqual(["p1.jpg", "p2.jpg", "p10.jpg"]);

    const firstDataUrl = await book.loadPageDataUrl(0);
    expect(firstDataUrl).toBe(bytesToDataUrl(img1, "image/jpeg"));

    // Also test smart dispatch via loadStudioBookFromFiles
    const viaSmart = await loadStudioBookFromFiles(inputs);
    expect(viaSmart.pages.map((p) => p.name)).toEqual(["p1.jpg", "p2.jpg", "p10.jpg"]);

    await book.dispose();
    await viaSmart.dispose();
  });

  it("computes crisp PDF render scale targeting ~1500px width while capping large-pt PDFs and thumbnails", () => {
    // Standard manga page 600x850 pt -> target width 1500 -> scale 2.5 => 1500x2125 <= 2200
    const stdScale = computePdfRenderScale(600, 850);
    expect(Math.round(600 * stdScale)).toBe(1500);
    expect(850 * stdScale).toBeLessThanOrEqual(2200);

    // Ultra-tall webtoon PDF page 600x1800 -> capped at maxDim 2200
    const tallScale = computePdfRenderScale(600, 1800);
    expect(Math.round(1800 * tallScale)).toBe(2200);

    // Large-pt PDF thumbnail (2000x3000 pt, maxDim 360) must NOT clamp upward to 0.25
    const largeThumbScale = computePdfRenderScale(2000, 3000, 240, 360);
    expect(Math.round(3000 * largeThumbScale)).toBeLessThanOrEqual(360);
    expect(largeThumbScale).toBeCloseTo(0.12, 4);
  });

  it("filters __MACOSX/._book.cbz before archive detection in loadStudioBookFromFiles", async () => {
    const p1Bytes = makeMinimalBaselineJpeg(600, 900, 0x11);
    const validCbzBlob = buildZipBlob([{ name: "001.jpg", bytes: p1Bytes }], {
      mimeType: "application/vnd.comicbook+zip",
    });
    const validCbzBytes = await blobToUint8Array(validCbzBlob);
    const corruptAppleDouble = new Uint8Array([0x00, 0x05, 0x16, 0x07]);

    const book = await loadStudioBookFromFiles([
      makeFileWithBytes(
        corruptAppleDouble,
        "._book.cbz",
        "application/vnd.comicbook+zip",
        "__MACOSX/._book.cbz",
      ),
      makeFileWithBytes(
        validCbzBytes,
        "book.cbz",
        "application/vnd.comicbook+zip",
        "book.cbz",
      ),
    ]);

    expect(book.sourceKind).toBe("cbz");
    expect(book.title).toBe("book");
    expect(book.pages).toHaveLength(1);
    await book.dispose();
  });
});

describe("Local Manga Studio — Export (ZIP / CBZ / PDF)", () => {
  it.each(["zip", "cbz", "pdf"] as const)("embeds pending bubble edits from the clean 2× base in %s", async (format) => {
    const old = makeMinimalBaselineJpeg(400, 640, 0x11);
    const edited = makeMinimalBaselineJpeg(800, 1280, 0x55);
    const book = loadImageFilesBook([makeFileWithBytes(old, "p1.jpg", "image/jpeg")]);
    const state: StudioPageState = {
      ...createInitialPageState(),
      status: "translated",
      translatedDataUrl: bytesToDataUrl(old, "image/jpeg"),
      upscaledBaseDataUrl: "data:image/png;base64,QkFTRQ==",
      editableBoxes: normalizeEditableBoxes([{ bounding: [5, 5, 30, 60], text: "已校对" }]),
      dirty: true,
    };
    const canvas = {
      toDataURL: () => bytesToDataUrl(edited, "image/jpeg"),
    } as unknown as HTMLCanvasElement;
    const decodeToCanvas = vi.fn(async () => ({ canvas, ctx: { canvas } as CanvasRenderingContext2D }));
    const renderPageBoxes = vi.fn();
    const result = await exportStudioBook(book, new Map([[0, state]]), format, {
      renderOptions: { decodeToCanvas, renderer: { renderPageBoxes }, fontFamily: "rounded" },
    });
    expect(decodeToCanvas).toHaveBeenCalledWith(state.upscaledBaseDataUrl);
    expect(renderPageBoxes.mock.calls[0]?.[1][0].translatedText).toBe("已校对");
    expect(renderPageBoxes.mock.calls[0]?.[3].fontFamily).toBe("rounded");
    const bytes = await blobToUint8Array(result.blob);
    if (format === "pdf") {
      const decoder = new TextDecoder("latin1");
      expect(decoder.decode(bytes)).toContain(decoder.decode(edited));
    } else {
      expect((await readZipEntries(bytes)).get("001.jpg")).toEqual(edited);
    }
    expect(state.dirty).toBe(true);
    await book.dispose();
  });

  it("exports translated pages alongside clean original wordless pages into valid .zip, .cbz, and .pdf", async () => {
    const orig1 = makeMinimalBaselineJpeg(800, 1100, 0x11);
    const orig2Wordless = makeMinimalBaselineJpeg(800, 1100, 0x22);
    const orig3 = makeMinimalBaselineJpeg(800, 1100, 0x33);
    const translated1 = makeMinimalBaselineJpeg(800, 1100, 0xa1);
    const translated3 = makeMinimalBaselineJpeg(800, 1100, 0xa3);

    const book = loadImageFilesBook([
      makeFileWithBytes(orig1, "p1.jpg", "image/jpeg", "TestManga/p1.jpg"),
      makeFileWithBytes(orig2Wordless, "p2.jpg", "image/jpeg", "TestManga/p2.jpg"),
      makeFileWithBytes(orig3, "p3.jpg", "image/jpeg", "TestManga/p3.jpg"),
    ]);

    const states = new Map<number, StudioPageState>([
      [
        0,
        {
          ...createInitialPageState(),
          status: "translated",
          translatedDataUrl: bytesToDataUrl(translated1, "image/jpeg"),
          translatedCount: 3,
        },
      ],
      [
        1,
        {
          ...createInitialPageState(),
          status: "wordless",
          translatedCount: 0,
        },
      ],
      [
        2,
        {
          ...createInitialPageState(),
          status: "translated",
          translatedDataUrl: bytesToDataUrl(translated3, "image/jpeg"),
          translatedCount: 2,
        },
      ],
    ]);

    // 1. CBZ export
    const cbzRes = await exportStudioBook(book, states, "cbz");
    expect(cbzRes.filename).toBe("TestManga.cbz");
    expect(cbzRes.blob.type).toBe("application/vnd.comicbook+zip");
    expect(cbzRes.pageCount).toBe(3);
    expect(cbzRes.translatedPageCount).toBe(2);

    const cbzEntries = await readZipEntries(await blobToUint8Array(cbzRes.blob));
    expect(Array.from(cbzEntries.keys())).toEqual(["001.jpg", "002.jpg", "003.jpg"]);
    expect(cbzEntries.get("001.jpg")).toEqual(translated1);
    expect(cbzEntries.get("002.jpg")).toEqual(orig2Wordless); // Wordless page keeps clean original!
    expect(cbzEntries.get("003.jpg")).toEqual(translated3);

    // 2. ZIP export
    const zipRes = await exportStudioBook(book, states, "zip");
    expect(zipRes.filename).toBe("TestManga.zip");
    expect(zipRes.blob.type).toBe("application/zip");
    const zipEntries = await readZipEntries(await blobToUint8Array(zipRes.blob));
    expect(zipEntries.size).toBe(3);

    // 3. PDF export (baseline JPEG fast-path, accurate 2-phase progress)
    const pdfProgress: Array<[number, number]> = [];
    const pdfRes = await exportStudioBook(book, states, "pdf", {
      onProgress: (done, total) => pdfProgress.push([done, total]),
    });
    expect(pdfRes.filename).toBe("TestManga.pdf");
    expect(pdfRes.blob.type).toBe("application/pdf");
    expect(pdfProgress).toEqual([
      [1, 6],
      [2, 6],
      [3, 6],
      [4, 6],
      [5, 6],
      [6, 6],
    ]);
    const pdfBytes = await blobToUint8Array(pdfRes.blob);
    const pdfText = new TextDecoder("latin1").decode(pdfBytes);
    expect(pdfText.startsWith("%PDF-1.4\n")).toBe(true);
    expect(pdfText).toContain("/Count 3");
    expect(pdfText.trimEnd().endsWith("%%EOF")).toBe(true);

    await book.dispose();
  });

  it("streams PDF and CBZ exports strictly page-by-page without pre-materializing all pages and zeroes dirty canvases immediately", async () => {
    const p0 = makeMinimalBaselineJpeg(800, 1200, 0x10);
    const p1 = makeMinimalBaselineJpeg(800, 1200, 0x20);
    const p2 = makeMinimalBaselineJpeg(800, 1200, 0x30);
    const rerendered0 = makeMinimalBaselineJpeg(800, 1200, 0x99);

    const book = loadImageFilesBook([
      makeFileWithBytes(p0, "p1.jpg", "image/jpeg", "StreamBook/p1.jpg"),
      makeFileWithBytes(p1, "p2.jpg", "image/jpeg", "StreamBook/p2.jpg"),
      makeFileWithBytes(p2, "p3.jpg", "image/jpeg", "StreamBook/p3.jpg"),
    ]);

    const origLoad = book.loadPageDataUrl.bind(book);
    const trace: string[] = [];
    let inFlight = 0;
    let maxConcurrent = 0;

    book.loadPageDataUrl = async (index: number) => {
      inFlight += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      trace.push(`load:${index}`);
      try {
        return await origLoad(index);
      } finally {
        inFlight -= 1;
      }
    };

    const states = new Map<number, StudioPageState>([
      [
        0,
        {
          ...createInitialPageState(),
          status: "translated",
          upscaledBaseDataUrl: bytesToDataUrl(p0, "image/jpeg"),
          editableBoxes: normalizeEditableBoxes([
            { bounding: [10, 10, 80, 120], text: "流式嵌字" },
          ]),
          dirty: true,
        },
      ],
      [
        1,
        {
          ...createInitialPageState(),
          status: "idle",
        },
      ],
      [
        2,
        {
          ...createInitialPageState(),
          status: "idle",
        },
      ],
    ]);

    let canvasW = 800;
    let canvasH = 1200;
    const trackedCanvas = {
      get width() {
        return canvasW;
      },
      set width(v: number) {
        canvasW = v;
        if (v === 0) trace.push("zeroCanvasWidth:0");
      },
      get height() {
        return canvasH;
      },
      set height(v: number) {
        canvasH = v;
        if (v === 0) trace.push("zeroCanvasHeight:0");
      },
      toDataURL: vi.fn(() => bytesToDataUrl(rerendered0, "image/jpeg")),
    } as unknown as HTMLCanvasElement;

    const decodeToCanvas = vi.fn(async () => {
      canvasW = 800;
      canvasH = 1200;
      trace.push("rerender:0");
      return {
        canvas: trackedCanvas,
        ctx: { canvas: trackedCanvas } as CanvasRenderingContext2D,
      };
    });

    const pdfRes = await exportStudioBook(book, states, "pdf", {
      renderOptions: {
        decodeToCanvas,
        renderer: { renderPageBoxes: vi.fn() },
      },
      convertPage: async (dataUrl) => {
        inFlight += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        trace.push(`convert:${dataUrl.length > 0 ? "ok" : "empty"}`);
        inFlight -= 1;
        return { jpegBytes: rerendered0, width: 800, height: 1200 };
      },
    });

    expect(pdfRes.pageCount).toBe(3);
    expect(pdfRes.translatedPageCount).toBe(1);
    expect(maxConcurrent).toBe(1);
    // Page 0 must be re-rendered, canvas zeroed, and transcoded to JPEG BEFORE page 1 is loaded
    expect(trace).toEqual([
      "rerender:0",
      "zeroCanvasWidth:0",
      "zeroCanvasHeight:0",
      "convert:ok",
      "load:1",
      "convert:ok",
      "load:2",
      "convert:ok",
    ]);

    // Verify cooperative cancellation via AbortSignal stops CBZ export mid-stream
    const abortCtrl = new AbortController();
    const cbzLoaded: number[] = [];
    book.loadPageDataUrl = async (index: number) => {
      cbzLoaded.push(index);
      if (index === 1) abortCtrl.abort();
      return origLoad(index);
    };

    await expect(
      exportStudioBook(book, new Map(), "cbz", { signal: abortCtrl.signal }),
    ).rejects.toThrow(/cancel|abort/i);
    expect(cbzLoaded).toEqual([0, 1]);

    await book.dispose();
  });
});

describe("Local Manga Studio — Translation Bridge & Zero-Cost Bubble Re-render", () => {
  it("sends byok_translate_manga_image with includeEditableData and normalizes editableBoxes", async () => {
    const sendMock = vi.fn(async (msg: Record<string, unknown>) => {
      expect(msg.type).toBe("byok_translate_manga_image");
      expect(msg.includeEditableData).toBe(true);
      expect(msg.bypassCache).toBe(true);
      expect(msg.pageUrl).toBe("local://manga-studio/book-42");
      return {
        ok: true,
        dataUrl: "data:image/webp;base64,AAAA",
        translatedCount: 2,
        editableBoxes: [
          {
            x: 100,
            y: 200,
            w: 120,
            h: 180,
            text: "你好世界",
            originalText: "こんにちは世界",
            direction: "vertical",
            bgColor: "rgb(255,255,255)",
            textColor: "rgb(18,18,18)",
            isSolidBg: true,
            fontScale: 1.1,
          },
          {
            bounding: [300, 50, 200, 90],
            translatedText: "第二句",
            originalText: "二つ目",
            orientation: "horizontal",
          },
        ],
      };
    });

    const outcome = await translateStudioPage({
      bookId: "book-42",
      pageKey: "local://manga-studio/book-42/1/p1.jpg",
      pageOrder: 0,
      imageDataUrl: "data:image/jpeg;base64,BBBB",
      bypassCache: true,
      sendMessage: sendMock,
    });

    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.status).toBe("translated");
      expect(outcome.editableBoxes).toHaveLength(2);
      expect(outcome.editableBoxes[0]).toMatchObject({
        x: 100,
        y: 200,
        w: 120,
        h: 180,
        text: "你好世界",
        originalText: "こんにちは世界",
        direction: "vertical",
        fontScale: 1.1,
      });
      expect(outcome.editableBoxes[1]).toMatchObject({
        x: 300,
        y: 50,
        w: 200,
        h: 90,
        text: "第二句",
        direction: "horizontal",
        fontScale: 1.0,
      });
    }
  });

  it("runs batch translation with bounded concurrency and supports AbortController cancellation", async () => {
    const pages = Array.from({ length: 6 }, (_, i) =>
      makeFileWithBytes(
        makeMinimalBaselineJpeg(400, 600, i + 1),
        `p${i + 1}.jpg`,
        "image/jpeg",
      ),
    );
    const book = loadImageFilesBook(pages);
    const controller = new AbortController();

    let active = 0;
    let peakActive = 0;
    let calls = 0;

    const sendMock = vi.fn(async (msg: Record<string, unknown>) => {
      active += 1;
      peakActive = Math.max(peakActive, active);
      calls += 1;
      await new Promise((r) => setTimeout(r, 15));
      active -= 1;
      if (calls >= 2) {
        controller.abort();
      }
      return {
        ok: true,
        dataUrl: String(msg.imageDataUrl),
        translatedCount: 1,
        editableBoxes: [],
      };
    });

    const summary = await runBatchPageTranslation({
      book,
      pageIndices: [0, 1, 2, 3, 4, 5],
      concurrency: 2,
      signal: controller.signal,
      sendMessage: sendMock,
    });

    expect(peakActive).toBeLessThanOrEqual(2);
    expect(summary.cancelled).toBe(true);
    expect(summary.done).toBeLessThan(6);
    await book.dispose();
  });

  it("updates bubble edits immutably and re-renders locally via renderPageBoxes with ZERO API calls", async () => {
    const initial = normalizeEditableBoxes([
      {
        id: "b1",
        x: 40,
        y: 60,
        w: 110,
        h: 220,
        text: "旧译文",
        originalText: "元のセリフ",
        direction: "auto",
        bgColor: "rgb(255,255,255)",
        textColor: "rgb(18,18,18)",
        isSolidBg: true,
        fontScale: 1.0,
      },
      {
        id: "b2",
        x: 240,
        y: 80,
        w: 180,
        h: 70,
        text: "保持不变",
        originalText: "そのまま",
        direction: "horizontal",
        fontScale: 1.0,
      },
    ]);

    const edited = updateBubbleInList(initial, "b1", {
      text: "精修后的新译文",
      direction: "vertical",
      fontScale: 1.25,
    });

    // Immutability check
    expect(initial[0]!.text).toBe("旧译文");
    expect(edited[0]!.text).toBe("精修后的新译文");
    expect(edited[0]!.direction).toBe("vertical");
    expect(edited[0]!.fontScale).toBe(1.25);

    // Mock canvas & renderer to verify exact local zero-API renderPageBoxes invocation
    const renderedCalls: Array<{
      boxes: MangaRendererBoxInput[];
      options: Record<string, unknown> | undefined;
    }> = [];
    const mockRenderer: MangaRendererLike = {
      renderPageBoxes(_ctx, boxes, getColorsFn, options) {
        // Trigger color callback to verify bgColor/textColor forwarding
        for (const box of boxes) {
          const colors = getColorsFn(box);
          expect(colors.primary).toBeTruthy();
          expect(colors.secondary).toBeTruthy();
        }
        renderedCalls.push({ boxes, options });
      },
    };

    const fakeCanvas = {
      width: 800,
      height: 1200,
      toDataURL: vi.fn(() => "data:image/webp;base64,UkVSRU5ERVJFRA=="),
    } as unknown as HTMLCanvasElement;
    const fakeCtx = { canvas: fakeCanvas } as unknown as CanvasRenderingContext2D;

    const result = await rerenderPageWithBubbles(
      "data:image/jpeg;base64,T1JJRw==",
      edited,
      {
        dir: "horizontal",
        fontFamily: "rounded",
        fontScale: 1.0,
        renderer: mockRenderer,
        decodeToCanvas: async () => ({ canvas: fakeCanvas, ctx: fakeCtx }),
      },
    );

    expect(result.dataUrl).toBe("data:image/webp;base64,UkVSRU5ERVJFRA==");
    expect(result.renderedCount).toBe(2);
    // Canvas zeroed after export to prevent GPU/RAM leaks
    expect(fakeCanvas.width).toBe(0);
    expect(fakeCanvas.height).toBe(0);

    // Single holistic renderPageBoxes pass with per-box fontScale carried on each box
    expect(renderedCalls).toHaveLength(1);
    const call = renderedCalls[0]!;
    expect(call.boxes).toHaveLength(2);
    expect(call.boxes[0]?.translatedText).toBe("精修后的新译文");
    expect(call.boxes[0]?.orientation).toBe("vertical");
    expect(call.boxes[0]?.fontScale).toBe(1.25);
    expect(call.boxes[1]?.fontScale).toBe(1.0);
    // Because a bubble explicitly asked for vertical while page dir was horizontal, dir is elevated to "auto"
    expect(call.options?.dir).toBe("auto");
    expect(call.options?.fontScale).toBe(1.0);
  });

  it("localizes studio UI strings across zh-CN, en, zh-TW, and ja", () => {
    expect(studioT("rerenderNow", {}, "zh-CN")).toBe("重新嵌字");
    expect(studioT("rerenderNow", {}, "en")).toBe("Re-render");
    expect(studioT("rerenderNow", {}, "zh-TW")).toBe("重新嵌字");
    expect(studioT("rerenderNow", {}, "ja")).toBe("再写植");
    expect(studioT("retryTranslation", { count: 3 }, "en")).toBe("Retry translation (3)");
    expect(studioT("retryUpscale", { count: 2 }, "en")).toBe("Retry upscale (2)");
  });
});

describe("Local Manga Studio — Desktop & Mobile UX Polish", () => {
  it("separates archive/PDF inputs (zero image types) from image inputs (no image/*) to avoid Android camera prompt", () => {
    const archiveTokens = STUDIO_ARCHIVE_ACCEPT.split(",");
    const imageTokens = STUDIO_IMAGE_ACCEPT.split(",");

    // Archive/PDF accept must contain ONLY archive/PDF types and ZERO image/* or image extensions
    expect(archiveTokens).toEqual([
      ".zip",
      ".cbz",
      ".pdf",
      "application/zip",
      "application/x-cbz",
      "application/pdf",
    ]);
    expect(STUDIO_ARCHIVE_ACCEPT).not.toContain("image/");
    for (const imgExt of [
      ".png",
      ".jpg",
      ".jpeg",
      ".webp",
      ".gif",
      ".bmp",
      ".avif",
    ]) {
      expect(archiveTokens).not.toContain(imgExt);
    }

    // Image accept must contain all loader.ts image extensions and NO image/* wildcard
    expect(STUDIO_IMAGE_ACCEPT).not.toContain("image/*");
    for (const ext of [
      ".png",
      ".jpg",
      ".jpeg",
      ".webp",
      ".gif",
      ".bmp",
      ".avif",
    ]) {
      expect(imageTokens).toContain(ext);
      expect(isSupportedMangaImagePath(`ch01/page${ext}`)).toBe(true);
      expect(mimeTypeForPath(`ch01/page${ext}`)).toMatch(/^image\//);
    }
    expect(mimeTypeForPath("ch01/page.bmp")).toBe("image/bmp");

    const host = document.createElement("div");
    document.body.appendChild(host);
    try {
      render(h(MangaStudioApp, null), host);
      const openArchive = host.querySelector<HTMLInputElement>("#studio-open-files");
      const dropArchive = host.querySelector<HTMLInputElement>("#studio-drop-files");
      const openImages = host.querySelector<HTMLInputElement>("#studio-open-images");
      const dropImages = host.querySelector<HTMLInputElement>("#studio-drop-images");
      const openFolder = host.querySelector<HTMLInputElement>("#studio-open-folder");
      const dropFolder = host.querySelector<HTMLInputElement>("#studio-drop-folder");

      expect(openArchive?.getAttribute("accept")).toBe(STUDIO_ARCHIVE_ACCEPT);
      expect(dropArchive?.getAttribute("accept")).toBe(STUDIO_ARCHIVE_ACCEPT);
      expect(openImages?.getAttribute("accept")).toBe(STUDIO_IMAGE_ACCEPT);
      expect(dropImages?.getAttribute("accept")).toBe(STUDIO_IMAGE_ACCEPT);

      for (const archiveInput of [openArchive, dropArchive]) {
        const accept = archiveInput?.getAttribute("accept") ?? "";
        expect(accept).not.toContain("image/");
        for (const imgExt of imageTokens) {
          expect(accept).not.toContain(imgExt);
        }
      }
      for (const imageInput of [openImages, dropImages]) {
        const accept = imageInput?.getAttribute("accept") ?? "";
        expect(accept).not.toContain("image/*");
      }

      // Directory pickers keep folder attributes intact without accept filtering
      expect(openFolder?.hasAttribute("webkitdirectory")).toBe(true);
      expect(dropFolder?.hasAttribute("webkitdirectory")).toBe(true);
      expect(openFolder?.getAttribute("accept")).toBeNull();
      expect(dropFolder?.getAttribute("accept")).toBeNull();
    } finally {
      render(null, host);
      host.remove();
    }
  });

  it("defaults Bubble Inspector to closed on narrow/mobile viewports (< 960px) and open on desktop (>= 960px)", () => {
    expect(STUDIO_MOBILE_BREAKPOINT_PX).toBe(960);

    // Mobile / narrow viewports -> closed
    expect(getInitialInspectorOpen({ innerWidth: 360 })).toBe(false);
    expect(getInitialInspectorOpen({ innerWidth: 959 })).toBe(false);
    expect(
      getInitialInspectorOpen({
        innerWidth: 1024,
        matchMedia: (q) => ({ matches: q === "(max-width: 959px)" }),
      }),
    ).toBe(false);

    // Desktop viewports -> open
    expect(getInitialInspectorOpen({ innerWidth: 960 })).toBe(true);
    expect(getInitialInspectorOpen({ innerWidth: 1280 })).toBe(true);
    expect(
      getInitialInspectorOpen({
        innerWidth: 1280,
        matchMedia: () => ({ matches: false }),
      }),
    ).toBe(true);

    // Non-DOM fallback -> open
    expect(getInitialInspectorOpen(undefined)).toBe(true);
  });

  it("renders inspector collapsed on 360px mobile viewport and allows toggling open/closed", async () => {
    const prevInnerWidth = window.innerWidth;
    const prevMatchMedia = window.matchMedia;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 360,
    });
    window.matchMedia = vi.fn((query: string) => ({
      matches: query === "(max-width: 959px)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    }));

    const host = document.createElement("div");
    document.body.appendChild(host);
    try {
      render(h(MangaStudioApp, null), host);
      const input = host.querySelector<HTMLInputElement>("#studio-open-images");
      expect(input).not.toBeNull();

      const imgBytes = makeMinimalBaselineJpeg(400, 600, 0x11);
      const { file } = makeFileWithBytes(imgBytes, "p1.jpg", "image/jpeg");
      Object.defineProperty(input!, "files", {
        configurable: true,
        value: [file],
      });
      input!.dispatchEvent(new Event("change", { bubbles: true }));

      // Wait for async loadStudioBookFromFiles + re-render
      await vi.waitFor(() => {
        expect(host.querySelector(".studio-workspace")).not.toBeNull();
      });

      // Inspector should default to CLOSED on 360px viewport
      expect(host.querySelector(".studio-inspector")).toBeNull();

      // Sidebar meta displays count and format badge with dedicated spaced elements
      expect(host.querySelector(".studio-sidebar-count")).not.toBeNull();
      expect(host.querySelector(".studio-sidebar-format")?.textContent).toBe(
        "IMAGES",
      );

      // Toggling toolbar button opens inspector; clicking close button collapses it again
      const toggleBtn = host.querySelector<HTMLButtonElement>(
        '.studio-toolbar-right button[aria-pressed="false"]',
      );
      expect(toggleBtn).not.toBeNull();
      toggleBtn!.click();
      await vi.waitFor(() => {
        expect(host.querySelector(".studio-inspector")).not.toBeNull();
      });

      const closeBtn = host.querySelector<HTMLButtonElement>(
        ".studio-inspector-header button",
      );
      expect(closeBtn).not.toBeNull();
      closeBtn!.click();
      await vi.waitFor(() => {
        expect(host.querySelector(".studio-inspector")).toBeNull();
      });
    } finally {
      render(null, host);
      host.remove();
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: prevInnerWidth,
      });
      window.matchMedia = prevMatchMedia;
    }
  });

  it("formats localized single-page translate and force re-translate notices for zh-CN, en, zh-TW, and ja", () => {
    expect(
      formatSinglePageTranslateNotice(
        { status: "translated", bypassCache: true, translatedCount: 5 },
        "zh-CN",
      ),
    ).toEqual({
      kind: "success",
      text: "单页强制重翻完成（5 处气泡）",
    });

    expect(
      formatSinglePageTranslateNotice(
        { status: "translated", bypassCache: true, translatedCount: 5 },
        "en",
      ),
    ).toEqual({
      kind: "success",
      text: "Single-page force re-translate done (5 bubbles)",
    });

    expect(
      formatSinglePageTranslateNotice(
        { status: "translated", bypassCache: false, translatedCount: 3 },
        "zh-CN",
      ),
    ).toEqual({
      kind: "success",
      text: "单页翻译完成（3 处气泡）",
    });

    expect(
      formatSinglePageTranslateNotice(
        { status: "translated", bypassCache: false, translatedCount: 3 },
        "en",
      ),
    ).toEqual({
      kind: "success",
      text: "Page translation complete (3 bubbles)",
    });

    expect(
      formatSinglePageTranslateNotice(
        { status: "wordless", bypassCache: true },
        "zh-CN",
      ),
    ).toEqual({
      kind: "info",
      text: "本页未检测到需要翻译的文字",
    });

    expect(
      formatSinglePageTranslateNotice(
        { status: "wordless", bypassCache: false },
        "en",
      ),
    ).toEqual({
      kind: "info",
      text: "No translatable text detected on this page",
    });

    expect(
      formatSinglePageTranslateNotice(
        { status: "error", bypassCache: true, error: "Quota exceeded" },
        "en",
      ),
    ).toEqual({
      kind: "error",
      text: "Single-page force re-translate failed: Quota exceeded",
    });

    expect(
      formatSinglePageTranslateNotice(
        { status: "error", bypassCache: false, error: "网络超时" },
        "zh-CN",
      ),
    ).toEqual({
      kind: "error",
      text: "单页翻译失败：网络超时",
    });

    expect(
      formatSinglePageTranslateNotice(
        { status: "translated", bypassCache: true, translatedCount: 2 },
        "zh-TW",
      ).text,
    ).toBe("單頁強制重翻完成（2 處氣泡）");

    expect(
      formatSinglePageTranslateNotice(
        { status: "translated", bypassCache: false, translatedCount: 2 },
        "ja",
      ).text,
    ).toBe("単ページ翻訳完了（吹き出し 2 箇所）");
  });

  it("clears stale banner on start and updates status banner after single-page translate and force re-translate", async () => {
    const prevChrome = (globalThis as { chrome?: unknown }).chrome;
    let resolveSecondCall: ((value: unknown) => void) | null = null;
    const sendMessage = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        dataUrl: "data:image/webp;base64,AAAA",
        translatedCount: 2,
        editableBoxes: [
          { x: 10, y: 10, w: 80, h: 40, text: "第一句", originalText: "one" },
          { x: 10, y: 60, w: 80, h: 40, text: "第二句", originalText: "two" },
        ],
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecondCall = resolve;
          }),
      );

    (globalThis as { chrome?: unknown }).chrome = {
      runtime: { sendMessage },
    };

    const host = document.createElement("div");
    document.body.appendChild(host);
    try {
      render(h(MangaStudioApp, null), host);
      const input = host.querySelector<HTMLInputElement>("#studio-open-files");
      const imgBytes = makeMinimalBaselineJpeg(400, 600, 0x11);
      const { file } = makeFileWithBytes(imgBytes, "p1.jpg", "image/jpeg");
      Object.defineProperty(input!, "files", {
        configurable: true,
        value: [file],
      });
      input!.dispatchEvent(new Event("change", { bubbles: true }));

      await vi.waitFor(() => {
        expect(host.querySelector(".studio-workspace")).not.toBeNull();
      });

      // Trigger normal single-page translate
      const getSingleBtn = () =>
        host.querySelector<HTMLButtonElement>(
          ".studio-stage-bar .studio-stage-group:last-child > button.ui-button",
        );

      const translateBtn = getSingleBtn();
      expect(translateBtn).not.toBeNull();
      translateBtn!.click();

      await vi.waitFor(() => {
        const banner = host.querySelector(".studio-banner");
        expect(banner).not.toBeNull();
        expect(banner?.textContent).toMatch(/2/);
      });
      expect(sendMessage).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          type: "byok_translate_manga_image",
          bypassCache: false,
        }),
      );

      // Trigger force re-translate -> stale notice must clear immediately while in-flight
      const forceBtn = getSingleBtn();
      expect(forceBtn).not.toBeNull();
      forceBtn!.click();

      await vi.waitFor(() => {
        expect(host.querySelector(".studio-banner")).toBeNull();
      });
      expect(resolveSecondCall).not.toBeNull();

      // Resolve force re-translate with 4 bubbles -> updated completion notice shown
      resolveSecondCall!({
        ok: true,
        dataUrl: "data:image/webp;base64,BBBB",
        translatedCount: 4,
        editableBoxes: [],
      });

      await vi.waitFor(() => {
        const banner = host.querySelector(".studio-banner");
        expect(banner).not.toBeNull();
        expect(banner?.textContent).toMatch(/4/);
      });
      expect(sendMessage).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          type: "byok_translate_manga_image",
          bypassCache: true,
        }),
      );
    } finally {
      render(null, host);
      host.remove();
      (globalThis as { chrome?: unknown }).chrome = prevChrome;
    }
  });
});

describe("Local Manga Studio — 2x Upscale Support & 4-Locale i18n", () => {
  it("prefers upscaledBaseDataUrl in rerenderPageWithBubbles when present and falls back to originalDataUrl otherwise", async () => {
    const decodedSources: string[] = [];
    const mockRenderer: MangaRendererLike = {
      renderPageBoxes() {
        // no-op
      },
    };
    const makeDecode = () => async (src: string) => {
      decodedSources.push(src);
      const canvas = {
        width: 1600,
        height: 2400,
        toDataURL: vi.fn(() => "data:image/webp;base64,UkVSRU5ERVJFRDI="),
      } as unknown as HTMLCanvasElement;
      return {
        canvas,
        ctx: { canvas } as unknown as CanvasRenderingContext2D,
      };
    };

    const bubbles = normalizeEditableBoxes([
      {
        id: "b1",
        x: 200,
        y: 300,
        w: 220,
        h: 360,
        text: "2× 超分后精修气泡",
        originalText: "セリフ",
        direction: "vertical",
        bgColor: "rgb(255,255,255)",
        textColor: "rgb(18,18,18)",
        isSolidBg: true,
        fontScale: 1.0,
      },
    ]);

    const origSrc = "data:image/jpeg;base64,T1JJR18xWA==";
    const upscaledBaseSrc = "data:image/webp;base64,VVBfMlhfQkFTRQ==";

    // 1. When upscaledBaseDataUrl is provided, decodeToCanvas receives the pristine 2x base
    await rerenderPageWithBubbles(origSrc, bubbles, {
      upscaledBaseDataUrl: upscaledBaseSrc,
      renderer: mockRenderer,
      decodeToCanvas: makeDecode(),
    });
    expect(decodedSources[0]).toBe(upscaledBaseSrc);

    // 2. When upscaledBaseDataUrl is omitted, decodeToCanvas receives originalDataUrl
    await rerenderPageWithBubbles(origSrc, bubbles, {
      renderer: mockRenderer,
      decodeToCanvas: makeDecode(),
    });
    expect(decodedSources[1]).toBe(origSrc);
  });

  it("forwards upscaleModel in translateStudioPage, preserves upscaledBaseDataUrl, and keeps wordless 2x upscaled dataUrl", async () => {
    const sendMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        dataUrl: "data:image/webp;base64,VFJBTlNMQVRFRA==",
        translatedCount: 1,
        upscaled: true,
        upscaledBaseDataUrl: "data:image/webp;base64,UFJJU1RJTkVfMlg=",
        upscaleModelUsed: "artcnn-c4f32",
        upscaleBackend: "webgpu",
        editableBoxes: [
          { x: 100, y: 120, w: 180, h: 240, text: "译文", originalText: "原文" },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        dataUrl: "data:image/webp;base64,V09SRExFU1NfMlg=",
        translatedCount: 0,
        upscaled: true,
        upscaleModelUsed: "artcnn-c4f32",
        upscaleDowngradedFrom: "waifu2x-upconv7",
        editableBoxes: [],
      });

    const translatedOutcome = await translateStudioPage({
      bookId: "book-up",
      pageKey: "local://manga-studio/book-up/1/p1.jpg",
      pageOrder: 0,
      imageDataUrl: "data:image/jpeg;base64,T1JJRzE=",
      upscaleModel: "waifu2x-upconv7",
      sendMessage: sendMock,
    });

    expect(sendMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        type: "byok_translate_manga_image",
        upscaleModel: "waifu2x-upconv7",
      }),
    );
    expect(translatedOutcome.ok).toBe(true);
    if (translatedOutcome.ok) {
      expect(translatedOutcome.status).toBe("translated");
      expect(translatedOutcome.upscaled).toBe(true);
      expect(translatedOutcome.upscaledBaseDataUrl).toBe(
        "data:image/webp;base64,UFJJU1RJTkVfMlg=",
      );
    }

    const wordlessUpscaled = await translateStudioPage({
      bookId: "book-up",
      pageKey: "local://manga-studio/book-up/2/p2.jpg",
      pageOrder: 1,
      imageDataUrl: "data:image/jpeg;base64,T1JJRzI=",
      upscaleModel: "waifu2x-upconv7",
      sendMessage: sendMock,
    });
    expect(wordlessUpscaled.ok).toBe(true);
    if (wordlessUpscaled.ok) {
      expect(wordlessUpscaled.status).toBe("wordless");
      expect(wordlessUpscaled.upscaled).toBe(true);
      expect(wordlessUpscaled.dataUrl).toBe(
        "data:image/webp;base64,V09SRExFU1NfMlg=",
      );
      expect(wordlessUpscaled.upscaledBaseDataUrl).toBe(
        "data:image/webp;base64,V09SRExFU1NfMlg=",
      );
      expect(wordlessUpscaled.upscaleDowngradedFrom).toBe("waifu2x-upconv7");
    }
  });

  it("handles runSinglePageUpscale and runBatchPageUpscale transitions (upscaled, skipped HD/webtoon, error)", async () => {
    // 1. Single page upscaled success
    const singleOk = await runSinglePageUpscale({
      imageDataUrl: "data:image/jpeg;base64,T1JJRw==",
      upscaleModel: "artcnn-c4f32",
      sendMessage: vi.fn(async (msg) => {
        expect(msg).toEqual({
          type: "byok_upscale_manga_image",
          imageDataUrl: "data:image/jpeg;base64,T1JJRw==",
          upscaleModel: "artcnn-c4f32",
          ignoreResolutionCap: false,
        });
        return {
          ok: true,
          upscaled: true,
          scale: 2 as const,
          dataUrl: "data:image/webp;base64,MlhfT0s=",
          effectiveModel: "artcnn-c4f32",
          backend: "webgpu",
          elapsedMs: 145,
        };
      }),
    });
    expect(singleOk).toEqual({
      ok: true,
      upscaled: true,
      scale: 2,
      dataUrl: "data:image/webp;base64,MlhfT0s=",
      effectiveModel: "artcnn-c4f32",
      backend: "webgpu",
      downgradedFrom: undefined,
      elapsedMs: 145,
    });

    // 2. Single page skipped (already HD)
    const singleSkipped = await runSinglePageUpscale({
      imageDataUrl: "data:image/jpeg;base64,SEQ=",
      upscaleModel: "waifu2x-upconv7",
      sendMessage: vi.fn(async () => ({
        ok: true,
        upscaled: false,
        scale: 1 as const,
        skippedReason: "already_hd",
      })),
    });
    expect(singleSkipped).toMatchObject({
      ok: true,
      upscaled: false,
      skippedReason: "already_hd",
    });

    // 3. Single page error
    const singleErr = await runSinglePageUpscale({
      imageDataUrl: "data:image/jpeg;base64,RVJS",
      upscaleModel: "span-ludvae",
      sendMessage: vi.fn(async () => ({
        ok: false,
        error: "ONNX session failed",
      })),
    });
    expect(singleErr).toEqual({
      ok: false,
      error: "ONNX session failed",
    });

    // 4. Batch upscale across 4 pages: 1 upscaled (downgraded), 1 skipped HD, 1 skipped webtoon, 1 error
    const book = loadImageFilesBook([
      makeFileWithBytes(makeMinimalBaselineJpeg(600, 900, 0x01), "p1.jpg", "image/jpeg"),
      makeFileWithBytes(makeMinimalBaselineJpeg(1400, 2000, 0x02), "p2.jpg", "image/jpeg"),
      makeFileWithBytes(makeMinimalBaselineJpeg(800, 4200, 0x03), "p3.jpg", "image/jpeg"),
      makeFileWithBytes(makeMinimalBaselineJpeg(600, 900, 0x04), "p4.jpg", "image/jpeg"),
    ]);

    const events: string[] = [];
    const batchSend = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        upscaled: true,
        scale: 2,
        dataUrl: "data:image/webp;base64,UDFfMlg=",
        downgradedFrom: "waifu2x-upconv7",
        elapsedMs: 210,
      })
      .mockResolvedValueOnce({
        ok: true,
        upscaled: false,
        scale: 1,
        skippedReason: "already_hd",
      })
      .mockResolvedValueOnce({
        ok: true,
        upscaled: false,
        scale: 1,
        skippedReason: "too_tall_webtoon",
      })
      .mockResolvedValueOnce({
        ok: false,
        error: "Out of memory",
      });

    const summary = await runBatchPageUpscale({
      book,
      pageIndices: [0, 1, 2, 3],
      upscaleModel: "waifu2x-upconv7",
      sendMessage: batchSend,
      onPageStart: (i) => events.push(`start:${i}`),
      onPageDone: (i, out) =>
        events.push(`done:${i}:${out.upscaled ? "upscaled" : out.skippedReason}`),
      onPageError: (i, err) => events.push(`err:${i}:${err}`),
    });

    expect(summary).toEqual({
      done: 4,
      total: 4,
      upscaled: 1,
      skipped: 2,
      failed: 1,
      cancelled: false,
      downgradedFrom: "waifu2x-upconv7",
    });
    expect(events).toEqual([
      "start:0",
      "done:0:upscaled",
      "start:1",
      "done:1:already_hd",
      "start:2",
      "done:2:too_tall_webtoon",
      "start:3",
      "err:3:Out of memory",
    ]);

    await book.dispose();
  });

  it("auto-selects artcnn-c4f32 when clicking single-page upscale while upscaleModel is off", async () => {
    const prevChrome = (globalThis as { chrome?: unknown }).chrome;
    const sendMessage = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        upscaled: true,
        scale: 2,
        dataUrl: "data:image/webp;base64,VVBfMlg=",
        elapsedMs: 120,
      })
      .mockResolvedValueOnce({
        ok: true,
        upscaled: false,
        scale: 1,
        skippedReason: "already_hd",
      });

    (globalThis as { chrome?: unknown }).chrome = {
      runtime: { sendMessage },
    };

    const host = document.createElement("div");
    document.body.appendChild(host);
    try {
      render(h(MangaStudioApp, null), host);
      const input = host.querySelector<HTMLInputElement>("#studio-open-images");
      const { file } = makeFileWithBytes(
        makeMinimalBaselineJpeg(500, 750, 0x11),
        "p1.jpg",
        "image/jpeg",
      );
      Object.defineProperty(input!, "files", {
        configurable: true,
        value: [file],
      });
      input!.dispatchEvent(new Event("change", { bubbles: true }));

      await vi.waitFor(() => {
        expect(host.querySelector(".studio-workspace")).not.toBeNull();
      });

      const select = host.querySelector<HTMLSelectElement>("#studio-upscale-select");
      expect(select?.value).toBe("off");

      const upscalePageBtn = host.querySelector<HTMLButtonElement>(
        "#studio-upscale-page",
      );
      expect(upscalePageBtn).not.toBeNull();
      upscalePageBtn!.click();

      await vi.waitFor(() => {
        expect(host.querySelector(".studio-banner-success")).not.toBeNull();
      });

      // Model auto-switched from "off" to "artcnn-c4f32"
      expect(select?.value).toBe("artcnn-c4f32");
      expect(sendMessage).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          type: "byok_upscale_manga_image",
          upscaleModel: "artcnn-c4f32",
          ignoreResolutionCap: false,
        }),
      );

      // Second click returns skipped (already_hd) -> info notice displayed
      upscalePageBtn!.click();
      await vi.waitFor(() => {
        expect(host.querySelector(".studio-banner-info")).not.toBeNull();
      });
    } finally {
      render(null, host);
      host.remove();
      (globalThis as { chrome?: unknown }).chrome = prevChrome;
    }
  });

  it("formats upscale & wordless-upscaled notices and defines all upscale i18n keys across zh-CN, zh-TW, en, and ja", () => {
    expect(
      formatSinglePageUpscaleNotice(
        { status: "upscaled", elapsedMs: 180 },
        "en",
      ),
    ).toEqual({
      kind: "success",
      text: "Page upscaled 2× (180ms · 0 API calls)",
    });

    expect(
      formatSinglePageUpscaleNotice(
        { status: "skipped", skippedReason: "already_hd" },
        "zh-CN",
      ),
    ).toEqual({
      kind: "info",
      text: "本页已跳过超分（分辨率已足够清晰）",
    });

    expect(
      formatSinglePageTranslateNotice(
        { status: "wordless", bypassCache: false, upscaled: true },
        "en",
      ),
    ).toEqual({
      kind: "success",
      text: "No text detected; page upscaled 2× locally",
    });

    const requiredSharedKeys: I18nKey[] = [
      "floatBall.upscaleLabel",
      "floatBall.upscaleOff",
      "floatBall.upscaleArtcnn",
      "floatBall.upscaleWaifu2x",
      "floatBall.upscaleSpan",
      "floatBall.upscaleSwitched",
      "manga.upscaleDowngraded",
      "manga.upscaleModel",
      "manga.upscaleHint",
      "manga.upscaleOff",
      "manga.upscaleArtcnn",
      "manga.upscaleWaifu2x",
      "manga.upscaleSpan",
      "manga.upscaleWebgpuReady",
      "manga.upscaleWasmFallback",
      "manga.upscaleProbing",
    ];
    const locales: UiLocale[] = ["zh-CN", "zh-TW", "en", "ja"];
    for (const locale of locales) {
      for (const key of requiredSharedKeys) {
        const val = sharedT(key, { mode: "Fast" }, locale);
        expect(val, `${locale}:${key}`).toBeTruthy();
        expect(val, `${locale}:${key}`).not.toBe(key);
      }
      expect(studioT("upscalePage", {}, locale)).toBeTruthy();
      expect(studioT("upscaleAll", {}, locale)).toBeTruthy();
      expect(studioT("statusUpscaled", {}, locale)).toBeTruthy();
    }

    // Verify exact locale differentiation (ja and zh-TW are truly localized, not falling back to en/zh-CN)
    expect(sharedT("floatBall.upscaleLabel", {}, "zh-CN")).toBe("漫画 2× 超分");
    expect(sharedT("floatBall.upscaleLabel", {}, "zh-TW")).toBe("漫畫 2× 超解析");
    expect(sharedT("floatBall.upscaleLabel", {}, "en")).toBe("Manga 2× Upscale");
    expect(sharedT("floatBall.upscaleLabel", {}, "ja")).toBe("漫画 2× 超解像");
    expect(sharedT("manga.upscaleOff", {}, "zh-TW")).toBe("關閉（預設）");
    expect(sharedT("manga.upscaleOff", {}, "ja")).toBe("オフ（既定）");

    // Verify "too_small" skip reason localization across all 4 locales
    expect(formatUpscaleSkipReason("too_small", "zh-CN")).toBe("图片尺寸过小，无需超分");
    expect(formatUpscaleSkipReason("too_small", "zh-TW")).toBe("圖片尺寸過小，無需超解析");
    expect(formatUpscaleSkipReason("too_small", "en")).toBe("image is too small to upscale");
    expect(formatUpscaleSkipReason("too_small", "ja")).toBe("画像サイズが小さすぎるためスキップ");
  });

  it("exports status='upscaled' pages with their 2x upscaled image bytes in CBZ and ZIP", async () => {
    const orig1 = makeMinimalBaselineJpeg(600, 900, 0x11);
    const orig2 = makeMinimalBaselineJpeg(600, 900, 0x22);
    const upscaled1 = makeMinimalBaselineJpeg(1200, 1800, 0xee);

    const book = loadImageFilesBook([
      makeFileWithBytes(orig1, "p1.jpg", "image/jpeg", "UpscaledVol/p1.jpg"),
      makeFileWithBytes(orig2, "p2.jpg", "image/jpeg", "UpscaledVol/p2.jpg"),
    ]);

    const states = new Map<number, StudioPageState>([
      [
        0,
        {
          ...createInitialPageState(),
          status: "upscaled",
          translatedDataUrl: bytesToDataUrl(upscaled1, "image/jpeg"),
          upscaledBaseDataUrl: bytesToDataUrl(upscaled1, "image/jpeg"),
          upscaled: true,
          translatedCount: 0,
        },
      ],
    ]);

    const cbzRes = await exportStudioBook(book, states, "cbz");
    expect(cbzRes.pageCount).toBe(2);
    expect(cbzRes.translatedPageCount).toBe(1);
    const cbzEntries = await readZipEntries(await blobToUint8Array(cbzRes.blob));
    expect(cbzEntries.get("001.jpg")).toEqual(upscaled1);
    expect(cbzEntries.get("002.jpg")).toEqual(orig2);

    const zipRes = await exportStudioBook(book, states, "zip");
    const zipEntries = await readZipEntries(await blobToUint8Array(zipRes.blob));
    expect(zipEntries.get("001.jpg")).toEqual(upscaled1);
    expect(zipEntries.get("002.jpg")).toEqual(orig2);

    await book.dispose();
  });

  it("scales 2x bubble highlight coordinates by 0.5 when viewing the 1x original image", () => {
    const bubble = { x: 200, y: 400, w: 300, h: 600 };
    // Viewing 2x upscaled translated image (naturalSize = 1600x2400)
    expect(
      computeBubbleHighlightStyle(bubble, { w: 1600, h: 2400 }, false),
    ).toEqual({
      left: "12.5%",
      top: `${(400 / 2400) * 100}%`,
      width: "18.75%",
      height: "25%",
    });
    // Viewing 1x original image while page was upscaled 2x (naturalSize = 800x1200) -> exact same % box!
    expect(
      computeBubbleHighlightStyle(bubble, { w: 800, h: 1200 }, true),
    ).toEqual({
      left: "12.5%",
      top: `${(400 / 2400) * 100}%`,
      width: "18.75%",
      height: "25%",
    });
  });

  it("clears stale upscaledBaseDataUrl when force-retranslating with upscaleModel='off'", async () => {
    const prevChrome = (globalThis as { chrome?: unknown }).chrome;
    const sendMessage = vi
      .fn()
      // 1st call: translated with 2x upscale enabled
      .mockResolvedValueOnce({
        ok: true,
        dataUrl: "data:image/webp;base64,VFJBTlNfMlg=",
        upscaled: true,
        upscaledBaseDataUrl: "data:image/webp;base64,QkFTRV8yWA==",
        translatedCount: 1,
        editableBoxes: [
          { x: 200, y: 300, w: 160, h: 240, text: "2× 译文", originalText: "orig" },
        ],
      })
      // 2nd call: force re-translate after switching upscaleModel back to "off" (no upscaledBaseDataUrl)
      .mockResolvedValueOnce({
        ok: true,
        dataUrl: "data:image/webp;base64,VFJBTlNfMVg=",
        upscaled: false,
        translatedCount: 1,
        editableBoxes: [
          { x: 100, y: 150, w: 80, h: 120, text: "1× 译文", originalText: "orig" },
        ],
      });

    (globalThis as { chrome?: unknown }).chrome = {
      runtime: { sendMessage },
    };

    const host = document.createElement("div");
    document.body.appendChild(host);
    try {
      render(h(MangaStudioApp, null), host);
      const input = host.querySelector<HTMLInputElement>("#studio-open-images");
      const { file } = makeFileWithBytes(
        makeMinimalBaselineJpeg(400, 600, 0x11),
        "p1.jpg",
        "image/jpeg",
      );
      Object.defineProperty(input!, "files", {
        configurable: true,
        value: [file],
      });
      input!.dispatchEvent(new Event("change", { bubbles: true }));

      await vi.waitFor(() => {
        expect(host.querySelector(".studio-workspace")).not.toBeNull();
      });

      const select = host.querySelector<HTMLSelectElement>("#studio-upscale-select")!;
      select.value = "artcnn-c4f32";
      select.dispatchEvent(new Event("change", { bubbles: true }));

      const translateBtn = () =>
        host.querySelector<HTMLButtonElement>(
          ".studio-stage-bar .studio-stage-group:last-child > button.ui-button",
        )!;

      // 1st translate with 2x upscale
      translateBtn().click();
      await vi.waitFor(() => {
        const img = host.querySelector<HTMLImageElement>(".studio-page-img");
        expect(img?.getAttribute("src")).toBe("data:image/webp;base64,VFJBTlNfMlg=");
      });

      // Switch upscaleModel back to "off" and force re-translate
      select.value = "off";
      select.dispatchEvent(new Event("change", { bubbles: true }));

      translateBtn().click();
      await vi.waitFor(() => {
        const img = host.querySelector<HTMLImageElement>(".studio-page-img");
        expect(img?.getAttribute("src")).toBe("data:image/webp;base64,VFJBTlNfMVg=");
      });
      expect(sendMessage).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          type: "byok_translate_manga_image",
          bypassCache: true,
          upscaleModel: "off",
        }),
      );

      // Verify stale upscaledBaseDataUrl was cleared: clicking re-render attempts to decode the 1x original JPEG (not BASE_2X)
      const decodedSrcs: string[] = [];
      const OrigImage = globalThis.Image;
      class MockImage {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        naturalWidth = 400;
        naturalHeight = 600;
        set src(val: string) {
          decodedSrcs.push(val);
          queueMicrotask(() => this.onerror?.());
        }
      }
      (globalThis as { Image: unknown }).Image = MockImage;
      try {
        const rerenderBtn = host.querySelector<HTMLButtonElement>(
          ".studio-inspector-action-btns button.ui-button-primary",
        );
        expect(rerenderBtn).not.toBeNull();
        rerenderBtn!.click();
        await vi.waitFor(() => {
          expect(decodedSrcs.length).toBeGreaterThan(0);
        });
        expect(decodedSrcs[0]).toMatch(/^data:image\/jpeg;base64,/);
        expect(decodedSrcs[0]).not.toBe("data:image/webp;base64,QkFTRV8yWA==");
      } finally {
        (globalThis as { Image: unknown }).Image = OrigImage;
      }
    } finally {
      render(null, host);
      host.remove();
      (globalThis as { chrome?: unknown }).chrome = prevChrome;
    }
  });

  it("retries offline upscale failures without sending those pages to translation, including mixed failures", async () => {
    const sendMessage = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: "GPU error" })
      .mockResolvedValueOnce({ ok: false, error: "GPU error again" })
      .mockResolvedValueOnce({ ok: false, error: "Translation error" })
      .mockResolvedValueOnce({ ok: true, upscaled: true, dataUrl: "data:image/webp;base64,AAAA" })
      .mockResolvedValueOnce({ ok: true, translatedCount: 0 });
    vi.stubGlobal("chrome", { runtime: { sendMessage } });
    const host = document.createElement("div");
    document.body.append(host);
    try {
      render(h(MangaStudioApp, null), host);
      const input = host.querySelector<HTMLInputElement>("#studio-open-images")!;
      Object.defineProperty(input, "files", {
        configurable: true,
        value: [1, 2].map((i) => makeFileWithBytes(
          makeMinimalBaselineJpeg(400, 600, i), `p${i}.jpg`, "image/jpeg",
        ).file),
      });
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await vi.waitFor(() => expect(host.querySelectorAll(".studio-thumb-card")).toHaveLength(2));
      const button = (selector: string) => host.querySelector<HTMLButtonElement>(selector)!;
      button("#studio-upscale-page").click();
      await vi.waitFor(() => expect(host.querySelector(".studio-stage-error")).not.toBeNull());
      button(".studio-stage-error button").click();
      await vi.waitFor(() => expect(host.textContent).toContain("GPU error again"));
      expect(sendMessage.mock.calls[1]![0].type).toBe("byok_upscale_manga_image");

      button(".studio-thumb-card:nth-child(2)").click();
      await vi.waitFor(() => expect(host.querySelector(".studio-stage-error")).toBeNull());
      button(".studio-stage-bar .studio-stage-group:last-child > button.ui-button").click();
      await vi.waitFor(() => expect(host.textContent).toContain("Translation error"));
      button("#studio-retry-upscale").click();
      await vi.waitFor(() => expect(host.querySelector("#studio-retry-upscale")).toBeNull());
      expect(sendMessage).toHaveBeenCalledTimes(4);
      expect(sendMessage.mock.calls[3]![0]).toMatchObject({
        type: "byok_upscale_manga_image",
        imageDataUrl: sendMessage.mock.calls[0]![0].imageDataUrl,
      });
      button("#studio-retry-translate").click();
      await vi.waitFor(() => expect(host.querySelector("#studio-retry-translate")).toBeNull());
      expect(sendMessage).toHaveBeenCalledTimes(5);
      expect(sendMessage.mock.calls[4]![0]).toMatchObject({
        type: "byok_translate_manga_image", pageOrder: 1, bypassCache: true,
      });
    } finally {
      render(null, host);
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it("protects edited translations from single and batch upscale and enforces synchronous busy-state guard", async () => {
    const prevChrome = (globalThis as { chrome?: unknown }).chrome;
    let resolveInFlight: ((val: unknown) => void) | null = null;
    const sendMessage = vi.fn((msg: Record<string, unknown>) => {
      if (msg.type === "byok_translate_manga_image") {
        return Promise.resolve({
          ok: true,
          dataUrl: "data:image/webp;base64,UDFfVFJBTlM=",
          translatedCount: 2,
          editableBoxes: [
            { x: 10, y: 10, w: 60, h: 40, text: "已译", originalText: "orig" },
          ],
        });
      }
      return new Promise((resolve) => {
        resolveInFlight = resolve;
      });
    });

    (globalThis as { chrome?: unknown }).chrome = {
      runtime: { sendMessage },
    };

    const host = document.createElement("div");
    document.body.appendChild(host);
    try {
      render(h(MangaStudioApp, null), host);
      const input = host.querySelector<HTMLInputElement>("#studio-open-images");
      const { file: f1 } = makeFileWithBytes(
        makeMinimalBaselineJpeg(500, 750, 0x11),
        "p1.jpg",
        "image/jpeg",
      );
      const { file: f2 } = makeFileWithBytes(
        makeMinimalBaselineJpeg(500, 750, 0x22),
        "p2.jpg",
        "image/jpeg",
      );
      Object.defineProperty(input!, "files", {
        configurable: true,
        value: [f1, f2],
      });
      input!.dispatchEvent(new Event("change", { bubbles: true }));

      await vi.waitFor(() => {
        expect(host.querySelectorAll(".studio-thumb-card")).toHaveLength(2);
      });

      // Translate page 1 first
      const singleTranslateBtn = () =>
        host.querySelector<HTMLButtonElement>(
          ".studio-stage-bar .studio-stage-group:last-child > button.ui-button",
        )!;
      singleTranslateBtn().click();
      await vi.waitFor(() => {
        expect(host.querySelector(".studio-banner-success")).not.toBeNull();
      });

      const edited = host.querySelector<HTMLTextAreaElement>(".studio-bubble-textarea")!;
      edited.value = "已精修";
      edited.dispatchEvent(new Event("input", { bubbles: true }));
      const pageUpscale = host.querySelector<HTMLButtonElement>("#studio-upscale-page")!;
      expect(pageUpscale.disabled).toBe(true);
      pageUpscale.click();
      expect(sendMessage).toHaveBeenCalledTimes(1);

      // Click Upscale All -> must ONLY upscale page 2 and skip already-translated page 1!
      const upscaleAllBtn = host.querySelector<HTMLButtonElement>("#studio-upscale-all")!;
      upscaleAllBtn.click();
      // Rapid second synchronous click while in-flight must be ignored by synchronous guard
      upscaleAllBtn.click();
      // Rapid synchronous single-page clicks while batch is running must also be blocked
      const singleUpscaleBtn = host.querySelector<HTMLButtonElement>("#studio-upscale-page")!;
      singleUpscaleBtn.click();
      singleTranslateBtn().click();

      await vi.waitFor(() => {
        expect(resolveInFlight).not.toBeNull();
      });

      // While batch is active, single-page and inspector action buttons are disabled
      expect(singleTranslateBtn().disabled).toBe(true);
      expect(singleUpscaleBtn.disabled).toBe(true);
      const rerenderBtn = host.querySelector<HTMLButtonElement>(
        ".studio-inspector-action-btns button.ui-button-primary",
      );
      expect(rerenderBtn?.disabled).toBe(true);

      // Only 1 upscale request was sent (for page 2, skipping page 1)
      const upscaleCalls = sendMessage.mock.calls.filter(
        (c) => (c[0] as Record<string, unknown>).type === "byok_upscale_manga_image",
      );
      expect(upscaleCalls).toHaveLength(1);

      // Resolve page 2 upscale
      resolveInFlight!({
        ok: true,
        upscaled: true,
        scale: 2,
        dataUrl: "data:image/webp;base64,UDJfMlg=",
        elapsedMs: 95,
      });

      await vi.waitFor(() => {
        const meta = host.querySelector(".studio-progress-meta");
        // Progress summary reflects both translated (1) and upscaled (1) out of 2
        expect(meta?.textContent).toMatch(/1.*1.*2/);
      });

      // Clicking Upscale All again when page 1 is translated & page 2 is upscaled shows info notice and sends 0 new requests
      const upscaleAllAfter = host.querySelector<HTMLButtonElement>("#studio-upscale-all")!;
      upscaleAllAfter.click();
      await vi.waitFor(() => {
        expect(host.querySelector(".studio-banner-info")).not.toBeNull();
      });
      const upscaleCallsAfter = sendMessage.mock.calls.filter(
        (c) => (c[0] as Record<string, unknown>).type === "byok_upscale_manga_image",
      );
      expect(upscaleCallsAfter).toHaveLength(1);
      expect(host.querySelector<HTMLTextAreaElement>(".studio-bubble-textarea")?.value).toBe("已精修");
      expect(host.querySelector<HTMLImageElement>(".studio-page-img")?.src).toBe("data:image/webp;base64,UDFfVFJBTlM=");
    } finally {
      render(null, host);
      host.remove();
      (globalThis as { chrome?: unknown }).chrome = prevChrome;
    }
  });
});
