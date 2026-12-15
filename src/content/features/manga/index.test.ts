import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import { t } from "../../../ui/shared/i18n";
import type { FeatureContext } from "../context";
import { getMangaSiteSelectorRules } from "../../../shared/manga-sites";
import {
  extractMangaSeriesKey,
  initManga,
  tryCaptureDataUrlLocally,
} from "./index";

function createMangaContext(): FeatureContext {
  return {
    config: {
      floatBall: { enabled: true, position: "right" },
      uiTheme: "light",
      manga: {
        enabled: true,
        visionService: "openai-compatible",
        direction: "vertical",
        fontFamily: "default",
        customFont: "",
        fontScale: 1,
        preloadScreens: "all",
        concurrency: 4,
        glossary: "",
        customSites: window.location.hostname || "localhost",
        debugFileLog: false,
      },
    } as unknown as FeatureContext["config"],
    rule: { matches: ["<all_urls>"] },
    translateText: vi.fn(),
    translateParagraph: vi.fn(),
    toggleTranslate: vi.fn(),
    isTranslated: vi.fn(() => false),
  };
}

function mockRect(
  el: Element,
  rect: { left: number; top: number; width: number; height: number },
): void {
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
    x: rect.left,
    y: rect.top,
    left: rect.left,
    top: rect.top,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    width: rect.width,
    height: rect.height,
    toJSON: () => ({}),
  });
}

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement
    .querySelectorAll("[data-byok]")
    .forEach((el) => el.remove());
  delete (window as Window & { __byokMangaUpscaleState?: unknown })
    .__byokMangaUpscaleState;
  delete (window as Window & { __byokEdgeDock?: unknown }).__byokEdgeDock;
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("manga pipeline P0/P1 fixes", () => {
  it("excludes overly broad homepage selectors from rawkuma catch-all rules", () => {
    const rules = getMangaSiteSelectorRules("rawkuma.net");
    const allSelectors = rules.flatMap((r) => r.imageSelectors);
    expect(allSelectors).toContain("#readerarea img");
    expect(allSelectors).not.toContain("#content img");
    expect(allSelectors).not.toContain("#root img");
    expect(allSelectors).not.toContain(".main-container img");
    expect(allSelectors).not.toContain("center img");
    expect(allSelectors).not.toContain(".render img");
    expect(allSelectors).not.toContain("img.comic-thumb");
  });

  it("skips multi-column homepage cover grids and renders M label on standalone fallback button", () => {
    const grid = document.createElement("div");
    grid.className = "cover-grid";
    for (let i = 0; i < 4; i++) {
      const img = document.createElement("img");
      img.src = `https://cdn.example.com/cover-${i}.jpg`;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 400 });
      Object.defineProperty(img, "naturalHeight", { value: 560 });
      mockRect(img, { left: 20 + i * 220, top: 100, width: 200, height: 280 });
      grid.append(img);
    }
    document.body.append(grid);

    const dispose = initManga(createMangaContext());
    const host = document.querySelector<HTMLElement>('[data-byok="manga-button"]')!;
    const btn = host.shadowRoot!.querySelector<HTMLButtonElement>(".m-btn")!;
    expect(btn.querySelector(".m-label")?.textContent).toBe("M");
    expect(btn.querySelector("svg")).toBeNull();

    btn.click();

    const toast = document.querySelector<HTMLElement>('[data-byok="manga-toast"]');
    expect(toast).not.toBeNull();
    expect(toast!.textContent).toContain("已自动跳过封面列表");
    dispose();
  });

  it("strips lazy-src attributes during translation, restores realOrigSrc, and invalidates WeakMap cache on purge", async () => {
    let runtimeListener: ((msg: unknown) => void) | undefined;
    let callCount = 0;
    const sendMessage = vi.fn(async () => {
      callCount++;
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,TRANSLATED_${callCount}_PAYLOAD`,
        translatedCount: 2,
      };
    });

    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: (fn: (msg: unknown) => void) => {
            runtimeListener = fn;
          },
          removeListener: () => {
            runtimeListener = undefined;
          },
        },
      },
    };

    const img = document.createElement("img");
    img.setAttribute("src", "https://cdn.example.com/loading.gif");
    img.setAttribute("data-src", "https://cdn.example.com/chapter/page-1.jpg");
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 800 });
    Object.defineProperty(img, "naturalHeight", { value: 1200 });
    mockRect(img, { left: 100, top: 40, width: 800, height: 1200 });
    document.body.append(img);

    const dispose = initManga(createMangaContext());
    expect(runtimeListener).toBeTypeOf("function");

    // 1. Right-click translate image via contextmenu + runtime message
    img.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, clientX: 200, clientY: 200 }),
    );
    runtimeListener!({
      type: "byok_context_translate_image",
      srcUrl: "https://cdn.example.com/chapter/page-1.jpg",
    });
    await vi.waitFor(() => {
      expect(img.dataset.byokTranslated).toBe("1");
    });
    expect(callCount).toBe(1);
    expect(img.getAttribute("data-src")).toBeNull();
    expect(img.src).toContain("TRANSLATED_1_PAYLOAD");

    // 2. Right-click again to restore original (must restore realOrigSrc, not loading.gif)
    runtimeListener!({
      type: "byok_context_translate_image",
      srcUrl: img.src,
    });
    expect(img.dataset.byokTranslated).toBeUndefined();
    expect(img.src).toBe("https://cdn.example.com/chapter/page-1.jpg");
    expect(img.getAttribute("data-src")).toBe(
      "https://cdn.example.com/chapter/page-1.jpg",
    );

    // 3. Purge cache -> bumps cacheGeneration and invalidates WeakMap translatedUrl
    runtimeListener!({ type: "byok_manga_cache_purged", maxAgeMs: 0 });

    // 4. Translating again must hit background (not stale WeakMap cache)
    runtimeListener!({
      type: "byok_context_translate_image",
      srcUrl: "https://cdn.example.com/chapter/page-1.jpg",
    });
    await vi.waitFor(() => {
      expect(callCount).toBe(2);
    });
    expect(img.src).toContain("TRANSLATED_2_PAYLOAD");

    dispose();
  });

  it("updates and restores paired CSS background-image display layers (e.g. X.com react-native-web)", async () => {
    const origUrl = "https://pbs.twimg.com/media/HZOwMDbbIAAhZxB?format=jpg&name=4096x4096";
    const translatedDataUrl = "data:image/webp;base64,X_TRANSLATED_PAYLOAD";
    let runtimeListener: ((msg: unknown) => void) | undefined;
    const sendMessage = vi.fn(async () => ({
      ok: true,
      dataUrl: translatedDataUrl,
      translatedCount: 4,
    }));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: (fn: (msg: unknown) => void) => {
            runtimeListener = fn;
          },
          removeListener: () => {
            runtimeListener = undefined;
          },
        },
      },
    };

    const wrapper = document.createElement("div");
    const bgDiv = document.createElement("div");
    bgDiv.style.backgroundImage = `url("${origUrl}")`;
    const img = document.createElement("img");
    img.src = origUrl;
    img.style.opacity = "0";
    img.style.zIndex = "-1";
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 1920 });
    Object.defineProperty(img, "naturalHeight", { value: 1080 });
    mockRect(img, { left: 100, top: 40, width: 872, height: 491 });
    wrapper.append(bgDiv, img);
    document.body.append(wrapper);

    const dispose = initManga(createMangaContext());
    expect(runtimeListener).toBeTypeOf("function");

    img.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, clientX: 200, clientY: 200 }),
    );
    runtimeListener!({
      type: "byok_context_translate_image",
      srcUrl: origUrl,
    });
    await vi.waitFor(() => {
      expect(img.dataset.byokTranslated).toBe("1");
    });
    expect(bgDiv.style.backgroundImage).toContain("X_TRANSLATED_PAYLOAD");

    // Second right-click restores both img.src and paired background-image
    runtimeListener!({
      type: "byok_context_translate_image",
      srcUrl: translatedDataUrl,
    });
    expect(img.dataset.byokTranslated).toBeUndefined();
    expect(img.src).toBe(origUrl);
    expect(bgDiv.style.backgroundImage).toContain("pbs.twimg.com/media/HZOwMDbbIAAhZxB");

    dispose();
  });

  it("auto-detects single-image wrapper chapters (e.g. webtoonclub.com), mounts M button on manual start, and translates dynamically appended pages", async () => {
    const calledUrls: string[] = [];
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      if (msg.imageUrl) calledUrls.push(msg.imageUrl);
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,PAGE_${calledUrls.length}`,
        translatedCount: 2,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const chapterContainer = document.createElement("div");
    chapterContainer.className = "mx-auto max-w-4xl";
    const addPage = (num: number) => {
      const slot = document.createElement("div");
      slot.className = "relative";
      const img = document.createElement("img");
      img.src = `https://webtoon-example.test/uploads/00${num}.webp`;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 800 });
      Object.defineProperty(img, "naturalHeight", { value: 1500 });
      mockRect(img, { left: 100, top: (num - 1) * 1500, width: 800, height: 1500 });
      slot.append(img);
      chapterContainer.append(slot);
      return img;
    };

    for (let i = 1; i <= 4; i++) addPage(i);
    document.body.append(chapterContainer);

    const helper = (
      globalThis as unknown as {
        BYOKMangaPageHelper?: { isAutoDetectedMangaPage?: () => boolean };
      }
    ).BYOKMangaPageHelper;
    expect(helper?.isAutoDetectedMangaPage?.()).toBe(true);

    const dispose = initManga(createMangaContext());
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));

    await vi.waitFor(() => {
      expect(calledUrls).toHaveLength(4);
    });

    // M button should be mounted on manual start even on non-whitelisted host
    const standalone = document.querySelector('[data-byok="manga-button"]');
    expect(standalone?.shadowRoot?.querySelector(".m-btn")?.textContent?.trim()).toBe("M");

    // Dynamically mount page 5 (simulating virtualized scroll reader)
    addPage(5);
    await vi.waitFor(
      () => {
        expect(calledUrls).toContain("https://webtoon-example.test/uploads/005.webp");
      },
      { timeout: 2000 },
    );

    dispose();
  });

  it("auto-translates when a single-page SPA reader swaps img.src in place without interfering with original peek", async () => {
    const calls: Array<{ url: string; order: number }> = [];
    const sendMessage = vi.fn(
      async (msg: { imageUrl?: string; pageOrder?: number }) => {
        calls.push({ url: msg.imageUrl ?? "", order: msg.pageOrder ?? -1 });
        return {
          ok: true,
          dataUrl: `data:image/webp;base64,SPA_PAGE_${calls.length}`,
          translatedCount: 3,
        };
      },
    );
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const img = document.createElement("img");
    img.id = "img";
    img.src = "https://eh-example.test/pages/page-1.jpg";
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 900 });
    Object.defineProperty(img, "naturalHeight", { value: 1300 });
    mockRect(img, { left: 100, top: 20, width: 900, height: 1300 });
    document.body.append(img);

    const dispose = initManga(createMangaContext());
    onTestFinished(dispose);
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));

    await vi.waitFor(() => {
      expect(calls).toHaveLength(1);
      expect(img.dataset.byokTranslated).toBe("1");
    });
    expect(calls[0]).toEqual({
      url: "https://eh-example.test/pages/page-1.jpg",
      order: 0,
    });

    // A framework writing back the original must get the cached translation, without a request.
    img.src = "https://eh-example.test/pages/page-1.jpg";
    await new Promise((r) => setTimeout(r, 450));
    expect(img.src).toBe("data:image/webp;base64,SPA_PAGE_1");
    expect(calls).toHaveLength(1);

    // Site swaps the SAME <img> element to page 2 -> must auto-translate with incremented pageOrder
    img.src = "https://eh-example.test/pages/page-2.jpg";
    await vi.waitFor(
      () => {
        expect(calls).toHaveLength(2);
        expect(img.src).toContain("SPA_PAGE_2");
      },
      { timeout: 2000 },
    );
    expect(calls[1]).toEqual({
      url: "https://eh-example.test/pages/page-2.jpg",
      order: 1,
    });
  });

  it.each(["M", "2x"])("preserves page turns during Alt peek and on immediate %s stop", async (mode) => {
    const sendMessage = vi.fn(async ({ imageUrl }: { imageUrl: string }) => ({
      ok: true,
      upscaled: true,
      translatedCount: 1,
      dataUrl: `data:image/webp;base64,PAGE_${imageUrl.includes("p2") ? 2 : 1}`,
    }));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: { sendMessage, onMessage: { addListener: vi.fn(), removeListener: vi.fn() } },
    };
    const img = document.createElement("img");
    const base = `https://peek.test/${mode}/`;
    img.src = base + "p1.jpg";
    Object.defineProperties(img, {
      complete: { value: true },
      naturalWidth: { value: 900 },
      naturalHeight: { value: 1300 },
    });
    mockRect(img, { left: 100, top: 20, width: 900, height: 1300 });
    document.body.append(img);
    const setActive = (active: boolean) => window.dispatchEvent(
      mode === "M"
        ? new CustomEvent("byok:translate-manga")
        : new CustomEvent("byok:manga-upscale-select", {
            detail: { model: active ? "artcnn-c4f32" : "off" }, cancelable: true,
          }),
    );
    onTestFinished(initManga(createMangaContext()));
    setActive(true);
    await vi.waitFor(() => expect(img.src).toContain("PAGE_1"));
    document.dispatchEvent(new PointerEvent("pointermove", { clientX: 250, clientY: 250 }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt" }));
    expect(img.src).toBe(base + "p1.jpg");
    img.src = base + "p2.jpg";
    // Let the reader's mutation observer run while the original is still visible.
    await new Promise((resolve) => setTimeout(resolve, 450));
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt" }));
    expect(img.src).toBe(base + "p2.jpg");
    await vi.waitFor(() => expect(img.src).toContain("PAGE_2"));
    expect(sendMessage.mock.calls.map(([msg]) => msg.imageUrl)).toEqual([base + "p1.jpg", base + "p2.jpg"]);
    img.src = base + "p3.jpg";
    setActive(false);
    expect(img.src).toBe(base + "p3.jpg");
    expect(img.dataset.byokTranslated).toBeUndefined();
  });

  it("auto-follows across full-page reloads via per-tab sessionStorage until user turns M off", async () => {
    const calls: Array<{ url: string; order: number }> = [];
    const sendMessage = vi.fn(
      async (msg: { imageUrl?: string; pageOrder?: number }) => {
        calls.push({ url: msg.imageUrl ?? "", order: msg.pageOrder ?? -1 });
        return {
          ok: true,
          dataUrl: `data:image/webp;base64,RELOAD_PAGE_${calls.length}`,
          translatedCount: 2,
        };
      },
    );
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const mountSinglePageImg = (url: string) => {
      document.body.replaceChildren();
      const img = document.createElement("img");
      img.id = "img";
      img.src = url;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 900 });
      Object.defineProperty(img, "naturalHeight", { value: 1300 });
      mockRect(img, { left: 100, top: 20, width: 900, height: 1300 });
      document.body.append(img);
      return img;
    };

    // Page 1: user manually clicks M
    mountSinglePageImg("https://eh-example.test/g/100/page-1.jpg");
    const dispose1 = initManga(createMangaContext());
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.order).toBe(0);
    // Simulate navigation teardown (disposes without clearing sessionStorage)
    dispose1();

    // Page 2: fresh initManga after full-page reload -> must auto-translate without clicking M
    const img2 = mountSinglePageImg("https://eh-example.test/g/100/page-2.jpg");
    const dispose2 = initManga(createMangaContext());
    await vi.waitFor(() => {
      expect(calls).toHaveLength(2);
      expect(img2.dataset.byokTranslated).toBe("1");
    });
    expect(calls[1]).toEqual({
      url: "https://eh-example.test/g/100/page-2.jpg",
      order: 1,
    });

    // User clicks M off on page 2 -> restores image & clears auto-follow session
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));
    expect(img2.dataset.byokTranslated).toBeUndefined();
    dispose2();

    // Page 3: fresh initManga must NOT auto-translate now that user turned M off
    mountSinglePageImg("https://eh-example.test/g/100/page-3.jpg");
    const dispose3 = initManga(createMangaContext());
    await new Promise((r) => setTimeout(r, 450));
    expect(calls).toHaveLength(2);
    dispose3();
  });

  function startPendingPage(name: string, lazy = false) {
    const url = `https://race.test/${name}.jpg`;
    const makeImage = () => {
      const img = document.createElement("img");
      img.src = url;
      Object.defineProperties(img, {
        complete: { value: true },
        naturalWidth: { value: 900 },
        naturalHeight: { value: 1300 },
      });
      mockRect(img, { left: 100, top: 20, width: 900, height: 1300 });
      return img;
    };
    const img = makeImage();
    if (lazy) {
      img.src = "https://race.test/loading.gif";
      img.dataset.src = url;
    }
    document.body.append(img);
    const replies: Array<(incomplete?: boolean, sameLanguage?: boolean) => void> = [];
    const sendMessage = vi.fn((msg: { imageUrl: string }) =>
      new Promise((resolve) => {
        const n = replies.length;
        replies.push((incomplete = false, sameLanguage = false) => resolve(sameLanguage
          ? { ok: true, sameLanguage, translatedCount: 0 }
          : { ok: true, dataUrl: `data:image/webp;base64,RESULT_${n}`, translatedCount: 1, incomplete },
        ));
      }),
    );
    const addListener = vi.fn();
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: { sendMessage, onMessage: { addListener, removeListener: vi.fn() } },
    };
    const state = () => {
      const receive = vi.fn();
      addListener.mock.calls.at(-1)![0]({ type: "byok_manga_get_state" }, {}, receive);
      return receive.mock.calls[0]![0];
    };
    const toggle = () => window.dispatchEvent(new CustomEvent("byok:translate-manga"));
    const ctx = createMangaContext();
    const dispose = initManga(ctx);
    toggle();
    return { ctx, img, url, makeImage, replies, sendMessage, state, toggle, dispose };
  }

  it.each(["same page", "next page", "off"])(
    "settles a pending M request after toggling the chapter to %s",
    async (mode) => {
      const { img, url, replies, sendMessage, state, toggle, dispose } =
        startPendingPage(`toggle-${mode.replace(" ", "-")}`);
      try {
        await vi.waitFor(() => expect(replies).toHaveLength(1));
        toggle();
        if (mode === "next page") img.src = "https://race.test/next-after-toggle.jpg";
        if (mode !== "off") toggle();
        replies[0]!();
        await Promise.resolve();
        if (mode === "off") {
          expect(img.src).toBe(url);
          expect(state()).toMatchObject({ chapterActive: false, chapterDone: 0, chapterTotal: 0 });
          return;
        }
        if (mode === "next page") {
          await vi.waitFor(() => expect(replies).toHaveLength(2));
          expect(img.src).toBe("https://race.test/next-after-toggle.jpg");
          expect(sendMessage.mock.calls[1]![0].imageUrl).toBe(img.src);
          replies[1]!();
        }
        await vi.waitFor(() => expect(img.src).toContain(mode === "next page" ? "RESULT_1" : "RESULT_0"));
        expect(sendMessage).toHaveBeenCalledTimes(mode === "next page" ? 2 : 1);
        expect(state()).toMatchObject({ chapterDone: 1, chapterTotal: 1, exportCount: 1 });
      } finally {
        dispose();
      }
    },
  );

  it.each([0, 450])("hands off to a remounted page after %i ms without another request or progress slot", async (delay) => {
    const { img, url, makeImage, replies, sendMessage, state, toggle, dispose } = startPendingPage(`remount-${delay}`);
    try {
      await vi.waitFor(() => expect(replies).toHaveLength(1));
      const replacement = makeImage();
      img.replaceWith(replacement);
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      replies[0]!();
      await Promise.resolve();
      expect(replacement.src).toContain("RESULT_0");
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(state()).toMatchObject({ chapterDone: 1, chapterTotal: 1, exportCount: 1 });
      toggle();
      expect(replacement.src).toBe(url);
    } finally {
      dispose();
    }
  });

  it("reapplies a translation when the framework restores an excluded lazy placeholder", async () => {
    const { img, replies, sendMessage, state, dispose } = startPendingPage("placeholder-reset", true);
    try {
      const placeholder = img.src;
      await vi.waitFor(() => expect(replies).toHaveLength(1));
      replies[0]!();
      await vi.waitFor(() => expect(img.src).toContain("RESULT_0"));
      img.src = placeholder;
      await vi.waitFor(() => expect(img.src).toContain("RESULT_0"));
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(state()).toMatchObject({ chapterDone: 1, chapterTotal: 1 });
    } finally {
      dispose();
    }
  });

  it.each(["M", "2x"])("follows a delayed lazy page change after reapplying the %s result", async (mode) => {
    const first = `https://race.test/delayed-${mode}-1.jpg`;
    const next = `https://race.test/delayed-${mode}-2.jpg`;
    const placeholder = "https://race.test/loading.gif";
    const img = document.createElement("img");
    img.src = placeholder;
    img.dataset.src = first;
    Object.defineProperties(img, {
      complete: { value: true },
      naturalWidth: { value: 800 },
      naturalHeight: { value: 1200 },
    });
    mockRect(img, { left: 100, top: 20, width: 800, height: 1200 });
    document.body.append(img);
    // Real rendered pages exceed the helper's tiny data URL placeholder threshold.
    const result = (url: string) => `data:image/webp;base64,${"a".repeat(600)}${url === first ? "P1" : "P2"}`;
    const sendMessage = vi.fn(async ({ imageUrl }: { imageUrl: string }) => ({
      ok: true, translatedCount: 1, upscaled: true, dataUrl: result(imageUrl),
    }));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: { sendMessage, onMessage: { addListener: vi.fn(), removeListener: vi.fn() } },
    };
    const toggle = (enabled: boolean) => window.dispatchEvent(mode === "M"
      ? new CustomEvent("byok:translate-manga")
      : new CustomEvent("byok:manga-upscale-select", {
          detail: { model: enabled ? "artcnn-c4f32" : "off" }, cancelable: true,
        }));
    const dispose = initManga(createMangaContext());
    try {
      toggle(true);
      await vi.waitFor(() => expect(img.src).toBe(result(first)));
      img.src = placeholder;
      await vi.waitFor(() => expect(img.src).toBe(result(first)));
      expect(sendMessage).toHaveBeenCalledTimes(1);
      img.dataset.src = next;
      await vi.waitFor(() => expect(img.src).toBe(result(next)));
      img.src = placeholder;
      await vi.waitFor(() => expect(img.src).toBe(result(next)));
      expect(sendMessage.mock.calls.map(([msg]) => msg.imageUrl)).toEqual([first, next]);
      toggle(false);
      expect(img.src).toBe(next);
      expect(img.dataset.src).toBe(next);
    } finally {
      dispose();
    }
  });

  it("accepts a lazy URL promoted to src while currentSrc still points to the placeholder", async () => {
    const { img, url, replies, sendMessage, state, dispose } = startPendingPage("lazy", true);
    try {
      await vi.waitFor(() => expect(replies).toHaveLength(1));
      expect(sendMessage.mock.calls[0]![0].imageUrl).toBe(url);
      Object.defineProperty(img, "currentSrc", { value: img.src, configurable: true });
      img.src = url;
      delete img.dataset.src;
      replies[0]!();
      await vi.waitFor(() => expect(img.src).toContain("RESULT_0"));
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(state()).toMatchObject({ chapterDone: 1, chapterTotal: 1 });
    } finally {
      dispose();
    }
  });

  it.each(["lazy", "picture"])("keeps a reused %s node separate from its remounted page while currentSrc is stale", async (kind) => {
    const { img, url, makeImage, replies, sendMessage, state, dispose } = startPendingPage(`swap-${kind}`);
    try {
      await vi.waitFor(() => expect(replies).toHaveLength(1));
      const next = url + "?page=2";
      Object.defineProperty(img, "currentSrc", { value: url, configurable: true });
      if (kind === "lazy") {
        img.src = "https://race.test/loading.gif";
        img.dataset.src = next;
      } else {
        const picture = document.createElement("picture");
        img.replaceWith(picture);
        picture.append(img);
        img.src = next;
      }
      const first = makeImage();
      mockRect(first, { left: 100, top: 1400, width: 900, height: 1300 });
      document.body.append(first);
      replies[0]!();
      await vi.waitFor(() => expect(replies).toHaveLength(2));
      expect(first.src).toContain("RESULT_0");
      expect(img.src).not.toContain("RESULT_0");
      expect(sendMessage.mock.calls[1]![0].imageUrl).toBe(next);
      replies[1]!();
      await vi.waitFor(() => expect(img.src).toContain("RESULT_1"));
      expect(state()).toMatchObject({ chapterDone: 2, chapterTotal: 2 });
    } finally {
      dispose();
    }
  });

  it("queues a remounted page at the new upscale tier if its first response is stale", async () => {
    const { img, makeImage, replies, state, dispose } = startPendingPage("tier");
    try {
      await vi.waitFor(() => expect(replies).toHaveLength(1));
      const replacement = makeImage();
      img.replaceWith(replacement);
      await new Promise((resolve) => setTimeout(resolve, 420));
      window.dispatchEvent(new CustomEvent("byok:manga-upscale-select", {
        detail: { model: "artcnn-c4f32" }, cancelable: true,
      }));
      replies[0]!();
      await vi.waitFor(() => expect(replies).toHaveLength(2));
      expect(replacement.src).not.toContain("RESULT_0");
      replies[1]!();
      await vi.waitFor(() => expect(replacement.src).toContain("RESULT_1"));
      expect(state()).toMatchObject({ chapterDone: 1, chapterTotal: 1 });
    } finally {
      dispose();
    }
  });

  it("does not report a detached page as done and reuses the response on later mount", async () => {
    const { img, makeImage, replies, sendMessage, state, dispose } = startPendingPage("detached");
    try {
      await vi.waitFor(() => expect(replies).toHaveLength(1));
      img.remove();
      replies[0]!();
      await Promise.resolve();
      expect(state().chapterDone).toBe(0);
      const next = makeImage();
      document.body.append(next);
      await vi.waitFor(() => expect(next.src).toContain("RESULT_0"));
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(state()).toMatchObject({ chapterDone: 1, chapterTotal: 1 });
    } finally {
      dispose();
    }
  });

  it("displays partial results but retries on the next chapter run", async () => {
    const { img, replies, toggle, dispose } = startPendingPage("partial");
    try {
      await vi.waitFor(() => expect(replies).toHaveLength(1));
      replies[0]!(true);
      await vi.waitFor(() => expect(img.src).toContain("RESULT_0"));
      toggle();
      toggle();
      await vi.waitFor(() => expect(replies).toHaveLength(2));
      replies[1]!();
      await vi.waitFor(() => expect(img.src).toContain("RESULT_1"));
    } finally {
      dispose();
    }
  });

  it("never overwrites a newly swapped page with a stale in-flight translation and automatically translates the new page", async () => {
    const resolvers: Array<() => void> = [];
    const calls: string[] = [];
    const sendMessage = vi.fn(
      (msg: { imageUrl?: string }) =>
        new Promise<{ ok: boolean; dataUrl: string; translatedCount: number }>(
          (resolve) => {
            const url = msg.imageUrl ?? "";
            calls.push(url);
            const idx = calls.length;
            resolvers.push(() =>
              resolve({
                ok: true,
                dataUrl: `data:image/webp;base64,TRANSLATED_${idx}`,
                translatedCount: 2,
              }),
            );
          },
        ),
    );
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const img = document.createElement("img");
    img.id = "img";
    img.src = "https://eh-example.test/g/200/page-1.jpg";
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 900 });
    Object.defineProperty(img, "naturalHeight", { value: 1300 });
    mockRect(img, { left: 100, top: 20, width: 900, height: 1300 });
    document.body.append(img);

    const dispose = initManga(createMangaContext());
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));
    await vi.waitFor(() => expect(calls).toEqual(["https://eh-example.test/g/200/page-1.jpg"]));

    // User flips to Page 2 while Page 1 is still in-flight
    img.src = "https://eh-example.test/g/200/page-2.jpg";

    // Page 1 response finally arrives -> must NOT overwrite Page 2, and must immediately queue Page 2
    resolvers[0]!();
    await vi.waitFor(() =>
      expect(calls).toEqual([
        "https://eh-example.test/g/200/page-1.jpg",
        "https://eh-example.test/g/200/page-2.jpg",
      ]),
    );
    expect(img.src).toBe("https://eh-example.test/g/200/page-2.jpg");

    // Page 2 finishes -> applied cleanly
    resolvers[1]!();
    await vi.waitFor(() => {
      expect(img.src).toBe("data:image/webp;base64,TRANSLATED_2");
      expect(img.dataset.byokTranslated).toBe("1");
    });

    dispose();
  });

  it("does not deadlock a replacement initManga instance on SPA pushState while prior request is in-flight", async () => {
    const resolvers: Array<() => void> = [];
    const calls: string[] = [];
    const sendMessage = vi.fn(
      (msg: { imageUrl?: string }) =>
        new Promise<{ ok: boolean; dataUrl: string; translatedCount: number }>(
          (resolve) => {
            calls.push(msg.imageUrl ?? "");
            const idx = calls.length;
            resolvers.push(() =>
              resolve({
                ok: true,
                dataUrl: `data:image/webp;base64,SPA_REMOUNT_${idx}`,
                translatedCount: 1,
              }),
            );
          },
        ),
    );
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const img = document.createElement("img");
    img.id = "img";
    img.src = "https://spa-reader.test/ch/1/p1.jpg";
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 900 });
    Object.defineProperty(img, "naturalHeight", { value: 1300 });
    mockRect(img, { left: 100, top: 20, width: 900, height: 1300 });
    document.body.append(img);

    const dispose1 = initManga(createMangaContext());
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));
    await vi.waitFor(() => expect(calls).toHaveLength(1));

    // SPA pushState disposes old instance while Page 1 request is still pending and swaps src
    dispose1();
    img.src = "https://spa-reader.test/ch/1/p2.jpg";

    const dispose2 = initManga(createMangaContext());
    await vi.waitFor(() =>
      expect(calls).toEqual([
        "https://spa-reader.test/ch/1/p1.jpg",
        "https://spa-reader.test/ch/1/p2.jpg",
      ]),
    );

    resolvers[0]!();
    resolvers[1]!();
    await vi.waitFor(() =>
      expect(img.src).toBe("data:image/webp;base64,SPA_REMOUNT_2"),
    );

    dispose2();
  });

  it("clears and restores sibling <picture><source srcset> around translated images and reads blob: URLs locally", async () => {
    const received: Array<{ imageUrl?: string; imageDataUrl?: string }> = [];
    const sendMessage = vi.fn(
      async (msg: { imageUrl?: string; imageDataUrl?: string }) => {
        received.push({
          imageUrl: msg.imageUrl,
          imageDataUrl: msg.imageDataUrl,
        });
        return {
          ok: true,
          dataUrl: "data:image/webp;base64,PIC_TRANSLATED",
          translatedCount: 1,
        };
      },
    );
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      blob: async () => new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" }),
    } as unknown as Response);

    const picture = document.createElement("picture");
    const source = document.createElement("source");
    source.setAttribute("srcset", "https://cdn.test/p1.avif");
    const img = document.createElement("img");
    img.src = "blob:https://localhost/page-1-uuid";
    Object.defineProperty(img, "complete", { value: false, configurable: true });
    Object.defineProperty(img, "naturalWidth", { value: 900 });
    Object.defineProperty(img, "naturalHeight", { value: 1300 });
    mockRect(img, { left: 100, top: 20, width: 900, height: 1300 });
    picture.append(source, img);
    document.body.append(picture);

    const dispose = initManga(createMangaContext());
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));

    await vi.waitFor(() => {
      expect(received).toHaveLength(1);
      expect(img.dataset.byokTranslated).toBe("1");
    });
    expect(received[0]!.imageDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(source.getAttribute("srcset")).toBeNull();

    // Stop restores <source srcset> cleanly
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));
    expect(source.getAttribute("srcset")).toBe("https://cdn.test/p1.avif");

    fetchSpy.mockRestore();
    dispose();
  });

  it("distinguishes horizontal swipe manga carousels from multi-column cover grids and preserves 1x1 lazy data-url slices", async () => {
    const helper = (
      globalThis as unknown as {
        BYOKMangaPageHelper: {
          isMultiColCoverGrid: (
            input: Array<{ top: number; left: number; width?: number }>,
          ) => boolean;
        };
      }
    ).BYOKMangaPageHelper;

    // Horizontal swipe reader (e.g. Cubari/Guya): full-page slides spaced across viewports
    expect(
      helper.isMultiColCoverGrid([
        { top: 0, left: 307, width: 915 },
        { top: 0, left: 1257, width: 844 },
        { top: 0, left: 2155, width: 879 },
        { top: 0, left: 3437, width: 144 },
        { top: 0, left: 4352, width: 144 },
        { top: 0, left: 5267, width: 144 },
      ]),
    ).toBe(false);

    // Real cover thumbnail grid (e.g. 3 covers side-by-side inside one viewport)
    expect(
      helper.isMultiColCoverGrid([
        { top: 20, left: 40, width: 240 },
        { top: 20, left: 310, width: 240 },
        { top: 20, left: 580, width: 240 },
      ]),
    ).toBe(true);

    // Mobile 390px viewport: allows full-width horizontal swipe slides while still blocking 3-col mobile cover grids
    const origInnerWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
    try {
      expect(
        helper.isMultiColCoverGrid([
          { top: 0, left: 0, width: 390 },
          { top: 0, left: 390, width: 390 },
          { top: 0, left: 780, width: 390 },
        ]),
      ).toBe(false);
      expect(
        helper.isMultiColCoverGrid([
          { top: 20, left: 10, width: 115 },
          { top: 20, left: 135, width: 115 },
          { top: 20, left: 260, width: 115 },
        ]),
      ).toBe(true);
    } finally {
      Object.defineProperty(window, "innerWidth", {
        value: origInnerWidth,
        configurable: true,
      });
    }

    // 1x1 loaded placeholder with data-url (e.g. Webtoons) must be discovered via site rule
    const calls: string[] = [];
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      calls.push(msg.imageUrl ?? "");
      return {
        ok: true,
        dataUrl: "data:image/webp;base64,WEBTOON_OK",
        translatedCount: 1,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const origHref = window.location.href;
    window.history.replaceState({}, "", "/en/fantasy/demo/viewer");
    const list = document.createElement("div");
    list.id = "_imageList";
    const img = document.createElement("img");
    img.src = "https://webtoons-static.pstatic.net/image/bg_transparency.png";
    img.setAttribute("data-url", "https://webtoon-phinf.pstatic.net/slice-3.jpg");
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 1 });
    Object.defineProperty(img, "naturalHeight", { value: 1 });
    mockRect(img, { left: 100, top: 2400, width: 700, height: 1140 });
    list.append(img);
    document.body.append(list);

    const dispose = initManga(createMangaContext());
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));
    await vi.waitFor(() =>
      expect(calls).toContain("https://webtoon-phinf.pstatic.net/slice-3.jpg"),
    );

    dispose();
    window.history.replaceState({}, "", origHref);
  });

  it("clears stale imageRecords when SPA pushState remounts initManga after Page 1 already finished translating", async () => {
    const calls: string[] = [];
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      calls.push(msg.imageUrl ?? "");
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,DONE_PAGE_${calls.length}`,
        translatedCount: 2,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const img = document.createElement("img");
    img.id = "img";
    img.src = "https://spa-completed.test/ch/1/p1.jpg";
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 900 });
    Object.defineProperty(img, "naturalHeight", { value: 1300 });
    mockRect(img, { left: 100, top: 20, width: 900, height: 1300 });
    document.body.append(img);

    const dispose1 = initManga(createMangaContext());
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));
    await vi.waitFor(() => {
      expect(calls).toEqual(["https://spa-completed.test/ch/1/p1.jpg"]);
      expect(img.src).toBe("data:image/webp;base64,DONE_PAGE_1");
    });

    // SPA pushState disposes old initManga and reuses the same <img> for Page 2
    dispose1();
    img.src = "https://spa-completed.test/ch/1/p2.jpg";

    const dispose2 = initManga(createMangaContext());
    await vi.waitFor(() => {
      expect(calls).toEqual([
        "https://spa-completed.test/ch/1/p1.jpg",
        "https://spa-completed.test/ch/1/p2.jpg",
      ]);
      expect(img.src).toBe("data:image/webp;base64,DONE_PAGE_2");
    });

    dispose2();
  });

  it("supports interactive single-image picker on wrapped <picture> links for mobile browsers without context menus", async () => {
    const calls: Array<{ url: string; order: number }> = [];
    const sendMessage = vi.fn(
      async (msg: { imageUrl?: string; pageOrder?: number }) => {
        calls.push({ url: msg.imageUrl ?? "", order: msg.pageOrder ?? 99 });
        return {
          ok: true,
          dataUrl: "data:image/webp;base64,PICKED_SINGLE_IMG",
          translatedCount: 1,
        };
      },
    );
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const link = document.createElement("a");
    link.href = "https://danbooru.donmai.us/posts/12745069";
    let linkClicked = false;
    link.addEventListener("click", () => {
      linkClicked = true;
    });
    const picture = document.createElement("picture");
    const source = document.createElement("source");
    source.setAttribute("srcset", "https://cdn.donmai.us/sample/single.webp");
    const img = document.createElement("img");
    img.id = "image";
    img.src = "https://cdn.donmai.us/sample/single.jpg";
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 850 });
    Object.defineProperty(img, "naturalHeight", { value: 1006 });
    mockRect(img, { left: 8, top: 25, width: 345, height: 408 });
    picture.append(source, img);
    link.append(picture);
    document.body.append(link);

    const dispose = initManga(createMangaContext());

    // Enter picker mode via float-ball custom event
    window.dispatchEvent(new CustomEvent("byok:pick-manga-image", { cancelable: true }));
    expect(document.querySelector('[data-byok="manga-picker-banner"]')).not.toBeNull();

    // Tap the wrapped image -> intercepts link navigation, removes banner, translates ONLY this image, clears <source srcset>
    const clickEv = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      clientX: 120,
      clientY: 160,
    });
    img.dispatchEvent(clickEv);

    expect(linkClicked).toBe(false);
    expect(document.querySelector('[data-byok="manga-picker-banner"]')).toBeNull();
    await vi.waitFor(() => {
      expect(calls).toEqual([
        { url: "https://cdn.donmai.us/sample/single.jpg", order: -1 },
      ]);
      expect(img.dataset.byokTranslated).toBe("1");
    });
    expect(source.getAttribute("srcset")).toBeNull();

    // Pick the same translated image again -> restores original image and <source srcset>
    window.dispatchEvent(new CustomEvent("byok:pick-manga-image", { cancelable: true }));
    img.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 120, clientY: 160 }),
    );
    expect(img.dataset.byokTranslated).toBeUndefined();
    expect(source.getAttribute("srcset")).toBe("https://cdn.donmai.us/sample/single.webp");

    // Verify booru single-image selector rule matches danbooru.donmai.us
    const danbooruRules = getMangaSiteSelectorRules("danbooru.donmai.us");
    expect(danbooruRules.some((r) => r.imageSelectors.includes("img#image"))).toBe(true);

    dispose();
  });

  it("does not misclassify layout wrappers like .sidebar-container as bad manga ancestors while still excluding real sidebars", () => {
    const helper = (
      globalThis as unknown as {
        BYOKMangaPageHelper: {
          isBadMangaAncestor: (el: Element | null) => boolean;
        };
      }
    ).BYOKMangaPageHelper;

    // Danbooru-style layout: <div class="sidebar-container"> wraps both <aside id="sidebar"> and <section id="content">
    const wrapper = document.createElement("div");
    wrapper.className = "sidebar-container flex sm:flex-col gap-3";
    const aside = document.createElement("aside");
    aside.id = "sidebar";
    const sidebarImg = document.createElement("img");
    aside.append(sidebarImg);

    const content = document.createElement("section");
    content.id = "content";
    const imgContainer = document.createElement("section");
    imgContainer.className = "image-container note-container";
    const picture = document.createElement("picture");
    const mainImg = document.createElement("img");
    mainImg.id = "image";
    picture.append(mainImg);
    imgContainer.append(picture);
    content.append(imgContainer);

    wrapper.append(aside, content);
    document.body.append(wrapper);

    expect(helper.isBadMangaAncestor(mainImg)).toBe(false);
    expect(helper.isBadMangaAncestor(sidebarImg)).toBe(true);

    // Real sidebar div without <aside> tag must still be excluded
    const divSidebar = document.createElement("div");
    divSidebar.className = "sidebar-box";
    const divSidebarImg = document.createElement("img");
    divSidebar.append(divSidebarImg);
    document.body.append(divSidebar);
    expect(helper.isBadMangaAncestor(divSidebarImg)).toBe(true);
  });

  it("enforces point-in-rect for overlays, exempts own float-ball UI, handles Escape/drag, and auto-detects narrow mobile chapters", async () => {
    const calls: string[] = [];
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      calls.push(msg.imageUrl ?? "");
      return {
        ok: true,
        dataUrl: "data:image/webp;base64,PICKED_TARGET",
        translatedCount: 1,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    // P1 #1: distant sibling banner must NOT be picked when tapping overlay over comic image
    const main = document.createElement("main");
    const banner = document.createElement("img");
    banner.src = "https://cdn.test/banner.jpg";
    mockRect(banner, { left: 0, top: 0, width: 600, height: 120 });

    const content = document.createElement("div");
    const pic = document.createElement("picture");
    const comic = document.createElement("img");
    comic.src = "https://cdn.test/comic-page.jpg";
    mockRect(comic, { left: 10, top: 200, width: 340, height: 480 });
    pic.append(comic);

    const overlay = document.createElement("div");
    const noteSpan = document.createElement("span");
    overlay.append(noteSpan);
    content.append(pic, overlay);
    main.append(banner, content);

    // P1 #2: float-ball UI host sitting over the comic image
    const floatHost = document.createElement("div");
    floatHost.dataset.imt = "float-ball";
    const floatBtn = document.createElement("button");
    let floatBtnClicked = false;
    floatBtn.addEventListener("click", () => {
      floatBtnClicked = true;
    });
    floatHost.append(floatBtn);
    document.body.append(main, floatHost);

    const origElementsFromPoint = document.elementsFromPoint;
    document.elementsFromPoint = vi.fn(() => [
      noteSpan,
      overlay,
      content,
      main,
      document.body,
    ]);

    const dispose = initManga(createMangaContext());
    try {
      // Enter picker via runtime message
      window.dispatchEvent(new CustomEvent("byok:pick-manga-image"));
      expect(document.querySelector('[data-byok="manga-picker-banner"]')).not.toBeNull();

      // Clicking BYOK's own float-ball button must NOT be intercepted
      floatBtn.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 100, clientY: 300 }),
      );
      expect(floatBtnClicked).toBe(true);
      expect(calls).toHaveLength(0);

      // Escape cancels picker and stops propagation to page listeners
      let pageGotEscape = false;
      const onPageKey = () => {
        pageGotEscape = true;
      };
      window.addEventListener("keydown", onPageKey);
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
      window.removeEventListener("keydown", onPageKey);
      expect(pageGotEscape).toBe(false);
      expect(document.querySelector('[data-byok="manga-picker-banner"]')).toBeNull();

      // Re-enter picker and tap overlay over comic -> must pick comic, NOT distant banner
      window.dispatchEvent(new CustomEvent("byok:pick-manga-image"));
      noteSpan.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 120, clientY: 340 }),
      );
      await vi.waitFor(() => {
        expect(calls).toEqual(["https://cdn.test/comic-page.jpg"]);
      });

      // P2 #4: narrow mobile viewport (361px) strictChapter auto-detection
      const helper = (
        globalThis as unknown as {
          BYOKMangaPageHelper: {
            discoverMangaImagesSmart: (
              rule: null,
              opts: { strictChapter?: boolean },
            ) => HTMLImageElement[];
          };
        }
      ).BYOKMangaPageHelper;
      const origInnerWidth = window.innerWidth;
      Object.defineProperty(window, "innerWidth", { value: 361, configurable: true });
      try {
        const chapterBox = document.createElement("div");
        for (let i = 0; i < 4; i++) {
          const p = document.createElement("img");
          p.src = `https://cdn.test/mobile-ch-p${i + 1}.jpg`;
          Object.defineProperty(p, "complete", { value: true });
          Object.defineProperty(p, "naturalWidth", { value: 340 });
          Object.defineProperty(p, "naturalHeight", { value: 500 });
          mockRect(p, { left: 10, top: i * 520, width: 340, height: 500 });
          chapterBox.append(p);
        }
        document.body.append(chapterBox);
        const found = helper.discoverMangaImagesSmart(null, { strictChapter: true });
        expect(found).toHaveLength(4);
      } finally {
        Object.defineProperty(window, "innerWidth", {
          value: origInnerWidth,
          configurable: true,
        });
      }
    } finally {
      document.elementsFromPoint = origElementsFromPoint;
      dispose();
    }
  });

  it("integrates with Comic Looms open Shadow DOM (#ehvp-base) waterfall, handles virtualization cache hits, and blocks viewer mouseup in picker", async () => {
    const calls: string[] = [];
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      calls.push(msg.imageUrl ?? "");
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,CL_${calls.length}`,
        translatedCount: 1,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      blob: async () => new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" }),
    } as unknown as Response);

    // Host page has a hidden image + next link (must NOT be translated or lookahead-fetched when Comic Looms is open)
    const hostImg = document.createElement("img");
    hostImg.src = "https://host.test/hidden-bg.jpg";
    mockRect(hostImg, { left: 0, top: 0, width: 900, height: 1200 });
    const hostNext = document.createElement("a");
    hostNext.id = "next";
    hostNext.href = "/page-2";
    document.body.append(hostImg, hostNext);

    // Mount Comic Looms #ehvp-base sibling after document.body with open Shadow DOM
    const ehvpBase = document.createElement("div");
    ehvpBase.id = "ehvp-base";
    document.body.after(ehvpBase);
    const sr = ehvpBase.attachShadow({ mode: "open" });
    const root = document.createElement("div");
    root.className = "ehvp-root";

    const grid = document.createElement("div");
    grid.id = "full-view-grid";
    const thumb = document.createElement("img");
    thumb.src = "https://host.test/thumb-1.jpg";
    grid.append(thumb);

    const frame = document.createElement("div");
    frame.id = "big-img-frame";
    let frameClosedByMouseUp = false;
    frame.addEventListener("mouseup", () => {
      frameClosedByMouseUp = true;
    });
    const container = document.createElement("div");
    container.className = "bifm-container bifm-container-vert";

    const slot0 = document.createElement("div");
    slot0.setAttribute("d-index", "0");
    const clImg0 = document.createElement("img");
    clImg0.src = "blob:https://localhost/cl-page-0";
    Object.defineProperty(clImg0, "complete", { value: true });
    Object.defineProperty(clImg0, "naturalWidth", { value: 900 });
    Object.defineProperty(clImg0, "naturalHeight", { value: 1300 });
    mockRect(clImg0, { left: 100, top: 0, width: 900, height: 1300 });
    slot0.append(clImg0);

    // Slot 1 initially has Comic Looms 1x1 gif placeholder
    const slot1 = document.createElement("div");
    slot1.setAttribute("d-index", "1");
    const placeholder1 = document.createElement("img");
    placeholder1.src =
      "data:image/gif;base64,R0lGODlhAQABAIAAAMLCwgAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==";
    slot1.append(placeholder1);

    container.append(slot0, slot1);
    frame.append(container);
    root.append(grid, frame);
    sr.append(root);

    const dispose = initManga(createMangaContext());
    try {
      // Turn on M -> translates ONLY Comic Looms big image 0 (ignores thumbnail & host bg & skips placeholder)
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        expect(calls).toEqual(["blob:https://localhost/cl-page-0"]);
        expect(clImg0.dataset.byokTranslated).toBe("1");
      });

      // Comic Looms finishes downloading page 1 and swaps placeholder -> real blob img
      slot1.innerHTML = "";
      const clImg1 = document.createElement("img");
      clImg1.src = "blob:https://localhost/cl-page-1";
      Object.defineProperty(clImg1, "complete", { value: true });
      Object.defineProperty(clImg1, "naturalWidth", { value: 900 });
      Object.defineProperty(clImg1, "naturalHeight", { value: 1300 });
      mockRect(clImg1, { left: 100, top: 1320, width: 900, height: 1300 });
      slot1.append(clImg1);

      await vi.waitFor(() => {
        expect(calls).toEqual([
          "blob:https://localhost/cl-page-0",
          "blob:https://localhost/cl-page-1",
        ]);
        expect(clImg1.dataset.byokTranslated).toBe("1");
      });

      // Virtual scroll unmounts slot 0 and later re-mounts a fresh <img> with the same blob URL -> instant cache hit, zero extra sendMessage
      slot0.innerHTML = "";
      const clImg0Remount = document.createElement("img");
      clImg0Remount.src = "blob:https://localhost/cl-page-0";
      Object.defineProperty(clImg0Remount, "complete", { value: true });
      Object.defineProperty(clImg0Remount, "naturalWidth", { value: 900 });
      Object.defineProperty(clImg0Remount, "naturalHeight", { value: 1300 });
      mockRect(clImg0Remount, { left: 100, top: 0, width: 900, height: 1300 });
      slot0.append(clImg0Remount);

      await vi.waitFor(() => {
        expect(clImg0Remount.dataset.byokTranslated).toBe("1");
        expect(clImg0Remount.src).toBe("data:image/webp;base64,CL_1");
      });
      expect(calls).toHaveLength(2);

      // Picker mode on Comic Looms big image must block mouseup so Comic Looms viewer does not close
      window.dispatchEvent(new CustomEvent("byok:pick-manga-image"));
      clImg0Remount.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, cancelable: true, composed: true, clientX: 200, clientY: 200 }),
      );
      expect(frameClosedByMouseUp).toBe(false);
    } finally {
      dispose();
      ehvpBase.remove();
      fetchSpy.mockRestore();
    }
  });

  it("rolls single-page lookahead forward across AJAX DOM img replacement (pages 1..5) with monotonic pageOrder", async () => {
    const calls: Array<{ url: string; order: number }> = [];
    const sendMessage = vi.fn(
      async (msg: { imageUrl?: string; pageOrder?: number }) => {
        calls.push({ url: msg.imageUrl ?? "", order: msg.pageOrder ?? -99 });
        return {
          ok: true,
          dataUrl: `data:image/webp;base64,ROLL_${calls.length}`,
          translatedCount: 1,
        };
      },
    );
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const m = url.match(/\/roll-(\d+)/);
      const n = m ? Number(m[1]) : 0;
      if (n >= 2 && n <= 5) {
        const nextAnchor = n < 5 ? `<a id="next" href="/roll-${n + 1}">Next</a>` : "";
        return {
          ok: true,
          headers: new Headers({ "content-type": "text/html" }),
          text: async () =>
            `<html><body>${nextAnchor}<img id="img" src="https://rolling.test/p${n}.jpg" /></body></html>`,
        } as unknown as Response;
      }
      return { ok: false, headers: new Headers(), text: async () => "" } as unknown as Response;
    });

    const origHref = window.location.href;
    window.history.replaceState({}, "", "/roll-1");
    const box = document.createElement("div");
    box.id = "i3";
    const nextLink = document.createElement("a");
    nextLink.id = "next";
    nextLink.href = "/roll-2";
    const img1 = document.createElement("img");
    img1.id = "img";
    img1.src = "https://rolling.test/p1.jpg";
    Object.defineProperty(img1, "complete", { value: true });
    Object.defineProperty(img1, "naturalWidth", { value: 900 });
    Object.defineProperty(img1, "naturalHeight", { value: 1300 });
    mockRect(img1, { left: 100, top: 20, width: 900, height: 1300 });
    box.append(img1);
    document.body.append(nextLink, box);

    const dispose = initManga(createMangaContext());
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      // Page 1 triggers lookahead for pages 2, 3, 4 (all with non-negative monotonic pageOrder)
      await vi.waitFor(
        () => {
          const urls = calls.map((c) => c.url);
          expect(urls).toContain("https://rolling.test/p1.jpg");
          expect(urls).toContain("https://rolling.test/p2.jpg");
          expect(urls).toContain("https://rolling.test/p3.jpg");
          expect(urls).toContain("https://rolling.test/p4.jpg");
        },
        { timeout: 4000 },
      );
      expect(calls.every((c) => c.order >= 0)).toBe(true);

      // Simulate E-Hentai AJAX #i3 innerHTML DOM replacement to Page 2 (brand new <img> node)
      window.history.replaceState({}, "", "/roll-2");
      nextLink.href = "/roll-3";
      box.innerHTML = "";
      const img2 = document.createElement("img");
      img2.id = "img";
      img2.src = "https://rolling.test/p2.jpg";
      Object.defineProperty(img2, "complete", { value: true });
      Object.defineProperty(img2, "naturalWidth", { value: 900 });
      Object.defineProperty(img2, "naturalHeight", { value: 1300 });
      mockRect(img2, { left: 100, top: 20, width: 900, height: 1300 });
      box.append(img2);

      // Page 2 hits pageUrlCache immediately AND rolling lookahead advances past 3 & 4 to prefetch Page 5!
      await vi.waitFor(
        () => {
          expect(img2.dataset.byokTranslated).toBe("1");
          expect(calls.map((c) => c.url)).toContain("https://rolling.test/p5.jpg");
        },
        { timeout: 4000 },
      );
      // Page 2 was NOT translated a second time
      expect(calls.filter((c) => c.url === "https://rolling.test/p2.jpg")).toHaveLength(1);
    } finally {
      dispose();
      fetchSpy.mockRestore();
      window.history.replaceState({}, "", origHref);
    }
  });

  it("tracks translated Comic Looms virtualized pages across unmount and exports them as ZIP in d-index order", async () => {
    const webpA = `data:image/webp;base64,${btoa("RIFF\x10\x00\x00\x00WEBPVP8 page0")}`;
    const webpB = `data:image/webp;base64,${btoa("RIFF\x10\x00\x00\x00WEBPVP8 page1")}`;
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => ({
      ok: true,
      dataUrl: msg.imageUrl?.includes("p0") ? webpA : webpB,
      translatedCount: 1,
    }));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const clHost = document.createElement("div");
    clHost.id = "ehvp-base";
    const clShadow = clHost.attachShadow({ mode: "open" });
    const clRoot = document.createElement("div");
    clRoot.className = "ehvp-root";
    const bigFrame = document.createElement("div");
    bigFrame.id = "big-img-frame";
    const container = document.createElement("div");
    container.className = "bifm-container";

    const img0 = document.createElement("img");
    img0.setAttribute("d-index", "0");
    img0.src = "https://cl-export.test/p0.jpg";
    Object.defineProperty(img0, "complete", { value: true });
    Object.defineProperty(img0, "naturalWidth", { value: 900 });
    Object.defineProperty(img0, "naturalHeight", { value: 1200 });
    container.append(img0);
    bigFrame.append(container);
    clRoot.append(bigFrame);
    clShadow.append(clRoot);
    document.body.append(clHost);

    const exportCounts: number[] = [];
    const onState = (e: Event) => {
      exportCounts.push((e as CustomEvent<{ count: number }>).detail.count);
    };
    window.addEventListener("byok:manga-export-state", onState);

    let capturedBlob: Blob | null = null;
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      capturedBlob = blob as Blob;
      return "blob:export-zip-test";
    });
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    const dispose = initManga(createMangaContext());
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        expect(img0.dataset.byokTranslated).toBe("1");
      });
      expect(exportCounts.at(-1)).toBe(1);

      // Virtualized scroll: unmount img0 and mount img1 (d-index="1")
      img0.remove();
      const img1 = document.createElement("img");
      img1.setAttribute("d-index", "1");
      img1.src = "https://cl-export.test/p1.jpg";
      Object.defineProperty(img1, "complete", { value: true });
      Object.defineProperty(img1, "naturalWidth", { value: 900 });
      Object.defineProperty(img1, "naturalHeight", { value: 1200 });
      container.append(img1);

      await vi.waitFor(() => {
        expect(img1.dataset.byokTranslated).toBe("1");
      });
      // Both unmounted page 0 and mounted page 1 remain exportable!
      expect(exportCounts.at(-1)).toBe(2);

      // Trigger ZIP export via float-ball custom event
      window.dispatchEvent(
        new CustomEvent("byok:export-manga", {
          detail: { format: "zip" },
          cancelable: true,
        }),
      );
      await vi.waitFor(() => {
        expect(capturedBlob).not.toBeNull();
      });
      expect(capturedBlob!.type).toBe("application/zip");
      expect(clickSpy).toHaveBeenCalledTimes(1);

      const zipBuf = await new Promise<Uint8Array>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
        r.onerror = () => reject(r.error);
        r.readAsArrayBuffer(capturedBlob!);
      });
      // Verify ZIP magic bytes and both filenames 001.webp + 002.webp
      expect(zipBuf[0]).toBe(0x50);
      expect(zipBuf[1]).toBe(0x4b);
      const ascii = new TextDecoder("latin1").decode(zipBuf);
      expect(ascii).toContain("001.webp");
      expect(ascii).toContain("002.webp");
      expect(ascii.indexOf("page0")).toBeLessThan(ascii.indexOf("page1"));
    } finally {
      dispose();
      window.removeEventListener("byok:manga-export-state", onState);
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
      clickSpy.mockRestore();
    }
  });

  it("does not collide normal-site [data-index] wrappers with Comic Looms keys and stops active picker before exporting", async () => {
    const webp1 = `data:image/webp;base64,${btoa("RIFF\x10\x00\x00\x00WEBPVP8 norm1")}`;
    const webp2 = `data:image/webp;base64,${btoa("RIFF\x10\x00\x00\x00WEBPVP8 norm2")}`;
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => ({
      ok: true,
      dataUrl: msg.imageUrl?.includes("n1") ? webp1 : webp2,
      translatedCount: 1,
    }));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    // Normal site wrapper with data-index="0" containing two separate pages
    const wrapper = document.createElement("div");
    wrapper.setAttribute("data-index", "0");
    const img1 = document.createElement("img");
    img1.src = "https://normal-site.test/n1.jpg";
    const img2 = document.createElement("img");
    img2.src = "https://normal-site.test/n2.jpg";
    for (const im of [img1, img2]) {
      Object.defineProperty(im, "complete", { value: true });
      Object.defineProperty(im, "naturalWidth", { value: 900 });
      Object.defineProperty(im, "naturalHeight", { value: 1300 });
      mockRect(im, { left: 20, top: 20, width: 900, height: 1300 });
    }
    wrapper.append(img1, img2);
    document.body.append(wrapper);

    let capturedBlob: Blob | null = null;
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      capturedBlob = blob as Blob;
      return "blob:normal-zip-test";
    });
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    const dispose = initManga(createMangaContext());
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        expect(img1.dataset.byokTranslated).toBe("1");
        expect(img2.dataset.byokTranslated).toBe("1");
      });

      // Enter image picker mode, then trigger export -> picker must close cleanly so download is not blocked
      window.dispatchEvent(new CustomEvent("byok:pick-manga-image"));
      expect(document.querySelector('[data-byok="manga-picker-banner"]')).not.toBeNull();

      window.dispatchEvent(
        new CustomEvent("byok:export-manga", {
          detail: { format: "zip" },
          cancelable: true,
        }),
      );
      await vi.waitFor(() => {
        expect(capturedBlob).not.toBeNull();
      });
      expect(document.querySelector('[data-byok="manga-picker-banner"]')).toBeNull();
      const zipBuf = await new Promise<Uint8Array>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
        r.onerror = () => reject(r.error);
        r.readAsArrayBuffer(capturedBlob!);
      });
      const ascii = new TextDecoder("latin1").decode(zipBuf);
      expect(ascii).toContain("001.webp");
      expect(ascii).toContain("002.webp");
      expect(ascii).toContain("norm1");
      expect(ascii).toContain("norm2");
    } finally {
      dispose();
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
      clickSpy.mockRestore();
    }
  });

  it("refuses local same-origin placeholder capture when expectedRealUrl differs and fills white background before JPEG capture", () => {
    const img = document.createElement("img");
    img.src = `${window.location.origin}/images/placeholder.png`;
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 400 });
    Object.defineProperty(img, "naturalHeight", { value: 600 });

    // Mismatched expectedRealUrl (e.g. from data-src) -> must NOT capture placeholder!
    expect(
      tryCaptureDataUrlLocally(img, `${window.location.origin}/images/real-page.png`),
    ).toBe("");

    // Matching same-origin URL -> fills #ffffff and zeroes canvas in finally
    const fillRect = vi.fn();
    const drawImage = vi.fn();
    const canvasRef = { width: 0, height: 0 };
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      if (tag === "canvas") {
        return {
          get width() {
            return canvasRef.width;
          },
          set width(v: number) {
            canvasRef.width = v;
          },
          get height() {
            return canvasRef.height;
          },
          set height(v: number) {
            canvasRef.height = v;
          },
          getContext: () => ({
            fillStyle: "",
            fillRect,
            drawImage,
          }),
          toDataURL: () => "data:image/jpeg;base64,CAPTURED_OK",
        } as unknown as HTMLCanvasElement;
      }
      return origCreate(tag);
    }) as typeof document.createElement);

    const out = tryCaptureDataUrlLocally(
      img,
      `${window.location.origin}/images/placeholder.png`,
    );
    expect(out).toBe("data:image/jpeg;base64,CAPTURED_OK");
    expect(fillRect).toHaveBeenCalledWith(0, 0, 400, 600);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(canvasRef.width).toBe(0);
    expect(canvasRef.height).toBe(0);
  });

  it("preserves Comic Looms exports across live config refresh, hits cl:idx cache, handles Alt-peek safely, and rescans on imt:spa-url-changed", async () => {
    let runtimeListener: ((msg: unknown) => void) | undefined;
    const calls: string[] = [];
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      calls.push(msg.imageUrl ?? "");
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,CL_PERSIST_${calls.length}`,
        translatedCount: 1,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: (fn: (msg: unknown) => void) => {
            runtimeListener = fn;
          },
          removeListener: () => {
            runtimeListener = undefined;
          },
        },
      },
    };

    const clHost = document.createElement("div");
    clHost.id = "ehvp-base";
    const clShadow = clHost.attachShadow({ mode: "open" });
    const clRoot = document.createElement("div");
    clRoot.className = "ehvp-root";
    const bigFrame = document.createElement("div");
    bigFrame.id = "big-img-frame";
    const container = document.createElement("div");
    container.className = "bifm-container";

    const img0 = document.createElement("img");
    img0.setAttribute("d-index", "0");
    img0.src = "https://cl-persist.test/page-0.jpg";
    Object.defineProperty(img0, "complete", { value: true });
    Object.defineProperty(img0, "naturalWidth", { value: 900 });
    Object.defineProperty(img0, "naturalHeight", { value: 1300 });
    mockRect(img0, { left: 100, top: 20, width: 900, height: 1300 });
    container.append(img0);
    bigFrame.append(container);
    clRoot.append(bigFrame);
    clShadow.append(clRoot);
    document.body.append(clHost);

    const dispose1 = initManga(createMangaContext());
    window.dispatchEvent(new CustomEvent("byok:translate-manga"));
    await vi.waitFor(() => expect(img0.dataset.byokTranslated).toBe("1"));
    expect(calls).toHaveLength(1);

    // Unmount img0 (virtual scroll) and simulate live config refresh (dispose + re-init)
    img0.remove();
    dispose1();

    const dispose2 = initManga(createMangaContext());
    expect(
      (window as Window & { __byokMangaExportCount?: number })
        .__byokMangaExportCount,
    ).toBe(1);

    // Remount d-index="0" with a brand new blob URL -> auto-follow chapter observer hits cl:0 session export cache with 0 extra background calls
    const img0Again = document.createElement("img");
    img0Again.setAttribute("d-index", "0");
    img0Again.src = "blob:https://localhost/recreated-blob-0";
    Object.defineProperty(img0Again, "complete", { value: true });
    Object.defineProperty(img0Again, "naturalWidth", { value: 900 });
    Object.defineProperty(img0Again, "naturalHeight", { value: 1300 });
    mockRect(img0Again, { left: 100, top: 20, width: 900, height: 1300 });
    container.append(img0Again);

    await vi.waitFor(() => {
      expect(img0Again.dataset.byokTranslated).toBe("1");
      expect(img0Again.src).toBe("data:image/webp;base64,CL_PERSIST_1");
    });
    expect(calls).toHaveLength(1);

    // Alt-peek ignored when target is INPUT, works via bounding-box fallback, and restores on visibilitychange
    document.dispatchEvent(
      new MouseEvent("pointermove", { clientX: 200, clientY: 200 }),
    );
    const input = document.createElement("input");
    document.body.append(input);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Alt", bubbles: true }),
    );
    expect(img0Again.src).toBe("data:image/webp;base64,CL_PERSIST_1");

    const origEfp = document.elementsFromPoint;
    document.elementsFromPoint = vi.fn(() => [document.body]);
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Alt", bubbles: true }),
    );
    expect(img0Again.src).toBe("blob:https://localhost/recreated-blob-0");

    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(img0Again.src).toBe("data:image/webp;base64,CL_PERSIST_1");
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    document.elementsFromPoint = origEfp;

    // imt:spa-url-changed message triggers rescan cleanly
    const img1 = document.createElement("img");
    img1.setAttribute("d-index", "1");
    img1.src = "https://cl-persist.test/page-1.jpg";
    Object.defineProperty(img1, "complete", { value: true });
    Object.defineProperty(img1, "naturalWidth", { value: 900 });
    Object.defineProperty(img1, "naturalHeight", { value: 1300 });
    container.append(img1);
    runtimeListener?.({ type: "imt:spa-url-changed" });
    await vi.waitFor(() => expect(img1.dataset.byokTranslated).toBe("1"));

    dispose2();
    clHost.remove();
  });

  it("force re-translates an already-translated image via context menu and picker bypass toggle using realOrigSrc with empty imageDataUrl for HTTP(S)", async () => {
    let runtimeListener: ((msg: unknown) => void) | undefined;
    const sentMsgs: Array<Record<string, unknown>> = [];
    let callNum = 0;
    const sendMessage = vi.fn(async (msg: Record<string, unknown>) => {
      sentMsgs.push(msg);
      callNum += 1;
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,FORCE_TRANS_V${callNum}`,
        translatedCount: 2,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: (fn: (msg: unknown) => void) => {
            runtimeListener = fn;
          },
          removeListener: () => {
            runtimeListener = undefined;
          },
        },
      },
    };

    const origUrl = `${window.location.origin}/chapter-force/page-1.jpg`;
    const img = document.createElement("img");
    img.src = origUrl;
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 800 });
    Object.defineProperty(img, "naturalHeight", { value: 1200 });
    mockRect(img, { left: 100, top: 40, width: 800, height: 1200 });
    document.body.append(img);

    const dispose = initManga(createMangaContext());
    try {
      // 1. Initial normal translation via context menu
      img.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, clientX: 200, clientY: 200 }),
      );
      runtimeListener!({
        type: "byok_context_translate_image",
        srcUrl: origUrl,
      });
      await vi.waitFor(() => {
        expect(img.dataset.byokTranslated).toBe("1");
        expect(img.src).toBe("data:image/webp;base64,FORCE_TRANS_V1");
      });
      expect(sentMsgs).toHaveLength(1);
      expect(sentMsgs[0]!.bypassCache).toBeUndefined();

      // 2. Context-menu force re-translate on ALREADY translated image (src is data:image/webp)
      img.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, clientX: 200, clientY: 200 }),
      );
      runtimeListener!({
        type: "byok_context_translate_image",
        srcUrl: img.src,
        bypassCache: true,
      });
      await vi.waitFor(() => {
        expect(img.src).toBe("data:image/webp;base64,FORCE_TRANS_V2");
      });
      expect(sentMsgs).toHaveLength(2);
      expect(sentMsgs[1]).toMatchObject({
        type: "byok_translate_manga_image",
        imageUrl: origUrl,
        imageDataUrl: "",
        bypassCache: true,
      });

      // 3. Picker mode with bypassCache toggle ON re-translates ALREADY translated image instead of restoring
      window.dispatchEvent(new CustomEvent("byok:pick-manga-image"));
      const banner = document.querySelector<HTMLElement>(
        '[data-byok="manga-picker-banner"]',
      );
      expect(banner).not.toBeNull();
      const bypassBtn = banner!.querySelector<HTMLButtonElement>(
        '[data-byok-picker-bypass="1"]',
      );
      expect(bypassBtn).not.toBeNull();
      expect(bypassBtn!.getAttribute("aria-pressed")).toBe("false");

      bypassBtn!.click();
      expect(bypassBtn!.getAttribute("aria-pressed")).toBe("true");
      // Banner must stay open when toggling bypass
      expect(
        document.querySelector('[data-byok="manga-picker-banner"]'),
      ).not.toBeNull();

      img.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }),
      );
      await vi.waitFor(() => {
        expect(img.src).toBe("data:image/webp;base64,FORCE_TRANS_V3");
      });
      expect(sentMsgs).toHaveLength(3);
      expect(sentMsgs[2]).toMatchObject({
        type: "byok_translate_manga_image",
        imageUrl: origUrl,
        imageDataUrl: "",
        bypassCache: true,
      });

      // 4. Re-opening picker resets toggle to false, and tapping translated image restores original
      window.dispatchEvent(new CustomEvent("byok:pick-manga-image"));
      const bypassBtn2 = document.querySelector<HTMLButtonElement>(
        '[data-byok-picker-bypass="1"]',
      );
      expect(bypassBtn2?.getAttribute("aria-pressed")).toBe("false");
      img.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }),
      );
      expect(img.dataset.byokTranslated).toBeUndefined();
      expect(img.src).toBe(origUrl);
    } finally {
      dispose();
    }
  });

  it("includes wordless chapter pages (e.g. cover) in chapter export order while keeping export count 0 when a chapter has only wordless pages", async () => {
    const webpCover = `data:image/webp;base64,${btoa("RIFF\x10\x00\x00\x00WEBPVP8 cover0")}`;
    const webpPage1 = `data:image/webp;base64,${btoa("RIFF\x10\x00\x00\x00WEBPVP8 page1t")}`;
    const webpOnly0 = `data:image/webp;base64,${btoa("RIFF\x10\x00\x00\x00WEBPVP8 only0w")}`;
    const webpOnly1 = `data:image/webp;base64,${btoa("RIFF\x10\x00\x00\x00WEBPVP8 only1w")}`;

    let mode: "only-wordless" | "mixed" = "only-wordless";
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      if (mode === "only-wordless") {
        return {
          ok: true,
          dataUrl: msg.imageUrl?.includes("w0") ? webpOnly0 : webpOnly1,
          translatedCount: 0,
        };
      }
      if (msg.imageUrl?.includes("cover")) {
        return { ok: true, dataUrl: webpCover, translatedCount: 0 };
      }
      return { ok: true, dataUrl: webpPage1, translatedCount: 2 };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const exportCounts: number[] = [];
    const onState = (e: Event) => {
      exportCounts.push((e as CustomEvent<{ count: number }>).detail.count);
    };
    window.addEventListener("byok:manga-export-state", onState);

    let capturedBlob: Blob | null = null;
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      capturedBlob = blob as Blob;
      return "blob:wordless-export-test";
    });
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    const makeImg = (src: string, top: number) => {
      const im = document.createElement("img");
      im.src = src;
      Object.defineProperty(im, "complete", { value: true });
      Object.defineProperty(im, "naturalWidth", { value: 800 });
      Object.defineProperty(im, "naturalHeight", { value: 1200 });
      mockRect(im, { left: 40, top, width: 800, height: 1200 });
      return im;
    };

    // Part 1: Chapter with ONLY wordless pages -> export count stays 0 and export does not download
    const wrapWordless = document.createElement("div");
    wrapWordless.append(
      makeImg("https://wordless-only.test/w0.jpg", 0),
      makeImg("https://wordless-only.test/w1.jpg", 1220),
    );
    document.body.append(wrapWordless);

    const dispose1 = initManga(createMangaContext());
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2));
      await new Promise((r) => setTimeout(r, 20));
      expect(
        (window as Window & { __byokMangaExportCount?: number })
          .__byokMangaExportCount,
      ).toBe(0);

      window.dispatchEvent(
        new CustomEvent("byok:export-manga", {
          detail: { format: "zip" },
          cancelable: true,
        }),
      );
      expect(capturedBlob).toBeNull();
      expect(clickSpy).not.toHaveBeenCalled();
    } finally {
      dispose1();
      wrapWordless.remove();
      window.sessionStorage.clear();
    }

    // Part 2: Chapter with page 0 wordless cover (translatedCount: 0) + page 1 translated (translatedCount: 2)
    mode = "mixed";
    sendMessage.mockClear();
    const wrapMixed = document.createElement("div");
    const coverImg = makeImg("https://mixed-chapter.test/cover.jpg", 0);
    const page1Img = makeImg("https://mixed-chapter.test/page1.jpg", 1220);
    wrapMixed.append(coverImg, page1Img);
    document.body.append(wrapMixed);

    const dispose2 = initManga(createMangaContext());
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        expect(sendMessage).toHaveBeenCalledTimes(2);
        expect(page1Img.dataset.byokTranslated).toBe("1");
      });
      expect(coverImg.dataset.byokTranslated).toBeUndefined();
      expect(
        (window as Window & { __byokMangaExportCount?: number })
          .__byokMangaExportCount,
      ).toBe(2);
      expect(exportCounts.at(-1)).toBe(2);

      window.dispatchEvent(
        new CustomEvent("byok:export-manga", {
          detail: { format: "zip" },
          cancelable: true,
        }),
      );
      await vi.waitFor(() => expect(capturedBlob).not.toBeNull());
      const zipBuf = await new Promise<Uint8Array>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
        r.onerror = () => reject(r.error);
        r.readAsArrayBuffer(capturedBlob!);
      });
      const ascii = new TextDecoder("latin1").decode(zipBuf);
      expect(ascii).toContain("001.webp");
      expect(ascii).toContain("002.webp");
      expect(ascii.indexOf("cover0")).toBeGreaterThan(-1);
      expect(ascii.indexOf("page1t")).toBeGreaterThan(-1);
      expect(ascii.indexOf("cover0")).toBeLessThan(ascii.indexOf("page1t"));

      // Restoring chapter clears both wordless and translated export records
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      expect(
        (window as Window & { __byokMangaExportCount?: number })
          .__byokMangaExportCount,
      ).toBe(0);
    } finally {
      dispose2();
      wrapMixed.remove();
      window.removeEventListener("byok:manga-export-state", onState);
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
      clickSpy.mockRestore();
    }
  });

  it("never evicts a translated export page for an incoming wordless page at capacity and blocks orphaned data-byok-translated data URLs from VLM re-entry", async () => {
    const mkWebp = (tag: string) =>
      `data:image/webp;base64,${btoa(`RIFF\x10\x00\x00\x00WEBPVP8 ${tag}`)}`;

    let runtimeListener: ((msg: unknown) => void) | undefined;
    let resolveWordless!: (val: unknown) => void;
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      const m = msg.imageUrl?.match(/trans-(\d+)\.jpg$/);
      if (m) {
        return {
          ok: true,
          dataUrl: mkWebp(`TP${m[1]}`),
          translatedCount: 1,
        };
      }
      return await new Promise((resolve) => {
        resolveWordless = resolve;
      });
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: (fn: (msg: unknown) => void) => {
            runtimeListener = fn;
          },
          removeListener: () => {
            runtimeListener = undefined;
          },
        },
      },
    };

    const wrap = document.createElement("div");
    const transImgs: HTMLImageElement[] = [];
    for (let i = 0; i < 160; i++) {
      const im = document.createElement("img");
      im.src = `https://evict-guard.test/trans-${i}.jpg`;
      Object.defineProperty(im, "complete", { value: true });
      Object.defineProperty(im, "naturalWidth", { value: 800 });
      Object.defineProperty(im, "naturalHeight", { value: 1200 });
      mockRect(im, { left: 20, top: i * 1220, width: 800, height: 1200 });
      wrap.append(im);
      transImgs.push(im);
    }
    const wordlessImg = document.createElement("img");
    wordlessImg.src = "https://evict-guard.test/wordless-160.jpg";
    Object.defineProperty(wordlessImg, "complete", { value: true });
    Object.defineProperty(wordlessImg, "naturalWidth", { value: 800 });
    Object.defineProperty(wordlessImg, "naturalHeight", { value: 1200 });
    mockRect(wordlessImg, { left: 20, top: 160 * 1220, width: 800, height: 1200 });
    wrap.append(wordlessImg);
    document.body.append(wrap);

    let capturedBlob: Blob | null = null;
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      capturedBlob = blob as Blob;
      return "blob:evict-guard-zip";
    });
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    const ctx = createMangaContext();
    ctx.config.manga.concurrency = 200;
    const dispose = initManga(ctx);
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(
        () => {
          expect(
            (window as Window & { __byokMangaExportCount?: number })
              .__byokMangaExportCount,
          ).toBe(160);
          expect(typeof resolveWordless).toBe("function");
        },
        { timeout: 4000 },
      );

      // Incoming 161st wordless page must be skipped instead of evicting trans-0
      resolveWordless({
        ok: true,
        dataUrl: mkWebp("WL_EXTRA"),
        translatedCount: 0,
      });
      await new Promise((r) => setTimeout(r, 30));
      expect(
        (window as Window & { __byokMangaExportCount?: number })
          .__byokMangaExportCount,
      ).toBe(160);

      window.dispatchEvent(
        new CustomEvent("byok:export-manga", {
          detail: { format: "zip" },
          cancelable: true,
        }),
      );
      await vi.waitFor(() => expect(capturedBlob).not.toBeNull());
      const zipBuf = await new Promise<Uint8Array>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
        r.onerror = () => reject(r.error);
        r.readAsArrayBuffer(capturedBlob!);
      });
      const ascii = new TextDecoder("latin1").decode(zipBuf);
      expect(ascii).toContain("TP0");
      expect(ascii).toContain("TP159");
      expect(ascii).not.toContain("WL_EXTRA");

      // Orphaned data-byok-translated="1" (not in imageRecords) with data:image/ src must never re-enter VLM
      const orphanImg = document.createElement("img");
      orphanImg.dataset.byokTranslated = "1";
      orphanImg.src = "data:image/webp;base64,ORPHAN_TRANSLATED_PIXELS";
      Object.defineProperty(orphanImg, "complete", { value: true });
      Object.defineProperty(orphanImg, "naturalWidth", { value: 800 });
      Object.defineProperty(orphanImg, "naturalHeight", { value: 1200 });
      mockRect(orphanImg, { left: 20, top: 200000, width: 800, height: 1200 });
      document.body.append(orphanImg);

      sendMessage.mockClear();
      orphanImg.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, clientX: 100, clientY: 200100 }),
      );
      runtimeListener?.({
        type: "byok_context_translate_image",
        srcUrl: orphanImg.src,
        bypassCache: true,
      });
      await new Promise((r) => setTimeout(r, 20));
      expect(sendMessage).not.toHaveBeenCalled();
    } finally {
      dispose();
      wrap.remove();
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
      clickSpy.mockRestore();
    }
  });

  it("skips manga detail/homepage covers, blurred or stretched backdrops, and hidden clones even with auto-follow active", async () => {
    const sendMessage = vi.fn(async () => ({
      ok: true,
      dataUrl: "data:image/webp;base64,SHOULD_NOT_TRANSLATE",
      translatedCount: 1,
    }));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const origHref = window.location.href;
    window.history.replaceState({}, "", "/manga/2008");
    window.sessionStorage.setItem(
      "byok:manga-auto-follow",
      JSON.stringify({
        active: true,
        host: window.location.hostname,
        ts: Date.now(),
        seq: 12,
      }),
    );

    const main = document.createElement("main");
    // 1. Suwayomi-style thumbnail backdrop + cover
    const backdrop = document.createElement("img");
    backdrop.src = "http://192.168.31.120:4567/api/v1/manga/2008/thumbnail";
    backdrop.alt = "Manga Thumbnail";
    backdrop.style.position = "absolute";
    backdrop.style.filter = "blur(12px)";
    Object.defineProperty(backdrop, "complete", { value: true });
    Object.defineProperty(backdrop, "naturalWidth", { value: 300 });
    Object.defineProperty(backdrop, "naturalHeight", { value: 420 });
    mockRect(backdrop, { left: 0, top: 0, width: 1200, height: 600 });

    const cover = document.createElement("img");
    cover.src = "https://cdn.example.com/posters/book-2008.jpg";
    cover.alt = "Series Poster";
    Object.defineProperty(cover, "complete", { value: true });
    Object.defineProperty(cover, "naturalWidth", { value: 768 });
    Object.defineProperty(cover, "naturalHeight", { value: 1092 });
    mockRect(cover, { left: 40, top: 80, width: 220, height: 320 });

    // 2. Rawkuma-style stretched fixed backdrop without "thumbnail" in alt/src
    const stretchedBg = document.createElement("img");
    stretchedBg.src = "https://cdn.example.com/uploads/2008.jpg";
    stretchedBg.style.position = "fixed";
    Object.defineProperty(stretchedBg, "complete", { value: true });
    Object.defineProperty(stretchedBg, "naturalWidth", { value: 281 });
    Object.defineProperty(stretchedBg, "naturalHeight", { value: 400 });
    mockRect(stretchedBg, { left: 0, top: 0, width: 1212, height: 1307 });

    // 3. Large cover inside hidden ancestor (e.g. mobile drawer clone)
    const hiddenWrap = document.createElement("div");
    hiddenWrap.style.display = "none";
    const hiddenCover = document.createElement("img");
    hiddenCover.src = "https://cdn.example.com/uploads/hidden-big.jpg";
    Object.defineProperty(hiddenCover, "complete", { value: true });
    Object.defineProperty(hiddenCover, "naturalWidth", { value: 800 });
    Object.defineProperty(hiddenCover, "naturalHeight", { value: 1120 });
    mockRect(hiddenCover, { left: 0, top: 0, width: 0, height: 0 });
    hiddenWrap.append(hiddenCover);

    // 4. Even a large visible cover on a manga detail page with chapter links must be skipped
    const largeCover = document.createElement("img");
    largeCover.src = "https://cdn.example.com/uploads/large-detail-cover.jpg";
    largeCover.alt = "Title Artwork";
    Object.defineProperty(largeCover, "complete", { value: true });
    Object.defineProperty(largeCover, "naturalWidth", { value: 768 });
    Object.defineProperty(largeCover, "naturalHeight", { value: 1092 });
    mockRect(largeCover, { left: 40, top: 80, width: 380, height: 540 });

    const chapters = document.createElement("div");
    for (let i = 1; i <= 3; i++) {
      const a = document.createElement("a");
      a.href = `/manga/2008/chapter/${i}`;
      a.textContent = `第${i}話`;
      chapters.append(a);
    }

    main.append(backdrop, cover, stretchedBg, hiddenWrap, largeCover, chapters);
    document.body.append(main);

    const dispose = initManga(createMangaContext());
    try {
      await new Promise((r) => setTimeout(r, 40));
      expect(sendMessage).not.toHaveBeenCalled();

      // Clicking M on a detail page shows the skipped-covers toast and does not translate
      const host = document.querySelector<HTMLElement>('[data-byok="manga-button"]')!;
      const btn = host.shadowRoot!.querySelector<HTMLButtonElement>(".m-btn")!;
      btn.click();
      await new Promise((r) => setTimeout(r, 20));
      expect(sendMessage).not.toHaveBeenCalled();
      const toast = document.querySelector<HTMLElement>('[data-byok="manga-toast"]');
      expect(toast?.textContent).toContain("已自动跳过封面列表");

      // SPA navigation from detail page (/manga/2008) -> real chapter (/manga/2008/chapter/1)
      // with auto-follow preserved must immediately auto-translate the chapter page
      main.remove();
      window.history.replaceState({}, "", "/manga/2008/chapter/1");
      const chapterPage = document.createElement("img");
      chapterPage.src = "https://cdn.example.com/chapters/2008/ch1/001.webp";
      Object.defineProperty(chapterPage, "complete", { value: true });
      Object.defineProperty(chapterPage, "naturalWidth", { value: 900 });
      Object.defineProperty(chapterPage, "naturalHeight", { value: 1300 });
      mockRect(chapterPage, { left: 100, top: 40, width: 900, height: 1300 });
      document.body.append(chapterPage);
      window.dispatchEvent(new CustomEvent("imt:spa-url-changed"));
      await vi.waitFor(() => {
        expect(sendMessage).toHaveBeenCalledTimes(1);
      });
    } finally {
      dispose();
      window.history.replaceState({}, "", origHref);
    }
  });

  it("skips 2-column catalog/library pages with linked cover cards while preserving real single-page and multi-page readers", async () => {
    const calledUrls: string[] = [];
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      if (msg.imageUrl) calledUrls.push(msg.imageUrl);
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,READER_${calledUrls.length}`,
        translatedCount: 2,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const origHref = window.location.href;
    let disposeCatalog: (() => void) | null = null;
    let disposeReader: (() => void) | null = null;
    try {
      // Case 1: 2-column homepage/catalog where 4 large cover cards link to /manga/<slug>
      window.history.replaceState({}, "", "/");
      const list = document.createElement("div");
      for (let i = 1; i <= 4; i++) {
        const a = document.createElement("a");
        a.href = `/manga/title-${i}`;
        const img = document.createElement("img");
        img.src = `https://cdn.example.com/books/b${i}.jpg`;
        Object.defineProperty(img, "complete", { value: true });
        Object.defineProperty(img, "naturalWidth", { value: 600 });
        Object.defineProperty(img, "naturalHeight", { value: 850 });
        mockRect(img, {
          left: i % 2 === 1 ? 20 : 380,
          top: Math.floor((i - 1) / 2) * 520,
          width: 340,
          height: 480,
        });
        a.append(img);
        list.append(a);
      }
      document.body.append(list);

      disposeCatalog = initManga(createMangaContext());
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await new Promise((r) => setTimeout(r, 30));
      expect(calledUrls).toHaveLength(0);
      disposeCatalog();
      disposeCatalog = null;
      list.remove();

      // Case 2: Real single-page reader (/manga/2008/chapter/6) with Prev/Next nav links still translates
      window.history.replaceState({}, "", "/manga/2008/chapter/6");
      const nav = document.createElement("nav");
      for (let i = 1; i <= 8; i++) {
        const a = document.createElement("a");
        a.href = `/manga/2008/chapter/${i}`;
        a.textContent = `Chapter ${i}`;
        nav.append(a);
      }
      const readerImg = document.createElement("img");
      readerImg.src = "https://cdn.example.com/chapters/2008/ch6/p01.webp";
      Object.defineProperty(readerImg, "complete", { value: true });
      Object.defineProperty(readerImg, "naturalWidth", { value: 900 });
      Object.defineProperty(readerImg, "naturalHeight", { value: 1300 });
      mockRect(readerImg, { left: 120, top: 60, width: 900, height: 1300 });
      document.body.append(nav, readerImg);

      disposeReader = initManga(createMangaContext());
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        expect(calledUrls).toEqual([
          "https://cdn.example.com/chapters/2008/ch6/p01.webp",
        ]);
      });
    } finally {
      disposeCatalog?.();
      disposeReader?.();
      window.history.replaceState({}, "", origHref);
    }
  });

  it("preserves Gelbooru query-routed index.php, Danbooru tag-list alt, lightbox chapters, slug-chapter single-page readers, and lazy/opacity-0/blur-0 images", async () => {
    const calledUrls: string[] = [];
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      if (msg.imageUrl) calledUrls.push(msg.imageUrl);
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,OK_${calledUrls.length}`,
        translatedCount: 1,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const helper = (
      globalThis as unknown as {
        BYOKMangaPageHelper?: {
          isAutoDetectedMangaPage?: () => boolean;
          isMangaCatalogOrDetailPage?: (
            candidates?: number | readonly HTMLImageElement[],
          ) => boolean;
          discoverMangaImagesSmart?: (
            imgRule?: null,
            opts?: { strictChapter?: boolean },
          ) => HTMLImageElement[];
        };
      }
    ).BYOKMangaPageHelper!;

    const origHref = window.location.href;
    try {
      // 1. Gelbooru / Safebooru query-routed single image (/index.php?page=post&s=view&id=123)
      //    with Danbooru/Booru tag-list alt containing "cover", "poster", "avatar"
      window.history.replaceState({}, "", "/index.php?page=post&s=view&id=12345");
      const booruImg = document.createElement("img");
      booruImg.id = "image";
      booruImg.src = "https://img3.gelbooru.com/images/aa/bb/post12345.jpg";
      booruImg.alt = "1girl solo magazine cover wanted poster avatar fake thumbnail";
      Object.defineProperty(booruImg, "complete", { value: true });
      Object.defineProperty(booruImg, "naturalWidth", { value: 1200 });
      Object.defineProperty(booruImg, "naturalHeight", { value: 1700 });
      mockRect(booruImg, { left: 80, top: 40, width: 900, height: 1275 });
      document.body.append(booruImg);

      expect(helper.isMangaCatalogOrDetailPage?.([booruImg])).toBe(false);
      expect(helper.discoverMangaImagesSmart?.(null, {})).toContain(booruImg);
      booruImg.remove();

      // 2. Lightbox chapter (<a href="/uploads/manga/001.jpg"><img></a> x4) must NOT be treated as a catalog
      window.history.replaceState({}, "", "/gallery/12345");
      const lbWrap = document.createElement("div");
      const lbImgs: HTMLImageElement[] = [];
      for (let i = 1; i <= 4; i++) {
        const a = document.createElement("a");
        a.href = `/uploads/manga/00${i}.jpg`;
        const img = document.createElement("img");
        img.src = `https://cdn.example.com/uploads/manga/00${i}.jpg`;
        Object.defineProperty(img, "complete", { value: true });
        Object.defineProperty(img, "naturalWidth", { value: 800 });
        Object.defineProperty(img, "naturalHeight", { value: 1200 });
        mockRect(img, { left: 100, top: (i - 1) * 1220, width: 800, height: 1200 });
        a.append(img);
        lbWrap.append(a);
        lbImgs.push(img);
      }
      document.body.append(lbWrap);
      expect(helper.isMangaCatalogOrDetailPage?.(lbImgs)).toBe(false);
      lbWrap.remove();

      // 3. Single-page reader on /manga/one-piece-chapter-1120/ with Prev/Next links
      window.history.replaceState({}, "", "/manga/one-piece-chapter-1120/");
      const prevA = document.createElement("a");
      prevA.href = "/manga/one-piece-chapter-1119/";
      prevA.textContent = "Prev Chapter 1119";
      const nextA = document.createElement("a");
      nextA.href = "/manga/one-piece-chapter-1121/";
      nextA.textContent = "Next Chapter 1121";
      const singleImg = document.createElement("img");
      singleImg.src = "https://cdn.example.com/op/1120/01.webp";
      singleImg.alt = "One Piece - Chapter 1120 Cover";
      singleImg.style.filter = "blur(0px)";
      singleImg.style.opacity = "0"; // e.g. fade-in lazy loader or X.com paired-bg
      Object.defineProperty(singleImg, "complete", { value: true });
      Object.defineProperty(singleImg, "naturalWidth", { value: 900 });
      Object.defineProperty(singleImg, "naturalHeight", { value: 1300 });
      mockRect(singleImg, { left: 100, top: 60, width: 900, height: 1300 });
      document.body.append(prevA, nextA, singleImg);

      expect(helper.isMangaCatalogOrDetailPage?.([singleImg])).toBe(false);
      expect(helper.discoverMangaImagesSmart?.(null, {})).toContain(singleImg);
      prevA.remove();
      nextA.remove();
      singleImg.remove();

      // 4. Lazy 1px-tall placeholder with data-src and wide layout width (r.width >= minW, r.height = 1)
      const lazyImg = document.createElement("img");
      lazyImg.setAttribute("src", "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7");
      lazyImg.setAttribute("data-src", "https://cdn.example.com/ch1/page-02.webp");
      lazyImg.style.position = "absolute";
      Object.defineProperty(lazyImg, "complete", { value: true });
      Object.defineProperty(lazyImg, "naturalWidth", { value: 1 });
      Object.defineProperty(lazyImg, "naturalHeight", { value: 1 });
      mockRect(lazyImg, { left: 100, top: 800, width: 800, height: 1 });
      document.body.append(lazyImg);

      expect(helper.discoverMangaImagesSmart?.(null, {})).toContain(lazyImg);
      lazyImg.remove();

      // 5. isAutoDetectedMangaPage returns false on both /library and / (2-column linked catalog cards)
      window.history.replaceState({}, "", "/library");
      const lib = document.createElement("div");
      for (let i = 1; i <= 4; i++) {
        const a = document.createElement("a");
        a.href = `/manga/lib-book-${i}`;
        const img = document.createElement("img");
        img.src = `https://cdn.example.com/lib/b${i}.jpg`;
        Object.defineProperty(img, "complete", { value: true });
        Object.defineProperty(img, "naturalWidth", { value: 600 });
        Object.defineProperty(img, "naturalHeight", { value: 850 });
        mockRect(img, {
          left: i % 2 === 1 ? 20 : 420,
          top: Math.floor((i - 1) / 2) * 520,
          width: 380,
          height: 520,
        });
        a.append(img);
        lib.append(a);
      }
      document.body.append(lib);
      expect(helper.isAutoDetectedMangaPage?.()).toBe(false);
      window.history.replaceState({}, "", "/");
      expect(helper.isAutoDetectedMangaPage?.()).toBe(false);
      lib.remove();

      // 6. Numeric 2-segment chapter reader (/manga/one-piece/1120) must NOT be treated as a title page
      window.history.replaceState({}, "", "/manga/one-piece/1120");
      const chA = document.createElement("a");
      chA.href = "/manga/one-piece/1119";
      chA.textContent = "第1119話";
      const chB = document.createElement("a");
      chB.href = "/manga/one-piece/1121";
      chB.textContent = "第1121話";
      const numPageImg = document.createElement("img");
      numPageImg.src = "https://cdn.example.com/op/1120/02.webp";
      Object.defineProperty(numPageImg, "complete", { value: true });
      Object.defineProperty(numPageImg, "naturalWidth", { value: 900 });
      Object.defineProperty(numPageImg, "naturalHeight", { value: 1300 });
      mockRect(numPageImg, { left: 100, top: 60, width: 900, height: 1300 });
      document.body.append(chA, chB, numPageImg);
      expect(helper.isMangaCatalogOrDetailPage?.([numPageImg])).toBe(false);
      chA.remove();
      chB.remove();
      numPageImg.remove();
    } finally {
      window.history.replaceState({}, "", origHref);
    }
  });

  it("stops lingering chapter state on SPA navigation back to detail page, survives bottom recommendation grids, and respects hidden float-ball flag", async () => {
    const calledUrls: string[] = [];
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      if (msg.imageUrl) calledUrls.push(msg.imageUrl);
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,CH_${calledUrls.length}`,
        translatedCount: 2,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const origHref = window.location.href;
    const win = window as Window & {
      __byokFloatBallHiddenOnPage?: boolean;
      __byokMangaExportCount?: number;
    };
    try {
      // 1. Respect __byokFloatBallHiddenOnPage so standalone M button does not respawn
      win.__byokFloatBallHiddenOnPage = true;
      const disposeHidden = initManga(createMangaContext());
      expect(document.querySelector('[data-byok="manga-button"]')).toBeNull();
      disposeHidden();
      delete win.__byokFloatBallHiddenOnPage;

      // 2. Real 4-page chapter with a bottom 3-col related-manga grid still translates the 4 chapter pages
      window.history.replaceState({}, "", "/manga/2008/chapter/1");
      const chapterWrap = document.createElement("div");
      chapterWrap.className = "chapter-pages";
      for (let i = 1; i <= 4; i++) {
        const img = document.createElement("img");
        img.src = `https://cdn.example.com/2008/ch1/p${i}.webp`;
        Object.defineProperty(img, "complete", { value: true });
        Object.defineProperty(img, "naturalWidth", { value: 800 });
        Object.defineProperty(img, "naturalHeight", { value: 1200 });
        mockRect(img, { left: 200, top: (i - 1) * 1220, width: 800, height: 1200 });
        chapterWrap.append(img);
      }
      const bottomRecs = document.createElement("div");
      bottomRecs.className = "more-grid"; // generic class name, caught by per-group 3-col grid filter
      for (let i = 1; i <= 3; i++) {
        const a = document.createElement("a");
        a.href = `/manga/rec-${i}`;
        const img = document.createElement("img");
        img.src = `https://cdn.example.com/rec/c${i}.jpg`;
        Object.defineProperty(img, "complete", { value: true });
        Object.defineProperty(img, "naturalWidth", { value: 400 });
        Object.defineProperty(img, "naturalHeight", { value: 560 });
        mockRect(img, { left: 40 + (i - 1) * 340, top: 5200, width: 310, height: 420 });
        a.append(img);
        bottomRecs.append(a);
      }
      document.body.append(chapterWrap, bottomRecs);

      const dispose = initManga(createMangaContext());
      try {
        window.dispatchEvent(new CustomEvent("byok:translate-manga"));
        await vi.waitFor(() => {
          expect(calledUrls).toHaveLength(4);
        });
        expect(calledUrls.every((u) => u.includes("/2008/ch1/"))).toBe(true);
        expect(win.__byokMangaExportCount).toBe(4);

        // 3. SPA navigation back to detail page /manga/2008 must tear down chapterActive & export count
        //    while keeping auto-follow active for the next chapter
        chapterWrap.remove();
        bottomRecs.remove();
        window.history.replaceState({}, "", "/manga/2008");
        const detailLinks = document.createElement("div");
        for (let i = 1; i <= 6; i++) {
          const a = document.createElement("a");
          a.href = `/manga/2008/chapter/${i}`;
          a.textContent = `第${i}話`;
          detailLinks.append(a);
        }
        document.body.append(detailLinks);
        window.dispatchEvent(new CustomEvent("imt:spa-url-changed"));

        await vi.waitFor(
          () => {
            const host = document.querySelector<HTMLElement>('[data-byok="manga-button"]');
            const btn = host?.shadowRoot?.querySelector<HTMLButtonElement>(".m-btn");
            expect(btn?.getAttribute("aria-pressed")).toBe("false");
            expect(win.__byokMangaExportCount ?? 0).toBe(0);
          },
          { timeout: 1500 },
        );
        expect(window.sessionStorage.getItem("byok:manga-auto-follow")).toBeTruthy();

        // 4. Entering /manga/2008/chapter/2 via SPA auto-follows and translates cleanly
        detailLinks.remove();
        window.history.replaceState({}, "", "/manga/2008/chapter/2");
        const ch2Img = document.createElement("img");
        ch2Img.src = "https://cdn.example.com/2008/ch2/p1.webp";
        Object.defineProperty(ch2Img, "complete", { value: true });
        Object.defineProperty(ch2Img, "naturalWidth", { value: 850 });
        Object.defineProperty(ch2Img, "naturalHeight", { value: 1250 });
        mockRect(ch2Img, { left: 160, top: 40, width: 850, height: 1250 });
        document.body.append(ch2Img);
        window.dispatchEvent(new CustomEvent("imt:spa-url-changed"));
        await vi.waitFor(() => {
          expect(calledUrls).toContain("https://cdn.example.com/2008/ch2/p1.webp");
        });
      } finally {
        dispose();
      }

      // 5. Starting on strict non-reader /library (non-whitelisted host, auto-follow active) then SPA-navigating
      //    to /manga/2008/chapter/3 where the chapter image mounts asynchronously after the route change
      document.body.replaceChildren();
      window.history.replaceState({}, "", "/library");
      window.sessionStorage.setItem(
        "byok:manga-auto-follow",
        JSON.stringify({
          active: true,
          host: window.location.hostname,
          ts: Date.now(),
          seq: 20,
        }),
      );
      const nonWhitelistedCtx = createMangaContext();
      nonWhitelistedCtx.config.manga.customSites = "";
      const disposeLib = initManga(nonWhitelistedCtx);
      try {
        expect(document.querySelector('[data-byok="manga-button"]')).toBeNull();
        window.history.replaceState({}, "", "/manga/2008/chapter/3");
        window.dispatchEvent(new CustomEvent("imt:spa-url-changed"));
        expect(document.querySelector('[data-byok="manga-button"]')).not.toBeNull();
        // Image mounts asynchronously 60ms after SPA route change
        await new Promise((r) => setTimeout(r, 60));
        const asyncImg = document.createElement("img");
        asyncImg.src = "https://cdn.example.com/2008/ch3/p1.webp";
        Object.defineProperty(asyncImg, "complete", { value: true });
        Object.defineProperty(asyncImg, "naturalWidth", { value: 860 });
        Object.defineProperty(asyncImg, "naturalHeight", { value: 1260 });
        mockRect(asyncImg, { left: 160, top: 40, width: 860, height: 1260 });
        document.body.append(asyncImg);
        await vi.waitFor(
          () => {
            expect(calledUrls).toContain("https://cdn.example.com/2008/ch3/p1.webp");
          },
          { timeout: 1500 },
        );
      } finally {
        disposeLib();
      }

      // 6. Root homepage (/) with a 6-slide hero carousel + >= 8 /manga/... catalog links must be skipped
      document.body.replaceChildren();
      window.history.replaceState({}, "", "/");
      const hero = document.createElement("section");
      hero.className = "hero-slider";
      for (let i = 1; i <= 6; i++) {
        const slide = document.createElement("div");
        slide.className = "swiper-slide";
        const img = document.createElement("img");
        img.src = `https://cdn.example.com/hero/slide-${i}.webp`;
        Object.defineProperty(img, "complete", { value: true });
        Object.defineProperty(img, "naturalWidth", { value: 497 });
        Object.defineProperty(img, "naturalHeight", { value: 624 });
        mockRect(img, { left: (i - 3) * 1200, top: -10, width: 497, height: 624 });
        slide.append(img);
        hero.append(slide);
      }
      const catalogSection = document.createElement("section");
      catalogSection.className = "popular-list";
      for (let i = 1; i <= 10; i++) {
        const a = document.createElement("a");
        a.href = `/manga/series-${i}/`;
        a.textContent = `Series ${i}`;
        catalogSection.append(a);
      }
      document.body.append(hero, catalogSection);
      const beforeCount = calledUrls.length;
      const disposeHome = initManga(createMangaContext());
      try {
        window.dispatchEvent(new CustomEvent("byok:translate-manga"));
        await new Promise((r) => setTimeout(r, 30));
        expect(calledUrls).toHaveLength(beforeCount);
      } finally {
        disposeHome();
      }

      // 7. Mobile tabbed detail page (/manga/<slug>/) with full-width cover + fixed object-cover backdrop
      //    and chapters inside hidden [role="tabpanel"] > #chapter-list must be skipped cleanly
      document.body.replaceChildren();
      const origInnerW = window.innerWidth;
      const origInnerH = window.innerHeight;
      Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
      Object.defineProperty(window, "innerHeight", { value: 844, configurable: true });
      window.history.replaceState({}, "", "/manga/rawkuma-mobile-series/");
      const mobBackdrop = document.createElement("img");
      mobBackdrop.src = "https://cdn.example.com/uploads/bg-281.jpg";
      mobBackdrop.style.position = "fixed";
      mobBackdrop.style.objectFit = "cover";
      Object.defineProperty(mobBackdrop, "complete", { value: true });
      Object.defineProperty(mobBackdrop, "naturalWidth", { value: 281 });
      Object.defineProperty(mobBackdrop, "naturalHeight", { value: 400 });
      mockRect(mobBackdrop, { left: 0, top: 0, width: 390, height: 844 });

      const mobCover = document.createElement("img");
      mobCover.src = "https://cdn.example.com/uploads/full-width-cover.webp";
      mobCover.alt = "Rawkuma Mobile Series";
      Object.defineProperty(mobCover, "complete", { value: true });
      Object.defineProperty(mobCover, "naturalWidth", { value: 768 });
      Object.defineProperty(mobCover, "naturalHeight", { value: 1092 });
      mockRect(mobCover, { left: 8, top: 100, width: 374, height: 530 });

      const tabPanel = document.createElement("div");
      tabPanel.id = "tabpanel-chapters";
      tabPanel.setAttribute("role", "tabpanel");
      tabPanel.style.display = "none";
      const chList = document.createElement("div");
      chList.id = "chapter-list";
      for (let i = 1; i <= 5; i++) {
        const a = document.createElement("a");
        a.href = ` https://rawkuma.net/manga/rawkuma-mobile-series/chapter-${i}.100${i}/`;
        a.textContent = `Chapter ${i}`;
        chList.append(a);
      }
      tabPanel.append(chList);
      document.body.append(mobBackdrop, mobCover, tabPanel);

      const disposeMobDetail = initManga(createMangaContext());
      try {
        window.dispatchEvent(new CustomEvent("byok:translate-manga"));
        await new Promise((r) => setTimeout(r, 30));
        expect(calledUrls).toHaveLength(beforeCount);
      } finally {
        disposeMobDetail();
        Object.defineProperty(window, "innerWidth", { value: origInnerW, configurable: true });
        Object.defineProperty(window, "innerHeight", { value: origInnerH, configurable: true });
      }

      // 8. Toggling M off mid-flight immediately unmounts in-flight chapter spinner overlays
      document.body.replaceChildren();
      window.sessionStorage.clear();
      window.history.replaceState({}, "", "/manga/2008/chapter/36");
      let resolveInFlight:
        | ((val: { ok: boolean; dataUrl: string; translatedCount: number }) => void)
        | null = null;
      sendMessage.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveInFlight = resolve;
          }),
      );
      const pendingImg = document.createElement("img");
      pendingImg.src = "https://cdn.example.com/2008/ch36/p1.webp";
      Object.defineProperty(pendingImg, "complete", { value: true });
      Object.defineProperty(pendingImg, "naturalWidth", { value: 900 });
      Object.defineProperty(pendingImg, "naturalHeight", { value: 1300 });
      mockRect(pendingImg, { left: 100, top: 60, width: 900, height: 1300 });
      document.body.append(pendingImg);

      const disposeMid = initManga(createMangaContext());
      try {
        window.dispatchEvent(new CustomEvent("byok:translate-manga"));
        await vi.waitFor(() => {
          expect(document.querySelector('[data-byok-spinner="1"]')).not.toBeNull();
          expect(typeof resolveInFlight).toBe("function");
        });
        // Toggle M off while VLM request is still pending
        window.dispatchEvent(new CustomEvent("byok:translate-manga"));
        expect(document.querySelector('[data-byok-spinner="1"]')).toBeNull();
        // Resolving late must not leak or re-mount a spinner
        resolveInFlight!({
          ok: true,
          dataUrl: "data:image/webp;base64,LATE_RESULT",
          translatedCount: 1,
        });
        await new Promise((r) => setTimeout(r, 30));
        expect(document.querySelector('[data-byok-spinner="1"]')).toBeNull();
      } finally {
        disposeMid();
      }
    } finally {
      delete win.__byokFloatBallHiddenOnPage;
      window.history.replaceState({}, "", origHref);
    }
  });

  it("extractMangaSeriesKey parses series keys across common manga readers and falls back to empty string for generic/UUID paths", () => {
    expect(extractMangaSeriesKey("/manga/2008/chapter/17")).toBe("/manga/2008");
    expect(extractMangaSeriesKey("/manga/3050/chapter/1")).toBe("/manga/3050");
    expect(extractMangaSeriesKey("/manga/foo/chapter-1.201/")).toBe("/manga/foo");
    expect(extractMangaSeriesKey("/manga/One-Piece-Chapter-1120/")).toBe(
      "/manga/one-piece",
    );
    expect(extractMangaSeriesKey("/manga/foo-chapter-10-raw/")).toBe(
      "/manga/foo",
    );
    expect(extractMangaSeriesKey("/manga/foo-vol-2-ch-10.html")).toBe(
      "/manga/foo",
    );
    expect(extractMangaSeriesKey("/comic/chapter/my-book/0_1.html")).toBe(
      "/comic/my-book",
    );
    expect(extractMangaSeriesKey("/manga/read/one-piece/ch-1")).toBe(
      "/manga/one-piece",
    );
    expect(extractMangaSeriesKey("/en/series/Solo-Leveling/ep-5")).toBe(
      "/series/solo-leveling",
    );
    expect(extractMangaSeriesKey("/one-piece-chapter-1120/")).toBe(
      "/flat/one-piece",
    );
    expect(extractMangaSeriesKey("/solo-leveling-ch-12.5/page/2")).toBe(
      "/flat/solo-leveling",
    );
    expect(extractMangaSeriesKey("/s/abc123/12345-1")).toBe("/g/12345");
    expect(extractMangaSeriesKey("/s/abc/12345-2")).toBe("/g/12345");
    expect(extractMangaSeriesKey("/g/12345/abcdef1234/")).toBe("/g/12345");
    expect(extractMangaSeriesKey("/g/999/1/")).toBe("/g/999");
    expect(extractMangaSeriesKey("/g/999")).toBe("/g/999");
    expect(extractMangaSeriesKey("/en/artworks/98765432/")).toBe(
      "/artworks/98765432",
    );

    // Non-series listing/chapter-only/UUID paths must return ""
    expect(extractMangaSeriesKey("/manga/popular")).toBe("");
    expect(extractMangaSeriesKey("/manga/page/2")).toBe("");
    expect(extractMangaSeriesKey("/manga/latest")).toBe("");
    expect(extractMangaSeriesKey("/manga/search")).toBe("");
    expect(extractMangaSeriesKey("/manga/ranking")).toBe("");
    expect(extractMangaSeriesKey("/manga/trending")).toBe("");
    expect(extractMangaSeriesKey("/manga/chapter-12")).toBe("");
    expect(extractMangaSeriesKey("/manga/chapter-1-raw")).toBe("");
    expect(extractMangaSeriesKey("/manga/ch-10.html")).toBe("");
    expect(extractMangaSeriesKey("/manga/vol-2-ch-10")).toBe("");
    expect(extractMangaSeriesKey("/manga/chapter/12345")).toBe("");
    expect(extractMangaSeriesKey("/chapter/550e8400-e29b-41d4-a716-446655440000")).toBe("");
    expect(extractMangaSeriesKey("/roll-1")).toBe("");
    expect(extractMangaSeriesKey("/library")).toBe("");
    expect(extractMangaSeriesKey("/")).toBe("");
  });

  it("scopes auto-follow to the active manga series while preserving host fallback for UUID chapter routes", async () => {
    const origHref = window.location.href;
    const calls: string[] = [];
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      calls.push(msg.imageUrl ?? "");
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,SERIES_${calls.length}`,
        translatedCount: 2,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const mountPage = (url: string) => {
      document.body.replaceChildren();
      const img = document.createElement("img");
      img.src = url;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 900 });
      Object.defineProperty(img, "naturalHeight", { value: 1300 });
      mockRect(img, { left: 100, top: 20, width: 900, height: 1300 });
      document.body.append(img);
      return img;
    };

    try {
      // 1. Start chapter on book 2008 (/manga/2008/chapter/14)
      window.history.replaceState({}, "", "/manga/2008/chapter/14");
      mountPage("https://suwayomi.test/2008/ch14/p1.webp");
      const dispose1 = initManga(createMangaContext());
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() =>
        expect(calls).toEqual(["https://suwayomi.test/2008/ch14/p1.webp"]),
      );
      const saved = JSON.parse(
        window.sessionStorage.getItem("byok:manga-auto-follow") || "{}",
      ) as { seriesKey?: string };
      expect(saved.seriesKey).toBe("/manga/2008");
      dispose1();

      // 2. Same series next chapter (/manga/2008/chapter/15) -> auto-follows cleanly
      window.history.replaceState({}, "", "/manga/2008/chapter/15");
      const img15 = mountPage("https://suwayomi.test/2008/ch15/p1.webp");
      const dispose2 = initManga(createMangaContext());
      await vi.waitFor(() => {
        expect(calls).toContain("https://suwayomi.test/2008/ch15/p1.webp");
        expect(img15.dataset.byokTranslated).toBe("1");
      });
      dispose2();

      // 3. Different series on the SAME host (/manga/3050/chapter/1) -> must NOT auto-follow
      window.history.replaceState({}, "", "/manga/3050/chapter/1");
      const img3050 = mountPage("https://suwayomi.test/3050/ch1/p1.webp");
      const dispose3 = initManga(createMangaContext());
      await new Promise((r) => setTimeout(r, 400));
      expect(calls).not.toContain("https://suwayomi.test/3050/ch1/p1.webp");
      expect(img3050.dataset.byokTranslated).toBeUndefined();
      // Stored session for book 2008 stays intact until user clears or starts another book
      expect(
        JSON.parse(window.sessionStorage.getItem("byok:manga-auto-follow") || "{}")
          .seriesKey,
      ).toBe("/manga/2008");
      dispose3();

      // 4. MangaDex-style UUID routes (/chapter/aaa -> /chapter/bbb) have empty seriesKey -> still auto-follow by host
      window.sessionStorage.clear();
      calls.length = 0;
      window.history.replaceState({}, "", "/chapter/aaa-uuid");
      mountPage("https://mangadex.test/ch-aaa/p1.webp");
      const disposeMd1 = initManga(createMangaContext());
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() =>
        expect(calls).toEqual(["https://mangadex.test/ch-aaa/p1.webp"]),
      );
      disposeMd1();

      window.history.replaceState({}, "", "/chapter/bbb-uuid");
      const imgMd2 = mountPage("https://mangadex.test/ch-bbb/p1.webp");
      const disposeMd2 = initManga(createMangaContext());
      await vi.waitFor(() => {
        expect(calls).toContain("https://mangadex.test/ch-bbb/p1.webp");
        expect(imgMd2.dataset.byokTranslated).toBe("1");
      });
      disposeMd2();
    } finally {
      window.history.replaceState({}, "", origHref);
    }
  });

  it("trips the 2-page same-language circuit breaker on already-translated chapters, spares mixed chapters, and bypasses skipSameLanguage on manual right-click", async () => {
    const origHref = window.location.href;
    let runtimeListener: ((msg: unknown) => void) | undefined;

    const mountChapterPages = (urls: string[]): HTMLImageElement[] => {
      document.body.replaceChildren();
      const wrap = document.createElement("div");
      const imgs: HTMLImageElement[] = [];
      urls.forEach((url, idx) => {
        const img = document.createElement("img");
        img.src = url;
        Object.defineProperty(img, "complete", { value: true });
        Object.defineProperty(img, "naturalWidth", { value: 850 });
        Object.defineProperty(img, "naturalHeight", { value: 1250 });
        mockRect(img, {
          left: 100,
          top: idx * 1260,
          width: 850,
          height: 1250,
        });
        wrap.append(img);
        imgs.push(img);
      });
      document.body.append(wrap);
      return imgs;
    };

    try {
      // Case 1: 5-page chapter where pages 1 & 2 return sameLanguage: true -> trips breaker cleanly
      window.history.replaceState({}, "", "/manga/5001/chapter/1");
      const sentMsgs1: Array<Record<string, unknown>> = [];
      const pendingResolvers: Array<() => void> = [];
      const sendMessage1 = vi.fn((msg: Record<string, unknown>) => {
        sentMsgs1.push(msg);
        const url = String(msg.imageUrl ?? "");
        if (url.endsWith("p1.webp") || url.endsWith("p2.webp")) {
          return Promise.resolve({
            ok: true,
            dataUrl: "",
            sameLanguage: true,
            translatedCount: 0,
          });
        }
        return new Promise((resolve) => {
          pendingResolvers.push(() =>
            resolve({
              ok: true,
              dataUrl: "data:image/webp;base64,SHOULD_NOT_APPLY",
              translatedCount: 2,
            }),
          );
        });
      });
      (globalThis as unknown as { chrome: unknown }).chrome = {
        runtime: {
          sendMessage: sendMessage1,
          onMessage: {
            addListener: (fn: (msg: unknown) => void) => {
              runtimeListener = fn;
            },
            removeListener: () => {
              runtimeListener = undefined;
            },
          },
        },
      };

      const urls5 = [1, 2, 3, 4, 5].map(
        (n) => `https://same-lang.test/ch1/p${n}.webp`,
      );
      const imgs5 = mountChapterPages(urls5);
      const ctx1 = createMangaContext();
      ctx1.config.manga.concurrency = 2;
      const dispose1 = initManga(ctx1);
      try {
        window.dispatchEvent(new CustomEvent("byok:translate-manga"));
        await vi.waitFor(() => {
          const toast = document.querySelector<HTMLElement>(
            '[data-byok="manga-toast"]',
          );
          expect(toast?.textContent).toBe(
            "检测到本章已是目标语言，已自动停止翻译",
          );
        });
        const host = document.querySelector<HTMLElement>(
          '[data-byok="manga-button"]',
        )!;
        const mBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(".m-btn")!;
        expect(mBtn.getAttribute("aria-pressed")).toBe("false");
        expect(document.querySelector('[data-byok-spinner="1"]')).toBeNull();
        expect(
          window.sessionStorage.getItem("byok:manga-auto-follow"),
        ).toBeNull();
        // Flush any in-flight promises -> must not touch original img.src
        for (const r of pendingResolvers) r();
        await new Promise((r) => setTimeout(r, 30));
        imgs5.forEach((img, idx) => {
          expect(img.src).toBe(urls5[idx]);
          expect(img.dataset.byokTranslated).toBeUndefined();
        });
        expect(sentMsgs1.length).toBeGreaterThanOrEqual(2);
        for (const msg of sentMsgs1) {
          expect(msg.skipSameLanguage).toBe(true);
        }
      } finally {
        dispose1();
      }

      // Case 2: 3-page chapter with 1 same-language scanlation notice page + 2 foreign pages -> does NOT trip
      document.documentElement
        .querySelectorAll('[data-byok="manga-toast"]')
        .forEach((el) => el.remove());
      window.sessionStorage.clear();
      window.history.replaceState({}, "", "/manga/5002/chapter/1");
      const sendMessage2 = vi.fn(async (msg: { imageUrl?: string }) => {
        const url = msg.imageUrl ?? "";
        if (url.endsWith("notice.webp")) {
          return {
            ok: true,
            dataUrl: "",
            sameLanguage: true,
            translatedCount: 0,
          };
        }
        return {
          ok: true,
          dataUrl: `data:image/webp;base64,TRANSLATED_${url.slice(-6)}`,
          translatedCount: 2,
        };
      });
      (globalThis as unknown as { chrome: unknown }).chrome = {
        runtime: {
          sendMessage: sendMessage2,
          onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
        },
      };

      const urls3 = [
        "https://mixed.test/ch1/notice.webp",
        "https://mixed.test/ch1/p2.webp",
        "https://mixed.test/ch1/p3.webp",
      ];
      const imgs3 = mountChapterPages(urls3);
      const dispose2 = initManga(createMangaContext());
      try {
        window.dispatchEvent(new CustomEvent("byok:translate-manga"));
        await vi.waitFor(() => {
          expect(imgs3[1]!.dataset.byokTranslated).toBe("1");
          expect(imgs3[2]!.dataset.byokTranslated).toBe("1");
        });
        expect(imgs3[0]!.src).toBe(urls3[0]);
        expect(imgs3[0]!.dataset.byokTranslated).toBeUndefined();
        const host = document.querySelector<HTMLElement>(
          '[data-byok="manga-button"]',
        )!;
        const mBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(".m-btn")!;
        expect(mBtn.getAttribute("aria-pressed")).toBe("true");
        expect(
          document.querySelector('[data-byok="manga-toast"]'),
        ).toBeNull();
        expect(
          window.sessionStorage.getItem("byok:manga-auto-follow"),
        ).not.toBeNull();
      } finally {
        dispose2();
      }

      // Case 3: Manual right-click translation (isPriority: true) sends skipSameLanguage: false
      window.sessionStorage.clear();
      const manualSent: Array<Record<string, unknown>> = [];
      const sendMessage3 = vi.fn(async (msg: Record<string, unknown>) => {
        manualSent.push(msg);
        return {
          ok: true,
          dataUrl: "data:image/webp;base64,MANUAL_PRIORITY_OK",
          translatedCount: 1,
        };
      });
      (globalThis as unknown as { chrome: unknown }).chrome = {
        runtime: {
          sendMessage: sendMessage3,
          onMessage: {
            addListener: (fn: (msg: unknown) => void) => {
              runtimeListener = fn;
            },
            removeListener: () => {
              runtimeListener = undefined;
            },
          },
        },
      };
      const [manualImg] = mountChapterPages([
        "https://manual.test/page-1.webp",
      ]);
      const dispose3 = initManga(createMangaContext());
      try {
        manualImg!.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            clientX: 200,
            clientY: 200,
          }),
        );
        runtimeListener!({
          type: "byok_context_translate_image",
          srcUrl: "https://manual.test/page-1.webp",
        });
        await vi.waitFor(() => {
          expect(manualImg!.dataset.byokTranslated).toBe("1");
        });
        expect(manualSent).toHaveLength(1);
        expect(manualSent[0]!.skipSameLanguage).toBe(false);
      } finally {
        dispose3();
      }
    } finally {
      window.history.replaceState({}, "", origHref);
    }
  });

  it("does not false-trip on 1-page same-language credit in lazy/single-page readers, stops on cross-series popstate, and aborts lookahead on sameLanguage cache hit", async () => {
    const origHref = window.location.href;

    const createPageImg = (url: string, top = 20): HTMLImageElement => {
      const img = document.createElement("img");
      img.id = "img";
      img.src = url;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 900 });
      Object.defineProperty(img, "naturalHeight", { value: 1300 });
      mockRect(img, { left: 100, top, width: 900, height: 1300 });
      return img;
    };

    try {
      // 1. Lazy/single-page chapter (totalCount === 1 initially) where Page 1 is a same-language notice
      //    followed by dynamically mounted foreign Page 2 -> MUST NOT trip on Page 1 and MUST translate Page 2
      window.history.replaceState({}, "", "/manga/6001/chapter/1");
      const calls1: string[] = [];
      const sendMessage1 = vi.fn(async (msg: { imageUrl?: string }) => {
        const url = msg.imageUrl ?? "";
        calls1.push(url);
        if (url.endsWith("credit.webp")) {
          return {
            ok: true,
            dataUrl: "",
            sameLanguage: true,
            translatedCount: 0,
          };
        }
        return {
          ok: true,
          dataUrl: "data:image/webp;base64,LAZY_PAGE_2_OK",
          translatedCount: 3,
        };
      });
      (globalThis as unknown as { chrome: unknown }).chrome = {
        runtime: {
          sendMessage: sendMessage1,
          onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
        },
      };

      const lazyContainer = document.createElement("div");
      const p1 = createPageImg("https://lazy-credit.test/ch1/credit.webp", 20);
      lazyContainer.append(p1);
      document.body.append(lazyContainer);

      const dispose1 = initManga(createMangaContext());
      try {
        window.dispatchEvent(new CustomEvent("byok:translate-manga"));
        await vi.waitFor(() =>
          expect(calls1).toEqual(["https://lazy-credit.test/ch1/credit.webp"]),
        );
        // Must NOT trip breaker on 1 same-language page even when totalCount === 1
        expect(
          document.querySelector('[data-byok="manga-toast"]'),
        ).toBeNull();
        const host1 = document.querySelector<HTMLElement>(
          '[data-byok="manga-button"]',
        )!;
        expect(
          host1.shadowRoot!.querySelector<HTMLButtonElement>(".m-btn")!.getAttribute(
            "aria-pressed",
          ),
        ).toBe("true");

        // Lazy Page 2 mounts (foreign) -> translated cleanly!
        const p2 = createPageImg("https://lazy-credit.test/ch1/p2.webp", 1340);
        lazyContainer.append(p2);
        await vi.waitFor(
          () => {
            expect(p2.dataset.byokTranslated).toBe("1");
            expect(p2.src).toBe("data:image/webp;base64,LAZY_PAGE_2_OK");
          },
          { timeout: 2000 },
        );
        expect(p1.dataset.byokTranslated).toBeUndefined();
      } finally {
        dispose1();
      }

      // 2. Direct SPA cross-series navigation via popstate while chapterActive === true
      //    (/manga/2008/chapter/1 -> /manga/3050/chapter/1) immediately stops without translating Book 3050
      document.body.replaceChildren();
      window.sessionStorage.clear();
      window.history.replaceState({}, "", "/manga/2008/chapter/1");
      const calls2: string[] = [];
      const sendMessage2 = vi.fn(async (msg: { imageUrl?: string }) => {
        calls2.push(msg.imageUrl ?? "");
        return {
          ok: true,
          dataUrl: `data:image/webp;base64,POP_${calls2.length}`,
          translatedCount: 2,
        };
      });
      (globalThis as unknown as { chrome: unknown }).chrome = {
        runtime: {
          sendMessage: sendMessage2,
          onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
        },
      };

      const book2008Img = createPageImg("https://popstate.test/2008/ch1/p1.webp");
      document.body.append(book2008Img);
      const dispose2 = initManga(createMangaContext());
      try {
        window.dispatchEvent(new CustomEvent("byok:translate-manga"));
        await vi.waitFor(() =>
          expect(calls2).toEqual(["https://popstate.test/2008/ch1/p1.webp"]),
        );

        // User jumps directly to a different book via popstate and new book image mounts
        window.history.replaceState({}, "", "/manga/3050/chapter/1");
        document.body.replaceChildren();
        const book3050Img = createPageImg("https://popstate.test/3050/ch1/p1.webp");
        document.body.append(book3050Img);
        window.dispatchEvent(new PopStateEvent("popstate"));

        await new Promise((r) => setTimeout(r, 450));
        expect(calls2).toEqual(["https://popstate.test/2008/ch1/p1.webp"]);
        expect(book3050Img.dataset.byokTranslated).toBeUndefined();
        const host2 = document.querySelector<HTMLElement>(
          '[data-byok="manga-button"]',
        )!;
        expect(
          host2.shadowRoot!.querySelector<HTMLButtonElement>(".m-btn")!.getAttribute(
            "aria-pressed",
          ),
        ).toBe("false");
        expect(
          JSON.parse(window.sessionStorage.getItem("byok:manga-auto-follow") || "{}")
            .seriesKey,
        ).toBe("/manga/2008");
      } finally {
        dispose2();
      }

      // 3. Single-page lookahead caches sameLanguage: true in sameLanguageUrls, aborts remaining lookahead pages,
      //    and avoids sending a duplicate request when the user turns to Page 2 (tripping breaker on Page 2)
      document.body.replaceChildren();
      document.documentElement
        .querySelectorAll('[data-byok="manga-toast"]')
        .forEach((el) => el.remove());
      window.sessionStorage.clear();
      window.history.replaceState({}, "", "/g/77777/1");

      const lookaheadSentUrls: string[] = [];
      const fetchedHtmlUrls: string[] = [];
      const sendMessage3 = vi.fn(async (msg: { imageUrl?: string }) => {
        const url = msg.imageUrl ?? "";
        lookaheadSentUrls.push(url);
        return {
          ok: true,
          dataUrl: "",
          sameLanguage: true,
          translatedCount: 0,
        };
      });
      (globalThis as unknown as { chrome: unknown }).chrome = {
        runtime: {
          sendMessage: sendMessage3,
          onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
        },
      };

      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (input) => {
          const url = String(input);
          fetchedHtmlUrls.push(url);
          const m = url.match(/\/g\/77777\/(\d+)/);
          const n = m ? Number(m[1]) : 0;
          const nextAnchor =
            n > 0 && n < 5 ? `<a id="next" href="/g/77777/${n + 1}">Next</a>` : "";
          return {
            ok: true,
            headers: new Headers({ "content-type": "text/html" }),
            text: async () =>
              `<html><body>${nextAnchor}<img id="img" src="https://same-lookahead.test/77777/p${n}.jpg" /></body></html>`,
          } as unknown as Response;
        });

      const nextLink = document.createElement("a");
      nextLink.id = "next";
      nextLink.href = "/g/77777/2";
      const box = document.createElement("div");
      const slImg1 = createPageImg("https://same-lookahead.test/77777/p1.jpg");
      box.append(slImg1);
      document.body.append(nextLink, box);

      const dispose3 = initManga(createMangaContext());
      try {
        window.dispatchEvent(new CustomEvent("byok:translate-manga"));
        // Page 1 runs, then lookahead prefetches Page 2 -> receives sameLanguage: true -> aborts before Page 3!
        await vi.waitFor(
          () => {
            expect(lookaheadSentUrls).toContain(
              "https://same-lookahead.test/77777/p1.jpg",
            );
            expect(lookaheadSentUrls).toContain(
              "https://same-lookahead.test/77777/p2.jpg",
            );
          },
          { timeout: 2500 },
        );
        await new Promise((r) => setTimeout(r, 600));
        expect(lookaheadSentUrls).toEqual([
          "https://same-lookahead.test/77777/p1.jpg",
          "https://same-lookahead.test/77777/p2.jpg",
        ]);
        expect(fetchedHtmlUrls.filter((u) => u.includes("/g/77777/3"))).toHaveLength(
          0,
        );

        // User turns to Page 2 -> hits sameLanguageUrls cache (0 duplicate sendMessage) and trips 2-page breaker!
        window.history.replaceState({}, "", "/g/77777/2");
        nextLink.href = "/g/77777/3";
        slImg1.src = "https://same-lookahead.test/77777/p2.jpg";

        await vi.waitFor(
          () => {
            const toast = document.querySelector<HTMLElement>(
              '[data-byok="manga-toast"]',
            );
            expect(toast?.textContent).toBe(
              "检测到本章已是目标语言，已自动停止翻译",
            );
          },
          { timeout: 2000 },
        );
        // Zero duplicate sendMessage for Page 2!
        expect(
          lookaheadSentUrls.filter(
            (u) => u === "https://same-lookahead.test/77777/p2.jpg",
          ),
        ).toHaveLength(1);
        expect(
          window.sessionStorage.getItem("byok:manga-auto-follow"),
        ).toBeNull();
      } finally {
        dispose3();
        fetchSpy.mockRestore();
      }
    } finally {
      window.history.replaceState({}, "", origHref);
    }
  });

  it("merges peer chapter containers in seamless infinite-scroll waterfalls (e.g. Suwayomi ch17 -> ch18) and trips majority same-language breaker with original restore", async () => {
    const origHref = window.location.href;
    const translatedUrls: string[] = [];
    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      const url = msg.imageUrl || "";
      translatedUrls.push(url);
      if (url.includes("/zh-noisy/")) {
        // Page 1 returns a noisy single-box translation; pages 2..5 return sameLanguage: true
        if (url.endsWith("/p1.webp")) {
          return {
            ok: true,
            dataUrl: "data:image/webp;base64,NOISY_COVER_TRANSLATED",
            translatedCount: 1,
          };
        }
        return { ok: true, dataUrl: "", sameLanguage: true, translatedCount: 0 };
      }
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,TR_${translatedUrls.length}`,
        translatedCount: 2,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    try {
      // 1. Suwayomi seamless continuous waterfall: ch17 container (5 pages) + sibling ch18 container (3 pages)
      window.history.replaceState({}, "", "/manga/2008/chapter/17");
      const outerStack = document.createElement("div");
      outerStack.className = "MuiStack-root";
      const ch17Box = document.createElement("div");
      ch17Box.className = "MuiBox-root";
      for (let i = 1; i <= 5; i++) {
        const img = document.createElement("img");
        img.src = `https://suwayomi.test/api/v1/manga/2008/chapter/17/page/${i}`;
        Object.defineProperty(img, "complete", { value: true });
        Object.defineProperty(img, "naturalWidth", { value: 836 });
        Object.defineProperty(img, "naturalHeight", { value: 1200 });
        mockRect(img, { left: 300, top: (i - 1) * 870, width: 604, height: 867 });
        ch17Box.append(img);
      }
      outerStack.append(ch17Box);
      document.body.append(outerStack);

      const disposeWf = initManga(createMangaContext());
      try {
        window.dispatchEvent(new CustomEvent("byok:translate-manga"));
        await vi.waitFor(() => {
          expect(translatedUrls).toHaveLength(5);
        });

        // User scrolls seamlessly into Chapter 18: Suwayomi appends a second sibling container (3 pages < 5!)
        window.history.replaceState({}, "", "/manga/2008/chapter/18");
        const ch18Box = document.createElement("div");
        ch18Box.className = "MuiBox-root";
        for (let i = 1; i <= 3; i++) {
          const img = document.createElement("img");
          img.src = `https://suwayomi.test/api/v1/manga/2008/chapter/18/page/${i}`;
          Object.defineProperty(img, "complete", { value: true });
          Object.defineProperty(img, "naturalWidth", { value: 836 });
          Object.defineProperty(img, "naturalHeight", { value: 1200 });
          mockRect(img, { left: 300, top: 5000 + (i - 1) * 870, width: 604, height: 867 });
          ch18Box.append(img);
        }
        outerStack.append(ch18Box);
        window.dispatchEvent(new CustomEvent("imt:spa-url-changed"));

        await vi.waitFor(
          () => {
            expect(
              translatedUrls.filter((u) => u.includes("/chapter/18/")),
            ).toHaveLength(3);
          },
          { timeout: 2000 },
        );
      } finally {
        disposeWf();
      }

      // 2. Majority same-language circuit breaker: 1 noisy page + 3 Chinese pages trips & restores Page 1!
      document.body.replaceChildren();
      window.sessionStorage.clear();
      window.history.replaceState({}, "", "/manga/2138/chapter/2");
      const zhWrap = document.createElement("div");
      const zhImgs: HTMLImageElement[] = [];
      for (let i = 1; i <= 5; i++) {
        const img = document.createElement("img");
        img.src = `https://suwayomi.test/zh-noisy/p${i}.webp`;
        Object.defineProperty(img, "complete", { value: true });
        Object.defineProperty(img, "naturalWidth", { value: 800 });
        Object.defineProperty(img, "naturalHeight", { value: 1200 });
        mockRect(img, { left: 200, top: (i - 1) * 1220, width: 800, height: 1200 });
        zhWrap.append(img);
        zhImgs.push(img);
      }
      document.body.append(zhWrap);

      const disposeZh = initManga(createMangaContext());
      try {
        window.dispatchEvent(new CustomEvent("byok:translate-manga"));
        await vi.waitFor(
          () => {
            const toast = document.querySelector<HTMLElement>('[data-byok="manga-toast"]');
            expect(toast?.textContent).toBe("检测到本章已是目标语言，已自动停止翻译");
          },
          { timeout: 2000 },
        );
        // Noisy Page 1 must be restored back to original URL (not left overwritten!)
        expect(zhImgs[0]!.src).toBe("https://suwayomi.test/zh-noisy/p1.webp");
        expect(zhImgs[0]!.dataset.byokTranslated).toBeUndefined();
        expect(window.sessionStorage.getItem("byok:manga-auto-follow")).toBeNull();
      } finally {
        disposeZh();
      }
    } finally {
      window.history.replaceState({}, "", origHref);
    }
  });

  it("applies upscaled wordless chapter pages preserving origSrc and Alt-peek without incrementing foreignTranslatedCount", async () => {
    const resolvers = new Map<string, () => void>();
    const sendMessage = vi.fn(
      (msg: { imageUrl?: string }) =>
        new Promise<{
          ok: boolean;
          dataUrl: string;
          translatedCount: number;
          upscaled?: boolean;
          sameLanguage?: boolean;
        }>((resolve) => {
          const url = msg.imageUrl ?? "";
          if (url.includes("wordless-up.jpg")) {
            resolve({
              ok: true,
              dataUrl: "data:image/webp;base64,UPSCALED_WORDLESS_PAGE",
              translatedCount: 0,
              upscaled: true,
            });
            return;
          }
          resolvers.set(url, () =>
            resolve({
              ok: true,
              dataUrl: "",
              translatedCount: 0,
              sameLanguage: true,
            }),
          );
        }),
    );
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const wrap = document.createElement("div");
    const makeImg = (src: string, top: number) => {
      const img = document.createElement("img");
      img.src = src;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 800 });
      Object.defineProperty(img, "naturalHeight", { value: 1200 });
      mockRect(img, { left: 100, top, width: 800, height: 1200 });
      return img;
    };
    const img0 = makeImg("https://upscale-wordless.test/wordless-up.jpg", 0);
    const img1 = makeImg("https://upscale-wordless.test/same-1.jpg", 1220);
    const img2 = makeImg("https://upscale-wordless.test/same-2.jpg", 2440);
    wrap.append(img0, img1, img2);
    document.body.append(wrap);

    const ctx = createMangaContext();
    ctx.config.manga.upscaleModel = "artcnn-c4f32";
    const dispose = initManga(ctx);
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));

      await vi.waitFor(() => {
        expect(img0.src).toBe("data:image/webp;base64,UPSCALED_WORDLESS_PAGE");
        expect(img0.dataset.byokTranslated).toBe("1");
      });

      // Alt-peek should temporarily restore original URL and revert to upscaled URL on keyup
      document.dispatchEvent(
        new PointerEvent("pointermove", { clientX: 250, clientY: 250 }),
      );
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt" }));
      expect(img0.src).toBe("https://upscale-wordless.test/wordless-up.jpg");
      document.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt" }));
      expect(img0.src).toBe("data:image/webp;base64,UPSCALED_WORDLESS_PAGE");

      // Resolving 2 sameLanguage pages must still trip the 0-foreign-page breaker and restore img0!
      await vi.waitFor(() => {
        expect(resolvers.size).toBe(2);
      });
      for (const resolve of resolvers.values()) resolve();

      await vi.waitFor(() => {
        const toast = document.querySelector<HTMLElement>(
          '[data-byok="manga-toast"]',
        );
        expect(toast?.textContent).toBe("检测到本章已是目标语言，已自动停止翻译");
      });
      expect(img0.src).toBe("https://upscale-wordless.test/wordless-up.jpg");
      expect(img0.dataset.byokTranslated).toBeUndefined();
    } finally {
      dispose();
    }
  });

  it("never applies sameLanguage pages even when upscaled is true and still trips the circuit breaker", async () => {
    const sendMessage = vi.fn(async () => ({
      ok: true,
      dataUrl: "data:image/webp;base64,SHOULD_NOT_BE_APPLIED",
      translatedCount: 0,
      sameLanguage: true,
      upscaled: true,
    }));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const wrap = document.createElement("div");
    const imgs: HTMLImageElement[] = [];
    for (let i = 0; i < 2; i++) {
      const img = document.createElement("img");
      img.src = `https://same-lang-upscale.test/p${i}.jpg`;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 800 });
      Object.defineProperty(img, "naturalHeight", { value: 1200 });
      mockRect(img, { left: 100, top: i * 1220, width: 800, height: 1200 });
      wrap.append(img);
      imgs.push(img);
    }
    document.body.append(wrap);

    const ctx = createMangaContext();
    ctx.config.manga.upscaleModel = "artcnn-c4f32";
    const dispose = initManga(ctx);
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        const toast = document.querySelector<HTMLElement>(
          '[data-byok="manga-toast"]',
        );
        expect(toast?.textContent).toBe("检测到本章已是目标语言，已自动停止翻译");
      });
      expect(imgs[0]!.src).toBe("https://same-lang-upscale.test/p0.jpg");
      expect(imgs[1]!.src).toBe("https://same-lang-upscale.test/p1.jpg");
      expect(imgs[0]!.dataset.byokTranslated).toBeUndefined();
      expect(imgs[1]!.dataset.byokTranslated).toBeUndefined();
    } finally {
      dispose();
    }
  });

  it("shows upscaleDowngradedFrom toast at most once per session and resets after upscaleModel changes via refresh", async () => {
    let secondPageResolver: (() => void) | undefined;
    let callSeq = 0;
    const sendMessage = vi.fn(
      (msg: { imageUrl?: string }) =>
        new Promise<{
          ok: boolean;
          dataUrl: string;
          translatedCount: number;
          upscaleDowngradedFrom: string;
        }>((resolve) => {
          const seq = ++callSeq;
          const url = msg.imageUrl ?? "";
          if (url.includes("p2.jpg")) {
            secondPageResolver = () =>
              resolve({
                ok: true,
                dataUrl: `data:image/webp;base64,DOWNGRADE_${seq}`,
                translatedCount: 1,
                upscaleDowngradedFrom: "waifu2x-upconv7",
              });
            return;
          }
          resolve({
            ok: true,
            dataUrl: `data:image/webp;base64,DOWNGRADE_${seq}`,
            translatedCount: 1,
            upscaleDowngradedFrom: url.includes("p3.jpg")
              ? "span-ludvae"
              : "waifu2x-upconv7",
          });
        }),
    );
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const wrap = document.createElement("div");
    const makeImg = (src: string, top: number) => {
      const img = document.createElement("img");
      img.src = src;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 800 });
      Object.defineProperty(img, "naturalHeight", { value: 1200 });
      mockRect(img, { left: 100, top, width: 800, height: 1200 });
      return img;
    };
    const img1 = makeImg("https://downgrade-once.test/p1.jpg", 0);
    const img2 = makeImg("https://downgrade-once.test/p2.jpg", 1220);
    wrap.append(img1, img2);
    document.body.append(wrap);

    const ctx = createMangaContext();
    ctx.config.manga.upscaleModel = "waifu2x-upconv7";
    const dispose = initManga(ctx);
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        const toast = document.querySelector<HTMLElement>(
          '[data-byok="manga-toast"]',
        );
        expect(toast?.textContent).toContain("WebGPU");
      });

      // Remove first toast and resolve second page -> must NOT re-toast
      document.querySelector('[data-byok="manga-toast"]')?.remove();
      await vi.waitFor(() => expect(secondPageResolver).toBeDefined());
      secondPageResolver!();
      await vi.waitFor(() => expect(img2.dataset.byokTranslated).toBe("1"));
      expect(document.querySelector('[data-byok="manga-toast"]')).toBeNull();

      // Switch upscaleModel via refresh() -> resets notification guard so next downgrade notifies once
      ctx.config = {
        ...ctx.config,
        manga: { ...ctx.config.manga, upscaleModel: "span-ludvae" },
      };
      dispose.refresh?.();

      // Stop chapter, replace with a new page, and restart
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      wrap.replaceChildren(makeImg("https://downgrade-once.test/p3.jpg", 0));
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));

      await vi.waitFor(() => {
        const toast = document.querySelector<HTMLElement>(
          '[data-byok="manga-toast"]',
        );
        expect(toast?.textContent).toContain("WebGPU");
      });
    } finally {
      dispose();
    }
  });

  it("rechecks a stale same-language response after changing the target language", async () => {
    const { ctx, img, replies, state, dispose } = startPendingPage("same-language-change");
    try {
      await vi.waitFor(() => expect(replies).toHaveLength(1));
      ctx.config = { ...ctx.config, targetLanguage: "en" };
      dispose.refresh?.();
      replies[0]!(false, true);
      await vi.waitFor(() => expect(replies).toHaveLength(2));
      expect(state().chapterDone).toBe(0);
      replies[1]!();
      await vi.waitFor(() => expect(img.src).toContain("RESULT_1"));
      expect(state()).toMatchObject({ chapterDone: 1, chapterTotal: 1 });
    } finally {
      dispose();
    }
  });

  it("keeps rendered pages across scheduling changes but respects new languages, fonts and vision services", async () => {
    const { ctx, img, toggle, replies, dispose } = startPendingPage("config-change");
    try {
      await vi.waitFor(() => expect(replies).toHaveLength(1));
      replies[0]!();
      await vi.waitFor(() => expect(img.src).toContain("RESULT_0"));
      toggle();
      ctx.config = { ...ctx.config, manga: { ...ctx.config.manga, concurrency: 2 } };
      dispose.refresh?.();
      toggle();
      expect(img.src).toContain("RESULT_0");
      const changes: Partial<typeof ctx.config>[] = [
        { targetLanguage: "en" },
        { manga: { ...ctx.config.manga, fontScale: 1.2 } },
        { services: { "openai-compatible": { kind: "openai-compatible", model: "new-model" } } },
        { services: {
          "openai-compatible": { kind: "openai-compatible", model: "new-model" },
          gemini: { kind: "gemini", model: "fallback-model" },
        } },
      ];
      for (const [index, patch] of changes.entries()) {
        toggle();
        ctx.config = { ...ctx.config, ...patch };
        dispose.refresh?.();
        toggle();
        await vi.waitFor(() => expect(replies).toHaveLength(index + 2));
        replies[index + 1]!();
        await vi.waitFor(() => expect(img.src).toContain(`RESULT_${index + 1}`));
      }
    } finally {
      dispose();
    }
  });

  it("invalidates in-page pageUrlCache and cacheGeneration when upscaleModel changes via refresh", async () => {
    let callCount = 0;
    const sendMessage = vi.fn(async () => {
      callCount += 1;
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,RUN_${callCount}`,
        translatedCount: 2,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const img = document.createElement("img");
    img.src = "https://upscale-cache-invalidation.test/p1.jpg";
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 800 });
    Object.defineProperty(img, "naturalHeight", { value: 1200 });
    mockRect(img, { left: 100, top: 0, width: 800, height: 1200 });
    document.body.append(img);

    const ctx = createMangaContext();
    ctx.config.manga.upscaleModel = "off";
    const dispose = initManga(ctx);
    try {
      // Run 1: populates pageUrlCache + imageRecords at current cacheGeneration
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        expect(img.src).toBe("data:image/webp;base64,RUN_1");
      });
      expect(callCount).toBe(1);

      // Toggle off then on without changing upscaleModel -> hits in-page cache (still 1 call)
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      expect(img.src).toBe("https://upscale-cache-invalidation.test/p1.jpg");
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      expect(img.src).toBe("data:image/webp;base64,RUN_1");
      expect(callCount).toBe(1);

      // Toggle off, change upscaleModel, and call dispose.refresh() -> drops in-page cache
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      expect(img.src).toBe("https://upscale-cache-invalidation.test/p1.jpg");
      ctx.config = {
        ...ctx.config,
        manga: { ...ctx.config.manga, upscaleModel: "artcnn-c4f32" },
      };
      dispose.refresh?.();

      // Restart chapter -> must re-request background and apply fresh RUN_2 image
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        expect(callCount).toBe(2);
        expect(img.src).toBe("data:image/webp;base64,RUN_2");
      });
    } finally {
      dispose();
    }
  });

  it("runs decoupled standalone 2x upscale with 0 VLM calls, preserves origSrc for Alt-peek, and restores on off", async () => {
    const sentMessages: Array<Record<string, unknown>> = [];
    const sendMessage = vi.fn(async (msg: Record<string, unknown>) => {
      sentMessages.push(msg);
      if (msg.type === "byok_upscale_manga_image") {
        const url = String(msg.imageUrl || "");
        const idx = url.includes("p2") ? 2 : 1;
        return {
          ok: true,
          upscaled: true,
          scale: 2,
          effectiveModel: msg.upscaleModel,
          backend: "webgpu",
          dataUrl: `data:image/webp;base64,STANDALONE_2X_${idx}`,
        };
      }
      throw new Error(`Unexpected message type: ${String(msg.type)}`);
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const wrap = document.createElement("div");
    const makeImg = (src: string, top: number) => {
      const img = document.createElement("img");
      img.src = src;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 800 });
      Object.defineProperty(img, "naturalHeight", { value: 1200 });
      mockRect(img, { left: 100, top, width: 800, height: 1200 });
      return img;
    };
    const img1 = makeImg("https://standalone-up.test/p1.jpg", 0);
    const img2 = makeImg("https://standalone-up.test/p2.jpg", 1220);
    wrap.append(img1, img2);
    document.body.append(wrap);

    const ctx = createMangaContext();
    ctx.config.manga.upscaleModel = "off";
    const dispose = initManga(ctx);
    try {
      const startDetail = {
        model: "waifu2x-upconv7",
        modeLabel: "去噪",
        handled: false,
      };
      const startEvent = new CustomEvent("byok:manga-upscale-select", {
        detail: startDetail,
        cancelable: true,
      });
      window.dispatchEvent(startEvent);
      expect(startEvent.defaultPrevented).toBe(true);
      expect(startDetail.handled).toBe(true);
      expect(
        document.querySelector<HTMLElement>('[data-byok="manga-toast"]')
          ?.textContent,
      ).toBe("已开启 2× 本地超分（去噪），按住 Alt 可对比原图");

      await vi.waitFor(() => {
        expect(img1.src).toBe("data:image/webp;base64,STANDALONE_2X_1");
        expect(img2.src).toBe("data:image/webp;base64,STANDALONE_2X_2");
      });

      // Strictly 0 VLM translation calls!
      expect(
        sentMessages.filter((m) => m.type === "byok_translate_manga_image"),
      ).toHaveLength(0);
      expect(
        sentMessages.filter((m) => m.type === "byok_upscale_manga_image"),
      ).toHaveLength(2);
      expect(img1.dataset.byokTranslated).toBe("1");

      // Alt-peek shows pristine 1x origSrc and restores 2x on keyup
      document.dispatchEvent(
        new PointerEvent("pointermove", { clientX: 250, clientY: 250 }),
      );
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt" }));
      expect(img1.src).toBe("https://standalone-up.test/p1.jpg");
      // A rescan must repair a framework reset on page 2 without ending the peek on page 1.
      img2.src = "https://standalone-up.test/p2.jpg";
      await vi.waitFor(() => expect(img2.src).toBe("data:image/webp;base64,STANDALONE_2X_2"));
      expect(img1.src).toBe("https://standalone-up.test/p1.jpg");
      expect(sentMessages).toHaveLength(2);
      document.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt" }));
      expect(img1.src).toBe("data:image/webp;base64,STANDALONE_2X_1");

      // Follow state armed in sessionStorage
      expect(window.sessionStorage.getItem("byok:manga-upscale-follow")).toContain(
        "waifu2x-upconv7",
      );

      // Click off -> restores originals and clears follow state
      const stopDetail = { model: "off", modeLabel: "关", handled: false };
      const stopEvent = new CustomEvent("byok:manga-upscale-select", {
        detail: stopDetail,
        cancelable: true,
      });
      window.dispatchEvent(stopEvent);
      expect(stopEvent.defaultPrevented).toBe(true);
      expect(stopDetail.handled).toBe(true);
      expect(
        document.querySelector<HTMLElement>('[data-byok="manga-toast"]')
          ?.textContent,
      ).toBe("已关闭 2× 超分并还原原图");
      expect(img1.src).toBe("https://standalone-up.test/p1.jpg");
      expect(img2.src).toBe("https://standalone-up.test/p2.jpg");
      expect(img1.dataset.byokTranslated).toBeUndefined();
      expect(img2.dataset.byokTranslated).toBeUndefined();
      expect(window.sessionStorage.getItem("byok:manga-upscale-follow")).toBeNull();
    } finally {
      dispose();
    }
  });

  it("hands off cleanly from standalone 2x upscale to M translation by sending pristine 1x origSrc without skipping upscaledOnly images", async () => {
    const upscaleCalls: Array<Record<string, unknown>> = [];
    const translateCalls: Array<Record<string, unknown>> = [];
    const sendMessage = vi.fn(async (msg: Record<string, unknown>) => {
      if (msg.type === "byok_upscale_manga_image") {
        upscaleCalls.push(msg);
        return {
          ok: true,
          upscaled: true,
          scale: 2,
          effectiveModel: msg.upscaleModel,
          backend: "wasm",
          dataUrl: "data:image/webp;base64,UPSCALED_ONLY_BASE",
        };
      }
      if (msg.type === "byok_translate_manga_image") {
        translateCalls.push(msg);
        return {
          ok: true,
          dataUrl: "data:image/webp;base64,TRANSLATED_2X_FINAL",
          translatedCount: 3,
          upscaled: true,
        };
      }
      return { ok: false };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const img = document.createElement("img");
    img.src = "https://handoff.test/chapter/page-1.jpg";
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 800 });
    Object.defineProperty(img, "naturalHeight", { value: 1200 });
    mockRect(img, { left: 100, top: 0, width: 800, height: 1200 });
    document.body.append(img);

    const ctx = createMangaContext();
    ctx.config.manga.upscaleModel = "off";
    const dispose = initManga(ctx);
    try {
      // 1. Standalone 2x upscale runs first
      window.dispatchEvent(
        new CustomEvent("byok:manga-upscale-select", {
          detail: { model: "artcnn-c4f32", modeLabel: "轻量" },
          cancelable: true,
        }),
      );
      await vi.waitFor(() => {
        expect(img.src).toBe("data:image/webp;base64,UPSCALED_ONLY_BASE");
      });
      expect(upscaleCalls).toHaveLength(1);
      expect(translateCalls).toHaveLength(0);

      // 2. Click M -> must NOT skip upscaledOnly image, must send pristine 1x origSrc (NOT data:image/)!
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        expect(translateCalls).toHaveLength(1);
        expect(img.src).toBe("data:image/webp;base64,TRANSLATED_2X_FINAL");
      });

      expect(translateCalls[0]).toMatchObject({
        type: "byok_translate_manga_image",
        imageUrl: "https://handoff.test/chapter/page-1.jpg",
        imageDataUrl: "",
        upscaleModel: "artcnn-c4f32",
      });
      expect(window.sessionStorage.getItem("byok:manga-upscale-follow")).toBeNull();
    } finally {
      dispose();
    }
  });

  it("re-renders active M-translated pages at 2x without bypassCache when switching upscale tier in float-ball", async () => {
    const translateCalls: Array<Record<string, unknown>> = [];
    let callSeq = 0;
    const sendMessage = vi.fn(async (msg: Record<string, unknown>) => {
      if (msg.type === "byok_translate_manga_image") {
        callSeq++;
        translateCalls.push(msg);
        return {
          ok: true,
          dataUrl: `data:image/webp;base64,RENDER_SEQ_${callSeq}`,
          translatedCount: 2,
          upscaled: msg.upscaleModel === "waifu2x-upconv7",
        };
      }
      return { ok: false };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const img = document.createElement("img");
    img.src = "https://rerender-active.test/ch1/p1.jpg";
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 800 });
    Object.defineProperty(img, "naturalHeight", { value: 1200 });
    mockRect(img, { left: 100, top: 0, width: 800, height: 1200 });
    document.body.append(img);

    const ctx = createMangaContext();
    ctx.config.manga.upscaleModel = "off";
    const dispose = initManga(ctx);
    try {
      // 1. Start M translation at 1x
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        expect(img.src).toBe("data:image/webp;base64,RENDER_SEQ_1");
      });

      // 2. Switch upscale tier in float-ball while M is active -> re-renders using 1x origSrc & VLM cache
      window.dispatchEvent(
        new CustomEvent("byok:manga-upscale-select", {
          detail: { model: "waifu2x-upconv7", modeLabel: "去噪" },
          cancelable: true,
        }),
      );
      await vi.waitFor(() => {
        expect(translateCalls).toHaveLength(2);
        expect(img.src).toBe("data:image/webp;base64,RENDER_SEQ_2");
      });

      expect(translateCalls[1]).toMatchObject({
        type: "byok_translate_manga_image",
        imageUrl: "https://rerender-active.test/ch1/p1.jpg",
        imageDataUrl: "",
        upscaleModel: "waifu2x-upconv7",
      });
      expect(translateCalls[1]?.bypassCache).toBeUndefined();
    } finally {
      dispose();
    }
  });

  it("prioritizes viewport-visible images first with manga.redrawing spinner when switching to an active 2x tier during M translation", async () => {
    const translateCalls: Array<Record<string, unknown>> = [];
    const slotCalls: Array<{
      img: HTMLImageElement | null | undefined;
      pageOrder: number;
      isPriority: boolean;
    }> = [];
    const mountedSpinners: Array<{
      img: HTMLImageElement;
      text: string;
    }> = [];
    const pendingRedrawResolvers: Array<() => void> = [];
    let holdRedraw = false;
    let runtimeListener:
      | ((
          msg: unknown,
          sender: unknown,
          sendResponse: (resp: unknown) => void,
        ) => void)
      | undefined;

    const sendMessage = vi.fn((msg: Record<string, unknown>) => {
      if (msg.type === "byok_translate_manga_image") {
        translateCalls.push(msg);
        const url = String(msg.imageUrl || "");
        const model = String(msg.upscaleModel ?? "off");
        const payload = {
          ok: true,
          dataUrl: `data:image/webp;base64,${url.split("/").pop()}_${model}`,
          translatedCount: 2,
          upscaled: model !== "off",
        };
        if (holdRedraw) {
          return new Promise<Record<string, unknown>>((resolve) => {
            pendingRedrawResolvers.push(() => resolve(payload));
          });
        }
        return Promise.resolve(payload);
      }
      return Promise.resolve({ ok: false });
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: vi.fn((fn) => {
            runtimeListener = fn;
          }),
          removeListener: vi.fn(),
        },
      },
    };

    const prevHelper = (
      window as Window & { BYOKMangaPageHelper?: unknown }
    ).BYOKMangaPageHelper;
    (
      window as Window & { BYOKMangaPageHelper?: unknown }
    ).BYOKMangaPageHelper = {
      mountFixedImageSpinner: vi.fn(
        (img: HTMLImageElement, spinnerEl: HTMLElement) => {
          document.body.append(spinnerEl);
          mountedSpinners.push({
            img,
            text: spinnerEl.querySelector("span")?.textContent ?? "",
          });
          return true;
        },
      ),
      acquireMangaSlot: vi.fn(
        async (
          pageOrder: number,
          _maxConcurrency: number,
          isPriority: boolean,
          ele?: HTMLImageElement | null,
        ) => {
          slotCalls.push({ img: ele, pageOrder, isPriority });
          return () => {};
        },
      ),
    };

    const wrap = document.createElement("div");
    const makeImg = (src: string, top: number, height: number) => {
      const img = document.createElement("img");
      img.src = src;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 800 });
      Object.defineProperty(img, "naturalHeight", { value: 1200 });
      mockRect(img, { left: 100, top, width: 800, height });
      return img;
    };
    // p1 is scrolled above viewport, p2 is inside viewport, p3 is below viewport
    const img1 = makeImg("https://viewport-redraw.test/p1.jpg", -1300, 1200);
    const img2 = makeImg("https://viewport-redraw.test/p2.jpg", 100, 600);
    const img3 = makeImg("https://viewport-redraw.test/p3.jpg", 2000, 1200);
    wrap.append(img1, img2, img3);
    document.body.append(wrap);

    const ctx = createMangaContext();
    ctx.config.manga.upscaleModel = "off";
    const dispose = initManga(ctx);
    try {
      // 1. Initial M translation at 1x -> uses mangaPage.detecting spinner
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        expect(img1.src).toBe("data:image/webp;base64,p1.jpg_off");
        expect(img2.src).toBe("data:image/webp;base64,p2.jpg_off");
        expect(img3.src).toBe("data:image/webp;base64,p3.jpg_off");
      });
      expect(mountedSpinners.length).toBe(3);
      expect(
        mountedSpinners.every((s) => s.text === t("mangaPage.detecting")),
      ).toBe(true);

      // 2. Switch to waifu2x-upconv7 while M is active (hold responses to inspect live spinners)
      translateCalls.length = 0;
      slotCalls.length = 0;
      mountedSpinners.length = 0;
      holdRedraw = true;

      window.dispatchEvent(
        new CustomEvent("byok:manga-upscale-select", {
          detail: { model: "waifu2x-upconv7", modeLabel: "去噪" },
          cancelable: true,
        }),
      );

      await vi.waitFor(() => {
        expect(translateCalls).toHaveLength(3);
      });

      // Viewport-visible img2 (p2) must be dispatched FIRST with isPriority: true,
      // followed by upcoming off-screen img3 (p3, below viewport) before scrolled-past img1 (p1, above viewport).
      expect(slotCalls.map((c) => ({ img: c.img, isPriority: c.isPriority }))).toEqual([
        { img: img2, isPriority: true },
        { img: img3, isPriority: false },
        { img: img1, isPriority: false },
      ]);
      expect(translateCalls.map((c) => c.imageUrl)).toEqual([
        "https://viewport-redraw.test/p2.jpg",
        "https://viewport-redraw.test/p3.jpg",
        "https://viewport-redraw.test/p1.jpg",
      ]);
      expect(
        translateCalls.every(
          (c) => c.upscaleModel === "waifu2x-upconv7" && c.bypassCache === undefined,
        ),
      ).toBe(true);

      // Spinners during forceRedraw must display manga.redrawing, NOT mangaPage.detecting
      expect(mountedSpinners).toHaveLength(3);
      expect(mountedSpinners[0]).toEqual({
        img: img2,
        text: t("manga.redrawing"),
      });
      expect(
        mountedSpinners.every(
          (s) =>
            s.text === t("manga.redrawing") &&
            s.text !== t("mangaPage.detecting"),
        ),
      ).toBe(true);
      expect(
        Array.from(document.querySelectorAll('[data-byok-spinner="1"] span')).map(
          (el) => el.textContent,
        ),
      ).toEqual([t("manga.redrawing"), t("manga.redrawing"), t("manga.redrawing")]);

      // 3. Resolve all redraws -> images update to 2x, spinners unmount, chapterDone settles to 3/3
      for (const resolve of pendingRedrawResolvers) resolve();
      await vi.waitFor(() => {
        expect(img1.src).toBe("data:image/webp;base64,p1.jpg_waifu2x-upconv7");
        expect(img2.src).toBe("data:image/webp;base64,p2.jpg_waifu2x-upconv7");
        expect(img3.src).toBe("data:image/webp;base64,p3.jpg_waifu2x-upconv7");
      });
      expect(document.querySelectorAll('[data-byok-spinner="1"]')).toHaveLength(0);

      let pageState: Record<string, unknown> | undefined;
      runtimeListener?.({ type: "byok_manga_get_state" }, {}, (resp) => {
        pageState = resp as Record<string, unknown>;
      });
      expect(pageState).toMatchObject({
        chapterActive: true,
        chapterDone: 3,
        chapterTotal: 3,
        activeUpscaleModel: "waifu2x-upconv7",
      });
    } finally {
      dispose();
      if (prevHelper === undefined) {
        delete (window as Window & { BYOKMangaPageHelper?: unknown })
          .BYOKMangaPageHelper;
      } else {
        (window as Window & { BYOKMangaPageHelper?: unknown })
          .BYOKMangaPageHelper = prevHelper;
      }
    }
  });

  it("does not run standalone 2x upscale on multi-column cover grids and leaves the select event unhandled", () => {
    const sendMessage = vi.fn();
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const grid = document.createElement("div");
    grid.className = "cover-grid";
    for (let i = 0; i < 4; i++) {
      const img = document.createElement("img");
      img.src = `https://catalog-skip.test/cover-${i}.jpg`;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 400 });
      Object.defineProperty(img, "naturalHeight", { value: 560 });
      mockRect(img, { left: 20 + i * 220, top: 100, width: 200, height: 280 });
      grid.append(img);
    }
    document.body.append(grid);

    const dispose = initManga(createMangaContext());
    try {
      const detail = {
        model: "artcnn-c4f32",
        modeLabel: "轻量",
        handled: false,
      };
      const ev = new CustomEvent("byok:manga-upscale-select", {
        detail,
        cancelable: true,
      });
      window.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
      expect(detail.handled).toBe(false);
      expect(sendMessage).not.toHaveBeenCalled();
    } finally {
      dispose();
    }
  });

  it("re-queues mid-flight standalone upscale images onto the new tier when switching tiers mid-flight", async () => {
    let resolveFirst!: (val: Record<string, unknown>) => void;
    const upscaleCalls: Array<Record<string, unknown>> = [];
    const sendMessage = vi.fn((msg: Record<string, unknown>) => {
      if (msg.type === "byok_upscale_manga_image") {
        upscaleCalls.push(msg);
        if (upscaleCalls.length === 1) {
          return new Promise<Record<string, unknown>>((resolve) => {
            resolveFirst = resolve;
          });
        }
        return Promise.resolve({
          ok: true,
          upscaled: true,
          scale: 2,
          effectiveModel: msg.upscaleModel,
          backend: "webgpu",
          dataUrl: `data:image/webp;base64,NEW_TIER_${String(msg.upscaleModel)}`,
        });
      }
      return Promise.resolve({ ok: false });
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const img = document.createElement("img");
    img.src = "https://midflight-tier.test/p1.jpg";
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 800 });
    Object.defineProperty(img, "naturalHeight", { value: 1200 });
    mockRect(img, { left: 100, top: 0, width: 800, height: 1200 });
    document.body.append(img);

    const dispose = initManga(createMangaContext());
    try {
      // 1. Start standalone upscale with artcnn-c4f32 (stays in-flight)
      window.dispatchEvent(
        new CustomEvent("byok:manga-upscale-select", {
          detail: { model: "artcnn-c4f32", modeLabel: "轻量" },
          cancelable: true,
        }),
      );
      await vi.waitFor(() => expect(upscaleCalls).toHaveLength(1));
      expect(upscaleCalls[0]?.upscaleModel).toBe("artcnn-c4f32");

      // 2. Switch to waifu2x-upconv7 WHILE artcnn-c4f32 is still mid-flight
      window.dispatchEvent(
        new CustomEvent("byok:manga-upscale-select", {
          detail: { model: "waifu2x-upconv7", modeLabel: "去噪" },
          cancelable: true,
        }),
      );

      // 3. Settle the stale artcnn-c4f32 request -> must NOT apply stale image, must re-queue waifu2x-upconv7
      resolveFirst({
        ok: true,
        upscaled: true,
        scale: 2,
        effectiveModel: "artcnn-c4f32",
        backend: "wasm",
        dataUrl: "data:image/webp;base64,STALE_ARTCNN",
      });

      await vi.waitFor(() => {
        expect(upscaleCalls).toHaveLength(2);
        expect(img.src).toBe("data:image/webp;base64,NEW_TIER_waifu2x-upconv7");
      });
      expect(upscaleCalls[1]).toMatchObject({
        type: "byok_upscale_manga_image",
        imageUrl: "https://midflight-tier.test/p1.jpg",
        upscaleModel: "waifu2x-upconv7",
      });
    } finally {
      dispose();
    }
  });

  it("upscales Page 2 immediately after Page 1 settles when a single-page reader swaps img.src mid-flight", async () => {
    let resolvePage1!: (val: Record<string, unknown>) => void;
    const upscaleCalls: Array<Record<string, unknown>> = [];
    const sendMessage = vi.fn((msg: Record<string, unknown>) => {
      if (msg.type === "byok_upscale_manga_image") {
        upscaleCalls.push(msg);
        if (String(msg.imageUrl).includes("page-1.jpg")) {
          return new Promise<Record<string, unknown>>((resolve) => {
            resolvePage1 = resolve;
          });
        }
        return Promise.resolve({
          ok: true,
          upscaled: true,
          scale: 2,
          effectiveModel: msg.upscaleModel,
          backend: "wasm",
          dataUrl: "data:image/webp;base64,UPSCALED_PAGE_2",
        });
      }
      return Promise.resolve({ ok: false });
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const img = document.createElement("img");
    img.src = "https://single-swap.test/page-1.jpg";
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 800 });
    Object.defineProperty(img, "naturalHeight", { value: 1200 });
    mockRect(img, { left: 100, top: 0, width: 800, height: 1200 });
    document.body.append(img);

    const dispose = initManga(createMangaContext());
    try {
      window.dispatchEvent(
        new CustomEvent("byok:manga-upscale-select", {
          detail: { model: "artcnn-c4f32", modeLabel: "轻量" },
          cancelable: true,
        }),
      );
      await vi.waitFor(() => expect(upscaleCalls).toHaveLength(1));

      // User turns page while Page 1 upscale is still in flight
      img.src = "https://single-swap.test/page-2.jpg";

      // Page 1 settles -> must NOT overwrite Page 2 with Page 1, and must immediately upscale Page 2
      resolvePage1({
        ok: true,
        upscaled: true,
        scale: 2,
        effectiveModel: "artcnn-c4f32",
        backend: "wasm",
        dataUrl: "data:image/webp;base64,STALE_PAGE_1",
      });

      await vi.waitFor(() => {
        expect(upscaleCalls).toHaveLength(2);
        expect(img.src).toBe("data:image/webp;base64,UPSCALED_PAGE_2");
      });
      expect(upscaleCalls[1]).toMatchObject({
        type: "byok_upscale_manga_image",
        imageUrl: "https://single-swap.test/page-2.jpg",
        upscaleModel: "artcnn-c4f32",
      });
    } finally {
      dispose();
    }
  });

  it("keeps already-translated 2x pages intact with zero spinner on off while M is active, and translates in-flight/subsequent pages at 1x", async () => {
    const translateCalls: Array<Record<string, unknown>> = [];
    const mountedSpinners: Array<{ img: HTMLImageElement; text: string }> = [];
    let resolveInFlightP3!: (val: Record<string, unknown>) => void;
    let p3Calls = 0;
    let runtimeListener:
      | ((
          msg: unknown,
          sender: unknown,
          sendResponse: (resp: unknown) => void,
        ) => void)
      | undefined;

    const ctx = createMangaContext();
    ctx.config.manga.upscaleModel = "artcnn-c4f32";

    const sendMessage = vi.fn((msg: Record<string, unknown>) => {
      if (msg.type === "byok_translate_manga_image") {
        translateCalls.push(msg);
        const url = String(msg.imageUrl || "");
        const model = String(
          msg.upscaleModel ?? ctx.config.manga.upscaleModel ?? "off",
        );
        if (url.includes("p1.jpg")) {
          // Translated page with text
          return Promise.resolve({
            ok: true,
            dataUrl: `data:image/webp;base64,P1_${model}`,
            translatedCount: 2,
            upscaled: model !== "off",
          });
        }
        if (url.includes("p2.jpg")) {
          // Wordless page (upscaled at 2x when on, not upscaled at 1x when off)
          return Promise.resolve({
            ok: true,
            dataUrl: `data:image/webp;base64,P2_${model}`,
            translatedCount: 0,
            upscaled: model !== "off",
          });
        }
        if (url.includes("p3.jpg")) {
          p3Calls++;
          if (p3Calls === 1) {
            return new Promise<Record<string, unknown>>((resolve) => {
              resolveInFlightP3 = resolve;
            });
          }
          return Promise.resolve({
            ok: true,
            dataUrl: `data:image/webp;base64,P3_${model}`,
            translatedCount: 1,
            upscaled: model !== "off",
          });
        }
        if (url.includes("p4.jpg")) {
          return Promise.resolve({
            ok: true,
            dataUrl: `data:image/webp;base64,P4_${model}`,
            translatedCount: 1,
            upscaled: model !== "off",
          });
        }
      }
      return Promise.resolve({ ok: false });
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: vi.fn((fn) => {
            runtimeListener = fn;
          }),
          removeListener: vi.fn(),
        },
      },
    };

    const prevHelper = (
      window as Window & { BYOKMangaPageHelper?: unknown }
    ).BYOKMangaPageHelper;
    (
      window as Window & { BYOKMangaPageHelper?: unknown }
    ).BYOKMangaPageHelper = {
      mountFixedImageSpinner: vi.fn(
        (img: HTMLImageElement, spinnerEl: HTMLElement) => {
          document.body.append(spinnerEl);
          mountedSpinners.push({
            img,
            text: spinnerEl.querySelector("span")?.textContent ?? "",
          });
          return true;
        },
      ),
    };

    const wrap = document.createElement("div");
    const makeImg = (src: string, top: number) => {
      const img = document.createElement("img");
      img.src = src;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 800 });
      Object.defineProperty(img, "naturalHeight", { value: 1200 });
      mockRect(img, { left: 100, top, width: 800, height: 1200 });
      return img;
    };
    const img1 = makeImg("https://active-m-off.test/p1.jpg", 0);
    const img2 = makeImg("https://active-m-off.test/p2.jpg", 1220);
    const img3 = makeImg("https://active-m-off.test/p3.jpg", 2440);
    wrap.append(img1, img2, img3);
    document.body.append(wrap);

    const dispose = initManga(ctx);
    try {
      // 1. Start M at 2x: p1 (text) and p2 (wordless 2x) complete, p3 stays in-flight
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        expect(img1.src).toBe("data:image/webp;base64,P1_artcnn-c4f32");
        expect(img2.src).toBe("data:image/webp;base64,P2_artcnn-c4f32");
        expect(p3Calls).toBe(1);
      });

      mountedSpinners.length = 0;

      // 2. Click "off" while M is active (and p3 is still mid-flight!)
      const offDetail = { model: "off", modeLabel: "关", handled: false };
      const offEvent = new CustomEvent("byok:manga-upscale-select", {
        detail: offDetail,
        cancelable: true,
      });
      window.dispatchEvent(offEvent);
      expect(offEvent.defaultPrevented).toBe(true);
      expect(offDetail.handled).toBe(true);
      expect(
        document.querySelector<HTMLElement>('[data-byok="manga-toast"]')
          ?.textContent,
      ).toBe(t("floatBall.upscaleSwitched", { mode: "关" }));

      // activeUpscaleModel updates to "off" immediately
      let pageState: Record<string, unknown> | undefined;
      runtimeListener?.({ type: "byok_manga_get_state" }, {}, (resp) => {
        pageState = resp as Record<string, unknown>;
      });
      expect(pageState?.activeUpscaleModel).toBe("off");
      expect(
        (
          window as Window & {
            __byokMangaUpscaleState?: { activeModel?: string };
          }
        ).__byokMangaUpscaleState?.activeModel,
      ).toBe("off");

      // Also verify dispose.refresh() with config upscaleModel="off" does NOT retrigger already-translated pages
      ctx.config = {
        ...ctx.config,
        manga: { ...ctx.config.manga, upscaleModel: "off" },
      };
      dispose.refresh?.();

      // Flush microtasks and confirm 0 extra requests & 0 spinners for already-translated p1/p2
      await Promise.resolve();
      await Promise.resolve();
      expect(
        translateCalls.filter(
          (c) =>
            c.imageUrl === "https://active-m-off.test/p1.jpg" ||
            c.imageUrl === "https://active-m-off.test/p2.jpg",
        ),
      ).toHaveLength(2);
      expect(img1.src).toBe("data:image/webp;base64,P1_artcnn-c4f32");
      expect(img2.src).toBe("data:image/webp;base64,P2_artcnn-c4f32");
      expect(
        mountedSpinners.filter((s) => s.img === img1 || s.img === img2),
      ).toHaveLength(0);

      // 3. Settle stale 2x in-flight p3 -> must NOT apply stale 2x, re-queues at 1x ("off")
      resolveInFlightP3({
        ok: true,
        dataUrl: "data:image/webp;base64,P3_STALE_2X",
        translatedCount: 1,
        upscaled: true,
      });

      await vi.waitFor(() => {
        expect(p3Calls).toBe(2);
        expect(img3.src).toBe("data:image/webp;base64,P3_off");
      });

      // 4. Subsequent newly appended page p4 automatically translates at 1x ("off")
      const img4 = makeImg("https://active-m-off.test/p4.jpg", 3660);
      wrap.append(img4);
      await vi.waitFor(() => {
        expect(img4.src).toBe("data:image/webp;base64,P4_off");
      });
      // Already-translated p1/p2 still untouched with 0 extra translate calls
      expect(
        translateCalls.filter(
          (c) =>
            c.imageUrl === "https://active-m-off.test/p1.jpg" ||
            c.imageUrl === "https://active-m-off.test/p2.jpg",
        ),
      ).toHaveLength(2);
    } finally {
      dispose();
      if (prevHelper === undefined) {
        delete (window as Window & { BYOKMangaPageHelper?: unknown })
          .BYOKMangaPageHelper;
      } else {
        (window as Window & { BYOKMangaPageHelper?: unknown })
          .BYOKMangaPageHelper = prevHelper;
      }
    }
  });

  it("excludes settled sameLanguage pages from 2x tier-switch redraws and never falsely trips the same-language breaker", async () => {
    const translateCalls: Array<Record<string, unknown>> = [];
    let p1Calls = 0;
    let p2Calls = 0;
    let runtimeListener:
      | ((
          msg: unknown,
          sender: unknown,
          sendResponse: (resp: unknown) => void,
        ) => void)
      | undefined;

    const sendMessage = vi.fn(async (msg: Record<string, unknown>) => {
      if (msg.type === "byok_translate_manga_image") {
        translateCalls.push(msg);
        const url = String(msg.imageUrl || "");
        const model = String(msg.upscaleModel ?? "off");
        if (url.includes("credit-p1.jpg")) {
          p1Calls++;
          return {
            ok: true,
            sameLanguage: true,
          };
        }
        if (url.includes("cover-p2.jpg")) {
          p2Calls++;
          return {
            ok: true,
            dataUrl: `data:image/webp;base64,P2_${model}`,
            translatedCount: 0,
            upscaled: model !== "off",
          };
        }
      }
      return { ok: false };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: vi.fn((fn) => {
            runtimeListener = fn;
          }),
          removeListener: vi.fn(),
        },
      },
    };

    const wrap = document.createElement("div");
    const makeImg = (src: string, top: number) => {
      const img = document.createElement("img");
      img.src = src;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 800 });
      Object.defineProperty(img, "naturalHeight", { value: 1200 });
      mockRect(img, { left: 100, top, width: 800, height: 1200 });
      return img;
    };
    const img1 = makeImg("https://same-lang-redraw.test/credit-p1.jpg", 0);
    const img2 = makeImg("https://same-lang-redraw.test/cover-p2.jpg", 1220);
    wrap.append(img1, img2);
    document.body.append(wrap);

    const ctx = createMangaContext();
    ctx.config.manga.upscaleModel = "off";
    const dispose = initManga(ctx);
    try {
      // 1. Start M at 1x: p1 settles as sameLanguage (sameLangCount = 1, foreignTranslatedCount = 0),
      //    p2 settles as wordless (foreignTranslatedCount still 0).
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        expect(p1Calls).toBe(1);
        expect(p2Calls).toBe(1);
      });

      let stateBefore: Record<string, unknown> | undefined;
      runtimeListener?.({ type: "byok_manga_get_state" }, {}, (resp) => {
        stateBefore = resp as Record<string, unknown>;
      });
      expect(stateBefore).toMatchObject({
        chapterActive: true,
        chapterDone: 2,
        chapterTotal: 2,
      });

      // 2. Switch to active 2x tier (waifu2x-upconv7) -> must NOT redraw credit-p1 or trip same-language breaker
      window.dispatchEvent(
        new CustomEvent("byok:manga-upscale-select", {
          detail: { model: "waifu2x-upconv7", modeLabel: "去噪" },
          cancelable: true,
        }),
      );

      await vi.waitFor(() => {
        expect(p2Calls).toBe(2);
        expect(img2.src).toBe("data:image/webp;base64,P2_waifu2x-upconv7");
      });

      // credit-p1 was excluded from toRedraw (still 1 call total)
      expect(p1Calls).toBe(1);
      expect(
        translateCalls.filter((c) =>
          String(c.imageUrl).includes("credit-p1.jpg"),
        ),
      ).toHaveLength(1);

      // Chapter stays active, settled at 2/2, with no same-language breaker toast
      let stateAfter: Record<string, unknown> | undefined;
      runtimeListener?.({ type: "byok_manga_get_state" }, {}, (resp) => {
        stateAfter = resp as Record<string, unknown>;
      });
      expect(stateAfter).toMatchObject({
        chapterActive: true,
        chapterDone: 2,
        chapterTotal: 2,
        activeUpscaleModel: "waifu2x-upconv7",
      });
      expect(
        document.querySelector<HTMLElement>('[data-byok="manga-toast"]')
          ?.textContent,
      ).toBe(t("floatBall.upscaleSwitched", { mode: "去噪" }));
    } finally {
      dispose();
    }
  });

  it("never mounts standalone M button when floatBall.enabled is false, supports Plan A + all Popup controls, and attaches when floatBall re-enables", async () => {
    let runtimeListener:
      | ((
          msg: unknown,
          sender?: unknown,
          sendResponse?: (resp?: unknown) => void,
        ) => void)
      | undefined;
    const sentMessages: Array<Record<string, unknown>> = [];
    const sendMessage = vi.fn(async (msg: Record<string, unknown>) => {
      sentMessages.push(msg);
      if (msg.type === "byok_upscale_manga_image") {
        const idx = String(msg.imageUrl).includes("p2") ? 2 : 1;
        return {
          ok: true,
          upscaled: true,
          scale: 2,
          effectiveModel: msg.upscaleModel,
          backend: "webgpu",
          dataUrl: `data:image/webp;base64,POPUP_UP_${idx}`,
        };
      }
      if (msg.type === "byok_translate_manga_image") {
        const idx = String(msg.imageUrl).includes("p2") ? 2 : 1;
        return {
          ok: true,
          dataUrl: `data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=`,
          translatedCount: idx,
          upscaled: true,
        };
      }
      if (msg.type === "setConfig") {
        return { ok: true };
      }
      return { ok: false };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: (
            fn: (
              msg: unknown,
              sender?: unknown,
              sendResponse?: (resp?: unknown) => void,
            ) => void,
          ) => {
            runtimeListener = fn;
          },
          removeListener: () => {
            runtimeListener = undefined;
          },
        },
      },
    };

    const wrap = document.createElement("div");
    const makeImg = (src: string, top: number) => {
      const img = document.createElement("img");
      img.src = src;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 800 });
      Object.defineProperty(img, "naturalHeight", { value: 1200 });
      mockRect(img, { left: 100, top, width: 800, height: 1200 });
      return img;
    };
    const img1 = makeImg("https://popup-ctrl.test/ch1/p1.jpg", 0);
    const img2 = makeImg("https://popup-ctrl.test/ch1/p2.jpg", 1220);
    wrap.append(img1, img2);
    document.body.append(wrap);

    const emittedUpscaleStates: Array<{
      activeModel: string;
      standaloneActive: boolean;
      done: number;
      total: number;
      busy: boolean;
    }> = [];
    const onUpscaleState = (e: Event) => {
      emittedUpscaleStates.push(
        (
          e as CustomEvent<{
            activeModel: string;
            standaloneActive: boolean;
            done: number;
            total: number;
            busy: boolean;
          }>
        ).detail,
      );
    };
    window.addEventListener("byok:manga-upscale-state", onUpscaleState);

    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:https://localhost/mock-zip");
    URL.revokeObjectURL = vi.fn();

    const ctx = createMangaContext();
    ctx.config.floatBall.enabled = false;
    ctx.config.manga.upscaleModel = "waifu2x-upconv7";
    const dispose = initManga(ctx);
    try {
      expect(runtimeListener).toBeTypeOf("function");
      // Must NOT inject any rogue standalone floating M button when floatBall.enabled === false
      expect(document.querySelector('[data-byok="manga-button"]')).toBeNull();

      // Plan A: fresh chapter with saved waifu2x preset still reports activeUpscaleModel === "off"
      let stateResp: Record<string, unknown> | undefined;
      runtimeListener!(
        { type: "byok_manga_get_state" },
        undefined,
        (resp) => {
          stateResp = resp as Record<string, unknown>;
        },
      );
      expect(stateResp).toMatchObject({
        isMangaPage: true,
        chapterActive: false,
        chapterDone: 0,
        chapterTotal: 0,
        exportCount: 0,
        activeUpscaleModel: "off",
        standaloneUpscaleActive: false,
        upscaleDone: 0,
        upscaleTotal: 0,
        upscaleBusy: false,
      });

      // Popup starts standalone 2x upscale -> emits progress events and still mounts no rogue M button
      let setUpscaleResp: Record<string, unknown> | undefined;
      runtimeListener!(
        { type: "byok_manga_set_upscale", model: "waifu2x-upconv7" },
        undefined,
        (resp) => {
          setUpscaleResp = resp as Record<string, unknown>;
        },
      );
      expect(setUpscaleResp?.ok).toBe(true);
      expect(setUpscaleResp?.started).toBe(true);
      expect(document.querySelector('[data-byok="manga-button"]')).toBeNull();

      await vi.waitFor(() => {
        expect(img1.src).toBe("data:image/webp;base64,POPUP_UP_1");
        expect(img2.src).toBe("data:image/webp;base64,POPUP_UP_2");
      });

      // Verify progress events progressed to done=2, total=2, busy=false
      expect(
        emittedUpscaleStates.some(
          (s) =>
            s.activeModel === "waifu2x-upconv7" &&
            s.standaloneActive &&
            s.total === 2 &&
            s.done === 0 &&
            s.busy,
        ),
      ).toBe(true);
      expect(emittedUpscaleStates[emittedUpscaleStates.length - 1]).toEqual({
        activeModel: "waifu2x-upconv7",
        standaloneActive: true,
        done: 2,
        succeeded: 2,
        total: 2,
        busy: false,
      });

      runtimeListener!(
        { type: "byok_manga_get_state" },
        undefined,
        (resp) => {
          stateResp = resp as Record<string, unknown>;
        },
      );
      expect(stateResp).toMatchObject({
        activeUpscaleModel: "waifu2x-upconv7",
        standaloneUpscaleActive: true,
        upscaleDone: 2,
        upscaleSucceeded: 2,
        upscaleTotal: 2,
        upscaleBusy: false,
      });

      // Popup toggles chapter translation ON -> still no rogue M button, hands off cleanly
      let toggleResp: Record<string, unknown> | undefined;
      runtimeListener!(
        { type: "byok_manga_toggle_chapter" },
        undefined,
        (resp) => {
          toggleResp = resp as Record<string, unknown>;
        },
      );
      expect(toggleResp?.ok).toBe(true);
      expect(
        (toggleResp?.state as Record<string, unknown> | undefined)
          ?.chapterActive,
      ).toBe(true);
      expect(document.querySelector('[data-byok="manga-button"]')).toBeNull();

      await vi.waitFor(() => {
        let latest: Record<string, unknown> | undefined;
        runtimeListener!(
          { type: "byok_manga_get_state" },
          undefined,
          (resp) => {
            latest = resp as Record<string, unknown>;
          },
        );
        expect(latest?.exportCount).toBe(2);
      });

      // Popup triggers ZIP export cleanly
      let exportResp: Record<string, unknown> | undefined;
      runtimeListener!(
        { type: "byok_manga_export", format: "zip" },
        undefined,
        (resp) => {
          exportResp = resp as Record<string, unknown>;
        },
      );
      expect(exportResp).toEqual({ ok: true });
      await vi.waitFor(() => {
        expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
      });

      // Re-enabling floatBall + dispatching FLOAT_DOCK_READY_EVENT attaches M slot cleanly
      ctx.config.floatBall.enabled = true;
      const mountMangaSlot = vi.fn(() => ({
        button: document.createElement("button"),
        setState: vi.fn(),
        unmount: vi.fn(),
      }));
      const mockDock = {
        mountMangaSlot,
        mountMangaButton: mountMangaSlot,
      };
      window.dispatchEvent(
        new CustomEvent("byok:float-dock-ready", { detail: mockDock }),
      );
      expect(mountMangaSlot).toHaveBeenCalledTimes(1);
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      window.removeEventListener("byok:manga-upscale-state", onUpscaleState);
      dispose();
    }
  });

  it("removes standalone M button on dispose.refresh() when floatBall.enabled turns false and uses non-Alt toast on coarse pointers", () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    const sendMessage = vi.fn(async () => ({
      ok: true,
      upscaled: true,
      dataUrl: "data:image/webp;base64,MOBILE_UP",
    }));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const img = document.createElement("img");
    img.src = "https://mobile-up.test/p1.jpg";
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 800 });
    Object.defineProperty(img, "naturalHeight", { value: 1200 });
    mockRect(img, { left: 0, top: 0, width: 390, height: 600 });
    document.body.append(img);

    const ctx = createMangaContext();
    const dispose = initManga(ctx);
    try {
      expect(
        document.querySelector('[data-byok="manga-button"]'),
      ).not.toBeNull();

      window.dispatchEvent(
        new CustomEvent("byok:manga-upscale-select", {
          detail: { model: "artcnn-c4f32", modeLabel: "轻量" },
          cancelable: true,
        }),
      );
      expect(
        document.querySelector<HTMLElement>('[data-byok="manga-toast"]')
          ?.textContent,
      ).toBe("已开启本话 2× 超分（轻量，0 API 消耗）");

      // Turning floatBall.enabled false and refreshing removes standalone M button
      ctx.config = {
        ...ctx.config,
        floatBall: { enabled: false, position: "right" },
      };
      dispose.refresh?.();
      expect(document.querySelector('[data-byok="manga-button"]')).toBeNull();
    } finally {
      window.matchMedia = origMatchMedia;
      dispose();
    }
  });

  it("settles done===total and busy===false cleanly on mid-flight tier switch when tracked or untracked images disconnect before old run resolves", async () => {
    const pendingResolvers = new Map<string, (val: Record<string, unknown>) => void>();
    const sendMessage = vi.fn((msg: Record<string, unknown>) => {
      if (msg.type === "byok_upscale_manga_image") {
        const key = `${String(msg.upscaleModel)}:${String(msg.imageUrl)}`;
        if (String(msg.upscaleModel) === "artcnn-c4f32") {
          return new Promise<Record<string, unknown>>((resolve) => {
            pendingResolvers.set(key, resolve);
          });
        }
        return Promise.resolve({
          ok: true,
          upscaled: true,
          scale: 2,
          effectiveModel: msg.upscaleModel,
          backend: "webgpu",
          dataUrl: `data:image/webp;base64,NEW_${key}`,
        });
      }
      return Promise.resolve({ ok: false });
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const wrap = document.createElement("div");
    const makeImg = (src: string, top: number) => {
      const img = document.createElement("img");
      img.src = src;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 800 });
      Object.defineProperty(img, "naturalHeight", { value: 1200 });
      mockRect(img, { left: 100, top, width: 800, height: 1200 });
      return img;
    };
    // img1: tracked in run 2, disconnects AFTER switching to run 2 while run 1 is still in-flight
    // img2: disconnects BEFORE switching to run 2 (untracked in run 2), resolves AFTER run 2 finishes
    const img1 = makeImg("https://midflight-disconnect.test/p1.jpg", 0);
    const img2 = makeImg("https://midflight-disconnect.test/p2.jpg", 1220);
    wrap.append(img1, img2);
    document.body.append(wrap);

    const states: Array<{
      activeModel: string;
      standaloneActive: boolean;
      done: number;
      total: number;
      busy: boolean;
    }> = [];
    const onState = (e: Event) => {
      states.push(
        (
          e as CustomEvent<{
            activeModel: string;
            standaloneActive: boolean;
            done: number;
            total: number;
            busy: boolean;
          }>
        ).detail,
      );
    };
    window.addEventListener("byok:manga-upscale-state", onState);

    const dispose = initManga(createMangaContext());
    try {
      // 1. Start run 1 (artcnn-c4f32) -> both img1 and img2 stay in-flight
      window.dispatchEvent(
        new CustomEvent("byok:manga-upscale-select", {
          detail: { model: "artcnn-c4f32", modeLabel: "轻量" },
          cancelable: true,
        }),
      );
      await vi.waitFor(() => {
        expect(pendingResolvers.size).toBe(2);
      });

      // 2. Disconnect img2 BEFORE switching to run 2 -> run 2 only discovers/tracks img1 (total=1)
      img2.remove();
      window.dispatchEvent(
        new CustomEvent("byok:manga-upscale-select", {
          detail: { model: "waifu2x-upconv7", modeLabel: "去噪" },
          cancelable: true,
        }),
      );

      // 3. Disconnect tracked img1 BEFORE run 1 resolves -> cannot re-queue on run 2, must settle done=1/1
      img1.remove();
      pendingResolvers.get("artcnn-c4f32:https://midflight-disconnect.test/p1.jpg")!({
        ok: true,
        upscaled: true,
        dataUrl: "data:image/webp;base64,STALE_1",
      });
      await vi.waitFor(() => {
        const last = states[states.length - 1];
        expect(last?.done).toBe(1);
        expect(last?.total).toBe(1);
        // img2 stale job is still in flight -> busy stays true until img2 finishes
        expect(last?.busy).toBe(true);
      });

      // 4. Resolve stale untracked img2 -> must NOT inflate done (>1), and must drop busy to false!
      pendingResolvers.get("artcnn-c4f32:https://midflight-disconnect.test/p2.jpg")!({
        ok: true,
        upscaled: true,
        dataUrl: "data:image/webp;base64,STALE_2",
      });
      await vi.waitFor(() => {
        const last = states[states.length - 1];
        expect(last).toEqual({
          activeModel: "waifu2x-upconv7",
          standaloneActive: true,
          done: 1,
          succeeded: 0,
          total: 1,
          busy: false,
        });
      });
    } finally {
      window.removeEventListener("byok:manga-upscale-state", onState);
      dispose();
    }
  });

  it("re-attaches manga slot and re-emits upscale state when float-ball remounts and disconnects the previous docked button", () => {
    const host1 = document.createElement("div");
    const btn1 = document.createElement("button");
    host1.append(btn1);
    document.body.append(host1);
    const mountSlot1 = vi.fn(() => ({
      button: btn1,
      setState: vi.fn(),
      unmount: vi.fn(),
    }));
    const dock1 = { mountMangaSlot: mountSlot1, mountMangaButton: mountSlot1 };
    (window as Window & { __byokEdgeDock?: unknown }).__byokEdgeDock = dock1;

    const states: Array<{ activeModel: string; standaloneActive: boolean }> = [];
    const onState = (e: Event) => {
      states.push(
        (e as CustomEvent<{ activeModel: string; standaloneActive: boolean }>)
          .detail,
      );
    };
    window.addEventListener("byok:manga-upscale-state", onState);

    const dispose = initManga(createMangaContext());
    try {
      expect(mountSlot1).toHaveBeenCalledTimes(1);

      // Simulate float-ball remount (e.g., position right -> left): old host removed, new dock ready
      host1.remove();
      expect(btn1.isConnected).toBe(false);

      const host2 = document.createElement("div");
      const btn2 = document.createElement("button");
      host2.append(btn2);
      document.body.append(host2);
      const mountSlot2 = vi.fn(() => ({
        button: btn2,
        setState: vi.fn(),
        unmount: vi.fn(),
      }));
      const dock2 = { mountMangaSlot: mountSlot2, mountMangaButton: mountSlot2 };
      (window as Window & { __byokEdgeDock?: unknown }).__byokEdgeDock = dock2;

      const prevEmitCount = states.length;
      window.dispatchEvent(
        new CustomEvent("byok:float-dock-ready", { detail: dock2 }),
      );

      expect(mountSlot2).toHaveBeenCalledTimes(1);
      expect(states.length).toBeGreaterThan(prevEmitCount);
      expect(states[states.length - 1]).toMatchObject({
        activeModel: "off",
        standaloneActive: false,
      });
    } finally {
      window.removeEventListener("byok:manga-upscale-state", onState);
      dispose();
    }
  });

  it.each(["error-response", "rejected"] as const)(
    "recovers a skipped remounted chapter image when the in-flight original fails (%s)",
    async (failureMode) => {
      const url = `https://remount-fail.test/${failureMode}-p1.jpg`;
      const makeImage = () => {
        const img = document.createElement("img");
        img.src = url;
        Object.defineProperties(img, {
          complete: { value: true },
          naturalWidth: { value: 900 },
          naturalHeight: { value: 1300 },
        });
        mockRect(img, { left: 100, top: 20, width: 900, height: 1300 });
        return img;
      };

      const img1 = makeImage();
      document.body.append(img1);

      const pendingCalls: Array<{
        resolve: (value: unknown) => void;
        reject: (err: Error) => void;
      }> = [];
      const sendMessage = vi.fn(
        () =>
          new Promise((resolve, reject) => {
            pendingCalls.push({ resolve, reject });
          }),
      );
      const addListener = vi.fn();
      (globalThis as unknown as { chrome: unknown }).chrome = {
        runtime: {
          sendMessage,
          onMessage: { addListener, removeListener: vi.fn() },
        },
      };

      const getState = () => {
        const receive = vi.fn();
        addListener.mock.calls.at(-1)![0](
          { type: "byok_manga_get_state" },
          {},
          receive,
        );
        return receive.mock.calls[0]![0];
      };

      const dispose = initManga(createMangaContext());
      try {
        window.dispatchEvent(new CustomEvent("byok:translate-manga"));
        await vi.waitFor(() => expect(pendingCalls).toHaveLength(1));

        // Unmount img1 and mount replacement img2 with the same URL while request #1 is in flight.
        const img2 = makeImage();
        img1.replaceWith(img2);

        // Wait past the 350ms chapter rescan debounce so enqueueChapterImages runs and skips img2.
        await new Promise((resolve) => setTimeout(resolve, 420));
        expect(sendMessage).toHaveBeenCalledTimes(1);

        // Fail request #1 -> img2 must be recovered and enqueued automatically.
        if (failureMode === "error-response") {
          pendingCalls[0]!.resolve({ ok: false, error: "transient upstream error" });
        } else {
          pendingCalls[0]!.reject(new Error("network interrupted"));
        }

        await vi.waitFor(() => expect(pendingCalls).toHaveLength(2));
        expect(sendMessage).toHaveBeenCalledTimes(2);

        pendingCalls[1]!.resolve({
          ok: true,
          dataUrl: "data:image/webp;base64,RECOVERED_IMG2",
          translatedCount: 1,
        });

        await vi.waitFor(() => {
          expect(img2.dataset.byokTranslated).toBe("1");
          expect(img2.src).toBe("data:image/webp;base64,RECOVERED_IMG2");
        });
        expect(getState()).toMatchObject({
          chapterActive: true,
          chapterDone: 1,
          chapterTotal: 1,
        });
      } finally {
        dispose();
      }
    },
  );

  it("does not retry infinitely when a still-connected chapter image fails", async () => {
    const url = "https://connected-fail.test/p1.jpg";
    const img = document.createElement("img");
    img.src = url;
    Object.defineProperties(img, {
      complete: { value: true },
      naturalWidth: { value: 900 },
      naturalHeight: { value: 1300 },
    });
    mockRect(img, { left: 100, top: 20, width: 900, height: 1300 });
    document.body.append(img);

    const sendMessage = vi.fn(async () => ({
      ok: false,
      error: "vision request failed",
    }));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const dispose = initManga(createMangaContext());
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));

      await new Promise((resolve) => setTimeout(resolve, 450));
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(img.src).toBe(url);
      expect(img.dataset.byokTranslated).toBeUndefined();
    } finally {
      dispose();
    }
  });

  it("invalidates module-level pageUrlCache on initManga remount when only manga.upscaleModel changes while preserving sameLanguageUrls", async () => {
    const foreignUrl = "https://remount-upscale-cache.test/p1-foreign.jpg";
    const sameLangUrl = "https://remount-upscale-cache.test/p2-same.jpg";

    const foreignCalls: string[] = [];
    const sameLangCalls: string[] = [];
    let currentTier = "off";

    const sendMessage = vi.fn(async (msg: { imageUrl?: string }) => {
      if (msg.imageUrl === sameLangUrl) {
        sameLangCalls.push(currentTier);
        return { ok: true, sameLanguage: true, translatedCount: 0 };
      }
      foreignCalls.push(currentTier);
      return {
        ok: true,
        dataUrl: `data:image/webp;base64,TIER_${currentTier}_${foreignCalls.length}`,
        translatedCount: 2,
      };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const makeImg = (src: string, top: number) => {
      const img = document.createElement("img");
      img.src = src;
      Object.defineProperties(img, {
        complete: { value: true },
        naturalWidth: { value: 800 },
        naturalHeight: { value: 1200 },
      });
      mockRect(img, { left: 100, top, width: 800, height: 1200 });
      return img;
    };

    const imgForeign = makeImg(foreignUrl, 0);
    const imgSameLang = makeImg(sameLangUrl, 1250);
    document.body.append(imgForeign, imgSameLang);

    // Mount #1 with upscaleModel = "off"
    const ctx1 = createMangaContext();
    ctx1.config.manga.upscaleModel = "off";
    const dispose1 = initManga(ctx1);
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        expect(imgForeign.src).toBe("data:image/webp;base64,TIER_off_1");
        expect(sameLangCalls).toHaveLength(1);
      });
      expect(foreignCalls).toEqual(["off"]);

      // Toggle off and dispose instance #1 (simulating feature remount on config change)
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      expect(imgForeign.src).toBe(foreignUrl);
    } finally {
      dispose1();
    }

    // Mount #2 changing ONLY manga.upscaleModel (all mangaRenderKey fields identical)
    currentTier = "artcnn-c4f32";
    const ctx2 = createMangaContext();
    ctx2.config.manga.upscaleModel = "artcnn-c4f32";
    const dispose2 = initManga(ctx2);
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => {
        expect(imgForeign.src).toBe(
          "data:image/webp;base64,TIER_artcnn-c4f32_2",
        );
      });
      // Foreign page must bypass stale "off" pageUrlCache and request fresh render
      expect(foreignCalls).toEqual(["off", "artcnn-c4f32"]);
      // Same-language URL cache must remain intact across upscale-only change
      expect(sameLangCalls).toEqual(["off"]);
    } finally {
      dispose2();
    }
  });

  it("does not re-stamp stale Comic Looms exports on dispose after switching upscaleModel", async () => {
    let runtimeListener: ((msg: unknown, sender?: unknown, sendResponse?: (res: unknown) => void) => void) | undefined;
    let currentTier = "off";
    const calls: string[] = [];
    const sendMessage = vi.fn(async (msg: { type?: string; imageUrl?: string }) => {
      if (msg.type === "byok_translate_manga_image") {
        calls.push(`${currentTier}:${msg.imageUrl ?? ""}`);
        return {
          ok: true,
          dataUrl: `data:image/webp;base64,CL_TIER_${currentTier}_${calls.length}`,
          translatedCount: 1,
        };
      }
      return { ok: true };
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: (fn: typeof runtimeListener) => {
            runtimeListener = fn;
          },
          removeListener: () => {
            runtimeListener = undefined;
          },
        },
      },
    };

    const clHost = document.createElement("div");
    clHost.id = "ehvp-base";
    const clShadow = clHost.attachShadow({ mode: "open" });
    const clRoot = document.createElement("div");
    clRoot.className = "ehvp-root";
    const bigFrame = document.createElement("div");
    bigFrame.id = "big-img-frame";
    const container = document.createElement("div");
    container.className = "bifm-container";

    const makeClImg = (src: string) => {
      const img = document.createElement("img");
      img.setAttribute("d-index", "0");
      img.src = src;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 900 });
      Object.defineProperty(img, "naturalHeight", { value: 1300 });
      mockRect(img, { left: 100, top: 20, width: 900, height: 1300 });
      return img;
    };

    const img0 = makeClImg("https://cl-upscale-invalidate.test/page-0.jpg");
    container.append(img0);
    bigFrame.append(container);
    clRoot.append(bigFrame);
    clShadow.append(clRoot);
    document.body.append(clHost);

    // 1. Translate cl:0 under upscaleModel = "off"
    const ctx1 = createMangaContext();
    ctx1.config.manga.upscaleModel = "off";
    const dispose1 = initManga(ctx1);
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() =>
        expect(img0.src).toBe("data:image/webp;base64,CL_TIER_off_1"),
      );
      expect(calls).toHaveLength(1);

      // 2. Virtual scroll unmounts img0, then user switches upscaleModel to "artcnn-c4f32"
      // while sessionTranslatedExports still holds stale cl:0 (cacheGen = 1).
      img0.remove();
      currentTier = "artcnn-c4f32";
      runtimeListener?.(
        { type: "byok_manga_set_upscale", model: "artcnn-c4f32" },
        {},
        vi.fn(),
      );
    } finally {
      // 3. Storage update triggers dispose + remount
      dispose1();
    }

    // 4. Remount initManga with upscaleModel = "artcnn-c4f32" (chapter auto-follow stays active)
    const ctx2 = createMangaContext();
    ctx2.config.manga.upscaleModel = "artcnn-c4f32";
    const dispose2 = initManga(ctx2);
    try {
      // Stale "off" Comic Looms export must NOT have been re-stamped and restored as current-gen cache
      const img0Remount = makeClImg(
        "https://cl-upscale-invalidate.test/page-0-remount.jpg",
      );
      container.append(img0Remount);

      await vi.waitFor(() => {
        expect(img0Remount.src).toBe(
          "data:image/webp;base64,CL_TIER_artcnn-c4f32_2",
        );
      });
      expect(calls).toEqual([
        "off:https://cl-upscale-invalidate.test/page-0.jpg",
        "artcnn-c4f32:https://cl-upscale-invalidate.test/page-0-remount.jpg",
      ]);
    } finally {
      dispose2();
    }
  });

  it("prioritizes viewport and upcoming pages over scrolled-past pages when starting from mid-chapter while preserving reading pageOrder", async () => {
    const dispatched: Array<{ url: string; pageOrder: number }> = [];
    const resolvers = new Map<string, () => void>();

    const sendMessage = vi.fn((msg: Record<string, unknown>) => {
      if (msg.type === "byok_translate_manga_image") {
        const url = String(msg.imageUrl || "");
        const pageOrder = Number(msg.pageOrder ?? -1);
        dispatched.push({ url, pageOrder });
        return new Promise((resolve) => {
          resolvers.set(url, () =>
            resolve({
              ok: true,
              dataUrl: `data:image/webp;base64,MID_${pageOrder}`,
              translatedCount: 2,
            }),
          );
        });
      }
      return Promise.resolve({ ok: false });
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const wrap = document.createElement("div");
    const tops = [-4200, -3200, -2200, -1200, 100, 950, 3500, 4600];
    const imgs: HTMLImageElement[] = [];
    for (let i = 0; i < tops.length; i++) {
      const img = document.createElement("img");
      img.src = `https://mid-chapter.test/ch1/p${i + 1}.webp`;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 800 });
      Object.defineProperty(img, "naturalHeight", { value: 800 });
      mockRect(img, { left: 100, top: tops[i]!, width: 800, height: 800 });
      wrap.append(img);
      imgs.push(img);
    }
    document.body.append(wrap);

    const ctx = createMangaContext();
    ctx.config.manga.concurrency = 2;
    const dispose = initManga(ctx);
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));

      // First 2 concurrency slots must go to p5 (in viewport) and p6 (within 2 screens below),
      // NEVER stolen by scrolled-past p1..p4 above the viewport.
      await vi.waitFor(() => expect(dispatched).toHaveLength(2));
      expect(dispatched).toEqual([
        { url: "https://mid-chapter.test/ch1/p5.webp", pageOrder: 4 },
        { url: "https://mid-chapter.test/ch1/p6.webp", pageOrder: 5 },
      ]);

      // Release p5 & p6 -> next 2 slots must go to upcoming p7 & p8 (further below) before scrolled-past p1..p4
      resolvers.get("https://mid-chapter.test/ch1/p5.webp")!();
      resolvers.get("https://mid-chapter.test/ch1/p6.webp")!();
      await vi.waitFor(() => expect(dispatched).toHaveLength(4));
      expect(dispatched.slice(2, 4)).toEqual([
        { url: "https://mid-chapter.test/ch1/p7.webp", pageOrder: 6 },
        { url: "https://mid-chapter.test/ch1/p8.webp", pageOrder: 7 },
      ]);

      // Release p7 & p8 -> scrolled-past p1..p4 run last in reading order
      resolvers.get("https://mid-chapter.test/ch1/p7.webp")!();
      resolvers.get("https://mid-chapter.test/ch1/p8.webp")!();
      await vi.waitFor(() => expect(dispatched).toHaveLength(6));
      expect(dispatched.slice(4, 6)).toEqual([
        { url: "https://mid-chapter.test/ch1/p1.webp", pageOrder: 0 },
        { url: "https://mid-chapter.test/ch1/p2.webp", pageOrder: 1 },
      ]);

      resolvers.get("https://mid-chapter.test/ch1/p1.webp")!();
      resolvers.get("https://mid-chapter.test/ch1/p2.webp")!();
      await vi.waitFor(() => expect(dispatched).toHaveLength(8));
      resolvers.get("https://mid-chapter.test/ch1/p3.webp")!();
      resolvers.get("https://mid-chapter.test/ch1/p4.webp")!();
      await vi.waitFor(() =>
        expect(imgs.every((im) => im.dataset.byokTranslated === "1")).toBe(true),
      );
    } finally {
      dispose();
    }
  });

  it("mounts spinner immediately on queued viewport-visible cross-chapter pages and when queued pages scroll into view", async () => {
    const origHref = window.location.href;
    const resolvers = new Map<string, () => void>();
    const mountedSpinnerImgs: HTMLImageElement[] = [];

    const sendMessage = vi.fn((msg: Record<string, unknown>) => {
      if (msg.type === "byok_translate_manga_image") {
        const url = String(msg.imageUrl || "");
        return new Promise((resolve) => {
          resolvers.set(url, () =>
            resolve({
              ok: true,
              dataUrl: `data:image/webp;base64,CROSS_${url.slice(-6)}`,
              translatedCount: 2,
            }),
          );
        });
      }
      return Promise.resolve({ ok: false });
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };

    const helper = (
      window as Window & {
        BYOKMangaPageHelper?: {
          mountFixedImageSpinner: (img: HTMLImageElement, el: HTMLElement) => boolean;
        };
      }
    ).BYOKMangaPageHelper!;
    const origMountSpinner = helper.mountFixedImageSpinner;
    helper.mountFixedImageSpinner = vi.fn(
      (img: HTMLImageElement, spinnerEl: HTMLElement) => {
        mountedSpinnerImgs.push(img);
        return origMountSpinner(img, spinnerEl);
      },
    );

    try {
      window.history.replaceState({}, "", "/manga/9001/chapter/17");
      const outer = document.createElement("div");
      const ch17 = document.createElement("div");
      const makePage = (src: string, top: number) => {
        const img = document.createElement("img");
        img.src = src;
        Object.defineProperty(img, "complete", { value: true });
        Object.defineProperty(img, "naturalWidth", { value: 800 });
        Object.defineProperty(img, "naturalHeight", { value: 1000 });
        mockRect(img, { left: 100, top, width: 800, height: 1000 });
        return img;
      };
      const ch17p1 = makePage("https://suwayomi.test/api/v1/manga/9001/chapter/17/page/1", -1200);
      const ch17p2 = makePage("https://suwayomi.test/api/v1/manga/9001/chapter/17/page/2", -100);
      ch17.append(ch17p1, ch17p2);
      outer.append(ch17);
      document.body.append(outer);

      const ctx = createMangaContext();
      ctx.config.manga.concurrency = 2;
      const dispose = initManga(ctx);
      try {
        // Fill both concurrency slots with ch17p1 and ch17p2
        window.dispatchEvent(new CustomEvent("byok:translate-manga"));
        await vi.waitFor(() => expect(resolvers.size).toBe(2));

        // User scrolls into Chapter 18 while both slots are still occupied by Chapter 17
        window.history.replaceState({}, "", "/manga/9001/chapter/18");
        const ch18 = document.createElement("div");
        const ch18p1 = makePage("https://suwayomi.test/api/v1/manga/9001/chapter/18/page/1", 100);
        const ch18p2 = makePage("https://suwayomi.test/api/v1/manga/9001/chapter/18/page/2", 2200);
        ch18.append(ch18p1, ch18p2);
        outer.append(ch18);
        window.dispatchEvent(new CustomEvent("imt:spa-url-changed"));

        // Viewport-visible ch18p1 must mount spinner immediately even though both slots are still busy!
        await vi.waitFor(
          () => {
            expect(mountedSpinnerImgs).toContain(ch18p1);
          },
          { timeout: 600 },
        );
        expect(resolvers.size).toBe(2);
        expect(mountedSpinnerImgs).not.toContain(ch18p2);

        // Now user scrolls ch18p2 into viewport while slots are still busy -> spinner mounts via scroll handler
        mockRect(ch18p2, { left: 100, top: 80, width: 800, height: 1000 });
        window.dispatchEvent(new Event("scroll"));
        await vi.waitFor(
          () => {
            expect(mountedSpinnerImgs).toContain(ch18p2);
          },
          { timeout: 600 },
        );

        // Resolve all 4 pages -> every spinner unmounts cleanly
        resolvers.get(ch17p1.src)!();
        resolvers.get(ch17p2.src)!();
        await vi.waitFor(() => expect(resolvers.size).toBe(4));
        resolvers.get(ch18p1.src)!();
        resolvers.get(ch18p2.src)!();
        await vi.waitFor(() =>
          expect(document.querySelectorAll('[data-byok-spinner="1"]')).toHaveLength(0),
        );
      } finally {
        dispose();
      }
    } finally {
      helper.mountFixedImageSpinner = origMountSpinner;
      window.history.replaceState({}, "", origHref);
    }
  });

  it("scopes float-ball progress badge and chapter state to the currently viewed chapter across multi-chapter waterfalls and SPA transitions", async () => {
    const origHref = window.location.href;
    const resolvers = new Map<string, () => void>();
    let runtimeListener:
      | ((
          msg: unknown,
          sender: unknown,
          sendResponse?: (resp?: unknown) => void,
        ) => void)
      | undefined;

    const sendMessage = vi.fn((msg: Record<string, unknown>) => {
      if (msg.type === "byok_translate_manga_image") {
        const url = String(msg.imageUrl || "");
        return new Promise((resolve) => {
          resolvers.set(url, () =>
            resolve({
              ok: true,
              dataUrl: `data:image/webp;base64,CH_${url.slice(-8)}`,
              translatedCount: 2,
            }),
          );
        });
      }
      return Promise.resolve({ ok: false });
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: vi.fn((fn) => {
            runtimeListener = fn;
          }),
          removeListener: vi.fn(),
        },
      },
    };

    const getState = () => {
      let out: Record<string, unknown> = {};
      runtimeListener?.({ type: "byok_manga_get_state" }, {}, (resp) => {
        out = (resp as Record<string, unknown>) || {};
      });
      return out;
    };

    const slotStates: Array<{ badge?: string; busy?: boolean; active?: boolean }> = [];
    const mockDock = {
      mountMangaSlot: vi.fn(
        (opts: { initialState: { badge?: string; busy?: boolean; active?: boolean } }) => {
          slotStates.push(opts.initialState);
          const button = document.createElement("button");
          document.body.append(button);
          return {
            button,
            setState: (s: { badge?: string; busy?: boolean; active?: boolean }) => {
              slotStates.push(s);
            },
            unmount: () => button.remove(),
          };
        },
      ),
    };
    const prevDock = (window as Window & { __byokEdgeDock?: unknown }).__byokEdgeDock;
    (window as Window & { __byokEdgeDock?: unknown }).__byokEdgeDock = mockDock;

    const makePage = (src: string, top: number) => {
      const img = document.createElement("img");
      img.src = src;
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 800 });
      Object.defineProperty(img, "naturalHeight", { value: 900 });
      mockRect(img, { left: 100, top, width: 800, height: 900 });
      return img;
    };

    try {
      // Part 1: Suwayomi seamless waterfall with ch17 (5 pages above viewport) + ch18 (3 pages in viewport)
      window.history.replaceState({}, "", "/manga/2008/chapter/18");
      const outer = document.createElement("div");
      const ch17Box = document.createElement("div");
      const ch17Imgs: HTMLImageElement[] = [];
      for (let i = 1; i <= 5; i++) {
        const img = makePage(
          `https://suwayomi.test/api/v1/manga/2008/chapter/17/page/${i}`,
          -5000 + (i - 1) * 920,
        );
        ch17Box.append(img);
        ch17Imgs.push(img);
      }
      const ch18Box = document.createElement("div");
      const ch18Imgs: HTMLImageElement[] = [];
      for (let i = 1; i <= 3; i++) {
        const img = makePage(
          `https://suwayomi.test/api/v1/manga/2008/chapter/18/page/${i}`,
          50 + (i - 1) * 920,
        );
        ch18Box.append(img);
        ch18Imgs.push(img);
      }
      outer.append(ch17Box, ch18Box);
      document.body.append(outer);

      const ctx = createMangaContext();
      ctx.config.manga.concurrency = 10;
      const dispose1 = initManga(ctx);
      try {
        window.dispatchEvent(new CustomEvent("byok:translate-manga"));
        await vi.waitFor(() => expect(resolvers.size).toBe(8));

        // Currently viewing ch18 (3 pages) -> badge & state must report 0/3, NOT 0/8!
        expect(getState()).toMatchObject({ chapterDone: 0, chapterTotal: 3 });
        expect(slotStates[slotStates.length - 1]?.badge).toBe("0/3");

        // Resolve 2 pages of ch18 -> badge reports 2/3
        resolvers.get("https://suwayomi.test/api/v1/manga/2008/chapter/18/page/1")!();
        resolvers.get("https://suwayomi.test/api/v1/manga/2008/chapter/18/page/2")!();
        await vi.waitFor(() => {
          expect(getState()).toMatchObject({ chapterDone: 2, chapterTotal: 3 });
          expect(slotStates[slotStates.length - 1]?.badge).toBe("2/3");
        });

        // Scroll viewport back up onto ch17 (5 pages) -> badge switches to 0/5 on scroll
        ch17Imgs.forEach((im, idx) =>
          mockRect(im, { left: 100, top: 50 + idx * 920, width: 800, height: 900 }),
        );
        ch18Imgs.forEach((im, idx) =>
          mockRect(im, { left: 100, top: 5200 + idx * 920, width: 800, height: 900 }),
        );
        window.dispatchEvent(new Event("scroll"));
        await vi.waitFor(() => {
          expect(getState()).toMatchObject({ chapterDone: 0, chapterTotal: 5 });
          expect(slotStates[slotStates.length - 1]?.badge).toBe("0/5");
        });

        // Resolve remaining pages
        for (const r of resolvers.values()) r();
        await vi.waitFor(() =>
          expect(getState()).toMatchObject({ chapterDone: 5, chapterTotal: 5 }),
        );

        // Part 2: SPA full unmount transition to ch19 (2 pages) -> resets stale count to 0/2
        // Keep a reference to ch18Imgs (simulating SPA cached detached DOM) to verify stopChapterTranslation restores them.
        resolvers.clear();
        outer.replaceChildren();
        window.history.replaceState({}, "", "/manga/2008/chapter/19");
        const ch19Box = document.createElement("div");
        ch19Box.append(
          makePage("https://suwayomi.test/api/v1/manga/2008/chapter/19/page/1", 40),
          makePage("https://suwayomi.test/api/v1/manga/2008/chapter/19/page/2", 960),
        );
        outer.append(ch19Box);
        window.dispatchEvent(new CustomEvent("imt:spa-url-changed"));

        await vi.waitFor(() => expect(resolvers.size).toBe(2));
        expect(getState()).toMatchObject({ chapterDone: 0, chapterTotal: 2, chapterBusy: true });
        expect(slotStates[slotStates.length - 1]?.badge).toBe("0/2");
        for (const r of resolvers.values()) r();
        await vi.waitFor(() =>
          expect(getState()).toMatchObject({ chapterDone: 2, chapterTotal: 2, chapterBusy: false }),
        );

        // Toggle M off -> cached detached ch18 images must ALSO be restored back to original URLs
        window.dispatchEvent(new CustomEvent("byok:translate-manga"));
        expect(ch18Imgs[0]!.src).toBe(
          "https://suwayomi.test/api/v1/manga/2008/chapter/18/page/1",
        );
      } finally {
        dispose1();
      }

      // Part 3: Opaque CDN URLs (no chapter token in URL) across 2 disjoint DOM containers
      // + horizontally offscreen slides in groupA must not outweigh visible groupB
      document.body.replaceChildren();
      window.sessionStorage.clear();
      resolvers.clear();
      slotStates.length = 0;
      const opaqueOuter = document.createElement("div");
      const groupA = document.createElement("div");
      const groupAImgs: HTMLImageElement[] = [];
      for (let i = 1; i <= 4; i++) {
        const img = makePage(`https://cdn-opaque.test/hash_a_${i}.webp`, -4000 + i * 900);
        groupA.append(img);
        groupAImgs.push(img);
      }
      const groupB = document.createElement("div");
      for (let i = 1; i <= 3; i++) {
        groupB.append(makePage(`https://cdn-opaque.test/hash_b_${i}.webp`, 40 + (i - 1) * 900));
      }
      opaqueOuter.append(groupA, groupB);
      document.body.append(opaqueOuter);

      const ctx2 = createMangaContext();
      ctx2.config.manga.concurrency = 10;
      const dispose2 = initManga(ctx2);
      try {
        window.dispatchEvent(new CustomEvent("byok:translate-manga"));
        await vi.waitFor(() => expect(resolvers.size).toBe(7));
        expect(getState()).toMatchObject({ chapterDone: 0, chapterTotal: 3, chapterBusy: true });
        expect(slotStates[slotStates.length - 1]?.badge).toBe("0/3");
        // Move groupA (4 imgs) horizontally offscreen at the same vertical top as groupB -> must still pick visible groupB (3), not groupA (4)!
        groupAImgs.forEach((im, idx) =>
          mockRect(im, { left: -3000 - idx * 900, top: 40, width: 800, height: 900 }),
        );
        window.dispatchEvent(new Event("scroll"));
        await vi.waitFor(() => {
          expect(getState()).toMatchObject({ chapterDone: 0, chapterTotal: 3, chapterBusy: true });
          expect(slotStates[slotStates.length - 1]?.badge).toBe("0/3");
        });
        // Resolve only groupB (active chapter) while groupA stays in-flight -> chapterBusy stays true for popup polling!
        resolvers.get("https://cdn-opaque.test/hash_b_1.webp")!();
        resolvers.get("https://cdn-opaque.test/hash_b_2.webp")!();
        resolvers.get("https://cdn-opaque.test/hash_b_3.webp")!();
        await vi.waitFor(() => {
          expect(getState()).toMatchObject({
            chapterDone: 3,
            chapterTotal: 3,
            chapterBusy: true,
          });
          expect(slotStates[slotStates.length - 1]?.badge).toBe("3/3");
        });
        for (const [u, r] of resolvers.entries()) {
          if (u.includes("hash_a_")) r();
        }
        await vi.waitFor(() => {
          expect(slotStates[slotStates.length - 1]?.busy).toBe(false);
          expect(getState()).toMatchObject({ chapterBusy: false });
        });
      } finally {
        dispose2();
      }

      // Part 4: /books/<bookId>/chapter/<chId>/page/<n> must group by chapterId, not bookId
      document.body.replaceChildren();
      window.sessionStorage.clear();
      resolvers.clear();
      slotStates.length = 0;
      const bookOuter = document.createElement("div");
      const bookCh17 = document.createElement("div");
      for (let i = 1; i <= 5; i++) {
        bookCh17.append(
          makePage(`https://reader.test/books/2008/chapter/17/page/${i}`, -5000 + i * 900),
        );
      }
      const bookCh18 = document.createElement("div");
      for (let i = 1; i <= 3; i++) {
        bookCh18.append(
          makePage(`https://reader.test/books/2008/chapter/18/page/${i}`, 40 + (i - 1) * 900),
        );
      }
      bookOuter.append(bookCh17, bookCh18);
      document.body.append(bookOuter);
      const ctx3 = createMangaContext();
      ctx3.config.manga.concurrency = 10;
      const dispose3 = initManga(ctx3);
      try {
        window.dispatchEvent(new CustomEvent("byok:translate-manga"));
        await vi.waitFor(() => expect(resolvers.size).toBe(8));
        expect(getState()).toMatchObject({ chapterDone: 0, chapterTotal: 3, chapterBusy: true });
        for (const r of resolvers.values()) r();
        await vi.waitFor(() =>
          expect(getState()).toMatchObject({ chapterDone: 3, chapterTotal: 3, chapterBusy: false }),
        );
      } finally {
        dispose3();
      }
    } finally {
      (window as Window & { __byokEdgeDock?: unknown }).__byokEdgeDock = prevDock;
      window.history.replaceState({}, "", origHref);
    }
  });

  it("discovers Suwayomi preloaded display:none chapter images on class reveal without src change and clears busy immediately when M is toggled off mid-flight", async () => {
    const resolvers = new Map<string, () => void>();
    const slotStates: Array<{ active?: boolean; busy?: boolean; badge?: string }> = [];
    const sendMessage = vi.fn((msg: Record<string, unknown>) => {
      if (msg.type === "byok_translate_manga_image") {
        const url = String(msg.imageUrl || "");
        return new Promise((resolve) => {
          resolvers.set(url, () =>
            resolve({
              ok: true,
              dataUrl: `data:image/webp;base64,REVEAL_${url.slice(-6)}`,
              translatedCount: 2,
            }),
          );
        });
      }
      return Promise.resolve({ ok: false });
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };
    const mockDock = {
      mountMangaSlot: vi.fn(
        (opts: { initialState: { active?: boolean; busy?: boolean; badge?: string } }) => {
          slotStates.push(opts.initialState);
          const button = document.createElement("button");
          document.body.append(button);
          return {
            button,
            setState: (s: { active?: boolean; busy?: boolean; badge?: string }) => {
              slotStates.push(s);
            },
            unmount: () => button.remove(),
          };
        },
      ),
    };
    const prevDock = (window as Window & { __byokEdgeDock?: unknown }).__byokEdgeDock;
    (window as Window & { __byokEdgeDock?: unknown }).__byokEdgeDock = mockDock;

    const outer = document.createElement("div");
    const ch13 = document.createElement("div");
    const makeImg = (src: string, top: number, hidden = false) => {
      const img = document.createElement("img");
      img.src = src;
      img.className = hidden ? "MuiBox-root muiltr-d5rnur" : "MuiBox-root muiltr-19ao38n";
      if (hidden) img.style.display = "none";
      Object.defineProperty(img, "complete", { value: true });
      Object.defineProperty(img, "naturalWidth", { value: 1125 });
      Object.defineProperty(img, "naturalHeight", { value: 1600 });
      mockRect(
        img,
        hidden
          ? { left: 0, top: 0, width: 0, height: 0 }
          : { left: 100, top, width: 900, height: 1280 },
      );
      return img;
    };
    const p1 = makeImg("https://suwayomi.test/api/v1/manga/7508/chapter/13/page/0", 0);
    const p2 = makeImg("https://suwayomi.test/api/v1/manga/7508/chapter/13/page/1", 1300);
    ch13.append(p1, p2);
    const ch14 = document.createElement("div");
    // Preloaded hidden Ch14 image (already loaded with src, display:none)
    const ch14p1 = makeImg("https://suwayomi.test/api/v1/manga/7508/chapter/14/page/0", 0, true);
    ch14.append(ch14p1);
    outer.append(ch13, ch14);
    document.body.append(outer);

    const ctx = createMangaContext();
    ctx.config.manga.concurrency = 10;
    const dispose = initManga(ctx);
    try {
      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      await vi.waitFor(() => expect(resolvers.size).toBe(2));
      expect(resolvers.has(ch14p1.src)).toBe(false);

      // Reveal preloaded Ch14 page solely via class + style change (no src mutation, no URL change!)
      ch14p1.style.display = "block";
      ch14p1.className = "MuiBox-root muiltr-19ao38n";
      mockRect(ch14p1, { left: 100, top: 2600, width: 900, height: 1280 });

      await vi.waitFor(() => expect(resolvers.has(ch14p1.src)).toBe(true), {
        timeout: 600,
      });

      // Resolve p1 while p2 & ch14p1 remain in-flight, then toggle M OFF mid-flight:
      resolvers.get(p1.src)!();
      await vi.waitFor(() => expect(p1.dataset.byokTranslated).toBe("1"));

      window.dispatchEvent(new CustomEvent("byok:translate-manga"));
      // Busy must drop to false IMMEDIATELY on toggle-off (no zombie busy indicator), and p1 must restore cleanly!
      expect(slotStates[slotStates.length - 1]).toMatchObject({
        active: false,
        busy: false,
        badge: undefined,
      });
      expect(p1.src).toBe("https://suwayomi.test/api/v1/manga/7508/chapter/13/page/0");
      expect(p1.dataset.byokTranslated).toBeUndefined();

      // Settling cancelled in-flight requests must not corrupt state or re-apply translations
      resolvers.get(p2.src)!();
      resolvers.get(ch14p1.src)!();
      await Promise.resolve();
      expect(p2.dataset.byokTranslated).toBeUndefined();
      expect(ch14p1.dataset.byokTranslated).toBeUndefined();
    } finally {
      dispose();
      (window as Window & { __byokEdgeDock?: unknown }).__byokEdgeDock = prevDock;
    }
  });
});
