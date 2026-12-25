/**
 * Pure-JS client-side exporter for translated manga images.
 * - ZIP (Store / method 0): packages translated WebP/PNG/JPEG pages losslessly with CRC-32.
 * - PDF 1.4: embeds baseline JPEG pages (/Filter /DCTDecode) at uniform 595 pt width with exact aspect ratios.
 * Zero external runtime dependencies so the content script bundle stays lightweight.
 */

export type MangaExportFormat = "pdf" | "zip";

export interface TranslatedMangaExportPage {
  dataUrl: string;
}

export type ExportableMangaPage =
  | TranslatedMangaExportPage
  | {
      bytes: Uint8Array;
      mime: string;
      dataUrl?: undefined;
    };

export interface JpegPageData {
  jpegBytes: Uint8Array;
  width: number;
  height: number;
}

export interface MangaPdfProducerOptions {
  convertPage?: (dataUrl: string) => Promise<JpegPageData>;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

export interface MangaZipProducerOptions {
  mimeType?: string;
  now?: Date;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

const textEncoder = new TextEncoder();

// Standard IEEE 802.3 CRC-32 lookup table (polynomial 0xEDB88320).
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Build a safe cross-platform download filename from page title + target extension. */
export function sanitizeExportFilename(
  rawTitle: string,
  ext: MangaExportFormat,
): string {
  const cleaned = String(rawTitle || "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "")
    .slice(0, 80)
    .trim()
    .replace(/[. ]+$/g, "");
  const base = cleaned || "manga-translated";
  return `${base}.${ext}`;
}

export function decodeDataUrlBytes(dataUrl: string): {
  mime: string;
  bytes: Uint8Array;
} {
  const match = /^data:([^;,]+)?(?:;[^;,]*)*;base64,(.+)$/s.exec(
    dataUrl.trim(),
  );
  if (!match) {
    throw new Error("Invalid base64 image data URL");
  }
  const mime = (match[1] || "image/png").toLowerCase();
  const binary = atob(match[2]!);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { mime, bytes };
}

function mimeToImageExt(mime: string): string {
  switch (mime.toLowerCase()) {
    case "image/webp":
      return "webp";
    case "image/jpeg":
    case "image/jpg":
      return "jpg";
    case "image/gif":
      return "gif";
    case "image/bmp":
      return "bmp";
    case "image/avif":
      return "avif";
    case "image/png":
    default:
      return "png";
  }
}

function bytesToBase64DataUrl(bytes: Uint8Array, mime: string): string {
  const CHUNK = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    let chunkStr = "";
    for (let j = 0; j < slice.length; j++) {
      chunkStr += String.fromCharCode(slice[j]!);
    }
    parts.push(chunkStr);
  }
  return `data:${mime || "image/png"};base64,${btoa(parts.join(""))}`;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  if (signal.reason instanceof Error) throw signal.reason;
  throw new DOMException("Export cancelled", "AbortError");
}

function encodeDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

interface StoreZipAssembler {
  appendEntry(mime: string, bytes: Uint8Array, ownedBuffer?: boolean): void;
  finalize(): Blob;
}

function createStoreZipAssembler(
  expectedTotal: number,
  options: { mimeType?: string; now?: Date } = {},
): StoreZipAssembler {
  const MAX_UINT16 = 0xffff;
  const MAX_UINT32 = 0xffffffff;

  const padWidth = Math.max(3, String(Math.max(1, expectedTotal)).length);
  const { dosTime, dosDate } = encodeDosTimeDate(options.now ?? new Date());
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  let entryCount = 0;

  return {
    appendEntry(mime: string, bytes: Uint8Array, ownedBuffer = false): void {
      if (!bytes.length) return;
      const payload = ownedBuffer ? bytes : bytes.slice();

      entryCount += 1;
      if (entryCount >= MAX_UINT16) {
        throw new Error("ZIP entry count exceeds 65534 ZIP32 limit");
      }
      const ext = mimeToImageExt(mime);
      const name = `${String(entryCount).padStart(padWidth, "0")}.${ext}`;
      const nameBytes = textEncoder.encode(name);
      const crc = computeCrc32(payload);
      const size = payload.length;
      if (size > MAX_UINT32 || offset + 30 + nameBytes.length + size > MAX_UINT32) {
        throw new Error("ZIP archive exceeds 4GB standard ZIP32 limit");
      }

      // Local File Header (30 bytes + filename)
      const localHeader = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(localHeader.buffer);
      lv.setUint32(0, 0x04034b50, true); // Local file header signature
      lv.setUint16(4, 20, true); // Version needed to extract (2.0)
      lv.setUint16(6, 0x0800, true); // General purpose bit flag: UTF-8 filename
      lv.setUint16(8, 0, true); // Compression method: 0 (Store)
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true); // Compressed size
      lv.setUint32(22, size, true); // Uncompressed size
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true); // Extra field length
      localHeader.set(nameBytes, 30);

      // Central Directory File Header (46 bytes + filename)
      const centralHeader = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(centralHeader.buffer);
      cv.setUint32(0, 0x02014b50, true); // Central file header signature
      cv.setUint16(4, 20, true); // Version made by
      cv.setUint16(6, 20, true); // Version needed to extract
      cv.setUint16(8, 0x0800, true); // UTF-8 filename flag
      cv.setUint16(10, 0, true); // Compression method: 0 (Store)
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true); // Extra length
      cv.setUint16(32, 0, true); // Comment length
      cv.setUint16(34, 0, true); // Disk number start
      cv.setUint16(36, 0, true); // Internal file attributes
      cv.setUint32(38, 0, true); // External file attributes
      cv.setUint32(42, offset, true); // Relative offset of local header
      centralHeader.set(nameBytes, 46);

