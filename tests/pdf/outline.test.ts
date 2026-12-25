import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { describe, expect, it, vi } from "vitest";

import {
  extractPdfPageLinks,
  loadPdfOutline,
  normalizeSafePdfExternalUrl,
  type PdfDestinationDocumentLike,
  type PdfOutlineDocumentLike,
  type PdfRefLike,
  type PdfViewport1xLike,
  resolvePdfDestination,
} from "../../src/pdf/outline";

describe("PDF outline, destinations, and internal link annotations", () => {
  it("stays structurally compatible with PDF.js PDFDocumentProxy and PDFPageProxy types", () => {
    const assertDocCompat = (doc: PDFDocumentProxy): PdfOutlineDocumentLike =>
      doc;
    const assertPageCompat = (page: PDFPageProxy) =>
      page.getViewport({ scale: 1 });
    expect(typeof assertDocCompat).toBe("function");
    expect(typeof assertPageCompat).toBe("function");
  });

  it("resolves named string destinations, RefProxy objects, and 0-based numeric indices without ever calling getDestinations()", async () => {
    const getDestinationsSpy = vi.fn(() => {
      throw new Error("getDestinations() must never be called");
    });

    const doc: PdfDestinationDocumentLike & {
      getDestinations: () => Promise<Map<string, unknown[]>>;
    } = {
      numPages: 12,
      getDestinations: getDestinationsSpy,
      getDestination: vi.fn(async (name: string) => {
        if (name === "sec.intro") {
          return [{ num: 42, gen: 0 }, { name: "XYZ" }, 72, 600, null];
        }
        if (name === "appendix.a") {
          return [9, { name: "FitH" }, 750];
        }
        return null;
      }),
      getPageIndex: vi.fn(async (ref: PdfRefLike) => {
        if (ref.num === 42 && ref.gen === 0) return 2; // 0-based -> page 3
        throw new Error("Unknown ref");
      }),
    };

    await expect(resolvePdfDestination(doc, "sec.intro")).resolves.toEqual({
      pageNumber: 3,
      destArray: [{ num: 42, gen: 0 }, { name: "XYZ" }, 72, 600, null],
    });
    await expect(resolvePdfDestination(doc, "appendix.a")).resolves.toEqual({
      pageNumber: 10,
      destArray: [9, { name: "FitH" }, 750],
    });
    await expect(
      resolvePdfDestination(doc, [0, { name: "XYZ" }, 0, 792, 0]),
    ).resolves.toEqual({
      pageNumber: 1,
      destArray: [0, { name: "XYZ" }, 0, 792, 0],
    });
    await expect(
      resolvePdfDestination(doc, [{ num: 42, gen: 0 }, { name: "Fit" }]),
    ).resolves.toEqual({
      pageNumber: 3,
      destArray: [{ num: 42, gen: 0 }, { name: "Fit" }],
    });

    expect(getDestinationsSpy).not.toHaveBeenCalled();
  });

  it("tolerates corrupt, out-of-range, or throwing destinations by returning null without throwing", async () => {
    const doc: PdfDestinationDocumentLike = {
      numPages: 5,
      getDestination: async (id: string) => {
        if (id === "throws") throw new Error("Corrupt NameTree");
        if (id === "oob") return [99, { name: "Fit" }];
        return null;
      },
      getPageIndex: async (ref: PdfRefLike) => {
        if (ref.num === 999) throw new Error("Missing XRef entry");
        return -2;
      },
    };

    await expect(resolvePdfDestination(doc, "throws")).resolves.toBeNull();
    await expect(resolvePdfDestination(doc, "oob")).resolves.toBeNull();
    await expect(resolvePdfDestination(doc, "missing")).resolves.toBeNull();
    await expect(
      resolvePdfDestination(doc, [{ num: 999, gen: 0 }, { name: "Fit" }]),
    ).resolves.toBeNull();
    await expect(
      resolvePdfDestination(doc, [{ num: 1, gen: 0 }, { name: "Fit" }]),
    ).resolves.toBeNull();
    await expect(
      resolvePdfDestination(doc, [-1, { name: "Fit" }]),
    ).resolves.toBeNull();
    await expect(
      resolvePdfDestination(doc, [5, { name: "Fit" }]),
    ).resolves.toBeNull();
    await expect(resolvePdfDestination(doc, [])).resolves.toBeNull();
    await expect(resolvePdfDestination(doc, null)).resolves.toBeNull();
  });

  it("loads recursive PDF outline nodes, computes topRatio, enforces maxDepth, and rejects unsafe or schemeless URLs", async () => {
    expect(normalizeSafePdfExternalUrl("https:foo/bar")).toBeNull();
    expect(normalizeSafePdfExternalUrl("http:relative/path")).toBeNull();
    expect(normalizeSafePdfExternalUrl("https://example.com")).toBe(
      "https://example.com/",
    );

    const doc: PdfOutlineDocumentLike = {
      numPages: 8,
      getDestination: async (id: string) =>
        id === "sec.2" ? [3, { name: "XYZ" }, 72, 600, null] : null,
      getPageIndex: async (ref: PdfRefLike) => ref.num,
      getPage: async () => ({
        getViewport: () => ({
          width: 600,
          height: 800,
          convertToViewportPoint: (x: number, y: number) => [x, 800 - y],
        }),
      }),
      getOutline: async () => [
        {
          title: "1   Introduction\n",
          bold: true,
          italic: false,
          dest: [{ num: 0, gen: 0 }, { name: "XYZ" }, 60, 720, null],
          url: null,
          items: [
            {
              title: "1.1 Background",
              bold: false,
              italic: true,
              dest: "sec.2",
              url: null,
              items: [
                {
                  title: "Too deep beyond maxDepth=2",
                  bold: false,
                  italic: false,
                  dest: [4, { name: "Fit" }],
                  url: null,
                  items: [],
                },
              ],
            },
          ],
        },
        {
          title: "Code Repository",
          bold: false,
          italic: false,
          dest: null,
          url: "https://github.com/example/paper",
          items: [],
        },
        {
          title: "Malicious Bookmark",
          bold: false,
          italic: false,
          dest: null,
          url: "javascript:alert(document.cookie)",
          unsafeUrl: "javascript:alert(document.cookie)",
          items: [
            {
              title: "Local File Bookmark",
              dest: null,
              url: "file:///C:/Windows/win.ini",
              items: [],
            },
            {
              title: "Data URI Bookmark",
              dest: null,
              url: "data:text/html,<script>alert(1)</script>",
              items: [],
            },
            {
              title: "Schemeless HTTPS Bookmark",
              dest: null,
              url: "https:foo/bar",
              items: [],
            },
          ],
        },
      ],
    };

    const tree = await loadPdfOutline(doc, 2);
    expect(tree).toHaveLength(3);
    expect(tree[0]).toEqual({
      title: "1 Introduction",
      pageNumber: 1,
      topRatio: 0.1, // (800 - 720) / 800
      externalUrl: null,
      bold: true,
      italic: false,
      children: [
        {
          title: "1.1 Background",
          pageNumber: 4,
          topRatio: 0.25, // (800 - 600) / 800
          externalUrl: null,
          bold: false,
          italic: true,
          children: [], // truncated by maxDepth = 2
        },
      ],
    });
    expect(tree[1]).toMatchObject({
      title: "Code Repository",
      pageNumber: null,
      externalUrl: "https://github.com/example/paper",
    });
    expect(tree[2]).toMatchObject({
      title: "Malicious Bookmark",
      pageNumber: null,
      externalUrl: null,
    });
    expect(tree[2]?.children.map((c) => c.externalUrl)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("computes accurate topRatio across 90°, 180°, and 270° rotated viewports for XYZ, FitH, FitV, and FitR destinations", async () => {
    // Source 600x800 PDF rotated by 90°, 180°, and 270°
    const viewportsByPage: Record<number, PdfViewport1xLike> = {
      // Page 1: 90° clockwise -> 800x600, (x, y) -> [y, x]
      1: {
        width: 800,
        height: 600,
        convertToViewportPoint: (x: number, y: number) => [y, x],
      },
      // Page 2: 180° -> 600x800, (x, y) -> [600 - x, y]
      2: {
        width: 600,
        height: 800,
        convertToViewportPoint: (x: number, y: number) => [600 - x, y],
      },
      // Page 3: 270° clockwise -> 800x600, (x, y) -> [800 - y, 600 - x]
      3: {
        width: 800,
        height: 600,
        convertToViewportPoint: (x: number, y: number) => [800 - y, 600 - x],
      },
    };

    const doc: PdfOutlineDocumentLike = {
      numPages: 3,
      getPage: async (pageNumber: number) => ({
        getViewport: () => viewportsByPage[pageNumber]!,
      }),
      getOutline: async () => [
        {
          // 90° FitH has left=null -> vertical viewport offset is unspecified -> null
          title: "90deg FitH without left",
          dest: [0, { name: "FitH" }, 500],
        },
        {
          // 90° XYZ with left=150 -> vy = 150 -> 150 / 600 = 0.25
          title: "90deg XYZ",
          dest: [0, { name: "XYZ" }, 150, 500, null],
        },
        {
          // 90° FitV with left=300 -> vy = 300 -> 300 / 600 = 0.5
          title: "90deg FitV",
          dest: [0, { name: "FitV" }, 300],
        },
        {
          // 180° FitH with top=200 -> vy = 200 -> 200 / 800 = 0.25
          title: "180deg FitH",
          dest: [1, { name: "FitH" }, 200],
        },
        {
          // 270° FitR [left=100, bottom=200, right=450, top=700]:
          // (100, 200) -> [600, 500], (450, 700) -> [100, 150] -> box.top = 150 -> 150 / 600 = 0.25
          title: "270deg FitR",
          dest: [2, { name: "FitR" }, 100, 200, 450, 700],
        },
      ],
    };

    const nodes = await loadPdfOutline(doc);
    expect(nodes.map((n) => ({ title: n.title, topRatio: n.topRatio }))).toEqual([
      { title: "90deg FitH without left", topRatio: null },
      { title: "90deg XYZ", topRatio: 0.25 },
      { title: "90deg FitV", topRatio: 0.5 },
      { title: "180deg FitH", topRatio: 0.25 },
      { title: "270deg FitR", topRatio: 0.25 },
    ]);
  });

  it("extracts and normalizes 1x page link annotations while filtering non-links, zero-area rects, and unsafe URLs", async () => {
    const doc: PdfDestinationDocumentLike = {
      numPages: 10,
      getDestination: async (id: string) =>
        id === "cite.12" ? [8, { name: "FitH" }, 400] : null,
      getPageIndex: async (ref: PdfRefLike) => ref.num,
    };

    const viewport1x = {
      width: 600,
      height: 800,
      convertToViewportRectangle: ([x1, y1, x2, y2]: readonly number[]) => [
        x1!,
        800 - y1!,
        x2!,
        800 - y2!,
      ],
    };

    const page = {
      pageNumber: 1,
      getAnnotations: vi.fn(async () => [
        {
          id: "annot-cite",
          subtype: "Link",
          // PDF coordinates: y1=680 -> vy1=120, y2=694 -> vy2=106 (inverted vertically)
          rect: [210, 680, 234, 694],
          dest: "cite.12",
          url: null,
        },
        {
          id: "annot-url",
          subtype: "Link",
          rect: [120, 100, 260, 114],
          dest: null,
          url: "https://arxiv.org/abs/1706.03762",
        },
        {
          id: "annot-zero-area",
          subtype: "Link",
          rect: [100, 200, 100, 215],
          dest: [2, { name: "Fit" }],
          url: null,
        },
        {
          id: "annot-js",
          subtype: "Link",
          rect: [50, 300, 120, 315],
          dest: null,
          url: "javascript:void(0)",
        },
        {
          id: "annot-schemeless",
          subtype: "Link",
          rect: [50, 330, 120, 345],
          dest: null,
          url: "https:foo/bar",
        },
        {
          // Completely outside cropped viewport (y=830..850 -> vy=-30..-50)
          id: "annot-cropped-out",
          subtype: "Link",
          rect: [80, 830, 160, 850],
          dest: [2, { name: "Fit" }],
          url: null,
        },
        {
          // Partially crossing left CropBox boundary (x=-15..45 -> clamped left=0, width=45)
          id: "annot-partially-cropped",
          subtype: "Link",
          rect: [-15, 500, 45, 516],
          dest: [1, { name: "Fit" }],
          url: null,
        },
        {
          id: "annot-highlight",
          subtype: "Highlight",
          rect: [50, 400, 200, 415],
          dest: [1, { name: "Fit" }],
          url: null,
        },
      ]),
    };

    const links = await extractPdfPageLinks(doc, page, viewport1x);
    expect(page.getAnnotations).toHaveBeenCalledWith({ intent: "display" });
    expect(links).toEqual([
      {
        id: "annot-cite",
        left: 210,
        top: 106,
        width: 24,
        height: 14,
        targetPage: 9,
        topRatio: 0.5, // (800 - 400) / 800
        dest: "cite.12",
        externalUrl: null,
      },
      {
        id: "annot-url",
        left: 120,
        top: 686,
        width: 140,
        height: 14,
        targetPage: null,
        topRatio: null,
        dest: null,
        externalUrl: "https://arxiv.org/abs/1706.03762",
      },
      {
        id: "annot-partially-cropped",
        left: 0,
        top: 284,
        width: 45,
        height: 16,
        targetPage: 2,
        topRatio: null,
        dest: [1, { name: "Fit" }],
        externalUrl: null,
      },
    ]);

    // Also verify PDF.js v5 PageViewport compatibility when only convertToViewportPoint is present
    const linksViaPoint = await extractPdfPageLinks(doc, page, {
      width: 600,
      height: 800,
      convertToViewportPoint: (x: number, y: number) => [x, 800 - y],
    });
    expect(linksViaPoint).toEqual(links);
  });
});
