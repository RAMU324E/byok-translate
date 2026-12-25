import type { TextContent, TextItem } from "pdfjs-dist/types/src/display/api";
import type { PageViewport } from "pdfjs-dist/types/src/display/page_viewport";

import type { PdfBlockAnchor, PdfBoundingBox, PdfParagraph } from "./types";

export type { PdfBlockAnchor } from "./types";

export type TextContentInput = Pick<TextContent, "items"> & {
  styles?: TextContent["styles"];
};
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
  fontName: string;
  fontFamily: string;
}

interface PdfLine extends PdfParagraph {
  hasEOL: boolean;
  items: PositionedTextItem[];
}

interface PdfRow {
  segments: PdfLine[];
  minY: number;
  maxY: number;
  fontSize: number;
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
const PROSE_SECTION_HEADING_RE = /^\d+(?:\.\d+)*\.?\s+\p{L}[\p{L}-]{2,}/u;
const LIST_ITEM_PREFIX_RE =
  /^(?:[•●▪▸‣◦–—]|-\s|\d+[.)]\s|\([a-z0-9]{1,3}\)\s)/iu;
const PROSE_LIST_ITEM_RE =
  /^(?:[•●▪▸‣◦]\s*\p{L}|[–—-]\s+\p{L}|\d+[.)]\s+\p{L}|\([a-z0-9]{1,3}\)\s+\p{L})/iu;
const LOWERCASE_SENTENCE_TAIL_RE =
  /(?:^[a-z]{4,}[.:;?!][”’"')]?$|\s[a-z]{4,}[.:;?!][”’"')]?$|\b[A-Za-z]{3,}:[”’"')]?$)/u;
const PURE_URL_OR_DOMAIN_RE =
  /^(?:https?:\/\/\S+|www\.\S+|[a-z0-9-]+(?:\.[a-z0-9-]+)+\/?)$/iu;
