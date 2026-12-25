import fontkit from "@pdf-lib/fontkit";
import notoSansScUrl from "@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2?url";
import {
  degrees,
  PDFDocument,
  rgb,
  StandardFonts,
  type PDFEmbeddedPage,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";

import type { TranslationMode } from "../shared/types";
import { computeParagraphBounds } from "./layout";
import type {
  PdfBoundingBox,
  PdfExportReport,
  PositionedPdfParagraph,
} from "./types";

export type { PdfExportReport } from "./types";

export interface ExportPdfParagraph extends PositionedPdfParagraph {
  translation: string;
}

export interface ExportBilingualPdfOptions {
  mode?: TranslationMode;
  fontScale?: number;
  /** Non-translated or filtered source boxes per 1-based page number to protect from whiteout overlap. */
  obstaclesByPage?: ReadonlyMap<number, readonly PdfBoundingBox[]>;
  onReport?: (report: PdfExportReport) => void;
}

export type ExportPdfOptions = ExportBilingualPdfOptions;

interface LoadedExportFont {
  font: PDFFont;
  supported: ReadonlySet<number>;
  unitWidthCache: Map<string, number>;
}

interface OverflowNote {
  pageNumber: number;
  text: string;
  targetFont: LoadedExportFont;
}

interface MutableExportStats {
  translatedBlocks: number;
  skippedGlyphBlocks: number;
  overflowBlocks: number;
}

const SPREAD_GAP = 14;

export async function loadBundledPdfFont(): Promise<Uint8Array> {
  const response = await fetch(notoSansScUrl);
  if (!response.ok) throw new Error("Bundled PDF font could not be loaded");
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * Export translated PDF without overlapping source lines or losing overflow text:
 * - `mode: "dual"` (default): side-by-side spread (original left, whiteout-replaced translation right).
 * - `mode: "translation"`: in-place whiteout replacement preserving source rotation and cropBox.
 * - Paragraphs with empty `translation` still participate in collision avoidance so retained source text is never covered.
 * - Latin/European translations use lazily embedded `StandardFonts.Helvetica` when supported cleanly.
 * - Any lines that still overflow at minimum readable font size are preserved in appendix overflow pages.
 */
export async function exportBilingualPdf(
  original: Uint8Array,
  paragraphs: readonly ExportPdfParagraph[],
  fontBytes: Uint8Array | Promise<Uint8Array> = loadBundledPdfFont(),
  options: ExportBilingualPdfOptions = {},
): Promise<Uint8Array> {
  const mode: TranslationMode = options.mode ?? "dual";
  const byPage = new Map<number, ExportPdfParagraph[]>();
  for (const paragraph of paragraphs) {
    const list = byPage.get(paragraph.pageNumber);
    if (list) list.push(paragraph);
    else byPage.set(paragraph.pageNumber, [paragraph]);
  }

  if (mode === "translation") {
    return exportInPlacePdf(
      original,
      byPage,
      fontBytes,
      options.obstaclesByPage,
      options.fontScale ?? 1,
      options.onReport,
    );
  }
  return exportSideBySidePdf(
    original,
    byPage,
    fontBytes,
    options.obstaclesByPage,
    options.fontScale ?? 1,
    options.onReport,
  );
}

function createFontBundle(font: PDFFont): LoadedExportFont {
  return {
    font,
    supported: new Set(font.getCharacterSet()),
    unitWidthCache: new Map<string, number>(),
  };
}

function createLazyHelveticaLoader(
  pdfDoc: PDFDocument,
): () => Promise<LoadedExportFont> {
  let cached: Promise<LoadedExportFont> | undefined;
  return () => {
    if (!cached) {
      cached = pdfDoc
        .embedFont(StandardFonts.Helvetica)
        .then((font) => createFontBundle(font));
    }
    return cached;
  };
}

function countSupportedChars(
  chars: readonly string[],
  supported: ReadonlySet<number>,
): number {
  let count = 0;
  for (const ch of chars) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined && supported.has(cp)) {
      count += 1;
    }
  }
  return count;
}

