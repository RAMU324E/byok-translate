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

      // Dragged offset near bottom edge stays clamped inside host when controls autohide
      renderer.updateStyle({ offsetY: 70 });
      expect(caption.style.transform).toBe("translate(-50%, 70px)");

      // Controls auto-hide -> MutationObserver schedules rAF to drop back to 8% and clamp transform
      player.classList.add("ytp-autohide");
      await new Promise((r) => setTimeout(r, 40));
      expect(caption.style.bottom).toBe("8%");
      expect(caption.style.transform).toBe("translate(-50%, 43.2px)");

      // Controls reappear -> lifts back to 70px
      player.classList.remove("ytp-autohide");
      await new Promise((r) => setTimeout(r, 40));
      expect(caption.style.bottom).toBe("70px");

      // Switching to top position clears bottom avoidance
      renderer.updateStyle({ position: "top" });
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
});
