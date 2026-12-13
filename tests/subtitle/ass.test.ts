import { describe, expect, it } from "vitest";

import {
  parseAss,
  serializeAss,
} from "../../src/content/features/subtitle/ass";

const fixture = `[Script Info]\r
Title: Demo\r
\r
[V4+ Styles]\r
Format: Name, Fontname, Fontsize\r
Style: Default,Arial,20\r
\r
[Events]\r
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\r
Comment: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,keep this\r
Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,Hello, world\r
`;

describe("ASS parser and serializer", () => {
  it("keeps headers and non-dialogue event lines verbatim", () => {
    const document = parseAss(fixture);
    expect(document.cues).toEqual([
      { id: "1", start: 1, end: 3.5, text: "Hello, world" },
    ]);
    const output = serializeAss(
      document,
      [{ ...document.cues[0], translation: "你好，世界" }],
      "bilingual",
    );
    expect(output).toContain(
      "[V4+ Styles]\r\nFormat: Name, Fontname, Fontsize",
    );
    expect(output).toContain(
      "Comment: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,keep this",
    );
    expect(output).toContain(
      "Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,Hello, world\\N你好，世界",
    );
    expect(output.endsWith("\r\n")).toBe(true);
  });

  it("can export translated-only ASS", () => {
    const document = parseAss(fixture);
    const output = serializeAss(
      document,
      [{ ...document.cues[0], translation: "Translation" }],
      "translation-only",
    );
    expect(output).toContain(",,Translation\r\n");
    expect(output).not.toContain("Hello, world\\N");
  });

  it("protects and restores ASS override tags and escapes literal newlines as \\N", () => {
    const styled = `[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\an8}Hello {\\i1}world{\\i0}\n`;
    const doc = parseAss(styled);
    expect(doc.cues[0]?.text).toBe("Hello world");

    const bilingual = serializeAss(
      doc,
      [{ ...doc.cues[0]!, translation: "你好\n世界" }],
      "bilingual",
    );
    expect(bilingual).toContain(
      ",,{\\an8}Hello {\\i1}world{\\i0}\\N你好\\N世界\n",
    );

    const translatedOnly = serializeAss(
      doc,
      [{ ...doc.cues[0]!, translation: "你好\n世界" }],
      "translation-only",
    );
    expect(translatedOnly).toContain(",,{\\an8}你好\\N世界\n");
  });

  it("skips ASS vector drawing lines and converts \\h hard spaces to regular spaces", () => {
    const ass = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100 0 100
Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{\\an8\\p2}m 10 10 l 20 20
Dialogue: 0,0:00:02.00,0:00:04.00,Default,,0,0,0,,{\\pos(100,200)}Hello\\hworld\\h!
Dialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,{\\p0}Normal text
`;
    const doc = parseAss(ass);
    expect(doc.cues).toEqual([
      { id: "1", start: 2, end: 4, text: "Hello world !" },
      { id: "2", start: 5, end: 6, text: "Normal text" },
    ]);

    const serialized = serializeAss(
      doc,
      [
        { ...doc.cues[0]!, translation: "你好 世界！" },
        { ...doc.cues[1]!, translation: "普通文本" },
      ],
      "bilingual",
    );
    expect(serialized).toContain(
      "Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100 0 100",
    );
    expect(serialized).toContain(
      "Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{\\an8\\p2}m 10 10 l 20 20",
    );
    expect(serialized).toContain("{\\pos(100,200)}Hello\\hworld\\h!\\N你好 世界！");
  });
});
