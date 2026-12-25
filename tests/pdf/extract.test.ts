import { describe, expect, it } from "vitest";

import {
  buildPdfBlockAnchor,
  extractPdfPageBlocks,
  extractPdfParagraphs,
} from "../../src/pdf/extract";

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
  options: { size?: number; hasEOL?: boolean; fontName?: string } = {},
): FixtureItem {
  const size = options.size ?? 12;
  return {
    str,
    dir: "ltr",
    transform: [size, 0, 0, size, x, baseline],
    width,
    height: size,
    fontName: options.fontName ?? "body",
    hasEOL: options.hasEOL ?? true,
  };
}

function content(
  items: FixtureItem[],
  styles: Record<
    string,
    { ascent: number; descent: number; vertical: boolean; fontFamily: string }
  > = {},
) {
  return { items, styles, lang: "en" };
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
    const blocks = extractPdfPageBlocks(
      // Also verify backwards-compatibility when callers omit `styles`
      {
        items: [
          item("First line of body paragraph mentioning updates.", 72, 600, 220, {
            size: 11,
            hasEOL: false,
          }),
          // Tiny 6.5pt superscript "1" right after sentence punctuation -> footnote reference
          item("1", 293, 604, 3, { size: 6.5, hasEOL: false }),
          item("which continues smoothly on the next line.", 72, 585, 320, {
            size: 11,
          }),
          // Scientific unit exponent and isotope prefix MUST be preserved
          item("The area is 12 m", 72, 520, 92, { size: 12, hasEOL: false }),
          item("2", 164, 525, 4, { size: 7, hasEOL: false }),
          item("per person.", 170, 520, 62, { size: 12 }),
          item("14", 72, 475, 7, { size: 7, hasEOL: false }),
          item("C dating measures sample age.", 79, 470, 170, { size: 12 }),
          // Left-margin footnote marker "1" before footnote text
          item("1", 72, 134, 4, { size: 6.5, hasEOL: false }),
          item("Footnote explanation at page bottom.", 82, 130, 210, {
            size: 9.5,
          }),
          item("anthropic.com", 72, 100, 80, { size: 10 }),
          item("2", 504, 50, 6, { size: 9 }),
        ],
      },
      viewport,
    );

    expect(blocks.paragraphs.map((p) => p.text)).toEqual([
      "First line of body paragraph mentioning updates. which continues smoothly on the next line.",
      "The area is 12 m2 per person.",
      "14C dating measures sample age.",
      "Footnote explanation at page bottom.",
    ]);
    // Both dropped footnote markers (x=293 and x=72) plus domain and page number are retained in obstacles
    expect(blocks.obstacles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ x: 293 }),
        expect.objectContaining({ x: 72, width: 4 }),
        expect.objectContaining({ x: 72, width: 80 }),
        expect.objectContaining({ x: 504, width: 6 }),
      ]),
    );
  });

  it("keeps table-of-contents entries separated from right-aligned page numbers", () => {
    const paragraphs = extractPdfParagraphs(
      content([
        item("Executive summary", 72, 700, 105, { size: 11, hasEOL: false }),
        item("2", 534, 700, 6, { size: 11 }),
        item("1 Introduction", 72, 683, 75, { size: 11, hasEOL: false }),
        item("11", 531, 683, 9, { size: 11 }),
        item("1.1 Training data and process", 90, 666, 146, {
          size: 11,
          hasEOL: false,
        }),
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

  it("classifies standalone display math (math fonts/symbols and numbered equations) into obstacles without merging surrounding prose across formulas", () => {
    const blocks = extractPdfPageBlocks(
      content(
        [
          item("We minimize the regularized training objective", 60, 720, 260),
          // Unnumbered TeX math-font display equation
          item("L(θ) = ∑ α_i ∇ f(x_i)", 180, 692, 140, { fontName: "g_f_math" }),
          item("where θ denotes the trainable weights and", 60, 664, 240),
          // Numbered display equation using generic font + right-aligned (2.1)
          item("Attention(Q, K, V) = softmax(Q K^T) V", 150, 636, 210, {
            hasEOL: false,
          }),
          item("(2.1)", 510, 636, 26),
          item("which scales linearly after projection.", 60, 608, 230),
        ],
        {
          g_f_math: {
            ascent: 0.8,
            descent: -0.2,
            vertical: false,
            fontFamily: "CMMI10",
          },
        },
      ),
      viewport,
    );

    expect(blocks.paragraphs.map((p) => p.text)).toEqual([
      "We minimize the regularized training objective",
      "where θ denotes the trainable weights and",
      "which scales linearly after projection.",
    ]);
    expect(blocks.obstacles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ x: 180, width: 140 }),
        expect.objectContaining({ x: 150, width: 210 }),
        expect.objectContaining({ x: 510, width: 26 }),
      ]),
    );
  });

  it("protects right-column numbered equations and generic PDF.js serif display equations without swallowing nearby 'yields:' tails or section headings", () => {
    const blocks = extractPdfPageBlocks(
      content(
        [
          // Left column prose so two-column layout is active
          item("Left column prose introduces the derivation", 50, 720, 220),
          item("and continues across standard benchmarks.", 50, 704, 215),
          // Right column: wrapped prose tail ending in "yields:" 20pt above equation (1)
          item("Substituting our bound into the objective", 330, 724, 215),
          item("yields:", 330, 708, 38),
          // Right column numbered equation (1)
          item("z_t = W_h h_t + b_h", 370, 688, 105, {
            fontName: "g_d0_f1",
            hasEOL: false,
          }),
          item("(1)", 532, 688, 16, { fontName: "g_d0_f1" }),
          // Section heading 20pt below equation (1) in right column
          item("3. Methodology", 330, 668, 95),
          // Unnumbered standalone equation with real PDF.js runtime fontFamily: "serif"
          item("y_i = β_0 + β_1 x_i + ε_i", 365, 640, 130, {
            fontName: "g_d0_f1",
          }),
          item("We estimate parameters via maximum likelihood.", 330, 612, 220),
        ],
        {
          g_d0_f1: {
            ascent: 0.8,
            descent: -0.2,
            vertical: false,
            fontFamily: "serif",
          },
        },
      ),
      viewport,
    );

    expect(blocks.paragraphs.map((p) => p.text)).toEqual([
      "Left column prose introduces the derivation and continues across standard benchmarks.",
      "Substituting our bound into the objective yields:",
      "3. Methodology",
      "We estimate parameters via maximum likelihood.",
    ]);
    expect(blocks.obstacles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ x: 370, width: 105 }),
        expect.objectContaining({ x: 532, width: 16 }),
        expect.objectContaining({ x: 365, width: 130 }),
      ]),
    );
  });

  it("classifies Algorithm pseudocode body lines into obstacles while preserving Algorithm captions, prose references, and post-algorithm headings/lists", () => {
    const blocks = extractPdfPageBlocks(
      content([
        // Body prose starting with "Algorithm 1 summarizes..." MUST NOT trigger algorithm mode
        item("Algorithm 1 summarizes our method:", 60, 765, 220),
        item("1. First, we evaluate zero-shot transfer.", 60, 747, 230),
        // Genuine Algorithm 1 float
        item("Algorithm 1: Mini-batch AdamW Optimization", 60, 712, 260),
        item("Require: learning rate η, weight decay λ", 60, 692, 220),
        item("Ensure: converged parameters θ_T", 60, 676, 195),
        item("1: Initialize step t ← 0 and moments m_0, v_0", 60, 660, 250),
        item("while t < T do", 74, 644, 110, { fontName: "CMTT10" }),
        item("2: Compute stochastic gradient g_t", 74, 628, 200),
        item("return θ_T", 60, 612, 70, { fontName: "Courier" }),
        // Post-algorithm section heading and numbered prose list 18pt below \end{algorithm}
        item("3. Experiments", 60, 594, 105),
        item("1. We test on three reasoning benchmarks.", 60, 576, 240),
        item(
          "Algorithm 1 converges in O(1/√T) iterations under standard assumptions.",
          60,
          552,
          400,
        ),
      ]),
      viewport,
    );

    expect(blocks.paragraphs.map((p) => p.text)).toEqual([
      "Algorithm 1 summarizes our method:",
      "1. First, we evaluate zero-shot transfer.",
      "Algorithm 1: Mini-batch AdamW Optimization",
      "3. Experiments",
      "1. We test on three reasoning benchmarks.",
      "Algorithm 1 converges in O(1/√T) iterations under standard assumptions.",
    ]);
    expect(blocks.obstacles.length).toBe(6);
  });

  it("classifies 3-line Booktabs numeric data tables into obstacles while keeping Table captions translatable", () => {
    const blocks = extractPdfPageBlocks(
      content([
        item(
          "Table 1: Benchmark accuracy (%) across reasoning datasets.",
          60,
          730,
          340,
        ),
        // Header row (4 separated columns)
        item("Model", 60, 704, 42, { hasEOL: false }),
        item("Params", 180, 704, 45, { hasEOL: false }),
        item("MMLU", 300, 704, 38, { hasEOL: false }),
        item("GSM8K", 420, 704, 44),
        // Data row 1
        item("Baseline", 60, 686, 52, { hasEOL: false }),
        item("7B", 180, 686, 20, { hasEOL: false }),
        item("62.4%", 300, 686, 36, { hasEOL: false }),
        item("49.1%", 420, 686, 36),
        // Data row 2
        item("Ours", 60, 668, 32, { hasEOL: false }),
        item("7B", 180, 668, 20, { hasEOL: false }),
        item("78.4 ± 0.2", 300, 668, 58, { hasEOL: false }),
        item("71.9*", 420, 668, 36),
        // Body prose below table
        item(
          "Table 1 demonstrates consistent gains over the 7B baseline.",
          60,
          630,
          350,
        ),
      ]),
      viewport,
    );

    expect(blocks.paragraphs.map((p) => p.text)).toEqual([
      "Table 1: Benchmark accuracy (%) across reasoning datasets.",
      "Table 1 demonstrates consistent gains over the 7B baseline.",
    ]);
    expect(blocks.obstacles.length).toBe(12);
  });

  it("never swallows adjacent-column short prose lines next to a single-column table and never misclassifies 1-col or 2-col TOCs as data tables", () => {
    // 1. Two-column page: short prose lines on left at exact same y as 3-col data table on right
    const twoColBlocks = extractPdfPageBlocks(
      content([
        item("We evaluate across standard", 50, 720, 195),
        item("benchmarks.", 50, 704, 72),
        item("4.2 Ablation Study", 50, 686, 112),
        item("• Fast inference", 50, 668, 96),

        // Right-column 3-col data table at y = 704, 686, 668
        item("Model", 340, 704, 36, { hasEOL: false }),
        item("MMLU", 420, 704, 36, { hasEOL: false }),
        item("GSM8K", 500, 704, 40),
        item("Base", 340, 686, 30, { hasEOL: false }),
        item("61.2%", 420, 686, 34, { hasEOL: false }),
        item("48.5%", 500, 686, 34),
        item("Ours", 340, 668, 30, { hasEOL: false }),
        item("78.4%", 420, 668, 34, { hasEOL: false }),
        item("71.9%", 500, 668, 34),
      ]),
      viewport,
    );

    expect(twoColBlocks.paragraphs.map((p) => p.text)).toEqual([
      "We evaluate across standard benchmarks.",
      "4.2 Ablation Study",
      "• Fast inference",
    ]);
    expect(twoColBlocks.obstacles).toHaveLength(9);

    // 2. Non-dotted 3-segment 1-column TOC (`1 | Introduction | 11`)
    const oneColToc = extractPdfPageBlocks(
      content([
        item("1", 60, 700, 8, { hasEOL: false }),
        item("Introduction", 125, 700, 85, { hasEOL: false }),
        item("11", 520, 700, 12),
        item("1.1", 60, 682, 16, { hasEOL: false }),
        item("Problem Formulation", 125, 682, 130, { hasEOL: false }),
        item("14", 520, 682, 12),
      ]),
      viewport,
    );
    expect(oneColToc.paragraphs.map((p) => p.text)).toEqual([
      "Introduction",
      "Problem Formulation",
    ]);

    // 3. Two-column TOC (`1 Introduction  2` | `5 Conclusion  18`)
    const twoColToc = extractPdfPageBlocks(
      content([
        item("1 Introduction", 50, 700, 95, { hasEOL: false }),
        item("2", 250, 700, 8, { hasEOL: false }),
        item("5 Conclusion", 340, 700, 88, { hasEOL: false }),
        item("18", 535, 700, 12),
        item("2 Related Work", 50, 682, 100, { hasEOL: false }),
        item("5", 250, 682, 8, { hasEOL: false }),
        item("6 Appendix", 340, 682, 82, { hasEOL: false }),
        item("22", 535, 682, 12),
      ]),
      viewport,
    );
    expect(twoColToc.paragraphs.map((p) => p.text)).toEqual([
      "1 Introduction",
      "2 Related Work",
      "5 Conclusion",
      "6 Appendix",
    ]);
  });

  it("never skips normal academic prose containing percentages, ± tolerances, inline variables, Greek parameters, or citations", () => {
    const proseLines = [
      item(
        "Our model achieves 78.4% ± 0.2 accuracy on MMLU [12] when N = 50 and x_i ∈ R^d.",
        60,
        700,
        460,
      ),
      item(
        "With α = 0.01 and β = 0.99, latency drops by 34.5% [3, 14] across 128 GPUs.",
        60,
        684,
        450,
      ),
      item(
        "We set N = 50 in Section 4.2 and observe p < 0.001 in all 16 trials [12].",
        60,
        645,
        430,
      ),
    ];

    const blocks = extractPdfPageBlocks(content(proseLines), viewport);
    expect(blocks.paragraphs.map((p) => p.text)).toEqual([
      "Our model achieves 78.4% ± 0.2 accuracy on MMLU [12] when N = 50 and x_i ∈ R^d. With α = 0.01 and β = 0.99, latency drops by 34.5% [3, 14] across 128 GPUs.",
      "We set N = 50 in Section 4.2 and observe p < 0.001 in all 16 trials [12].",
    ]);
    expect(blocks.obstacles).toEqual([]);
  });

  it("splits 28pt two-column gutters and narrow 4-column single-column Booktabs tables cleanly on 612pt pages", () => {
    const letterViewport = {
      width: 612,
      height: 792,
      scale: 1,
      convertToViewportPoint: (x: number, y: number) => [x, 792 - y],
    };

    const blocks = extractPdfPageBlocks(
      content([
        // Left column prose + equation ending with (1) at x=274..292 (28pt gap to right column x=320)
        item("We propagate the latent state across steps:", 50, 720, 225, {
          size: 10,
        }),
        item("x_t = A x_{t-1} + B u_t", 92, 696, 115, {
          size: 10,
          hasEOL: false,
        }),
        item("(1)", 274, 696, 18, { size: 10, hasEOL: false }),
        // Right column prose on the exact same baseline y=696 at x=320 (gap = 28pt)
        item("Our runtime evaluation measures throughput", 320, 696, 235, {
          size: 10,
        }),
        item("across four hardware configurations.", 320, 681, 210, {
          size: 10,
        }),

        item("Where A denotes the transition operator.", 50, 672, 220, {
          size: 10,
        }),

        // Right column 4-column Booktabs table inside 240pt column: colX = [322, 408, 464, 522]
        item("Table 2: Single-column latency comparison.", 322, 646, 220, {
          size: 9,
        }),
        item("Method", 322, 626, 36, { size: 9, hasEOL: false }),
        item("Acc", 408, 626, 20, { size: 9, hasEOL: false }),
        item("Speedup", 464, 626, 38, { size: 9, hasEOL: false }),
        item("Mem", 522, 626, 24, { size: 9 }),

        item("FlashAttn", 322, 610, 46, { size: 9, hasEOL: false }),
        item("78.1%", 408, 610, 28, { size: 9, hasEOL: false }),
        item("1.8x", 464, 610, 22, { size: 9, hasEOL: false }),
        item("14GB", 522, 610, 24, { size: 9 }),

        item("Ours", 322, 594, 24, { size: 9, hasEOL: false }),
        item("78.4%", 408, 594, 28, { size: 9, hasEOL: false }),
        item("2.6x", 464, 594, 22, { size: 9, hasEOL: false }),
        item("9GB", 522, 594, 20, { size: 9 }),
      ]),
      letterViewport,
    );

    expect(blocks.paragraphs.map((p) => p.text)).toEqual([
      "We propagate the latent state across steps:",
      "Where A denotes the transition operator.",
      "Our runtime evaluation measures throughput across four hardware configurations.",
      "Table 2: Single-column latency comparison.",
    ]);
    // 2 equation segments + 12 narrow right-column table cells = 14 obstacles
    expect(blocks.obstacles).toHaveLength(14);
  });

  it("avoids false-positive math/table filtering on 'Introduction  (1)', dash-leader TOC rows, and natural-language Greek prose", () => {
    // (a) Plain heading "Introduction" paired with right-aligned "(1)"
    const headingWithParenNum = extractPdfPageBlocks(
      content([
        item("Introduction", 60, 720, 82, { hasEOL: false }),
        item("(1)", 510, 720, 16),
      ]),
      viewport,
    );
    expect(headingWithParenNum.paragraphs.map((p) => p.text)).toEqual([
      "Introduction",
    ]);

    // (b) Dash-separated TOC rows: "1 | Introduction | — | 5"
    const dashLeaderToc = extractPdfPageBlocks(
      content([
        item("1", 60, 700, 8, { hasEOL: false }),
        item("Introduction", 110, 700, 85, { hasEOL: false }),
        item("—", 360, 700, 12, { hasEOL: false }),
        item("5", 520, 700, 8),
        item("2", 60, 682, 8, { hasEOL: false }),
        item("Related Work", 110, 682, 92, { hasEOL: false }),
        item("—", 360, 682, 12, { hasEOL: false }),
        item("9", 520, 682, 8),
      ]),
      viewport,
    );
    expect(dashLeaderToc.paragraphs.map((p) => p.text)).toEqual([
      "Introduction",
      "Related Work",
    ]);

    // (c) Natural-language Greek prose sentence
    const greekProse = extractPdfPageBlocks(
      content([
        item(
          "Η μετάφραση κειμένων είναι σημαντική για την επιστημονική έρευνα.",
          60,
          650,
          410,
        ),
      ]),
      viewport,
    );
    expect(greekProse.paragraphs.map((p) => p.text)).toEqual([
      "Η μετάφραση κειμένων είναι σημαντική για την επιστημονική έρευνα.",
    ]);
    expect(greekProse.obstacles).toEqual([]);
  });

  it("keeps single-column word-tokenized justified prose intact even when several rows have aligned 10pt inter-word gaps near page center", () => {
    const letterViewport = {
      width: 612,
      height: 792,
      scale: 1,
      convertToViewportPoint: (x: number, y: number) => [x, 792 - y],
    };

    // Word-tokenized single-column justified paragraph:
    // 4 rows happen to have a 10pt justified word gap right across x=296..306,
    // while 5 normal rows in the same paragraph have words crossing x=306.
    const justifiedItems: FixtureItem[] = [
      // Row 1 (aligned 10pt gap at 296..306)
      item("Our", 72, 720, 24, { size: 10, hasEOL: false }),
      item("theoretical", 104, 720, 62, { size: 10, hasEOL: false }),
      item("framework", 174, 720, 58, { size: 10, hasEOL: false }),
      item("cleanly", 240, 720, 56, { size: 10, hasEOL: false }),
      item("establishes", 306, 720, 66, { size: 10, hasEOL: false }),
      item("global", 380, 720, 42, { size: 10, hasEOL: false }),
      item("convergence", 430, 720, 90, { size: 10 }),

      // Row 2 (aligned 10pt gap at 296..306, ragged right start 306)
      item("across", 72, 705, 38, { size: 10, hasEOL: false }),
      item("heterogeneous", 118, 705, 86, { size: 10, hasEOL: false }),
      item("distributed", 212, 705, 84, { size: 10, hasEOL: false }),
      item("clusters", 306, 705, 52, { size: 10, hasEOL: false }),
      item("without", 366, 705, 52, { size: 10, hasEOL: false }),
      item("synchronization", 426, 705, 94, { size: 10 }),

      // Row 3 (normal 4pt word spaces crossing x=306)
      item("overhead", 72, 690, 56, { size: 10, hasEOL: false }),
      item("during", 132, 690, 42, { size: 10, hasEOL: false }),
      item("large-scale", 178, 690, 68, { size: 10, hasEOL: false }),
      item("autoregressive", 250, 690, 88, { size: 10, hasEOL: false }),
      item("pretraining", 342, 690, 68, { size: 10, hasEOL: false }),
      item("on", 414, 690, 16, { size: 10, hasEOL: false }),
      item("long", 434, 690, 28, { size: 10, hasEOL: false }),
      item("sequences", 466, 690, 54, { size: 10 }),

      // Row 4 (aligned 10pt gap at 296..306)
      item("while", 72, 675, 34, { size: 10, hasEOL: false }),
      item("maintaining", 114, 675, 76, { size: 10, hasEOL: false }),
      item("numerical", 198, 675, 60, { size: 10, hasEOL: false }),
      item(" bounds", 264, 675, 32, { size: 10, hasEOL: false }),
      item("throughout", 306, 675, 68, { size: 10, hasEOL: false }),
      item("all", 382, 675, 18, { size: 10, hasEOL: false }),
      item("optimization", 408, 675, 72, { size: 10, hasEOL: false }),
      item("stages", 486, 675, 34, { size: 10 }),

      // Row 5 (normal 4pt word spaces crossing x=306)
      item("and", 72, 660, 24, { size: 10, hasEOL: false }),
      item("preserving", 100, 660, 64, { size: 10, hasEOL: false }),
      item("downstream", 168, 660, 72, { size: 10, hasEOL: false }),
      item("generalization", 244, 660, 88, { size: 10, hasEOL: false }),
      item("across", 336, 660, 40, { size: 10, hasEOL: false }),
      item("every", 380, 660, 34, { size: 10, hasEOL: false }),
      item("evaluated", 418, 660, 58, { size: 10, hasEOL: false }),
      item("domain", 480, 660, 40, { size: 10 }),

      // Row 6 (aligned 10pt gap at 296..306)
      item("even", 72, 645, 30, { size: 10, hasEOL: false }),
      item("under", 110, 645, 38, { size: 10, hasEOL: false }),
      item("aggressive", 156, 645, 66, { size: 10, hasEOL: false }),
      item("quantization", 230, 645, 66, { size: 10, hasEOL: false }),
      item("regimes", 306, 645, 48, { size: 10, hasEOL: false }),
      item("with", 362, 645, 28, { size: 10, hasEOL: false }),
      item("low-bit", 398, 645, 44, { size: 10, hasEOL: false }),
      item("activations", 450, 645, 70, { size: 10 }),

      // Rows 7 & 8 (full-width lines crossing x=306)
      item(
        "in realistic deployment settings with constrained memory budgets and strict latency targets",
        72,
        630,
        448,
        { size: 10 },
      ),
      item(
        "as verified empirically across all sixteen ablation configurations in Section 5.",
        72,
        615,
        410,
        { size: 10 },
      ),
    ];

    const blocks = extractPdfPageBlocks(content(justifiedItems), letterViewport);
    expect(blocks.paragraphs).toHaveLength(1);
    expect(blocks.paragraphs[0]?.text).toContain(
      "Our theoretical framework cleanly establishes global convergence across heterogeneous distributed clusters",
    );
    expect(blocks.paragraphs[0]?.text).toContain(
      "as verified empirically across all sixteen ablation configurations in Section 5.",
    );
    expect(blocks.obstacles).toEqual([]);
  });

  it("protects tight 4-column Booktabs tables with 10pt–13pt intra-column cell gaps inside one column of a two-column paper", () => {
    const letterViewport = {
      width: 612,
      height: 792,
      scale: 1,
      convertToViewportPoint: (x: number, y: number) => [x, 792 - y],
    };

    const blocks = extractPdfPageBlocks(
      content([
        // Left column prose (x=50..280)
        item("Left column discusses ablation findings", 50, 720, 225, {
          size: 10,
        }),
        item("and compares memory scaling trends", 50, 704, 220, { size: 10 }),
        item("under identical batch configurations", 50, 688, 222, { size: 10 }),
        item("across multiple sequence lengths.", 50, 672, 210, { size: 10 }),

        // Right column caption + tight 4-column table (9pt font, 10pt–13pt gaps < 9*1.85=16.65pt)
        item("Table 3: Tight single-column benchmark results.", 316, 720, 225, {
          size: 9,
        }),
        // Header: 316..356 (gap 10) 366..402 (gap 11) 413..449 (gap 12) 461..501
        item("Model", 316, 700, 40, { size: 9, hasEOL: false }),
        item("Params", 366, 700, 36, { size: 9, hasEOL: false }),
        item("MMLU", 413, 700, 36, { size: 9, hasEOL: false }),
        item("GSM8K", 461, 700, 40, { size: 9 }),

        // Data row 1: 316..355 (gap 11) 366..396 (gap 17) 413..449 (gap 12) 461..497
        item("LLaMA-2", 316, 684, 39, { size: 9, hasEOL: false }),
        item("7.0B", 366, 684, 30, { size: 9, hasEOL: false }),
        item("45.3%", 413, 684, 36, { size: 9, hasEOL: false }),
        item("14.6%", 461, 684, 36, { size: 9 }),

        // Data row 2: 316..354 (gap 12) 366..396 (gap 10.5) 406.5..451 (gap 10) 461..499
        item("Ours-XL", 316, 668, 38, { size: 9, hasEOL: false }),
        item("7.0B", 366, 668, 30, { size: 9, hasEOL: false }),
        item("78.4±0.2", 406.5, 668, 44.5, { size: 9, hasEOL: false }),
        item("71.9*", 461, 668, 38, { size: 9 }),

        // Right column prose below table
        item("Our method improves GSM8K accuracy substantially.", 316, 636, 232, {
          size: 10,
        }),
      ]),
      letterViewport,
    );

    expect(blocks.paragraphs.map((p) => p.text)).toEqual([
      "Left column discusses ablation findings and compares memory scaling trends under identical batch configurations across multiple sequence lengths.",
      "Table 3: Tight single-column benchmark results.",
      "Our method improves GSM8K accuracy substantially.",
    ]);
    expect(blocks.obstacles).toHaveLength(12);
  });

  it("preserves two-column layout when one overfull monospace pseudocode line encroaches into the gutter and separates 12pt section headings from 10pt prose", () => {
    const letterViewport = {
      width: 612,
      height: 792,
      scale: 1,
      convertToViewportPoint: (x: number, y: number) => [x, 792 - y] as [number, number],
    };
    const blocks = extractPdfPageBlocks(
      content([
        item("1. Introduction", 48, 700, 92, { size: 12 }),
        item("Autoregressive generation is memory-bound", 48, 680, 228, { size: 10 }),
        item("during long-context speculative decoding.", 48, 668, 224, { size: 10 }),
        item("Algorithm 1: Sparse Draft Tree Verification", 48, 636, 210, { size: 10 }),
        // Single overfull monospace line extending to x = 316 (4pt shy of x = 320 right column)
        item("Require: prefix K_0, draft budget B, threshold tau", 52, 618, 264, {
          size: 8.8,
          fontName: "Courier",
        }),
        item("1: for step t = 1 to T do", 52, 604, 145, {
          size: 8.8,
          fontName: "Courier",
        }),
        item("2: return accepted tokens y", 52, 590, 156, {
          size: 8.8,
          fontName: "Courier",
        }),

        item("2. Experimental Results", 320, 700, 134, { size: 12 }),
        item("Across all three benchmarks, our sparse verifier", 320, 680, 224, { size: 10 }),
        item("preserves exact target distributions cleanly.", 320, 668, 218, { size: 10 }),
      ]),
      letterViewport,
    );

    expect(blocks.paragraphs.map((p) => p.text)).toEqual([
      "1. Introduction",
      "Autoregressive generation is memory-bound during long-context speculative decoding.",
      "Algorithm 1: Sparse Draft Tree Verification",
      "2. Experimental Results",
      "Across all three benchmarks, our sparse verifier preserves exact target distributions cleanly.",
    ]);
  });

  it("handles 9pt/9.5pt single-column prose with aligned 10pt word gaps, same-baseline 4pt overfull 2-column rows, 10pt-font 9.5pt-gap 4-col tables, and unnumbered 12pt headings with 3pt clearance", () => {
    const letterViewport = {
      width: 612,
      height: 792,
      scale: 1,
      convertToViewportPoint: (x: number, y: number) => [x, 792 - y] as [number, number],
    };

    // 1. 9pt single-column justified prose with aligned 10pt word gaps at x = 290..300
    const prose9pt = extractPdfPageBlocks(
      content(
        [720, 708, 696, 684].flatMap((y, idx) => [
          item(`Single column justified clause ${idx + 1} stays`, 54, y, 236, {
            size: 9,
            hasEOL: false,
          }),
          item(
            idx === 3
              ? "connected across aligned ten point spaces."
              : "connected across aligned ten point spaces",
            300,
            y,
            230,
            { size: 9 },
          ),
        ]),
      ),
      letterViewport,
    );
    expect(prose9pt.paragraphs).toHaveLength(1);
    expect(prose9pt.paragraphs[0]!.text).toContain(
      "Single column justified clause 4 stays connected across aligned ten point spaces.",
    );

    // 2. Full-width spanning title + overfull left-column line ending 4pt before a same-baseline right-column sentence + unnumbered 12pt heading with 3pt clearance
    const twoColSameBaseline = extractPdfPageBlocks(
      content([
        item("Full-Width Paper Title Spanning Across Both Academic Columns", 72, 748, 468, {
          size: 16,
        }),
        item("Overview", 48, 715, 62, { size: 12 }),
        item("First left line under tight 3pt clearance", 48, 702, 230, { size: 10 }),
        item("Second left line continues smoothly here", 48, 689, 228, { size: 10 }),
        // Overfull left prose line ending at 316, 4pt before x = 320 right-column line on the SAME baseline (y = 676)
        item("Third left line slightly overfull into gutter.", 48, 676, 268, {
          size: 10,
          hasEOL: false,
        }),

        item("Right column first sentence starts cleanly", 320, 702, 228, { size: 10 }),
        item("and continues across the second right line", 320, 689, 226, { size: 10 }),
        item("even on the same baseline as overfull left.", 320, 676, 224, { size: 10 }),
      ]),
      letterViewport,
    );
    expect(twoColSameBaseline.paragraphs.map((p) => p.text)).toEqual([
      "Full-Width Paper Title Spanning Across Both Academic Columns",
      "Overview",
      "First left line under tight 3pt clearance Second left line continues smoothly here Third left line slightly overfull into gutter.",
      "Right column first sentence starts cleanly and continues across the second right line even on the same baseline as overfull left.",
    ]);

    // 3. 10pt-font 4-column table with 9.5pt gaps -> 12 obstacles
    const tight10ptTable = extractPdfPageBlocks(
      content([
        item("Left column prose line one here", 48, 720, 220, { size: 10 }),
        item("Left column prose line two here", 48, 706, 220, { size: 10 }),
        item("Left column prose line three.", 48, 692, 210, { size: 10 }),

        item("Table 4: Tight 10pt benchmark.", 320, 720, 180, { size: 10 }),
        // Row 1 (header): 320..360 (gap 9.5) 369.5..405.5 (gap 9.5) 415..450 (gap 9.5) 459.5..499.5
        item("Model", 320, 700, 40, { size: 10, hasEOL: false }),
        item("Param", 369.5, 700, 36, { size: 10, hasEOL: false }),
        item("MMLU", 415, 700, 35, { size: 10, hasEOL: false }),
        item("GSM8K", 459.5, 700, 40, { size: 10 }),
        // Row 2:
        item("Base", 320, 684, 40, { size: 10, hasEOL: false }),
        item("7.0B", 369.5, 684, 36, { size: 10, hasEOL: false }),
        item("45.3%", 415, 684, 35, { size: 10, hasEOL: false }),
        item("14.6%", 459.5, 684, 40, { size: 10 }),
        // Row 3:
        item("Ours", 320, 668, 40, { size: 10, hasEOL: false }),
        item("7.0B", 369.5, 668, 36, { size: 10, hasEOL: false }),
        item("78.4%", 415, 668, 35, { size: 10, hasEOL: false }),
        item("71.9%", 459.5, 668, 40, { size: 10 }),
        item("Our sparse verifier improves GSM8K substantially.", 320, 642, 215, {
          size: 10,
        }),
      ]),
      letterViewport,
    );
    expect(tight10ptTable.obstacles).toHaveLength(12);
    expect(tight10ptTable.paragraphs.map((p) => p.text)).toEqual([
      "Left column prose line one here Left column prose line two here Left column prose line three.",
      "Table 4: Tight 10pt benchmark.",
      "Our sparse verifier improves GSM8K substantially.",
    ]);
  });
});

describe("buildPdfBlockAnchor", () => {
  it("produces deterministic FNV-1a anchors invariant to whitespace differences and distinct by page/index/text", () => {
    const a = buildPdfBlockAnchor(3, 0, "  Transformer   attention\nmechanism ");
    const b = buildPdfBlockAnchor(3, 0, "Transformer attention mechanism");
    const diffIndex = buildPdfBlockAnchor(3, 1, "Transformer attention mechanism");
    const diffPage = buildPdfBlockAnchor(4, 0, "Transformer attention mechanism");
    const diffText = buildPdfBlockAnchor(3, 0, "Transformer attention layer");

    expect(a).toEqual(b);
    expect(a.textHash).toMatch(/^[0-9a-f]{8}$/u);
    expect(a.anchorKey).toBe(`p3#0:${a.textHash}`);
    expect(diffIndex.textHash).toBe(a.textHash);
    expect(diffIndex.anchorKey).toBe(`p3#1:${a.textHash}`);
    expect(diffPage.anchorKey).toBe(`p4#0:${a.textHash}`);
    expect(diffText.textHash).not.toBe(a.textHash);
  });
});
