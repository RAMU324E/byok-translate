import type { TranslationMode } from "../shared/types";

export interface PdfConfig {
  interceptLinks: boolean;
  mode: TranslationMode;
  theme: string;
}

export interface PdfBoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfBlockAnchor {
  anchorKey: string;
  textHash: string;
}

export interface PdfParagraph {
  text: string;
  bbox: PdfBoundingBox;
  fontSize: number;
  lineCount: number;
}

export interface PositionedPdfParagraph extends PdfParagraph {
  id: string;
  anchorKey?: string;
  textHash?: string;
  pageNumber: number;
  viewportWidth: number;
  viewportHeight: number;
}

export interface PdfTranslationState {
  text?: string;
  error?: string;
  loading: boolean;
}

export interface PdfExportReport {
  totalPages: number;
  embeddedPages: number;
  failedPages: number[];
  translatedBlocks: number;
  skippedGlyphBlocks: number;
  overflowBlocks: number;
}

export interface PdfOutlineNode {
  title: string;
  pageNumber: number | null;
  topRatio: number | null;
  externalUrl: string | null;
  bold: boolean;
  italic: boolean;
  children: PdfOutlineNode[];
}

export interface PdfInternalLinkAnnotation {
  id: string;
  left: number;
  top: number;
  width: number;
  height: number;
  targetPage: number | null;
  topRatio: number | null;
  dest: unknown;
  externalUrl: string | null;
}