      localParts.push(localHeader, payload);
      centralParts.push(centralHeader);
      offset += localHeader.length + payload.length;
    },

    finalize(): Blob {
      if (entryCount === 0) {
        throw new Error("No valid translated images to export");
      }

      let centralSize = 0;
      for (const part of centralParts) {
        centralSize += part.length;
      }
      if (centralSize > MAX_UINT32 || offset + centralSize > MAX_UINT32) {
        throw new Error("ZIP central directory exceeds ZIP32 limit");
      }

      // End of Central Directory Record (22 bytes)
      const eocd = new Uint8Array(22);
      const ev = new DataView(eocd.buffer);
      ev.setUint32(0, 0x06054b50, true); // EOCD signature
      ev.setUint16(4, 0, true); // Number of this disk
      ev.setUint16(6, 0, true); // Disk where central directory starts
      ev.setUint16(8, entryCount, true); // Entries on this disk
      ev.setUint16(10, entryCount, true); // Total entries
      ev.setUint32(12, centralSize, true); // Size of central directory
      ev.setUint32(16, offset, true); // Offset of start of central directory
      ev.setUint16(20, 0, true); // Comment length

      return new Blob([...localParts, ...centralParts, eocd] as BlobPart[], {
        type: options.mimeType ?? "application/zip",
      });
    },
  };
}

/**
 * Package translated manga images into a standard Store-mode ZIP archive
 * (`001.webp`, `002.webp`, ...). Images are already compressed, so Store mode
 * preserves 100% original quality with negligible CPU time.
 */
export function buildTranslatedMangaZip(
  pages: readonly TranslatedMangaExportPage[],
  now = new Date(),
): Blob {
  if (!pages.length) {
    throw new Error("No translated images to export");
  }

  const assembler = createStoreZipAssembler(pages.length, { now });
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    if (!page?.dataUrl) continue;
    const { mime, bytes } = decodeDataUrlBytes(page.dataUrl);
    assembler.appendEntry(mime, bytes, true);
  }
  return assembler.finalize();
}

export const buildMangaZip = buildTranslatedMangaZip;

/**
 * Stream-assemble a Store-mode ZIP/CBZ archive one page at a time via a lazy producer.
 * Releases each page's base64 data URL before requesting the next page.
 */