async function selectParagraphFont(
  text: string,
  primaryFont: LoadedExportFont,
  getHelvetica: () => Promise<LoadedExportFont>,
): Promise<LoadedExportFont | null> {
  const nonSpaceChars = Array.from(text).filter((ch) => !/\s/u.test(ch));
  if (nonSpaceChars.length === 0) return primaryFont;

  const primarySupportedCount = countSupportedChars(
    nonSpaceChars,
    primaryFont.supported,
  );
  const primarySupportedRatio = primarySupportedCount / nonSpaceChars.length;

  // Evaluate bundled Noto Sans SC first: if it supports 100% of glyphs (including ASCII, CJK, and
  // Unicode math symbols such as U+2212 `−`), keep Noto Sans SC so WinAnsi never degrades `−` to `?`.
  if (primarySupportedCount === nonSpaceChars.length) {
    return primaryFont;
  }

  // Only consider StandardFonts.Helvetica when the paragraph contains WinAnsi-range characters
  // and Helvetica encodes strictly more characters than the bundled Noto Sans SC subset.
  const winAnsiCandidateChars = nonSpaceChars.filter((ch) => {
    const cp = ch.codePointAt(0) ?? 0;
    return cp <= 0x024f || (cp >= 0x2000 && cp <= 0x2122);
  }).length;

  if (winAnsiCandidateChars / nonSpaceChars.length >= 0.6) {
    const helvetica = await getHelvetica();
    const helveticaSupportedCount = countSupportedChars(
      nonSpaceChars,
      helvetica.supported,
    );
    const helveticaSupportedRatio =
      helveticaSupportedCount / nonSpaceChars.length;

    if (
      helveticaSupportedCount > primarySupportedCount &&
      helveticaSupportedRatio >= 0.6
    ) {
      return helvetica;
    }
  }

  if (primarySupportedRatio >= 0.6) {
    return primaryFont;
  }

  return null;
}

function removeFailedEmbeddedPage(
  pdfDoc: PDFDocument,
  failed: PDFEmbeddedPage,
): void {
  const internal = pdfDoc as unknown as { embeddedPages?: PDFEmbeddedPage[] };
  if (!Array.isArray(internal.embeddedPages)) return;
  const idx = internal.embeddedPages.indexOf(failed);
  if (idx !== -1) {
    internal.embeddedPages.splice(idx, 1);
  }
}

