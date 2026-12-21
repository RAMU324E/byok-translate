import type { TextContent, TextItem } from "pdfjs-dist/types/src/display/api";
import type { PageViewport } from "pdfjs-dist/types/src/display/page_viewport";

import type { PdfBoundingBox, PdfParagraph } from "./types";

type TextContentInput = Pick<TextContent, "items">;
type ViewportInput = Pick<
  PageViewport,
  "width" | "height" | "scale" | "convertToViewportPoint"
>;

interface PositionedTextItem {
  text: string;
  bbox: PdfBoundingBox;
  baseline: number;
  fontSize: number;
  hasEOL: boolean;
}

interface PdfLine extends PdfParagraph {
  hasEOL: boolean;
}

interface ColumnCluster {
  lines: PdfLine[];
  minX: number;
  maxX: number;
}

const SENTENCE_END = /[.!?。！？:：;；][”’」』】）)]?$/u;
const NO_SPACE_BEFORE = /^[,.;:!?，。！？：；、)}\]」』】]/u;
const NO_SPACE_AFTER = /[([（【「『]$/u;
const CJK_EDGE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u;
const CJK_START = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const TOC_TRAILING_PAGE_RE = /\s+\d{1,4}$/u;
const SECTION_NUMBER_PREFIX_RE = /^\d+(?:\.\d+)*\s+\S/u;
const LIST_ITEM_PREFIX_RE =
  /^(?:[•●▪▸‣◦–—]|-\s|\d+[.)]\s|\([a-z0-9]{1,3}\)\s)/iu;
const PURE_URL_OR_DOMAIN_RE =
  /^(?:https?:\/\/\S+|www\.\S+|[a-z0-9-]+(?:\.[a-z0-9-]+)+\/?)$/iu;
const PURE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const PURE_INDEX_OR_NUMBER_RE =
  /^(?:[\d.,:%+\-–—±×÷/=<>~()[\]{}#§*•·\s]+|(?:[ivxlcdm]+|[a-z])[.)]?)$/iu;

/** Skip isolated page numbers, pure numeric/symbol cells, and bare URLs. */
export function isTranslatablePdfParagraph(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (!/\p{L}/u.test(trimmed)) return false;
  if (PURE_URL_OR_DOMAIN_RE.test(trimmed) || PURE_EMAIL_RE.test(trimmed)) {
    return false;
  }
  if (trimmed.length <= 4 && PURE_INDEX_OR_NUMBER_RE.test(trimmed)) {
    return false;
  }
  return true;
}

export interface ExtractedPdfPageBlocks {
  paragraphs: PdfParagraph[];
  /** Bounding boxes of non-translatable blocks (page numbers, URLs, numeric cells) preserved for collision avoidance. */
  obstacles: PdfBoundingBox[];
}

/** Convert PDF.js text items into reading-ordered paragraphs plus non-translatable obstacle boxes. */
export function extractPdfPageBlocks(
  textContent: TextContentInput,
  viewport: ViewportInput,
): ExtractedPdfPageBlocks {
  const rawItems = textContent.items.flatMap((item) =>
    isTextItem(item) && item.str.trim() ? [positionItem(item, viewport)] : [],
  );
  if (!rawItems.length) return { paragraphs: [], obstacles: [] };

  const { kept: items } = filterFootnoteMarkers(rawItems);
  if (!items.length) return { paragraphs: [], obstacles: [] };

  const lines = buildLines(items, viewport.width, viewport.scale);
  const columns = detectColumns(lines, viewport.width);
  let merged: PdfParagraph[];
  if (!columns) {
    merged = mergeParagraphLines(lines);
  } else {
    const [left, right] = columns;
    const split = (left.maxX + right.minX) / 2;
    const spanning = lines.filter(
      (line) =>
        line.bbox.width > viewport.width * 0.62 ||
        (line.bbox.x < split && line.bbox.x + line.bbox.width > split),
    );
    const columnLines = lines.filter((line) => !spanning.includes(line));
    const ordered: PdfParagraph[] = [];
    let bandTop = -Infinity;

    for (const divider of [...spanning].sort(byTop)) {
      ordered.push(
        ...mergeBand(columnLines, split, bandTop, divider.bbox.y),
        ...mergeParagraphLines([divider]),
      );
      bandTop = divider.bbox.y + divider.bbox.height;
    }
    ordered.push(...mergeBand(columnLines, split, bandTop, Infinity));
    merged = ordered;
  }

  const paragraphs: PdfParagraph[] = [];
  const obstacles: PdfBoundingBox[] = [];
  for (const block of merged) {
    if (isTranslatablePdfParagraph(block.text)) {
      paragraphs.push(block);
    } else {
      obstacles.push(block.bbox);
    }
  }
  return { paragraphs, obstacles };
}

/** Convert PDF.js text items into reading-ordered paragraph boxes. */
export function extractPdfParagraphs(
  textContent: TextContentInput,
  viewport: ViewportInput,
): PdfParagraph[] {
  return extractPdfPageBlocks(textContent, viewport).paragraphs;
}

const FOOTNOTE_PRECEDING_PUNCT_RE = /[.,;:!?)\]”’"']$/u;
const UNIT_OR_MATH_PRECEDING_RE =
  /(?:\d|\b(?:m|cm|mm|km|ft|in|yd|mi|s|ms|ns|kg|g|mg|lb|hz|khz|mhz|ghz|kb|mb|gb|tb|x|y|z|n|k|e)|[+\-×÷=^/()])$/iu;

/**
 * Filter ONLY unambiguous tiny footnote markers (e.g. a 6pt "1" immediately following
 * sentence punctuation like `Model 7.` or standing at the left margin of a footnote entry),
 * while preserving meaningful numeric superscripts such as exponents and units (`12 m²`, `10⁶`).
 */
function filterFootnoteMarkers(items: readonly PositionedTextItem[]): {
  kept: PositionedTextItem[];
  droppedObstacles: PdfBoundingBox[];
} {
  if (items.length < 2) return { kept: [...items], droppedObstacles: [] };
  const medianSize = median(items.map((item) => item.fontSize));
  const kept: PositionedTextItem[] = [];
  const droppedObstacles: PdfBoundingBox[] = [];

  for (const item of items) {
    const trimmed = item.text.trim();
    if (!/^\d{1,3}$/u.test(trimmed) || item.fontSize > medianSize * 0.72) {
      kept.push(item);
      continue;
    }

    // Find the closest larger body item immediately to the left or right on the same line band.
    let leftNeighbor: PositionedTextItem | undefined;
    let rightNeighbor: PositionedTextItem | undefined;
    let bestLeftGap = Infinity;
    let bestRightGap = Infinity;

    for (const other of items) {
      if (other === item || other.fontSize < item.fontSize * 1.25) continue;
      const dy = other.baseline - item.baseline;
      if (dy < -other.fontSize * 0.2 || dy > other.fontSize * 0.85) continue;
      const leftGap = item.bbox.x - (other.bbox.x + other.bbox.width);
      if (leftGap >= -other.fontSize * 0.4 && leftGap <= other.fontSize * 1.5 && leftGap < bestLeftGap) {
        bestLeftGap = leftGap;
        leftNeighbor = other;
      }
      const rightGap = other.bbox.x - (item.bbox.x + item.bbox.width);
      if (rightGap >= -other.fontSize * 0.4 && rightGap <= other.fontSize * 1.5 && rightGap < bestRightGap) {
        bestRightGap = rightGap;
        rightNeighbor = other;
      }
    }

    const leftText = leftNeighbor?.text.trimEnd() ?? "";
    const rightText = rightNeighbor?.text.trimStart() ?? "";

    // Case 1: Left-margin footnote definition number (`1   An early version...`):
    // require a clear separating gap before a multi-letter word so isotope prefixes like `14C dating` stay intact.
    const leadingRightWord = rightText.match(/^([A-Z][\p{L}]+)/u)?.[1] ?? "";
    const isLeadingFootnoteNumber =
      !leftNeighbor &&
      Boolean(rightNeighbor) &&
      bestRightGap >= item.fontSize * 0.35 &&
      leadingRightWord.length >= 2;

    // Case 2: Raised citation/footnote reference right after punctuation (`Model 7.1`, `updates,1`)
    const isPostPunctFootnote =
      Boolean(leftNeighbor) &&
      FOOTNOTE_PRECEDING_PUNCT_RE.test(leftText) &&
      !UNIT_OR_MATH_PRECEDING_RE.test(leftText);

    // Case 3: Raised reference sitting after a multi-letter prose word (not a math symbol/unit like `m` or `10`)
    const trailingWord = leftText.match(/([\p{L}\p{N}]+)$/u)?.[1] ?? "";
    const isPostWordFootnote =
      Boolean(leftNeighbor) &&
      trailingWord.length >= 4 &&
      !UNIT_OR_MATH_PRECEDING_RE.test(leftText) &&
      (!rightNeighbor || /^[\s,.;:!?)]/u.test(rightNeighbor.text) || rightNeighbor.bbox.x - (item.bbox.x + item.bbox.width) > item.fontSize * 0.35);

    if (isLeadingFootnoteNumber || isPostPunctFootnote || isPostWordFootnote) {
      droppedObstacles.push(item.bbox);
    } else {
      kept.push(item);
    }
  }

  return { kept, droppedObstacles };
}

function isTextItem(value: TextContent["items"][number]): value is TextItem {
  return "str" in value && Array.isArray(value.transform);
}

function positionItem(
  item: TextItem,
  viewport: ViewportInput,
): PositionedTextItem {
  const [x1, y1] = viewport.convertToViewportPoint(
    Number(item.transform[4]),
    Number(item.transform[5]),
  );
  const [x2, y2] = viewport.convertToViewportPoint(
    Number(item.transform[4]) + item.width,
    Number(item.transform[5]) + Math.max(item.height, 1),
  );
  const transformFontSize = Math.hypot(
    Number(item.transform[2]),
    Number(item.transform[3]),
  );
  const fontSize = Math.max(
    1,
    transformFontSize * viewport.scale,
    Math.abs(y2 - y1),
  );

  return {
    text: item.str,
    bbox: {
      x: Math.min(x1, x2),
      y: Math.min(y1, y2),
      width: Math.max(Math.abs(x2 - x1), 1),
      height: fontSize,
    },
    baseline: y1,
    fontSize,
    hasEOL: item.hasEOL,
  };
}

function buildLines(
  items: PositionedTextItem[],
  pageWidth: number,
  viewportScale: number,
): PdfLine[] {
  const minBaselineTolerance = 2 * Math.max(0.25, viewportScale);
  const rows: PositionedTextItem[][] = [];
  // Sort larger body text before tiny superscripts/subscripts at similar baselines so body lines anchor rows.
  for (const item of [...items].sort((a, b) =>
    Math.abs(a.baseline - b.baseline) <= Math.max(a.fontSize, b.fontSize) * 0.65 &&
    Math.max(a.fontSize, b.fontSize) >= Math.min(a.fontSize, b.fontSize) * 1.25
      ? b.fontSize - a.fontSize
      : a.baseline === b.baseline
        ? a.bbox.x - b.bbox.x
        : a.baseline - b.baseline,
  )) {
    const row = rows.find((candidate) => {
      const anchor = candidate[0];
      if (!anchor) return false;
      const dy = anchor.baseline - item.baseline;
      if (
        Math.abs(dy) <=
        Math.max(
          minBaselineTolerance,
          Math.min(anchor.fontSize, item.fontSize) * 0.35,
        )
      ) {
        return true;
      }
      // Attach inline superscripts/subscripts (e.g. `12 m²`, `H₂O`) to their body line instead of creating a bogus extra line.
      if (
        item.fontSize <= anchor.fontSize * 0.78 &&
        dy >= -anchor.fontSize * 0.35 &&
        dy <= anchor.fontSize * 0.72
      ) {
        return candidate.some(
          (part) =>
            item.bbox.x >= part.bbox.x - anchor.fontSize * 0.6 &&
            item.bbox.x <= part.bbox.x + part.bbox.width + anchor.fontSize * 1.2,
        );
      }
      return false;
    });
    if (row) row.push(item);
    else rows.push([item]);
  }

  return rows.flatMap((row) => splitRow(row, pageWidth)).sort(byTop);
}

function splitRow(row: PositionedTextItem[], pageWidth: number): PdfLine[] {
  const segments: PositionedTextItem[][] = [];
  let segment: PositionedTextItem[] = [];
  let right = -Infinity;

  for (const item of [...row].sort((a, b) => a.bbox.x - b.bbox.x)) {
    const gap = item.bbox.x - right;
    const typicalFont = segment.at(-1)?.fontSize ?? item.fontSize;
    if (
      segment.length &&
      gap > Math.max(typicalFont * 3.5, pageWidth * 0.055)
    ) {
      segments.push(segment);
      segment = [];
      right = -Infinity;
    }
    segment.push(item);
    right = Math.max(right, item.bbox.x + item.bbox.width);
  }
  if (segment.length) segments.push(segment);

  return segments.map(lineFromItems);
}

function lineFromItems(items: PositionedTextItem[]): PdfLine {
  const sorted = [...items].sort((a, b) => a.bbox.x - b.bbox.x);
  let text = "";
  let previous: PositionedTextItem | undefined;
  for (const item of sorted) {
    if (previous && needsItemSpace(previous, item)) text += " ";
    text += item.text;
    previous = item;
  }
  const bbox = unionBoxes(sorted.map((item) => item.bbox));
  return {
    text: normalizeSpaces(text),
    bbox,
    fontSize: median(sorted.map((item) => item.fontSize)),
    lineCount: 1,
    hasEOL: sorted.some((item) => item.hasEOL),
  };
}

function needsItemSpace(
  previous: PositionedTextItem,
  current: PositionedTextItem,
): boolean {
  if (/\s$/u.test(previous.text) || /^\s/u.test(current.text)) return false;
  if (
    NO_SPACE_BEFORE.test(current.text) ||
    NO_SPACE_AFTER.test(previous.text)
  ) {
    return false;
  }
  if (CJK_EDGE.test(previous.text) && CJK_START.test(current.text))
    return false;
  const gap = current.bbox.x - (previous.bbox.x + previous.bbox.width);
  return gap > Math.min(previous.fontSize, current.fontSize) * 0.12;
}

function detectColumns(
  lines: PdfLine[],
  pageWidth: number,
): [ColumnCluster, ColumnCluster] | undefined {
  const candidates = lines.filter(
    (line) =>
      line.bbox.width < pageWidth * 0.62 && line.bbox.width > pageWidth * 0.08,
  );
  if (candidates.length < 4) return undefined;

  let low = Math.min(...candidates.map(centerX));
  let high = Math.max(...candidates.map(centerX));
  if (high - low < pageWidth * 0.2) return undefined;

  let leftLines: PdfLine[] = [];
  let rightLines: PdfLine[] = [];
  for (let iteration = 0; iteration < 8; iteration += 1) {
    leftLines = [];
    rightLines = [];
    for (const line of candidates) {
      (Math.abs(centerX(line) - low) <= Math.abs(centerX(line) - high)
        ? leftLines
        : rightLines
      ).push(line);
    }
    if (!leftLines.length || !rightLines.length) return undefined;
    low = average(leftLines.map(centerX));
    high = average(rightLines.map(centerX));
  }

  if (low > high) [leftLines, rightLines] = [rightLines, leftLines];
  const left = cluster(leftLines);
  const right = cluster(rightLines);
  if (
    left.lines.length < 2 ||
    right.lines.length < 2 ||
    right.minX - left.maxX < pageWidth * 0.035
  ) {
    return undefined;
  }
  return [left, right];
}

function cluster(lines: PdfLine[]): ColumnCluster {
  return {
    lines,
    minX: Math.min(...lines.map((line) => line.bbox.x)),
    maxX: Math.max(...lines.map((line) => line.bbox.x + line.bbox.width)),
  };
}

function mergeBand(
  lines: PdfLine[],
  split: number,
  top: number,
  bottom: number,
): PdfParagraph[] {
  const inBand = lines.filter(
    (line) => line.bbox.y >= top && line.bbox.y < bottom,
  );
  return [
    ...mergeParagraphLines(inBand.filter((line) => centerX(line) < split)),
    ...mergeParagraphLines(inBand.filter((line) => centerX(line) >= split)),
  ];
}

function estimateColumnX(lines: readonly PdfLine[]): number {
  const xs = lines.map((line) => line.bbox.x).sort((a, b) => a - b);
  if (xs.length <= 2) return xs[0] ?? 0;

  const fontSize = median(lines.map((line) => line.fontSize));
  const tolerance = Math.max(1, fontSize * 0.45);
  const clusters: Array<{ anchor: number; count: number; sum: number }> = [];
  for (const x of xs) {
    const last = clusters.at(-1);
    if (last && x - last.anchor <= tolerance) {
      last.count += 1;
      last.sum += x;
    } else {
      clusters.push({ anchor: x, count: 1, sum: x });
    }
  }

  const minSupport = Math.max(2, Math.ceil(xs.length * 0.2));
  const leftSupported = clusters.find((entry) => entry.count >= minSupport);
  if (leftSupported) return leftSupported.sum / leftSupported.count;

  const modal = clusters.reduce((best, entry) =>
    entry.count > best.count ? entry : best,
  );
  if (modal.count >= 2) return modal.sum / modal.count;

  return xs[Math.floor(xs.length * 0.2)] ?? xs[0] ?? 0;
}

function mergeParagraphLines(input: PdfLine[]): PdfParagraph[] {
  const lines = [...input].sort(byTop);
  if (!lines.length) return [];
  const columnX = estimateColumnX(lines);
  const groups: PdfLine[][] = [];
  let group: PdfLine[] = [];

  for (const line of lines) {
    const previous = group.at(-1);
    if (previous && startsParagraph(previous, line, columnX)) {
      groups.push(group);
      group = [];
    }
    group.push(line);
  }
  if (group.length) groups.push(group);

  return groups.map((paragraphLines) => {
    let text = "";
    for (const line of paragraphLines) text = joinLineText(text, line.text);
    return {
      text,
      bbox: unionBoxes(paragraphLines.map((line) => line.bbox)),
      fontSize: median(paragraphLines.map((line) => line.fontSize)),
      lineCount: paragraphLines.length,
    };
  });
}

function startsParagraph(
  previous: PdfLine,
  next: PdfLine,
  columnX: number,
): boolean {
  const size = Math.max(previous.fontSize, next.fontSize);
  const verticalGap = next.bbox.y - (previous.bbox.y + previous.bbox.height);
  const fontRatio =
    Math.max(previous.fontSize, next.fontSize) /
    Math.max(1, Math.min(previous.fontSize, next.fontSize));
  const indented = next.bbox.x - columnX > size * 1.2;
  // Never re-merge two segments on the same baseline that splitRow intentionally separated (tables / TOC page numbers).
  const sameRowSeparateSegment =
    Math.abs(next.bbox.y - previous.bbox.y) <= size * 0.55 &&
    (next.bbox.x >= previous.bbox.x + previous.bbox.width + size * 2 ||
      previous.bbox.x >= next.bbox.x + next.bbox.width + size * 2);
  // Start a new entry when a previous row ended with a bare right-column number or TOC entry, or a new section number starts.
  const previousWasShortColumn =
    previous.bbox.x > columnX + size * 8 && previous.bbox.width < size * 6;
  const tocBreak =
    (TOC_TRAILING_PAGE_RE.test(previous.text) || previousWasShortColumn) &&
    (SECTION_NUMBER_PREFIX_RE.test(next.text) ||
      TOC_TRAILING_PAGE_RE.test(next.text) ||
      previousWasShortColumn);
  const sectionEntryBreak =
    SECTION_NUMBER_PREFIX_RE.test(next.text) &&
    (SECTION_NUMBER_PREFIX_RE.test(previous.text) ||
      Math.abs(next.bbox.x - previous.bbox.x) > size * 0.6 ||
      verticalGap > size * 0.25);
  const listBreak = LIST_ITEM_PREFIX_RE.test(next.text);

  return (
    sameRowSeparateSegment ||
    verticalGap > size * 0.85 ||
    fontRatio > 1.35 ||
    tocBreak ||
    sectionEntryBreak ||
    listBreak ||
    (SENTENCE_END.test(previous.text) && verticalGap > size * 0.38) ||
    (indented && (SENTENCE_END.test(previous.text) || previous.hasEOL))
  );
}

function joinLineText(previous: string, next: string): string {
  if (!previous) return next;
  if (previous.endsWith("-") && /^[\p{L}\p{N}]/u.test(next)) {
    return `${previous.slice(0, -1)}${next}`;
  }
  if (
    NO_SPACE_BEFORE.test(next) ||
    NO_SPACE_AFTER.test(previous) ||
    (CJK_EDGE.test(previous) && CJK_START.test(next))
  ) {
    return previous + next;
  }
  return `${previous} ${next}`;
}

function unionBoxes(boxes: PdfBoundingBox[]): PdfBoundingBox {
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function normalizeSpaces(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

function centerX(line: PdfLine): number {
  return line.bbox.x + line.bbox.width / 2;
}

function byTop(a: PdfLine, b: PdfLine): number {
  return a.bbox.y === b.bbox.y ? a.bbox.x - b.bbox.x : a.bbox.y - b.bbox.y;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? (sorted[middle] ?? 1)
    : ((sorted[middle - 1] ?? 1) + (sorted[middle] ?? 1)) / 2;
}

function average(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
