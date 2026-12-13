import { afterEach, describe, expect, it, vi } from "vitest";

const portPosts = vi.hoisted(() => [] as unknown[]);
const portListeners = vi.hoisted(() => [] as Array<(message: unknown) => void>);
const disconnectListeners = vi.hoisted(() => [] as Array<() => void>);
const controllerStorage = vi.hoisted(() => ({
  values: {} as Record<string, unknown>,
}));
const browserMock = vi.hoisted(() => ({
  runtime: {
    connect: vi.fn(() => ({
      postMessage: vi.fn((message: unknown) => portPosts.push(message)),
      onMessage: {
        addListener: vi.fn((listener: (message: unknown) => void) =>
          portListeners.push(listener),
        ),
        removeListener: vi.fn(),
      },
      onDisconnect: {
        addListener: vi.fn((listener: () => void) =>
          disconnectListeners.push(listener),
        ),
        removeListener: vi.fn(),
      },
      disconnect: vi.fn(),
    })),
  },
  storage: {
    local: {
      get: vi.fn(async (key: string) => ({
        [key]: controllerStorage.values[key],
      })),
      set: vi.fn(async (patch: Record<string, unknown>) => {
        Object.assign(controllerStorage.values, patch);
      }),
    },
  },
}));

vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import { generalRule } from "../../src/background/rules/defaults";
import { DEFAULT_CONFIG } from "../../src/shared/config";
import { TranslationController } from "../../src/content/controller/translation-controller";
import { TRANSLATION_OVERRIDES_KEY } from "../../src/content/controller/editable";
import { extractParagraphs } from "../../src/content/extract/scanner";
import type { AdvancedPageConfig } from "../../src/shared/j-types";
import type { Config } from "../../src/shared/types";

function config(): Config {
  return {
    ...structuredClone(DEFAULT_CONFIG),
    floatBall: { enabled: false, position: "right" },
    subtitle: { ...DEFAULT_CONFIG.subtitle, youtube: false },
  };
}

afterEach(() => {
  vi.useRealTimers();
  portPosts.length = 0;
  portListeners.length = 0;
  disconnectListeners.length = 0;
  controllerStorage.values = {};
  vi.clearAllMocks();
  document.documentElement.lang = "";
  document.head.replaceChildren();
  document.body.replaceChildren();
});

