import type { PdfInternalLinkAnnotation, PdfOutlineNode } from "./types";

export type { PdfInternalLinkAnnotation, PdfOutlineNode } from "./types";

export interface PdfRefLike {
  num: number;
  gen: number;
}

export interface PdfViewport1xLike {
  width: number;
  height: number;
  convertToViewportPoint?: (x: number, y: number) => readonly number[];
  convertToViewportRectangle?: (
    rect: readonly number[],
  ) => readonly number[];
}

export interface PdfDestinationPageLike {
  getViewport: (params: { scale: number }) => PdfViewport1xLike;
}

export interface PdfDestinationDocumentLike {
  numPages: number;
  getDestination?: (id: string) => Promise<unknown[] | null>;
  getPageIndex?: (ref: PdfRefLike) => Promise<number>;
  getPage?: (pageNumber: number) => Promise<PdfDestinationPageLike>;
}

export interface PdfOutlineRawItem {
  title?: string | null;
  bold?: boolean;
  italic?: boolean;
  dest?: unknown;
  url?: string | null;
  unsafeUrl?: string | null;
  items?: readonly PdfOutlineRawItem[] | null;
}

export interface PdfOutlineDocumentLike extends PdfDestinationDocumentLike {
  getOutline: () => Promise<readonly PdfOutlineRawItem[] | null | undefined>;
}

export interface PdfRawAnnotation {
  id?: string;
  subtype?: string;
  rect?: ArrayLike<number>;
  dest?: unknown;
  url?: string | null;
  unsafeUrl?: string | null;
}

export interface PdfAnnotationsPageLike {
  pageNumber?: number;
  getAnnotations: (params?: {
    intent?: string;
  }) => Promise<readonly PdfRawAnnotation[]>;
}

export interface ResolvedPdfDestination {
  pageNumber: number;
  destArray: unknown[] | null;
}

function hasAsciiControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}
const EXPLICIT_HTTP_SCHEME_RE = /^https?:\/\//iu;

/** Validate and normalize an external HTTP/HTTPS URL, rejecting schemeless/relative `https:foo` and unsafe schemes. */
export function normalizeSafePdfExternalUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (
    !trimmed ||
    hasAsciiControlChars(trimmed) ||
    !EXPLICIT_HTTP_SCHEME_RE.test(trimmed)
  ) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (!parsed.hostname) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Resolve a PDF named string destination or explicit destination array `[ref, zoomSpec, ...]`
 * into a validated 1-based `pageNumber` without ever calling `getDestinations()`.
 */
export async function resolvePdfDestination(
  pdfDoc: PdfDestinationDocumentLike,
  dest: unknown,
): Promise<ResolvedPdfDestination | null> {
  if (dest == null || !Number.isFinite(pdfDoc.numPages) || pdfDoc.numPages < 1) {
    return null;
  }

  let explicit: unknown[];
  if (typeof dest === "string") {
    if (!dest || typeof pdfDoc.getDestination !== "function") return null;
    try {
      const resolved = await pdfDoc.getDestination(dest);
      if (!Array.isArray(resolved) || resolved.length === 0) return null;
      explicit = resolved;
    } catch {
      return null;
    }
  } else if (Array.isArray(dest) && dest.length > 0) {
    explicit = dest;
  } else {
    return null;
  }

  const ref = explicit[0];
  let pageNumber: number;
  if (typeof ref === "number") {
    if (!Number.isInteger(ref)) return null;
    pageNumber = ref + 1;
  } else if (ref !== null && typeof ref === "object") {
    if (typeof pdfDoc.getPageIndex !== "function") return null;
    try {
      const pageIndex = await pdfDoc.getPageIndex(ref as PdfRefLike);
      if (typeof pageIndex !== "number" || !Number.isInteger(pageIndex)) {
        return null;
      }
      pageNumber = pageIndex + 1;
    } catch {
      return null;
    }
  } else {
    return null;
  }

  if (pageNumber < 1 || pageNumber > pdfDoc.numPages) {
    return null;
  }
  return { pageNumber, destArray: explicit };
}

