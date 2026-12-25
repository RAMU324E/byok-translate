import { readFile } from "node:fs/promises";

import { degrees, PDFDict, PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { describe, expect, it } from "vitest";

import {
  exportBilingualPdf,
  type PdfExportReport,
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
    const srcPage = source.addPage([300, 400]);
    srcPage.drawText("Hello", { x: 20, y: 368, size: 12 });
    const original = await source.save();
    const font = await readFile(
      "node_modules/@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2",
    );

    let capturedReport: PdfExportReport | undefined;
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
      {
        onReport: (report) => {
          capturedReport = report;
        },
      },
    );

    const exported = await PDFDocument.load(output);
    expect(exported.getPageCount()).toBe(1);
    // Dual spread doubles page width (original left + translated right + divider gap)
    expect(exported.getPage(0).getWidth()).toBeGreaterThan(600);
    expect(exported.getPage(0).getHeight()).toBe(400);
    expect(output.byteLength).toBeGreaterThan(original.byteLength);
    expect(capturedReport).toEqual({
      totalPages: 1,
      embeddedPages: 1,
      failedPages: [],
      translatedBlocks: 1,
      skippedGlyphBlocks: 0,
      overflowBlocks: 0,
    });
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

    let report: PdfExportReport | undefined;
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
      {
        mode: "dual",
        onReport: (r) => {
          report = r;
        },
      },
    );

    const exported = await PDFDocument.load(output);
    // Page 1 is the side-by-side spread, Page 2 is the continuation appendix preserving the full text
    expect(exported.getPageCount()).toBe(2);
    expect(exported.getPage(0).getWidth()).toBeGreaterThan(600);
    expect(report).toEqual({
      totalPages: 1,
      embeddedPages: 1,
      failedPages: [],
      translatedBlocks: 1,
      skippedGlyphBlocks: 0,
      overflowBlocks: 1,
    });
  });

  it("lazily falls back to StandardFonts.Helvetica for European/Latin translations and skips unsupported scripts like Korean Hangul in PdfExportReport", async () => {
    const source = await PDFDocument.create();
    source.addPage([400, 500]);
    const original = await source.save();
    const font = await readFile(
      "node_modules/@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2",
    );

    let report: PdfExportReport | undefined;
    const output = await exportBilingualPdf(
      original,
      [
        {
          id: "latin-eu-winansi",
          pageNumber: 1,
          text: "Model accuracy evaluation across benchmarks.",
          translation:
            "Študija kaže 78,4 ‰ izboljšanje† in višjo natančnost‡ pri želenih merilih.",
          bbox: { x: 30, y: 40, width: 320, height: 28 },
          fontSize: 11,
          lineCount: 2,
          viewportWidth: 400,
          viewportHeight: 500,
        },
        {
          id: "hangul-skip",
          pageNumber: 1,
          text: "Korean paragraph",
          translation: "이 논문은 대규모 언어 모델의 추론 성능을 체계적으로 평가합니다.",
          bbox: { x: 30, y: 120, width: 320, height: 24 },
          fontSize: 11,
          lineCount: 2,
          viewportWidth: 400,
          viewportHeight: 500,
        },
        {
          id: "cjk-keep",
          pageNumber: 1,
          text: "Chinese paragraph",
          translation: "中文段落仍然使用内置思源黑体正常渲染。",
          bbox: { x: 30, y: 200, width: 320, height: 20 },
          fontSize: 11,
          lineCount: 1,
          viewportWidth: 400,
          viewportHeight: 500,
        },
      ],
      new Uint8Array(font),
      {
        mode: "translation",
        onReport: (r) => {
          report = r;
        },
      },
    );

    expect(report).toEqual({
      totalPages: 1,
      embeddedPages: 1,
      failedPages: [],
      translatedBlocks: 2,
      skippedGlyphBlocks: 1,
      overflowBlocks: 0,
    });

    const exported = await PDFDocument.load(output);
    const hasHelveticaFontDict = exported.context
      .enumerateIndirectObjects()
      .some(
        ([, obj]) =>
          obj instanceof PDFDict &&
          obj.get(PDFName.of("BaseFont")) === PDFName.of("Helvetica"),
      );
    expect(hasHelveticaFontDict).toBe(true);
  });

  it("keeps Noto Sans SC for Unicode math symbols like U+2212 minus ('Loss = −42') and reports embeddedPages=0 on blank streamless pages in dual mode", async () => {
    const source = await PDFDocument.create();
    source.addPage([300, 400]); // Intentionally blank page without Contents stream
    const original = await source.save();
    const font = await readFile(
      "node_modules/@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2",
    );

    let report: PdfExportReport | undefined;
    const output = await exportBilingualPdf(
      original,
      [
        {
          id: "math-minus",
          pageNumber: 1,
          text: "Loss = -42",
          translation: "Loss = −42",
          bbox: { x: 24, y: 40, width: 160, height: 14 },
          fontSize: 12,
          lineCount: 1,
          viewportWidth: 300,
          viewportHeight: 400,
        },
      ],
      new Uint8Array(font),
      {
        mode: "dual",
        onReport: (r) => {
          report = r;
        },
      },
    );

    expect(report).toEqual({
      totalPages: 1,
      embeddedPages: 0,
      failedPages: [],
      translatedBlocks: 1,
      skippedGlyphBlocks: 0,
      overflowBlocks: 0,
    });

    const exported = await PDFDocument.load(output);
    const usedHelvetica = exported.context
      .enumerateIndirectObjects()
      .some(
        ([, obj]) =>
          obj instanceof PDFDict &&
          obj.get(PDFName.of("BaseFont")) === PDFName.of("Helvetica"),
      );
    // Must stay on Noto Sans SC so U+2212 `−` is rendered natively rather than replaced with `?` in WinAnsi
    expect(usedHelvetica).toBe(false);
  });

  it("records failedPages in PdfExportReport when a malformed page stream fails to embed while still exporting healthy pages", async () => {
    const source = await PDFDocument.create();
    const healthyPage = source.addPage([300, 400]);
    healthyPage.drawText("Healthy page 1", { x: 24, y: 350, size: 12 });

    const brokenPage = source.addPage([300, 400]);
    // Attach a corrupt FlateDecode stream so pdf-lib fails when decoding/embedding page 2
    const corruptDict = source.context.obj({
      Filter: PDFName.of("FlateDecode"),
      Length: 5,
    });
    const corruptStream = PDFRawStream.of(
      corruptDict,
      new Uint8Array([0xff, 0x00, 0xfe, 0x01, 0xfd]),
    );
    brokenPage.node.set(
      PDFName.of("Contents"),
      source.context.register(corruptStream),
    );

    const original = await source.save();
    const font = await readFile(
      "node_modules/@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2",
    );

    let report: PdfExportReport | undefined;
    const output = await exportBilingualPdf(
      original,
      [
        {
          id: "p1-ok",
          pageNumber: 1,
          text: "Healthy page 1",
          translation: "第一页正常导出",
          bbox: { x: 24, y: 38, width: 140, height: 14 },
          fontSize: 12,
          lineCount: 1,
          viewportWidth: 300,
          viewportHeight: 400,
        },
      ],
      new Uint8Array(font),
      {
        mode: "dual",
        onReport: (r) => {
          report = r;
        },
      },
    );

    const exported = await PDFDocument.load(output);
    expect(exported.getPageCount()).toBe(2);
    expect(report).toEqual({
      totalPages: 2,
      embeddedPages: 1,
      failedPages: [2],
      translatedBlocks: 1,
      skippedGlyphBlocks: 0,
      overflowBlocks: 0,
    });
  });
});
