import { afterEach, describe, expect, it, vi } from "vitest";

import { initVideoAsrOverlay } from "../../src/content/features/subtitle/asr-overlay";

describe("Twitter/X native control-bar subtitle button docking", () => {
  const originalLocation = window.location;

  afterEach(() => {
    Object.defineProperty(window, "location", {
      value: originalLocation,
      configurable: true,
      writable: true,
    });
    document.body.innerHTML = "";
  });

  function setHostname(hostname: string): void {
    Object.defineProperty(window, "location", {
      value: new URL(`https://${hostname}/kokoaxfkd`),
      configurable: true,
      writable: true,
    });
  }

  it("docks a 36x36 circular icon button between Volume and Settings in X's group/controls bar, mounts menuPortal inside X's hover wrapper, stays dormant when X unmounts right controls, and skips silent tweet_video GIFs", async () => {
    setHostname("x.com");

    // Outer X hover wrapper (depth 2: holds React onPointerMove/onPointerLeave with isolation: auto)
    const hoverWrapper = document.createElement("div");
    hoverWrapper.className = "relative overflow-hidden rounded-md";
    const midWrapper = document.createElement("div");
    midWrapper.className = "w-full";

    // 1. Real X video player with Tailwind `group/controls` bar
    const player = document.createElement("div");
    player.className =
      "relative isolate z-0 flex aspect-video h-full w-full overflow-hidden bg-black tabular-nums";
    const video = document.createElement("video");
    video.src = "blob:https://x.com/11111111-2222-3333-4444-555555555555";
    const boxRect = {
      x: 0,
      y: 0,
      width: 518,
      height: 291,
      top: 0,
      left: 0,
      right: 518,
      bottom: 291,
      toJSON: () => ({}),
    };
    vi.spyOn(video, "getBoundingClientRect").mockReturnValue(boxRect);
    vi.spyOn(player, "getBoundingClientRect").mockReturnValue(boxRect);
    vi.spyOn(midWrapper, "getBoundingClientRect").mockReturnValue(boxRect);
    vi.spyOn(hoverWrapper, "getBoundingClientRect").mockReturnValue(boxRect);

    const controls = document.createElement("div");
    controls.className =
      "group/controls @container/controls relative flex min-w-0 grow flex-col px-1 pb-2 pointer-events-auto";
    const iconRow = document.createElement("div");
    iconRow.className = "flex";

    const volWrap = document.createElement("div");
    volWrap.className = "flex items-center";
    volWrap.innerHTML =
      '<button type="button"><svg data-icon="icon-sound-off"></svg></button>';

    const settingsBtn = document.createElement("button");
    settingsBtn.type = "button";
    settingsBtn.innerHTML = '<svg data-icon="icon-settings"></svg>';

    const expandBtn = document.createElement("button");
    expandBtn.type = "button";
    expandBtn.innerHTML = '<svg data-icon="icon-expand"></svg>';

    iconRow.append(volWrap, settingsBtn, expandBtn);
    controls.append(iconRow);
    player.append(video, controls);
    midWrapper.append(player);
    hoverWrapper.append(midWrapper);

    // 2. Silent Twitter animated GIF (`tweet_video`) that must NOT get a subtitle button
    const gifWrap = document.createElement("div");
    const gifVideo = document.createElement("video");
    gifVideo.src = "https://video.twimg.com/tweet_video/HaYZ41YaIAAmW8y.mp4";
    vi.spyOn(gifVideo, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 320,
      width: 518,
      height: 518,
      top: 320,
      left: 0,
      right: 518,
      bottom: 838,
      toJSON: () => ({}),
    });
    gifWrap.append(gifVideo);

    document.body.append(hoverWrapper, gifWrap);

    const dispose = initVideoAsrOverlay({
      enabled: true,
      hasAsrConfigured: true,
      onTrackReady: () => undefined,
    });

    try {
      const hosts = document.querySelectorAll('[data-byok="video-asr-btn"]');
      expect(hosts).toHaveLength(1);
      const host = hosts[0] as HTMLElement;
      expect(host.dataset.dock).toBe("control-bar");
      expect(host.dataset.playerTheme).toBe("twitter");
      expect(host.parentElement).toBe(iconRow);
      expect(host.nextElementSibling).toBe(settingsBtn);
      expect(host.style.width).toBe("36px");
      expect(host.style.height).toBe("36px");
      expect(host.style.pointerEvents).toBe("inherit");

      // Portal must remain on document.documentElement so X's virtualized timeline
      // transform (`translateY(...)` on cellInnerDiv) never shifts or clips `position: fixed`!
      const portal = document.querySelector(
        '[data-byok="video-asr-menu-portal"]',
      );
      expect(portal?.parentElement).toBe(document.documentElement);

      // Opening the hover menu and moving pointer to menuPortal must suppress X's pointerleave!
      const leaveSpy = vi.fn();
      hoverWrapper.addEventListener("pointerleave", leaveSpy);
      host.dispatchEvent(new MouseEvent("mouseenter", { bubbles: false }));
      hoverWrapper.dispatchEvent(
        new MouseEvent("pointerleave", {
          bubbles: false,
          relatedTarget: portal,
        }),
      );
      expect(leaveSpy).not.toHaveBeenCalled();

      // Simulate X unmounting right-hand iconRow when idle: must NOT downgrade to floating pill!
      iconRow.remove();
      await new Promise((r) => setTimeout(r, 300));
      expect(
        document.querySelector('[data-byok="video-asr-btn"][data-dock="floating"]'),
      ).toBeNull();

      // Simulate X re-mounting iconRow on pointermove: must re-attach immediately (0ms)!
      controls.append(iconRow);
      await Promise.resolve();
      const remounted = document.querySelector(
        '[data-byok="video-asr-btn"]',
      ) as HTMLElement | null;
      expect(remounted).not.toBeNull();
      expect(remounted?.dataset.dock).toBe("control-bar");
      expect(remounted?.parentElement).toBe(iconRow);
      expect(remounted?.nextElementSibling).toBe(settingsBtn);
    } finally {
      dispose();
    }
  });
});