async function exportSideBySidePdf(
  original: Uint8Array,
  byPage: ReadonlyMap<number, ExportPdfParagraph[]>,
  fontBytes: Uint8Array | Promise<Uint8Array>,
  obstaclesByPage?: ReadonlyMap<number, readonly PdfBoundingBox[]>,
  fontScale = 1,
  onReport?: (report: PdfExportReport) => void,
): Promise<Uint8Array> {
  const sourcePdf = await PDFDocument.load(original.slice(), {
    ignoreEncryption: true,
  });

  // Flatten interactive form fields into page content streams so visible values survive embedPages.
  try {
    const form = sourcePdf.getForm();
    if (form.getFields().length > 0) {
      form.flatten();
    }
  } catch {
    // Ignore non-standard or malformed AcroForm dictionaries.
  }

  const outputPdf = await PDFDocument.create();
  outputPdf.registerFontkit(fontkit);
  const primaryFont = createFontBundle(
    await outputPdf.embedFont(await fontBytes, { subset: true }),
  );
  const getHelvetica = createLazyHelveticaLoader(outputPdf);

  const pageCount = sourcePdf.getPageCount();
  const embeddableIndexes: number[] = [];
  const embeddablePages: PDFPage[] = [];
  const embeddableBoxes: Array<{
    left: number;
    bottom: number;
    right: number;
    top: number;
  }> = [];

  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    const srcPage = sourcePdf.getPage(pageIndex);
    if (!srcPage.node.Contents()) continue;
    const cropBox = srcPage.getCropBox();
    embeddableIndexes.push(pageIndex);
    embeddablePages.push(srcPage);
    embeddableBoxes.push({
      left: cropBox.x,
      bottom: cropBox.y,
      right: cropBox.x + cropBox.width,
      top: cropBox.y + cropBox.height,
    });
  }

  // Batch embed all non-empty pages in a single call to reuse shared fonts and images via one copier,
  // then eagerly flush each embedded page so a corrupt content stream on one page never crashes save().
  const embeddedByIndex = new Map<number, PDFEmbeddedPage>();
  const failedPages: number[] = [];
  if (embeddablePages.length > 0) {
    let batch: PDFEmbeddedPage[] | undefined;
    try {
      batch = await outputPdf.embedPages(embeddablePages, embeddableBoxes);
    } catch {
      batch = undefined;
    }

    if (batch) {
      for (let idx = 0; idx < embeddableIndexes.length; idx += 1) {
        const pageIndex = embeddableIndexes[idx]!;
        const embedded = batch[idx];
        if (!embedded) {
          failedPages.push(pageIndex + 1);
          continue;
        }
        try {
          await embedded.embed();
          embeddedByIndex.set(pageIndex, embedded);
        } catch {
          removeFailedEmbeddedPage(outputPdf, embedded);
          failedPages.push(pageIndex + 1);
        }
      }
    } else {
      // Fallback per-page if a single malformed page object failed batch copying.
      for (let i = 0; i < embeddablePages.length; i += 1) {
        const pageIndex = embeddableIndexes[i]!;
        let single: PDFEmbeddedPage | undefined;
        try {
          [single] = await outputPdf.embedPages(
            [embeddablePages[i]!],
            [embeddableBoxes[i]!],
          );
          if (single) {
            await single.embed();
            embeddedByIndex.set(pageIndex, single);
          } else {
            failedPages.push(pageIndex + 1);
          }
        } catch {
          if (single) removeFailedEmbeddedPage(outputPdf, single);
          failedPages.push(pageIndex + 1);
        }
      }
    }
  }

  const overflowNotes: OverflowNote[] = [];
  const stats: MutableExportStats = {
    translatedBlocks: 0,
    skippedGlyphBlocks: 0,
    overflowBlocks: 0,
  };

  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    const srcPage = sourcePdf.getPage(pageIndex);
    const cropBox = srcPage.getCropBox();
    const rotationAngle = ((srcPage.getRotation().angle % 360) + 360) % 360;
    const isQuarterTurn = rotationAngle === 90 || rotationAngle === 270;
    const visualWidth = isQuarterTurn ? cropBox.height : cropBox.width;
    const visualHeight = isQuarterTurn ? cropBox.width : cropBox.height;

    const spreadPage = outputPdf.addPage([
      visualWidth * 2 + SPREAD_GAP,
      visualHeight,
    ]);

    spreadPage.drawRectangle({
      x: visualWidth,
      y: 0,
      width: SPREAD_GAP,
      height: visualHeight,
      color: rgb(0.94, 0.93, 0.91),
    });

    const embedded = embeddedByIndex.get(pageIndex);
    if (embedded) {
      drawRotatedEmbeddedPage(
        spreadPage,
        embedded,
        0,
        0,
        visualWidth,
        visualHeight,
        rotationAngle,
      );
      drawRotatedEmbeddedPage(
        spreadPage,
        embedded,
        visualWidth + SPREAD_GAP,
        0,
        visualWidth,
        visualHeight,
        rotationAngle,
      );
    }

    const pageNumber = pageIndex + 1;
    const pageEntries = byPage.get(pageNumber);
    if (!pageEntries?.length) continue;

    await drawReplacementParagraphs(
      spreadPage,
      pageEntries,
      primaryFont,
      getHelvetica,
      {
        visualWidth,
        visualHeight,
        rotationAngle: 0,
        toPagePoint: (vx, vy) => ({
          x: visualWidth + SPREAD_GAP + vx,
          y: vy,
        }),
      },
      obstaclesByPage?.get(pageNumber) ?? [],
      overflowNotes,
      stats,
      fontScale,
    );
  }

  appendOverflowPages(outputPdf, overflowNotes, primaryFont);
  const saved = await outputPdf.save();
  onReport?.({
    totalPages: pageCount,
    embeddedPages: embeddedByIndex.size,
    failedPages,
    translatedBlocks: stats.translatedBlocks,
    skippedGlyphBlocks: stats.skippedGlyphBlocks,
    overflowBlocks: stats.overflowBlocks,
  });
  return saved;
}

