import { describe, expect, it } from "vitest";

import {
  computeParagraphBounds,
  fitTranslationTypography,
} from "../../src/pdf/layout";

describe("PDF paragraph layout and typography fitting", () => {
  it("caps each paragraph's maxHeight before the next paragraph in the same column without cross-column interference", () => {
    const paragraphs = [
      // Left column top & bottom
      { bbox: { x: 40, y: 100, width: 220, height: 40 }, fontSize: 11 },
      { bbox: { x: 40, y: 155, width: 220, height: 60 }, fontSize: 11 },
      // Right column sitting vertically between left column paragraphs
      { bbox: { x: 320, y: 120, width: 220, height: 50 }, fontSize: 11 },
    ];

    const bounds = computeParagraphBounds(paragraphs, 600, 800);
    // Left top paragraph stops before left bottom (y=155), NOT before right column (y=120)
    expect(bounds[0]!.maskTop + bounds[0]!.maxHeight).toBeLessThanOrEqual(155);
    expect(bounds[0]!.maxHeight).toBeGreaterThanOrEqual(40);
    // Right column has no text below, so expansion stays conservatively bounded to avoid painting over figures
    expect(bounds[2]!.maxHeight).toBeGreaterThanOrEqual(bounds[2]!.maskHeight);
    expect(bounds[2]!.maxHeight).toBeLessThan(bounds[2]!.maskHeight + 40);
  });

  it("scales down font size smoothly to prevent overflow, respects fontScale, and flags extreme cases as clipped", () => {
    const normal = fitTranslationTypography("执行摘要", 16, 200, 36);
    expect(normal.clipped).toBe(false);
    expect(normal.fontSize).toBeCloseTo(16 * 1.06, 1);

    const larger = fitTranslationTypography("执行摘要", 16, 200, 48, 1.2);
    expect(larger.fontSize).toBeGreaterThan(normal.fontSize);

    const tight = fitTranslationTypography(
      "这是一段在非常紧凑的单元格或窄列中出现的较长中文译文内容，用来验证自动缩放字号避免覆盖下一行文字。",
      12,
      140,
      46,
    );
    expect(tight.fontSize).toBeLessThan(12 * 1.06);

    const extreme = fitTranslationTypography(
      "这是一段极端超长的译文".repeat(15),
      11,
      120,
      18,
    );
    expect(extreme.clipped).toBe(true);
    expect(extreme.fontSize).toBeGreaterThanOrEqual(7.9);

    // At 50% mobile zoom (11pt -> 5.5px source), typography can shrink below 6px down to the 5.5px floor.
    const mobileSmall = fitTranslationTypography(
      "这是一段在手机 50% 缩放视口下用于测试最小字号下限的较长中文译文内容，确保窄屏小字段落不会卡在 6px。",
      5.5,
      140,
      18,
    );
    expect(mobileSmall.fontSize).toBeLessThan(6);
    expect(mobileSmall.fontSize).toBeGreaterThanOrEqual(5.5);

    const mobileOverflow = fitTranslationTypography(
      "这是一段在手机 50% 缩放视口下用于测试最小字号下限的较长中文译文内容。".repeat(4),
      5.5,
      140,
      18,
    );
    expect(mobileOverflow.clipped).toBe(true);
    expect(mobileOverflow.fontSize).toBeCloseTo(5.5, 1);
  });
});
