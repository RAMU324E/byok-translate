import { describe, expect, it, vi } from "vitest";

import {
  getCuratedVideoSiteMount,
  matchingSubtitleAdapters,
  SUBTITLE_ADAPTERS,
  SubtitleCaptureHub,
} from "./adapters";
import "./byok-video.js";

describe("curated v1 video site subtitle & ASR adapters", () => {
  it.each([
    ["https://hanime1.me/watch?v=12345", "hanime1"],
    ["https://www.iwara.tv/video/abc123", "iwara"],
    ["https://www.nicovideo.jp/watch/sm12345", "nicovideo"],
    ["https://ani.gamer.com.tw/animeVideo.php?sn=12345", "bahamut-ani"],
    ["https://www.pornhub.com/view_video.php?viewkey=abc", "pornhub"],
    ["https://www.xvideos.com/video123/test", "xvideos"],
    ["https://spankbang.com/abc/video/test", "spankbang"],
    ["https://jable.tv/videos/abc-123/", "jable"],
    ["https://missav.ws/en/abc-123", "missav"],
    ["https://missav.ai/ja/abc-123", "missav"],
    ["https://www.twitch.tv/videos/123456", "twitch"],
    ["https://kick.com/video/12345", "kick"],
    ["https://odysee.com/@channel/video", "odysee"],
    ["https://hianime.to/watch/anime-123", "hianime"],
    ["https://rule34video.com/video/12345/test/", "rule34video"],
    ["https://www.reddit.com/r/videos/comments/abc/title/", "reddit"],
    ["https://www.crunchyroll.com/watch/G12345/episode", "crunchyroll"],
    ["https://tver.jp/episodes/ep12345", "tver"],
    ["https://hstream.moe/hentai/episode-1", "hstream"],
    ["https://rumble.com/v12345-test.html", "rumble"],
    ["https://vk.com/video-12345_67890", "vk"],
    ["https://vkvideo.ru/video-12345_67890", "vk"],
  ])("matches %s to adapter %s with mount config", (url, expectedId) => {
    const matched = matchingSubtitleAdapters(url);
    const adapter = matched.find((a) => a.id === expectedId);
    expect(adapter).toBeDefined();
    expect(adapter?.mountConfig?.asrCompatible).toBe(true);
    expect(adapter?.mountConfig?.controlBarSelector).toBeTruthy();

    const mount = getCuratedVideoSiteMount(url);
    expect(mount?.controlBarSelector).toBe(adapter?.mountConfig?.controlBarSelector);
  });

  it("exposes at least 37 total subtitle adapters (17 core + 20 curated + generic-track)", () => {
    expect(SUBTITLE_ADAPTERS.length).toBeGreaterThanOrEqual(38);
  });

  it("captures and parses WebVTT subtitles on curated video adapters", () => {
    document.body.innerHTML =
      '<div class="plyr--video"><div class="plyr__video-wrapper"><video id="player"></video></div></div>';
    const adapter = matchingSubtitleAdapters("https://hanime1.me/watch?v=1").find(
      (a) => a.id === "hanime1",
    );
    expect(adapter).toBeDefined();

    const hub = new SubtitleCaptureHub();
    const listener = vi.fn();
    const unsubscribe = adapter!
      .hook({ document, captures: hub })
      .subscribe(listener);

    hub.emit({
      adapterId: "hanime1",
      format: "auto",
      url: "https://cdn.hanime1.me/subs/ep1.vtt",
      body: "WEBVTT\n\n00:00:01.000 --> 00:00:03.500\nHello world\n",
    });

    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({
        adapterId: "hanime1",
        media: document.querySelector("video#player"),
        cues: [expect.objectContaining({ start: 1, end: 3.5, text: "Hello world" })],
      }),
    );
    unsubscribe();
  });

  it("matches curated video sites and builds control-bar mount rules in BYOKVideo", () => {
    const byokVideo = (
      globalThis as unknown as {
        BYOKVideo: {
          CURATED_VIDEO_SITES: Array<{ id: string }>;
          matchCuratedVideoSite(host: string): { id: string; controlBarSelector: string } | null;
          buildGenericSubtitleRule(host: string): {
            siteId: string;
            quickButtonRule: { appendSelector: string };
          };
        };
      }
    ).BYOKVideo;

    expect(byokVideo.CURATED_VIDEO_SITES.length).toBeGreaterThanOrEqual(20);
    expect(byokVideo.matchCuratedVideoSite("ani.gamer.com.tw")?.id).toBe(
      "bahamut-ani",
    );
    expect(byokVideo.matchCuratedVideoSite("www.nicovideo.jp")?.id).toBe(
      "nicovideo",
    );
    expect(byokVideo.matchCuratedVideoSite("missav.ws")?.id).toBe("missav");

    const rule = byokVideo.buildGenericSubtitleRule("hanime1.me");
    expect(rule.siteId).toBe("hanime1");
    expect(rule.quickButtonRule.appendSelector).toBe(".plyr__controls");
  });

  it("ignores storyboard VTT captures on curated adapters and forbids video element containerSelectors", () => {
    document.body.innerHTML =
      '<div class="plyr--video"><div class="plyr__video-wrapper"><video id="player"></video></div></div>';
    const adapter = matchingSubtitleAdapters("https://hanime1.me/watch?v=1").find(
      (a) => a.id === "hanime1",
    )!;
    const hub = new SubtitleCaptureHub();
    const listener = vi.fn();
    const unsub = adapter.hook({ document, captures: hub }).subscribe(listener);

    hub.emit({
      adapterId: "hanime1",
      format: "auto",
      url: "https://cdn.hanime1.me/thumbs/preview_sprite.vtt",
      body: "WEBVTT\n\n00:00:00.000 --> 00:00:05.000\nthumb.jpg#xywh=0,0,160,90\n",
    });
    expect(listener).not.toHaveBeenCalled();
    unsub();

    for (const candidate of SUBTITLE_ADAPTERS) {
      const container = candidate.mountConfig?.containerSelector;
      if (!container) continue;
      expect(container, candidate.id).not.toContain(".vjs-tech");
      expect(container, candidate.id).not.toMatch(/^video\[/i);
    }
  });
});