async function exportInPlacePdf(
  original: Uint8Array,
  byPage: ReadonlyMap<number, ExportPdfParagraph[]>,
  fontBytes: Uint8Array | Promise<Uint8Array>,
  obstaclesByPage?: ReadonlyMap<number, readonly PdfBoundingBox[]>,
  fontScale = 1,
  onReport?: (report: PdfExportReport) => void,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(original.slice(), {
    ignoreEncryption: true,
  });
  pdf.registerFontkit(fontkit);
  const totalPages = pdf.getPageCount();
  const primaryFont = createFontBundle(
    await pdf.embedFont(await fontBytes, { subset: true }),
  );
  const getHelvetica = createLazyHelveticaLoader(pdf);
  const overflowNotes: OverflowNote[] = [];
  const stats: MutableExportStats = {
    translatedBlocks: 0,
    skippedGlyphBlocks: 0,
    overflowBlocks: 0,
  };

  for (const [pageNumber, pageEntries] of byPage) {
    if (pageNumber < 1 || pageNumber > totalPages || !pageEntries.length) {
      continue;
    }
    const page = pdf.getPage(pageNumber - 1);
    if (!page) continue;
    const cropBox = page.getCropBox();
    const rotationAngle = ((page.getRotation().angle % 360) + 360) % 360;
    const isQuarterTurn = rotationAngle === 90 || rotationAngle === 270;
    const visualWidth = isQuarterTurn ? cropBox.height : cropBox.width;
    const visualHeight = isQuarterTurn ? cropBox.width : cropBox.height;

    const toPagePoint = (x: number, y: number): { x: number; y: number } => {
      if (rotationAngle === 90) {
        return { x: cropBox.x + cropBox.width - y, y: cropBox.y + x };
      }
      if (rotationAngle === 180) {
        return {
          x: cropBox.x + cropBox.width - x,
          y: cropBox.y + cropBox.height - y,
        };
      }
      if (rotationAngle === 270) {
        return { x: cropBox.x + y, y: cropBox.y + cropBox.height - x };
      }
      return { x: cropBox.x + x, y: cropBox.y + y };
    };

    await drawReplacementParagraphs(
      page,
      pageEntries,
      primaryFont,
      getHelvetica,
      {
        visualWidth,
        visualHeight,
        rotationAngle,
        toPagePoint,
      },
      obstaclesByPage?.get(pageNumber) ?? [],
      overflowNotes,
      stats,
      fontScale,
    );
  }

  appendOverflowPages(pdf, overflowNotes, primaryFont);
  const saved = await pdf.save();
  onReport?.({
    totalPages,
    embeddedPages: totalPages,
    failedPages: [],
    translatedBlocks: stats.translatedBlocks,
    skippedGlyphBlocks: stats.skippedGlyphBlocks,
    overflowBlocks: stats.overflowBlocks,
  });
  return saved;
}

function drawRotatedEmbeddedPage(
  target: PDFPage,
  embedded: PDFEmbeddedPage,
  offsetX: number,
  offsetY: number,
  visualWidth: number,
  visualHeight: number,
  rotationAngle: number,
): void {
  if (rotationAngle === 90) {
    target.drawPage(embedded, {
      x: offsetX,
      y: offsetY + visualHeight,
      rotate: degrees(-90),
    });
    return;
  }
  if (rotationAngle === 180) {
    target.drawPage(embedded, {
      x: offsetX + visualWidth,
      y: offsetY + visualHeight,
      rotate: degrees(180),
    });
    return;
  }
  if (rotationAngle === 270) {
    target.drawPage(embedded, {
      x: offsetX + visualWidth,
      y: offsetY,
      rotate: degrees(90),
    });
    return;
  }
  target.drawPage(embedded, { x: offsetX, y: offsetY });
}

function measureUnitChar(targetFont: LoadedExportFont, ch: string): number {
  let cached = targetFont.unitWidthCache.get(ch);
  if (cached === undefined) {
    cached = targetFont.font.widthOfTextAtSize(ch, 1);
    targetFont.unitWidthCache.set(ch, cached);
  }
  return cached;
}

function fastWrap(
  linesInput: readonly string[],
  targetFont: LoadedExportFont,
  size: number,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  for (const sourceLine of linesInput) {
    let line = "";
    let lineWidth = 0;
    for (const ch of sourceLine) {
      const chWidth = measureUnitChar(targetFont, ch) * size;
      if (line && lineWidth + chWidth > maxWidth) {
        lines.push(line.trimEnd());
        line = ch.trimStart();
        lineWidth = line ? measureUnitChar(targetFont, line) * size : 0;
      } else {
        line += ch;
        lineWidth += chWidth;
      }
    }
    if (line || !sourceLine) lines.push(line.trimEnd());
  }
  return lines;
}

