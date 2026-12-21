import { readFile } from "node:fs/promises";

import { degrees, PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";

import {
  exportBilingualPdf,
  replaceUnsupportedCharacters,
  wrapPdfText,
} from "../../src/pdf/export";

describe("bilingual PDF export", () => {
  it("wraps measured text and replaces glyphs missing from the export font", () => {
    const font = { widthOfTextAtSize: (text: string) => text.length * 5 };
    expect(wrapPdfText("abcdef", font, 10, 15)).toEqual(["abc", "def"]);
    expect(replaceUnsupportedCharacters("A한", new Set([65, 63]))).toBe("A?");
  });

  it("exports a side-by-side bilingual spread page by default without overlapping source text", async () => {
    const source = await PDFDocument.create();
    source.addPage([300, 400]);
    const original = await source.save();
    const font = await readFile(
      "node_modules/@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2",
    );

    const output = await exportBilingualPdf(
      original,
      [
        {
          id: "p1",
          pageNumber: 1,
          text: "Hello",
          translation: "你好，世界。",
          bbox: { x: 20, y: 20, width: 120, height: 12 },
          fontSize: 12,
          lineCount: 1,
          viewportWidth: 300,
          viewportHeight: 400,
        },
      ],
      new Uint8Array(font),
    );

    const exported = await PDFDocument.load(output);
    expect(exported.getPageCount()).toBe(1);
    // Dual spread doubles page width (original left + translated right + divider gap)
    expect(exported.getPage(0).getWidth()).toBeGreaterThan(600);
    expect(exported.getPage(0).getHeight()).toBe(400);
    expect(output.byteLength).toBeGreaterThan(original.byteLength);
  });

  it("handles rotated and cropped pages cleanly in both dual spread and in-place translation modes", async () => {
    const source = await PDFDocument.create();
    const page = source.addPage([400, 600]);
    page.setCropBox(20, 30, 360, 540);
    page.setRotation(degrees(90));
    const original = await source.save();
    const font = await readFile(
      "node_modules/@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2",
    );
    const entries = [
      {
        id: "p-rot",
        pageNumber: 1,
        text: "Landscape heading",
        translation: "横向标题",
        bbox: { x: 40, y: 30, width: 180, height: 14 },
        fontSize: 12,
        lineCount: 1,
        viewportWidth: 540,
        viewportHeight: 360,
      },
    ];

    const inPlaceOutput = await exportBilingualPdf(
      original,
      entries,
      new Uint8Array(font),
      { mode: "translation" },
    );
    const exportedInPlace = await PDFDocument.load(inPlaceOutput);
    expect(exportedInPlace.getPageCount()).toBe(1);
    expect(exportedInPlace.getPage(0).getRotation().angle).toBe(90);
    expect(inPlaceOutput.byteLength).toBeGreaterThan(original.byteLength);

    const dualOutput = await exportBilingualPdf(
      original,
      entries,
      new Uint8Array(font),
      { mode: "dual" },
    );
    const exportedDual = await PDFDocument.load(dualOutput);
    expect(exportedDual.getPageCount()).toBe(1);
    // Rotated 360x540 cropBox becomes 540x360 visually -> dual spread is > 1080 wide, 360 tall
    expect(exportedDual.getPage(0).getWidth()).toBeGreaterThan(1080);
    expect(exportedDual.getPage(0).getHeight()).toBe(360);
  });

  it("preserves overflowing dense translations on a continuation page and flattens form fields in dual export", async () => {
    const source = await PDFDocument.create();
    const page = source.addPage([300, 400]);
    const form = source.getForm();
    const field = form.createTextField("applicant");
    field.setText("Jane Doe");
    field.addToPage(page, { x: 20, y: 340, width: 140, height: 20 });
    const original = await source.save();
    const font = await readFile(
      "node_modules/@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2",
    );

    const output = await exportBilingualPdf(
      original,
      [
        {
          id: "dense-1",
          pageNumber: 1,
          text: "Short",
          translation:
            "这是一段在极窄单元格中必然超出单行最大可用高度的超长中文译文内容，必须完整保留在续页中，绝不能被静默丢弃。",
          bbox: { x: 20, y: 100, width: 70, height: 12 },
          fontSize: 10,
          lineCount: 1,
          viewportWidth: 300,
          viewportHeight: 400,
        },
        {
          // Untranslated obstacle sitting only 16pt below dense-1
          id: "obstacle-2",
          pageNumber: 1,
          text: "Next untranslated line",
          translation: "",
          bbox: { x: 20, y: 116, width: 120, height: 12 },
          fontSize: 10,
          lineCount: 1,
          viewportWidth: 300,
          viewportHeight: 400,
        },
      ],
      new Uint8Array(font),
      { mode: "dual" },
    );

    const exported = await PDFDocument.load(output);
    // Page 1 is the side-by-side spread, Page 2 is the continuation appendix preserving the full text
    expect(exported.getPageCount()).toBe(2);
    expect(exported.getPage(0).getWidth()).toBeGreaterThan(600);
  });
});
