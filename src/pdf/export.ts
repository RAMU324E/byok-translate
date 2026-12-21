import fontkit from "@pdf-lib/fontkit";
import notoSansScUrl from "@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2?url";
import {
  degrees,
  PDFDocument,
  rgb,
  type PDFEmbeddedPage,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";

import type { TranslationMode } from "../shared/types";
import { computeParagraphBounds } from "./layout";
import type { PdfBoundingBox, PositionedPdfParagraph } from "./types";

export interface ExportPdfParagraph extends PositionedPdfParagraph {
  translation: string;
}

export interface ExportPdfOptions {
  mode?: TranslationMode;
  fontScale?: number;
  /** Non-translated or filtered source boxes per 1-based page number to protect from whiteout overlap. */
  obstaclesByPage?: ReadonlyMap<number, readonly PdfBoundingBox[]>;
}

interface OverflowNote {
  pageNumber: number;
  text: string;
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
 * - Any lines that still overflow at minimum readable font size are preserved in appendix overflow pages.
 */
export async function exportBilingualPdf(
  original: Uint8Array,
  paragraphs: readonly ExportPdfParagraph[],
  fontBytes: Uint8Array | Promise<Uint8Array> = loadBundledPdfFont(),
  options: ExportPdfOptions = {},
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
    );
  }
  return exportSideBySidePdf(
    original,
    byPage,
    fontBytes,
    options.obstaclesByPage,
    options.fontScale ?? 1,
  );
}

async function exportSideBySidePdf(
  original: Uint8Array,
  byPage: ReadonlyMap<number, ExportPdfParagraph[]>,
  fontBytes: Uint8Array | Promise<Uint8Array>,
  obstaclesByPage?: ReadonlyMap<number, readonly PdfBoundingBox[]>,
  fontScale = 1,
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
  const font = await outputPdf.embedFont(await fontBytes, { subset: true });
  const supported = new Set(font.getCharacterSet());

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

  // Batch embed all non-empty pages in a single call to reuse shared fonts and images via one copier.
  const embeddedByIndex = new Map<number, PDFEmbeddedPage>();
  if (embeddablePages.length > 0) {
    try {
      const batch = await outputPdf.embedPages(embeddablePages, embeddableBoxes);
      embeddableIndexes.forEach((pageIndex, idx) => {
        const embedded = batch[idx];
        if (embedded) embeddedByIndex.set(pageIndex, embedded);
      });
    } catch {
      // Fallback per-page if a single malformed page fails batch embedding.
      for (let i = 0; i < embeddablePages.length; i += 1) {
        try {
          const [single] = await outputPdf.embedPages(
            [embeddablePages[i]!],
            [embeddableBoxes[i]!],
          );
          if (single) embeddedByIndex.set(embeddableIndexes[i]!, single);
        } catch {
          // Leave blank if page stream cannot be embedded.
        }
      }
    }
  }

  const overflowNotes: OverflowNote[] = [];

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

    drawReplacementParagraphs(
      spreadPage,
      pageEntries,
      font,
      supported,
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
      fontScale,
    );
  }

  appendOverflowPages(outputPdf, overflowNotes, font, supported);
  return outputPdf.save();
}