/** Load and resolve the hierarchical PDF table-of-contents outline tree up to `maxDepth`. */
export async function loadPdfOutline(
  pdfDoc: PdfOutlineDocumentLike,
  maxDepth = 8,
): Promise<PdfOutlineNode[]> {
  if (maxDepth <= 0 || typeof pdfDoc.getOutline !== "function") return [];
  let rawRoot: readonly PdfOutlineRawItem[] | null | undefined;
  try {
    rawRoot = await pdfDoc.getOutline();
  } catch {
    return [];
  }
  if (!Array.isArray(rawRoot) || rawRoot.length === 0) return [];

  const viewportCache = new Map<number, Promise<PdfViewport1xLike | null>>();

  const buildLevel = async (
    items: readonly PdfOutlineRawItem[],
    depth: number,
  ): Promise<PdfOutlineNode[]> => {
    const nodes: PdfOutlineNode[] = [];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const title = normalizeOutlineTitle(item.title);
      const externalUrl = normalizeSafePdfExternalUrl(item.url);

      let pageNumber: number | null = null;
      let topRatio: number | null = null;
      if (item.dest != null) {
        const resolved = await resolvePdfDestination(pdfDoc, item.dest);
        if (resolved) {
          pageNumber = resolved.pageNumber;
          topRatio = await computeDestTopRatio(
            pdfDoc,
            resolved.pageNumber,
            resolved.destArray,
            viewportCache,
          );
        }
      }

      const rawChildren =
        depth + 1 < maxDepth && Array.isArray(item.items) ? item.items : [];
      const children =
        rawChildren.length > 0 ? await buildLevel(rawChildren, depth + 1) : [];

      nodes.push({
        title,
        pageNumber,
        topRatio,
        externalUrl,
        bold: Boolean(item.bold),
        italic: Boolean(item.italic),
        children,
      });
    }
    return nodes;
  };

  return buildLevel(rawRoot, 0);
}

/**
 * Extract navigable link annotations for a single PDF page in unscaled `1x` viewport coordinates,
 * ignoring non-Link annotations, zero-area boxes, and unsafe non-HTTP(S) URLs.
 */
export async function extractPdfPageLinks(
  pdfDoc: PdfDestinationDocumentLike,
  page: PdfAnnotationsPageLike,
  viewport1x: PdfViewport1xLike,
): Promise<PdfInternalLinkAnnotation[]> {
  if (typeof page.getAnnotations !== "function") return [];
  let annotations: readonly PdfRawAnnotation[];
  try {
    annotations = await page.getAnnotations({ intent: "display" });
  } catch {
    return [];
  }
  if (!Array.isArray(annotations) || annotations.length === 0) return [];

  const viewportCache = new Map<number, Promise<PdfViewport1xLike | null>>();
  if (
    typeof page.pageNumber === "number" &&
    Number.isInteger(page.pageNumber) &&
    page.pageNumber >= 1
  ) {
    viewportCache.set(page.pageNumber, Promise.resolve(viewport1x));
  }

  const results: PdfInternalLinkAnnotation[] = [];
  for (let index = 0; index < annotations.length; index += 1) {
    const annot = annotations[index];
    if (!annot || annot.subtype !== "Link" || !annot.rect || annot.rect.length < 4) {
      continue;
    }

    const box = convertRectToViewportBox(annot.rect, viewport1x);
    if (!box) continue;

    const clampedLeft = Math.max(0, box.left);
    const clampedTop = Math.max(0, box.top);
    const clampedRight = Math.min(viewport1x.width, box.left + box.width);
    const clampedBottom = Math.min(viewport1x.height, box.top + box.height);
    const clampedWidth = clampedRight - clampedLeft;
    const clampedHeight = clampedBottom - clampedTop;
    if (
      !Number.isFinite(clampedWidth) ||
      !Number.isFinite(clampedHeight) ||
      clampedWidth <= 0.5 ||
      clampedHeight <= 0.5
    ) {
      continue;
    }

    const externalUrl = normalizeSafePdfExternalUrl(annot.url);
    let targetPage: number | null = null;
    let topRatio: number | null = null;

    if (annot.dest != null) {
      const resolved = await resolvePdfDestination(pdfDoc, annot.dest);
      if (resolved) {
        targetPage = resolved.pageNumber;
        const fallbackVp =
          resolved.pageNumber === page.pageNumber ||
          typeof pdfDoc.getPage !== "function"
            ? viewport1x
            : undefined;
        topRatio = await computeDestTopRatio(
          pdfDoc,
          resolved.pageNumber,
          resolved.destArray,
          viewportCache,
          fallbackVp,
        );
      }
    }

    if (targetPage === null && externalUrl === null) {
      continue;
    }

    results.push({
      id:
        typeof annot.id === "string" && annot.id.trim()
          ? annot.id
          : `pdf-link-${index + 1}`,
      left: clampedLeft,
      top: clampedTop,
      width: clampedWidth,
      height: clampedHeight,
      targetPage,
      topRatio,
      dest: annot.dest ?? null,
      externalUrl,
    });
  }

  return results;
}

