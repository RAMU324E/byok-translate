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

import { setUiLocaleOverride } from "../../ui/shared/i18n";
import type { FeatureContext } from "./context";
import {
  FLOAT_BALL_EXPORT_MANGA_EVENT,
  FLOAT_BALL_MANGA_EXPORT_STATE_EVENT,
  FLOAT_BALL_POSITION_KEY,
  FLOAT_BALL_TRANSLATE_MANGA_EVENT,
  FLOAT_BALL_UPSCALE_SELECT_EVENT,
  FLOAT_BALL_UPSCALE_STATE_EVENT,
  FLOAT_DOCK_READY_EVENT,
  MENU_CLOSE_DELAY_MS,
  type EdgeDockBridge,
  type MangaUpscaleSelectDetail,
  type MangaUpscaleUiState,
  init,
  resetHiddenDockPages,
} from "./float-ball";

function createContext(
  overrides: Partial<FeatureContext["config"]> = {},
  initialTranslated = false,
): { ctx: FeatureContext; setTranslated: (v: boolean) => void } {
  let translated = initialTranslated;
  const ctx: FeatureContext = {
    config: {
      floatBall: { enabled: true, position: "right" },
      translationMode: "dual",
      uiTheme: "system",
      alwaysTranslateSites: [],
      neverTranslateSites: [],
      ...overrides,
    } as unknown as FeatureContext["config"],
    rule: { matches: ["<all_urls>"] },
    translateText: vi.fn(),
    translateParagraph: vi.fn(),
    toggleTranslate: vi.fn(() => {
      translated = !translated;
    }),
    isTranslated: vi.fn(() => translated),
  };
  return {
    ctx,
    setTranslated: (v) => {
      translated = v;
    },
  };
}

afterEach(() => {
  setUiLocaleOverride("auto");
  vi.useRealTimers();
  resetHiddenDockPages();
  delete (window as Window & { __byokMangaExportCount?: number })
    .__byokMangaExportCount;
  delete (window as Window & { __byokMangaUpscaleState?: MangaUpscaleUiState })
    .__byokMangaUpscaleState;
  delete (globalThis as unknown as { chrome?: unknown }).chrome;
  document.body.replaceChildren();
  document.documentElement
    .querySelectorAll("[data-imt], [data-byok]")
    .forEach((element) => element.remove());
  vi.clearAllMocks();
});

