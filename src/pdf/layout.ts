import type { PdfBoundingBox, PdfParagraph } from "./types";

export interface ParagraphLayoutBox {
  maskLeft: number;
  maskTop: number;
  maskWidth: number;
  maskHeight: number;
  maxHeight: number;
}

export interface FittedTypography {
  fontSize: number;
  lineHeight: number;
  estimatedHeight: number;
  clipped: boolean;
}

const CJK_CHAR_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

function horizontalOverlap(a: PdfBoundingBox, b: PdfBoundingBox): number {
  const left = Math.max(a.x, b.x);
  const right = Math.min(a.x + a.width, b.x + b.width);
  return Math.max(0, right - left);
}

/**
 * Compute per-paragraph whiteout mask dimensions and collision-free vertical bounds
 * so replacement translations never overlap the next paragraph or untranslated source obstacles.
 */
export function computeParagraphBounds(
  paragraphs: readonly Pick<PdfParagraph, "bbox" | "fontSize">[],
  viewportWidth: number,
  viewportHeight: number,
  extraObstacles: readonly PdfBoundingBox[] = [],
): ParagraphLayoutBox[] {
  const allBoxes: PdfBoundingBox[] = [
    ...paragraphs.map((p) => p.bbox),
    ...extraObstacles,
  ];

  return paragraphs.map((paragraph, index) => {
    const { bbox } = paragraph;
    const minWidth = Math.min(bbox.width, 40);
    let nextTop = viewportHeight - 6;

    for (let otherIndex = 0; otherIndex < allBoxes.length; otherIndex += 1) {
      if (otherIndex === index) continue;
      const other = allBoxes[otherIndex]!;
      if (other.y < bbox.y + bbox.height - 2) continue;
      const overlap = horizontalOverlap(bbox, other);
      const minOverlap = Math.min(minWidth, other.width) * 0.25;
      if (overlap >= minOverlap || (overlap > 0 && other.x <= bbox.x + 8)) {
        if (other.y < nextTop) nextTop = other.y;
      }
    }

    const padX = 2;
    const padTop = Math.min(2, Math.max(1, paragraph.fontSize * 0.12));
    // PDF.js text bbox bottoms sit near the baseline; extend downward to cover descenders & link underlines cleanly.
    const padBottom = Math.max(4, Math.ceil(paragraph.fontSize * 0.36));
    const maskLeft = Math.max(0, bbox.x - padX);
    const maskTop = Math.max(0, bbox.y - padTop);
    const maskWidth = Math.max(
      24,
      Math.min(viewportWidth - maskLeft - 2, bbox.width + padX * 2),
    );
    const availableGap = Math.max(
      paragraph.fontSize,
      Math.min(viewportHeight - maskTop - 4, nextTop - maskTop - 2),
    );
    const maskHeight = Math.max(
      paragraph.fontSize,
      Math.min(availableGap, bbox.height + padTop + padBottom),
    );
    // Cap downward expansion so paragraphs directly above embedded figures/diagrams never paint over artwork.
    const conservativeCap = maskHeight + Math.max(20, paragraph.fontSize * 2);
    const maxHeight = Math.max(
      maskHeight,
      Math.min(availableGap, conservativeCap),
    );

    return {
      maskLeft,
      maskTop,
      maskWidth,
      maskHeight,
      maxHeight,
    };
  });
}

/** Estimate visual em-width of text across CJK and Latin characters. */
export function estimateTextEmWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    if (ch === "\n") continue;
    if (CJK_CHAR_RE.test(ch)) width += 1.02;
    else if (/\s/u.test(ch)) width += 0.32;
    else if (/[ilI1.,;:'!|]/u.test(ch)) width += 0.35;
    else if (/[MW@%#]/u.test(ch)) width += 0.85;
    else width += 0.58;
  }
  return width;
}

/** Fit translated text font size & line-height cleanly inside the available paragraph height. */
export function fitTranslationTypography(
  text: string,
  sourceFontSize: number,
  boxWidth: number,
  maxHeight: number,
  fontScale = 1,
): FittedTypography {
  const safeWidth = Math.max(32, boxWidth - 4);
  const clampedScale = clamp(fontScale, 0.75, 1.45);
  const baseFontSize = clamp(sourceFontSize * 1.06 * clampedScale, 6, 48);
  const minFontSize = Math.max(5.5, Math.min(baseFontSize, sourceFontSize * 0.72));
  const lines = text.split(/\r?\n/u);

  const measure = (fontSize: number, lineHeightRatio: number): number => {
    let totalLines = 0;
    for (const line of lines) {
      const emWidth = estimateTextEmWidth(line.trim());
      if (emWidth <= 0) {
        totalLines += 1;
        continue;
      }
      const pxWidth = emWidth * fontSize;
      totalLines += Math.max(1, Math.ceil(pxWidth / safeWidth));
    }
    return totalLines * fontSize * lineHeightRatio + 2;
  };

  const isHeading = sourceFontSize >= 14.5;
  let fontSize = baseFontSize;
  let lineHeight = isHeading ? 1.28 : 1.5;
  let estimatedHeight = measure(fontSize, lineHeight);

  if (estimatedHeight <= maxHeight) {
    return { fontSize, lineHeight, estimatedHeight, clipped: false };
  }

  // First tighten line height gracefully while preserving the target font size.
  for (const candidateLineHeight of isHeading ? [1.2] : [1.4, 1.3, 1.22]) {
    lineHeight = candidateLineHeight;
    estimatedHeight = measure(fontSize, lineHeight);
    if (estimatedHeight <= maxHeight) {
      return { fontSize, lineHeight, estimatedHeight, clipped: false };
    }
  }

  // Smoothly scale font size down toward minFontSize until it fits.
  const steps = 10;
  for (let step = 1; step <= steps; step += 1) {
    const ratio = step / steps;
    const candidateFont =
      baseFontSize - (baseFontSize - minFontSize) * ratio;
    const candidateLineHeight = ratio > 0.6 ? 1.16 : 1.2;
    const candidateHeight = measure(candidateFont, candidateLineHeight);
    fontSize = candidateFont;
    lineHeight = candidateLineHeight;
    estimatedHeight = candidateHeight;
    if (candidateHeight <= maxHeight) {
      return { fontSize, lineHeight, estimatedHeight, clipped: false };
    }
  }

  return {
    fontSize,
    lineHeight,
    estimatedHeight,
    clipped: estimatedHeight > maxHeight + 1,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
