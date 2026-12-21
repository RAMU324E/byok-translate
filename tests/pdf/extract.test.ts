import { describe, expect, it } from "vitest";

import { extractPdfParagraphs } from "../../src/pdf/extract";

interface FixtureItem {
  str: string;
  dir: string;
  transform: number[];
  width: number;
  height: number;
  fontName: string;
  hasEOL: boolean;
}

const viewport = {
  width: 600,
  height: 800,
  scale: 1,
  convertToViewportPoint: (x: number, y: number) => [x, 800 - y],
};

function item(
  str: string,
  x: number,
  baseline: number,
  width: number,
  options: { size?: number; hasEOL?: boolean } = {},
): FixtureItem {
  const size = options.size ?? 12;
  return {
    str,
    dir: "ltr",
    transform: [size, 0, 0, size, x, baseline],
    width,
    height: size,
    fontName: "body",
    hasEOL: options.hasEOL ?? true,
  };
}

function content(items: FixtureItem[]) {
  return { items, styles: {}, lang: "en" };
}

describe("extractPdfParagraphs", () => {
  it("groups wrapped lines and splits a paragraph at a large vertical gap", () => {
    const paragraphs = extractPdfParagraphs(
      content([
        item("This is a", 50, 700, 150),
        item("wrapped line.", 50, 684, 150),
        item("A new paragraph.", 50, 650, 170),
      ]),
      viewport,
    );

    expect(paragraphs.map(({ text }) => text)).toEqual([
      "This is a wrapped line.",
      "A new paragraph.",
    ]);
    expect(paragraphs[0]).toMatchObject({
      bbox: { x: 50, y: 88, width: 150, height: 28 },
      fontSize: 12,
      lineCount: 2,
    });
  });

  it("uses a line-ending sentence and extra leading as a paragraph break", () => {
    const paragraphs = extractPdfParagraphs(
      content([
        item("First sentence.", 50, 700, 150),
        item("Second paragraph.", 70, 683, 170),
      ]),
      viewport,
    );

    expect(paragraphs.map(({ text }) => text)).toEqual([
      "First sentence.",
      "Second paragraph.",
    ]);
  });

  it("orders a two-column page by column instead of alternating rows", () => {
    const paragraphs = extractPdfParagraphs(
      content([
        item("Article title", 50, 760, 500, { size: 18 }),
        item("Left line one", 50, 700, 200),
        item("Right line one", 340, 700, 210),
        item("left line two.", 50, 684, 200),
        item("right line two.", 340, 684, 210),
      ]),
      viewport,
    );

    expect(paragraphs.map(({ text }) => text)).toEqual([
      "Article title",
      "Left line one left line two.",
      "Right line one right line two.",
    ]);
  });

  it("joins split words and ignores marked-content records", () => {
    const paragraphs = extractPdfParagraphs(
      {
        ...content([
          item("inter-", 50, 700, 70),
          item("national", 50, 684, 90),
        ]),
        items: [
          { type: "beginMarkedContent", id: "tag" },
          ...content([
            item("inter-", 50, 700, 70),
            item("national", 50, 684, 90),
          ]).items,
        ],
      },
      viewport,
    );

    expect(paragraphs).toHaveLength(1);
    expect(paragraphs[0]?.text).toBe("international");
  });

  it("ignores an outdented line number/bullet when estimating columnX and stays stable across zoom scales", () => {
    const items = [
      item("1.", 20, 740, 10),
      item("First body line without period", 60, 704, 240),
      item("second body line continues here", 60, 688, 240),
      item("third body line ends cleanly.", 60, 672, 220),
    ];
    const at1x = extractPdfParagraphs(content(items), viewport);
    const bodyParagraph = at1x.find((p) => p.text.includes("First body line"));
    expect(bodyParagraph?.text).toBe(
      "First body line without period second body line continues here third body line ends cleanly.",
    );

    const viewport2x = {
      width: 1200,
      height: 1600,
      scale: 2,
      convertToViewportPoint: (x: number, y: number) => [x * 2, (800 - y) * 2],
    };
    const at2x = extractPdfParagraphs(content(items), viewport2x);
    expect(at2x.map((p) => p.text)).toEqual(at1x.map((p) => p.text));
  });

  it("filters standalone page numbers, bare domains, and unambiguous footnote markers while preserving numeric superscripts like units", () => {
    const paragraphs = extractPdfParagraphs(
      content([
        item("First line of body paragraph mentioning updates.", 72, 600, 220, {
          size: 11,
          hasEOL: false,
        }),
        // Tiny 6.5pt superscript "1" right after sentence punctuation -> footnote reference
        item("1", 293, 604, 3, { size: 6.5, hasEOL: false }),
        item("which continues smoothly on the next line.", 72, 585, 320, { size: 11 }),
        // Scientific unit exponent and isotope prefix MUST be preserved
        item("The area is 12 m", 72, 520, 92, { size: 12, hasEOL: false }),
        item("2", 164, 525, 4, { size: 7, hasEOL: false }),
        item("per person.", 170, 520, 62, { size: 12 }),
        item("14", 72, 475, 7, { size: 7, hasEOL: false }),
        item("C dating measures sample age.", 79, 470, 170, { size: 12 }),
        item("anthropic.com", 72, 100, 80, { size: 10 }),
        item("2", 504, 50, 6, { size: 9 }),
      ]),
      viewport,
    );

    expect(paragraphs).toHaveLength(3);
    expect(paragraphs[0]?.text).toBe(
      "First line of body paragraph mentioning updates. which continues smoothly on the next line.",
    );
    expect(paragraphs[1]?.text).toBe("The area is 12 m2 per person.");
    expect(paragraphs[2]?.text).toBe("14C dating measures sample age.");
  });

  it("keeps table-of-contents entries separated from right-aligned page numbers", () => {
    const paragraphs = extractPdfParagraphs(
      content([
        item("Executive summary", 72, 700, 105, { size: 11, hasEOL: false }),
        item("2", 534, 700, 6, { size: 11 }),
        item("1 Introduction", 72, 683, 75, { size: 11, hasEOL: false }),
        item("11", 531, 683, 9, { size: 11 }),
        item("1.1 Training data and process", 90, 666, 146, { size: 11, hasEOL: false }),
        item("11", 531, 666, 9, { size: 11 }),
      ]),
      viewport,
    );

    expect(paragraphs.map((p) => p.text)).toEqual([
      "Executive summary",
      "1 Introduction",
      "1.1 Training data and process",
    ]);
  });
});
