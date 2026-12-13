import { afterEach, describe, expect, it, vi } from "vitest";

import type { SubtitleNetworkFormat } from "../../src/shared/subtitle-types";
import bilibiliFixture from "./fixtures/bilibili-subtitle.json?raw";
import ttmlFixture from "./fixtures/streaming.ttml?raw";
import webVttFixture from "./fixtures/captured-captions.vtt?raw";

import { videoRules } from "../../src/background/rules/builtin-rules/video";
import {
  isStoryboardVttUrl,
  largestMedia,
  matchingSubtitleAdapters,
  SUBTITLE_ADAPTERS,
  SubtitleCaptureHub,
  textTrackCues,
} from "../../src/content/features/subtitle/adapters";
import { installMainWorldInterceptor } from "../../src/content/features/subtitle/interceptor";
import {
  cleanSubtitleText,
  parseTimestamp,
  parseTtml,
  parseWebVtt,
  parseYouTubeJson3,
} from "../../src/content/features/subtitle/parsers";
import { PORTED_SUBTITLE_SPECS } from "../../src/content/features/subtitle/ported-adapters";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("subtitle adapters", () => {
  it.each([
    ["https://www.youtube.com/watch?v=1", "youtube"],
    ["https://www.youtubekids.com/watch?v=1", "youtube"],
    ["https://www.youtube-nocookie.com/embed/abc", "youtube"],
    ["https://www.youtubeeducation.com/embed/abc", "youtube"],
    ["https://www.netflix.com/watch/1", "netflix"],
    ["https://www.primevideo.com/detail/1", "primevideo"],
    ["https://www.disneyplus.com/video/1", "disneyplus"],
    ["https://play.max.com/video/1", "hbomax"],
    ["https://www.hulu.com/watch/1", "hulu"],
    ["https://www.coursera.org/learn/test", "coursera"],
    ["https://www.udemy.com/course/test", "udemy"],
    ["https://courses.edx.org/courses/test", "edx"],
    ["https://www.khanacademy.org/math", "khanacademy"],
    ["https://www.ted.com/talks/test", "ted"],
    ["https://vimeo.com/123", "vimeo"],
    ["https://www.linkedin.com/learning/test", "linkedin-learning"],
    ["https://www.bilibili.com/video/BV1", "bilibili"],
    ["https://x.com/i/spaces/1", "twitter"],
    ["https://www.facebook.com/watch/1", "facebook"],
    ["https://www.dailymotion.com/video/1", "dailymotion"],
  ])("matches %s with %s", (url, expected) => {
    expect(
      matchingSubtitleAdapters(url).map((adapter) => adapter.id),
    ).toContain(expected);
  });

  it("marks the best-effort streaming adapters experimental", () => {
    for (const url of [
      "https://www.disneyplus.com/video/1",
      "https://play.max.com/video/1",
      "https://www.hulu.com/watch/1",
    ]) {
      const adapter = matchingSubtitleAdapters(url).find(
        (candidate) => candidate.id !== "generic-track",
      );
      expect(adapter?.experimental).toBe(true);
    }
  });

  it("turns a captured network response into a cue source", () => {
    document.body.innerHTML = "<video></video>";
    const adapter = matchingSubtitleAdapters(
      "https://www.youtube.com/watch?v=1",
    ).find((candidate) => candidate.id === "youtube");
    const hub = new SubtitleCaptureHub();
    const listener = vi.fn();
    const unsubscribe = adapter
      ?.hook({ document, captures: hub })
      .subscribe(listener);
    hub.emit({
      adapterId: "youtube",
      format: "youtube-json3",
      url: "https://www.youtube.com/api/timedtext?fmt=json3",
      body: JSON.stringify({
        events: [{ tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: "Hello" }] }],
      }),
    });
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({
        adapterId: "youtube",
        cues: [{ id: "1", start: 0, end: 1, text: "Hello" }],
      }),
    );
    unsubscribe?.();
  });

  it("anchors Twitter Spaces captions to an audio timeline", () => {
    document.body.innerHTML = "<audio></audio>";
    const adapter = matchingSubtitleAdapters("https://x.com/i/spaces/1").find(
      (candidate) => candidate.id === "twitter",
    );
    const hub = new SubtitleCaptureHub();
    const listener = vi.fn();
    const unsubscribe = adapter
      ?.hook({ document, captures: hub })
      .subscribe(listener);
    hub.emit({
      adapterId: "twitter",
      format: "webvtt",
      url: "https://video.twimg.com/caption.vtt",
      body: "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHello\n",
    });
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ media: document.querySelector("audio") }),
    );
    unsubscribe?.();
  });

  it("reads WebVTT-shaped TextTrack cues", () => {
    const cues = textTrackCues({
      cues: {
        0: { id: "a", startTime: 1, endTime: 2, text: "Hello" },
        length: 1,
      } as unknown as TextTrackCueList,
    });
    expect(cues).toEqual([{ id: "a", start: 1, end: 2, text: "Hello" }]);
  });

  it.each([
    ["netflix", "https://www.netflix.com/watch/1", "ttml", ttmlFixture],
    ["primevideo", "https://www.primevideo.com/detail/1", "ttml", ttmlFixture],
    ["disneyplus", "https://www.disneyplus.com/video/1", "auto", webVttFixture],
    ["hbomax", "https://play.max.com/video/1", "auto", webVttFixture],
    ["hulu", "https://www.hulu.com/watch/1", "auto", webVttFixture],
  ] as const)(
    "parses a captured streaming fixture for %s",
    (adapterId, pageUrl, format, body) => {
      expectCapturedFixture(adapterId, pageUrl, format, body);
    },
  );

  it.each([
    ["coursera", "https://www.coursera.org/learn/test"],
    ["udemy", "https://www.udemy.com/course/test"],
    ["edx", "https://courses.edx.org/courses/test"],
    ["khanacademy", "https://www.khanacademy.org/math"],
    ["ted", "https://www.ted.com/talks/test"],
    ["vimeo", "https://vimeo.com/123"],
    ["linkedin-learning", "https://www.linkedin.com/learning/test"],
  ] as const)(
    "parses a captured course fixture for %s",
    (adapterId, pageUrl) => {
      expectCapturedFixture(adapterId, pageUrl, "auto", webVttFixture);
    },
  );

  it.each([
    ["twitter", "https://x.com/i/spaces/1"],
    ["facebook", "https://www.facebook.com/watch/1"],
    ["dailymotion", "https://www.dailymotion.com/video/1"],
  ] as const)(
    "parses a captured social fixture for %s",
    (adapterId, pageUrl) => {
      expectCapturedFixture(adapterId, pageUrl, "auto", webVttFixture);
    },
  );

  it("parses a captured Bilibili JSON fixture", () => {
    expectCapturedFixture(
      "bilibili",
      "https://www.bilibili.com/video/BV1",
      "bilibili-json",
      bilibiliFixture,
    );
  });

  describe("ported video subtitle adapters", () => {
    it("wires 160+ ported adapters with unique IDs before generic-track", () => {
      expect(PORTED_SUBTITLE_SPECS.length).toBeGreaterThanOrEqual(160);
      expect(SUBTITLE_ADAPTERS.length).toBe(38 + PORTED_SUBTITLE_SPECS.length);
      expect(SUBTITLE_ADAPTERS[SUBTITLE_ADAPTERS.length - 1]?.id).toBe(
        "generic-track",
      );

      const ids = new Set<string>();
      for (const adapter of SUBTITLE_ADAPTERS) {
        expect(ids.has(adapter.id), `duplicate adapter id: ${adapter.id}`).toBe(
          false,
        );
        ids.add(adapter.id);
      }
    });

    it("compiles every capture pattern regex and validates every mount CSS selector", () => {
      for (const adapter of SUBTITLE_ADAPTERS) {
        for (const pattern of adapter.capturePatterns) {
          expect(
            () => new RegExp(pattern.urlPattern, "i"),
            `invalid urlPattern on ${adapter.id}: ${pattern.urlPattern}`,
          ).not.toThrow();
        }
        const mount = adapter.mountConfig;
        if (!mount) continue;
        for (const [key, sel] of [
          ["videoSelector", mount.videoSelector],
          ["containerSelector", mount.containerSelector],
          ["controlBarSelector", mount.controlBarSelector],
          ["insertBeforeSelector", mount.insertBeforeSelector],
        ] as const) {
          if (!sel) continue;
          expect(sel, `${adapter.id}.${key}`).not.toMatch(/->|<-|immersive/i);
          expect(
            () => document.querySelector(sel),
            `invalid CSS selector on ${adapter.id}.${key}: ${sel}`,
          ).not.toThrow();
        }
      }
    });

    it.each([
      ["https://us02web.zoom.us/rec/play/abc", "zoom-asu"],
      ["https://tv.apple.com/us/episode/test/1", "tv.apple"],
      ["https://www.bbc.co.uk/iplayer/episode/m001", "bbc-iplayer"],
      ["https://www.ardmediathek.de/video/test/1", "ardmediathek"],
      ["https://www.iqiyi.com/v_12345.html", "iqiyi-mainland-vod"],
      ["https://www.youtube-nocookie.com/embed/abc", "youtube-subtitle"],
      ["https://courses.learn.mit.edu/courses/test", "ported-edx"],
      ["https://www.peacocktv.com/watch/playback/1", "common-vtt"],
      ["https://www.paramountplus.com/shows/video/1", "paramountplus"],
      ["https://frontendmasters.com/courses/test/", "frontendmasters"],
      ["https://www.tiktok.com/@user/video/12345", "tiktok"],
      ["https://laracasts.com/series/test/episodes/1", "laracasts.com"],
    ])("matches ported video site %s with %s", (url, expectedId) => {
      const matched = matchingSubtitleAdapters(url).map((a) => a.id);
      expect(matched).toContain(expectedId);
    });

    it("enforces path filters on path-scoped ported adapters", () => {
      expect(
        matchingSubtitleAdapters("https://us02web.zoom.us/j/12345").map(
          (a) => a.id,
        ),
      ).not.toContain("zoom-asu");
      expect(
        matchingSubtitleAdapters("https://www.iqiyi.com/manhua/detail_1.html").map(
          (a) => a.id,
        ),
      ).not.toContain("iqiyi-mainland-vod");
    });

    it("captures and parses WebVTT subtitles through a ported adapter", () => {
      expectCapturedFixture(
        "frontendmasters",
        "https://frontendmasters.com/courses/test/",
        "auto",
        webVttFixture,
      );
    });

    it("hardens TikTok, Viu, mgtv, Video.js/Billboard selectors, and deduplicates overlapping hosts", () => {
      const tiktok = PORTED_SUBTITLE_SPECS.find((s) => s.id === "tiktok");
      expect(tiktok?.urlPattern).toBeTruthy();
      const tiktokRe = new RegExp(tiktok!.urlPattern!, "i");
      expect(
        tiktokRe.test(
          "https://v16m-webapp.tiktokcdn-us.com/abc/video/tos/useast2a/v09044.mp4",
        ),
      ).toBe(false);
      expect(
        tiktokRe.test("https://v16m-webapp.tiktokcdn.com/caption/en.vtt?sig=1"),
      ).toBe(true);
      expect(
        tiktokRe.test("https://www.tiktok.com/api/subtitle/get?item_id=123"),
      ).toBe(true);

      const viu = PORTED_SUBTITLE_SPECS.find((s) => s.id === "viu");
      expect(viu?.urlPattern).toBeTruthy();
      const viuRe = new RegExp(viu!.urlPattern!, "i");
      expect(
        viuRe.test("https://d123.cloudfront.net/video/chunk01.ts"),
      ).toBe(false);
      expect(
        viuRe.test("https://d123.cloudfront.net/images/poster.jpg"),
      ).toBe(false);
      expect(
        viuRe.test("https://d123.cloudfront.net/media/ep1.vtt?token=1"),
      ).toBe(true);
      expect(
        viuRe.test("https://d123.cloudfront.net/subtitle/en_track"),
      ).toBe(true);

      for (const id of [
        "servicenow",
        "smartpoly.teachable.com",
        "themotionmagic",
        "billboard-com",
      ]) {
        const spec = PORTED_SUBTITLE_SPECS.find((s) => s.id === id);
        expect(spec?.mount?.containerSelector, id).toBeTruthy();
        expect(spec?.mount?.containerSelector, id).not.toContain(".vjs-tech");
        expect(spec?.mount?.containerSelector, id).not.toMatch(/^video\[/i);
      }

      const mgtv = PORTED_SUBTITLE_SPECS.find((s) => s.id === "mgtv");
      expect(mgtv?.mount?.containerSelector).toBe(".container");

      const nonGenericIds = (url: string) =>
        matchingSubtitleAdapters(url)
          .map((a) => a.id)
          .filter((id) => id !== "generic-track");
      expect(
        nonGenericIds("https://anthropic.skilljar.com/course/intro"),
      ).toEqual(["anthropic-course"]);
      expect(
        nonGenericIds("https://www.bbc.co.uk/iplayer/episode/m001"),
      ).toEqual(["bbc-iplayer"]);
      expect(
        nonGenericIds("https://www.gagaoolala.com/en/verticals/watch/123"),
      ).toEqual(["gagaoolala-verticals"]);
      expect(
        nonGenericIds("https://www.gagaoolala.com/en/videos/123"),
      ).toEqual(["gagaoolala"]);
    });
  });

  describe("parser hardening, storyboard filtering, and metadata", () => {
    it("parses Netflix TTML tickRate t timestamps with safe fallback", () => {
      expect(parseTimestamp("15000000t", 30, 10_000_000)).toBe(1.5);
      const ttml = `<?xml version="1.0" encoding="utf-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:tickRate="10000000">
  <body><div>
    <p begin="10000000t" end="35000000t">Netflix tick cue</p>
  </div></body>
</tt>`;
      expect(parseTtml(ttml)).toEqual([
        { id: "1", start: 1, end: 3.5, text: "Netflix tick cue" },
      ]);

      const invalidTickTtml = `<?xml version="1.0" encoding="utf-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:tickRate="0">
  <body><div>
    <p begin="20000000t" end="40000000t">Fallback tick cue</p>
  </div></body>
</tt>`;
      expect(parseTtml(invalidTickTtml)).toEqual([
        { id: "1", start: 2, end: 4, text: "Fallback tick cue" },
      ]);
    });

    it("cleans WebVTT cue tags and HTML entities in WebVTT and TextTrack cues", () => {
      expect(
        cleanSubtitleText(
          "<v Alice><c.colorE5E5E5>Tom &amp; Jerry</c><00:00:01.250> <i>&lt;3</i>&nbsp;&apos;hi&apos; &quot;ok&quot; &#39;yo&#39;</v>",
        ),
      ).toBe(`Tom & Jerry <3 'hi' "ok" 'yo'`);

      const vtt = `WEBVTT

00:00:01.000 --> 00:00:03.000
<c>Hello</c><00:00:01.500> &amp; <b>world</b>
`;
      expect(parseWebVtt(vtt)).toEqual([
        {
          id: undefined,
          start: 1,
          end: 3,
          text: "Hello & world",
          settings: undefined,
        },
      ]);

      const trackCues = textTrackCues({
        cues: {
          0: {
            id: "1",
            startTime: 1,
            endTime: 2,
            text: "<i>Rock &amp; Roll</i>",
          },
          length: 1,
        } as unknown as TextTrackCueList,
      });
      expect(trackCues).toEqual([
        { id: "1", start: 1, end: 2, text: "Rock & Roll" },
      ]);
    });

    it("defaults missing YouTube json3 dDurationMs and clamps overlapping cue ends", () => {
      const cues = parseYouTubeJson3({
        events: [
          { tStartMs: 1000, dDurationMs: 5000, segs: [{ utf8: "First line" }] },
          { tStartMs: 2500, segs: [{ utf8: "Second line" }] },
          { tStartMs: 4000, segs: [{ utf8: "Final line" }] },
        ],
      });
      expect(cues).toEqual([
        { id: "1", start: 1, end: 2.5, text: "First line" },
        { id: "2", start: 2.5, end: 4, text: "Second line" },
        { id: "3", start: 4, end: 6, text: "Final line" },
      ]);
    });

    it("rejects storyboard/thumbnail VTTs by URL and cue content", () => {
      expect(isStoryboardVttUrl("https://cdn.test/thumbnails.vtt?v=1")).toBe(
        true,
      );
      expect(isStoryboardVttUrl("https://cdn.test/storyboard_01.vtt")).toBe(
        true,
      );
      expect(isStoryboardVttUrl("https://cdn.test/sprite.vtt")).toBe(true);
      expect(isStoryboardVttUrl("https://cdn.test/trickplay.vtt")).toBe(true);
      expect(isStoryboardVttUrl("https://cdn.test/en.vtt")).toBe(false);

      const spriteVtt = `WEBVTT

00:00:00.000 --> 00:00:05.000
sprite01.jpg#xywh=0,0,160,90

00:00:05.000 --> 00:00:10.000
sprite01.webp#xywh=160,0,160,90
`;
      expect(parseWebVtt(spriteVtt)).toEqual([]);

      document.body.innerHTML = "<video></video>";
      const adapter = matchingSubtitleAdapters("https://vimeo.com/123").find(
        (a) => a.id === "vimeo",
      );
      const hub = new SubtitleCaptureHub();
      const listener = vi.fn();
      const unsub = adapter!.hook({ document, captures: hub }).subscribe(listener);
      hub.emit({
        adapterId: "vimeo",
        format: "auto",
        url: "https://cdn.vimeo.com/thumbs/storyboard.vtt",
        body: "WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nRegular text\n",
      });
      expect(listener).not.toHaveBeenCalled();
      unsub();
    });

    it("emits url, lang, isAsr, and isIncremental metadata on SubtitleCueTrack", () => {
      document.body.innerHTML = "<video></video>";
      const ytAdapter = matchingSubtitleAdapters(
        "https://www.youtube.com/watch?v=live1",
      ).find((a) => a.id === "youtube");
      const hub = new SubtitleCaptureHub();
      const listener = vi.fn();
      const unsub = ytAdapter!
        .hook({ document, captures: hub })
        .subscribe(listener);

      hub.emit({
        adapterId: "youtube",
        format: "youtube-json3",
        url: "https://www.youtube.com/api/timedtext?v=live1&lang=en&tlang=ja&kind=asr&sq=12",
        body: JSON.stringify({
          events: [{ tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: "Hi" }] }],
        }),
      });
      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({
          adapterId: "youtube",
          url: "https://www.youtube.com/api/timedtext?v=live1&lang=en&tlang=ja&kind=asr&sq=12",
          lang: "ja",
          isAsr: true,
          isIncremental: true,
        }),
      );
      unsub();

      const hlsAdapter = matchingSubtitleAdapters("https://vimeo.com/123").find(
        (a) => a.id === "vimeo",
      );
      const hlsListener = vi.fn();
      const unsubHls = hlsAdapter!
        .hook({ document, captures: hub })
        .subscribe(hlsListener);
      hub.emit({
        adapterId: "vimeo",
        format: "webvtt",
        url: "https://cdn.vimeo.com/hls/seg_003.vtt",
        body: "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nChunk\n",
      });
      expect(hlsListener).toHaveBeenCalledWith(
        expect.objectContaining({
          isIncremental: true,
          url: "https://cdn.vimeo.com/hls/seg_003.vtt",
        }),
      );
      unsubHls();
    });
  });

  describe("generic-track source and media selection", () => {
    it("preserves showing track mode, avoids loading non-default disabled tracks, and reads programmatic textTracks", () => {
      const video = document.createElement("video");
      const showingTrack = {
        kind: "subtitles",
        language: "en",
        mode: "showing" as TextTrackMode,
        cues: {
          0: { id: "c1", startTime: 0, endTime: 2, text: "Active cue" },
          length: 1,
        } as unknown as TextTrackCueList,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      } as unknown as TextTrack;

      const disabledTracks = Array.from({ length: 5 }, (_, idx) => {
        const el = document.createElement("track");
        el.kind = "subtitles";
        el.srclang = `lang${idx}`;
        const t = {
          kind: "subtitles",
          language: `lang${idx}`,
          mode: "disabled" as TextTrackMode,
          cues: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        };
        Object.defineProperty(el, "track", { value: t, configurable: true });
        video.append(el);
        return t;
      });

      const programmaticList = {
        0: showingTrack,
        length: 1,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
      Object.defineProperty(video, "textTracks", {
        value: programmaticList,
        configurable: true,
      });
      document.body.append(video);

      const generic = SUBTITLE_ADAPTERS.find((a) => a.id === "generic-track")!;
      const listener = vi.fn();
      const unsub = generic
        .hook({ document, captures: new SubtitleCaptureHub() })
        .subscribe(listener);

      expect(showingTrack.mode).toBe("showing");
      for (const disabled of disabledTracks) {
        expect(disabled.mode).toBe("disabled");
      }
      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({
          adapterId: "generic-track",
          media: video,
          lang: "en",
          cues: [{ id: "c1", start: 0, end: 2, text: "Active cue" }],
        }),
      );
      unsub();
    });

    it("loads only the default disabled track when no track is showing and restores mode on dispose", () => {
      const video = document.createElement("video");
      const nonDefault = document.createElement("track");
      nonDefault.kind = "subtitles";
      const nonDefaultTrack = {
        kind: "subtitles",
        language: "fr",
        mode: "disabled" as TextTrackMode,
        cues: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
      Object.defineProperty(nonDefault, "track", {
        value: nonDefaultTrack,
        configurable: true,
      });

      const defaultEl = document.createElement("track");
      defaultEl.kind = "captions";
      defaultEl.default = true;
      defaultEl.srclang = "ja";
      const defaultTrack = {
        kind: "captions",
        language: "ja",
        mode: "disabled" as TextTrackMode,
        cues: {
          0: { id: "d1", startTime: 1, endTime: 3, text: "Default cue" },
          length: 1,
        } as unknown as TextTrackCueList,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
      Object.defineProperty(defaultEl, "track", {
        value: defaultTrack,
        configurable: true,
      });
      video.append(nonDefault, defaultEl);
      document.body.append(video);

      const generic = SUBTITLE_ADAPTERS.find((a) => a.id === "generic-track")!;
      const listener = vi.fn();
      const unsub = generic
        .hook({ document, captures: new SubtitleCaptureHub() })
        .subscribe(listener);

      expect(nonDefaultTrack.mode).toBe("disabled");
      expect(defaultTrack.mode).toBe("hidden");
      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({
          adapterId: "generic-track",
          lang: "ja",
        }),
      );
      unsub();
      expect(defaultTrack.mode).toBe("disabled");
    });

    it("prefers the visible, actively playing video over paused or off-screen feed videos", () => {
      const offscreenVideo = document.createElement("video");
      const pausedVideo = document.createElement("video");
      const playingVideo = document.createElement("video");

      offscreenVideo.getBoundingClientRect = () =>
        ({
          top: -900,
          bottom: -100,
          left: 0,
          right: 1280,
          width: 1280,
          height: 800,
          x: 0,
          y: -900,
          toJSON: () => ({}),
        }) as DOMRect;
      pausedVideo.getBoundingClientRect = () =>
        ({
          top: 0,
          bottom: 720,
          left: 0,
          right: 1280,
          width: 1280,
          height: 720,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect;
      playingVideo.getBoundingClientRect = () =>
        ({
          top: 50,
          bottom: 550,
          left: 100,
          right: 500,
          width: 400,
          height: 500,
          x: 100,
          y: 50,
          toJSON: () => ({}),
        }) as DOMRect;

      Object.defineProperty(pausedVideo, "paused", { value: true });
      Object.defineProperty(pausedVideo, "readyState", { value: 4 });
      Object.defineProperty(playingVideo, "paused", { value: false });
      Object.defineProperty(playingVideo, "ended", { value: false });
      Object.defineProperty(playingVideo, "readyState", { value: 4 });

      document.body.append(offscreenVideo, pausedVideo, playingVideo);
      expect(largestMedia(document)).toBe(playingVideo);
    });
  });

  describe("interceptor relative URL, binary XHR, and bridgeId isolation", () => {
    it("resolves relative fetch URLs, skips non-OK responses, and ignores stale bridgeId dispose", async () => {
      const originalFetch = window.fetch;
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("missing")) {
          return new Response("Not Found", { status: 404 });
        }
        return new Response("WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHi\n", {
          status: 200,
        });
      });
      window.fetch = fetchMock as typeof window.fetch;
      const postSpy = vi.spyOn(window, "postMessage");
      const dispose = installMainWorldInterceptor(window);
      try {
        window.dispatchEvent(
          new MessageEvent("message", {
            source: window,
            data: {
              source: "imt-subtitle-content",
              type: "configure",
              bridgeId: "bridge-new",
              patterns: [
                {
                  adapterId: "test",
                  urlPattern: "^https?://[^/]+/subs/.*\\.vtt$",
                  format: "webvtt",
                },
              ],
            },
          }),
        );

        // Stale dispose from an older bridge must not kill the active interceptor.
        window.dispatchEvent(
          new MessageEvent("message", {
            source: window,
            data: {
              source: "imt-subtitle-content",
              type: "dispose",
              bridgeId: "bridge-old",
            },
          }),
        );

        await window.fetch("/subs/missing.vtt");
        await Promise.resolve();
        expect(postSpy).not.toHaveBeenCalledWith(
          expect.objectContaining({ type: "captured" }),
          "*",
        );

        await window.fetch("/subs/en.vtt");
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(postSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            source: "imt-subtitle-main",
            type: "captured",
            capture: expect.objectContaining({
              adapterId: "test",
              url: new URL("/subs/en.vtt", window.location.href).href,
            }),
          }),
          "*",
        );
      } finally {
        dispose();
        window.fetch = originalFetch;
      }
    });

    it("decodes arraybuffer and blob XHR responses without reading responseText", async () => {
      const originalOpen = XMLHttpRequest.prototype.open;
      const originalSend = XMLHttpRequest.prototype.send;
      const openStub = vi.fn();
      const sendStub = vi.fn();
      XMLHttpRequest.prototype.open = openStub as typeof XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.send = sendStub as typeof XMLHttpRequest.prototype.send;

      const postSpy = vi.spyOn(window, "postMessage");
      const dispose = installMainWorldInterceptor(window);
      try {
        window.dispatchEvent(
          new MessageEvent("message", {
            source: window,
            data: {
              source: "imt-subtitle-content",
              type: "configure",
              bridgeId: "bridge-xhr",
              patterns: [
                {
                  adapterId: "test",
                  urlPattern: "\\.vtt(?:$|[?#])",
                  format: "webvtt",
                },
              ],
            },
          }),
        );

        // ArrayBuffer XHR
        const abXhr = new XMLHttpRequest();
        Object.defineProperty(abXhr, "status", { value: 200 });
        Object.defineProperty(abXhr, "responseType", { value: "arraybuffer" });
        Object.defineProperty(abXhr, "response", {
          value: new TextEncoder().encode("WEBVTT\n\nArrayBuffer cue").buffer,
        });
        Object.defineProperty(abXhr, "responseText", {
          get() {
            throw new DOMException("InvalidStateError");
          },
        });
        abXhr.open("GET", "/captions/ab.vtt");
        abXhr.send();
        abXhr.dispatchEvent(new Event("load"));

        expect(postSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            type: "captured",
            capture: expect.objectContaining({
              body: "WEBVTT\n\nArrayBuffer cue",
            }),
          }),
          "*",
        );

        // Blob XHR
        const blobXhr = new XMLHttpRequest();
        Object.defineProperty(blobXhr, "status", { value: 200 });
        Object.defineProperty(blobXhr, "responseType", { value: "blob" });
        Object.defineProperty(blobXhr, "response", {
          value: { text: async () => "WEBVTT\n\nBlob cue" },
        });
        Object.defineProperty(blobXhr, "responseText", {
          get() {
            throw new DOMException("InvalidStateError");
          },
        });
        blobXhr.open("GET", "/captions/blob.vtt");
        blobXhr.send();
        blobXhr.dispatchEvent(new Event("load"));
        await new Promise((resolve) => setTimeout(resolve, 10));

        expect(postSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            type: "captured",
            capture: expect.objectContaining({
              body: "WEBVTT\n\nBlob cue",
            }),
          }),
          "*",
        );
      } finally {
        dispose();
        XMLHttpRequest.prototype.open = originalOpen;
        XMLHttpRequest.prototype.send = originalSend;
      }
    });
  });

  describe("built-in video rules coverage", () => {
    it("includes Netflix watch URLs and YouTube Kids / nocookie hosts", () => {
      const netflix = videoRules.find((r) => r.id === "ported-netflix");
      expect(netflix?.matches).toContain("*://www.netflix.com/watch*");

      const youtube = videoRules.find((r) => r.id === "ported-youtube");
      expect(youtube?.matches).toContain("*://*.youtubekids.com/*");
      expect(youtube?.matches).toContain("*://*.youtube-nocookie.com/*");
    });
  });
});

function expectCapturedFixture(
  adapterId: string,
  pageUrl: string,
  format: SubtitleNetworkFormat,
  body: string,
): void {
  document.body.innerHTML = "<video></video>";
  const adapter = matchingSubtitleAdapters(pageUrl).find(
    (candidate) => candidate.id === adapterId,
  );
  const hub = new SubtitleCaptureHub();
  const listener = vi.fn();
  const unsubscribe = adapter
    ?.hook({ document, captures: hub })
    .subscribe(listener);

  hub.emit({
    adapterId,
    format,
    url: `https://media.example.test/${adapterId}/captions`,
    body,
  });

  expect(listener).toHaveBeenCalledWith(
    expect.objectContaining({
      adapterId,
      cues: expect.arrayContaining([
        expect.objectContaining({ start: 1.24, end: 3.88 }),
      ]),
    }),
  );
  unsubscribe?.();
}