function sanitizeLinesForFont(
  text: string,
  supported: ReadonlySet<number>,
): string[] {
  return text
    .split(/\r?\n/u)
    .map((line) =>
      replaceUnsupportedCharacters(line.replace(/\t/gu, " "), supported),
    );
}

async function drawReplacementParagraphs(
  page: PDFPage,
  entries: readonly ExportPdfParagraph[],
  primaryFont: LoadedExportFont,
  getHelvetica: () => Promise<LoadedExportFont>,
  geom: {
    visualWidth: number;
    visualHeight: number;
    rotationAngle: number;
    toPagePoint: (vx: number, vy: number) => { x: number; y: number };
  },
  extraObstacles: readonly PdfBoundingBox[],
  overflowNotes: OverflowNote[],
  stats: MutableExportStats,
  fontScale = 1,
): Promise<void> {
  const first = entries[0]!;
  const scaleX = geom.visualWidth / first.viewportWidth;
  const scaleY = geom.visualHeight / first.viewportHeight;
  // Compute collision-free bounds across ALL source paragraphs (including untranslated ones) + obstacles.
  const layouts = computeParagraphBounds(
    entries,
    first.viewportWidth,
    first.viewportHeight,
    extraObstacles,
  );
  const rotate = degrees(geom.rotationAngle);

  for (let index = 0; index < entries.length; index += 1) {
    const paragraph = entries[index]!;
    if (!paragraph.translation.trim()) continue;

    // Select Helvetica for Latin/WinAnsi translations or Noto Sans SC for CJK;
    // skip whiteout replacement if neither font supports >= 60% of non-space glyphs.
    const chosenFont = await selectParagraphFont(
      paragraph.translation,
      primaryFont,
      getHelvetica,
    );
    if (!chosenFont) {
      stats.skippedGlyphBlocks += 1;
      continue;
    }

    const layout = layouts[index]!;
    const boxLeft = clamp(layout.maskLeft * scaleX, 2, geom.visualWidth - 4);
    const boxTop = clamp(layout.maskTop * scaleY, 2, geom.visualHeight - 4);
    const boxWidth = Math.max(
      24,
      Math.min(layout.maskWidth * scaleX, geom.visualWidth - boxLeft - 2),
    );
    const maskHeight = Math.max(
      6,
      Math.min(layout.maskHeight * scaleY, geom.visualHeight - boxTop - 2),
    );
    const maxHeight = Math.max(
      maskHeight,
      Math.min(layout.maxHeight * scaleY, geom.visualHeight - boxTop - 2),
    );

    const safeLines = sanitizeLinesForFont(
      paragraph.translation,
      chosenFont.supported,
    );
    const clampedFontScale = clamp(fontScale, 0.75, 1.45);
    const baseSize = clamp(
      paragraph.fontSize * scaleY * 1.04 * clampedFontScale,
      7,
      40,
    );
    const minSize = Math.max(
      4.8,
      Math.min(baseSize, paragraph.fontSize * scaleY * 0.5),
    );
    const wrapWidth = Math.max(16, boxWidth - 2);

    let chosenSize = baseSize;
    let chosenLineHeight = baseSize * 1.42;
    let wrapped: string[] = [];

    for (let step = 0; step <= 10; step += 1) {
      const ratio = step / 10;
      const size = baseSize - (baseSize - minSize) * ratio;
      const lh = size * (ratio === 0 ? 1.42 : ratio > 0.6 ? 1.18 : 1.3);
      const lines = fastWrap(safeLines, chosenFont, size, wrapWidth);
      chosenSize = size;
      chosenLineHeight = lh;
      wrapped = lines;
      if (lines.length * lh <= maxHeight) break;
    }

    const visibleLines: string[] = [];
    for (const line of wrapped) {
      if (
        (visibleLines.length + 1) * chosenLineHeight >
        maxHeight + chosenSize * 0.25
      ) {
        if (visibleLines.length > 0) break;
      }
      visibleLines.push(line);
    }
    if (!visibleLines.length) continue;

    // Never silently drop overflowing text: preserve full translation in an appendix note.
    if (visibleLines.length < wrapped.length) {
      overflowNotes.push({
        pageNumber: paragraph.pageNumber,
        text: safeLines.join(" "),
        targetFont: chosenFont,
      });
      stats.overflowBlocks += 1;
    }

    const usedHeight = Math.max(
      maskHeight,
      Math.min(maxHeight, visibleLines.length * chosenLineHeight + 2),
    );
    const rectBottomVy = Math.max(2, geom.visualHeight - boxTop - usedHeight);
    const rectOrigin = geom.toPagePoint(boxLeft, rectBottomVy);

    page.drawRectangle({
      x: rectOrigin.x,
      y: rectOrigin.y,
      width: boxWidth,
      height: usedHeight,
      rotate,
      color: rgb(1, 1, 1),
      opacity: 1,
    });

    let baselineVy = geom.visualHeight - boxTop - chosenSize * 0.96;
    let drewAnyLine = false;
    for (const line of visibleLines) {
      if (baselineVy < 2) break;
      const origin = geom.toPagePoint(boxLeft + 1, baselineVy);
      page.drawText(line, {
        x: origin.x,
        y: origin.y,
        size: chosenSize,
        font: chosenFont.font,
        rotate,
        color: rgb(0.11, 0.1, 0.09),
        opacity: 1,
      });
      drewAnyLine = true;
      baselineVy -= chosenLineHeight;
    }
    if (drewAnyLine) {
      stats.translatedBlocks += 1;
    }
  }
}

