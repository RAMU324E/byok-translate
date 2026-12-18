import { afterEach, describe, expect, it, vi } from "vitest";

const browserMock = vi.hoisted(() => ({
  storage: {
    local: {
      get: vi.fn().mockResolvedValue({}),
      set: vi.fn().mockResolvedValue(undefined),
    },
  },
  runtime: {
    openOptionsPage: vi.fn().mockResolvedValue(undefined),
    sendMessage: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import {
  FLOAT_BALL_POSITION_KEY,
  init,
} from "../../src/content/features/float-ball";
import type { FeatureContext } from "../../src/content/features/context";

function pointerEvent(type: string, x: number, y: number): PointerEvent {
  const event = new MouseEvent(type, {
    bubbles: true,
    button: 0,
    clientX: x,
    clientY: y,
  });
  Object.defineProperty(event, "pointerId", { value: 1 });
  return event as PointerEvent;
}

function context(): FeatureContext {
  return {
    config: {
      floatBall: { enabled: true, position: "right" },
      neverTranslateSites: [],
    } as unknown as FeatureContext["config"],
    rule: { matches: ["<all_urls>"] },
    translateText: vi.fn(),
    translateParagraph: vi.fn(),
    toggleTranslate: vi.fn(),
    isTranslated: vi.fn(() => false),
  };
}

afterEach(() => {
  document.body.replaceChildren();
  document.head.replaceChildren();
  document.documentElement
    .querySelectorAll("[data-imt]")
    .forEach((element) => element.remove());
  vi.clearAllMocks();
});

describe("float ball", () => {
  it("persists the final pointer position after a drag", async () => {
    const dispose = init(context());
    const host = document.querySelector<HTMLElement>(
      '[data-imt="float-ball"]',
    )!;
    const button = host.shadowRoot!.querySelector<HTMLButtonElement>(".ball")!;
    vi.spyOn(button, "getBoundingClientRect").mockReturnValue({
      x: 100,
      y: 200,
      left: 100,
      top: 200,
      right: 136,
      bottom: 236,
      width: 36,
      height: 36,
      toJSON: () => ({}),
    });

    button.dispatchEvent(pointerEvent("pointerdown", 110, 210));
    window.dispatchEvent(pointerEvent("pointermove", 160, 260));
    window.dispatchEvent(pointerEvent("pointerup", 160, 260));

    expect(browserMock.storage.local.set).toHaveBeenCalledWith({
      [FLOAT_BALL_POSITION_KEY]: { x: 150, y: 250, edge: "free" },
    });
    expect(host.style.left).toBe("150px");
    expect(host.style.top).toBe("250px");
    dispose();
  });

  it("restores an old position under the scrollbar against the right edge, even after maximizing", async () => {
    const root = document.documentElement;
    vi.spyOn(root, "clientWidth", "get").mockReturnValue(505);
    vi.spyOn(root, "clientHeight", "get").mockReturnValue(705);
    browserMock.storage.local.get.mockResolvedValueOnce({
      [FLOAT_BALL_POSITION_KEY]: { x: 485, y: 700 },
    });
    const dispose = init(context());
    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    vi.spyOn(host, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 34, 74));
    try {
      await Promise.resolve();
      expect(host.style.right).toBe("0px");
      expect(host.style.left).toBe("auto");
      expect(host.style.top).toBe("631px");
      vi.spyOn(root, "clientWidth", "get").mockReturnValue(1445);
      vi.spyOn(root, "clientHeight", "get").mockReturnValue(900);
      window.dispatchEvent(new Event("resize"));
      expect(host.style.right).toBe("0px");
      expect(host.style.top).toBe("700px");
      expect(browserMock.storage.local.set).not.toHaveBeenCalled();
    } finally {
      dispose();
      vi.restoreAllMocks();
    }
  });

  it("keeps an intentionally free position when temporarily clamped by a narrower window", async () => {
    const width = vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(505);
    browserMock.storage.local.get.mockResolvedValueOnce({
      [FLOAT_BALL_POSITION_KEY]: { x: 625, y: 100, edge: "free" },
    });
    const dispose = init(context());
    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    vi.spyOn(host, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 34, 74));
    try {
      await Promise.resolve();
      expect(host.style.right).toBe("0px");
      expect(host.style.left).toBe("auto");
      width.mockReturnValue(1445);
      window.dispatchEvent(new Event("resize"));
      expect(host.style.left).toBe("625px");
      expect(host.style.right).toBe("auto");
      expect(host.dataset.side).toBe("left");
    } finally {
      dispose();
      vi.restoreAllMocks();
    }
  });

  it("ignores sub-8px pointer jitter so normal clicks still toggle translation", () => {
    const ctx = context();
    const dispose = init(ctx);
    const host = document.querySelector<HTMLElement>(
      '[data-imt="float-ball"]',
    )!;
    const button = host.shadowRoot!.querySelector<HTMLButtonElement>(".ball")!;
    vi.spyOn(button, "getBoundingClientRect").mockReturnValue({
      x: 100,
      y: 200,
      left: 100,
      top: 200,
      right: 136,
      bottom: 236,
      width: 36,
      height: 36,
      toJSON: () => ({}),
    });

    // Euclidean distance sqrt(4^2 + 4^2) = 5.66px < 8px
    button.dispatchEvent(pointerEvent("pointerdown", 110, 210));
    window.dispatchEvent(pointerEvent("pointermove", 114, 214));
    window.dispatchEvent(pointerEvent("pointerup", 114, 214));
    button.click();

    expect(browserMock.storage.local.set).not.toHaveBeenCalled();
    expect(ctx.toggleTranslate).toHaveBeenCalledTimes(1);
    dispose();
  });

  it("keeps touch long-press menu open on Android contextmenu and resets suppressClick on pointercancel", () => {
    vi.useFakeTimers();
    try {
      const ctx = context();
      const dispose = init(ctx);
      const host = document.querySelector<HTMLElement>(
        '[data-imt="float-ball"]',
      )!;
      const button = host.shadowRoot!.querySelector<HTMLButtonElement>(".ball")!;
      const menu = host.shadowRoot!.querySelector<HTMLElement>(".menu")!;

      const touchDown = pointerEvent("pointerdown", 110, 210);
      Object.defineProperty(touchDown, "pointerType", { value: "touch" });
      button.dispatchEvent(touchDown);
      vi.advanceTimersByTime(430);
      expect(menu.hidden).toBe(false);

      // Android OS fires contextmenu ~80ms after long-press -> must NOT close the menu
      button.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      );
      expect(menu.hidden).toBe(false);

      // OS pointercancel clears suppressClick so the next normal tap toggles translation
      window.dispatchEvent(new Event("pointercancel"));
      button.click();
      expect(ctx.toggleTranslate).toHaveBeenCalledTimes(1);
      dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses host rect for drag & clamping, preserves anchorPosition across viewport resize, ignores synthetic touch hover, clamps menu, and opens via keyboard", () => {
    const origWidth = window.innerWidth;
    const origHeight = window.innerHeight;
    Object.defineProperty(window, "innerWidth", {
      value: 800,
      configurable: true,
    });
    Object.defineProperty(window, "innerHeight", {
      value: 600,
      configurable: true,
    });

    try {
      const ctx = context();
      const dispose = init(ctx);
      const host = document.querySelector<HTMLElement>(
        '[data-imt="float-ball"]',
      )!;
      const wrap = host.shadowRoot!.querySelector<HTMLElement>(".wrap")!;
      const button = host.shadowRoot!.querySelector<HTMLButtonElement>(".ball")!;
      const menu = host.shadowRoot!.querySelector<HTMLElement>(".menu")!;

      // Mobile 40px dock rect
      vi.spyOn(host, "getBoundingClientRect").mockReturnValue({
        x: 700,
        y: 10,
        left: 700,
        top: 10,
        right: 740,
        bottom: 50,
        width: 40,
        height: 40,
        toJSON: () => ({}),
      });
      vi.spyOn(wrap, "getBoundingClientRect").mockReturnValue({
        x: 700,
        y: 10,
        left: 700,
        top: 10,
        right: 740,
        bottom: 50,
        width: 40,
        height: 40,
        toJSON: () => ({}),
      });
      vi.spyOn(menu, "getBoundingClientRect").mockReturnValue({
        x: 500,
        y: 0,
        left: 500,
        top: 0,
        right: 680,
        bottom: 240,
        width: 180,
        height: 240,
        toJSON: () => ({}),
      });

      // Drag near right edge -> clamps to 800 - 40 = 760
      button.dispatchEvent(pointerEvent("pointerdown", 710, 20));
      window.dispatchEvent(pointerEvent("pointermove", 820, 20));
      window.dispatchEvent(pointerEvent("pointerup", 820, 20));
      expect(browserMock.storage.local.set).toHaveBeenCalledWith({
        [FLOAT_BALL_POSITION_KEY]: { x: 760, y: 10, edge: "right" },
      });
      expect(host.style.right).toBe("0px");

      // Rotate to narrow portrait (400px wide) -> clamps to 360px
      Object.defineProperty(window, "innerWidth", {
        value: 400,
        configurable: true,
      });
      window.dispatchEvent(new Event("resize"));
      expect(host.style.right).toBe("0px");

      // Rotate back to 800px wide -> still attached to the viewport edge
      Object.defineProperty(window, "innerWidth", {
        value: 800,
        configurable: true,
      });
      window.dispatchEvent(new Event("resize"));
      expect(host.style.right).toBe("0px");

      // Synthetic mouseenter right after touch tap must NOT flash menu open
      const touchDown = pointerEvent("pointerdown", 710, 20);
      Object.defineProperty(touchDown, "pointerType", { value: "touch" });
      button.dispatchEvent(touchDown);
      const touchUp = pointerEvent("pointerup", 710, 20);
      Object.defineProperty(touchUp, "pointerType", { value: "touch" });
      window.dispatchEvent(touchUp);
      wrap.dispatchEvent(new MouseEvent("mouseenter"));
      expect(menu.hidden).toBe(true);

      // Keyboard ArrowDown opens menu and clamps top within viewport (>= 12px from top)
      button.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      );
      expect(menu.hidden).toBe(false);
      // wrap.top is 10, clamped viewport top is 12 -> relative top is 2px
      expect(menu.style.top).toBe("2px");
      expect(menu.style.transform).toBe("none");

      dispose();
    } finally {
      Object.defineProperty(window, "innerWidth", {
        value: origWidth,
        configurable: true,
      });
      Object.defineProperty(window, "innerHeight", {
        value: origHeight,
        configurable: true,
      });
    }
  });
});