export async function buildMangaZipFromProducer(
  pageCount: number,
  getPage: (
    index: number,
  ) =>
    | Promise<ExportableMangaPage | null | undefined>
    | ExportableMangaPage
    | null
    | undefined,
  optionsOrProgress?:
    | MangaZipProducerOptions
    | ((done: number, total: number) => void),
): Promise<Blob> {
  if (!Number.isInteger(pageCount) || pageCount <= 0) {
    throw new Error("No translated images to export");
  }
  const opts: MangaZipProducerOptions =
    typeof optionsOrProgress === "function"
      ? { onProgress: optionsOrProgress }
      : (optionsOrProgress ?? {});
  throwIfAborted(opts.signal);

  const assembler = createStoreZipAssembler(pageCount, {
    mimeType: opts.mimeType,
    now: opts.now,
  });

  const processSingleZipPage = async (index: number): Promise<void> => {
    const page = await getPage(index);
    throwIfAborted(opts.signal);
    if (!page) return;
    if ("bytes" in page && page.bytes instanceof Uint8Array) {
      if (page.bytes.length > 0) {
        assembler.appendEntry(page.mime || "image/png", page.bytes, false);
      }
      return;
    }
    if (page.dataUrl) {
      const { mime, bytes } = decodeDataUrlBytes(page.dataUrl);
      if (bytes.length > 0) {
        assembler.appendEntry(mime, bytes, true);
      }
    }
  };

  for (let i = 0; i < pageCount; i++) {
    throwIfAborted(opts.signal);
    await processSingleZipPage(i);
    throwIfAborted(opts.signal);
    opts.onProgress?.(i + 1, pageCount);
    throwIfAborted(opts.signal);
  }

  throwIfAborted(opts.signal);
  return assembler.finalize();
}

export const MAX_SAFE_CANVAS_DIM = 16_384;

/**
 * Parse pixel dimensions from a baseline RGB JPEG (SOF0, 8-bit, 3 components)
 * so already-baseline JPEG pages can be embedded directly into PDF /DCTDecode without re-encoding.
 * Returns null for progressive (SOF2), grayscale/CMYK, or malformed JPEGs.
 */
export function parseBaselineJpegDimensions(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  if (bytes.length < 14 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null;
  }
  // Verify complete JPEG ending with EOI (0xFF 0xD9), allowing trailing zero/whitespace padding
  let end = bytes.length;
  while (
    end > 2 &&
    (bytes[end - 1] === 0x00 ||
      bytes[end - 1] === 0x20 ||
      bytes[end - 1] === 0x0a ||
      bytes[end - 1] === 0x0d ||
      bytes[end - 1] === 0x09)
  ) {
    end--;
  }
  if (end < 14 || bytes[end - 2] !== 0xff || bytes[end - 1] !== 0xd9) {
    return null;
  }

  let offset = 2;
  while (offset + 1 < end) {
    if (bytes[offset] !== 0xff) return null;
    while (offset < end && bytes[offset] === 0xff) {
      offset++;
    }
    if (offset >= end) return null;
    const marker = bytes[offset++]!;
    if (marker === 0x00) return null;
    if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue; // standalone markers
    if (offset + 1 >= end) return null;
    const segLen = (bytes[offset]! << 8) | bytes[offset + 1]!;
    if (segLen < 2 || offset + segLen > end) return null;

    if (marker === 0xc0) {
      // SOF0: Baseline DCT (2-byte len + precision + height + width + components + 3 bytes/component)
      if (segLen < 8) return null;
      const precision = bytes[offset + 2]!;
      const height = (bytes[offset + 3]! << 8) | bytes[offset + 4]!;
      const width = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      const components = bytes[offset + 7]!;
      if (
        precision !== 8 ||
        components !== 3 ||
        segLen < 8 + 3 * components ||
        width < 1 ||
        height < 1
      ) {
        return null;
      }
      return { width, height };
    }
    // Reject progressive / non-baseline SOF frames so caller re-encodes via canvas
    if (
      marker >= 0xc1 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    ) {
      return null;
    }
    offset += segLen;
  }
  return null;
}