function appendOverflowPages(
  pdf: PDFDocument,
  notes: readonly OverflowNote[],
  headingFont: LoadedExportFont,
): void {
  if (!notes.length) return;
  const pageWidth = 595;
  const pageHeight = 842;
  const margin = 48;
  const contentWidth = pageWidth - margin * 2;
  const fontSize = 10;
  const lineHeight = 14.5;

  let page = pdf.addPage([pageWidth, pageHeight]);
  let cursorY = pageHeight - margin;

  const heading = replaceUnsupportedCharacters(
    "Continuation Notes (Full Text of Dense Paragraphs)",
    headingFont.supported,
  );
  page.drawText(heading, {
    x: margin,
    y: cursorY,
    size: 13,
    font: headingFont.font,
    color: rgb(0.11, 0.1, 0.09),
  });
  cursorY -= 24;

  for (const note of notes) {
    const label = replaceUnsupportedCharacters(
      `[Page ${note.pageNumber}]`,
      note.targetFont.supported,
    );
    const lines = wrapPdfText(
      `${label} ${note.text}`,
      note.targetFont.font,
      fontSize,
      contentWidth,
    );
    for (const line of lines) {
      if (cursorY < margin) {
        page = pdf.addPage([pageWidth, pageHeight]);
        cursorY = pageHeight - margin;
      }
      page.drawText(line, {
        x: margin,
        y: cursorY,
        size: fontSize,
        font: note.targetFont.font,
        color: rgb(0.11, 0.1, 0.09),
      });
      cursorY -= lineHeight;
    }
    cursorY -= 8;
  }
}

export function replaceUnsupportedCharacters(
  text: string,
  supported: ReadonlySet<number>,
): string {
  const replacement = supported.has("□".codePointAt(0) ?? 0) ? "□" : "?";
  return Array.from(text, (character) => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && supported.has(codePoint)
      ? character
      : replacement;
  }).join("");
}

export function wrapPdfText(
  text: string,
  font: Pick<PDFFont, "widthOfTextAtSize">,
  fontSize: number,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  for (const sourceLine of text.split(/\r?\n/u)) {
    let line = "";
    for (const character of sourceLine) {
      const candidate = line + character;
      if (line && font.widthOfTextAtSize(candidate, fontSize) > maxWidth) {
        lines.push(line.trimEnd());
        line = character.trimStart();
      } else {
        line = candidate;
      }
    }
    if (line || !sourceLine) lines.push(line.trimEnd());
  }
  return lines;
}

export function downloadPdf(bytes: Uint8Array, filename: string): void {
  const blob = new Blob([bytes.slice().buffer], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