const PURE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const PURE_INDEX_OR_NUMBER_RE =
  /^(?:[\d.,:%+\-–—±×÷/=<>~()[\]{}#§*•·\s]+|(?:[ivxlcdm]+|[a-z])[.)]?)$/iu;

// Match real figure/table/algorithm captions (`Algorithm 1: ...`, `Table 1. ...`, `Algorithm 1 Title`),
// never prose references followed by a lowercase verb/word (`Algorithm 1 summarizes...`, `Table 1 shows...`).
const CAPTION_HEAD_RE =
  /^(?:Table|Figure|Fig\.|Algorithm)\s+\d+(?:\s*(?:[:.–—\-([|]|$)|\s+[A-Z])/u;
const ALGORITHM_CAPTION_HEAD_RE =
  /^Algorithm\s+\d+(?:\s*(?:[:.–—\-([|]|$)|\s+[A-Z])/u;
const ALGORITHM_COLON_NUMBERED_LINE_RE = /^\d+:\s+\S/u;
const ALGORITHM_PERIOD_NUMBERED_LINE_RE = /^\d+\.\s+\S/u;
const ALGORITHM_BARE_COLON_NUM_RE = /^\d+:$/u;
const ALGORITHM_IO_KEYWORD_RE = /^(?:Require|Ensure|Input|Output)\s*:/u;
const ALGORITHM_CONTROL_KEYWORD_RE =
  /^(?:while|for|if|else|elif|return|repeat|until|do)\b/iu;
const ALGORITHM_ASSIGNMENT_RE = /(?:←|⟵|:=)/u;
const MONOSPACE_FONT_RE =
  /(?:CMTT|Courier|Consolas|JetBrains\s*Mono|Fira\s*Code|Inconsolata|Menlo|Monaco|Source\s*Code|DejaVu\s*Sans\s*Mono|Liberation\s*Mono|monospace)/iu;

const MATH_FONT_RE =
  /(?:CMMI|CMSY|CMEX|MSAM|MSBM|EUFM|EUSM|EURM|RSFS|STMARY|Txmia|Math|Symbol)/iu;
const MATH_OPERATOR_SYMBOL_RE =
  /[∑∏∫∮∂∇∈∉∋⊆⊇⊂⊃∪∩≈≅≡≠≤≥≪≫±∓×÷√∞∝∀∃¬∧∨⊕⊗⊙⊥∥∠→←↔⇒⇐⇔↦⟨⟩⌈⌉⌊⌋]/u;
const ISOLATED_GREEK_VAR_RE = /(?<!\p{L})[α-ωΑ-Ωϑϕϖϱϵ](?!\p{L})/gu;
const MULTI_LETTER_GREEK_WORD_RE = /\p{Script=Greek}{2,}/gu;
const MATH_EVIDENCE_OP_RE =
  /[=+\-−±×÷*/^_<>≈≅≡≠≤≥≪≫∈∉⊂⊃⊆⊇∝→←↔⇒⇐⇔∑∏∫∮∂∇√|]/u;
const MATH_FUNC_CALL_RE = /[A-Za-zα-ωΑ-Ω]\s*\(/u;
const MATH_RELATION_OR_BIG_OP_RE =
  /[=≈≅≡≠≤≥≪≫∈∉⊂⊃⊆⊇∝→←↔⇒⇐⇔∑∏∫∮∂∇√]/u;
const KNOWN_MATH_FUNCTION_WORD_RE =
  /^(?:sin|cos|tan|cot|sec|csc|sinh|cosh|tanh|coth|arcsin|arccos|arctan|exp|log|ln|lg|lim|limsup|liminf|sup|inf|max|min|arg|argmin|argmax|softmax|softplus|sigmoid|relu|gelu|diag|rank|trace|det|dim|ker|hom|span|supp|sign|sgn|mod|gcd|lcm|cov|var|std|corr|erf|mse|mae|bce|proj|grad|div|curl|clip|norm)$/iu;
const EQUATION_NUMBER_RE = /^\(\d+(?:\.\d+)*\)$/u;
const MATH_LIMIT_FRAGMENT_RE =
  /^[a-zA-Z]\s*[=<>∈]\s*[+\-−]?[\da-zA-Z∞]+$/u;

const COMMON_ENGLISH_PROSE_WORD_RE =
  /\b(?:where|with|that|from|this|these|those|which|while|when|what|whose|within|without|between|among|through|during|before|after|under|above|below|into|onto|upon|over|about|across|against|along|around|behind|beyond|despite|except|since|until|because|although|though|unless|whether|however|therefore|moreover|furthermore|nevertheless|otherwise|instead|thus|hence|then|than|also|only|even|still|just|very|most|more|less|many|much|some|such|each|every|both|either|neither|other|another|same|different|various|several|have|having|been|being|were|will|would|should|could|might|must|shall|does|doing|make|makes|made|show|shows|shown|find|finds|found|used|using|uses|based|model|models|method|methods|approach|section|sections|figure|figures|table|tables|paper|work|results|result|performance|accuracy|training|dataset|datasets|system|systems|equation|equations|algorithm|algorithms|problem|problems|denote|denotes|denoted|define|defines|defined|assume|assumes|assumed|consider|considers|obtain|obtains|obtained|achieve|achieves|achieved|improve|improves|improved|outperform|outperforms|evaluate|evaluates|evaluated|compare|compares|compared|observe|observes|observed|demonstrate|demonstrates|respectively|experiment|experiments|baseline|baselines|benchmark|benchmarks|summarizes|summarize|converges|converge|illustrates|illustrate|yields|holds)\b/iu;
const TWO_PROSE_WORDS_RE = /\b[A-Za-z]{4,}\s+[A-Za-z]{4,}\b/u;
const SHORT_PROSE_CLAUSE_RE =
  /\b(?:we|our|the|are|was|were|can|may|not|has|had)\s+[A-Za-z]{3,}\b/iu;
const STRICT_PROSE_CLAUSE_RE =
  /\b(?:where|that|which|while|when|whose|within|without|between|among|through|during|before|after|because|although|though|unless|whether|however|therefore|moreover|furthermore|nevertheless|otherwise|instead|thus|hence|have|having|been|being|were|would|should|could|might|must|shall|does|doing|achieves|achieved|outperforms|outperformed|demonstrates|demonstrated|evaluates|evaluated|compares|compared|observes|observed|summarizes|converges|illustrates|yields|holds)\b/iu;

const TABLE_NUMERIC_OR_SYMBOL_TOKEN_RE =
  /^(?:[+\-−±]?\d+(?:[.,]\d+)*(?:e[+\-−]?\d+)?%?(?:±\d+(?:[.,]\d+)*%?)?[*†‡§]?|[([][+\-−±]?\d+(?:[.,]\d+)*%?[)\]]|\d+(?:\.\d+)?(?:[kKmMgGbBtT]|[xX×]|ms|ns|us|µs|s|GB|MB|KB|TB|GiB|MiB|KiB|Hz|kHz|MHz|GHz|fps|dB)|±|—|–|−|-|N\/A|n\/a|NA|✓|✔|✗|✘|\*+|\u2020|\u2021|↑|↓)$/u;
const BARE_SECTION_OR_ROMAN_RE = /^(?:\d+(?:\.\d+)*|[ivxlcdm]+)\.?$/iu;
const BARE_PAGE_NUMBER_RE = /^(?:\d{1,4}|[ivxlcdm]{1,6})$/iu;
const STANDALONE_LEADER_OR_DASH_CELL_RE =
  /^(?:[—–\-−·•.…]+|(?:\.\s*){2,})$/u;

/** Build a deterministic zoom- and session-independent paragraph anchor key using 32-bit FNV-1a. */
export function buildPdfBlockAnchor(
  pageNumber: number,
  index: number,
  text: string,
): PdfBlockAnchor {
  const normalized = normalizeSpaces(text);
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i += 1) {
    const code = normalized.charCodeAt(i);
    hash ^= code & 0xff;
    hash = Math.imul(hash, 0x01000193);
    if (code > 0xff) {
      hash ^= (code >>> 8) & 0xff;
      hash = Math.imul(hash, 0x01000193);
    }
  }
  const textHash = (hash >>> 0).toString(16).padStart(8, "0");
  return {
    anchorKey: `p${pageNumber}#${index}:${textHash}`,
    textHash,
  };
}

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
  /** Bounding boxes of non-translatable blocks (page numbers, URLs, numeric cells, formulas, algorithms, tables) preserved for collision avoidance. */
  obstacles: PdfBoundingBox[];
}

/** Convert PDF.js text items into reading-ordered paragraphs plus non-translatable obstacle boxes. */
export function extractPdfPageBlocks(
  textContent: TextContentInput,
  viewport: ViewportInput,
): ExtractedPdfPageBlocks {
  const styles = textContent.styles;
  const rawItems = textContent.items.flatMap((item) =>
    isTextItem(item) && item.str.trim()
      ? [positionItem(item, viewport, styles)]
      : [],
  );
  if (!rawItems.length) return { paragraphs: [], obstacles: [] };

  const { kept: items, droppedObstacles } = filterFootnoteMarkers(rawItems);
  if (!items.length) {
    return { paragraphs: [], obstacles: [...droppedObstacles] };
  }

  const rawGutter = detectRawTwoColumnGutter(
    items,
    viewport.width,
    viewport.scale,
  );
  const rows = buildRows(items, viewport.width, viewport.scale, rawGutter);
  const { survivingLines: lines, tableObstacles } = filterDataTableObstacles(
    rows,
    viewport.width,
    viewport.scale,
  );
  const preFilteredObstacles: PdfBoundingBox[] = [
    ...droppedObstacles,
    ...tableObstacles,
  ];

  if (!lines.length) {
    return { paragraphs: [], obstacles: preFilteredObstacles };
  }

  const columns = detectColumns(lines, viewport.width);
  let merged: PdfParagraph[];
  if (!columns) {
    const bandResult = filterAcademicBandObstacles(lines);
    preFilteredObstacles.push(...bandResult.obstacles);
    merged = mergeParagraphLines(bandResult.proseLines, preFilteredObstacles);
  } else {
    const [left, right] = columns;
    const split = (left.maxX + right.minX) / 2;
    const spanning = lines.filter(
      (line) =>
        line.bbox.width > viewport.width * 0.62 ||
        (line.bbox.x < left.maxX - line.fontSize * 1.5 &&
          line.bbox.x + line.bbox.width > right.minX + line.fontSize * 1.5),
    );
    const columnLines = lines.filter((line) => !spanning.includes(line));
    const ordered: PdfParagraph[] = [];
    let bandTop = -Infinity;

    for (const divider of [...spanning].sort(byTop)) {
      ordered.push(
        ...mergeBand(
          columnLines,
          split,
          bandTop,
          divider.bbox.y,
          preFilteredObstacles,
        ),
      );
      const dividerBand = filterAcademicBandObstacles([divider]);
      preFilteredObstacles.push(...dividerBand.obstacles);
      ordered.push(
        ...mergeParagraphLines(dividerBand.proseLines, preFilteredObstacles),
      );
      bandTop = divider.bbox.y + divider.bbox.height;
    }
    ordered.push(
      ...mergeBand(
        columnLines,
        split,
        bandTop,
        Infinity,
        preFilteredObstacles,
      ),
    );
    merged = ordered;
  }

  const paragraphs: PdfParagraph[] = [];
  const obstacles: PdfBoundingBox[] = [...preFilteredObstacles];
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

function containsDisplayMathProse(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (COMMON_ENGLISH_PROSE_WORD_RE.test(trimmed)) return true;
  if (TWO_PROSE_WORDS_RE.test(trimmed)) return true;
  if (SHORT_PROSE_CLAUSE_RE.test(trimmed)) return true;
  if (CJK_EDGE.test(trimmed) || CJK_START.test(trimmed)) return true;
  const greekWords = trimmed.match(MULTI_LETTER_GREEK_WORD_RE);
  if (
    greekWords &&
    (greekWords.length >= 2 || greekWords.some((word) => word.length >= 4))
  ) {
    return true;
  }
  const fourPlusWords = trimmed.match(/\b[A-Za-z]{4,}\b/gu);
  return (fourPlusWords?.length ?? 0) >= 3;
}

function isDisallowedTableProseCell(line: PdfLine, pageWidth: number): boolean {
  const trimmed = line.text.trim();
  if (!trimmed) return true;
  if (CAPTION_HEAD_RE.test(trimmed)) return true;
  if (PROSE_SECTION_HEADING_RE.test(trimmed)) return true;
  if (PROSE_LIST_ITEM_RE.test(trimmed)) return true;
  if (LOWERCASE_SENTENCE_TAIL_RE.test(trimmed)) return true;
  const alphaWords = trimmed.match(/\b[\p{L}]{2,}\b/gu) ?? [];
  if (alphaWords.length >= 6) return true;
  if (
    alphaWords.length >= 4 &&
    (COMMON_ENGLISH_PROSE_WORD_RE.test(trimmed) ||
      SHORT_PROSE_CLAUSE_RE.test(trimmed) ||
      line.bbox.width > pageWidth * 0.34)
  ) {
    return true;
  }
  return false;
}

function countCellTokens(text: string): {
  total: number;
  numericOrSymbol: number;
} {
  let total = 0;
  let numericOrSymbol = 0;
  const tokens = text.split(/\s+/u).filter(Boolean);
  for (const raw of tokens) {
    const cleaned = raw.replace(/^[,;:]+|[,;:]+$/gu, "");
    if (!cleaned) continue;
    total += 1;
    if (TABLE_NUMERIC_OR_SYMBOL_TOKEN_RE.test(cleaned)) {
      numericOrSymbol += 1;
    }
  }
  return { total, numericOrSymbol };
}

function analyzeCandidateTableCells(cells: readonly PdfLine[]): {
  totalTokens: number;
  numericTokens: number;
  metricValueCells: number;
  isTocShaped: boolean;
} {
  let totalTokens = 0;
  let numericTokens = 0;
  const rawFlags = cells.map((cell) => {
    const trimmed = cell.text.trim();
    const isLeader = STANDALONE_LEADER_OR_DASH_CELL_RE.test(trimmed);
    const { total, numericOrSymbol } = countCellTokens(trimmed);
    if (!isLeader) {
      totalTokens += total;
      numericTokens += numericOrSymbol;
    }
    const isMetric = !isLeader && total > 0 && numericOrSymbol / total >= 0.6;
    const hasAlphaWord = !isLeader && /\p{L}{2,}/u.test(trimmed) && !isMetric;
    const isBareSection = !isLeader && BARE_SECTION_OR_ROMAN_RE.test(trimmed);
    const isBarePageInt = !isLeader && BARE_PAGE_NUMBER_RE.test(trimmed);
    return { isLeader, isMetric, hasAlphaWord, isBareSection, isBarePageInt };
  });

  // Ignore standalone dash/dot-leader separator cells (`—`, `–`, `...`, `…`) when analyzing TOC vs data cells.
  const cellFlags = rawFlags.filter((f) => !f.isLeader);
  if (cellFlags.length === 0) {
    return {
      totalTokens: 0,
      numericTokens: 0,
      metricValueCells: 0,
      isTocShaped: false,
    };
  }

  // Detect 1-col or 2-col TOC patterns: `[optionalSectionNum, headingTitle, singlePageInt]`
  // where alphabetic headings are only followed by a single integer page number rather than >= 2 metric cells.
  if (
    cellFlags.length === 3 &&
    cellFlags[0]!.isBareSection &&
    cellFlags[1]!.hasAlphaWord &&
    cellFlags[2]!.isBarePageInt
  ) {
    return {
      totalTokens,
      numericTokens,
      metricValueCells: 0,
      isTocShaped: true,
    };
  }

  const hasAnyAlphaLabel = cellFlags.some((f) => f.hasAlphaWord);
  if (!hasAnyAlphaLabel) {
    const metricCount = cellFlags.filter((f) => f.isMetric).length;
    return {
      totalTokens,
      numericTokens,
      metricValueCells: metricCount,
      isTocShaped: false,
    };
  }

  // Group metric cells that appear after each alphabetic label cell.
  let idx = 0;
  if (cellFlags[0]!.isBareSection && cellFlags[1]?.hasAlphaWord) {
    idx = 1;
  }
  let maxMetricsAfterLabel = 0;
  let totalNonTocMetricCells = 0;
  let sawLabel = false;
  let currentGroupMetrics = 0;
  let currentGroupAllBarePageInts = true;

  const flushGroup = (): void => {
    if (!sawLabel) return;
    maxMetricsAfterLabel = Math.max(maxMetricsAfterLabel, currentGroupMetrics);
    if (currentGroupMetrics >= 2 || !currentGroupAllBarePageInts) {
      totalNonTocMetricCells += currentGroupMetrics;
    }
    currentGroupMetrics = 0;
    currentGroupAllBarePageInts = true;
  };

  for (; idx < cellFlags.length; idx += 1) {
    const flag = cellFlags[idx]!;
    if (flag.hasAlphaWord) {
      flushGroup();
      sawLabel = true;
    } else if (flag.isMetric && sawLabel) {
      currentGroupMetrics += 1;
      if (!flag.isBarePageInt) currentGroupAllBarePageInts = false;
    }
  }
  flushGroup();

  const isTocShaped = maxMetricsAfterLabel <= 1 && totalNonTocMetricCells < 2;
  return {
    totalTokens,
    numericTokens,
    metricValueCells: totalNonTocMetricCells,
    isTocShaped,
  };
}

/**
 * Detect a two-column vertical gutter near the page center (`[0.35*W, 0.65*W]`) of width >= `0.05*W`
 * even when one column contains narrow table cells (< `0.08*W`) that `detectColumns` skips.
 */
function detectTwoColumnGutterSplit(
  rows: readonly PdfRow[],
  pageWidth: number,
): number | undefined {
  const allLines = rows.flatMap((r) => r.segments);
  const detected = detectColumns(allLines, pageWidth);
  if (detected) {
    return (detected[0].maxX + detected[1].minX) / 2;
  }

  const nonSpanning = allLines.filter((l) => l.bbox.width < pageWidth * 0.62);
  if (nonSpanning.length < 4) return undefined;

  const intervals = nonSpanning
    .map((l) => [l.bbox.x, l.bbox.x + l.bbox.width] as const)
    .sort((a, b) => a[0] - b[0]);

  let bestSplit: number | undefined;
  let bestGap = pageWidth * 0.028;
  let maxRight = intervals[0]![1];

  for (let i = 1; i < intervals.length; i += 1) {
    const [nextLeft, nextRight] = intervals[i]!;
    const gap = nextLeft - maxRight;
    if (gap >= bestGap) {
      const mid = (maxRight + nextLeft) / 2;
      if (mid >= pageWidth * 0.35 && mid <= pageWidth * 0.65) {
        bestGap = gap;
        bestSplit = mid;
      }
    }
    if (nextRight > maxRight) maxRight = nextRight;
  }

  return bestSplit;
}

interface TableCandidateCell extends PdfLine {
  parentSegment: PdfLine;
  fineSplit: boolean;
}

function expandFineTableCandidateCells(
  segments: readonly PdfLine[],
  pageWidth: number,
  viewportScale: number,
): TableCandidateCell[] {
  const scale = Math.max(0.25, viewportScale);
  const result: TableCandidateCell[] = [];

  for (const seg of segments) {
    const trimmed = seg.text.trim();
    if (!trimmed) continue;

    // Never fine-split genuine captions, section headings, list items, sentence tails, or prose clauses.
    const canAttemptFineSplit =
      seg.items.length >= 2 &&
      !CAPTION_HEAD_RE.test(trimmed) &&
      !PROSE_SECTION_HEADING_RE.test(trimmed) &&
      !PROSE_LIST_ITEM_RE.test(trimmed) &&
      !LOWERCASE_SENTENCE_TAIL_RE.test(trimmed) &&
      !STRICT_PROSE_CLAUSE_RE.test(trimmed) &&
      !SHORT_PROSE_CLAUSE_RE.test(trimmed);

    if (!canAttemptFineSplit) {
      result.push({ ...seg, parentSegment: seg, fineSplit: false });
      continue;
    }

    const subGroups: PositionedTextItem[][] = [];
    let current: PositionedTextItem[] = [];
    let right = -Infinity;

    for (const item of [...seg.items].sort((a, b) => a.bbox.x - b.bbox.x)) {
      const gap = item.bbox.x - right;
      const typicalFont = Math.min(
        current.at(-1)?.fontSize ?? item.fontSize,
        item.fontSize,
      );
      if (
        current.length > 0 &&
        gap >= Math.max(typicalFont * 0.85, 8 * scale)
      ) {
        subGroups.push(current);
        current = [];
        right = -Infinity;
      }
      current.push(item);
      right = Math.max(right, item.bbox.x + item.bbox.width);
    }
    if (current.length > 0) subGroups.push(current);

    if (subGroups.length <= 1) {
      result.push({ ...seg, parentSegment: seg, fineSplit: false });
      continue;
    }

    const fineLines = subGroups.map((grp) => lineFromItems(grp));
    if (
      fineLines.some(
        (sub) =>
          sub.bbox.width > pageWidth * 0.45 ||
          isDisallowedTableProseCell(sub, pageWidth),
      )
    ) {
      result.push({ ...seg, parentSegment: seg, fineSplit: false });
      continue;
    }

    for (const sub of fineLines) {
      result.push({ ...sub, parentSegment: seg, fineSplit: true });
    }
  }

  return result;
}

function rowsHaveAlignedTableColumns(
  prevCells: readonly PdfLine[],
  currCells: readonly PdfLine[],
  maxFont: number,
): boolean {
  const usedPrev = new Set<number>();
  let alignedCount = 0;
  const edgeTol = Math.max(maxFont * 1.6, 14);
  const overlapSlack = maxFont * 0.6;

  for (const curr of currCells) {
    const currRight = curr.bbox.x + curr.bbox.width;
    const currCenter = curr.bbox.x + curr.bbox.width * 0.5;
    let bestPrevIdx = -1;
    for (let i = 0; i < prevCells.length; i += 1) {
      if (usedPrev.has(i)) continue;
      const prev = prevCells[i]!;
      const prevRight = prev.bbox.x + prev.bbox.width;
      const prevCenter = prev.bbox.x + prev.bbox.width * 0.5;
      const hOverlap =
        Math.min(currRight, prevRight) - Math.max(curr.bbox.x, prev.bbox.x);
      const edgesAlign =
        Math.abs(curr.bbox.x - prev.bbox.x) <= edgeTol ||
        Math.abs(currRight - prevRight) <= edgeTol ||
        Math.abs(currCenter - prevCenter) <= edgeTol;
      if (hOverlap >= -overlapSlack || edgesAlign) {
        bestPrevIdx = i;
        break;
      }
    }
    if (bestPrevIdx !== -1) {
      usedPrev.add(bestPrevIdx);
      alignedCount += 1;
    }
  }

  return alignedCount >= 3;
}

function collectConfirmedTableSegmentsForPartition(
  rows: readonly PdfRow[],
  selectCells: (row: PdfRow) => TableCandidateCell[] | null,
  pageWidth: number,
): TableCandidateCell[] {
  interface CandidateTableRow {
    rowIndex: number;
    row: PdfRow;
    cells: TableCandidateCell[];
    usesFineSplit: boolean;
    minX: number;
    maxX: number;
    totalTokens: number;
    numericTokens: number;
    metricValueCells: number;
    isTocShaped: boolean;
  }

  const candidates: CandidateTableRow[] = [];
  rows.forEach((row, rowIndex) => {
    const selected = selectCells(row);
    if (!selected || selected.length < 3) return;
    const stats = analyzeCandidateTableCells(selected);
    if (stats.totalTokens === 0) return;
    const minX = Math.min(...selected.map((c) => c.bbox.x));
    const maxX = Math.max(...selected.map((c) => c.bbox.x + c.bbox.width));
    candidates.push({
      rowIndex,
      row,
      cells: selected,
      usesFineSplit: selected.some((c) => c.fineSplit),
      minX,
      maxX,
      ...stats,
    });
  });

  const matched: TableCandidateCell[] = [];
  let idx = 0;
  while (idx < candidates.length) {
    const run: CandidateTableRow[] = [candidates[idx]!];
    let nextIdx = idx + 1;
    while (nextIdx < candidates.length) {
      const prev = run.at(-1)!;
      const curr = candidates[nextIdx]!;
      const maxFont = Math.max(prev.row.fontSize, curr.row.fontSize);
      const vGap = curr.row.minY - prev.row.maxY;
      const overlapX =
        Math.min(prev.maxX, curr.maxX) - Math.max(prev.minX, curr.minX);
      const minSpan = Math.min(prev.maxX - prev.minX, curr.maxX - curr.minX);
      const columnsAlign =
        (!prev.usesFineSplit && !curr.usesFineSplit) ||
        rowsHaveAlignedTableColumns(prev.cells, curr.cells, maxFont);
      const hasInterveningBandProse = rows
        .slice(prev.rowIndex + 1, curr.rowIndex)
        .some((betweenRow) =>
          betweenRow.segments.some((seg) => {
            const segOverlap =
              Math.min(prev.maxX, seg.bbox.x + seg.bbox.width) -
              Math.max(prev.minX, seg.bbox.x);
            return (
              segOverlap > maxFont &&
              isDisallowedTableProseCell(seg, pageWidth)
            );
          }),
        );

      if (
        vGap <= maxFont * 2.4 &&
        overlapX >= Math.max(maxFont * 2, minSpan * 0.35) &&
        columnsAlign &&
        !hasInterveningBandProse
      ) {
        run.push(curr);
        nextIdx += 1;
      } else {
        break;
      }
    }

    if (run.length >= 2) {
      const confirmedIndices = new Set<number>();
      for (let start = 0; start < run.length - 1; start += 1) {
        if (run[start]!.isTocShaped || run[start]!.metricValueCells < 2) {
          continue;
        }
        let totalTok = run[start]!.totalTokens;
        let numTok = run[start]!.numericTokens;
        for (let end = start + 1; end < run.length; end += 1) {
          if (run[end]!.isTocShaped || run[end]!.metricValueCells < 2) {
            break;
          }
          totalTok += run[end]!.totalTokens;
          numTok += run[end]!.numericTokens;
          if (totalTok > 0 && numTok / totalTok >= 0.55) {
            for (let k = start; k <= end; k += 1) confirmedIndices.add(k);
          }
        }
      }

      if (confirmedIndices.size >= 2) {
        const minConfirmed = Math.min(...confirmedIndices);
        const maxConfirmed = Math.max(...confirmedIndices);
        // Attach an immediately preceding multi-column header row (e.g. `Model | Params | MMLU | GSM8K`)
        if (
          (minConfirmed === 1 && !run[0]!.isTocShaped) ||
          (minConfirmed === 1 && run[0]!.numericTokens === 0)
        ) {
          const header = run[0]!;
          const firstData = run[1]!;
          const maxFont = Math.max(header.row.fontSize, firstData.row.fontSize);
          if (
            firstData.row.minY - header.row.maxY <= maxFont * 2.0 &&
            ((!header.usesFineSplit && !firstData.usesFineSplit) ||
              rowsHaveAlignedTableColumns(
                header.cells,
                firstData.cells,
                maxFont,
              ))
          ) {
            confirmedIndices.add(0);
          }
        }
        if (
          maxConfirmed === run.length - 2 &&
          !run[run.length - 1]!.isTocShaped
        ) {
          const lastData = run[run.length - 2]!;
          const footer = run[run.length - 1]!;
          if (
            footer.row.minY - lastData.row.maxY <=
              Math.max(footer.row.fontSize, lastData.row.fontSize) * 2.0 &&
            footer.metricValueCells >= 2 &&
            footer.totalTokens > 0 &&
            footer.numericTokens / footer.totalTokens >= 0.4
          ) {
            confirmedIndices.add(run.length - 1);
          }
        }

        for (const confirmedIdx of confirmedIndices) {
          for (const cell of run[confirmedIdx]!.cells) {
            matched.push(cell);
          }
        }
      }
    }

    idx = nextIdx;
  }

  return matched;
}

/**
 * Identify dense multi-row data tables (e.g. 3-line Booktabs tables) partitioned by column band
 * so a table in one column never swallows short prose lines in the adjacent column, and TOC rows
 * (`[optionalSectionNum, headingTitle, singlePageNumber]`) are never misclassified as data tables.
 */
function filterDataTableObstacles(
  rows: readonly PdfRow[],
  pageWidth: number,
  viewportScale = 1,
): { survivingLines: PdfLine[]; tableObstacles: PdfBoundingBox[] } {
  const validShortCells = (
    segments: readonly PdfLine[],
  ): TableCandidateCell[] =>
    expandFineTableCandidateCells(segments, pageWidth, viewportScale).filter(
      (seg) =>
        seg.bbox.width <= pageWidth * 0.45 &&
        !isDisallowedTableProseCell(seg, pageWidth) &&
        !EQUATION_NUMBER_RE.test(seg.text.trim()),
    );

  const gutterSplit = detectTwoColumnGutterSplit(rows, pageWidth);
  const matchedCells: TableCandidateCell[] = [];

  if (gutterSplit === undefined) {
    matchedCells.push(
      ...collectConfirmedTableSegmentsForPartition(
        rows,
        (row) => validShortCells(row.segments),
        pageWidth,
      ),
    );
  } else {
    // 1. Evaluate left column band and right column band independently first.
    const leftMatched = collectConfirmedTableSegmentsForPartition(
      rows,
      (row) =>
        validShortCells(
          row.segments.filter(
            (s) => s.bbox.x + s.bbox.width <= gutterSplit + 2,
          ),
        ),
      pageWidth,
    );
    const rightMatched = collectConfirmedTableSegmentsForPartition(
      rows,
      (row) =>
        validShortCells(row.segments.filter((s) => s.bbox.x >= gutterSplit - 2)),
      pageWidth,
    );
    matchedCells.push(...leftMatched, ...rightMatched);
    const consumedParents = new Set<PdfLine>(
      matchedCells.map((c) => c.parentSegment),
    );

    // 2. Allow full-width spanning tables across `gutterSplit` when neither side is an active prose column
    //    with a single cell, and no disallowed prose segment exists on that row.
    const leftHasProseLines = rows.some((r) =>
      r.segments.some(
        (s) =>
          s.bbox.x + s.bbox.width <= gutterSplit + 2 &&
          isDisallowedTableProseCell(s, pageWidth) &&
          !CAPTION_HEAD_RE.test(s.text.trim()),
      ),
    );
    const rightHasProseLines = rows.some((r) =>
      r.segments.some(
        (s) =>
          s.bbox.x >= gutterSplit - 2 &&
          isDisallowedTableProseCell(s, pageWidth) &&
          !CAPTION_HEAD_RE.test(s.text.trim()),
      ),
    );
    const spanningMatched = collectConfirmedTableSegmentsForPartition(
      rows,
      (row) => {
        if (row.segments.some((s) => consumedParents.has(s))) return null;
        const cells = validShortCells(row.segments);
        if (cells.length < 3) return null;
        // Reject row if any original segment was non-table prose that failed to fine-split into valid cells.
        const coveredParents = new Set(cells.map((c) => c.parentSegment));
        if (
          row.segments.some(
            (s) =>
              !coveredParents.has(s) && isDisallowedTableProseCell(s, pageWidth),
          )
        ) {
          return null;
        }
        const leftCount = cells.filter(
          (s) => s.bbox.x + s.bbox.width <= gutterSplit + 2,
        ).length;
        const rightCount = cells.filter(
          (s) => s.bbox.x >= gutterSplit - 2,
        ).length;
        const straddlingCount = cells.length - leftCount - rightCount;
        if (
          straddlingCount === 0 &&
          ((leftHasProseLines && leftCount < 2) ||
            (rightHasProseLines && rightCount < 2) ||
            leftCount === 0 ||
            rightCount === 0)
        ) {
          return null;
        }
        return cells;
      },
      pageWidth,
    );
    matchedCells.push(...spanningMatched);
  }

  const matchedItemsByParent = new Map<PdfLine, Set<PositionedTextItem>>();
  const tableObstacles: PdfBoundingBox[] = [];
  for (const cell of matchedCells) {
    tableObstacles.push(cell.bbox);
    let itemSet = matchedItemsByParent.get(cell.parentSegment);
    if (!itemSet) {
      itemSet = new Set<PositionedTextItem>();
      matchedItemsByParent.set(cell.parentSegment, itemSet);
    }
    for (const it of cell.items) {
      itemSet.add(it);
    }
  }

  const survivingLines: PdfLine[] = [];
  for (const row of rows) {
    for (const seg of row.segments) {
      const removedItems = matchedItemsByParent.get(seg);
      if (!removedItems) {
        survivingLines.push(seg);
      } else {
        const remaining = seg.items.filter((it) => !removedItems.has(it));
        if (remaining.length > 0) {
          survivingLines.push(lineFromItems(remaining));
        }
      }
    }
  }
  survivingLines.sort(byTop);
  return { survivingLines, tableObstacles };
}

function isMonospaceLine(line: PdfLine): boolean {
  let total = 0;
  let mono = 0;
  for (const item of line.items) {
    const isMono =
      MONOSPACE_FONT_RE.test(item.fontName) ||
      MONOSPACE_FONT_RE.test(item.fontFamily);
    for (const ch of item.text) {
      if (/\s/u.test(ch)) continue;
      total += 1;
      if (isMono) mono += 1;
    }
  }
  return total > 0 && mono / total >= 0.5;
}

function isAlgorithmBodyLine(line: PdfLine): boolean {
  const trimmed = line.text.trim();
  if (!trimmed || CAPTION_HEAD_RE.test(trimmed)) return false;
  if (ALGORITHM_COLON_NUMBERED_LINE_RE.test(trimmed)) return true;
  if (ALGORITHM_IO_KEYWORD_RE.test(trimmed)) return true;
  const mono = isMonospaceLine(line);
  if (mono && ALGORITHM_CONTROL_KEYWORD_RE.test(trimmed)) {
    return true;
  }
  if (ALGORITHM_PERIOD_NUMBERED_LINE_RE.test(trimmed)) {
    const bodyAfterNum = trimmed.replace(/^\d+\.\s+/u, "");
    if (
      mono ||
      (ALGORITHM_ASSIGNMENT_RE.test(bodyAfterNum) &&
        !containsDisplayMathProse(bodyAfterNum))
    ) {
      return true;
    }
  }
  return false;
}

function mathGlyphRatio(line: PdfLine): {
  ratio: number;
  totalNonSpace: number;
} {
  let totalNonSpace = 0;
  let mathChars = 0;
  for (const item of line.items) {
    const isMathFont =
      MATH_FONT_RE.test(item.fontName) || MATH_FONT_RE.test(item.fontFamily);
    const isolatedGreekCount = isMathFont
      ? 0
      : (item.text.match(ISOLATED_GREEK_VAR_RE)?.length ?? 0);
    mathChars += isolatedGreekCount;
    for (const ch of item.text) {
      if (/\s/u.test(ch)) continue;
      totalNonSpace += 1;
      if (isMathFont || MATH_OPERATOR_SYMBOL_RE.test(ch)) {
        mathChars += 1;
      }
    }
  }
  return {
    ratio: totalNonSpace > 0 ? mathChars / totalNonSpace : 0,
    totalNonSpace,
  };
}

function hasOnlyMathWords(text: string): boolean {
  const wordRegex = /[A-Za-z]{4,}/gu;
  let match: RegExpExecArray | null;
  while ((match = wordRegex.exec(text)) !== null) {
    const word = match[0];
    const nextChar = text[match.index + word.length];
    if (nextChar !== "(" && !KNOWN_MATH_FUNCTION_WORD_RE.test(word)) {
      return false;
    }
  }
  return (text.match(MULTI_LETTER_GREEK_WORD_RE)?.length ?? 0) === 0;
}

function hasIndependentEquationEvidence(
  companions: readonly PdfLine[],
): boolean {
  if (!companions.every((comp) => hasOnlyMathWords(comp.text.trim()))) {
    return false;
  }
  return companions.some((comp) => {
    const trimmed = comp.text.trim();
    const { ratio, totalNonSpace } = mathGlyphRatio(comp);
    if (totalNonSpace >= 1 && ratio >= 0.3) return true;
    if (MATH_EVIDENCE_OP_RE.test(trimmed)) return true;
    if (MATH_FUNC_CALL_RE.test(trimmed)) return true;
    return false;
  });
}

/**
 * Detect standalone display equations when PDF.js v5/v6 reports generic `fontFamily: "serif"`:
 * requires zero prose words (every 3+ letter Latin word must be a standard math function or
 * explicit function call `Func(...)`), at least one relational/big-math operator, and display
 * indentation or multi-operator/subscript structure.
 */
function isSerifStructuralDisplayEquation(
  line: PdfLine,
  columnX: number,
): boolean {
  const trimmed = line.text.trim();
  if (!trimmed || containsDisplayMathProse(trimmed)) return false;
  if (
    CAPTION_HEAD_RE.test(trimmed) ||
    PROSE_SECTION_HEADING_RE.test(trimmed) ||
    PROSE_LIST_ITEM_RE.test(trimmed)
  ) {
    return false;
  }
  if (!MATH_RELATION_OR_BIG_OP_RE.test(trimmed)) return false;
  if (!/[A-Za-zα-ωΑ-Ω]/u.test(trimmed)) return false;

  // Every 3+ letter Latin word must be a known math operator or immediately followed by `(`.
  const wordRegex = /[A-Za-z]{3,}/gu;
  let match: RegExpExecArray | null;
  while ((match = wordRegex.exec(trimmed)) !== null) {
    const word = match[0];
    const nextChar = trimmed[match.index + word.length];
    if (nextChar !== "(" && !KNOWN_MATH_FUNCTION_WORD_RE.test(word)) {
      return false;
    }
  }

  const isIndented = line.bbox.x >= columnX + line.fontSize * 0.8;
  const hasRichMathStructure =
    /[_^∑∏∫∮∂∇√α-ωΑ-Ω]/u.test(trimmed) ||
    /[A-Za-z]\([^)]+\)\s*=/u.test(trimmed);

  return isIndented || hasRichMathStructure;
}

/**
 * Conservatively filter Algorithm pseudocode body lines and standalone Display Math lines
 * within a single column band, preserving all prose paragraphs and captions.
 */
function filterAcademicBandObstacles(
  bandLines: readonly PdfLine[],
): { proseLines: PdfLine[]; obstacles: PdfBoundingBox[] } {
  const sorted = [...bandLines].sort(byTop);
  if (!sorted.length) return { proseLines: [], obstacles: [] };

  const obstacleSet = new Set<PdfLine>();
  const columnX = estimateColumnX(sorted);
  const bandMinX = Math.min(...sorted.map((l) => l.bbox.x));
  const bandMaxX = Math.max(...sorted.map((l) => l.bbox.x + l.bbox.width));

  // 1. Algorithm Pseudocode Body lines following genuine `Algorithm N` captions in the same column band.
  let algoAnchorBottom: number | null = null;
  let algoFontSize = 12;
  let algoBodyStarted = false;
  let captionWrapLinesRemaining = 0;

  for (let i = 0; i < sorted.length; i += 1) {
    const line = sorted[i]!;
    const trimmed = line.text.trim();

    if (ALGORITHM_CAPTION_HEAD_RE.test(trimmed)) {
      algoAnchorBottom = line.bbox.y + line.bbox.height;
      algoFontSize = line.fontSize;
      algoBodyStarted = false;
      captionWrapLinesRemaining = 2;
      continue;
    }

    if (algoAnchorBottom !== null) {
      const vGap = line.bbox.y - algoAnchorBottom;
      const maxGap = algoBodyStarted
        ? Math.max(line.fontSize, algoFontSize) * 1.45
        : Math.max(line.fontSize, algoFontSize) * 3.0;

      if (
        vGap > maxGap ||
        (algoBodyStarted && line.fontSize > algoFontSize * 1.08)
      ) {
        algoAnchorBottom = null;
        algoBodyStarted = false;
        captionWrapLinesRemaining = 0;
      } else if (ALGORITHM_BARE_COLON_NUM_RE.test(trimmed)) {
        // An indented pseudocode line whose left line number (`3:`) split from its code segment on the same row.
        obstacleSet.add(line);
        let maxBottom = line.bbox.y + line.bbox.height;
        for (let j = i + 1; j < sorted.length; j += 1) {
          const sibling = sorted[j]!;
          if (Math.abs(sibling.bbox.y - line.bbox.y) <= line.fontSize * 0.65) {
            obstacleSet.add(sibling);
            maxBottom = Math.max(
              maxBottom,
              sibling.bbox.y + sibling.bbox.height,
            );
          } else if (sibling.bbox.y > line.bbox.y + line.fontSize) {
            break;
          }
        }
        algoAnchorBottom = maxBottom;
        algoBodyStarted = true;
        continue;
      } else if (isAlgorithmBodyLine(line)) {
        obstacleSet.add(line);
        algoAnchorBottom = Math.max(
          algoAnchorBottom,
          line.bbox.y + line.bbox.height,
        );
        algoBodyStarted = true;
        continue;
      } else if (
        !algoBodyStarted &&
        captionWrapLinesRemaining > 0 &&
        vGap <= Math.max(line.fontSize, algoFontSize) * 0.65 &&
        !CAPTION_HEAD_RE.test(trimmed)
      ) {
        // Allow wrapped 2nd line of an `Algorithm N: ...` caption to stay with the caption paragraph.
        algoAnchorBottom = line.bbox.y + line.bbox.height;
        captionWrapLinesRemaining -= 1;
        continue;
      } else if (!obstacleSet.has(line)) {
        algoAnchorBottom = null;
        algoBodyStarted = false;
        captionWrapLinesRemaining = 0;
      }
    }
  }

  // 2(b). Standalone Display Math accompanied by a right-aligned equation number `(1)` / `(2.1)`.
  const eqRightThreshold = bandMinX + (bandMaxX - bandMinX) * 0.55;
  for (const eqNum of sorted) {
    if (obstacleSet.has(eqNum)) continue;
    if (!EQUATION_NUMBER_RE.test(eqNum.text.trim())) continue;
    if (eqNum.bbox.x < eqRightThreshold) continue;

    const eqCenterY = eqNum.bbox.y + eqNum.bbox.height * 0.5;
    const companions = sorted.filter((other) => {
      if (other === eqNum || obstacleSet.has(other)) return false;
      const otherCenterY = other.bbox.y + other.bbox.height * 0.5;
      return (
        Math.abs(otherCenterY - eqCenterY) <=
        Math.max(eqNum.bbox.height, other.bbox.height) * 0.95
      );
    });

    if (!companions.length) continue;
    const allStrictlyLeftAndNonProse = companions.every((comp) => {
      const compTrimmed = comp.text.trim();
      const isLeftAlignedColonProse =
        /:$/u.test(compTrimmed) &&
        /[A-Za-z]{3,}:$/u.test(compTrimmed) &&
        Math.abs(comp.bbox.x - columnX) <= comp.fontSize * 0.8;
      return (
        eqNum.bbox.x >=
          comp.bbox.x +
            comp.bbox.width +
            Math.min(eqNum.fontSize, comp.fontSize) * 1.1 &&
        !CAPTION_HEAD_RE.test(compTrimmed) &&
        !PROSE_SECTION_HEADING_RE.test(compTrimmed) &&
        !PROSE_LIST_ITEM_RE.test(compTrimmed) &&
        !isLeftAlignedColonProse &&
        !containsDisplayMathProse(comp.text)
      );
    });

    if (
      allStrictlyLeftAndNonProse &&
      hasIndependentEquationEvidence(companions)
    ) {
      obstacleSet.add(eqNum);
      for (const comp of companions) {
        obstacleSet.add(comp);
      }
    }
  }

  // 2(a). Standalone Display Math with >= 55% math-font/symbol glyphs OR structural non-prose equation in generic serif font.
  for (let i = 0; i < sorted.length; i += 1) {
    const line = sorted[i]!;
    if (obstacleSet.has(line)) continue;
    const trimmed = line.text.trim();
    if (!trimmed || CAPTION_HEAD_RE.test(trimmed)) continue;
    if (containsDisplayMathProse(trimmed)) continue;

    const { ratio, totalNonSpace } = mathGlyphRatio(line);
    const isHighMathGlyphDensity = totalNonSpace >= 1 && ratio >= 0.55;
    const isStructuralEquation =
      !isHighMathGlyphDensity &&
      isSerifStructuralDisplayEquation(line, columnX);

    if (!isHighMathGlyphDensity && !isStructuralEquation) continue;

    // Guard against a short inline-math tail wrapping at the end of a mid-sentence prose line.
    const prev = i > 0 ? sorted[i - 1] : undefined;
    const isWrappedInlineTail =
      prev !== undefined &&
      !obstacleSet.has(prev) &&
      containsDisplayMathProse(prev.text) &&
      !SENTENCE_END.test(prev.text.trim()) &&
      line.bbox.y - (prev.bbox.y + prev.bbox.height) <=
        Math.max(prev.fontSize, line.fontSize) * 0.45 &&
      Math.abs(line.bbox.x - columnX) <= line.fontSize * 0.5 &&
      line.bbox.width < (bandMaxX - bandMinX) * 0.3 &&
      /[.,;:]$/u.test(trimmed);

    if (!isWrappedInlineTail) {
      obstacleSet.add(line);
    }
  }

  // Attach tiny superscript/subscript limit fragments (e.g. `i=1` below `\sum`) directly adjacent to display math.
  for (const line of sorted) {
    if (obstacleSet.has(line)) continue;
    const trimmed = line.text.trim();
    if (
      trimmed.length > 7 ||
      !MATH_LIMIT_FRAGMENT_RE.test(trimmed) ||
      line.bbox.width > line.fontSize * 4.5
    ) {
      continue;
    }
    const touchesDisplayMath = sorted.some((other) => {
      if (!obstacleSet.has(other)) return false;
      const vDist = Math.max(
        0,
        other.bbox.y - (line.bbox.y + line.bbox.height),
        line.bbox.y - (other.bbox.y + other.bbox.height),
      );
      const hOverlap =
        Math.min(
          line.bbox.x + line.bbox.width + line.fontSize,
          other.bbox.x + other.bbox.width,
        ) - Math.max(line.bbox.x - line.fontSize, other.bbox.x);
      return (
        vDist <= Math.max(line.fontSize, other.fontSize) * 1.25 && hOverlap > 0
      );
    });
    if (touchesDisplayMath) {
      obstacleSet.add(line);
    }
  }

  const proseLines: PdfLine[] = [];
  const obstacles: PdfBoundingBox[] = [];
  for (const line of sorted) {
    if (obstacleSet.has(line)) {
      obstacles.push(line.bbox);
    } else {
      proseLines.push(line);
    }
  }
  return { proseLines, obstacles };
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
      if (
        leftGap >= -other.fontSize * 0.4 &&
        leftGap <= other.fontSize * 1.5 &&
        leftGap < bestLeftGap
      ) {
        bestLeftGap = leftGap;
        leftNeighbor = other;
      }
      const rightGap = other.bbox.x - (item.bbox.x + item.bbox.width);
      if (
        rightGap >= -other.fontSize * 0.4 &&
        rightGap <= other.fontSize * 1.5 &&
        rightGap < bestRightGap
      ) {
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
      (!rightNeighbor ||
        /^[\s,.;:!?)]/u.test(rightNeighbor.text) ||
        rightNeighbor.bbox.x - (item.bbox.x + item.bbox.width) >
          item.fontSize * 0.35);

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
  styles?: TextContent["styles"],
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
  const fontName = item.fontName ?? "";
  const fontFamily = (fontName && styles?.[fontName]?.fontFamily) || "";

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
    fontName,
    fontFamily,
  };
}

interface RawTwoColumnGutter {
  splitX: number;
  rightColumnX: number;
}

function detectRawTwoColumnGutter(
  items: readonly PositionedTextItem[],
  pageWidth: number,
  viewportScale = 1,
): RawTwoColumnGutter | undefined {
  if (items.length < 6) return undefined;
  const scale = Math.max(0.25, viewportScale);
  const minBaselineTolerance = 2 * scale;

  // Group items by baseline and merge normal inter-word spaces into preliminary horizontal runs
  // across ALL items on the page (including full-width lines) so spanning prose lines count as crossings.
  const baselineBands: PositionedTextItem[][] = [];
  for (const item of [...items].sort((a, b) =>
    a.baseline === b.baseline ? a.bbox.x - b.bbox.x : a.baseline - b.baseline,
  )) {
    const band = baselineBands.find((candidate) => {
      const anchor = candidate[0];
      if (!anchor) return false;
      return (
        Math.abs(anchor.baseline - item.baseline) <=
        Math.max(
          minBaselineTolerance,
          Math.min(anchor.fontSize, item.fontSize) * 0.35,
        )
      );
    });
    if (band) band.push(item);
    else baselineBands.push([item]);
  }

  interface PreliminaryRun {
    left: number;
    right: number;
    rowId: number;
    fontSize: number;
    text: string;
  }

  const sortedBands = baselineBands.map((band) =>
    [...band].sort((a, b) => a.bbox.x - b.bbox.x),
  );
  const preliminaryRuns: PreliminaryRun[] = [];
  sortedBands.forEach((sortedBand, rowId) => {
    let current: PreliminaryRun | undefined;
    for (const item of sortedBand) {
      const itemLeft = item.bbox.x;
      const itemRight = item.bbox.x + item.bbox.width;
      if (!current) {
        current = {
          left: itemLeft,
          right: itemRight,
          rowId,
          fontSize: item.fontSize,
          text: item.text,
        };
        continue;
      }
      const gap = itemLeft - current.right;
      const normalWordGap = Math.max(
        Math.min(current.fontSize, item.fontSize) * 1.15,
        10.5 * scale,
      );
      if (gap <= normalWordGap) {
        current.right = Math.max(current.right, itemRight);
        current.text += ` ${item.text}`;
      } else {
        preliminaryRuns.push(current);
        current = {
          left: itemLeft,
          right: itemRight,
          rowId,
          fontSize: item.fontSize,
          text: item.text,
        };
      }
    }
    if (current) preliminaryRuns.push(current);
  });

  if (preliminaryRuns.length < 5) return undefined;

  const medianFont = median(items.map((item) => item.fontSize));
  const minCorridor = Math.max(
    11.5 * scale,
    medianFont * 1.15,
    pageWidth * 0.019,
  );
  const maxCrossing = Math.max(
    1,
    Math.min(3, Math.floor(preliminaryRuns.length * 0.16)),
  );
  const tol = 2 * scale;
  const step = Math.max(2 * scale, pageWidth * 0.005);
  let bestGutter: RawTwoColumnGutter | undefined;
  let bestCorridor = minCorridor;

  for (
    let splitX = pageWidth * 0.38;
    splitX <= pageWidth * 0.62;
    splitX += step
  ) {
    let crossing = 0;
    const crossingRuns: PreliminaryRun[] = [];
    const leftRuns: PreliminaryRun[] = [];
    const rightRuns: PreliminaryRun[] = [];

    for (const run of preliminaryRuns) {
      if (run.left < splitX - tol && run.right > splitX + tol) {
        crossing += 1;
        crossingRuns.push(run);
      } else if (run.right <= splitX + tol) {
        leftRuns.push(run);
      } else if (run.left >= splitX - tol) {
        rightRuns.push(run);
      }
    }

    if (leftRuns.length < 2 || rightRuns.length < 2) {
      continue;
    }

    const minRightLeft = Math.min(...rightRuns.map((run) => run.left));
    const leftRowIds = new Set(leftRuns.map((run) => run.rowId));
    const rightRowIds = new Set(rightRuns.map((run) => run.rowId));
    const alignedRightRows = new Set(
      rightRuns
        .filter((run) => run.left <= minRightLeft + medianFont * 1.6)
        .map((run) => run.rowId),
    );

    // Check whether a crossing row is actually an overfull left-column line ending shortly
    // (>= 3.5pt gap) before an item aligned right on `minRightLeft`.
    let overfullTwoColRows = 0;
    for (const cRun of crossingRuns) {
      const band = sortedBands[cRun.rowId];
      if (!band || band.length < 2) continue;
      let prevRight = -Infinity;
      for (const item of band) {
        const gap = item.bbox.x - prevRight;
        if (
          prevRight > -Infinity &&
          band[0]!.bbox.x < splitX - medianFont * 3 &&
          prevRight <= minRightLeft - 1 &&
          Math.abs(item.bbox.x - minRightLeft) <=
            Math.max(3 * scale, medianFont * 0.4) &&
          gap >= Math.min(3.5 * scale, item.fontSize * 0.35)
        ) {
          overfullTwoColRows += 1;
          leftRowIds.add(cRun.rowId);
          rightRowIds.add(cRun.rowId);
          alignedRightRows.add(cRun.rowId);
          break;
        }
        prevRight = Math.max(prevRight, item.bbox.x + item.bbox.width);
      }
    }

    const effectiveCrossing = crossing - Math.min(1, overfullTwoColRows);
    if (
      effectiveCrossing > maxCrossing ||
      leftRowIds.size < 3 ||
      rightRowIds.size < 3 ||
      alignedRightRows.size < 3
    ) {
      continue;
    }

    // Require genuine right-column prose/headings near the gutter rather than far-right single-column TOC page numbers.
    const rightBodyRuns = rightRuns.filter(
      (run) => run.left < pageWidth * 0.68 && /\p{L}{2,}/u.test(run.text),
    );
    if (rightBodyRuns.length < 2) continue;

    const sortedLeftRights = leftRuns
      .map((run) => run.right)
      .sort((a, b) => a - b);
    const rawMaxLeftRight =
      sortedLeftRights[sortedLeftRights.length - 1] ?? 0;
    if (rawMaxLeftRight >= minRightLeft) continue;
    const effectiveMaxLeftRight =
      leftRowIds.size >= 4 && sortedLeftRights.length >= 4
        ? (sortedLeftRights[sortedLeftRights.length - 2] ?? rawMaxLeftRight)
        : rawMaxLeftRight;
    const corridor = minRightLeft - effectiveMaxLeftRight;
    if (corridor < bestCorridor) continue;

    bestCorridor = corridor;
    bestGutter = {
      splitX: (effectiveMaxLeftRight + minRightLeft) / 2,
      rightColumnX: minRightLeft,
    };
  }

  return bestGutter;
}

function buildRows(
  items: PositionedTextItem[],
  pageWidth: number,
  viewportScale: number,
  rawGutter?: RawTwoColumnGutter,
): PdfRow[] {
  const minBaselineTolerance = 2 * Math.max(0.25, viewportScale);
  const rawRows: PositionedTextItem[][] = [];
  // Sort larger body text before tiny superscripts/subscripts at similar baselines so body lines anchor rows.
  for (const item of [...items].sort((a, b) =>
    Math.abs(a.baseline - b.baseline) <=
      Math.max(a.fontSize, b.fontSize) * 0.65 &&
    Math.max(a.fontSize, b.fontSize) >= Math.min(a.fontSize, b.fontSize) * 1.25
      ? b.fontSize - a.fontSize
      : a.baseline === b.baseline
        ? a.bbox.x - b.bbox.x
        : a.baseline - b.baseline,
  )) {
    const row = rawRows.find((candidate) => {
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
            item.bbox.x <=
              part.bbox.x + part.bbox.width + anchor.fontSize * 1.2,
        );
      }
      return false;
    });
    if (row) row.push(item);
    else rawRows.push([item]);
  }

  return rawRows
    .map((rowItems): PdfRow => {
      const segments = splitRow(rowItems, pageWidth, rawGutter);
      const minY = Math.min(...segments.map((s) => s.bbox.y));
      const maxY = Math.max(...segments.map((s) => s.bbox.y + s.bbox.height));
      const fontSize = median(segments.map((s) => s.fontSize));
      return { segments, minY, maxY, fontSize };
    })
    .sort((a, b) => a.minY - b.minY);
}

function splitRow(
  row: PositionedTextItem[],
  pageWidth: number,
  rawGutter?: RawTwoColumnGutter,
): PdfLine[] {
  const segments: PositionedTextItem[][] = [];
  let segment: PositionedTextItem[] = [];
  let right = -Infinity;

  for (const item of [...row].sort((a, b) => a.bbox.x - b.bbox.x)) {
    const gap = item.bbox.x - right;
    const typicalFont = segment.at(-1)?.fontSize ?? item.fontSize;
    const crossesStandardGutter =
      rawGutter !== undefined &&
      right <= rawGutter.splitX + 2 &&
      item.bbox.x >= rawGutter.splitX - 2 &&
      gap > typicalFont * 0.65;
    const crossesOverfullLeftToRightColumn =
      rawGutter !== undefined &&
      segment.length > 0 &&
      segment[0]!.bbox.x < rawGutter.splitX - typicalFont * 3 &&
      right <= rawGutter.rightColumnX - 1 &&
      Math.abs(item.bbox.x - rawGutter.rightColumnX) <=
        Math.max(3, typicalFont * 0.4) &&
      gap >= Math.min(3.5, typicalFont * 0.35);
    const crossesColumnGutter =
      crossesStandardGutter || crossesOverfullLeftToRightColumn;
    if (
      segment.length &&
      (crossesColumnGutter ||
        gap > Math.max(typicalFont * 1.85, pageWidth * 0.024))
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
    items: sorted,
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
  const left = cluster(leftLines, true);
  const right = cluster(rightLines, false);
  const rawLeftMaxX = Math.max(
    ...leftLines.map((line) => line.bbox.x + line.bbox.width),
  );
  const rawRightMinX = Math.min(...rightLines.map((line) => line.bbox.x));
  if (
    left.lines.length < 2 ||
    right.lines.length < 2 ||
    rawLeftMaxX > rawRightMinX ||
    right.minX - left.maxX < Math.max(6, pageWidth * 0.012)
  ) {
    return undefined;
  }
  return [left, right];
}

function cluster(lines: PdfLine[], trimSingleRightOutlier = false): ColumnCluster {
  const rights = lines
    .map((line) => line.bbox.x + line.bbox.width)
    .sort((a, b) => a - b);
  // Tolerate at most one overfull `\hbox` line (e.g. monospace pseudocode sticking into the gutter)
  // when >= 5 lines establish a consistent column right boundary.
  const maxX =
    trimSingleRightOutlier && rights.length >= 3
      ? (rights[rights.length - 2] ?? rights[rights.length - 1] ?? 0)
      : (rights[rights.length - 1] ?? 0);
  return {
    lines,
    minX: Math.min(...lines.map((line) => line.bbox.x)),
    maxX,
  };
}

function mergeBand(
  lines: PdfLine[],
  split: number,
  top: number,
  bottom: number,
  obstaclesOut: PdfBoundingBox[],
): PdfParagraph[] {
  const inBand = lines.filter(
    (line) => line.bbox.y >= top && line.bbox.y < bottom,
  );
  const leftBand = filterAcademicBandObstacles(
    inBand.filter((line) => centerX(line) < split),
  );
  const rightBand = filterAcademicBandObstacles(
    inBand.filter((line) => centerX(line) >= split),
  );
  obstaclesOut.push(...leftBand.obstacles, ...rightBand.obstacles);
  return [
    ...mergeParagraphLines(leftBand.proseLines, obstaclesOut),
    ...mergeParagraphLines(rightBand.proseLines, obstaclesOut),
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

function hasInterveningObstacle(
  previous: PdfLine,
  next: PdfLine,
  obstacles: readonly PdfBoundingBox[],
): boolean {
  const prevMidY = previous.bbox.y + previous.bbox.height * 0.75;
  const nextMidY = next.bbox.y + next.bbox.height * 0.25;
  if (nextMidY <= prevMidY) return false;
  const spanLeft = Math.min(previous.bbox.x, next.bbox.x);
  const spanRight = Math.max(
    previous.bbox.x + previous.bbox.width,
    next.bbox.x + next.bbox.width,
  );
  for (const obs of obstacles) {
    const obsCenterY = obs.y + obs.height * 0.5;
    if (obsCenterY <= prevMidY || obsCenterY >= nextMidY) continue;
    // Ignore tiny inline footnote markers when checking for block-level display obstacles.
    if (obs.height < Math.min(previous.fontSize, next.fontSize) * 0.75) {
      continue;
    }
    const hOverlap =
      Math.min(spanRight, obs.x + obs.width) - Math.max(spanLeft, obs.x);
    if (hOverlap > 0) return true;
  }
  return false;
}

function mergeParagraphLines(
  input: PdfLine[],
  obstacles: readonly PdfBoundingBox[] = [],
): PdfParagraph[] {
  const lines = [...input].sort(byTop);
  if (!lines.length) return [];
  const columnX = estimateColumnX(lines);
  const groups: PdfLine[][] = [];
  let group: PdfLine[] = [];

  for (const line of lines) {
    const previous = group.at(-1);
    if (
      previous &&
      (startsParagraph(previous, line, columnX) ||
        hasInterveningObstacle(previous, line, obstacles))
    ) {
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
    (next.bbox.x >= previous.bbox.x + previous.bbox.width + size * 1.75 ||
      previous.bbox.x >= next.bbox.x + next.bbox.width + size * 1.75);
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
  const afterHeadingBreak =
    (PROSE_SECTION_HEADING_RE.test(previous.text.trim()) &&
      !TOC_TRAILING_PAGE_RE.test(previous.text.trim()) &&
      (previous.fontSize > next.fontSize * 1.08 || verticalGap > size * 0.42)) ||
    (previous.fontSize >= next.fontSize * 1.15 &&
      verticalGap >= next.fontSize * 0.15);
  const listBreak = LIST_ITEM_PREFIX_RE.test(next.text);
  const captionBreak = CAPTION_HEAD_RE.test(next.text.trim());

  return (
    sameRowSeparateSegment ||
    verticalGap > size * 0.85 ||
    fontRatio > 1.35 ||
    tocBreak ||
    sectionEntryBreak ||
    afterHeadingBreak ||
    listBreak ||
    captionBreak ||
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
