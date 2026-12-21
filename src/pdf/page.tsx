import { TextLayer, type PDFDocumentProxy, type RenderTask } from "pdfjs-dist";
import type { TextContent } from "pdfjs-dist/types/src/display/api";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";

import type { TranslationMode } from "../shared/types";
import { extractPdfPageBlocks } from "./extract";
import { pdfT } from "./i18n";
import {
  computeParagraphBounds,
  fitTranslationTypography,
  type ParagraphLayoutBox,
} from "./layout";
import type {
  PdfBoundingBox,
  PdfTranslationState,
  PositionedPdfParagraph,
} from "./types";

interface PdfPageViewProps {
  document: PDFDocumentProxy;
  documentId: number;
  pageNumber: number;
  zoom: number;
  fontScale: number;
  fontFamily?: string;
  eager: boolean;
  mode: TranslationMode;
  theme: string;
  translations: ReadonlyMap<string, PdfTranslationState>;
  onReady: (
    pageNumber: number,
    paragraphs: PositionedPdfParagraph[],
    obstacles: PdfBoundingBox[],
  ) => void;
  onVisible: (pageNumber: number) => void;
}

interface PageSize {
  width: number;
  height: number;
}

interface TranslationOverlayBoxProps {
  paragraph: PositionedPdfParagraph;
  layout: ParagraphLayoutBox;
  translation: PdfTranslationState | undefined;
  pageNumber: number;
  zoom: number;
  fontScale: number;
  safeTheme: string;
  hovered: boolean;
  onHoverChange: (id: string | null) => void;
}

function TranslationOverlayBox({
  paragraph,
  layout,
  translation,
  pageNumber,
  zoom,
  fontScale,
  safeTheme,
  hovered,
  onHoverChange,
}: TranslationOverlayBoxProps): preact.JSX.Element | null {
  const boxRef = useRef<HTMLDivElement>(null);
  const [domClipped, setDomClipped] = useState(false);

  const displayText =
    translation?.text ??
    (translation?.error ? pdfT("pageFailed", { page: pageNumber }) : "");
  const isLoading = Boolean(translation?.loading && !displayText);
  const isError = Boolean(translation?.error && !translation?.text);
  const isHeading =
    paragraph.fontSize >= 13.5 * Math.max(0.5, zoom) && paragraph.lineCount <= 3;
  const isProse = !isHeading && paragraph.lineCount >= 2;

  const fitted = useMemo(
    () =>
      fitTranslationTypography(
        displayText || paragraph.text,
        paragraph.fontSize,
        layout.maskWidth,
        layout.maxHeight,
        fontScale,
      ),
    [
      displayText,
      fontScale,
      layout.maskWidth,
      layout.maxHeight,
      paragraph.fontSize,
      paragraph.text,
    ],
  );

  // Fine-tune font size against actual browser line wrapping so dense paragraphs never overflow.
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el || !displayText) {
      setDomClipped(false);
      return;
    }
    const maxH = layout.maxHeight;
    let fontSize = fitted.fontSize;
    let lineHeight = fitted.lineHeight;
    const minFontSize = Math.max(7.2, Math.min(fontSize, paragraph.fontSize * 0.58));

    el.style.setProperty("--pdf-fit-font-size", `${fontSize}px`);
    el.style.setProperty("--pdf-fit-line-height", String(lineHeight));

    for (let step = 0; step < 3; step += 1) {
      if (el.scrollHeight <= maxH + 1) break;
      const ratio = Math.sqrt(maxH / Math.max(1, el.scrollHeight));
      const nextFont = Math.max(minFontSize, fontSize * Math.min(0.94, Math.max(0.76, ratio)));
      if (Math.abs(nextFont - fontSize) < 0.15) break;
      fontSize = nextFont;
      lineHeight = Math.max(1.14, lineHeight - 0.04);
      el.style.setProperty("--pdf-fit-font-size", `${fontSize}px`);
      el.style.setProperty("--pdf-fit-line-height", String(lineHeight));
    }

    setDomClipped(el.scrollHeight > maxH + 1.5);
  }, [displayText, fitted.fontSize, fitted.lineHeight, layout.maxHeight, paragraph.fontSize]);

  if (!displayText && !isLoading) return null;

  const isClipped = domClipped || fitted.clipped;
  const usesInnerSpan = safeTheme === "marker" || safeTheme === "highlight";

  return (
    <div
      ref={boxRef}
      class={`pdf-translation${isHeading ? " pdf-translation-heading" : ""}${isProse ? " pdf-translation-prose" : ""}${isLoading ? " pdf-translation-loading" : ""}${isError ? " pdf-translation-error" : ""}${isClipped ? " pdf-translation-clipped" : ""}`}
      data-paragraph-id={paragraph.id}
      data-hovered={hovered ? "true" : undefined}
      data-clipped={isClipped ? "true" : undefined}
      style={{
        left: `${layout.maskLeft}px`,
        top: `${layout.maskTop}px`,
        width: `${layout.maskWidth}px`,
        minHeight: `${layout.maskHeight}px`,
        maxHeight: hovered && isClipped ? undefined : `${layout.maxHeight}px`,
        "--pdf-fit-font-size": `${fitted.fontSize}px`,
        "--pdf-fit-line-height": String(fitted.lineHeight),
      }}
      title={translation?.error}
      onMouseEnter={() => onHoverChange(paragraph.id)}
      onMouseLeave={() => onHoverChange(null)}
    >
      <span
        class={`pdf-translation-content imt-target imt-theme-${safeTheme}${isLoading ? " imt-loading" : ""}${isError ? " imt-error" : ""}`}
      >
        {usesInnerSpan ? (
          <span class="imt-target-inner" data-imt="inner">
            {displayText}
          </span>
        ) : (
          displayText
        )}
      </span>
    </div>
  );
}

