import { PDFDocument } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";

import {
  buildMangaPdf,
  buildMangaPdfFromProducer,
  buildMangaZip,
  buildMangaZipFromProducer,
  buildPdfBytesFromJpegs,
  buildTranslatedMangaPdf,
  buildTranslatedMangaZip,
  computeCrc32,
  convertDataUrlToJpeg,
  decodeDataUrlBytes,
  MAX_SAFE_CANVAS_DIM,
  parseBaselineJpegDimensions,
  sanitizeExportFilename,
  triggerBlobDownload,
} from "./exporter";

// Minimal valid 1x1 JPEG (white pixel, standard JFIF baseline)
const TINY_JPEG_BASE64 =
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";
const TINY_JPEG_DATA_URL = `data:image/jpeg;base64,${TINY_JPEG_BASE64}`;
const TINY_WEBP_DATA_URL = `data:image/webp;base64,${btoa("RIFF\x14\x00\x00\x00WEBPVP8 \x08\x00\x00\x00fakewebp")}`;
const TINY_PNG_DATA_URL = `data:image/png;base64,${btoa("\x89PNG\r\n\x1a\nfakepng")}`;

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return await new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error("FileReader error"));
    reader.readAsArrayBuffer(blob);
  });
}

function parseStoreZipEntries(
  buf: Uint8Array,
): Array<{ name: string; crc: number; bytes: Uint8Array }> {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const dec = new TextDecoder();

  // Locate EOCD at end (no zip comment)
  const eocdOffset = buf.length - 22;
  expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralOffset = view.getUint32(eocdOffset + 16, true);

  const entries: Array<{ name: string; crc: number; bytes: Uint8Array }> = [];
  let cdPos = centralOffset;
  for (let i = 0; i < totalEntries; i++) {
    expect(view.getUint32(cdPos, true)).toBe(0x02014b50);
    const method = view.getUint16(cdPos + 10, true);
    expect(method).toBe(0);
    const crc = view.getUint32(cdPos + 16, true);
    const size = view.getUint32(cdPos + 24, true);
    const nameLen = view.getUint16(cdPos + 28, true);
    const localOffset = view.getUint32(cdPos + 42, true);
    const name = dec.decode(buf.subarray(cdPos + 46, cdPos + 46 + nameLen));

    // Verify matching local file header
    expect(view.getUint32(localOffset, true)).toBe(0x04034b50);
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const bytes = buf.subarray(dataStart, dataStart + size);
    expect(computeCrc32(bytes)).toBe(crc);

    entries.push({ name, crc, bytes });
    cdPos += 46 + nameLen;
  }
  return entries;
}