/** Convert an image data URL into baseline JPEG bytes + natural pixel dimensions via canvas. */
export async function convertDataUrlToJpeg(
  dataUrl: string,
  quality = 0.92,
): Promise<JpegPageData> {
  // Fast path: skip canvas decode & re-encode if already a valid 8-bit RGB baseline JPEG
  if (/^data:image\/jpe?g\b/i.test(dataUrl.trim())) {
    try {
      const { mime, bytes } = decodeDataUrlBytes(dataUrl);
      if (mime === "image/jpeg" || mime === "image/jpg") {
        const dims = parseBaselineJpegDimensions(bytes);
        if (dims) {
          return { jpegBytes: bytes, width: dims.width, height: dims.height };
        }
      }
    } catch {
      // fall through to canvas re-encode
    }
  }

  const img = new Image();
  img.decoding = "sync";
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Failed to decode translated image"));
    img.src = dataUrl;
  });

  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  if (width < 1 || height < 1) {
    throw new Error("Decoded image has invalid dimensions");
  }

  let targetW = width;
  let targetH = height;
  if (targetW > MAX_SAFE_CANVAS_DIM || targetH > MAX_SAFE_CANVAS_DIM) {
    const scale = MAX_SAFE_CANVAS_DIM / Math.max(targetW, targetH);
    targetW = Math.max(1, Math.round(targetW * scale));
    targetH = Math.max(1, Math.round(targetH * scale));
  }

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  let jpegDataUrl: string;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas 2D context unavailable");
    }
    // Fill white behind transparent PNG/WebP before JPEG encoding
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);
    jpegDataUrl = canvas.toDataURL("image/jpeg", quality);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    img.onload = null;
    img.onerror = null;
    try {
      img.src = "";
    } catch {
      // ignore
    }
  }

  const { mime, bytes } = decodeDataUrlBytes(jpegDataUrl);
  if (
    mime !== "image/jpeg" ||
    bytes.length < 2 ||
    bytes[0] !== 0xff ||
    bytes[1] !== 0xd8
  ) {
    throw new Error("Canvas failed to encode JPEG image");
  }
  return { jpegBytes: bytes, width: targetW, height: targetH };
}

const PDF_DEFAULT_WIDTH_PT = 595;
const PDF_MAX_MEDIABOX_PT = 14_400;

interface PdfStreamAssembler {
  appendPage(img: JpegPageData, ownedBuffer?: boolean): void;
  finalize(): { chunks: Uint8Array[]; totalBytes: number };
}