function normalizeOutlineTitle(rawTitle: unknown): string {
  if (typeof rawTitle !== "string") return "";
  let cleaned = "";
  for (let i = 0; i < rawTitle.length; i += 1) {
    const code = rawTitle.charCodeAt(i);
    cleaned += code <= 0x1f || code === 0x7f ? " " : rawTitle[i]!;
  }
  return cleaned.replace(/\s+/gu, " ").trim();
}

function convertRectToViewportBox(
  rect: ArrayLike<number>,
  viewport1x: PdfViewport1xLike,
): { left: number; top: number; width: number; height: number } | null {
  const r0 = Number(rect[0]);
  const r1 = Number(rect[1]);
  const r2 = Number(rect[2]);
  const r3 = Number(rect[3]);
  if (
    !Number.isFinite(r0) ||
    !Number.isFinite(r1) ||
    !Number.isFinite(r2) ||
    !Number.isFinite(r3)
  ) {
    return null;
  }

  let x1: number;
  let y1: number;
  let x2: number;
  let y2: number;

  if (typeof viewport1x.convertToViewportRectangle === "function") {
    const converted = viewport1x.convertToViewportRectangle([r0, r1, r2, r3]);
    x1 = Number(converted[0]);
    y1 = Number(converted[1]);
    x2 = Number(converted[2]);
    y2 = Number(converted[3]);
  } else if (typeof viewport1x.convertToViewportPoint === "function") {
    const p1 = viewport1x.convertToViewportPoint(r0, r1);
    const p2 = viewport1x.convertToViewportPoint(r2, r3);
    x1 = Number(p1[0]);
    y1 = Number(p1[1]);
    x2 = Number(p2[0]);
    y2 = Number(p2[1]);
  } else {
    x1 = r0;
    y1 = viewport1x.height - r1;
    x2 = r2;
    y2 = viewport1x.height - r3;
  }

  if (
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2)
  ) {
    return null;
  }

  return {
    left: Math.min(x1, x2),
    top: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

function finiteNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function getDestinationZoomName(destArray: readonly unknown[]): string {
  const spec = destArray[1];
  if (typeof spec === "string") return spec;
  if (
    spec !== null &&
    typeof spec === "object" &&
    "name" in spec &&
    typeof (spec as { name?: unknown }).name === "string"
  ) {
    return (spec as { name: string }).name;
  }
  return "";
}

function isQuarterTurnViewport(vp: PdfViewport1xLike): boolean {
  if (typeof vp.convertToViewportPoint === "function") {
    const y0 = Number(vp.convertToViewportPoint(0, 0)[1]);
    const y1 = Number(vp.convertToViewportPoint(0, 1)[1]);
    return Number.isFinite(y0) && Number.isFinite(y1) && Math.abs(y1 - y0) < 1e-4;
  }
  if (typeof vp.convertToViewportRectangle === "function") {
    const r = vp.convertToViewportRectangle([0, 0, 0, 1]);
    const y0 = Number(r[1]);
    const y1 = Number(r[3]);
    return Number.isFinite(y0) && Number.isFinite(y1) && Math.abs(y1 - y0) < 1e-4;
  }
  return false;
}

function getCachedTargetViewport(
  pdfDoc: PdfDestinationDocumentLike,
  pageNumber: number,
  cache: Map<number, Promise<PdfViewport1xLike | null>>,
): Promise<PdfViewport1xLike | null> {
  const existing = cache.get(pageNumber);
  if (existing) return existing;
  if (typeof pdfDoc.getPage !== "function") {
    const empty = Promise.resolve(null);
    cache.set(pageNumber, empty);
    return empty;
  }
  const pending = pdfDoc
    .getPage(pageNumber)
    .then((targetPage) => targetPage.getViewport({ scale: 1 }))
    .catch(() => null);
  cache.set(pageNumber, pending);
  return pending;
}

async function computeDestTopRatio(
  pdfDoc: PdfDestinationDocumentLike,
  pageNumber: number,
  destArray: readonly unknown[] | null,
  cache: Map<number, Promise<PdfViewport1xLike | null>>,
  fallbackViewport?: PdfViewport1xLike,
): Promise<number | null> {
  if (!destArray || destArray.length < 2) return null;

  const vp =
    (await getCachedTargetViewport(pdfDoc, pageNumber, cache)) ??
    fallbackViewport ??
    null;
  if (!vp || !Number.isFinite(vp.height) || vp.height <= 0) return null;

  const zoomName = getDestinationZoomName(destArray);

  if (zoomName === "FitR") {
    const left = finiteNumberOrNull(destArray[2]);
    const bottom = finiteNumberOrNull(destArray[3]);
    const right = finiteNumberOrNull(destArray[4]);
    const top = finiteNumberOrNull(destArray[5]);
    if (left === null || bottom === null || right === null || top === null) {
      return null;
    }
    const box = convertRectToViewportBox([left, bottom, right, top], vp);
    if (!box) return null;
    return Math.min(1, Math.max(0, box.top / vp.height));
  }

  let left: number | null = null;
  let top: number | null = null;
  if (zoomName === "XYZ") {
    left = finiteNumberOrNull(destArray[2]);
    top = finiteNumberOrNull(destArray[3]);
  } else if (zoomName === "FitH" || zoomName === "FitBH") {
    top = finiteNumberOrNull(destArray[2]);
  } else if (zoomName === "FitV" || zoomName === "FitBV") {
    left = finiteNumberOrNull(destArray[2]);
  } else {
    return null;
  }

  const quarterTurn = isQuarterTurnViewport(vp);
  let pdfX: number;
  let pdfY: number;
  if (quarterTurn) {
    if (left === null) return null;
    pdfX = left;
    pdfY = top ?? 0;
  } else {
    if (top === null) return null;
    pdfX = left ?? 0;
    pdfY = top;
  }

  let vy: number;
  if (typeof vp.convertToViewportPoint === "function") {
    const pt = vp.convertToViewportPoint(pdfX, pdfY);
    vy = Number(pt[1]);
  } else if (typeof vp.convertToViewportRectangle === "function") {
    const rect = vp.convertToViewportRectangle([pdfX, pdfY, pdfX, pdfY]);
    vy = Number(rect[1]);
  } else {
    vy = vp.height - pdfY;
  }

  if (!Number.isFinite(vy)) return null;
  return Math.min(1, Math.max(0, vy / vp.height));
}