async function exportInPlacePdf(
  original: Uint8Array,
  byPage: ReadonlyMap<number, ExportPdfParagraph[]>,
  fontBytes: Uint8Array | Promise<Uint8Array>,
  obstaclesByPage?: ReadonlyMap<number, readonly PdfBoundingBox[]>,
  fontScale = 1,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(original.slice(), {
    ignoreEncryption: true,
  });
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(await fontBytes, { subset: true });
  const supported = new Set(font.getCharacterSet());
  const overflowNotes: OverflowNote[] = [];

  for (const [pageNumber, pageEntries] of byPage) {
    const page = pdf.getPage(pageNumber - 1);
    if (!page || !pageEntries.length) continue;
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

    drawReplacementParagraphs(
      page,
      pageEntries,
      font,
      supported,
      {
        visualWidth,
        visualHeight,
        rotationAngle,
        toPagePoint,
      },
      obstaclesByPage?.get(pageNumber) ?? [],
      overflowNotes,
      fontScale,
    );
  }

  appendOverflowPages(pdf, overflowNotes, font, supported);
  return pdf.save();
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

function drawReplacementParagraphs(
  page: PDFPage,
  entries: readonly ExportPdfParagraph[],
  font: PDFFont,
  supported: ReadonlySet<number>,
  geom: {
    visualWidth: number;
    visualHeight: number;
    rotationAngle: number;
    toPagePoint: (vx: number, vy: number) => { x: number; y: number };
  },
  extraObstacles: readonly PdfBoundingBox[],
  overflowNotes: OverflowNote[],
  fontScale = 1,
): void {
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
  // Cache single-character unit widths so multi-size fitting never repeats O(N^2) fontkit shaping.
  const unitWidthCache = new Map<string, number>();
  const measureUnitChar = (ch: string): number => {
    let cached = unitWidthCache.get(ch);
    if (cached === undefined) {
      cached = font.widthOfTextAtSize(ch, 1);
      unitWidthCache.set(ch, cached);
    }
    return cached;
  };
  const fastWrap = (text: string, size: number, maxWidth: number): string[] => {
    const lines: string[] = [];
    for (const sourceLine of text.split(/\r?\n/u)) {
      let line = "";
      let lineWidth = 0;
      for (const ch of sourceLine) {
        const chWidth = measureUnitChar(ch) * size;
        if (line && lineWidth + chWidth > maxWidth) {
          lines.push(line.trimEnd());
          line = ch.trimStart();
          lineWidth = line ? measureUnitChar(line) * size : 0;
        } else {
          line += ch;
          lineWidth += chWidth;
        }
      }
      if (line || !sourceLine) lines.push(line.trimEnd());
    }
    return lines;
  };

  entries.forEach((paragraph, index) => {
    if (!paragraph.translation.trim()) return;

    // Skip whiteout replacement if the bundled font cannot render most glyphs of the target script
    // (e.g. Korean/Russian/Arabic) so we never erase readable source text with question marks.
    const nonSpaceChars = Array.from(paragraph.translation).filter(
      (ch) => !/\s/u.test(ch),
    );
    if (nonSpaceChars.length > 0) {
      const unsupportedCount = nonSpaceChars.filter((ch) => {
        const cp = ch.codePointAt(0);
        return cp === undefined || !supported.has(cp);
      }).length;
      if (unsupportedCount / nonSpaceChars.length > 0.4) {
        return;
      }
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

    const safeText = replaceUnsupportedCharacters(
      paragraph.translation,
      supported,
    );
    const clampedFontScale = clamp(fontScale, 0.75, 1.45);
    const baseSize = clamp(
      paragraph.fontSize * scaleY * 1.04 * clampedFontScale,
      7,
      40,
    );
    const minSize = Math.max(4.8, Math.min(baseSize, paragraph.fontSize * scaleY * 0.5));
    const wrapWidth = Math.max(16, boxWidth - 2);

    let chosenSize = baseSize;
    let chosenLineHeight = baseSize * 1.42;
    let wrapped: string[] = [];

    for (let step = 0; step <= 10; step += 1) {
      const ratio = step / 10;
      const size = baseSize - (baseSize - minSize) * ratio;
      const lh = size * (ratio === 0 ? 1.42 : ratio > 0.6 ? 1.18 : 1.3);
      const lines = fastWrap(safeText, size, wrapWidth);
      chosenSize = size;
      chosenLineHeight = lh;
      wrapped = lines;
      if (lines.length * lh <= maxHeight) break;
    }

    const visibleLines: string[] = [];
    for (const line of wrapped) {
      if ((visibleLines.length + 1) * chosenLineHeight > maxHeight + chosenSize * 0.25) {
        if (visibleLines.length > 0) break;
      }
      visibleLines.push(line);
    }
    if (!visibleLines.length) return;

    // Never silently drop overflowing text: preserve full translation in an appendix note.
    if (visibleLines.length < wrapped.length) {
      overflowNotes.push({
        pageNumber: paragraph.pageNumber,
        text: safeText,
      });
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
    for (const line of visibleLines) {
      if (baselineVy < 2) break;
      const origin = geom.toPagePoint(boxLeft + 1, baselineVy);
      page.drawText(line, {
        x: origin.x,
        y: origin.y,
        size: chosenSize,
        font,
        rotate,
        color: rgb(0.11, 0.1, 0.09),
        opacity: 1,
      });
      baselineVy -= chosenLineHeight;
    }
  });
}

function appendOverflowPages(
  pdf: PDFDocument,
  notes: readonly OverflowNote[],
  font: PDFFont,
  supported: ReadonlySet<number>,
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
    supported,
  );
  page.drawText(heading, {
    x: margin,
    y: cursorY,
    size: 13,
    font,
    color: rgb(0.11, 0.1, 0.09),
  });
  cursorY -= 24;

  for (const note of notes) {
    const label = replaceUnsupportedCharacters(
      `[Page ${note.pageNumber}]`,
      supported,
    );
    const lines = wrapPdfText(`${label} ${note.text}`, font, fontSize, contentWidth);
    for (const line of lines) {
      if (cursorY < margin) {
        page = pdf.addPage([pageWidth, pageHeight]);
        cursorY = pageHeight - margin;
      }
      page.drawText(line, {
        x: margin,
        y: cursorY,
        size: fontSize,
        font,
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
