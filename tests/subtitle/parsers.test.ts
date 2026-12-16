import { describe, expect, it } from "vitest";

import {
  parseBilibiliJson,
  parseCapturedSubtitle,
  parseSrt,
  parseTimestamp,
  parseTtml,
  parseWebVtt,
  parseYouTubeJson3,
  serializeSrt,
  serializeWebVtt,
} from "../../src/content/features/subtitle/parsers";

describe("subtitle parsers", () => {
  it("parses WebVTT identifiers, settings, and multiline text", () => {
    const cues = parseWebVtt(`WEBVTT

intro
00:00:01.000 --> 00:00:03.500 align:start position:10%
Hello
world

00:04.000 --> 00:05.000
Next cue
`);

    expect(cues).toEqual([
      {
        id: "intro",
        start: 1,
        end: 3.5,
        text: "Hello\nworld",
        settings: "align:start position:10%",
      },
      {
        id: undefined,
        start: 4,
        end: 5,
        text: "Next cue",
        settings: undefined,
      },
    ]);
  });

  it("parses and serializes SRT cues", () => {
    const cues = parseSrt(`1
00:00:01,200 --> 00:00:02,500
Hello

2
00:00:03,000 --> 00:00:04,000
World
`);
    expect(cues.map(({ start, end, text }) => ({ start, end, text }))).toEqual([
      { start: 1.2, end: 2.5, text: "Hello" },
      { start: 3, end: 4, text: "World" },
    ]);
    expect(
      serializeSrt(
        cues.map((cue, index) => ({
          ...cue,
          translation: ["你好", "世界"][index],
        })),
        "bilingual",
      ),
    ).toContain("Hello\n你好");
  });

  it("parses TTML clock, duration, frames, and line breaks", () => {
    const cues = parseTtml(`<?xml version="1.0"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:frameRate="25">
  <body><div>
    <p begin="1.5s" dur="2s">First<br/>line</p>
    <p begin="00:00:05:12" end="00:00:06:12">Frame cue</p>
  </div></body>
</tt>`);
    expect(cues).toEqual([
      { id: "1", start: 1.5, end: 3.5, text: "First\nline" },
      { id: "2", start: 5.48, end: 6.48, text: "Frame cue" },
    ]);
    expect(parseTimestamp("1500ms")).toBe(1.5);
  });

  it("parses YouTube json3 and Bilibili JSON", () => {
    expect(
      parseYouTubeJson3({
        events: [
          {
            tStartMs: 1000,
            dDurationMs: 1500,
            segs: [{ utf8: "Hello " }, { utf8: "world" }],
          },
          { tStartMs: 2500, dDurationMs: 500 },
        ],
      }),
    ).toEqual([{ id: "1", start: 1, end: 2.5, text: "Hello world" }]);
    expect(
      parseBilibiliJson(
        JSON.stringify({ body: [{ from: 2, to: 4, content: "你好" }] }),
      ),
    ).toEqual([{ id: "1", start: 2, end: 4, text: "你好" }]);
  });

  it("serializes translated WebVTT without dropping cue settings", () => {
    const output = serializeWebVtt(
      [
        {
          id: "a",
          start: 1,
          end: 2,
          text: "Hello",
          translation: "你好",
          settings: "align:start",
        },
      ],
      "translation-only",
    );
    expect(output).toBe(
      "WEBVTT\n\na\n00:00:01.000 --> 00:00:02.000 align:start\n你好\n",
    );
  });

  it("auto-parses SRT and ASS subtitles in parseCapturedSubtitle", () => {
    const srt = `1
00:00:01,200 --> 00:00:03,400
First SRT line

2
00:00:04,000 --> 00:00:06,500
Second SRT line
`;
    const srtCues = parseCapturedSubtitle("auto", srt);
    expect(srtCues).toEqual([
      {
        id: "1",
        start: 1.2,
        end: 3.4,
        text: "First SRT line",
        settings: undefined,
      },
      {
        id: "2",
        start: 4,
        end: 6.5,
        text: "Second SRT line",
        settings: undefined,
      },
    ]);

    const ass = `[Script Info]
Title: Test Anime

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.50,0:00:04.25,Default,,0,0,0,,Hello ASS world
Dialogue: 0,0:00:05.00,0:00:07.00,Default,,0,0,0,,Second line
`;
    const assCues = parseCapturedSubtitle("auto", ass);
    expect(assCues).toEqual([
      { id: "1", start: 1.5, end: 4.25, text: "Hello ASS world" },
      { id: "2", start: 5, end: 7, text: "Second line" },
    ]);

    expect(parseCapturedSubtitle("srt", srt)).toHaveLength(2);
    expect(parseCapturedSubtitle("ass", ass)).toHaveLength(2);
  });

  it("falls back from youtube-json3 to XML srv3/srv1 and WebVTT", () => {
    const srv3 = `<?xml version="1.0" encoding="utf-8" ?>
<timedtext format="3"><body><p t="1500" d="2000"><s>Hello </s><s>YouTube</s></p></body></timedtext>`;
    expect(parseCapturedSubtitle("youtube-json3", srv3)).toEqual([
      { id: "1", start: 1.5, end: 3.5, text: "Hello YouTube" },
    ]);

    const srv1 = `<?xml version="1.0" encoding="utf-8" ?>
<transcript><text start="2.5" dur="1.5">Legacy srv1</text></transcript>`;
    expect(parseCapturedSubtitle("auto", srv1)).toEqual([
      { id: "1", start: 2.5, end: 4, text: "Legacy srv1" },
    ]);

    const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nFallback VTT\n";
    expect(parseCapturedSubtitle("youtube-json3", vtt)).toEqual([
      {
        id: undefined,
        start: 1,
        end: 2,
        text: "Fallback VTT",
        settings: undefined,
      },
    ]);
  });

  it("strips X/Twitter vendor timing tags, HTML/ASS tags, and escaped markup while preserving math/generics", () => {
    const xVtt = `WEBVTT

00:00:03.221 --> 00:00:04.461
<X-word-ms ms=140,60,160,179,20,139,160 index=2 character_ranges=0-4,5-8,9-16,17-24,25-26,27-33,34-36>like, I'm getting better, I think, at</X-word-ms>

00:00:05.000 --> 00:00:07.000
<font color="#FFFFFF">{\\an8}Line 1<br/><span>Line 2</span></font>

00:00:08.000 --> 00:00:10.000
&lt;X-word-ms ms=10&gt;Escaped &amp; &#x27;quoted&#8217; &lt;font color="#ff0"&gt;text&lt;/font&gt;&lt;/X-word-ms&gt;

00:00:11.000 --> 00:00:13.000
2 &lt; 3 and Array&lt;string&gt; and I &lt;3 code

00:00:14.000 --> 00:00:16.000
<i>5 > 3</i> and std::vector&lt;std::string&gt; and #include &lt;my-header.h&gt;
`;
    const cues = parseWebVtt(xVtt);
    expect(cues.map((c) => c.text)).toEqual([
      "like, I'm getting better, I think, at",
      "Line 1\nLine 2",
      "Escaped & 'quoted’ text",
      "2 < 3 and Array<string> and I <3 code",
      "5 > 3 and std::vector<std::string> and #include <my-header.h>",
    ]);

    const ytJson3 = JSON.stringify({
      events: [
        {
          tStartMs: 1000,
          dDurationMs: 2000,
          segs: [{ utf8: "<font color=\"#fff\">Clean</font> &#x27;YT&#x27;" }],
        },
      ],
    });
    expect(parseYouTubeJson3(ytJson3).map((c) => c.text)).toEqual([
      "Clean 'YT'",
    ]);
  });
});