describe("manga exporter", () => {
  it("sanitizes page titles into cross-platform filenames", () => {
    expect(
      sanitizeExportFilename('  [AYA-cis] Ch.01: "Test" / A*B?  ... ', "pdf"),
    ).toBe("[AYA-cis] Ch.01 Test A B.pdf");
    expect(sanitizeExportFilename("   ", "zip")).toBe("manga-translated.zip");
    const longTitle = "漫".repeat(120);
    const sanitized = sanitizeExportFilename(longTitle, "pdf");
    expect(sanitized.endsWith(".pdf")).toBe(true);
    expect(sanitized.length).toBeLessThanOrEqual(84);
  });

  it("computes standard IEEE 802.3 CRC-32", () => {
    const checkBytes = new TextEncoder().encode("123456789");
    expect(computeCrc32(checkBytes)).toBe(0xcbf43926);
  });

  it("builds a valid Store-mode ZIP preserving exact image bytes and zero-padded filenames", async () => {
    const blob = buildTranslatedMangaZip([
      { dataUrl: TINY_WEBP_DATA_URL },
      { dataUrl: TINY_PNG_DATA_URL },
      { dataUrl: TINY_JPEG_DATA_URL },
    ]);
    expect(blob.type).toBe("application/zip");
    const buf = await readBlobBytes(blob);
    const entries = parseStoreZipEntries(buf);

    expect(entries.map((e) => e.name)).toEqual([
      "001.webp",
      "002.png",
      "003.jpg",
    ]);
    expect(entries[0]!.bytes).toEqual(decodeDataUrlBytes(TINY_WEBP_DATA_URL).bytes);
    expect(entries[1]!.bytes).toEqual(decodeDataUrlBytes(TINY_PNG_DATA_URL).bytes);
    expect(entries[2]!.bytes).toEqual(decodeDataUrlBytes(TINY_JPEG_DATA_URL).bytes);
  });

  it("builds a standards-compliant PDF 1.4 parseable by pdf-lib with proportional page heights", async () => {
    const { bytes: jpegBytes } = decodeDataUrlBytes(TINY_JPEG_DATA_URL);
    const pdfBlob = await buildTranslatedMangaPdf(
      [{ dataUrl: "p1" }, { dataUrl: "p2" }],
      async (url) =>
        url === "p1"
          ? { jpegBytes, width: 1000, height: 1500 }
          : { jpegBytes, width: 1200, height: 600 },
    );

    expect(pdfBlob.type).toBe("application/pdf");
    const pdfBytes = await readBlobBytes(pdfBlob);
    const header = new TextDecoder().decode(pdfBytes.subarray(0, 8));
    expect(header).toBe("%PDF-1.4");

    const doc = await PDFDocument.load(pdfBytes);
    expect(doc.getPageCount()).toBe(2);
    const p1 = doc.getPage(0).getSize();
    const p2 = doc.getPage(1).getSize();
    expect(p1.width).toBeCloseTo(595, 1);
    expect(p1.height).toBeCloseTo(892.5, 1);
    expect(p2.width).toBeCloseTo(595, 1);
    expect(p2.height).toBeCloseTo(297.5, 1);
  });

  it("clamps ultra-tall stitched webtoon strips to the PDF 1.4 14400pt MediaBox ceiling preserving aspect ratio", async () => {
    const { bytes: jpegBytes } = decodeDataUrlBytes(TINY_JPEG_DATA_URL);
    const pdfBlob = await buildTranslatedMangaPdf([{ dataUrl: "tall" }], async () => ({
      jpegBytes,
      width: 800,
      height: 32000,
    }));
    const pdfBytes = await readBlobBytes(pdfBlob);
    const doc = await PDFDocument.load(pdfBytes);
    const size = doc.getPage(0).getSize();
    expect(size.height).toBeLessThanOrEqual(14400);
    expect(size.height).toBeCloseTo(14400, 1);
    expect(size.width).toBeCloseTo(360, 1);
  });

  it("throws when asked to build empty archives", async () => {
    expect(() => buildTranslatedMangaZip([])).toThrow();
    expect(() => buildPdfBytesFromJpegs([])).toThrow();
    await expect(buildTranslatedMangaPdf([])).rejects.toThrow();
    await expect(
      buildMangaPdfFromProducer(0, async () => ({ dataUrl: TINY_JPEG_DATA_URL })),
    ).rejects.toThrow();
    await expect(
      buildMangaZipFromProducer(0, async () => ({ dataUrl: TINY_JPEG_DATA_URL })),
    ).rejects.toThrow();
  });

  it("streams PDF one page at a time via buildMangaPdfFromProducer with byte-identical output to buildMangaPdf", async () => {
    const { bytes: jpegBytes } = decodeDataUrlBytes(TINY_JPEG_DATA_URL);
    const pages = [
      { dataUrl: `${TINY_JPEG_DATA_URL}#p0` },
      { dataUrl: "" },
      { dataUrl: `${TINY_JPEG_DATA_URL}#p2` },
      { dataUrl: `${TINY_JPEG_DATA_URL}#p3` },
    ];
    const dimsByTag: Record<string, { width: number; height: number }> = {
      [`${TINY_JPEG_DATA_URL}#p0`]: { width: 1000, height: 1500 },
      [`${TINY_JPEG_DATA_URL}#p2`]: { width: 1200, height: 600 },
      [`${TINY_JPEG_DATA_URL}#p3`]: { width: 900, height: 1350 },
    };

    const arrayBlob = await buildMangaPdf(pages, async (url) => ({
      jpegBytes,
      ...(dimsByTag[url] ?? { width: 800, height: 1200 }),
    }));

    const events: string[] = [];
    const progressTicks: Array<[number, number]> = [];
    let activePages = 0;
    let maxConcurrent = 0;
    let liveUnconvertedDataUrls = 0;

    const streamedBlob = await buildMangaPdfFromProducer(
      pages.length,
      async (index) => {
        // Previous page must be fully converted and released before next page is requested
        expect(liveUnconvertedDataUrls).toBe(0);
        activePages += 1;
        maxConcurrent = Math.max(maxConcurrent, activePages);
        events.push(`produce:${index}`);
        await new Promise((r) => setTimeout(r, 1));
        activePages -= 1;
        const entry = pages[index];
        if (entry?.dataUrl) {
          liveUnconvertedDataUrls += 1;
        }
        return entry ? { dataUrl: entry.dataUrl } : null;
      },
      {
        convertPage: async (url) => {
          activePages += 1;
          maxConcurrent = Math.max(maxConcurrent, activePages);
          const idx = pages.findIndex((p) => p.dataUrl === url);
          events.push(`convert:${idx}`);
          await new Promise((r) => setTimeout(r, 1));
          liveUnconvertedDataUrls -= 1;
          activePages -= 1;
          return {
            jpegBytes,
            ...(dimsByTag[url] ?? { width: 800, height: 1200 }),
          };
        },
        onProgress: (done, total) => progressTicks.push([done, total]),
      },
    );

    expect(maxConcurrent).toBe(1);
    expect(liveUnconvertedDataUrls).toBe(0);
    expect(events).toEqual([
      "produce:0",
      "convert:0",
      "produce:1",
      "produce:2",
      "convert:2",
      "produce:3",
      "convert:3",
    ]);
    expect(progressTicks).toEqual([
      [1, 4],
      [2, 4],
      [3, 4],
      [4, 4],
    ]);

    const arrayBytes = await readBlobBytes(arrayBlob);
    const streamedBytes = await readBlobBytes(streamedBlob);
    expect(streamedBytes).toEqual(arrayBytes);

    const doc = await PDFDocument.load(streamedBytes);
    expect(doc.getPageCount()).toBe(3);
    expect(doc.getPage(0).getSize().height).toBeCloseTo(892.5, 1);
    expect(doc.getPage(1).getSize().height).toBeCloseTo(297.5, 1);
    expect(doc.getPage(2).getSize().height).toBeCloseTo(892.5, 1);
  });

  it("streams ZIP/CBZ one page at a time via buildMangaZipFromProducer with byte-identical output and AbortSignal support", async () => {
    const fixedNow = new Date(2026, 5, 15, 10, 20, 30);
    const pages = [
      { dataUrl: TINY_WEBP_DATA_URL },
      { dataUrl: TINY_PNG_DATA_URL },
      { dataUrl: TINY_JPEG_DATA_URL },
    ];

    const arrayZip = buildMangaZip(pages, fixedNow);

    let active = 0;
    let maxConcurrent = 0;
    const producedOrder: number[] = [];
    const streamedCbz = await buildMangaZipFromProducer(
      pages.length,
      async (index) => {
        active += 1;
        maxConcurrent = Math.max(maxConcurrent, active);
        producedOrder.push(index);
        await new Promise((r) => setTimeout(r, 1));
        active -= 1;
        return pages[index];
      },
      {
        now: fixedNow,
        mimeType: "application/vnd.comicbook+zip",
      },
    );

    expect(maxConcurrent).toBe(1);
    expect(producedOrder).toEqual([0, 1, 2]);
    expect(streamedCbz.type).toBe("application/vnd.comicbook+zip");
    expect(await readBlobBytes(streamedCbz)).toEqual(
      await readBlobBytes(arrayZip),
    );

    // AbortSignal stops streaming before remaining pages are requested
    const { bytes: stubJpeg } = decodeDataUrlBytes(TINY_JPEG_DATA_URL);
    const controller = new AbortController();
    const requestedBeforeAbort: number[] = [];
    await expect(
      buildMangaPdfFromProducer(
        5,
        async (index) => {
          requestedBeforeAbort.push(index);
          if (index === 1) controller.abort();
          return { dataUrl: TINY_JPEG_DATA_URL };
        },
        {
          signal: controller.signal,
          convertPage: async () => ({
            jpegBytes: stubJpeg,
            width: 100,
            height: 140,
          }),
        },
      ),
    ).rejects.toThrow(/cancel|abort/i);
    expect(requestedBeforeAbort).toEqual([0, 1]);

    // AbortSignal triggered inside the LAST page's convertPage / getPage must reject before finalize()
    const lastPagePdfCtrl = new AbortController();
    await expect(
      buildMangaPdfFromProducer(
        2,
        async () => ({ dataUrl: TINY_JPEG_DATA_URL }),
        {
          signal: lastPagePdfCtrl.signal,
          convertPage: async () => {
            lastPagePdfCtrl.abort();
            return { jpegBytes: stubJpeg, width: 100, height: 140 };
          },
        },
      ),
    ).rejects.toThrow(/cancel|abort/i);

    const lastPageZipCtrl = new AbortController();
    await expect(
      buildMangaZipFromProducer(
        2,
        async (index) => {
          if (index === 1) lastPageZipCtrl.abort();
          return { dataUrl: TINY_JPEG_DATA_URL };
        },
        { signal: lastPageZipCtrl.signal },
      ),
    ).rejects.toThrow(/cancel|abort/i);
  });

  it("snapshots caller-reused mutable Uint8Array buffers across pages in both buildMangaZipFromProducer and buildMangaPdfFromProducer", async () => {
    // Baseline 8-bit 3-component SOF0 JPEG template (SOI + SOF0 320x240 + SOS + payloadByte + EOI)
    const makeJpegInto = (target: Uint8Array, payloadByte: number): void => {
      const bytes = [
        0xff, 0xd8,
        0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0xf0, 0x01, 0x40, 0x03,
        0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00,
        0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
        payloadByte & 0xff,
        0xff, 0xd9,
      ];
      target.set(bytes);
    };

    const expectedPage1 = new Uint8Array(34);
    const expectedPage2 = new Uint8Array(34);
    makeJpegInto(expectedPage1, 0x11);
    makeJpegInto(expectedPage2, 0xee);

    // 1. Streaming ZIP with a single reused mutable scratch Uint8Array
    const zipScratch = new Uint8Array(34);
    const zipBlob = await buildMangaZipFromProducer(2, async (index) => {
      makeJpegInto(zipScratch, index === 0 ? 0x11 : 0xee);
      return { bytes: zipScratch, mime: "image/jpeg" };
    });
    // Mutate scratch buffer even after producer completes before reading Blob
    zipScratch.fill(0x00);

    const zipEntries = parseStoreZipEntries(await readBlobBytes(zipBlob));
    expect(zipEntries).toHaveLength(2);
    expect(zipEntries[0]!.bytes).toEqual(expectedPage1);
    expect(zipEntries[1]!.bytes).toEqual(expectedPage2);

    // 2. Streaming PDF with a single reused mutable scratch Uint8Array
    const pdfScratch = new Uint8Array(34);
    const pdfBlob = await buildMangaPdfFromProducer(2, async (index) => {
      makeJpegInto(pdfScratch, index === 0 ? 0x11 : 0xee);
      return { bytes: pdfScratch, mime: "image/jpeg" };
    });
    pdfScratch.fill(0x00);

    const pdfBytes = await readBlobBytes(pdfBlob);
    const latin1 = new TextDecoder("latin1");
    const pdfText = latin1.decode(pdfBytes);
    expect(pdfText).toContain(latin1.decode(expectedPage1));
    expect(pdfText).toContain(latin1.decode(expectedPage2));
    const loadedDoc = await PDFDocument.load(pdfBytes);
    expect(loadedDoc.getPageCount()).toBe(2);
  });

  it("triggers anchor download and revokes object URL", () => {
    vi.useFakeTimers();
    const createSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:mock-url");
    const revokeSpy = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => undefined);
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    try {
      triggerBlobDownload(new Blob(["ok"]), "chapter.pdf");
      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(30_000);
      expect(revokeSpy).toHaveBeenCalledWith("blob:mock-url");
    } finally {
      createSpy.mockRestore();
      revokeSpy.mockRestore();
      clickSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("skips canvas re-encoding for valid baseline RGB JPEGs and downscales ultra-tall canvases exceeding 16384px", async () => {
    // Construct minimal valid 8-bit 3-component baseline JPEG (SOI + SOF0 640x480 + EOI)
    const baselineJpeg = new Uint8Array([
      0xff, 0xd8,
      0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03,
      0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00,
      0xff, 0xd9,
    ]);
    expect(parseBaselineJpegDimensions(baselineJpeg)).toEqual({
      width: 640,
      height: 480,
    });
    // Truncated JPEG (missing EOI 0xFF 0xD9), desynced marker byte, or too-short SOF0 must return null
    expect(parseBaselineJpegDimensions(baselineJpeg.slice(0, -2))).toBeNull();
    const desyncedJpeg = new Uint8Array([0xff, 0xd8, 0x12, 0x34, ...baselineJpeg.slice(2)]);
    expect(parseBaselineJpegDimensions(desyncedJpeg)).toBeNull();
    const shortSof0 = new Uint8Array([
      0xff, 0xd8,
      0xff, 0xc0, 0x00, 0x08, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03,
      0xff, 0xd9,
    ]);
    expect(parseBaselineJpegDimensions(shortSof0)).toBeNull();
    const base64Jpeg = btoa(String.fromCharCode(...baselineJpeg));
    const createElemSpy = vi.spyOn(document, "createElement");
    const fast = await convertDataUrlToJpeg(`data:image/jpeg;base64,${base64Jpeg}`);
    expect(fast.width).toBe(640);
    expect(fast.height).toBe(480);
    expect(fast.jpegBytes).toEqual(baselineJpeg);
    expect(createElemSpy).not.toHaveBeenCalledWith("canvas");
    createElemSpy.mockRestore();

    // Non-JPEG ultra-tall image (800 x 32768) must downscale to <= MAX_SAFE_CANVAS_DIM (16384)
    const origImage = globalThis.Image;
    let allocatedW = 0;
    let allocatedH = 0;
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      if (tag === "canvas") {
        let cw = 0;
        let ch = 0;
        return {
          get width() {
            return cw;
          },
          set width(v: number) {
            if (v > 0) allocatedW = v;
            cw = v;
          },
          get height() {
            return ch;
          },
          set height(v: number) {
            if (v > 0) allocatedH = v;
            ch = v;
          },
          getContext: () => ({
            fillStyle: "",
            fillRect: vi.fn(),
            drawImage: vi.fn(),
          }),
          toDataURL: () => TINY_JPEG_DATA_URL,
        } as unknown as HTMLCanvasElement;
      }
      return origCreate(tag);
    }) as typeof document.createElement);

    class FakeTallImage {
      decoding = "sync";
      naturalWidth = 800;
      naturalHeight = 32768;
      width = 800;
      height = 32768;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    (globalThis as unknown as { Image: unknown }).Image = FakeTallImage;
    try {
      const res = await convertDataUrlToJpeg(TINY_PNG_DATA_URL);
      expect(allocatedH).toBe(MAX_SAFE_CANVAS_DIM);
      expect(allocatedW).toBe(400);
      expect(res.height).toBe(MAX_SAFE_CANVAS_DIM);
      expect(res.width).toBe(400);
    } finally {
      (globalThis as unknown as { Image: unknown }).Image = origImage;
      vi.restoreAllMocks();
    }
  });
});
