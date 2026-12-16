import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_SUBTITLE_CONFIG } from "../../src/shared/subtitle-types";
import {
  hexToRgba,
  SubtitleRenderer,
} from "../../src/content/features/subtitle/renderer";

afterEach(() => {
  document.body.replaceChildren();
  document
    .querySelectorAll('[data-imt="subtitle-overlay"]')
    .forEach((item) => item.remove());
});

function pointer(type: string, x: number, y: number): Event {
  const event = new MouseEvent(type, {
    bubbles: true,
    clientX: x,
    clientY: y,
    button: 0,
  });
  return event;
}

describe("SubtitleRenderer", () => {
  it("resizes paused captions with the player and preserves the configured size on drag and exit", () => {
    let resize!: () => void;
    const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { resize = callback; }
      observe() {}
      disconnect = disconnect;
    });
    const video = document.createElement("video");
    let rect = new DOMRect(0, 0, 640, 360);
    video.getBoundingClientRect = () => rect;
    const onStyleChange = vi.fn();
    const renderer = new SubtitleRenderer(video, DEFAULT_SUBTITLE_CONFIG, { onStyleChange });
    try {
      renderer.setCues([{ start: 0, end: 5, text: "Hi", translation: "你好" }]);
      const caption = renderer.host.shadowRoot!.querySelector<HTMLElement>(".caption")!;
      expect(caption.style.fontSize).toBe("18px");
      for (const [width, height, size] of [
        [1280, 720, 24], [1440, 810, 26], [1920, 1080, 32],
        [3840, 2160, 40], [1920, 540, 20], [360, 800, 18],
      ]) {
        rect = new DOMRect(0, 0, width, height);
        resize();
        expect(caption.style.fontSize).toBe(`${size}px`);
      }
      expect(onStyleChange).not.toHaveBeenCalled();
      caption.dispatchEvent(pointer("pointerdown", 10, 20));
      window.dispatchEvent(pointer("pointermove", 13, 22));
      window.dispatchEvent(pointer("pointerup", 13, 22));
      expect(onStyleChange).toHaveBeenCalledWith(expect.objectContaining({ fontSize: 24 }));
      renderer.updateStyle({ autoScaleFont: false, fontSize: 30 });
      expect(caption.style.fontSize).toBe("30px");
      rect = new DOMRect(0, 0, 1920, 1080);
      resize();
      expect(caption.style.fontSize).toBe("30px");
      renderer.updateStyle({ autoScaleFont: true });
      expect(caption.style.fontSize).toBe("40px");
      rect = new DOMRect(0, 0, 1280, 720);
      resize();
      expect(caption.style.fontSize).toBe("30px");
    } finally {
      renderer.dispose();
      vi.unstubAllGlobals();
    }
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("keeps the base font size for audio and unmeasured video", () => {
    for (const media of [document.createElement("audio"), document.createElement("video")]) {
      const renderer = new SubtitleRenderer(media, DEFAULT_SUBTITLE_CONFIG);
      expect(renderer.host.shadowRoot!.querySelector<HTMLElement>(".caption")!.style.fontSize).toBe("24px");
      renderer.dispose();
    }
  });

  it("renders display modes inside a shadow root and hides native tracks", () => {
    const video = document.createElement("video");
    document.body.append(video);
    const nativeTrack = { mode: "showing" as TextTrackMode };
    Object.defineProperty(video, "textTracks", {
      configurable: true,
      value: { 0: nativeTrack, length: 1 },
    });
    const renderer = new SubtitleRenderer(video, DEFAULT_SUBTITLE_CONFIG, {
      experimental: true,
      experimentalLabel: "实验性字幕适配",
    });
    renderer.setCues([
      { start: 0, end: 2, text: "Hello", translation: "你好" },
    ]);
    renderer.renderAt(1);
    const root = renderer.host.shadowRoot;
    expect(root?.querySelector(".source")?.textContent).toBe("Hello");
    expect(root?.querySelector(".translation")?.textContent).toBe("你好");
    expect(root?.querySelector(".badge")?.textContent).toBe("实验性字幕适配");
    expect(nativeTrack.mode).toBe("hidden");

    renderer.updateStyle({ mode: "source-only" });
    expect((root?.querySelector(".translation") as HTMLElement).hidden).toBe(
      true,
    );
    renderer.dispose();
    expect(nativeTrack.mode).toBe("showing");
  });

  it("persists drag offsets after pointer release", () => {
    const video = document.createElement("video");
    document.body.append(video);
    const onStyleChange = vi.fn();
    const renderer = new SubtitleRenderer(video, DEFAULT_SUBTITLE_CONFIG, {
      onStyleChange,
    });
    const caption = renderer.host.shadowRoot?.querySelector(".caption");
    caption?.dispatchEvent(pointer("pointerdown", 10, 20));
    window.dispatchEvent(pointer("pointermove", 25, 45));
    window.dispatchEvent(pointer("pointerup", 25, 45));
    expect(onStyleChange).toHaveBeenCalledWith(
      expect.objectContaining({ offsetX: 15, offsetY: 25 }),
    );
    renderer.dispose();
  });

  it("converts configured background colors", () => {
    expect(hexToRgba("#080808", 0.75)).toBe("rgba(8, 8, 8, 0.75)");
  });

  it("renders overlapping multi-speaker cues together", () => {
    const video = document.createElement("video");
    document.body.append(video);
    const renderer = new SubtitleRenderer(video, DEFAULT_SUBTITLE_CONFIG);
    renderer.setCues([
      { start: 0, end: 3, text: "Speaker A", translation: "说话人 A" },
      { start: 1, end: 4, text: "Speaker B", translation: "说话人 B" },
    ]);
    renderer.renderAt(1.5);
    const root = renderer.host.shadowRoot;
    expect(root?.querySelector(".source")?.textContent).toBe(
      "Speaker A\nSpeaker B",
    );
    expect(root?.querySelector(".translation")?.textContent).toBe(
      "说话人 A\n说话人 B",
    );
    renderer.dispose();
  });

  it("applies and clamps configurable maxWidth and hides native video::cue", () => {
    const video = document.createElement("video");
    document.body.append(video);
    const renderer = new SubtitleRenderer(video, {
      ...DEFAULT_SUBTITLE_CONFIG,
      maxWidth: 70,
    });
    try {
      const caption = renderer.host.shadowRoot!.querySelector<HTMLElement>(".caption")!;
      expect(caption.style.maxWidth).toBe("70%");

      renderer.updateStyle({ maxWidth: 120 });
      expect(caption.style.maxWidth).toBe("100%");

      renderer.updateStyle({ maxWidth: 20 });
      expect(caption.style.maxWidth).toBe("40%");

      const hideStyle = document.querySelector<HTMLStyleElement>(
        'style[data-imt="hide-native-captions"]',
      );
      expect(hideStyle?.textContent).toContain('video[data-imt-hide-cue="true"]::cue');
      expect(video.getAttribute("data-imt-hide-cue")).toBe("true");
    } finally {
      renderer.dispose();
    }
    expect(video.hasAttribute("data-imt-hide-cue")).toBe(false);
  });

  it("automatically lifts bottom subtitles above visible YouTube and generic control bars and lowers on autohide", async () => {
    const player = document.createElement("div");
    player.className = "html5-video-player";
    const video = document.createElement("video");
    video.getBoundingClientRect = () => new DOMRect(0, 0, 960, 540);
    const chromeBottom = document.createElement("div");
    chromeBottom.className = "ytp-chrome-bottom";
    chromeBottom.getBoundingClientRect = () => new DOMRect(0, 480, 960, 60);
    player.append(video, chromeBottom);
    document.body.append(player);

    // Initialize at top, then switch to bottom to confirm observers & clearance activate dynamically
    const renderer = new SubtitleRenderer(video, {
      ...DEFAULT_SUBTITLE_CONFIG,
      position: "top",
    });
    try {
      const caption = renderer.host.shadowRoot!.querySelector<HTMLElement>(".caption")!;
      expect(caption.style.top).toBe("8%");
      renderer.updateStyle({ position: "bottom" });
      // Controls visible (no ytp-autohide): 60px bar + 10px gap = 70px > 8% of 540px (43.2px)
      expect(caption.style.bottom).toBe("70px");

      // Dragged downward near bottom edge (offsetY = +35px -> resting 8.2px from bottom)
      // MUST still lift completely clear above the 70px control bar when controls are visible
      renderer.updateStyle({ offsetY: 35 });
      expect(caption.style.bottom).toBe("70px");
      expect(caption.style.transform).toBe("translate(-50%, 0px)");

      // Controls auto-hide -> smoothly returns to user's dragged position
      player.classList.add("ytp-autohide");
      await new Promise((r) => setTimeout(r, 40));
      expect(caption.style.bottom).toBe("8%");
      expect(caption.style.transform).toBe("translate(-50%, 35px)");

      // Controls reappear -> lifts back clear of control bar again
      player.classList.remove("ytp-autohide");
      await new Promise((r) => setTimeout(r, 40));
      expect(caption.style.bottom).toBe("70px");
      expect(caption.style.transform).toBe("translate(-50%, 0px)");

      // Dragged upward well above the control bar (offsetY = -80px -> resting 123.2px > 70px)
      // stays anchored at 8% without jumping unnecessarily higher
      renderer.updateStyle({ offsetY: -80 });
      expect(caption.style.bottom).toBe("8%");
      expect(caption.style.transform).toBe("translate(-50%, -80px)");

      // Switching to top position clears bottom avoidance
      renderer.updateStyle({ position: "top", offsetY: 0 });
      expect(caption.style.top).toBe("8%");
      expect(caption.style.bottom).toBe("");
    } finally {
      renderer.dispose();
    }
  });

  it("skips hidden generic control-bar candidates and remeasures after opacity transitionend", async () => {
    const wrap = document.createElement("div");
    wrap.getBoundingClientRect = () => new DOMRect(0, 0, 640, 360);
    const video = document.createElement("video");
    video.getBoundingClientRect = () => new DOMRect(0, 0, 640, 360);
    const hiddenControls = document.createElement("div");
    hiddenControls.className = "player-controls";
    hiddenControls.style.display = "none";
    const slider = document.createElement("div");
    slider.setAttribute("role", "slider");
    slider.style.opacity = "1";
    slider.getBoundingClientRect = () => new DOMRect(0, 300, 620, 24);
    wrap.append(video, hiddenControls, slider);
    document.body.append(wrap);

    const renderer = new SubtitleRenderer(video, DEFAULT_SUBTITLE_CONFIG);
    try {
      const caption = renderer.host.shadowRoot!.querySelector<HTMLElement>(".caption")!;
      // Found visible slider past hidden .player-controls: (360 - 300) + 10 = 70px
      expect(caption.style.bottom).toBe("70px");

      // Simulate CSS opacity transition finishing at 0 without class mutation
      slider.style.opacity = "0";
      slider.dispatchEvent(new Event("transitionend", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));
      expect(caption.style.bottom).toBe("8%");
    } finally {
      renderer.dispose();
    }
  });

  it("applies configurable verticalMargin and combines with control-bar clearance", async () => {
    const player = document.createElement("div");
    player.className = "html5-video-player";
    player.getBoundingClientRect = () => new DOMRect(0, 0, 800, 450);
    const video = document.createElement("video");
    video.getBoundingClientRect = () => new DOMRect(0, 0, 800, 450);
    const chromeBottom = document.createElement("div");
    chromeBottom.className = "ytp-chrome-bottom";
    chromeBottom.getBoundingClientRect = () => new DOMRect(0, 390, 800, 60);
    player.append(video, chromeBottom);
    document.body.append(player);

    const renderer = new SubtitleRenderer(video, {
      ...DEFAULT_SUBTITLE_CONFIG,
      verticalMargin: 2,
    });
    try {
      const caption = renderer.host.shadowRoot!.querySelector<HTMLElement>(".caption")!;
      // Low verticalMargin (2% = 9px) still lifts above visible 60px control bar (+10px gap = 70px)
      expect(caption.style.bottom).toBe("70px");

      // Controls auto-hide -> settles down to user's configured 2%
      player.classList.add("ytp-autohide");
      await new Promise((r) => setTimeout(r, 40));
      expect(caption.style.bottom).toBe("2%");

      // High verticalMargin (22% = 99px > 70px) stays at 22% even when controls reappear
      renderer.updateStyle({ verticalMargin: 22 });
      player.classList.remove("ytp-autohide");
      await new Promise((r) => setTimeout(r, 40));
      expect(caption.style.bottom).toBe("22%");

      // Out-of-range verticalMargin clamps to 0%–45% and applies to top position as well
      renderer.updateStyle({ verticalMargin: 80, position: "top" });
      expect(caption.style.top).toBe("45%");
      renderer.updateStyle({ verticalMargin: -10 });
      expect(caption.style.top).toBe("0%");
    } finally {
      renderer.dispose();
    }
  });

  it("supports mobile touch dragging with touch-action: none, pointer capture, and pointercancel revert", () => {
    const video = document.createElement("video");
    video.getBoundingClientRect = () => new DOMRect(0, 0, 640, 360);
    document.body.append(video);

    const onStyleChange = vi.fn();
    const renderer = new SubtitleRenderer(video, DEFAULT_SUBTITLE_CONFIG, {
      onStyleChange,
    });
    try {
      const sheetText = renderer.host.shadowRoot!.querySelector("style")!.textContent ?? "";
      expect(sheetText).toContain("touch-action: none");

      const caption = renderer.host.shadowRoot!.querySelector<HTMLElement>(".caption")!;
      const setCapture = vi.fn();
      const releaseCapture = vi.fn();
      caption.setPointerCapture = setCapture;
      caption.releasePointerCapture = releaseCapture;
      caption.hasPointerCapture = vi.fn(() => true);

      // Start touch drag with pointerId 7
      const down = new Event("pointerdown", { bubbles: true, cancelable: true }) as PointerEvent;
      Object.defineProperties(down, {
        button: { value: 0 },
        pointerId: { value: 7 },
        clientX: { value: 100 },
        clientY: { value: 200 },
      });
      caption.dispatchEvent(down);
      expect(setCapture).toHaveBeenCalledWith(7);
      // Below 4px threshold: does not activate dragging yet
      expect(caption.dataset.dragging).toBeUndefined();

      // Secondary finger (pointerId 8) is ignored
      const otherMove = new Event("pointermove", { bubbles: true }) as PointerEvent;
      Object.defineProperties(otherMove, {
        pointerId: { value: 8 },
        clientX: { value: 300 },
        clientY: { value: 100 },
      });
      window.dispatchEvent(otherMove);
      expect(caption.style.transform).toBe("translate(-50%, 0px)");

      // Active finger moves up 30px (past 4px threshold -> activates drag)
      const move = new Event("pointermove", { bubbles: true }) as PointerEvent;
      Object.defineProperties(move, {
        pointerId: { value: 7 },
        clientX: { value: 110 },
        clientY: { value: 170 },
      });
      window.dispatchEvent(move);
      expect(caption.dataset.dragging).toBe("true");
      expect(caption.style.transform).toBe("translate(-50%, -30px)");

      // Browser fires pointercancel -> reverts position, releases capture, does not persist
      const cancel = new Event("pointercancel", { bubbles: true }) as PointerEvent;
      Object.defineProperty(cancel, "pointerId", { value: 7 });
      window.dispatchEvent(cancel);
      expect(releaseCapture).toHaveBeenCalledWith(7);
      expect(caption.dataset.dragging).toBeUndefined();
      expect(caption.style.transform).toBe("translate(-50%, 0px)");
      expect(onStyleChange).not.toHaveBeenCalled();

      // Normal pointerup commits style
      caption.dispatchEvent(down);
      window.dispatchEvent(move);
      const up = new Event("pointerup", { bubbles: true }) as PointerEvent;
      Object.defineProperty(up, "pointerId", { value: 7 });
      window.dispatchEvent(up);
      expect(caption.dataset.dragging).toBeUndefined();
      expect(onStyleChange).toHaveBeenCalledWith(
        expect.objectContaining({ offsetX: 10, offsetY: -30 }),
      );
    } finally {
      renderer.dispose();
    }
  });

  it("clamps tall captions inside player at large verticalMargin and starts drag from displayed offset after resize", () => {
    const video = document.createElement("video");
    let hostHeight = 200;
    video.getBoundingClientRect = () => new DOMRect(0, 0, 640, hostHeight);
    document.body.append(video);

    const onStyleChange = vi.fn();
    const renderer = new SubtitleRenderer(
      video,
      {
        ...DEFAULT_SUBTITLE_CONFIG,
        position: "bottom",
        verticalMargin: 45,
      },
      { onStyleChange },
    );
    try {
      const caption = renderer.host.shadowRoot!.querySelector<HTMLElement>(".caption")!;
      // 120px tall caption in a 200px player at bottom: 45% (90px) would clip 10px at top -> pushed down by +10px
      caption.getBoundingClientRect = () => new DOMRect(0, 0, 300, 120);
      renderer.setCues([{ id: "1", start: 0, end: 10, text: "Line 1\nLine 2\nLine 3" }]);
      expect(caption.style.bottom).toBe("45%");
      expect(caption.style.transform).toBe("translate(-50%, 10px)");

      // Top-anchored caption shrunk from 720px to 360px with saved offsetY = -320 displays at -162px;
      // dragging downward by 100px must move immediately from -162px to -62px.
      hostHeight = 360;
      caption.getBoundingClientRect = () => new DOMRect(0, 0, 300, 40);
      renderer.setVisible(true);
      renderer.updateStyle({ position: "top", verticalMargin: 45, offsetY: -320 });
      expect(caption.style.transform).toBe("translate(-50%, -162px)");

      const down = new Event("pointerdown", { bubbles: true, cancelable: true }) as PointerEvent;
      Object.defineProperties(down, {
        button: { value: 0 },
        pointerId: { value: 3 },
        clientX: { value: 100 },
        clientY: { value: 100 },
      });
      const move = new Event("pointermove", { bubbles: true }) as PointerEvent;
      Object.defineProperties(move, {
        pointerId: { value: 3 },
        clientX: { value: 100 },
        clientY: { value: 200 },
      });
      const up = new Event("pointerup", { bubbles: true }) as PointerEvent;
      Object.defineProperty(up, "pointerId", { value: 3 });

      caption.dispatchEvent(down);
      window.dispatchEvent(move);
      expect(caption.style.transform).toBe("translate(-50%, -62px)");
      window.dispatchEvent(up);
      expect(onStyleChange).toHaveBeenCalledWith(
        expect.objectContaining({ offsetY: -62 }),
      );
    } finally {
      renderer.dispose();
    }
  });

  it("clears YouTube Delhi progress bar extending above chrome-bottom even on fade-in frame 1 and drags smoothly from lifted position", () => {
    const player = document.createElement("div");
    player.className = "html5-video-player ytp-delhi-modern";
    player.getBoundingClientRect = () => new DOMRect(0, 0, 1280, 720);
    const video = document.createElement("video");
    video.getBoundingClientRect = () => new DOMRect(0, 0, 1280, 720);
    const chromeBottom = document.createElement("div");
    chromeBottom.className = "ytp-chrome-bottom";
    // Simulate first fade-in frame right after ytp-autohide removal (opacity still 0)
    chromeBottom.style.opacity = "0";
    chromeBottom.getBoundingClientRect = () => new DOMRect(0, 650, 1280, 70);
    const progressBar = document.createElement("div");
    progressBar.className = "ytp-progress-bar-container";
    // Progress bar sits 12px higher than chrome-bottom (top: 638 -> 82px above video bottom)
    progressBar.getBoundingClientRect = () => new DOMRect(0, 638, 1280, 12);
    chromeBottom.append(progressBar);
    player.append(video, chromeBottom);
    document.body.append(player);

    const onStyleChange = vi.fn();
    const renderer = new SubtitleRenderer(
      video,
      { ...DEFAULT_SUBTITLE_CONFIG, verticalMargin: 8, offsetY: 50 },
      { onStyleChange },
    );
    try {
      const caption = renderer.host.shadowRoot!.querySelector<HTMLElement>(".caption")!;
      // 82px progress bar top + 10px gap = 92px; clears even though chromeBottom opacity is 0 and offsetY is +50
      expect(caption.style.bottom).toBe("92px");
      expect(caption.style.transform).toBe("translate(-50%, 0px)");

      // Purely horizontal drag while lifted MUST preserve original resting offsetY (50)
      const hDown = new Event("pointerdown", { bubbles: true, cancelable: true }) as PointerEvent;
      Object.defineProperties(hDown, {
        button: { value: 0 },
        pointerId: { value: 4 },
        clientX: { value: 200 },
        clientY: { value: 500 },
      });
      const hMove = new Event("pointermove", { bubbles: true }) as PointerEvent;
      Object.defineProperties(hMove, {
        pointerId: { value: 4 },
        clientX: { value: 220 },
        clientY: { value: 500 },
      });
      const hUp = new Event("pointerup", { bubbles: true }) as PointerEvent;
      Object.defineProperty(hUp, "pointerId", { value: 4 });
      caption.dispatchEvent(hDown);
      window.dispatchEvent(hMove);
      expect(caption.style.bottom).toBe("92px");
      window.dispatchEvent(hUp);
      expect(onStyleChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ offsetX: 20, offsetY: 50 }),
      );

      // Start dragging up 20px from the lifted 92px position (baseBottom = 57.6px, displayedOffsetFromBaseY = -34.4px)
      const down = new Event("pointerdown", { bubbles: true, cancelable: true }) as PointerEvent;
      Object.defineProperties(down, {
        button: { value: 0 },
        pointerId: { value: 5 },
        clientX: { value: 200 },
        clientY: { value: 500 },
      });
      const move = new Event("pointermove", { bubbles: true }) as PointerEvent;
      Object.defineProperties(move, {
        pointerId: { value: 5 },
        clientX: { value: 200 },
        clientY: { value: 480 },
      });
      const up = new Event("pointerup", { bubbles: true }) as PointerEvent;
      Object.defineProperty(up, "pointerId", { value: 5 });

      caption.dispatchEvent(down);
      window.dispatchEvent(move);
      // Moves smoothly to -54.4px relative to 8% (57.6 + 54.4 = 112px from bottom, exact +20px delta)
      expect(caption.style.bottom).toBe("8%");
      expect(caption.style.transform).toBe("translate(-50%, -54.4px)");
      window.dispatchEvent(up);
      expect(onStyleChange).toHaveBeenCalledWith(
        expect.objectContaining({ offsetY: -54.4 }),
      );
    } finally {
      renderer.dispose();
    }
  });

  it("mounts inside positioned YouTube player below progress bar z-index, clears .ytp-progress-bar-padding, and suppresses post-drag click", async () => {
    const player = document.createElement("div");
    player.className = "html5-video-player";
    player.style.position = "relative";
    player.getBoundingClientRect = () => new DOMRect(20, 80, 800, 450);
    const video = document.createElement("video");
    video.getBoundingClientRect = () => new DOMRect(20, 80, 800, 450);
    const chromeBottom = document.createElement("div");
    chromeBottom.className = "ytp-chrome-bottom";
    chromeBottom.getBoundingClientRect = () => new DOMRect(20, 471, 800, 59);
    const progressBar = document.createElement("div");
    progressBar.className = "ytp-progress-bar-container";
    progressBar.getBoundingClientRect = () => new DOMRect(20, 468, 800, 6);
    const progressPadding = document.createElement("div");
    progressPadding.className = "ytp-progress-bar-padding";
    // Invisible hit zone extends 10px above the visible bar (top: 458 -> 72px above video bottom 530)
    progressPadding.getBoundingClientRect = () => new DOMRect(20, 458, 800, 16);
    progressBar.append(progressPadding);
    chromeBottom.append(progressBar);
    player.append(video, chromeBottom);
    document.body.append(player);

    const onPlayerClick = vi.fn();
    player.addEventListener("click", onPlayerClick);
    const onStyleChange = vi.fn();
    const renderer = new SubtitleRenderer(video, DEFAULT_SUBTITLE_CONFIG, {
      onStyleChange,
    });
    try {
      // Mounted directly inside #movie_player with z-index 41 (below progress bar 60 & settings 2300)
      expect(renderer.host.parentElement).toBe(player);
      expect(renderer.host.style.position).toBe("absolute");
      expect(renderer.host.style.zIndex).toBe("41");
      expect(renderer.host.style.left).toBe("0px");
      expect(renderer.host.style.top).toBe("0px");

      const caption = renderer.host.shadowRoot!.querySelector<HTMLElement>(".caption")!;
      // Clears .ytp-progress-bar-padding (72px) + 10px gap = 82px
      expect(caption.style.bottom).toBe("82px");

      // Small click (< 4px jitter): does NOT trigger drag or persist style, and lets click bubble to player
      const down = new Event("pointerdown", { bubbles: true, cancelable: true }) as PointerEvent;
      Object.defineProperties(down, {
        button: { value: 0 },
        pointerId: { value: 1 },
        clientX: { value: 200 },
        clientY: { value: 300 },
      });
      const tinyMove = new Event("pointermove", { bubbles: true }) as PointerEvent;
      Object.defineProperties(tinyMove, {
        pointerId: { value: 1 },
        clientX: { value: 202 },
        clientY: { value: 301 },
      });
      const up = new Event("pointerup", { bubbles: true }) as PointerEvent;
      Object.defineProperty(up, "pointerId", { value: 1 });
      caption.dispatchEvent(down);
      window.dispatchEvent(tinyMove);
      window.dispatchEvent(up);
      expect(onStyleChange).not.toHaveBeenCalled();
      caption.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));
      expect(onPlayerClick).toHaveBeenCalledTimes(1);

      // Actual drag (>= 3px): commits style and suppresses delayed synthetic touch click
      const realMove = new Event("pointermove", { bubbles: true }) as PointerEvent;
      Object.defineProperties(realMove, {
        pointerId: { value: 1 },
        clientX: { value: 220 },
        clientY: { value: 300 },
      });
      caption.dispatchEvent(down);
      window.dispatchEvent(realMove);
      window.dispatchEvent(up);
      expect(onStyleChange).toHaveBeenCalledTimes(1);
      await new Promise((r) => setTimeout(r, 25));
      caption.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));
      expect(onPlayerClick).toHaveBeenCalledTimes(1);

      // Scaled YouTube player (offsetWidth=800, rect.width=400 -> 0.5x scale) keeps 800x450 local coordinates
      Object.defineProperty(player, "offsetWidth", { configurable: true, value: 800 });
      Object.defineProperty(player, "offsetHeight", { configurable: true, value: 450 });
      player.getBoundingClientRect = () => new DOMRect(20, 80, 400, 225);
      video.getBoundingClientRect = () => new DOMRect(20, 80, 400, 225);
      renderer.setVisible(true);
      expect(renderer.host.style.width).toBe("800px");
      expect(renderer.host.style.height).toBe("450px");

      // Dragging 40 viewport pixels horizontally at 0.5x scale moves 80 local pixels (+20 existing -> 100)
      const scaledDown = new Event("pointerdown", { bubbles: true, cancelable: true }) as PointerEvent;
      Object.defineProperties(scaledDown, {
        button: { value: 0 },
        pointerId: { value: 2 },
        clientX: { value: 100 },
        clientY: { value: 150 },
      });
      const scaledMove = new Event("pointermove", { bubbles: true }) as PointerEvent;
      Object.defineProperties(scaledMove, {
        pointerId: { value: 2 },
        clientX: { value: 140 },
        clientY: { value: 150 },
      });
      const scaledUp = new Event("pointerup", { bubbles: true }) as PointerEvent;
      Object.defineProperty(scaledUp, "pointerId", { value: 2 });
      caption.dispatchEvent(scaledDown);
      window.dispatchEvent(scaledMove);
      window.dispatchEvent(scaledUp);
      expect(onStyleChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ offsetX: 100 }),
      );
    } finally {
      renderer.dispose();
    }
  });
});