describe("TranslationController", () => {
  it("translates only main prose and sends domain glossary plus page context", async () => {
    vi.useFakeTimers();
    document.title = "Test article";
    document.body.innerHTML = `
      <nav><p>Navigation links should stay outside the translation request.</p></nav>
      <article><p>This is the main article and it contains enough words for detection.</p></article>
      <footer><p>Footer words should also stay outside the translation request.</p></footer>`;
    const advanced = Object.assign(config(), {
      glossaries: [
        { k: "article", v: "文章", domain: "localhost" },
        { k: "footer", v: "页脚", domain: "other.test" },
      ],
      translationModeUrlPattern: {
        dualMatches: [],
        translationMatches: ["http://localhost:*/*"],
      },
      translationThemePatterns: { paper: ["http://localhost:*/*"] },
      translationFontSize: "17px",
      translationColor: "#123456",
      translationLineHeight: 1.7,
      globalCustomCss: "body { --workstream-j-global: 1; }",
      contextWordLimit: 5,
      promptPreset: "academic",
    }) as AdvancedPageConfig;
    const states = vi.fn();
    const controller = new TranslationController(advanced, generalRule, {
      reportState: states,
    });
    controller.start("main");
    expect(
      document.querySelector('style[data-imt="style"]')?.textContent,
    ).toContain("--workstream-j-global: 1");
    await vi.advanceTimersByTimeAsync(150);

    const request = portPosts.find(
      (
        item,
      ): item is {
        type: "translate";
        requestId: string;
        paragraphs: Array<{ id: string; text: string }>;
        glossary: Array<{ k: string; v: string }>;
        context: { title?: string; summary?: string };
        promptPreset?: string;
      } => (item as { type?: string }).type === "translate",
    );
    expect(request).toBeDefined();
    expect(request?.promptPreset).toBe("academic");
    expect(request?.paragraphs.map(({ text }) => text).join(" ")).toContain(
      "main article",
    );
    expect(request?.paragraphs.map(({ text }) => text).join(" ")).not.toContain(
      "Navigation",
    );
    expect(request?.paragraphs.map(({ text }) => text).join(" ")).not.toContain(
      "Footer",
    );
    expect(request?.glossary).toEqual([{ k: "article", v: "文章" }]);
    expect(request?.context.title).toBe("Test article");
    expect(request?.context.summary?.split(/\s+/)).toHaveLength(5);

    portListeners[0]?.({
      type: "translateResult",
      requestId: request?.requestId,
      results:
        request?.paragraphs.map(({ id }) => ({ id, text: "译文" })) ?? [],
      done: true,
    });
    const target = document.querySelector<HTMLElement>('[data-imt="target"]');
    expect(target?.classList.contains("imt-theme-paper")).toBe(true);
    expect(target?.style.getPropertyValue("--imt-target-font-size")).toBe(
      "17px",
    );
    expect(target?.style.getPropertyValue("--imt-target-color")).toBe(
      "#123456",
    );
    expect(document.querySelector('[data-imt="source"]')?.classList).toContain(
      "imt-source-hidden",
    );
    expect(states).toHaveBeenCalledWith(
      expect.objectContaining({ status: "done" }),
    );
    controller.destroy();
  });

  it("reapplies a saved per-site override without a translation request", async () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      "<article><p>This saved paragraph has enough English words for language detection.</p></article>";
    const rule = { ...generalRule, isTranslateTitle: false };
    const paragraph = extractParagraphs(
      document.querySelector("article")!,
      rule,
    )[0]!;
    controllerStorage.values[TRANSLATION_OVERRIDES_KEY] = {
      localhost: { [paragraph.id]: "已保存的译文" },
    };
    const controller = new TranslationController(config(), rule);
    controller.start("main");
    await vi.advanceTimersByTimeAsync(150);

    expect(document.querySelector('[data-imt="target"]')?.textContent).toBe(
      "已保存的译文",
    );
    expect(portPosts).toHaveLength(0);
    controller.destroy();
  });

  it("translates pre-like blocks line by line and restores whitespace", async () => {
    const advanced = Object.assign(config(), {
      translateToPageEndImmediately: true,
      immediateTranslationConcurrency: 2,
    }) as AdvancedPageConfig;
    const rule = {
      ...generalRule,
      isTranslateTitle: false,
      isTransformPreTagNewLine: true,
      likePreSelectors: ["pre"],
    };
    document.body.innerHTML = "<pre>  first line\n\tsecond line  </pre>";
    const controller = new TranslationController(advanced, rule);
    controller.start("whole");
    for (let index = 0; index < 5; index += 1) await Promise.resolve();

    const requests = portPosts.filter(
      (
        item,
      ): item is {
        type: "translate";
        requestId: string;
        paragraphs: Array<{ id: string; text: string }>;
      } => (item as { type?: string }).type === "translate",
    );
    expect(requests).toHaveLength(1);
    expect(requests[0]?.paragraphs.map((p) => p.text)).toEqual([
      "first line",
      "second line",
    ]);
    for (const request of requests) {
      portListeners[0]?.({
        type: "translateResult",
        requestId: request.requestId,
        results: request.paragraphs.map((source) => ({
          id: source.id,
          text: source.text === "first line" ? "一" : "二",
        })),
        done: true,
      });
    }
    for (let index = 0; index < 5; index += 1) await Promise.resolve();
    expect(document.querySelector('[data-imt="target"]')?.textContent).toBe(
      "  一\n\t二  ",
    );
    controller.destroy();
  });

  it("dispatches imt:page-state-changed and resolves custom1 service shortcut dynamically", async () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      "<article><p>This article verifies state event sync and custom shortcut resolution.</p></article>";
    const advanced = Object.assign(config(), {
      services: {
        ...config().services,
        "custom-relay-one": { kind: "openai-compatible" as const, enabled: true },
      },
    }) as AdvancedPageConfig;
    const events: boolean[] = [];
    const onState = (event: Event): void => {
      events.push((event as CustomEvent<{ active: boolean }>).detail.active);
    };
    window.addEventListener("imt:page-state-changed", onState);

    const controller = new TranslationController(advanced, generalRule);
    controller.translateWithService("custom1");
    await vi.advanceTimersByTimeAsync(150);

    const request = portPosts.find(
      (item): item is { type: "translate"; service?: string } =>
        (item as { type?: string }).type === "translate",
    );
    expect(request?.service).toBe("custom-relay-one");
    expect(events).toContain(true);

    controller.removeAll();
    expect(events[events.length - 1]).toBe(false);

    window.removeEventListener("imt:page-state-changed", onState);
    controller.destroy();
  });

  it("lazy-connects port, does not wipe active translations on unrelated config updates, and leaves no styles or mask on removeAll", async () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      "<article><p>This article verifies lazy port connect and selective updates.</p></article>";
    const baseCfg = Object.assign(config(), {
      translationMask: true,
      globalCustomCss: ".custom-test-css { color: green; }",
    }) as AdvancedPageConfig;
    const rule = { ...generalRule, isTranslateTitle: false };
    const controller = new TranslationController(baseCfg, rule);

    // Lazy connect: constructor must not open a port on idle tabs.
    expect(browserMock.runtime.connect).not.toHaveBeenCalled();

    controller.start("main");
    await vi.advanceTimersByTimeAsync(150);
    expect(browserMock.runtime.connect).toHaveBeenCalledTimes(1);

    const req = portPosts.find(
      (item): item is { type: "translate"; requestId: string; paragraphs: Array<{ id: string }> } =>
        (item as { type?: string }).type === "translate",
    )!;
    portListeners[0]?.({
      type: "translateResult",
      requestId: req.requestId,
      results: req.paragraphs.map(({ id }) => ({ id, text: "已翻译内容" })),
      done: true,
    });
    expect(document.querySelector('[data-imt="target"]')?.textContent).toBe(
      "已翻译内容",
    );

    // Updating unrelated UI fields (uiTheme / floatBall / manga) and live typography/theme must NOT wipe or re-translate.
    const postsBefore = portPosts.length;
    controller.update(
      {
        ...baseCfg,
        uiTheme: "dark",
        floatBall: { enabled: true, position: "left" },
        translationColor: "#336699",
        translationFontSize: "19px",
        translationThemePatterns: { highlight: ["http://localhost:*/*"] },
      },
      rule,
    );
    await vi.advanceTimersByTimeAsync(150);
    const targetAfterUpdate = document.querySelector<HTMLElement>(
      '[data-imt="target"]',
    );
    expect(targetAfterUpdate?.textContent).toBe("已翻译内容");
    expect(targetAfterUpdate?.classList.contains("imt-theme-highlight")).toBe(
      true,
    );
    expect(
      targetAfterUpdate?.style.getPropertyValue("--imt-target-color"),
    ).toBe("#336699");
    expect(
      targetAfterUpdate?.style.getPropertyValue("--imt-target-font-size"),
    ).toBe("19px");
    expect(portPosts.length).toBe(postsBefore);

    // Disconnect on an active but idle translated tab (0 in-flight requests) must NOT schedule a reconnect.
    disconnectListeners[0]?.();
    await vi.advanceTimersByTimeAsync(500);
    expect(browserMock.runtime.connect).toHaveBeenCalledTimes(1);

    // removeAll() must NOT re-inject <style> or keep imt-translation-mask on <html>.
    controller.removeAll();
    expect(document.querySelector('style[data-imt="style"]')).toBeNull();
    expect(
      document.documentElement.classList.contains("imt-translation-mask"),
    ).toBe(false);

    controller.destroy();
  });

  it("hover-translates any hovered container even on sites with page-level rule.selectors and batches immediate mode", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <div class="outside-selector"><p id="hovered">Hovering this paragraph outside selectors must still work cleanly.</p></div>
      <div class="markdown-body">
        <p>First immediate paragraph with enough English words.</p>
        <p>Second immediate paragraph with enough English words.</p>
        <p>Third immediate paragraph with enough English words.</p>
      </div>`;
    const selectorRule = {
      ...generalRule,
      isTranslateTitle: false,
      selectors: [".markdown-body"],
    };
    const advanced = Object.assign(config(), {
      translateToPageEndImmediately: true,
    }) as AdvancedPageConfig;

    const controller = new TranslationController(advanced, selectorRule);
    const hovered = document.querySelector("#hovered")!;
    const hoverPromise = controller.translateParagraph(hovered);
    await vi.advanceTimersByTimeAsync(10);

    const hoverReq = portPosts.find(
      (item): item is { type: "translate"; requestId: string; paragraphs: Array<{ id: string; text: string }> } =>
        (item as { type?: string }).type === "translate",
    );
    expect(hoverReq?.paragraphs[0]?.text).toContain("Hovering this paragraph");
    portListeners[0]?.({
      type: "translateResult",
      requestId: hoverReq!.requestId,
      results: [{ id: hoverReq!.paragraphs[0]!.id, text: "悬停译文" }],
      done: true,
    });
    await hoverPromise;
    expect(hovered.querySelector('[data-imt="target"]')?.textContent).toBe(
      "悬停译文",
    );

    // Immediate mode must batch the 3 paragraphs into one chunk request rather than 3 single-item requests.
    portPosts.length = 0;
    controller.start("main");
    await vi.advanceTimersByTimeAsync(20);
    const immediateReqs = portPosts.filter(
      (item): item is { type: "translate"; paragraphs: Array<{ id: string }> } =>
        (item as { type?: string }).type === "translate",
    );
    expect(immediateReqs).toHaveLength(1);
    expect(immediateReqs[0]?.paragraphs).toHaveLength(3);

    controller.destroy();
  });

  it("cleans orphaned [data-imt] nodes on start() so reloaded instances never produce duplicate translations", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <article>
        <p data-imt-id="imt-stale-1">This paragraph already has an orphaned translation from an extension reload.<br data-imt="br"><font class="imt-target imt-theme-none" data-imt="target">旧的孤立译文</font></p>
      </article>`;
    const rule = { ...generalRule, isTranslateTitle: false };
    const controller = new TranslationController(config(), rule);

    controller.start("main");
    // Orphaned nodes must be wiped immediately on start before translation arrives.
    const p = document.querySelector("p")!;
    expect(p.querySelectorAll('[data-imt="target"]')).toHaveLength(0);
    expect(p.querySelectorAll('[data-imt="br"]')).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(150);
    const req = portPosts.find(
      (
        item,
      ): item is {
        type: "translate";
        requestId: string;
        paragraphs: Array<{ id: string }>;
      } => (item as { type?: string }).type === "translate",
    )!;
    expect(req).toBeDefined();
    expect(req.paragraphs).toHaveLength(1);

    portListeners[0]?.({
      type: "translateResult",
      requestId: req.requestId,
      results: [{ id: req.paragraphs[0]!.id, text: "全新唯一译文" }],
      done: true,
    });

    expect(p.querySelectorAll('[data-imt="target"]')).toHaveLength(1);
    expect(p.querySelectorAll('[data-imt="br"]')).toHaveLength(1);
    expect(p.querySelector('[data-imt="target"]')?.textContent).toBe(
      "全新唯一译文",
    );
    controller.destroy();
  });

  it("replaces old translation cleanly on SPA streaming text updates and ignores stale late responses", async () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      "<article><p id='stream'>Initial streaming sentence with enough English words.</p></article>";
    const rule = { ...generalRule, isTranslateTitle: false };
    const controller = new TranslationController(config(), rule);

    controller.start("main");
    await vi.advanceTimersByTimeAsync(150);

    const firstReq = portPosts.find(
      (
        item,
      ): item is {
        type: "translate";
        requestId: string;
        paragraphs: Array<{ id: string; text: string }>;
      } => (item as { type?: string }).type === "translate",
    )!;
    expect(firstReq).toBeDefined();
    const firstId = firstReq.paragraphs[0]!.id;

    // Render initial translation.
    portListeners[0]?.({
      type: "translateResult",
      requestId: firstReq.requestId,
      results: [{ id: firstId, text: "第一版流式译文" }],
      done: true,
    });
    const p = document.querySelector("#stream")!;
    expect(p.querySelectorAll('[data-imt="target"]')).toHaveLength(1);
    expect(p.querySelector('[data-imt="target"]')?.textContent).toBe(
      "第一版流式译文",
    );

    // Simulate SPA streaming update mutating the text node in place.
    p.firstChild!.nodeValue =
      "Updated streaming sentence with more English words appended now.";
    await vi.advanceTimersByTimeAsync(300);

    const translateReqs = portPosts.filter(
      (
        item,
      ): item is {
        type: "translate";
        requestId: string;
        paragraphs: Array<{ id: string; text: string }>;
      } => (item as { type?: string }).type === "translate",
    );
    expect(translateReqs).toHaveLength(2);
    const secondReq = translateReqs[1]!;
    const secondId = secondReq.paragraphs[0]!.id;
    expect(secondId).not.toBe(firstId);

    // Old translation must have been retired (not left alongside loading indicator).
    expect(p.querySelectorAll('[data-imt="target"]')).toHaveLength(0);

    // Simulate a third streaming update BEFORE secondReq returns, then deliver stale secondReq late!
    p.firstChild!.nodeValue =
      "Final streaming sentence after third chunk arrived in chat.";
    await vi.advanceTimersByTimeAsync(300);

    const allReqs = portPosts.filter(
      (
        item,
      ): item is {
        type: "translate";
        requestId: string;
        paragraphs: Array<{ id: string; text: string }>;
      } => (item as { type?: string }).type === "translate",
    );
    expect(allReqs).toHaveLength(3);
    const thirdReq = allReqs[2]!;
    const thirdId = thirdReq.paragraphs[0]!.id;

    // Deliver stale secondReq late -> must be ignored!
    portListeners[0]?.({
      type: "translateResult",
      requestId: secondReq.requestId,
      results: [{ id: secondId, text: "过期中间译文" }],
      done: true,
    });
    expect(p.querySelectorAll('[data-imt="target"]')).toHaveLength(0);

    // Deliver latest thirdReq -> strictly 1 translation!
    portListeners[0]?.({
      type: "translateResult",
      requestId: thirdReq.requestId,
      results: [{ id: thirdId, text: "最终流式译文" }],
      done: true,
    });
    expect(p.querySelectorAll('[data-imt="target"]')).toHaveLength(1);
    expect(p.querySelectorAll('[data-imt="br"]')).toHaveLength(1);
    expect(p.querySelector('[data-imt="target"]')?.textContent).toBe(
      "最终流式译文",
    );
    controller.destroy();
  });

  it("skips unchanged translated paragraphs during MutationObserver rescans with zero duplicate requests or injections", async () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      "<article><p id='stable'>This stable paragraph should only ever be translated once.</p></article>";
    const rule = { ...generalRule, isTranslateTitle: false };
    const controller = new TranslationController(config(), rule);

    controller.start("main");
    await vi.advanceTimersByTimeAsync(150);

    const initialReq = portPosts.find(
      (
        item,
      ): item is {
        type: "translate";
        requestId: string;
        paragraphs: Array<{ id: string }>;
      } => (item as { type?: string }).type === "translate",
    )!;
    portListeners[0]?.({
      type: "translateResult",
      requestId: initialReq.requestId,
      results: [{ id: initialReq.paragraphs[0]!.id, text: "稳定唯一译文" }],
      done: true,
    });

    const stableP = document.querySelector("#stable")!;
    expect(stableP.querySelectorAll('[data-imt="target"]')).toHaveLength(1);
    const postsAfterInitial = portPosts.length;

    // Prepend a sibling before #stable (shifting nth-of-type) and remove an empty comment/node to trigger MutationObserver rescan of <article>.
    const article = document.querySelector("article")!;
    const spacer = document.createElement("div");
    article.insertBefore(spacer, stableP);
    spacer.remove();
    // Also remove data-imt-id to simulate a container whose id would re-hash differently.
    stableP.removeAttribute("data-imt-id");
    const extra = document.createElement("span");
    article.insertBefore(extra, stableP);
    await vi.advanceTimersByTimeAsync(300);

    expect(portPosts.length).toBe(postsAfterInitial);
    expect(stableP.querySelectorAll('[data-imt="target"]')).toHaveLength(1);
    expect(stableP.querySelector('[data-imt="target"]')?.textContent).toBe(
      "稳定唯一译文",
    );
    controller.destroy();
  });

  it("promotes streaming text mutations inside inline <span> children to the tracked <p> without nested duplicates", async () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      '<article><p id="multi"><span>Initial first segment </span><span id="s2">and second English segment.</span></p></article>';
    const rule = { ...generalRule, isTranslateTitle: false };
    const controller = new TranslationController(config(), rule);

    controller.start("main");
    await vi.advanceTimersByTimeAsync(150);

    const firstReq = portPosts.find(
      (
        item,
      ): item is {
        type: "translate";
        requestId: string;
        paragraphs: Array<{ id: string; text: string }>;
      } => (item as { type?: string }).type === "translate",
    )!;
    expect(firstReq).toBeDefined();
    portListeners[0]?.({
      type: "translateResult",
      requestId: firstReq.requestId,
      results: [{ id: firstReq.paragraphs[0]!.id, text: "第一版整段译文" }],
      done: true,
    });

    const p = document.querySelector("#multi")!;
    const s2 = document.querySelector("#s2")!;
    expect(p.querySelectorAll('[data-imt="target"]')).toHaveLength(1);
    expect(s2.querySelectorAll('[data-imt="target"]')).toHaveLength(0);

    // Mutate text inside nested inline <span id="s2"> (simulating SPA/React streaming).
    s2.firstChild!.nodeValue = "and updated second English segment streamed in.";
    await vi.advanceTimersByTimeAsync(300);

    const translateReqs = portPosts.filter(
      (
        item,
      ): item is {
        type: "translate";
        requestId: string;
        paragraphs: Array<{ id: string; text: string }>;
      } => (item as { type?: string }).type === "translate",
    );
    expect(translateReqs).toHaveLength(2);
    const secondReq = translateReqs[1]!;
    expect(secondReq.paragraphs).toHaveLength(1);
    expect(secondReq.paragraphs[0]!.text).toContain("Initial first segment");
    expect(secondReq.paragraphs[0]!.text).toContain("updated second English");

    portListeners[0]?.({
      type: "translateResult",
      requestId: secondReq.requestId,
      results: [{ id: secondReq.paragraphs[0]!.id, text: "更新后整段译文" }],
      done: true,
    });

    // Strictly 1 translation on <p>, 0 nested translations inside <span>!
    expect(p.querySelectorAll('[data-imt="target"]')).toHaveLength(1);
    expect(s2.querySelectorAll('[data-imt="target"]')).toHaveLength(0);
    expect(p.querySelector('[data-imt="target"]')?.textContent).toBe(
      "更新后整段译文",
    );
    controller.destroy();
  });

  it("restores orphaned .imt-source-hidden elements and cleans open Shadow DOM orphans on start()", async () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      '<article><p data-imt-id="stale-light"><em class="imt-source-hidden">Hidden source</em> still needs clean reload.<font data-imt="target">旧译文</font></p><shadow-box></shadow-box></article>';
    const host = document.querySelector("shadow-box")!;
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML =
      '<p data-imt-id="stale-shadow"><span class="imt-source-hidden">Shadow paragraph</span> with enough English words.<br data-imt="br"><font data-imt="target">旧影子译文</font></p>';

    const rule = {
      ...generalRule,
      isTranslateTitle: false,
      shadowRootSelectors: ["shadow-box"],
    };
    const controller = new TranslationController(config(), rule);

    controller.start("main");

    // Orphaned .imt-source-hidden and [data-imt="target"] in BOTH light DOM and open ShadowRoot must be cleaned immediately.
    const lightEm = document.querySelector("em")!;
    expect(lightEm.classList.contains("imt-source-hidden")).toBe(false);
    expect(lightEm.hasAttribute("class")).toBe(false);
    expect(document.querySelectorAll('[data-imt="target"]')).toHaveLength(0);

    const shadowSpan = shadow.querySelector("span")!;
    expect(shadowSpan.classList.contains("imt-source-hidden")).toBe(false);
    expect(shadow.querySelectorAll('[data-imt="target"]')).toHaveLength(0);
    expect(shadow.querySelectorAll('[data-imt="br"]')).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(150);
    const req = portPosts.find(
      (
        item,
      ): item is {
        type: "translate";
        requestId: string;
        paragraphs: Array<{ id: string; text: string }>;
      } => (item as { type?: string }).type === "translate",
    )!;
    expect(req).toBeDefined();
    portListeners[0]?.({
      type: "translateResult",
      requestId: req.requestId,
      results: req.paragraphs.map(({ id }, i) => ({
        id,
        text: `新译文-${i}`,
      })),
      done: true,
    });

    expect(document.querySelectorAll('article > p [data-imt="target"]')).toHaveLength(1);
    expect(shadow.querySelectorAll('[data-imt="target"]')).toHaveLength(1);
    controller.destroy();
  });
});
