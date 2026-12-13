import { afterEach, describe, expect, it, vi } from "vitest";

import {
  compileCapturePatterns,
  installMainWorldInterceptor,
  matchCapturePatterns,
} from "../../src/content/features/subtitle/interceptor";

const patterns = [
  {
    adapterId: "test",
    urlPattern: "\\.vtt(?:$|[?#])",
    format: "webvtt" as const,
  },
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("MAIN-world subtitle interceptor", () => {
  it("ignores invalid regexes and matches declared patterns", () => {
    const compiled = compileCapturePatterns([
      ...patterns,
      { adapterId: "bad", urlPattern: "[", format: "auto" },
    ]);
    expect(compiled).toHaveLength(1);
    expect(
      matchCapturePatterns("https://cdn.test/subs.vtt?x=1", compiled),
    ).toEqual(patterns);
  });

  it("copies matching fetch bodies without replacing the response", async () => {
    const fetchMock = vi.fn(async () => new Response("WEBVTT\n\n"));
    const originalFetch = window.fetch;
    window.fetch = fetchMock;
    const postMessage = vi.spyOn(window, "postMessage");
    const dispose = installMainWorldInterceptor(window);
    window.dispatchEvent(
      new MessageEvent("message", {
        source: window,
        data: { source: "imt-subtitle-content", type: "configure", patterns },
      }),
    );
    const response = await window.fetch("https://cdn.test/subs.vtt?x=1");
    expect(await response.text()).toBe("WEBVTT\n\n");
    await Promise.resolve();
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "imt-subtitle-main",
        type: "captured",
        capture: expect.objectContaining({
          adapterId: "test",
          body: "WEBVTT\n\n",
        }),
      }),
      "*",
    );
    dispose();
    window.fetch = originalFetch;
  });

  it("handles probe-youtube-captions in main-world by fetching ytInitialPlayerResponse captionTracks once", async () => {
    const json3Body = JSON.stringify({
      events: [{ tStartMs: 0, dDurationMs: 1500, segs: [{ utf8: "Hello YT" }] }],
    });
    const fetchMock = vi.fn(async () => new Response(json3Body, { status: 200 }));
    const originalFetch = window.fetch;
    window.fetch = fetchMock;
    const ytWin = window as unknown as {
      ytInitialPlayerResponse?: unknown;
      __imtSubtitleInterceptorDispose?: () => void;
      __imtYouTubeCaptionProbeDispose?: () => void;
    };
    ytWin.ytInitialPlayerResponse = {
      videoDetails: { videoId: "probeVid1" },
      captions: {
        playerCaptionsTracklistRenderer: {
          captionTracks: [
            {
              baseUrl: "https://www.youtube.com/api/timedtext?v=probeVid1&lang=en",
              languageCode: "en",
              vssId: ".en",
            },
          ],
        },
      },
    };
    const postMessage = vi.spyOn(window, "postMessage");

    vi.resetModules();
    await import("../../src/content/features/subtitle/main-world");

    window.dispatchEvent(
      new MessageEvent("message", {
        source: window,
        data: {
          source: "imt-subtitle-content",
          type: "probe-youtube-captions",
          videoId: "probeVid1",
        },
      }),
    );

    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://www.youtube.com/api/timedtext?v=probeVid1&lang=en&fmt=json3",
      { credentials: "same-origin" },
    );
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "imt-subtitle-main",
        type: "captured",
        capture: expect.objectContaining({
          adapterId: "youtube",
          format: "auto",
          body: json3Body,
        }),
      }),
      "*",
    );

    window.dispatchEvent(
      new MessageEvent("message", {
        source: window,
        data: { source: "imt-subtitle-content", type: "dispose" },
      }),
    );
    delete ytWin.ytInitialPlayerResponse;
    window.fetch = originalFetch;
  });

  it("queues a different videoId probe while another probe is in flight and runs it immediately in finally", async () => {
    const body1 = JSON.stringify({
      events: [{ tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: "First video" }] }],
    });
    const body2 = JSON.stringify({
      events: [{ tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: "Second video" }] }],
    });
    let resolveFirstFetch!: (resp: Response) => void;
    const firstFetchPromise = new Promise<Response>((resolve) => {
      resolveFirstFetch = resolve;
    });
    const fetchMock = vi.fn((url: string) => {
      if (url.includes("probeQueue1")) return firstFetchPromise;
      return Promise.resolve(new Response(body2, { status: 200 }));
    });
    const originalFetch = window.fetch;
    window.fetch = fetchMock as unknown as typeof window.fetch;

    const ytWin = window as unknown as {
      ytInitialPlayerResponse?: unknown;
    };
    ytWin.ytInitialPlayerResponse = {
      videoDetails: { videoId: "probeQueue1" },
      captions: {
        playerCaptionsTracklistRenderer: {
          captionTracks: [
            {
              baseUrl: "https://www.youtube.com/api/timedtext?v=probeQueue1&lang=en",
              languageCode: "en",
              vssId: ".en",
            },
          ],
        },
      },
    };
    const postMessage = vi.spyOn(window, "postMessage");

    vi.resetModules();
    await import("../../src/content/features/subtitle/main-world");

    // Start probe 1 (remains in flight)
    window.dispatchEvent(
      new MessageEvent("message", {
        source: window,
        data: {
          source: "imt-subtitle-content",
          type: "probe-youtube-captions",
          videoId: "probeQueue1",
        },
      }),
    );

    // Switch player metadata to video 2 and request probe 2 while probe 1 is still in flight
    ytWin.ytInitialPlayerResponse = {
      videoDetails: { videoId: "probeQueue2" },
      captions: {
        playerCaptionsTracklistRenderer: {
          captionTracks: [
            {
              baseUrl: "https://www.youtube.com/api/timedtext?v=probeQueue2&lang=en",
              languageCode: "en",
              vssId: ".en",
            },
          ],
        },
      },
    };
    window.dispatchEvent(
      new MessageEvent("message", {
        source: window,
        data: {
          source: "imt-subtitle-content",
          type: "probe-youtube-captions",
          videoId: "probeQueue2",
        },
      }),
    );

    // Complete probe 1; queued probe 2 must run immediately in finally
    resolveFirstFetch(new Response(body1, { status: 200 }));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "imt-subtitle-main",
        type: "probe-youtube-captions-result",
        videoId: "probeQueue1",
        found: true,
      }),
      "*",
    );
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "imt-subtitle-main",
        type: "probe-youtube-captions-result",
        videoId: "probeQueue2",
        found: true,
      }),
      "*",
    );

    window.dispatchEvent(
      new MessageEvent("message", {
        source: window,
        data: { source: "imt-subtitle-content", type: "dispose" },
      }),
    );
    delete ytWin.ytInitialPlayerResponse;
    window.fetch = originalFetch;
  });
});