export function PdfPageView({
  document,
  documentId,
  pageNumber,
  zoom,
  fontScale,
  fontFamily,
  eager,
  mode,
  theme,
  translations,
  onReady,
  onVisible,
}: PdfPageViewProps): preact.JSX.Element {
  const shellRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mirrorCanvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const canvasRenderedRef = useRef(false);
  const nearViewportRef = useRef(false);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const textContentCacheRef = useRef<{
    documentId: number;
    content: TextContent;
  }>();
  const [visible, setVisible] = useState(false);
  const [nearViewport, setNearViewport] = useState(false);
  const [size, setSize] = useState<PageSize>({
    width: 612 * zoom,
    height: 792 * zoom,
  });
  const [paragraphs, setParagraphs] = useState<PositionedPdfParagraph[]>([]);
  const [obstacles, setObstacles] = useState<PdfBoundingBox[]>([]);
  const [extracted, setExtracted] = useState(false);
  const [error, setError] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const releaseMirrorCanvas = useCallback(() => {
    const mirror = mirrorCanvasRef.current;
    if (!mirror) return;
    if (mirror.width !== 0 || mirror.height !== 0) {
      mirror.width = 0;
      mirror.height = 0;
    }
  }, []);

  const syncMirrorCanvas = useCallback(() => {
    const source = canvasRef.current;
    const mirror = mirrorCanvasRef.current;
    if (!source || !mirror || !canvasRenderedRef.current || !nearViewportRef.current) {
      return;
    }
    if (source.width === 0 || source.height === 0) return;
    if (mirror.width !== source.width) mirror.width = source.width;
    if (mirror.height !== source.height) mirror.height = source.height;
    mirror.style.width = source.style.width;
    mirror.style.height = source.style.height;
    const ctx = mirror.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, mirror.width, mirror.height);
    ctx.drawImage(source, 0, 0);
  }, []);

  useEffect(() => {
    setExtracted(false);
    setParagraphs([]);
    setObstacles([]);
    setHoveredId(null);
    canvasRenderedRef.current = false;
    textContentCacheRef.current = undefined;
    releaseMirrorCanvas();
  }, [document, documentId, releaseMirrorCanvas]);

  // Preload observer (with 200px margin): triggers extraction/rendering and recycles offscreen mirror buffers.
  useEffect(() => {
    const element = shellRef.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      nearViewportRef.current = true;
      setVisible(true);
      setNearViewport(true);
      onVisible(pageNumber);
      return;
    }

    const preloadObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        const nextNear = entry.isIntersecting;
        nearViewportRef.current = nextNear;
        setNearViewport(nextNear);
        if (nextNear) {
          setVisible(true);
        } else {
          releaseMirrorCanvas();
        }
      },
      { rootMargin: "200px 0px", threshold: 0.01 },
    );

    // Current-page tracker uses strict viewport bounds (no preload margin) so toolbar page stays accurate.
    const activeObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry?.isIntersecting) return;
        onVisible(pageNumber);
      },
      { rootMargin: "-10% 0px -55% 0px", threshold: 0 },
    );

    preloadObserver.observe(element);
    activeObserver.observe(element);
    return () => {
      preloadObserver.disconnect();
      activeObserver.disconnect();
    };
  }, [onVisible, pageNumber, releaseMirrorCanvas]);

  // Lightweight text extraction runs for visible pages or when eager (Translate All / Export),
  // without allocating full-DPR offscreen canvases.
  useEffect(() => {
    if (!visible && !eager) return;
    let active = true;

    void (async () => {
      try {
        setError(false);
        const page = await document.getPage(pageNumber);
        if (!active) return;
        const viewport = page.getViewport({ scale: zoom });
        setSize({ width: viewport.width, height: viewport.height });

        let textContent =
          textContentCacheRef.current?.documentId === documentId
            ? textContentCacheRef.current.content
            : undefined;
        if (!textContent) {
          textContent = await page.getTextContent();
          if (!active) return;
          textContentCacheRef.current = { documentId, content: textContent };
        }

        const extractedBlocks = extractPdfPageBlocks(textContent, viewport);
        const nextParagraphs = extractedBlocks.paragraphs.map(
          (paragraph, index): PositionedPdfParagraph => ({
            ...paragraph,
            id: `pdf-${documentId}-${pageNumber}-${index + 1}`,
            pageNumber,
            viewportWidth: viewport.width,
            viewportHeight: viewport.height,
          }),
        );
        setParagraphs(nextParagraphs);
        setObstacles(extractedBlocks.obstacles);
        setExtracted(true);
        onReady(pageNumber, nextParagraphs, extractedBlocks.obstacles);
      } catch (cause) {
        if (active && !isCancellation(cause)) setError(true);
      }
    })();

    return () => {
      active = false;
    };
  }, [document, documentId, eager, onReady, pageNumber, visible, zoom]);

  // Heavy canvas & TextLayer painting only runs for pages that actually entered the viewport.
  useEffect(() => {
    if (!visible) return;
    let active = true;
    let renderTask: RenderTask | undefined;
    let textLayer: TextLayer | undefined;
    canvasRenderedRef.current = false;

    void (async () => {
      try {
        const page = await document.getPage(pageNumber);
        if (!active) return;
        const viewport = page.getViewport({ scale: zoom });
        setSize({ width: viewport.width, height: viewport.height });

        const canvas = canvasRef.current;
        const textContainer = textLayerRef.current;
        if (!canvas || !textContainer) return;
        const outputScale = Math.max(1, globalThis.devicePixelRatio || 1);
        canvas.width = Math.floor(viewport.width * outputScale);
        canvas.height = Math.floor(viewport.height * outputScale);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        textContainer.replaceChildren();

        renderTask = page.render({
          canvas,
          viewport,
          transform:
            outputScale === 1
              ? undefined
              : [outputScale, 0, 0, outputScale, 0, 0],
        });
        let textContent =
          textContentCacheRef.current?.documentId === documentId
            ? textContentCacheRef.current.content
            : undefined;
        if (!textContent) {
          textContent = await page.getTextContent();
          if (!active) return;
          textContentCacheRef.current = { documentId, content: textContent };
        }
        textLayer = new TextLayer({
          textContentSource: textContent,
          container: textContainer,
          viewport,
        });
        await Promise.all([renderTask.promise, textLayer.render()]);
        if (!active) return;
        canvasRenderedRef.current = true;
        if (modeRef.current === "dual" && nearViewportRef.current) {
          syncMirrorCanvas();
        }
      } catch (cause) {
        if (active && !isCancellation(cause)) setError(true);
      }
    })();

    return () => {
      active = false;
      renderTask?.cancel();
      textLayer?.cancel();
    };
  }, [document, documentId, pageNumber, syncMirrorCanvas, visible, zoom]);

  // Sync or release mirror canvas whenever mode or near-viewport state changes.
  useEffect(() => {
    if (mode === "dual" && nearViewport) {
      syncMirrorCanvas();
    } else {
      releaseMirrorCanvas();
    }
  }, [mode, nearViewport, releaseMirrorCanvas, syncMirrorCanvas]);

  const layouts = useMemo(
    () => computeParagraphBounds(paragraphs, size.width, size.height, obstacles),
    [obstacles, paragraphs, size.height, size.width],
  );

  const handleSourceMouseMove = useCallback(
    (event: MouseEvent) => {
      const target = event.currentTarget as HTMLElement | null;
      if (!target || !paragraphs.length) return;
      const rect = target.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      let hit: string | null = null;
      for (let i = 0; i < layouts.length; i += 1) {
        const box = layouts[i]!;
        if (
          x >= box.maskLeft &&
          x <= box.maskLeft + box.maskWidth &&
          y >= box.maskTop &&
          y <= box.maskTop + box.maskHeight
        ) {
          hit = paragraphs[i]!.id;
          break;
        }
      }
      setHoveredId((prev) => (prev === hit ? prev : hit));
    },
    [layouts, paragraphs],
  );

  const safeTheme = theme.replace(/[^a-zA-Z0-9_-]/gu, "") || "none";

  const translationLayer = (
    <div
      class="pdf-translation-layer"
      style={
        fontFamily
          ? ({ "--pdf-font-family": fontFamily } as Record<string, string>)
          : undefined
      }
    >
      {paragraphs.map((paragraph, index) => (
        <TranslationOverlayBox
          key={paragraph.id}
          paragraph={paragraph}
          layout={layouts[index]!}
          translation={translations.get(paragraph.id)}
          pageNumber={pageNumber}
          zoom={zoom}
          fontScale={fontScale}
          safeTheme={safeTheme}
          hovered={hoveredId === paragraph.id}
          onHoverChange={setHoveredId}
        />
      ))}
    </div>
  );

  const statusOverlay = (
    <>
      {!extracted && !error && visible && (
        <p class="pdf-page-status">
          {pdfT("rendering", { page: pageNumber })}
        </p>
      )}
      {error && (
        <p class="pdf-page-status pdf-page-error">
          {pdfT("pageFailed", { page: pageNumber })}
        </p>
      )}
    </>
  );

  return (
    <section
      ref={shellRef}
      id={`pdf-page-${pageNumber}`}
      class={`pdf-page-shell${mode === "dual" ? " pdf-page-shell-dual" : ""}`}
      data-page-number={pageNumber}
      data-mode={mode}
      aria-label={`${pdfT("page")} ${pageNumber}`}
    >
      <div class={`pdf-page-spread${mode === "dual" ? " pdf-page-spread-dual" : ""}`}>
        <div
          class={`pdf-page${mode === "dual" ? " pdf-page-original" : " pdf-page-single-translated"}`}
          style={{
            width: `${size.width}px`,
            height: `${size.height}px`,
            "--total-scale-factor": String(zoom),
          }}
          onMouseMove={mode === "dual" ? handleSourceMouseMove : undefined}
          onMouseLeave={mode === "dual" ? () => setHoveredId(null) : undefined}
        >
          <canvas ref={canvasRef} />
          <div
            ref={textLayerRef}
            class={`textLayer${mode === "translation" ? " pdf-source-hidden" : ""}`}
          />
          {mode === "dual" ? (
            <div class="pdf-source-highlight-layer" aria-hidden="true">
              {paragraphs.map((paragraph, index) => {
                const layout = layouts[index]!;
                const isHovered = hoveredId === paragraph.id;
                return (
                  <div
                    key={paragraph.id}
                    class="pdf-source-box"
                    data-paragraph-id={paragraph.id}
                    data-hovered={isHovered ? "true" : undefined}
                    style={{
                      left: `${layout.maskLeft}px`,
                      top: `${layout.maskTop}px`,
                      width: `${layout.maskWidth}px`,
                      height: `${layout.maskHeight}px`,
                    }}
                  />
                );
              })}
            </div>
          ) : (
            translationLayer
          )}
          {statusOverlay}
        </div>

        {mode === "dual" && (
          <div
            class="pdf-page pdf-page-translated"
            style={{
              width: `${size.width}px`,
              height: `${size.height}px`,
              "--total-scale-factor": String(zoom),
            }}
          >
            <canvas ref={mirrorCanvasRef} />
            {translationLayer}
            {statusOverlay}
          </div>
        )}
      </div>
    </section>
  );
}

function isCancellation(value: unknown): boolean {
  return (
    value instanceof Error &&
    (value.name === "RenderingCancelledException" ||
      value.name === "AbortException")
  );
}