function createPdfStreamAssembler(): PdfStreamAssembler {
  const bodyChunks: Uint8Array[] = [];
  const relativeOffsets: number[] = [];
  let bodyCursor = 0;
  let emittedPages = 0;

  const pushBodyBytes = (bytes: Uint8Array): void => {
    bodyChunks.push(bytes);
    bodyCursor += bytes.length;
  };
  const pushBodyAscii = (str: string): void => {
    pushBodyBytes(textEncoder.encode(str));
  };

  return {
    appendPage(img: JpegPageData, ownedBuffer = false): void {
      const safeJpegBytes = ownedBuffer ? img.jpegBytes : img.jpegBytes.slice();
      const pageIndex = emittedPages++;
      const imgObjId = 3 + pageIndex * 3;
      const contentObjId = imgObjId + 1;
      const pageObjId = imgObjId + 2;
      const safeW = Math.max(1, img.width);
      const safeH = Math.max(1, img.height);
      let pageWidthPt = PDF_DEFAULT_WIDTH_PT;
      let pageHeightPt = (safeH / safeW) * pageWidthPt;
      // Clamp ultra-tall stitched webtoon strips to PDF 1.4 MediaBox 14,400 pt ceiling while preserving aspect ratio
      if (pageHeightPt > PDF_MAX_MEDIABOX_PT) {
        const scale = PDF_MAX_MEDIABOX_PT / pageHeightPt;
        pageWidthPt = Math.max(1, Number((pageWidthPt * scale).toFixed(2)));
        pageHeightPt = PDF_MAX_MEDIABOX_PT;
      } else {
        pageHeightPt = Math.max(1, Number(pageHeightPt.toFixed(2)));
      }

      relativeOffsets.push(bodyCursor);
      pushBodyAscii(
        `${imgObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${safeW} /Height ${safeH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${safeJpegBytes.length} >>\nstream\n`,
      );
      pushBodyBytes(safeJpegBytes);
      pushBodyAscii("\nendstream\nendobj\n");

      const drawCmd = `q\n${pageWidthPt} 0 0 ${pageHeightPt} 0 0 cm\n/Im0 Do\nQ\n`;
      const drawBytes = textEncoder.encode(drawCmd);
      relativeOffsets.push(bodyCursor);
      pushBodyAscii(
        `${contentObjId} 0 obj\n<< /Length ${drawBytes.length} >>\nstream\n`,
      );
      pushBodyBytes(drawBytes);
      pushBodyAscii("endstream\nendobj\n");

      relativeOffsets.push(bodyCursor);
      pushBodyAscii(
        `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 ${pageWidthPt} ${pageHeightPt} ] /Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`,
      );
    },

    finalize(): { chunks: Uint8Array[]; totalBytes: number } {
      if (emittedPages === 0) {
        throw new Error("No valid translated images to export");
      }

      const prefixChunks: Uint8Array[] = [];
      let prefixCursor = 0;
      const pushPrefixBytes = (bytes: Uint8Array): void => {
        prefixChunks.push(bytes);
        prefixCursor += bytes.length;
      };
      const pushPrefixAscii = (str: string): void => {
        pushPrefixBytes(textEncoder.encode(str));
      };

      // PDF 1.4 header + 4 high-bit binary comment bytes
      pushPrefixBytes(
        new Uint8Array([
          0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, // %PDF-1.4\n
          0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a, // %\xE2\xE3\xCF\xD3\n
        ]),
      );

      const totalObjects = 2 + emittedPages * 3;
      const offsets = new Array<number>(totalObjects + 1).fill(0);

      // Object 1: Catalog
      offsets[1] = prefixCursor;
      pushPrefixAscii("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

      // Object 2: Pages tree
      const kidRefs: string[] = [];
      for (let i = 0; i < emittedPages; i++) {
        const pageObjId = 3 + i * 3 + 2;
        kidRefs.push(`${pageObjId} 0 R`);
      }
      offsets[2] = prefixCursor;
      pushPrefixAscii(
        `2 0 obj\n<< /Type /Pages /Count ${emittedPages} /Kids [ ${kidRefs.join(" ")} ] >>\nendobj\n`,
      );

      for (let idx = 0; idx < relativeOffsets.length; idx++) {
        offsets[3 + idx] = prefixCursor + relativeOffsets[idx]!;
      }

      const trailerChunks: Uint8Array[] = [];
      let totalCursor = prefixCursor + bodyCursor;
      const pushTrailerAscii = (str: string): void => {
        const encoded = textEncoder.encode(str);
        trailerChunks.push(encoded);
        totalCursor += encoded.length;
      };

      // Cross-reference table
      const xrefStart = totalCursor;
      pushTrailerAscii(`xref\n0 ${totalObjects + 1}\n`);
      pushTrailerAscii("0000000000 65535 f \n");
      for (let id = 1; id <= totalObjects; id++) {
        pushTrailerAscii(`${String(offsets[id]!).padStart(10, "0")} 00000 n \n`);
      }
      pushTrailerAscii(
        `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`,
      );

      return {
        chunks: [...prefixChunks, ...bodyChunks, ...trailerChunks],
        totalBytes: totalCursor,
      };
    },
  };
}

function buildPdfChunksFromJpegs(
  images: readonly JpegPageData[],
): { chunks: Uint8Array[]; totalBytes: number } {
  if (!images.length) {
    throw new Error("No JPEG pages provided");
  }
  const assembler = createPdfStreamAssembler();
  for (let i = 0; i < images.length; i++) {
    assembler.appendPage(images[i]!);
  }
  return assembler.finalize();
}

/**
 * Assemble a standards-compliant PDF 1.4 binary from pre-encoded baseline JPEG pages.
 * Each page is scaled to 595 pt width (A4 width) preserving exact aspect ratio
 * and clamped to the PDF 1.4 14,400 pt MediaBox limit for ultra-tall webtoon strips.
 */
export function buildPdfBytesFromJpegs(
  images: readonly JpegPageData[],
): Uint8Array {
  const { chunks, totalBytes } = buildPdfChunksFromJpegs(images);
  const out = new Uint8Array(totalBytes);
  let writePos = 0;
  for (const chunk of chunks) {
    out.set(chunk, writePos);
    writePos += chunk.length;
  }
  return out;
}

/**
 * Stream-assemble a PDF 1.4 Blob strictly one page at a time via a lazy producer.
 * Each page is fetched, transcoded to baseline JPEG, and serialized into PDF object
 * stream chunks immediately so intermediate base64 DataURLs and canvases are eligible
 * for GC before the next page is requested.
 */
export async function buildMangaPdfFromProducer(
  pageCount: number,
  getPage: (
    index: number,
  ) =>
    | Promise<ExportableMangaPage | null | undefined>
    | ExportableMangaPage
    | null
    | undefined,
  optionsOrProgress?:
    | MangaPdfProducerOptions
    | ((done: number, total: number) => void),
): Promise<Blob> {
  if (!Number.isInteger(pageCount) || pageCount <= 0) {
    throw new Error("No translated images to export");
  }
  const opts: MangaPdfProducerOptions =
    typeof optionsOrProgress === "function"
      ? { onProgress: optionsOrProgress }
      : (optionsOrProgress ?? {});
  throwIfAborted(opts.signal);

  const customConvert = opts.convertPage;
  const convertPage = customConvert ?? convertDataUrlToJpeg;
  const assembler = createPdfStreamAssembler();

  const processSinglePdfPage = async (index: number): Promise<void> => {
    const page = await getPage(index);
    throwIfAborted(opts.signal);
    if (!page) return;

    if ("bytes" in page && page.bytes instanceof Uint8Array) {
      const rawBytes = page.bytes;
      if (!rawBytes.length) return;
      const rawMime = (page.mime || "image/png").toLowerCase();
      if (
        !customConvert &&
        (rawMime === "image/jpeg" || rawMime === "image/jpg")
      ) {
        const dims = parseBaselineJpegDimensions(rawBytes);
        if (dims) {
          assembler.appendPage(
            {
              jpegBytes: rawBytes,
              width: dims.width,
              height: dims.height,
            },
            false,
          );
          return;
        }
      }
      const dataUrl = bytesToBase64DataUrl(rawBytes.slice(), rawMime);
      const jpeg = await convertPage(dataUrl);
      throwIfAborted(opts.signal);
      assembler.appendPage(jpeg, !customConvert);
      return;
    }

    if (page.dataUrl) {
      const jpeg = await convertPage(page.dataUrl);
      throwIfAborted(opts.signal);
      assembler.appendPage(jpeg, !customConvert);
    }
  };

  for (let i = 0; i < pageCount; i++) {
    throwIfAborted(opts.signal);
    await processSinglePdfPage(i);
    throwIfAborted(opts.signal);
    opts.onProgress?.(i + 1, pageCount);
    throwIfAborted(opts.signal);
  }

  throwIfAborted(opts.signal);
  const { chunks } = assembler.finalize();
  return new Blob(chunks as BlobPart[], { type: "application/pdf" });
}

/**
 * Convert translated manga images sequentially to baseline JPEG and pack them into a single PDF 1.4 Blob.
 */
export async function buildTranslatedMangaPdf(
  pages: readonly TranslatedMangaExportPage[],
  convertPage: (dataUrl: string) => Promise<JpegPageData> = convertDataUrlToJpeg,
): Promise<Blob> {
  if (!pages.length) {
    throw new Error("No translated images to export");
  }
  return buildMangaPdfFromProducer(pages.length, (i) => pages[i], {
    convertPage,
  });
}

export const buildMangaPdf = buildTranslatedMangaPdf;

/** Trigger a browser file download from an in-memory Blob. */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  link.style.display = "none";
  const parent = document.body || document.documentElement;
  parent.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }, 30_000);
  }
}