describe("upgraded floating ball", () => {
  it("opens quick menu on hover and keeps it open during the ~220ms mouseleave grace window", () => {
    vi.useFakeTimers();
    const { ctx } = createContext({ uiTheme: "dark" });
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    expect(host.dataset.theme).toBe("dark");
    const wrap = host.shadowRoot!.querySelector<HTMLElement>(".wrap")!;
    const menu = host.shadowRoot!.querySelector<HTMLElement>(".menu")!;

    expect(menu.hidden).toBe(true);
    wrap.dispatchEvent(new MouseEvent("mouseenter"));
    expect(menu.hidden).toBe(false);

    wrap.dispatchEvent(new MouseEvent("mouseleave"));
    vi.advanceTimersByTime(MENU_CLOSE_DELAY_MS - 40);
    expect(menu.hidden).toBe(false);

    // Re-entering cancels the close timer
    wrap.dispatchEvent(new MouseEvent("mouseenter"));
    vi.advanceTimersByTime(MENU_CLOSE_DELAY_MS + 50);
    expect(menu.hidden).toBe(false);

    // Leaving for the full grace window closes the menu
    wrap.dispatchEvent(new MouseEvent("mouseleave"));
    vi.advanceTimersByTime(MENU_CLOSE_DELAY_MS);
    expect(menu.hidden).toBe(true);

    dispose();
  });

  it("toggles dual <-> translation-only mode with dynamic menu label", () => {
    const { ctx } = createContext({ translationMode: "dual" });
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const toggleModeBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="toggle-mode"]',
    )!;

    expect(toggleModeBtn.textContent).toBe("切换为仅译文");
    toggleModeBtn.click();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "setConfig",
      patch: { translationMode: "translation" },
    });
    expect(ctx.toggleTranslate).toHaveBeenCalledTimes(1);
    expect(toggleModeBtn.textContent).toBe("切换为双语对照");

    toggleModeBtn.click();
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "setConfig",
      patch: { translationMode: "dual" },
    });
    expect(toggleModeBtn.textContent).toBe("切换为仅译文");

    dispose();
  });

  it("dispatches manga translate event and falls back to clicking mounted manga button", () => {
    const { ctx } = createContext();
    const dispose = init(ctx);

    const mangaHost = document.createElement("div");
    mangaHost.dataset.byok = "manga-button";
    const mangaShadow = mangaHost.attachShadow({ mode: "open" });
    const mangaBtn = document.createElement("button");
    mangaBtn.className = "m-btn";
    const onMangaBtnClick = vi.fn();
    mangaBtn.addEventListener("click", onMangaBtnClick);
    mangaShadow.append(mangaBtn);
    document.documentElement.append(mangaHost);

    const onWindowEvent = vi.fn();
    window.addEventListener(FLOAT_BALL_TRANSLATE_MANGA_EVENT, onWindowEvent);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    host.shadowRoot!
      .querySelector<HTMLButtonElement>('[data-action="translate-manga"]')!
      .click();

    expect(onWindowEvent).toHaveBeenCalledTimes(1);
    expect(onMangaBtnClick).toHaveBeenCalledTimes(1);

    window.removeEventListener(FLOAT_BALL_TRANSLATE_MANGA_EVENT, onWindowEvent);
    dispose();
  });

  it("toggles always-site and never-site mutually exclusively and supports hide-page & settings", () => {
    const hostname = window.location.hostname;
    const { ctx } = createContext({}, true);
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const alwaysBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="always-site"]',
    )!;
    const neverBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="never-site"]',
    )!;
    const hideBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="hide-page"]',
    )!;
    const settingsBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="settings"]',
    )!;

    alwaysBtn.click();
    expect(browserMock.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: "setConfig",
      patch: {
        alwaysTranslateSites: [hostname],
        neverTranslateSites: [],
      },
    });
    expect(alwaysBtn.getAttribute("aria-checked")).toBe("true");

    // Switching to never-site removes hostname from alwaysTranslateSites and turns off translation
    neverBtn.click();
    expect(browserMock.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: "setConfig",
      patch: {
        alwaysTranslateSites: [],
        neverTranslateSites: [hostname],
      },
    });
    expect(alwaysBtn.getAttribute("aria-checked")).toBe("false");
    expect(neverBtn.getAttribute("aria-checked")).toBe("true");
    expect(ctx.toggleTranslate).toHaveBeenCalledTimes(1);

    // Toggling never-site again removes it
    neverBtn.click();
    expect(browserMock.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: "setConfig",
      patch: {
        alwaysTranslateSites: [],
        neverTranslateSites: [],
      },
    });
    expect(neverBtn.getAttribute("aria-checked")).toBe("false");

    settingsBtn.click();
    expect(browserMock.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: "openOptions",
    });

    hideBtn.click();
    expect(host.hidden).toBe(true);
    expect(host.style.display).toBe("none");

    dispose();
  });

  it("still exports FLOAT_BALL_POSITION_KEY and toggles translation on click", () => {
    expect(FLOAT_BALL_POSITION_KEY).toBe("floatBallPos");
    const { ctx } = createContext();
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const ball = host.shadowRoot!.querySelector<HTMLButtonElement>(".ball")!;
    ball.click();

    expect(ctx.toggleTranslate).toHaveBeenCalledTimes(1);
    expect(ball.getAttribute("aria-pressed")).toBe("true");
    expect(ball.querySelector("svg")).not.toBeNull();
    dispose();
  });

  it("mounts and unmounts the unified manga slot inside the same frosted edge-dock capsule", () => {
    const onReady = vi.fn();
    window.addEventListener(FLOAT_DOCK_READY_EVENT, onReady);

    const { ctx } = createContext({ uiTheme: "light" });
    const dispose = init(ctx);

    const dock = (window as Window & { __byokEdgeDock?: EdgeDockBridge })
      .__byokEdgeDock;
    expect(dock).toBeDefined();
    expect(onReady).toHaveBeenCalledTimes(1);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const divider = host.shadowRoot!.querySelector<HTMLElement>(".slot-divider")!;
    const mangaSlot = host.shadowRoot!.querySelector<HTMLElement>(".manga-slot")!;
    const badge = host.shadowRoot!.querySelector<HTMLElement>(".m-badge")!;
    expect(divider.hidden).toBe(true);
    expect(mangaSlot.hidden).toBe(true);

    const onMangaClick = vi.fn();
    const handle = dock!.mountMangaSlot({
      onClick: onMangaClick,
      initialState: { active: false, busy: false },
    });

    expect(divider.hidden).toBe(false);
    expect(mangaSlot.hidden).toBe(false);
    const label = handle.button.querySelector<HTMLElement>(".m-label");
    expect(label).not.toBeNull();
    expect(label!.textContent).toBe("M");
    expect(handle.button.querySelector("svg")).toBeNull();

    handle.setState({ active: true, busy: true, badge: "3/14" });
    expect(handle.button.getAttribute("aria-pressed")).toBe("true");
    expect(handle.button.dataset.busy).toBe("1");
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe("3/14");

    handle.button.click();
    expect(onMangaClick).toHaveBeenCalledTimes(1);

    handle.unmount();
    expect(divider.hidden).toBe(true);
    expect(mangaSlot.hidden).toBe(true);
    expect(badge.hidden).toBe(true);

    window.removeEventListener(FLOAT_DOCK_READY_EVENT, onReady);
    dispose();
    expect(
      (window as Window & { __byokEdgeDock?: EdgeDockBridge }).__byokEdgeDock,
    ).toBeUndefined();
  });

  it("does not mount inside an iframe (window !== window.top)", () => {
    const origTop = Object.getOwnPropertyDescriptor(window, "top");
    Object.defineProperty(window, "top", {
      value: {} as Window,
      configurable: true,
    });
    try {
      const { ctx } = createContext();
      const dispose = init(ctx);
      expect(document.querySelector('[data-imt="float-ball"]')).toBeNull();
      dispose();
    } finally {
      if (origTop) {
        Object.defineProperty(window, "top", origTop);
      } else {
        Object.defineProperty(window, "top", {
          value: window,
          configurable: true,
        });
      }
    }
  });

  it("syncs active state on imt:page-state-changed and persists hide-page across re-init", () => {
    const { ctx, setTranslated } = createContext({}, false);
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const ball = host.shadowRoot!.querySelector<HTMLButtonElement>(".ball")!;
    expect(ball.getAttribute("aria-pressed")).toBe("false");

    setTranslated(true);
    window.dispatchEvent(new CustomEvent("imt:page-state-changed"));
    expect(ball.getAttribute("aria-pressed")).toBe("true");

    host.shadowRoot!
      .querySelector<HTMLButtonElement>('[data-action="hide-page"]')!
      .click();
    dispose();

    // SPA re-mount on the same page should stay hidden
    const disposeAgain = init(ctx);
    expect(document.querySelector('[data-imt="float-ball"]')).toBeNull();
    disposeAgain();
  });

  it("reports failures to open settings instead of silently closing the menu", async () => {
    const { ctx } = createContext({ uiLanguage: "zh-CN" });
    const dispose = init(ctx);
    const settings = document.querySelector('[data-imt="float-ball"]')!.shadowRoot!
      .querySelector<HTMLButtonElement>('[data-action="settings"]')!;
    browserMock.runtime.sendMessage.mockRejectedValueOnce(new Error("No receiver"));
    settings.click();
    await vi.waitFor(() => {
      expect(document.querySelector('[data-byok="dock-toast"]')?.textContent).toContain("无法打开设置");
    });
    dispose();
  });

  it("shows a bottom toast when translate-manga is clicked while manga is disabled", () => {
    const { ctx } = createContext({
      manga: { enabled: false } as FeatureContext["config"]["manga"],
    });
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    host.shadowRoot!
      .querySelector<HTMLButtonElement>('[data-action="translate-manga"]')!
      .click();

    const toast = document.querySelector<HTMLElement>('[data-byok="dock-toast"]');
    expect(toast).not.toBeNull();
    expect(toast!.textContent).toBe(
      "漫画翻译未启用，请在设置 → 漫画 / 图片中开启",
    );
    dispose();
  });

  it("renders English menu and toast labels when uiLanguage is en", () => {
    const { ctx } = createContext({
      uiLanguage: "en",
      manga: { enabled: false } as FeatureContext["config"]["manga"],
    });
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const toggleModeBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="toggle-mode"]',
    )!;
    const settingsBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="settings"]',
    )!;
    expect(toggleModeBtn.textContent).toBe("Switch to translation only");
    expect(settingsBtn.textContent).toBe("Open settings");

    host.shadowRoot!
      .querySelector<HTMLButtonElement>('[data-action="translate-manga"]')!
      .click();
    const toast = document.querySelector<HTMLElement>('[data-byok="dock-toast"]');
    expect(toast!.textContent).toBe(
      "Manga translation is disabled. Enable it in Settings → Manga / Image.",
    );
    dispose();
  });

  it("refreshes mode, site checkboxes, and theme in place without recreating the dock host", () => {
    const hostname = window.location.hostname;
    const { ctx } = createContext({
      translationMode: "dual",
      uiTheme: "light",
      alwaysTranslateSites: [],
      neverTranslateSites: [],
    });
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const toggleModeBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="toggle-mode"]',
    )!;
    const alwaysBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="always-site"]',
    )!;
    expect(host.dataset.theme).toBe("light");
    expect(toggleModeBtn.textContent).toBe("切换为仅译文");
    expect(alwaysBtn.getAttribute("aria-checked")).toBe("false");

    // Simulate a live FeatureContext config update from another tab
    ctx.config = {
      ...ctx.config,
      translationMode: "translation",
      uiTheme: "dark",
      alwaysTranslateSites: [hostname],
    };
    dispose.refresh?.();

    const hostAfter = document.querySelector<HTMLElement>(
      '[data-imt="float-ball"]',
    )!;
    expect(hostAfter).toBe(host);
    expect(hostAfter.dataset.theme).toBe("dark");
    expect(toggleModeBtn.textContent).toBe("切换为双语对照");
    expect(alwaysBtn.getAttribute("aria-checked")).toBe("true");

    dispose();
  });

  it("shows export PDF/ZIP buttons dynamically when translated manga count > 0 and dispatches export events", () => {
    const { ctx } = createContext();
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const pdfBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="export-manga-pdf"]',
    )!;
    const zipBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="export-manga-zip"]',
    )!;

    // Hidden on normal pages when no manga images are translated
    expect(pdfBtn.hidden).toBe(true);
    expect(zipBtn.hidden).toBe(true);

    // Appears with live page count when manga engine reports translated pages
    window.dispatchEvent(
      new CustomEvent(FLOAT_BALL_MANGA_EXPORT_STATE_EVENT, {
        detail: { count: 7 },
      }),
    );
    expect(pdfBtn.hidden).toBe(false);
    expect(zipBtn.hidden).toBe(false);
    expect(pdfBtn.textContent).toBe("导出译图 PDF (7)");
    expect(zipBtn.textContent).toBe("导出译图 ZIP (7)");

    const receivedFormats: string[] = [];
    const onExport = (e: Event) => {
      e.preventDefault();
      receivedFormats.push(
        (e as CustomEvent<{ format: string }>).detail.format,
      );
    };
    window.addEventListener(FLOAT_BALL_EXPORT_MANGA_EVENT, onExport);

    pdfBtn.click();
    zipBtn.click();
    expect(receivedFormats).toEqual(["pdf", "zip"]);

    // Hides again once count returns to 0
    window.dispatchEvent(
      new CustomEvent(FLOAT_BALL_MANGA_EXPORT_STATE_EVENT, {
        detail: { count: 0 },
      }),
    );
    expect(pdfBtn.hidden).toBe(true);
    expect(zipBtn.hidden).toBe(true);

    window.removeEventListener(FLOAT_BALL_EXPORT_MANGA_EVENT, onExport);
    dispose();
  });

  it("reads pre-existing window.__byokMangaExportCount on mount and hides export items when manga is disabled", () => {
    (window as Window & { __byokMangaExportCount?: number })
      .__byokMangaExportCount = 4;
    const { ctx } = createContext({
      manga: { enabled: true } as FeatureContext["config"]["manga"],
    });
    const dispose = init(ctx);
    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const pdfBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="export-manga-pdf"]',
    )!;
    expect(pdfBtn.hidden).toBe(false);
    expect(pdfBtn.textContent).toBe("导出译图 PDF (4)");

    // Disabling manga hides export items on refresh
    ctx.config = {
      ...ctx.config,
      manga: { enabled: false } as FeatureContext["config"]["manga"],
    };
    dispose.refresh?.();
    expect(pdfBtn.hidden).toBe(true);
    dispose();
  });

  it("clamps menu horizontally within [8px, innerWidth - menuWidth - 8px] on a 360px viewport", () => {
    const origWidth = Object.getOwnPropertyDescriptor(window, "innerWidth");
    const origHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");
    Object.defineProperty(window, "innerWidth", {
      value: 360,
      configurable: true,
    });
    Object.defineProperty(window, "innerHeight", {
      value: 640,
      configurable: true,
    });

    try {
      const { ctx } = createContext();
      const dispose = init(ctx);

      const host = document.querySelector<HTMLElement>(
        '[data-imt="float-ball"]',
      )!;
      const styleText = host.shadowRoot!.querySelector("style")!.textContent!;
      expect(styleText).toContain("max-width: calc(100vw - 16px);");
      expect(styleText).toContain("box-sizing: border-box;");

      const wrap = host.shadowRoot!.querySelector<HTMLElement>(".wrap")!;
      const menu = host.shadowRoot!.querySelector<HTMLElement>(".menu")!;

      let wrapLeft = 170;
      const wrapWidth = 40;
      const menuWidth = 176;
      const menuHeight = 220;

      vi.spyOn(wrap, "getBoundingClientRect").mockImplementation(
        () =>
          ({
            left: wrapLeft,
            right: wrapLeft + wrapWidth,
            top: 280,
            bottom: 320,
            width: wrapWidth,
            height: 40,
            x: wrapLeft,
            y: 280,
            toJSON: () => ({}),
          }) as DOMRect,
      );
      vi.spyOn(menu, "getBoundingClientRect").mockImplementation(
        () =>
          ({
            left: 0,
            right: menuWidth,
            top: 0,
            bottom: menuHeight,
            width: menuWidth,
            height: menuHeight,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          }) as DOMRect,
      );

      // Dock near middle-right: left of dock (-12px) clips left edge -> clamped to 8px
      host.dataset.side = "right";
      wrap.dispatchEvent(new MouseEvent("mouseenter"));
      expect(menu.hidden).toBe(false);
      expect(menu.style.right).toBe("auto");
      const rightSideViewportLeft = wrapLeft + parseInt(menu.style.left, 10);
      expect(rightSideViewportLeft).toBe(8);
      expect(rightSideViewportLeft + menuWidth).toBeLessThanOrEqual(360 - 8);

      // Dock near middle-left: right of dock (186px + 176px = 362px) clips right edge -> clamped to 176px
      wrapLeft = 140;
      host.dataset.side = "left";
      window.dispatchEvent(new Event("resize"));
      const leftSideViewportLeft = wrapLeft + parseInt(menu.style.left, 10);
      expect(leftSideViewportLeft).toBe(360 - menuWidth - 8);
      expect(leftSideViewportLeft).toBeGreaterThanOrEqual(8);
      expect(leftSideViewportLeft + menuWidth).toBeLessThanOrEqual(360 - 8);

      // Dock near left edge while side is "right": flips to right side of dock (46px)
      wrapLeft = 0;
      host.dataset.side = "right";
      window.dispatchEvent(new Event("resize"));
      const flippedViewportLeft = wrapLeft + parseInt(menu.style.left, 10);
      expect(flippedViewportLeft).toBe(46);
      expect(flippedViewportLeft + menuWidth).toBeLessThanOrEqual(360 - 8);

      // Dock near right edge while side is "left": flips symmetrically to left side of dock (138px)
      wrapLeft = 320;
      host.dataset.side = "left";
      window.dispatchEvent(new Event("resize"));
      const flippedLeftViewportLeft = wrapLeft + parseInt(menu.style.left, 10);
      expect(flippedLeftViewportLeft).toBe(138);
      expect(flippedLeftViewportLeft).toBeGreaterThanOrEqual(8);
      expect(flippedLeftViewportLeft + menuWidth).toBeLessThanOrEqual(360 - 8);

      dispose();
    } finally {
      if (origWidth) {
        Object.defineProperty(window, "innerWidth", origWidth);
      }
      if (origHeight) {
        Object.defineProperty(window, "innerHeight", origHeight);
      }
    }
  });

  it("re-clamps dock vertically when mountMangaSlot expands dock height near the bottom edge", async () => {
    const origWidth = Object.getOwnPropertyDescriptor(window, "innerWidth");
    const origHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");
    Object.defineProperty(window, "innerWidth", {
      value: 360,
      configurable: true,
    });
    Object.defineProperty(window, "innerHeight", {
      value: 640,
      configurable: true,
    });
    browserMock.storage.local.get.mockResolvedValueOnce({
      [FLOAT_BALL_POSITION_KEY]: { x: 320, y: 604 },
    });

    try {
      const { ctx } = createContext();
      const dispose = init(ctx);

      const host = document.querySelector<HTMLElement>(
        '[data-imt="float-ball"]',
      )!;
      const mangaSlot = host.shadowRoot!.querySelector<HTMLElement>(
        ".manga-slot",
      )!;

      vi.spyOn(host, "getBoundingClientRect").mockImplementation(() => {
        const height = mangaSlot.hidden ? 36 : 74;
        const left = parseFloat(host.style.left) || 320;
        const top = parseFloat(host.style.top) || 604;
        return {
          left,
          right: left + 40,
          top,
          bottom: top + height,
          width: 40,
          height,
          x: left,
          y: top,
          toJSON: () => ({}),
        } as DOMRect;
      });

      // Wait for stored position restoration
      await Promise.resolve();
      await Promise.resolve();
      expect(host.style.top).toBe("604px");

      const dock = (window as Window & { __byokEdgeDock?: EdgeDockBridge })
        .__byokEdgeDock!;
      const handle = dock.mountMangaSlot({
        onClick: vi.fn(),
        initialState: { active: false, busy: false },
      });

      // Height expanded to 74px -> top must be clamped to 640 - 74 = 566px
      expect(host.style.top).toBe("566px");

      handle.unmount();
      expect(host.style.top).toBe("604px");

      dispose();
    } finally {
      if (origWidth) {
        Object.defineProperty(window, "innerWidth", origWidth);
      }
      if (origHeight) {
        Object.defineProperty(window, "innerHeight", origHeight);
      }
    }
  });

  it("allows a synchronous FLOAT_DOCK_READY_EVENT listener to call mountMangaSlot during init", () => {
    const onMangaClick = vi.fn();
    let mountedButton: HTMLButtonElement | undefined;
    const onReady = (event: Event) => {
      const bridge = (event as CustomEvent<EdgeDockBridge>).detail;
      const handle = bridge.mountMangaSlot({
        onClick: onMangaClick,
        initialState: { active: true, busy: false, badge: "1/5" },
      });
      mountedButton = handle.button;
    };
    window.addEventListener(FLOAT_DOCK_READY_EVENT, onReady);
    try {
      const { ctx } = createContext();
      const dispose = init(ctx);

      const host = document.querySelector<HTMLElement>(
        '[data-imt="float-ball"]',
      )!;
      const mangaSlot = host.shadowRoot!.querySelector<HTMLElement>(
        ".manga-slot",
      )!;
      expect(mangaSlot.hidden).toBe(false);
      expect(mountedButton).toBeDefined();
      mountedButton!.click();
      expect(onMangaClick).toHaveBeenCalledTimes(1);
      dispose();
    } finally {
      window.removeEventListener(FLOAT_DOCK_READY_EVENT, onReady);
    }
  });

  it("sets window.__byokFloatBallHiddenOnPage when hidden and clears it when mounted normally or disabled", () => {
    const win = window as Window & {
      __byokFloatBallHiddenOnPage?: boolean;
      __byokEdgeDock?: EdgeDockBridge;
    };
    const { ctx } = createContext();
    const dispose = init(ctx);
    expect(win.__byokFloatBallHiddenOnPage).toBe(false);
    expect(win.__byokEdgeDock).toBeDefined();

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    host.shadowRoot!
      .querySelector<HTMLButtonElement>('[data-action="hide-page"]')!
      .click();
    expect(win.__byokFloatBallHiddenOnPage).toBe(true);
    expect(win.__byokEdgeDock).toBeUndefined();
    dispose();

    // Simulate reload where in-memory hiddenDockPages Set is empty and only sessionStorage persists
    resetHiddenDockPages();
    const hiddenKey = `byok:hidden-dock:${window.location.origin}${window.location.pathname}`;
    window.sessionStorage.setItem(hiddenKey, "1");
    const disposeHidden = init(ctx);
    expect(document.querySelector('[data-imt="float-ball"]')).toBeNull();
    expect(win.__byokFloatBallHiddenOnPage).toBe(true);
    disposeHidden();

    // Disabling floatBall in settings clears __byokFloatBallHiddenOnPage to false
    const { ctx: disabledCtx } = createContext({
      floatBall: { enabled: false, position: "right" },
    });
    const disposeDisabled = init(disabledCtx);
    expect(document.querySelector('[data-imt="float-ball"]')).toBeNull();
    expect(win.__byokFloatBallHiddenOnPage).toBe(false);
    disposeDisabled();

    // After resetting hidden-page state, mounting clears the flag back to false
    win.__byokFloatBallHiddenOnPage = true;
    resetHiddenDockPages();
    const disposeMounted = init(ctx);
    expect(document.querySelector('[data-imt="float-ball"]')).not.toBeNull();
    expect(win.__byokFloatBallHiddenOnPage).toBe(false);
    disposeMounted();
  });

  it("renders all 4 manga 2x upscale segmented buttons with initial aria-pressed state and persists clicks", () => {
    const { ctx } = createContext({
      manga: {
        enabled: true,
        upscaleModel: "artcnn-c4f32",
      } as FeatureContext["config"]["manga"],
    });
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const wrap = host.shadowRoot!.querySelector<HTMLElement>(".wrap")!;
    const menu = host.shadowRoot!.querySelector<HTMLElement>(".menu")!;
    const buttons = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('[data-action="set-upscale"]'),
    );

    expect(buttons.map((b) => b.dataset.upscale)).toEqual([
      "off",
      "artcnn-c4f32",
      "waifu2x-upconv7",
      "span-ludvae",
    ]);
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual([
      "false",
      "true",
      "false",
      "false",
    ]);
    expect(buttons[1]!.classList.contains("active")).toBe(true);

    // Open menu and select Waifu2x tier
    wrap.dispatchEvent(new MouseEvent("mouseenter"));
    expect(menu.hidden).toBe(false);

    buttons[2]!.click();

    expect(browserMock.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: "setConfig",
      patch: {
        manga: {
          upscaleModel: "waifu2x-upconv7",
        },
      },
    });
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual([
      "false",
      "false",
      "true",
      "false",
    ]);
    expect(buttons[1]!.classList.contains("active")).toBe(false);
    expect(buttons[2]!.classList.contains("active")).toBe(true);
    expect(menu.hidden).toBe(true);

    const toast = document.querySelector<HTMLElement>('[data-byok="dock-toast"]');
    expect(toast).not.toBeNull();
    expect(toast!.textContent).toBe("漫画 2× 超分：去噪");

    dispose();
  });

  it("defaults upscale selector to off and syncs external config changes on refresh and menu reopen", () => {
    const { ctx } = createContext();
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const wrap = host.shadowRoot!.querySelector<HTMLElement>(".wrap")!;
    const menu = host.shadowRoot!.querySelector<HTMLElement>(".menu")!;
    const buttons = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('[data-action="set-upscale"]'),
    );

    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual([
      "true",
      "false",
      "false",
      "false",
    ]);

    // External config replacement (e.g. Options tab saved span-ludvae) + refresh()
    ctx.config = {
      ...ctx.config,
      manga: {
        enabled: true,
        upscaleModel: "span-ludvae",
      } as FeatureContext["config"]["manga"],
    };
    dispose.refresh?.();
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual([
      "false",
      "false",
      "false",
      "true",
    ]);

    // External in-place mutation reflected when reopening menu
    ctx.config.manga.upscaleModel = "artcnn-c4f32";
    wrap.dispatchEvent(new MouseEvent("mouseenter"));
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual([
      "false",
      "true",
      "false",
      "false",
    ]);

    dispose();
  });

  it("preserves optimistic upscale selection when reopening menu on a getter-only liveContext before async configChanged", () => {
    let backingConfig = {
      floatBall: { enabled: true, position: "right" },
      translationMode: "dual",
      uiTheme: "system",
      alwaysTranslateSites: [],
      neverTranslateSites: [],
      manga: { enabled: true, upscaleModel: "off" },
    } as unknown as FeatureContext["config"];

    const ctx = {
      rule: { matches: ["<all_urls>"] },
      translateText: vi.fn(),
      translateParagraph: vi.fn(),
      toggleTranslate: vi.fn(),
      isTranslated: vi.fn(() => false),
    } as unknown as FeatureContext;
    Object.defineProperty(ctx, "config", {
      get: () => backingConfig,
      enumerable: true,
      configurable: true,
    });

    const dispose = init(ctx);
    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const wrap = host.shadowRoot!.querySelector<HTMLElement>(".wrap")!;
    const menu = host.shadowRoot!.querySelector<HTMLElement>(".menu")!;
    const buttons = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('[data-action="set-upscale"]'),
    );

    // Click waifu2x while backingConfig still holds stale "off" (async roundtrip not done yet)
    wrap.dispatchEvent(new MouseEvent("mouseenter"));
    buttons[2]!.click();
    expect(browserMock.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: "setConfig",
      patch: { manga: { upscaleModel: "waifu2x-upconv7" } },
    });
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual([
      "false",
      "false",
      "true",
      "false",
    ]);

    // Reopening menu BEFORE async configChanged must NOT revert to stale "off"
    wrap.dispatchEvent(new MouseEvent("mouseenter"));
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual([
      "false",
      "false",
      "true",
      "false",
    ]);

    // Once authoritative configChanged arrives with a new config object, refresh syncs to it
    backingConfig = {
      ...backingConfig,
      manga: { ...backingConfig.manga, upscaleModel: "span-ludvae" },
    };
    dispose.refresh?.();
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual([
      "false",
      "false",
      "false",
      "true",
    ]);

    dispose();
  });

  it("keeps menu with 4-tier upscale segmented bar clamped within [8, 352] on a 360px mobile viewport", () => {
    const origWidth = Object.getOwnPropertyDescriptor(window, "innerWidth");
    const origHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");
    Object.defineProperty(window, "innerWidth", {
      value: 360,
      configurable: true,
    });
    Object.defineProperty(window, "innerHeight", {
      value: 640,
      configurable: true,
    });

    try {
      const { ctx } = createContext({ uiLanguage: "en" });
      const dispose = init(ctx);

      const host = document.querySelector<HTMLElement>(
        '[data-imt="float-ball"]',
      )!;
      const styleText = host.shadowRoot!.querySelector("style")!.textContent!;
      expect(styleText).toContain("grid-template-columns: repeat(4, 1fr);");
      expect(styleText).toContain("max-width: calc(100vw - 16px);");

      const wrap = host.shadowRoot!.querySelector<HTMLElement>(".wrap")!;
      const menu = host.shadowRoot!.querySelector<HTMLElement>(".menu")!;
      const upscaleRow = menu.querySelector<HTMLElement>(".upscale-row");
      expect(upscaleRow).not.toBeNull();
      expect(
        upscaleRow!.querySelectorAll('[data-action="set-upscale"]'),
      ).toHaveLength(4);

      const wrapLeft = 320;
      const menuWidth = 196;
      vi.spyOn(wrap, "getBoundingClientRect").mockReturnValue({
        left: wrapLeft,
        right: 360,
        top: 280,
        bottom: 320,
        width: 40,
        height: 40,
        x: wrapLeft,
        y: 280,
        toJSON: () => ({}),
      } as DOMRect);
      vi.spyOn(menu, "getBoundingClientRect").mockReturnValue({
        left: 0,
        right: menuWidth,
        top: 0,
        bottom: 290,
        width: menuWidth,
        height: 290,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect);

      wrap.dispatchEvent(new MouseEvent("mouseenter"));
      expect(menu.hidden).toBe(false);
      const viewportLeft = wrapLeft + parseInt(menu.style.left, 10);
      expect(viewportLeft).toBeGreaterThanOrEqual(8);
      expect(viewportLeft + menuWidth).toBeLessThanOrEqual(360 - 8);

      dispose();
    } finally {
      if (origWidth) {
        Object.defineProperty(window, "innerWidth", origWidth);
      }
      if (origHeight) {
        Object.defineProperty(window, "innerHeight", origHeight);
      }
    }
  });

  it("hides .upscale-row on normal pages and shows it ONLY while mountMangaSlot() is active", () => {
    const { ctx } = createContext({
      manga: { enabled: true, upscaleModel: "off" } as FeatureContext["config"]["manga"],
    });
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const menu = host.shadowRoot!.querySelector<HTMLElement>(".menu")!;
    const upscaleRow = menu.querySelector<HTMLElement>(".upscale-row")!;
    const dock = (window as Window & { __byokEdgeDock?: EdgeDockBridge })
      .__byokEdgeDock!;

    // Normal website (no manga slot mounted) -> hidden
    expect(upscaleRow.hidden).toBe(true);

    // Mount manga slot -> upscale row becomes visible
    const handle = dock.mountMangaSlot({
      onClick: vi.fn(),
      initialState: { active: false, busy: false },
    });
    expect(upscaleRow.hidden).toBe(false);

    // Unmount manga slot -> upscale row hides again
    handle.unmount();
    expect(upscaleRow.hidden).toBe(true);

    dispose();
  });

  it("dispatches byok:manga-upscale-select on tier click, persists minimal config, and suppresses generic toast when handled", () => {
    const { ctx } = createContext({
      manga: { enabled: true, upscaleModel: "off" } as FeatureContext["config"]["manga"],
    });
    const dispose = init(ctx);

    const dock = (window as Window & { __byokEdgeDock?: EdgeDockBridge })
      .__byokEdgeDock!;
    const handle = dock.mountMangaSlot({
      onClick: vi.fn(),
      initialState: { active: false, busy: false },
    });

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const menu = host.shadowRoot!.querySelector<HTMLElement>(".menu")!;
    const buttons = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('[data-action="set-upscale"]'),
    );

    const received: MangaUpscaleSelectDetail[] = [];
    const onSelect = (e: Event) => {
      const detail = (e as CustomEvent<MangaUpscaleSelectDetail>).detail;
      received.push({ ...detail });
      e.preventDefault();
      detail.handled = true;
    };
    window.addEventListener(FLOAT_BALL_UPSCALE_SELECT_EVENT, onSelect);
    try {
      buttons[1]!.click();

      expect(received).toEqual([{ model: "artcnn-c4f32", modeLabel: "轻量" }]);
      expect(browserMock.runtime.sendMessage).toHaveBeenLastCalledWith({
        type: "setConfig",
        patch: { manga: { upscaleModel: "artcnn-c4f32" } },
      });
      // Suppressed generic toast because listener handled it
      expect(document.querySelector('[data-byok="dock-toast"]')).toBeNull();
    } finally {
      window.removeEventListener(FLOAT_BALL_UPSCALE_SELECT_EVENT, onSelect);
      handle.unmount();
      dispose();
    }
  });

  it("displays Plan A active upscale state, live progress label, and 2x dock badge for standalone upscale", () => {
    const { ctx } = createContext({
      manga: {
        enabled: true,
        upscaleModel: "waifu2x-upconv7",
      } as FeatureContext["config"]["manga"],
    });
    const dispose = init(ctx);

    const dock = (window as Window & { __byokEdgeDock?: EdgeDockBridge })
      .__byokEdgeDock!;
    const handle = dock.mountMangaSlot({
      onClick: vi.fn(),
      initialState: { active: false, busy: false },
    });

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const menu = host.shadowRoot!.querySelector<HTMLElement>(".menu")!;
    const upscaleLabel = menu.querySelector<HTMLElement>(".upscale-label")!;
    const upscaleBadge = host.shadowRoot!.querySelector<HTMLButtonElement>(
      ".upscale-badge",
    )!;
    const buttons = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('[data-action="set-upscale"]'),
    );

    // Plan A: fresh chapter reports activeModel="off" -> highlights "off" despite saved config preset
    window.dispatchEvent(
      new CustomEvent<MangaUpscaleUiState>(FLOAT_BALL_UPSCALE_STATE_EVENT, {
        detail: {
          activeModel: "off",
          standaloneActive: false,
          done: 0,
          total: 0,
          busy: false,
        },
      }),
    );
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual([
      "true",
      "false",
      "false",
      "false",
    ]);
    expect(upscaleLabel.textContent).toBe("漫画 2× 超分");
    expect(upscaleBadge.hidden).toBe(true);

    // Standalone 2x upscale busy progress (2/8)
    window.dispatchEvent(
      new CustomEvent<MangaUpscaleUiState>(FLOAT_BALL_UPSCALE_STATE_EVENT, {
        detail: {
          activeModel: "waifu2x-upconv7",
          standaloneActive: true,
          done: 2,
          total: 8,
          busy: true,
        },
      }),
    );
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual([
      "false",
      "false",
      "true",
      "false",
    ]);
    expect(upscaleLabel.textContent).toBe("漫画 2× 超分 · 2/8");
    expect(upscaleBadge.hidden).toBe(false);
    expect(upscaleBadge.textContent).toBe("2/8");
    expect(upscaleBadge.dataset.busy).toBe("1");

    // Clicking .upscale-badge toggles the quick menu open/closed
    expect(menu.hidden).toBe(true);
    upscaleBadge.click();
    expect(menu.hidden).toBe(false);
    upscaleBadge.click();
    expect(menu.hidden).toBe(true);

    // Standalone 2x upscale completed (8/8)
    window.dispatchEvent(
      new CustomEvent<MangaUpscaleUiState>(FLOAT_BALL_UPSCALE_STATE_EVENT, {
        detail: {
          activeModel: "waifu2x-upconv7",
          standaloneActive: true,
          done: 8,
          total: 8,
          busy: false,
        },
      }),
    );
    expect(upscaleLabel.textContent).toBe("漫画 2× 超分 · 已超分 8 页");
    expect(upscaleBadge.hidden).toBe(false);
    expect(upscaleBadge.textContent).toBe("2×");
    expect(upscaleBadge.dataset.busy).toBe("0");

    // When M chapter translation becomes active, .upscale-badge hides
    handle.setState({ active: true, busy: false });
    expect(upscaleBadge.hidden).toBe(true);

    // When M becomes inactive while standalone is active, .upscale-badge shows again
    handle.setState({ active: false, busy: false });
    expect(upscaleBadge.hidden).toBe(false);

    // Unmounting manga slot hides .upscale-badge cleanly
    handle.unmount();
    expect(upscaleBadge.hidden).toBe(true);

    dispose();
  });

  it("clears hiddenDockPages when floatBall.enabled toggles false -> true and restores on byok_float_ball_restore_page", () => {
    const listeners = new Set<
      (
        msg: unknown,
        sender?: unknown,
        sendResponse?: (resp?: unknown) => void,
      ) => void
    >();
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        onMessage: {
          addListener: (fn: (msg: unknown) => void) => listeners.add(fn),
          removeListener: (fn: (msg: unknown) => void) => listeners.delete(fn),
        },
      },
    };

    const { ctx } = createContext();
    const dispose1 = init(ctx);
    const host1 = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    host1.shadowRoot!
      .querySelector<HTMLButtonElement>('[data-action="hide-page"]')!
      .click();
    expect(host1.hidden).toBe(true);

    // Runtime restore message un-hides an already-mounted page-hidden dock
    const sendResponse1 = vi.fn();
    for (const fn of Array.from(listeners)) {
      fn({ type: "byok_float_ball_restore_page" }, undefined, sendResponse1);
    }
    expect(host1.hidden).toBe(false);
    expect(host1.style.display).toBe("");
    expect(sendResponse1).toHaveBeenCalledWith({ ok: true });

    // Hide again, dispose, and simulate Popup toggling floatBall.enabled OFF -> ON
    host1.shadowRoot!
      .querySelector<HTMLButtonElement>('[data-action="hide-page"]')!
      .click();
    dispose1();

    const { ctx: disabledCtx } = createContext({
      floatBall: { enabled: false, position: "right" },
    });
    const disposeDisabled = init(disabledCtx);
    expect(document.querySelector('[data-imt="float-ball"]')).toBeNull();
    disposeDisabled();

    const disposeReenabled = init(ctx);
    const restoredHost = document.querySelector<HTMLElement>(
      '[data-imt="float-ball"]',
    );
    expect(restoredHost).not.toBeNull();
    expect(restoredHost!.hidden).toBe(false);
    disposeReenabled();
  });

  it("hides .menu-btn and idle .upscale-badge by default when showMenuButton/showUpscaleButton are unset or false", () => {
    const { ctx } = createContext({
      manga: {
        enabled: true,
        upscaleModel: "off",
      } as FeatureContext["config"]["manga"],
    });
    const dispose = init(ctx);

    const dock = (window as Window & { __byokEdgeDock?: EdgeDockBridge })
      .__byokEdgeDock!;
    const handle = dock.mountMangaSlot({
      onClick: vi.fn(),
      initialState: { active: false, busy: false },
    });

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const menuBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(".menu-btn")!;
    const menuDivider = host.shadowRoot!.querySelector<HTMLElement>(".menu-divider")!;
    const upscaleBadge = host.shadowRoot!.querySelector<HTMLButtonElement>(
      ".upscale-badge",
    )!;

    expect(menuBtn.hidden).toBe(true);
    expect(menuDivider.hidden).toBe(true);
    expect(upscaleBadge.hidden).toBe(true);

    handle.unmount();
    dispose();
  });

  it("toggles .menu-btn visibility via config/refresh and opens/closes quick menu with aria-expanded sync", () => {
    const { ctx } = createContext({
      floatBall: { enabled: true, position: "right", showMenuButton: false },
    });
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const menu = host.shadowRoot!.querySelector<HTMLElement>(".menu")!;
    const menuBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(".menu-btn")!;
    const menuDivider = host.shadowRoot!.querySelector<HTMLElement>(".menu-divider")!;

    expect(menuBtn.hidden).toBe(true);
    expect(menuDivider.hidden).toBe(true);
    expect(menuBtn.getAttribute("aria-haspopup")).toBe("menu");
    expect(menuBtn.getAttribute("aria-expanded")).toBe("false");

    // Live-enable via dispose.refresh()
    ctx.config = {
      ...ctx.config,
      floatBall: { ...ctx.config.floatBall, showMenuButton: true },
    };
    dispose.refresh?.();

    expect(menuBtn.hidden).toBe(false);
    expect(menuDivider.hidden).toBe(false);
    expect(menuBtn.querySelectorAll("svg circle")).toHaveLength(3);

    // Clicking .menu-btn opens the menu and syncs aria-expanded="true"
    expect(menu.hidden).toBe(true);
    menuBtn.click();
    expect(menu.hidden).toBe(false);
    expect(menuBtn.getAttribute("aria-expanded")).toBe("true");

    // Clicking .menu-btn again closes the menu and syncs aria-expanded="false"
    menuBtn.click();
    expect(menu.hidden).toBe(true);
    expect(menuBtn.getAttribute("aria-expanded")).toBe("false");

    // Live-disable via dispose.refresh()
    ctx.config = {
      ...ctx.config,
      floatBall: { ...ctx.config.floatBall, showMenuButton: false },
    };
    dispose.refresh?.();
    expect(menuBtn.hidden).toBe(true);
    expect(menuDivider.hidden).toBe(true);

    dispose();
  });

  it("supports persistent 2x quick-toggle button on manga pages when showUpscaleButton is true", () => {
    const { ctx } = createContext({
      floatBall: { enabled: true, position: "right", showUpscaleButton: true },
      manga: {
        enabled: true,
        upscaleModel: "off",
      } as FeatureContext["config"]["manga"],
    });
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const menu = host.shadowRoot!.querySelector<HTMLElement>(".menu")!;
    const upscaleBadge = host.shadowRoot!.querySelector<HTMLButtonElement>(
      ".upscale-badge",
    )!;
    const dock = (window as Window & { __byokEdgeDock?: EdgeDockBridge })
      .__byokEdgeDock!;

    // Strictly hidden on non-manga pages (!mangaMounted)
    expect(upscaleBadge.hidden).toBe(true);

    // Mount manga slot -> visible immediately even when idle (activeModel: "off")
    const handle = dock.mountMangaSlot({
      onClick: vi.fn(),
      initialState: { active: false, busy: false },
    });
    window.dispatchEvent(
      new CustomEvent<MangaUpscaleUiState>(FLOAT_BALL_UPSCALE_STATE_EVENT, {
        detail: {
          activeModel: "off",
          standaloneActive: false,
          done: 0,
          total: 0,
          busy: false,
        },
      }),
    );

    expect(upscaleBadge.hidden).toBe(false);
    expect(upscaleBadge.dataset.active).toBe("0");
    expect(upscaleBadge.dataset.busy).toBe("0");
    expect(upscaleBadge.textContent).toBe("2×");
    expect(upscaleBadge.title).toBe("一键开关漫画 2× 超分");

    const received: MangaUpscaleSelectDetail[] = [];
    const onSelect = (e: Event) => {
      const detail = (e as CustomEvent<MangaUpscaleSelectDetail>).detail;
      received.push({ ...detail });
      e.preventDefault();
      detail.handled = true;
    };
    window.addEventListener(FLOAT_BALL_UPSCALE_SELECT_EVENT, onSelect);

    try {
      // First click starts 2x upscale with default "artcnn-c4f32" without opening menu
      upscaleBadge.click();
      expect(menu.hidden).toBe(true);
      expect(received).toEqual([{ model: "artcnn-c4f32", modeLabel: "轻量" }]);
      expect(upscaleBadge.dataset.active).toBe("1");

      // Busy standalone progress reflects done/total
      window.dispatchEvent(
        new CustomEvent<MangaUpscaleUiState>(FLOAT_BALL_UPSCALE_STATE_EVENT, {
          detail: {
            activeModel: "artcnn-c4f32",
            standaloneActive: true,
            done: 3,
            total: 10,
            busy: true,
          },
        }),
      );
      expect(upscaleBadge.dataset.active).toBe("1");
      expect(upscaleBadge.dataset.busy).toBe("1");
      expect(upscaleBadge.textContent).toBe("3/10");

      // Even when M chapter translation is active, quick 2x badge stays visible and clicking turns it off
      handle.setState({ active: true, busy: false });
      window.dispatchEvent(
        new CustomEvent<MangaUpscaleUiState>(FLOAT_BALL_UPSCALE_STATE_EVENT, {
          detail: {
            activeModel: "artcnn-c4f32",
            standaloneActive: false,
            done: 0,
            total: 0,
            busy: false,
          },
        }),
      );
      expect(upscaleBadge.hidden).toBe(false);
      expect(upscaleBadge.dataset.active).toBe("1");
      expect(upscaleBadge.textContent).toBe("2×");

      upscaleBadge.click();
      expect(menu.hidden).toBe(true);
      expect(received[received.length - 1]).toEqual({
        model: "off",
        modeLabel: "关",
      });
      expect(upscaleBadge.dataset.active).toBe("0");

      // Selecting "waifu2x-upconv7" from menu remembers it as lastActiveUpscaleTier
      const waifuBtn = menu.querySelector<HTMLButtonElement>(
        '[data-action="set-upscale"][data-upscale="waifu2x-upconv7"]',
      )!;
      waifuBtn.click();
      expect(received[received.length - 1]).toEqual({
        model: "waifu2x-upconv7",
        modeLabel: "去噪",
      });
      expect(upscaleBadge.dataset.active).toBe("1");

      // Click 2x badge to turn off, then click again -> resumes remembered "waifu2x-upconv7"
      upscaleBadge.click();
      expect(received[received.length - 1]).toEqual({
        model: "off",
        modeLabel: "关",
      });
      expect(upscaleBadge.dataset.active).toBe("0");

      upscaleBadge.click();
      expect(received[received.length - 1]).toEqual({
        model: "waifu2x-upconv7",
        modeLabel: "去噪",
      });
      expect(upscaleBadge.dataset.active).toBe("1");
    } finally {
      window.removeEventListener(FLOAT_BALL_UPSCALE_SELECT_EVENT, onSelect);
      handle.unmount();
      expect(upscaleBadge.hidden).toBe(true);
      dispose();
    }
  });

  it("shows one-click retry-failed menu item when state.errors > 0 and triggers retryAllFailed", () => {
    const { ctx } = createContext({}, true);
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const retryBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="retry-failed"]',
    )!;

    // Hidden initially when there are no errors.
    expect(retryBtn.hidden).toBe(true);

    // Appears with error count when imt:page-state-changed reports errors > 0.
    window.dispatchEvent(
      new CustomEvent("imt:page-state-changed", {
        detail: { active: true, errors: 3 },
      }),
    );
    expect(retryBtn.hidden).toBe(false);
    expect(retryBtn.textContent).toContain("3");

    // Clicking dispatches pageControllerCommand: retryAllFailed when ctx.retryAllFailed is absent.
    retryBtn.click();
    expect(browserMock.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: "pageControllerCommand",
      command: "retryAllFailed",
    });

    // Clears and hides when errors drop back to 0.
    window.dispatchEvent(
      new CustomEvent("imt:page-state-changed", {
        detail: { active: true, errors: 0 },
      }),
    );
    expect(retryBtn.hidden).toBe(true);

    dispose();

    // Calls ctx.retryAllFailed() directly when provided and detects DOM error elements as fallback.
    const errEl = document.createElement("font");
    errEl.dataset.imt = "error";
    document.body.append(errEl);
    const retryAllFailed = vi.fn();
    const { ctx: directCtx } = createContext({ uiLanguage: "en" }, true);
    (directCtx as FeatureContext & { retryAllFailed?: () => void }).retryAllFailed =
      retryAllFailed;
    const disposeDirect = init(directCtx);
    const host2 = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const retryBtn2 = host2.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="retry-failed"]',
    )!;

    expect(retryBtn2.hidden).toBe(false);
    expect(retryBtn2.textContent).toContain("1");
    retryBtn2.click();
    expect(retryAllFailed).toHaveBeenCalledTimes(1);

    disposeDirect();
  });

  it("preserves succeeded: 0 in upscale UI state so skipped pages are never reported as upscaled", () => {
    const { ctx } = createContext({
      manga: { enabled: true, upscaleModel: "waifu2x-upconv7" } as FeatureContext["config"]["manga"],
    });
    const dispose = init(ctx);
    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const dock = (window as Window & { __byokEdgeDock?: EdgeDockBridge })
      .__byokEdgeDock!;
    dock.mountMangaSlot({
      onClick: vi.fn(),
      initialState: { active: false, busy: false },
    });

    window.dispatchEvent(
      new CustomEvent("byok:manga-upscale-state", {
        detail: {
          activeModel: "waifu2x-upconv7",
          standaloneActive: true,
          done: 10,
          succeeded: 0,
          total: 10,
          busy: false,
        },
      }),
    );

    const upscaleLabel = host.shadowRoot!.querySelector<HTMLElement>(".upscale-label")!;
    const upscaleBadge = host.shadowRoot!.querySelector<HTMLButtonElement>(".upscale-badge")!;
    expect(upscaleLabel.textContent).toContain("0");
    expect(upscaleLabel.textContent).not.toContain("10");
    expect(upscaleBadge.title).toContain("0");
    expect(upscaleBadge.title).not.toContain("10");

    dispose();
  });
});
