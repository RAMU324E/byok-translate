import { afterEach, describe, expect, it, vi } from "vitest";

const portPosts = vi.hoisted(() => [] as unknown[]);
const portListeners = vi.hoisted(() => [] as Array<(message: unknown) => void>);
const disconnectListeners = vi.hoisted(() => [] as Array<() => void>);
const controllerStorage = vi.hoisted(() => ({
  values: {} as Record<string, unknown>,
}));
const sendMessageImpl = vi.hoisted(() => ({
  fn: undefined as ((message: unknown) => unknown) | undefined,
}));
const browserMock = vi.hoisted(() => ({
  runtime: {
    get lastError(): { message: string } | undefined {
      return undefined;
    },
    sendMessage: vi.fn((message: unknown) =>
      Promise.resolve(sendMessageImpl.fn ? sendMessageImpl.fn(message) : undefined),
    ),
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
import { applySelectorCandidates, matchRule } from "../../src/background/rules/match";
import { DEFAULT_CONFIG } from "../../src/shared/config";
import {
  resolveEffectiveFrameUrl,
  shouldBailoutFrame,
} from "../../src/content/controller/index";
import { createFrameSync } from "../../src/content/controller/frame-sync";
import {
  TranslationController,
  isShortInteractiveButton,
} from "../../src/content/controller/translation-controller";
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
  sendMessageImpl.fn = undefined;
  vi.clearAllMocks();
  document.documentElement.lang = "";
  document.documentElement.removeAttribute("data-imt-mode");
  document.documentElement.removeAttribute("class");
  document.documentElement.removeAttribute("translate");
  document.body.removeAttribute("translate");
  document.body.removeAttribute("class");
  document.head.replaceChildren();
  document.body.replaceChildren();
});

describe("TranslationController", () => {
  it.each(["disconnect", "restore"])("retries only unfinished paragraphs after BFCache %s", async (trigger) => {
    vi.useFakeTimers();
    document.body.innerHTML = `<article>
      <p>First paragraph has already been translated before navigation.</p>
      <p>Second paragraph is still waiting for a translation when we leave.</p>
    </article>`;
    const controller = new TranslationController(config(), { ...generalRule, isTranslateTitle: false });
    const lastError = vi.spyOn(browserMock.runtime, "lastError", "get").mockReturnValue({
      message: "The page keeping the extension port is moved into back/forward cache, so the message channel is closed.",
    });
    try {
      controller.start("main");
      await vi.advanceTimersByTimeAsync(150);
      const request = portPosts[0] as { requestId: string; paragraphs: { id: string }[] };
      expect(request.paragraphs).toHaveLength(2);
      portListeners[0]!({
        type: "translateResult",
        requestId: request.requestId,
        results: [{ id: request.paragraphs[0]!.id, text: "第一段" }],
        done: false,
      });
      if (trigger === "disconnect") {
        disconnectListeners[0]!();
        expect(lastError).toHaveBeenCalled();
      } else {
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      }
      await vi.advanceTimersByTimeAsync(500);
      expect(browserMock.runtime.connect).toHaveBeenCalledTimes(2);
      expect(portPosts.at(-1)).toMatchObject({
        requestId: request.requestId,
        paragraphs: [request.paragraphs[1]],
      });
      portListeners[0]!({ type: "translateResult", requestId: request.requestId, results: [], done: true });
      portListeners[1]!({
        type: "translateResult", requestId: request.requestId, done: true,
        results: [{ id: request.paragraphs[1]!.id, text: "第二段" }],
      });
      expect(document.querySelectorAll('[data-imt="target"]')).toHaveLength(2);
    } finally {
      lastError.mockRestore();
      controller.destroy();
    }
  });

  it("drops a silently closed port on history restore and reconnects lazily for new text", async () => {
    vi.useFakeTimers();
    const controller = new TranslationController(config(), generalRule);
    try {
      const first = controller.translateText("Good morning", "en", "zh-CN");
      await vi.advanceTimersByTimeAsync(150);
      const firstMsg = portPosts[0] as { requestId: string; paragraphs: { id: string }[] };
      portListeners[0]!({
        type: "translateResult", requestId: firstMsg.requestId, done: true,
        results: [{ id: firstMsg.paragraphs[0]!.id, text: "早上好" }],
      });
      await expect(first).resolves.toBe("早上好");
      const oldPort = browserMock.runtime.connect.mock.results[0]!.value;
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
      expect(oldPort.disconnect).not.toHaveBeenCalled();
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      expect(oldPort.disconnect).toHaveBeenCalledOnce();
      expect(browserMock.runtime.connect).toHaveBeenCalledOnce();
      const second = controller.translateText("Good night", "en", "zh-CN");
      await vi.advanceTimersByTimeAsync(150);
      expect(browserMock.runtime.connect).toHaveBeenCalledTimes(2);
      expect(portPosts).toHaveLength(2);
      const secondMsg = portPosts[1] as typeof firstMsg;
      portListeners[1]!({
        type: "translateResult", requestId: secondMsg.requestId, done: true,
        results: [{ id: secondMsg.paragraphs[0]!.id, text: "晚安" }],
      });
      await expect(second).resolves.toBe("晚安");
    } finally {
      controller.destroy();
    }
  });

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
    const articleP = document.querySelector<HTMLElement>("article p");
    expect(articleP?.getAttribute("data-imt-inplace")).toBe("true");
    expect(articleP?.textContent).toBe("译文");
    expect(states).toHaveBeenCalledWith(
      expect.objectContaining({ status: "done" }),
    );
    controller.setMode("dual");
    const target = document.querySelector<HTMLElement>('[data-imt="target"]');
    expect(target?.classList.contains("imt-theme-paper")).toBe(true);
    expect(target?.style.getPropertyValue("--imt-target-font-size")).toBe(
      "17px",
    );
    expect(target?.style.getPropertyValue("--imt-target-color")).toBe(
      "#123456",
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
    try {
      controller.start("whole");
      for (let index = 0; index < 10; index += 1) await Promise.resolve();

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
      for (let index = 0; index < 10; index += 1) await Promise.resolve();
      expect(document.querySelector('[data-imt="target"]')?.textContent).toBe(
        "  一\n\t二  ",
      );
    } finally {
      controller.destroy();
    }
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

  it("self-heals when a virtual list unmounts and remounts a paragraph at the identical DOM path", async () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      "<article><div id='list'><p>Virtual list item with enough English words to translate.</p></div></article>";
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
        paragraphs: Array<{ id: string }>;
      } => (item as { type?: string }).type === "translate",
    )!;
    expect(firstReq).toBeDefined();
    portListeners[0]?.({
      type: "translateResult",
      requestId: firstReq.requestId,
      results: [{ id: firstReq.paragraphs[0]!.id, text: "首次译文" }],
      done: true,
    });
    expect(document.querySelector('[data-imt="target"]')?.textContent).toBe(
      "首次译文",
    );

    // Simulate virtual list unmount + remount at the exact same DOM path with identical text.
    const list = document.querySelector("#list")!;
    list.innerHTML = "";
    await vi.advanceTimersByTimeAsync(150);
    const remounted = document.createElement("p");
    remounted.textContent =
      "Virtual list item with enough English words to translate.";
    list.append(remounted);
    await vi.advanceTimersByTimeAsync(250);

    const translateReqs = portPosts.filter(
      (
        item,
      ): item is {
        type: "translate";
        requestId: string;
        paragraphs: Array<{ id: string }>;
      } => (item as { type?: string }).type === "translate",
    );
    expect(translateReqs).toHaveLength(2);
    const secondReq = translateReqs[1]!;
    portListeners[0]?.({
      type: "translateResult",
      requestId: secondReq.requestId,
      results: [{ id: secondReq.paragraphs[0]!.id, text: "重挂载译文" }],
      done: true,
    });
    expect(remounted.querySelector('[data-imt="target"]')?.textContent).toBe(
      "重挂载译文",
    );
    controller.destroy();
  });

  it("evicts detached paragraphs via pruneDisconnected() and cancels orphaned in-flight requests", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <article>
        <p id="p1">First paragraph that will be detached while in flight.</p>
        <p id="p2">Second paragraph that stays connected in the article.</p>
      </article>`;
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
        paragraphs: Array<{ id: string }>;
      } => (item as { type?: string }).type === "translate",
    )!;
    expect(firstReq).toBeDefined();
    expect(firstReq.paragraphs).toHaveLength(2);

    // Detach BOTH paragraphs while their request is still in-flight, then prune.
    document.querySelector("#p1")!.remove();
    document.querySelector("#p2")!.remove();

    const pruned = controller.pruneDisconnected();
    expect(pruned).toBe(2);
    expect(controller.state().total).toBe(0);
    expect(portPosts).toContainEqual({
      type: "cancel",
      requestId: firstReq.requestId,
    });

    controller.destroy();
  });

  it("self-heals when React wipes rendered target nodes from a still-connected container", async () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      "<article><p id='react-p'>Connected paragraph whose translation gets wiped by React.</p></article>";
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
        paragraphs: Array<{ id: string }>;
      } => (item as { type?: string }).type === "translate",
    )!;
    portListeners[0]?.({
      type: "translateResult",
      requestId: firstReq.requestId,
      results: [{ id: firstReq.paragraphs[0]!.id, text: "初版译文" }],
      done: true,
    });

    const p = document.querySelector("#react-p")!;
    expect(p.querySelector('[data-imt="target"]')?.textContent).toBe("初版译文");

    // Simulate React reconciliation wiping injected [data-imt] nodes while keeping <p> connected.
    for (const injected of [...p.querySelectorAll("[data-imt]")]) {
      injected.remove();
    }
    const sibling = document.createElement("span");
    p.append(sibling);
    await vi.advanceTimersByTimeAsync(250);

    const translateReqs = portPosts.filter(
      (
        item,
      ): item is {
        type: "translate";
        requestId: string;
        paragraphs: Array<{ id: string }>;
      } => (item as { type?: string }).type === "translate",
    );
    expect(translateReqs).toHaveLength(2);
    portListeners[0]?.({
      type: "translateResult",
      requestId: translateReqs[1]!.requestId,
      results: [{ id: translateReqs[1]!.paragraphs[0]!.id, text: "自愈译文" }],
      done: true,
    });
    expect(p.querySelector('[data-imt="target"]')?.textContent).toBe("自愈译文");

    controller.destroy();
  });

  it("reuses cached mainTarget on mutation rescans and prunes + rescans on SPA route change in update()", async () => {
    vi.useFakeTimers();
    const initialHref = window.location.href;
    document.body.innerHTML =
      "<main id='route-1'><article><p>First route paragraph with enough English words.</p></article></main>";
    const rule = { ...generalRule, isTranslateTitle: false };
    const cfg = config();
    const controller = new TranslationController(cfg, rule);

    controller.start("main");
    await vi.advanceTimersByTimeAsync(150);

    const firstReq = portPosts.find(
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
      requestId: firstReq.requestId,
      results: [{ id: firstReq.paragraphs[0]!.id, text: "路由一译文" }],
      done: true,
    });

    // Simulate SPA route navigation: replace DOM + pushState + controller.update().
    try {
      window.history.pushState({}, "", "/spa-route-2");
      document.body.innerHTML =
        "<main id='route-2'><article><p id='r2'>Second route paragraph with enough English words.</p></article></main>";
      controller.update(cfg, rule);
      await vi.advanceTimersByTimeAsync(250);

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
      expect(translateReqs[1]!.paragraphs[0]!.text).toContain(
        "Second route paragraph",
      );
      expect(controller.state().total).toBe(1);
    } finally {
      window.history.replaceState({}, "", initialHref);
      controller.destroy();
    }
  });

  it("keeps intact in-place translation-only text across timers and sibling rescans, and re-translates on genuine overwrite", async () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      "<article><p id='inplace'>Original English sentence that translates in place cleanly.</p></article>";
    const cfg = Object.assign(config(), {
      translationMode: "translation" as const,
    }) as AdvancedPageConfig;
    const rule = {
      ...generalRule,
      isTranslateTitle: false,
      translationMode: "translation" as const,
    };
    const controller = new TranslationController(cfg, rule);

    try {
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
        results: [
          {
            id: firstReq.paragraphs[0]!.id,
            text: "这是一段完整的原地单语译文。",
          },
        ],
        done: true,
      });

      const p = document.querySelector("#inplace")!;
      expect(p.getAttribute("data-imt-inplace")).toBe("true");
      expect(p.textContent).toBe("这是一段完整的原地单语译文。");

      // Advance > 1000ms to verify in-place characterData mutation did not trigger a revert/rescan loop.
      await vi.advanceTimersByTimeAsync(1200);
      expect(p.textContent).toBe("这是一段完整的原地单语译文。");

      // Trigger a sibling mutation inside <article> to force a rescan touching #inplace.
      const article = document.querySelector("article")!;
      const sibling = document.createElement("div");
      article.insertBefore(sibling, p);
      sibling.remove();
      await vi.advanceTimersByTimeAsync(300);

      const translateReqsBeforeOverwrite = portPosts.filter(
        (item) => (item as { type?: string }).type === "translate",
      );
      expect(translateReqsBeforeOverwrite).toHaveLength(1);
      expect(p.textContent).toBe("这是一段完整的原地单语译文。");

      // Genuine React/SPA overwrite of the text node MUST re-translate cleanly.
      p.firstChild!.nodeValue =
        "Brand new English sentence written by the page after translation.";
      await vi.advanceTimersByTimeAsync(300);

      const translateReqsAfterOverwrite = portPosts.filter(
        (
          item,
        ): item is {
          type: "translate";
          requestId: string;
          paragraphs: Array<{ id: string; text: string }>;
        } => (item as { type?: string }).type === "translate",
      );
      expect(translateReqsAfterOverwrite).toHaveLength(2);
      expect(translateReqsAfterOverwrite[1]!.paragraphs[0]!.text).toContain(
        "Brand new English sentence",
      );

      portListeners[0]?.({
        type: "translateResult",
        requestId: translateReqsAfterOverwrite[1]!.requestId,
        results: [
          {
            id: translateReqsAfterOverwrite[1]!.paragraphs[0]!.id,
            text: "页面覆写后的全新译文。",
          },
        ],
        done: true,
      });
      expect(p.textContent).toBe("页面覆写后的全新译文。");
    } finally {
      controller.destroy();
    }
  });

  it("reads original source text when a sibling element is appended to an in-place paragraph and re-translates after source update", async () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      '<article><p id="dyn">Original React paragraph text for dynamic sibling update.</p></article>';
    const cfg = Object.assign(config(), {
      translationMode: "translation" as const,
    }) as AdvancedPageConfig;
    const rule = {
      ...generalRule,
      isTranslateTitle: false,
      translationMode: "translation" as const,
    };
    const controller = new TranslationController(cfg, rule);

    try {
      controller.start("main");
      await vi.advanceTimersByTimeAsync(150);

      const getReqs = () =>
        portPosts.filter(
          (
            item,
          ): item is {
            type: "translate";
            requestId: string;
            paragraphs: Array<{ id: string; text: string }>;
          } => (item as { type?: string }).type === "translate",
        );

      const req1 = getReqs()[0]!;
      portListeners[0]?.({
        type: "translateResult",
        requestId: req1.requestId,
        results: [
          {
            id: req1.paragraphs[0]!.id,
            text: "初始原地译文。",
          },
        ],
        done: true,
      });

      const p = document.querySelector("#dyn")!;
      const textNode = p.firstChild as Text;
      expect(textNode.nodeValue).toBe("初始原地译文。");

      // Appending a sibling element inside the same <p> must send ORIGINAL English text (not double-translated Chinese).
      const badge = document.createElement("span");
      badge.textContent = " (edited)";
      p.appendChild(badge);
      await vi.advanceTimersByTimeAsync(200);

      const req2 = getReqs()[1]!;
      expect(req2).toBeDefined();
      expect(req2.paragraphs[0]!.text).toContain("Original React paragraph text");
      expect(req2.paragraphs[0]!.text).not.toContain("初始原地译文");

      portListeners[0]?.({
        type: "translateResult",
        requestId: req2.requestId,
        results: [
          {
            id: req2.paragraphs[0]!.id,
            text: "带标记译文 {1}（已编辑）{/1}",
          },
        ],
        done: true,
      });

      // Removing the sibling and mutating the wrapped source Text node must trigger a clean re-translation.
      badge.remove();
      textNode.nodeValue = "Completely updated English text after removing badge.";
      await vi.advanceTimersByTimeAsync(200);

      const req3 = getReqs()[2]!;
      expect(req3).toBeDefined();
      expect(req3.paragraphs[0]!.text).toBe(
        "Completely updated English text after removing badge.",
      );

      portListeners[0]?.({
        type: "translateResult",
        requestId: req3.requestId,
        results: [
          {
            id: req3.paragraphs[0]!.id,
            text: "移除徽章后的最终原地译文。",
          },
        ],
        done: true,
      });
      expect(p.getAttribute("data-imt-inplace")).toBe("true");
      expect(textNode.nodeValue).toBe("移除徽章后的最终原地译文。");
    } finally {
      controller.destroy();
    }
  });

  it("uses subtractive main-area priority order while translating comments, long bios, and portaled dialogs", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <nav><a href="/a">Home</a><a href="/b">Docs</a></nav>
      <article id="main-article"><p>Primary article prose that should be prioritized first in main mode.</p></article>
      <section class="comments"><p>Sibling comment thread below the main article must also be translated.</p></section>
      <aside class="author-bio"><p>The author is a staff engineer writing extensively about compilers, browser engines, and distributed systems architecture.</p></aside>
      <div role="dialog"><p>Portaled modal confirmation copy must never be treated as chrome.</p></div>
      <footer><p>Copyright 2026 Example Inc.</p></footer>`;
    const rule = { ...generalRule, isTranslateTitle: false };
    const controller = new TranslationController(config(), rule);
    try {
      controller.start("main");
      await vi.advanceTimersByTimeAsync(150);

      const req = portPosts.find(
        (
          item,
        ): item is {
          type: "translate";
          paragraphs: Array<{ id: string; text: string }>;
        } => (item as { type?: string }).type === "translate",
      )!;
      expect(req).toBeDefined();
      const texts = req.paragraphs.map((p) => p.text);
      // Main article must appear FIRST in queue order.
      expect(texts[0]).toContain("Primary article prose");
      expect(texts.join("\n")).toContain("Sibling comment thread");
      expect(texts.join("\n")).toContain("staff engineer writing extensively");
      expect(texts.join("\n")).toContain("Portaled modal confirmation copy");
      expect(texts.join("\n")).not.toContain("Home");
      expect(texts.join("\n")).not.toContain("Copyright 2026");

      // Dynamically inserted portaled modal outside mainTarget must also translate, while nav mutation stays skipped.
      portPosts.length = 0;
      const liveModal = document.createElement("div");
      liveModal.setAttribute("role", "dialog");
      liveModal.innerHTML = "<p>Dynamically opened dialog text outside main article.</p>";
      document.body.append(liveModal);
      const navItem = document.createElement("a");
      navItem.textContent = "Pricing";
      document.querySelector("nav")!.append(navItem);
      await vi.advanceTimersByTimeAsync(250);

      const mutReq = portPosts.find(
        (
          item,
        ): item is {
          type: "translate";
          paragraphs: Array<{ id: string; text: string }>;
        } => (item as { type?: string }).type === "translate",
      )!;
      expect(mutReq.paragraphs.map((p) => p.text)).toEqual([
        "Dynamically opened dialog text outside main article.",
      ]);
    } finally {
      controller.destroy();
    }
  });

  it("strips site/chrome exclusions in whole-page mode while keeping universal safety exclusions", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <header><p>Site Header Bar</p></header>
      <nav><a href="/a">Home Page</a><a href="/b">Documentation</a><a href="/c">Pricing Plans</a></nav>
      <div class="site-excluded"><p>Site excluded section text.</p></div>
      <div class="notranslate"><p>Protected notranslate content.</p></div>
      <div translate="no"><p>Protected translate no content.</p></div>
      <div class="prism-code"><span>const x = 1;</span></div>
      <footer><p>Footer Legal Info</p></footer>`;
    const siteRule = {
      ...generalRule,
      isTranslateTitle: false,
      selectors: [".only-main"],
      excludeSelectors: [
        ...(generalRule.excludeSelectors ?? []),
        "nav",
        "header",
        "footer",
        ".site-excluded",
      ],
      excludeSelectorsRegexes: { "p": ["^Site Header"] },
    };
    const controller = new TranslationController(config(), siteRule);
    try {
      controller.start("whole");
      await vi.advanceTimersByTimeAsync(150);

      const req = portPosts.find(
        (
          item,
        ): item is {
          type: "translate";
          paragraphs: Array<{ id: string; text: string }>;
        } => (item as { type?: string }).type === "translate",
      )!;
      const joined = req.paragraphs.map((p) => p.text).join(" | ");
      expect(joined).toContain("Site Header Bar");
      expect(joined).toContain("Home Page");
      expect(joined).toContain("Site excluded section text.");
      expect(joined).toContain("Footer Legal Info");
      expect(joined).not.toContain("Protected notranslate");
      expect(joined).not.toContain("Protected translate no");
      expect(joined).not.toContain("const x = 1");
    } finally {
      controller.destroy();
    }
  });

  it("respects v1-notranslate excludeSelectorsRemove in whole-page mode on <body translate='no'> and <body translate='NO'> while keeping contenteditable protected", async () => {
    vi.useFakeTimers();
    for (const attrVal of ["no", "NO"]) {
      portPosts.length = 0;
      document.body.setAttribute("translate", attrVal);
      document.body.innerHTML = `
        <div class="lf-app-header"><span class="lf-app-header__title-text">Domain Manager</span></div>
        <table>
          <thead><tr><th>Expires on</th><th>Auto-renew</th><th>Privacy</th></tr></thead>
          <tbody><tr><td>07210325.xyz</td><td>Oct 27, 2028</td><td>Private</td></tr></tbody>
        </table>
        <div contenteditable="true"><p>Editable draft should stay untouched.</p></div>`;

      const rawRule = matchRule(
        "https://www.spaceship.com/application/domain-list-application/",
      );
      const resolvedRule = applySelectorCandidates(rawRule, document);
      const controller = new TranslationController(
        { ...config(), translateMainOnly: false },
        { ...resolvedRule, isTranslateTitle: false },
      );
      try {
        controller.start("whole");
        await vi.advanceTimersByTimeAsync(150);

        const req = portPosts.find(
          (
            item,
          ): item is {
            type: "translate";
            paragraphs: Array<{ id: string; text: string }>;
          } => (item as { type?: string }).type === "translate",
        );
        expect(req, `attr=${attrVal} should emit translate request`).toBeDefined();
        const joined = req!.paragraphs.map((p) => p.text).join(" | ");
        expect(joined).toContain("Domain Manager");
        expect(joined).toContain("Expires on");
        expect(joined).toContain("Auto-renew");
        expect(joined).toContain("Privacy");
        expect(joined).not.toContain("Editable draft should stay untouched.");
      } finally {
        controller.destroy();
      }
    }

    // Selector-only updateRule() must preserve runtime toggles and enhanced pageLanguage.
    const cfg = {
      ...config(),
      translationModeLanguagePattern: {
        translationMatches: ["fr"],
        dualMatches: [],
      },
    };
    document.body.removeAttribute("translate");
    document.body.innerHTML = "<p>Bonjour le monde rapide</p>";
    const rawRule = matchRule("https://www.spaceship.com/application/domain-list-application/");
    const ctrl = new TranslationController(cfg, { ...rawRule, isTranslateTitle: false });
    const internal = ctrl as unknown as { hoverDirectly: boolean; mask: boolean };
    try {
      ctrl.setPageLanguage("fr");
      ctrl.toggleHoverDirectly();
      ctrl.toggleMask();
      expect(internal.hoverDirectly).toBe(true);
      expect(internal.mask).toBe(true);

      document.body.setAttribute("translate", "NO");
      const reevaluated = applySelectorCandidates(rawRule, document);
      ctrl.updateRule({ ...reevaluated, isTranslateTitle: false });

      expect(internal.hoverDirectly).toBe(true);
      expect(internal.mask).toBe(true);

      ctrl.start("whole");
      expect(document.documentElement.getAttribute("data-imt-mode")).toBe("translation");
    } finally {
      ctrl.destroy();
    }
  });

  it("skips repetitive short buttons and UI metadata widgets in whole-page mode by default, and translates them when translateWholePageControls is enabled", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <header>
        <button><svg><title>Create video icon title text</title></svg><span>Create</span></button>
        <button>Ask YouTube</button>
      </header>
      <div id="movie_player"><p>Player debug text should never translate.</p></div>
      <div class="comment">
        <p>This is a genuine user comment worth translating.</p>
        <span class="yt-button-shape"><button><span>Reply</span></button></span>
        <div role="button">Translate to English</div>
        <button>1 reply</button>
        <button>返信</button>
      </div>
      <yt-content-metadata-view-model><div>ConnorDawg</div><div>1.2M 4d ago</div></yt-content-metadata-view-model>
      <div role="button"><h3>Clickable Video Card Heading</h3></div>
      <button>Click here to read the full engineering announcement and migration notes</button>
    `;
    const youtubeLikeRule = {
      ...generalRule,
      isTranslateTitle: false,
      excludeSelectors: [
        ...(generalRule.excludeSelectors ?? []),
        "#movie_player",
        "yt-content-metadata-view-model",
      ],
    };

    const getSentTexts = () =>
      portPosts
        .filter(
          (
            item,
          ): item is {
            type: "translate";
            paragraphs: Array<{ id: string; text: string }>;
          } => (item as { type?: string }).type === "translate",
        )
        .flatMap((req) => req.paragraphs.map((p) => p.text));

    const controller = new TranslationController(
      { ...config(), translateMainOnly: false, translateWholePageControls: false },
      youtubeLikeRule,
    );
    try {
      controller.start("whole");
      await vi.advanceTimersByTimeAsync(150);

      const defaultJoined = getSentTexts().join(" | ");
      expect(defaultJoined).toContain("This is a genuine user comment worth translating.");
      expect(defaultJoined).toContain("Clickable Video Card Heading");
      expect(defaultJoined).toContain(
        "Click here to read the full engineering announcement and migration notes",
      );
      expect(defaultJoined).not.toContain("Create");
      expect(defaultJoined).not.toContain("Ask YouTube");
      expect(defaultJoined).not.toContain("Reply");
      expect(defaultJoined).not.toContain("Translate to English");
      expect(defaultJoined).not.toContain("1 reply");
      expect(defaultJoined).not.toContain("返信");
      expect(defaultJoined).not.toContain("ConnorDawg");
      expect(defaultJoined).not.toContain("1.2M 4d ago");
      expect(defaultJoined).not.toContain("Player debug text should never translate.");

      // Dynamically mutated text inside a short button must also be skipped while toggle is off.
      portPosts.length = 0;
      const dynamicBtn = document.createElement("button");
      dynamicBtn.innerHTML = "<span>Show more</span>";
      document.body.append(dynamicBtn);
      await vi.advanceTimersByTimeAsync(250);
      expect(getSentTexts()).not.toContain("Show more");

      // Turning translateWholePageControls ON live-retranslates short buttons,
      // while still protecting #movie_player and compact metric/age chips.
      portPosts.length = 0;
      controller.update(
        { ...config(), translateMainOnly: false, translateWholePageControls: true },
        youtubeLikeRule,
      );
      await vi.advanceTimersByTimeAsync(150);

      const enabledJoined = getSentTexts().join(" | ");
      expect(enabledJoined).toContain("Create");
      expect(enabledJoined).toContain("Ask YouTube");
      expect(enabledJoined).toContain("Reply");
      expect(enabledJoined).toContain("Translate to English");
      expect(enabledJoined).toContain("1 reply");
      expect(enabledJoined).toContain("ConnorDawg");
      expect(enabledJoined).not.toContain("1.2M 4d ago");
      expect(enabledJoined).not.toContain("Player debug text should never translate.");
    } finally {
      controller.destroy();
    }
  });

  it("retires stale translation when a long button shrinks to a short label, ignores CSS-hidden button tooltips, and does not restart main-mode tabs on translateWholePageControls changes", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <article>
        <p id="prose">Main article paragraph for translation.</p>
        <div id="btn-host"><button id="shrinking-btn">Click here to read the full engineering announcement and migration notes</button></div>
        <button id="tooltip-btn">Share<span style="display: none">Long hidden tooltip description that exceeds short button limits</span></button>
      </article>
    `;

    // 1. Main-mode tab must NOT restart or reset runtimeMode when translateWholePageControls changes.
    const mainController = new TranslationController(
      { ...config(), translateMainOnly: true, translateWholePageControls: false },
      { ...generalRule, isTranslateTitle: false },
    );
    try {
      mainController.start("main");
      await vi.advanceTimersByTimeAsync(150);
      mainController.setMode("translation");
      expect(document.documentElement.getAttribute("data-imt-mode")).toBe("translation");

      portPosts.length = 0;
      mainController.update(
        { ...config(), translateMainOnly: true, translateWholePageControls: true },
        { ...generalRule, isTranslateTitle: false },
      );
      await vi.advanceTimersByTimeAsync(150);
      expect(
        portPosts.filter((m) => (m as { type?: string }).type === "translate"),
      ).toHaveLength(0);
      expect(document.documentElement.getAttribute("data-imt-mode")).toBe("translation");
    } finally {
      mainController.destroy();
    }

    // 2. Whole-page mode skips CSS-hidden tooltip button and retires stale translation when long button becomes short.
    portPosts.length = 0;
    const wholeController = new TranslationController(
      { ...config(), translateMainOnly: false, translateWholePageControls: false },
      { ...generalRule, isTranslateTitle: false },
    );
    try {
      wholeController.start("whole");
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
      const texts = req.paragraphs.map((p) => p.text).join(" | ");
      expect(texts).not.toContain("Share");
      const longBtnPara = req.paragraphs.find((p) =>
        p.text.includes("engineering announcement"),
      )!;
      expect(longBtnPara).toBeDefined();

      portListeners.at(-1)?.({
        type: "translateResult",
        requestId: req.requestId,
        results: [{ id: longBtnPara.id, text: "点击阅读完整工程公告" }],
        done: true,
      });
      const host = document.getElementById("btn-host")!;
      expect(host.querySelector('[data-imt="target"]')).not.toBeNull();

      // Shrink button label to short action -> stale translation must be retired cleanly.
      const btn = document.getElementById("shrinking-btn")!;
      btn.textContent = "Close";
      await vi.advanceTimersByTimeAsync(250);
      expect(host.querySelector('[data-imt="target"]')).toBeNull();
    } finally {
      wholeController.destroy();
    }
  });

  it("resolves per-service PlaceholderStyle from getServices for both encoding and decoding", async () => {
    vi.useFakeTimers();
    sendMessageImpl.fn = (message: unknown) => {
      if ((message as { type?: string }).type === "getServices") {
        return [
          {
            id: "google",
            name: "Google",
            kind: "google",
            enabled: true,
            placeholder: { open: "<b>", close: "</b>" },
          },
        ];
      }
      return undefined;
    };
    document.body.innerHTML = `<article><p>Read <a href="/docs">the guide</a> now.</p></article>`;
    const cfg = { ...config(), service: "google" };
    const controller = new TranslationController(cfg, {
      ...generalRule,
      isTranslateTitle: false,
    });
    try {
      controller.start("main");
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
      expect(req.paragraphs[0]?.text).toBe("Read <b>1</b>the guide<b>/1</b> now.");

      portListeners[0]?.({
        type: "translateResult",
        requestId: req.requestId,
        results: [
          { id: req.paragraphs[0]!.id, text: "立即阅读 <b>1</b>指南<b>/1</b>。" },
        ],
        done: true,
      });
      const target = document.querySelector('[data-imt="target"]');
      expect(target?.innerHTML).toBe('立即阅读 <a href="/docs">指南</a>。');
    } finally {
      controller.destroy();
    }
  });

  it("auto-observes open Shadow DOM mutations and adopts unmanaged same-origin iframes", async () => {
    vi.useFakeTimers();
    const host = document.createElement("live-widget");
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = "<p>Initial shadow paragraph text.</p>";

    const iframe = document.createElement("iframe");
    document.body.append(host, iframe);
    const iframeDoc = iframe.contentDocument!;
    iframeDoc.body.innerHTML = "<p>Initial iframe paragraph text.</p>";

    const controller = new TranslationController(config(), {
      ...generalRule,
      isTranslateTitle: false,
      shadowRootSelectors: [],
    });
    try {
      controller.start("whole");
      await vi.advanceTimersByTimeAsync(150);

      const req1 = portPosts.find(
        (
          item,
        ): item is {
          type: "translate";
          paragraphs: Array<{ id: string; text: string }>;
        } => (item as { type?: string }).type === "translate",
      )!;
      const texts1 = req1.paragraphs.map((p) => p.text);
      expect(texts1).toContain("Initial shadow paragraph text.");
      expect(texts1).toContain("Initial iframe paragraph text.");
      expect(iframeDoc.querySelector('style[data-imt="style"]')).not.toBeNull();

      // Dynamic mutations inside both ShadowRoot and adopted iframe must trigger translation.
      portPosts.length = 0;
      const newShadowP = document.createElement("p");
      newShadowP.textContent = "Dynamically appended shadow paragraph.";
      shadow.append(newShadowP);
      const newIframeP = iframeDoc.createElement("p");
      newIframeP.textContent = "Dynamically appended iframe paragraph.";
      iframeDoc.body.append(newIframeP);
      await vi.advanceTimersByTimeAsync(250);

      const mutTexts = portPosts
        .filter((m): m is { type: "translate"; paragraphs: Array<{ text: string }> } => (m as { type?: string }).type === "translate")
        .flatMap((m) => m.paragraphs.map((p) => p.text));
      expect(mutTexts).toContain("Dynamically appended shadow paragraph.");
      expect(mutTexts).toContain("Dynamically appended iframe paragraph.");

      controller.removeAll();
      expect(iframeDoc.querySelector('style[data-imt="style"]')).toBeNull();
    } finally {
      controller.destroy();
    }
  });

  it.each(["display:none", "zero box"])("reclassifies a hidden aside after reveal in main mode: %s", async (initial) => {
    vi.useFakeTimers();
    const text = "This is a substantial sidebar article with enough words to be translated when the reader expands it.";
    document.body.innerHTML = `<aside aria-hidden="true"><p>${text}</p></aside>`;
    const aside = document.querySelector("aside")!;
    if (initial === "display:none") aside.style.display = "none";
    const controller = new TranslationController(config(), { ...generalRule, isTranslateTitle: false });
    try {
      controller.start("main");
      await vi.advanceTimersByTimeAsync(200);
      expect(portPosts).toHaveLength(0);
      if (initial === "display:none") {
        aside.style.display = "block";
        aside.removeAttribute("aria-hidden");
      } else {
        aside.getBoundingClientRect = () => new DOMRect(0, 0, 600, 100);
        aside.classList.add("expanded");
      }
      await vi.advanceTimersByTimeAsync(300);
      expect(portPosts).toMatchObject([{ type: "translate", paragraphs: [{ text }] }]);
    } finally {
      controller.destroy();
    }
  });

  it.each(["aside drawer", "dialog", "nav", "drawer after hidden icons"])("watches and reclassifies a hidden %s in main mode", async (kind) => {
    vi.useFakeTimers();
    const text = "This drawer contains a substantial paragraph with enough detail to remain visible in the article translation.";
    const tag = kind.includes("drawer") ? "div" : kind;
    const drawer = `<${tag} id="drawer" aria-hidden="true" style="display:none"><p>${text}</p></${tag}>`;
    const style = kind === "drawer after hidden icons" ? ' style="display:none"' : "";
    document.body.innerHTML = `<span aria-hidden="true"${style}>→</span>`.repeat(220) +
      (kind === "aside drawer" ? `<aside>Menu${drawer}</aside>` : drawer);
    const target = document.getElementById("drawer")!;
    const controller = new TranslationController(config(), { ...generalRule, isTranslateTitle: false });
    try {
      controller.start("main");
      await vi.advanceTimersByTimeAsync(200);
      expect(portPosts).toHaveLength(0);
      if (kind === "dialog") target.setAttribute("open", "");
      target.style.display = "block";
      target.removeAttribute("aria-hidden");
      await vi.advanceTimersByTimeAsync(300);
      expect(portPosts).toMatchObject([{ type: "translate", paragraphs: [{ text }] }]);
    } finally {
      controller.destroy();
    }
  });

  function controlViewport() {
    const observed = new Set<Element>();
    let intersect!: (element: Element) => void;
    vi.stubGlobal("IntersectionObserver", class {
      constructor(cb: IntersectionObserverCallback) {
        intersect = (target) => {
          expect(observed.has(target)).toBe(true);
          cb([{ target, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
        };
      }
      observe(target: Element) { observed.add(target); }
      unobserve(target: Element) { observed.delete(target); }
      disconnect() { observed.clear(); }
    });
    return (target: Element) => intersect(target);
  }

  it.each(["filter:blur(6px)", "display:none"])("defers a registered paragraph before viewport dispatch: %s", async (mask) => {
    vi.useFakeTimers();
    const intersect = controlViewport();
    const secret = "This passage should remain private while it is obscured.";
    const other = "The neighboring paragraph remains readable.";
    document.body.innerHTML = `<main aria-hidden="true"><p>${secret}</p><p>${other}</p></main>`;
    document.querySelector("main")!.getBoundingClientRect = () => new DOMRect(0, 0, 600, 120);
    const first = document.querySelector("p")!;
    const second = first.nextElementSibling!;
    const controller = new TranslationController(config(), { ...generalRule, isTranslateTitle: false });
    try {
      controller.start("main");
      await vi.advanceTimersByTimeAsync(200);
      first.style.cssText = mask;
      intersect(first);
      await vi.advanceTimersByTimeAsync(150);
      expect(portPosts).toHaveLength(0);
      intersect(second);
      await vi.advanceTimersByTimeAsync(150);
      expect(portPosts).toMatchObject([{
        type: "translate", paragraphs: [{ text: other }], context: { summary: other },
      }]);
      first.style.cssText = "";
      await vi.advanceTimersByTimeAsync(200);
      intersect(first);
      await vi.advanceTimersByTimeAsync(150);
      expect(portPosts.at(-1)).toMatchObject({ type: "translate", paragraphs: [{ text: secret }] });
    } finally {
      controller.destroy();
      vi.unstubAllGlobals();
    }
  });

  it.each([true, false])("defers a newly blurred inline source and excludes it from neighbor context (rich: %s)", async (rich) => {
    vi.useFakeTimers();
    const intersect = controlViewport();
    const other = "The neighboring paragraph remains readable.";
    document.body.innerHTML = `<article>
      <p aria-hidden="true">Read <span><strong>secret text</strong><i aria-hidden="true">info</i></span> here.</p>
      <p>${other}</p>
    </article>`;
    const first = document.querySelector("p")!;
    first.getBoundingClientRect = () => new DOMRect(0, 0, 600, 72);
    const strong = first.querySelector("strong")!;
    sendMessageImpl.fn = (message) =>
      (message as { type: string }).type === "analyzePageContext"
        ? { summary: "Summary quoting secret text.", terms: [{ k: "secret text", v: "秘密" }] }
        : undefined;
    const controller = new TranslationController(
      { ...config(), service: "openai-compatible", aiContextEnhancement: rich },
      { ...generalRule, isTranslateTitle: false, enableRichTranslate: rich },
    );
    try {
      controller.start("main");
      await vi.advanceTimersByTimeAsync(200);
      strong.style.filter = "blur(6px)";
      // The first paragraph is still registered when its neighbor requests context.
      intersect(first.nextElementSibling!);
      await vi.advanceTimersByTimeAsync(150);
      expect(portPosts).toMatchObject([{
        type: "translate", paragraphs: [{ text: other }], context: { summary: other },
      }]);
      intersect(first);
      await vi.advanceTimersByTimeAsync(150);
      expect(portPosts).toHaveLength(1);
      expect(JSON.stringify(portPosts)).not.toContain("secret");
      strong.style.filter = "";
      await vi.advanceTimersByTimeAsync(200);
      intersect(first);
      await vi.advanceTimersByTimeAsync(150);
      expect(portPosts[1]).toMatchObject({
        paragraphs: [{ text: expect.stringMatching(/^Read .*secret text.* here\.$/) }],
      });
    } finally {
      controller.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("detects a blur inserted in a later paragraph while the first override is loading", async () => {
    vi.useFakeTimers();
    const intersect = controlViewport();
    document.body.innerHTML = `<article>
      <p>Readable neighbor.</p>
      <p aria-hidden="true"><span>Secret passage</span></p>
    </article>`;
    const neighbor = document.querySelector("p")!;
    const second = neighbor.nextElementSibling!;
    second.getBoundingClientRect = () => new DOMRect(0, 0, 600, 72);
    let finishLookup!: () => void;
    browserMock.storage.local.get.mockImplementationOnce(() =>
      new Promise(resolve => { finishLookup = () => resolve({}); }),
    );
    const controller = new TranslationController(config(), { ...generalRule, isTranslateTitle: false });
    try {
      controller.start("main");
      await vi.advanceTimersByTimeAsync(0);
      expect(browserMock.storage.local.get).toHaveBeenCalledWith(TRANSLATION_OVERRIDES_KEY);
      second.querySelector("span")!.innerHTML =
        '<strong style="filter:blur(6px)">Secret passage</strong>';
      finishLookup();
      await vi.advanceTimersByTimeAsync(200);

      intersect(neighbor);
      await vi.advanceTimersByTimeAsync(150);
      intersect(second);
      await vi.advanceTimersByTimeAsync(150);
      expect(portPosts).toMatchObject([{
        paragraphs: [{ text: "Readable neighbor." }],
        context: { summary: "Readable neighbor." },
      }]);
      expect(JSON.stringify(portPosts)).not.toContain("Secret passage");
    } finally {
      controller.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("keeps readable prose when a tracked span gains a decorative icon before dispatch", async () => {
    vi.useFakeTimers();
    const intersect = controlViewport();
    document.body.innerHTML = '<p aria-hidden="true">Read <span>the article</span> today.</p>';
    const p = document.querySelector("p")!;
    p.getBoundingClientRect = () => new DOMRect(0, 0, 600, 72);
    const controller = new TranslationController(config(), { ...generalRule, isTranslateTitle: false });
    try {
      controller.start("main");
      await vi.advanceTimersByTimeAsync(200);
      p.querySelector("span")!.insertAdjacentHTML(
        "beforeend",
        '<span class="material-icons" aria-hidden="true">info</span>',
      );
      intersect(p);
      await vi.advanceTimersByTimeAsync(150);
      expect(portPosts).toMatchObject([{
        type: "translate",
        paragraphs: [{ text: "Read {1}the article{/1} today." }],
      }]);
      expect(JSON.stringify(portPosts)).not.toContain("info");
    } finally {
      controller.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("excludes a new blurred descendant of a still-connected span from dispatch and neighbor context", async () => {
    vi.useFakeTimers();
    const intersect = controlViewport();
    document.body.innerHTML = `<article>
      <p aria-hidden="true"><span>Secret passage</span></p>
      <p>Readable neighbor.</p>
    </article>`;
    const first = document.querySelector("p")!;
    first.getBoundingClientRect = () => new DOMRect(0, 0, 600, 72);
    const span = first.querySelector("span")!;
    const controller = new TranslationController(config(), { ...generalRule, isTranslateTitle: false });
    try {
      controller.start("main");
      await vi.advanceTimersByTimeAsync(200);
      span.innerHTML = '<strong style="filter:blur(6px)">Secret passage</strong>';

      // Sample context while the stale paragraph is still queued.
      intersect(first.nextElementSibling!);
      await vi.advanceTimersByTimeAsync(150);
      intersect(first);
      await vi.advanceTimersByTimeAsync(150);
      expect(portPosts).toMatchObject([{
        paragraphs: [{ text: "Readable neighbor." }],
        context: { summary: "Readable neighbor." },
      }]);
      expect(JSON.stringify(portPosts)).not.toContain("Secret passage");
    } finally {
      controller.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("excludes replaced plain text inside a blurred wrapper from dispatch and neighbor context", async () => {
    vi.useFakeTimers();
    const intersect = controlViewport();
    document.body.innerHTML = '<article><p aria-hidden="true">Secret passage</p><p>Readable neighbor.</p></article>';
    const first = document.querySelector("p")!;
    first.getBoundingClientRect = () => new DOMRect(0, 0, 600, 72);
    const controller = new TranslationController(config(), { ...generalRule, isTranslateTitle: false });
    try {
      controller.start("main");
      await vi.advanceTimersByTimeAsync(200);
      first.innerHTML = '<strong style="filter:blur(6px)">Secret passage</strong>';
      intersect(first.nextElementSibling!);
      await vi.advanceTimersByTimeAsync(150);
      intersect(first);
      await vi.advanceTimersByTimeAsync(150);
      expect(portPosts).toMatchObject([{
        paragraphs: [{ text: "Readable neighbor." }],
        context: { summary: "Readable neighbor." },
      }]);
    } finally {
      controller.destroy();
      vi.unstubAllGlobals();
    }
  });

  it.each([false, true])("refreshes cloned inline sources before dispatch (mutation rescan: %s)", async (rescan) => {
    vi.useFakeTimers();
    const intersect = controlViewport();
    document.body.innerHTML = "<p>Read <strong>the article</strong> now.</p>";
    const p = document.querySelector("p")!;
    const rule = { ...generalRule, isTranslateTitle: false, mutationExcludeSelectors: rescan ? [] : ["p"] };
    const controller = new TranslationController(config(), rule);
    try {
      controller.start("main");
      await vi.advanceTimersByTimeAsync(200);
      const strong = p.querySelector("strong")!;
      const clone = strong.cloneNode(true) as HTMLElement;
      clone.className = "live";
      strong.replaceWith(clone);
      await vi.advanceTimersByTimeAsync(200);
      intersect(p);
      await vi.advanceTimersByTimeAsync(150);
      expect(portPosts).toMatchObject([{ paragraphs: [{ text: "Read {1}the article{/1} now." }] }]);
      const request = portPosts[0] as { requestId: string; paragraphs: { id: string }[] };
      portListeners[0]!({
        type: "translateResult", requestId: request.requestId,
        results: [{ id: request.paragraphs[0]!.id, text: "阅读{1}文章{/1}。" }], done: true,
      });
      expect(p.querySelector('[data-imt="target"] strong.live')?.textContent).toBe("文章");
    } finally {
      controller.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("omits response glossary terms while their source is obscured", async () => {
    vi.useFakeTimers();
    const intersect = controlViewport();
    document.body.innerHTML = '<article><p aria-hidden="true">Study the hidden Quasar.</p><p>Another paragraph.</p><p>Final paragraph.</p></article>';
    const first = document.querySelector("p")!;
    first.getBoundingClientRect = () => new DOMRect(0, 0, 600, 72);
    const term = { k: "Quasar", v: "类星体" };
    const controller = new TranslationController(config(), { ...generalRule, isTranslateTitle: false });
    try {
      controller.start("main");
      await vi.advanceTimersByTimeAsync(200);
      intersect(first);
      await vi.advanceTimersByTimeAsync(150);
      const request = portPosts[0] as { requestId: string; paragraphs: { id: string }[] };
      portListeners[0]!({
        type: "translateResult", requestId: request.requestId,
        results: [{ id: request.paragraphs[0]!.id, text: "研究类星体。" }], newTerms: [term], done: true,
      });
      first.style.filter = "blur(6px)";
      intersect(first.nextElementSibling!);
      await vi.advanceTimersByTimeAsync(150);
      expect(JSON.stringify(portPosts[1])).not.toContain("Quasar");
      first.style.filter = "";
      intersect(document.querySelector("p:last-child")!);
      await vi.advanceTimersByTimeAsync(150);
      expect(portPosts[2]).toMatchObject({ glossary: [term] });
    } finally {
      controller.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("drops preformatted line retries when their source is blurred and restarts after reveal", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<pre aria-hidden="true">first line\nsecond line</pre>';
    const pre = document.querySelector("pre")!;
    pre.getBoundingClientRect = () => new DOMRect(0, 0, 600, 72);
    const rule = { ...generalRule, isTranslateTitle: false, isTransformPreTagNewLine: true, likePreSelectors: ["pre"] };
    const controller = new TranslationController(config(), rule);
    try {
      controller.start("whole");
      await vi.advanceTimersByTimeAsync(200);
      const first = portPosts[0] as { requestId: string; paragraphs: { id: string }[] };
      expect(first.paragraphs).toMatchObject([
        { id: expect.stringMatching(/^text-/), text: "first line" },
        { id: expect.stringMatching(/^text-/), text: "second line" },
      ]);
      disconnectListeners[0]!();
      pre.style.filter = "blur(6px)";
      await vi.advanceTimersByTimeAsync(300);
      expect(portPosts).toHaveLength(1);
      expect(controller.state().pending).toBe(0);
      pre.style.filter = "";
      await vi.advanceTimersByTimeAsync(300);
      expect(portPosts[1]).toMatchObject({
        type: "translate", requestId: expect.not.stringMatching(first.requestId),
        paragraphs: [{ text: "first line" }, { text: "second line" }],
      });
    } finally {
      controller.destroy();
    }
  });

  it("excludes a hidden offscreen paragraph from the context of a newly visible one", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<article><p>Private source text.</p><p>Readable text.</p></article>";
    const first = document.querySelector("p")!;
    const controller = new TranslationController(config(), { ...generalRule, isTranslateTitle: false });
    try {
      controller.start("main");
      await vi.advanceTimersByTimeAsync(10);
      first.hidden = true;
      const translation = controller.translateText("Selected words", "en", "zh-CN");
      await vi.advanceTimersByTimeAsync(10);
      const request = portPosts[0] as { requestId: string; paragraphs: { id: string }[] };
      portListeners[0]!({
        type: "translateResult", requestId: request.requestId,
        results: [{ id: request.paragraphs[0]!.id, text: "选词" }], done: true,
      });
      await translation;
      expect(portPosts[0]).toMatchObject({ context: { summary: "Readable text." } });
    } finally {
      controller.destroy();
    }
  });

  it("revalidates pending prose and its cached AI context on reconnect", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<article><p>Private source text.</p><p>Readable text.</p></article>";
    sendMessageImpl.fn = (message) =>
      (message as { type: string }).type === "analyzePageContext"
        ? { summary: "Private source summary." }
        : undefined;
    const controller = new TranslationController(
      { ...config(), service: "openai-compatible", aiContextEnhancement: true },
      { ...generalRule, isTranslateTitle: false },
    );
    try {
      controller.start("main");
      await vi.advanceTimersByTimeAsync(200);
      expect(portPosts[0]).toMatchObject({ context: { summary: "Private source summary." } });
      disconnectListeners[0]!();
      document.querySelector("p")!.hidden = true;
      await vi.advanceTimersByTimeAsync(300);
      expect(portPosts[1]).toMatchObject({
        paragraphs: [{ text: "Readable text." }],
        context: { summary: "Readable text." },
      });
    } finally {
      controller.destroy();
    }
  });

  it("does not submit mutations inside MathJax under a rendered ARIA boundary", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = `<main aria-hidden="true"><div class="MathJax"><span>Original formula text</span></div></main>`;
    const main = document.querySelector("main")!;
    main.getBoundingClientRect = () => new DOMRect(0, 0, 600, 120);
    const controller = new TranslationController(config(), { ...generalRule, isTranslateTitle: false });
    try {
      controller.start("main");
      await vi.advanceTimersByTimeAsync(200);
      main.querySelector("span")!.textContent = "Updated formula text";
      main.insertAdjacentHTML("beforeend", "<p>Updated visible prose.</p>");
      await vi.advanceTimersByTimeAsync(1200);
      expect(portPosts).toMatchObject([{ type: "translate", paragraphs: [{ text: "Updated visible prose." }] }]);
      expect(JSON.stringify(portPosts)).not.toContain("formula");
    } finally {
      controller.destroy();
    }
  });

  it("rescans a drawer when it gains a box without clearing aria-hidden", async () => {
    vi.useFakeTimers();
    const text = "This drawer becomes readable when it expands.";
    document.body.innerHTML = `<div aria-hidden="true"><p>${text}</p></div>`;
    const drawer = document.querySelector("div")!;
    const controller = new TranslationController(config(), {
      ...generalRule, isTranslateTitle: false,
    });
    try {
      controller.start("whole");
      await vi.advanceTimersByTimeAsync(150);
      expect(portPosts).toHaveLength(0);

      drawer.getBoundingClientRect = () => new DOMRect(0, 0, 400, 80);
      drawer.classList.add("expanded");
      await vi.advanceTimersByTimeAsync(200);
      expect(portPosts).toMatchObject([{ type: "translate", paragraphs: [{ text }] }]);
    } finally {
      controller.destroy();
    }
  });

  it("rescans hidden elements when revealed, strips/restores <option> label, handles <body> swap, dynamic <title>, data-imt-mode, and retryAllFailed", async () => {
    vi.useFakeTimers();
    document.title = "Initial Page Title";
    document.body.innerHTML = `
      <article>
        <p id="fail-me">This paragraph will fail first and then retry cleanly.</p>
        <div id="hidden-box" style="display: none"><p>Revealed hidden tab content text.</p></div>
        <select><option id="opt" value="en" label="English Language">English Language</option></select>
      </article>`;
    const controller = new TranslationController(config(), {
      ...generalRule,
      isTranslateTitle: true,
    });
    try {
      controller.start("whole");
      expect(document.documentElement.getAttribute("data-imt-mode")).toBe("dual");
      await vi.advanceTimersByTimeAsync(150);

      const getTranslateReqs = () =>
        portPosts.filter(
          (
            item,
          ): item is {
            type: "translate";
            requestId: string;
            paragraphs: Array<{ id: string; text: string }>;
          } => (item as { type?: string }).type === "translate",
        );

      const req1 = getTranslateReqs()[0]!;
      const failPara = req1.paragraphs.find((p) => p.text.includes("fail first"))!;
      const optPara = req1.paragraphs.find((p) => p.text === "English Language")!;
      const titlePara = req1.paragraphs.find((p) => p.text === "Initial Page Title")!;

      portListeners[0]?.({
        type: "translateResult",
        requestId: req1.requestId,
        results: [
          {
            id: failPara.id,
            error: { code: "NETWORK", message: "offline", retryable: true },
          },
          { id: optPara.id, text: "英语" },
          { id: titlePara.id, text: "初始标题" },
        ],
        done: true,
      });

      // Redundant <option label> must be cleared on render.
      const optEl = document.getElementById("opt")!;
      expect(optEl.hasAttribute("label")).toBe(false);

      // retryAllFailed re-queues failed paragraphs.
      const countBeforeRetry = getTranslateReqs().length;
      controller.retryAllFailed();
      await vi.advanceTimersByTimeAsync(50);
      expect(getTranslateReqs().length).toBe(countBeforeRetry + 1);
      expect(getTranslateReqs().at(-1)?.paragraphs.map((p) => p.id)).toEqual([
        failPara.id,
      ]);

      // data-imt-mode syncs with setMode.
      controller.setMode("translation");
      expect(document.documentElement.getAttribute("data-imt-mode")).toBe(
        "translation",
      );

      // Revealing hidden container triggers rescan & queues its text.
      const hiddenBox = document.getElementById("hidden-box") as HTMLElement;
      hiddenBox.style.display = "block";
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(200);
      const allTexts = getTranslateReqs().flatMap((r) =>
        r.paragraphs.map((p) => p.text),
      );
      expect(allTexts).toContain("Revealed hidden tab content text.");

      // Dynamic SPA <title> update triggers re-translation without clobbering new title.
      document.title = "Updated SPA Title";
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(50);
      expect(document.title).toBe("Updated SPA Title");
      const titleTexts = getTranslateReqs().flatMap((r) =>
        r.paragraphs.map((p) => p.text),
      );
      expect(titleTexts).toContain("Updated SPA Title");

      // <body> replacement (Turbo/HTMX) re-attaches observer and rescans new body.
      const nextBody = document.createElement("body");
      nextBody.innerHTML = "<article><p>Fresh body swapped by Turbo navigation.</p></article>";
      document.body.replaceWith(nextBody);
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(200);
      const swappedTexts = getTranslateReqs().flatMap((r) =>
        r.paragraphs.map((p) => p.text),
      );
      expect(swappedTexts).toContain("Fresh body swapped by Turbo navigation.");

      // removeAll cleans data-imt-mode and restores stripped option labels.
      controller.removeAll();
      expect(document.documentElement.hasAttribute("data-imt-mode")).toBe(false);
      expect(optEl.getAttribute("label")).toBe("English Language");
    } finally {
      controller.destroy();
    }
  });

  it("enriches context & glossary via analyzePageContext and merges TranslateResultMessage.newTerms across batches", async () => {
    vi.useFakeTimers();
    sendMessageImpl.fn = (message: unknown) => {
      const msg = message as { type?: string };
      if (msg.type === "analyzePageContext") {
        return {
          summary: "AI technical overview of compiler IR.",
          styleGuide: "Use concise Chinese engineering terminology.",
          terms: [{ k: "SSA", v: "静态单赋值" }],
        };
      }
      return undefined;
    };
    document.body.innerHTML = `
      <article>
        <p id="p1">First paragraph discussing SSA optimization passes in compilers.</p>
      </article>`;
    const aiCfg = {
      ...config(),
      service: "openai-compatible",
      aiContextEnhancement: true,
    };
    const controller = new TranslationController(aiCfg, {
      ...generalRule,
      isTranslateTitle: false,
    });
    try {
      controller.start("main");
      await vi.advanceTimersByTimeAsync(150);

      const getReqs = () =>
        portPosts.filter(
          (
            item,
          ): item is {
            type: "translate";
            requestId: string;
            paragraphs: Array<{ id: string; text: string }>;
            glossary?: Array<{ k: string; v: string }>;
            context?: { title?: string; summary?: string };
          } => (item as { type?: string }).type === "translate",
        );

      const req1 = getReqs()[0]!;
      expect(req1.context?.summary).toContain("AI technical overview");
      expect(req1.glossary).toContainEqual({ k: "SSA", v: "静态单赋值" });

      // Background returns newTerms on batch 1 -> batch 2 receives them!
      portListeners[0]?.({
        type: "translateResult",
        requestId: req1.requestId,
        results: [{ id: req1.paragraphs[0]!.id, text: "第一段讨论编译器中的静态单赋值优化。" }],
        newTerms: [{ k: "CFG", v: "控制流图" }],
        done: true,
      });

      const p2 = document.createElement("p");
      p2.textContent = "Second paragraph explaining CFG construction after SSA.";
      document.querySelector("article")!.append(p2);
      await vi.advanceTimersByTimeAsync(250);

      const req2 = getReqs()[1]!;
      expect(req2.glossary).toContainEqual({ k: "SSA", v: "静态单赋值" });
      expect(req2.glossary).toContainEqual({ k: "CFG", v: "控制流图" });
    } finally {
      controller.destroy();
    }
  });

  it("never sends password or other excluded controls through the input shortcut", () => {
    const controller = new TranslationController(config(), generalRule);
    try {
      for (const type of ["password", "email", "number"]) {
        const input = document.createElement("input");
        input.type = type;
        input.value = "1234";
        document.body.append(input);
        input.focus();
        controller.translateActiveInput();
      }
      expect(portPosts).toHaveLength(0);
    } finally {
      controller.destroy();
    }
  });

  it.each(["edit", "focus", "newer request"])(
    "discards a stale input shortcut response after %s",
    async (change) => {
      const field = document.createElement("textarea");
      const other = document.createElement("input");
      document.body.append(field, other);
      field.value = "First draft";
      field.focus();
      const controller = new TranslationController(config(), generalRule);
      try {
        controller.translateActiveInput();
        const request = portPosts[0] as {
          requestId: string;
          paragraphs: Array<{ id: string }>;
        };
        if (change === "edit") field.value = "Updated draft";
        if (change === "focus") other.focus();
        if (change === "newer request") controller.translateActiveInput();
        const draft = field.value;
        const focused = document.activeElement;
        portListeners[0]!({
          type: "translateResult",
          requestId: request.requestId,
          results: [{ id: request.paragraphs[0]!.id, text: "过期译文" }],
          done: true,
        });
        await Promise.resolve();
        expect(document.activeElement).toBe(focused);
        expect(field.value).toBe(draft);
      } finally {
        controller.destroy();
      }
    },
  );

  it("writes translated active input via writeTranslatedTextToField supporting dual mode", async () => {
    vi.useFakeTimers();
    const input = document.createElement("textarea");
    input.value = "Hello world from composer";
    document.body.append(input);
    input.focus();

    const cfg = {
      ...config(),
      input: { ...config().input, mode: "dual" as const, targetLanguage: "zh-CN" as const },
    };
    const controller = new TranslationController(cfg, generalRule);
    try {
      controller.translateActiveInput();
      const req = portPosts.find(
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
        requestId: req.requestId,
        results: [{ id: req.paragraphs[0]!.id, text: "来自编辑器的你好世界" }],
        done: true,
      });
      await Promise.resolve();
      await Promise.resolve();
      expect(input.value).toBe("Hello world from composer\n来自编辑器的你好世界");
    } finally {
      controller.destroy();
    }
  });

  it("supports recursive frame-sync broadcasts (including Shadow DOM iframes), bailout checks, and effective URL resolution", () => {
    // 1. Recursive frame-sync: intermediate frame receives from parent and re-broadcasts to child + shadow iframe.
    const host = document.createElement("frame-host");
    const shadow = host.attachShadow({ mode: "open" });
    const shadowIframe = document.createElement("iframe");
    shadow.append(shadowIframe);
    const directIframe = document.createElement("iframe");
    document.body.append(directIframe, host);

    const directPost = vi.spyOn(directIframe.contentWindow!, "postMessage").mockImplementation(() => undefined);
    const shadowPost = vi.fn();
    Object.defineProperty(shadowIframe, "contentWindow", {
      configurable: true,
      value: { postMessage: shadowPost },
    });

    let midListener: ((event: MessageEvent<unknown>) => void) | undefined;
    const parentWin = { postMessage: vi.fn() };
    const topWin = { postMessage: vi.fn() };
    const midWindow = {
      top: topWin,
      parent: parentWin,
      document,
      addEventListener: vi.fn((_name: string, cb: (event: MessageEvent<unknown>) => void) => {
        midListener = cb;
      }),
      removeEventListener: vi.fn(),
    } as unknown as Window;

    const onMidCmd = vi.fn();
    const midSync = createFrameSync(midWindow, onMidCmd);
    midListener?.({
      data: {
        channel: "imt:page-controller",
        kind: "command",
        command: "retryAllFailed",
      },
      source: parentWin,
    } as unknown as MessageEvent<unknown>);

    expect(onMidCmd).toHaveBeenCalledWith("retryAllFailed");
    expect(directPost).toHaveBeenCalledWith(
      expect.objectContaining({ command: "retryAllFailed" }),
      "*",
    );
    expect(shadowPost).toHaveBeenCalledWith(
      expect.objectContaining({ command: "retryAllFailed" }),
      "*",
    );
    midSync.dispose();

    // 2. Bailout checks for Cloudflare challenge, OAuth, ad/payment hosts, and 1x1 hidden frameElement.
    expect(
      shouldBailoutFrame({
        top: {},
        location: { href: "https://example.com/cdn-cgi/challenge-platform/h/b", hostname: "example.com" },
      } as unknown as Window),
    ).toBe(true);
    expect(
      shouldBailoutFrame({
        top: {},
        location: { href: "https://challenges.cloudflare.com/turnstile", hostname: "challenges.cloudflare.com" },
      } as unknown as Window),
    ).toBe(true);
    expect(
      shouldBailoutFrame({
        top: {},
        location: { href: "https://js.stripe.com/v3/controller.html", hostname: "js.stripe.com" },
      } as unknown as Window),
    ).toBe(true);
    expect(
      shouldBailoutFrame({
        top: {},
        location: { href: "https://login.dingtalk.com/oauth2", hostname: "login.dingtalk.com" },
      } as unknown as Window),
    ).toBe(true);
    expect(
      shouldBailoutFrame({
        top: {},
        location: { href: "https://article.example.com/embed", hostname: "article.example.com" },
        frameElement: { clientWidth: 1, clientHeight: 1 },
      } as unknown as Window),
    ).toBe(true);
    expect(
      shouldBailoutFrame({
        top: {},
        location: { href: "https://article.example.com/embed", hostname: "article.example.com" },
        frameElement: { clientWidth: 640, clientHeight: 480 },
      } as unknown as Window),
    ).toBe(false);

    // 3. Effective URL resolution for about:blank / srcdoc / blob: child frames.
    expect(
      resolveEffectiveFrameUrl(
        {
          location: { href: "about:srcdoc", ancestorOrigins: ["https://docs.example.com"] },
          parent: { location: { href: "https://docs.example.com/guide" } },
        } as unknown as Window,
        { referrer: "" } as Document,
      ),
    ).toBe("https://docs.example.com/guide");
    expect(
      resolveEffectiveFrameUrl(
        {
          location: { href: "about:blank" },
          parent: null,
        } as unknown as Window,
        { referrer: "https://news.example.com/story" } as Document,
      ),
    ).toBe("https://news.example.com/story");
  });

  it("preserves <article><header><h1> and <footer> inside mainTarget, supports restoreParagraph, injects themes.css into adopted iframes, shares one ResizeObserver, and attaches title observer after head insertion", async () => {
    vi.useFakeTimers();
    let resizeObserverInstances = 0;
    const observedByResize: Element[] = [];
    class FakeResizeObserver {
      constructor(private readonly cb: ResizeObserverCallback) {
        resizeObserverInstances += 1;
      }
      observe(el: Element): void {
        observedByResize.push(el);
      }
      unobserve(): void {}
      disconnect(): void {}
      trigger(el: Element): void {
        this.cb(
          [{ target: el, contentRect: { width: 100, height: 20 } } as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      }
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver as unknown as typeof ResizeObserver);

    try {
      document.body.innerHTML = `
        <article id="story">
          <header><h1>Short Article Title</h1></header>
          <nav><a href="/1">Step 1</a><a href="/2">Step 2</a></nav>
          <p id="body-p">This is the main body paragraph with enough English words for translation.</p>
          <footer><p>Written by Staff</p></footer>
        </article>
        <div id="h1" style="display: none"><p>Hidden panel one.</p></div>
        <div id="h2" style="display: none"><p>Hidden panel two.</p></div>`;
      const iframe = document.createElement("iframe");
      document.body.append(iframe);
      const iframeDoc = iframe.contentDocument!;
      iframeDoc.body.innerHTML = "<p>Adopted iframe paragraph needing themes.css.</p>";

      const cfgWithCss = {
        ...config(),
        globalCustomCss: ".adopted-iframe-theme { color: blue; }",
      };
      const controller = new TranslationController(cfgWithCss, {
        ...generalRule,
        isTranslateTitle: true,
      });
      try {
        controller.start("main");
        await vi.advanceTimersByTimeAsync(150);

        // Only ONE shared ResizeObserver must be constructed for multiple hidden elements.
        expect(resizeObserverInstances).toBe(1);
        expect(observedByResize.length).toBeGreaterThanOrEqual(2);

        // Adopted iframe must receive styles via injectStyles(iframeDoc, extraCss).
        const iframeStyle = iframeDoc.querySelector('style[data-imt="style"]');
        expect(iframeStyle?.textContent).toContain(".adopted-iframe-theme");

        const req = portPosts.find(
          (
            item,
          ): item is {
            type: "translate";
            requestId: string;
            paragraphs: Array<{ id: string; text: string }>;
          } => (item as { type?: string }).type === "translate",
        )!;
        const texts = req.paragraphs.map((p) => p.text);
        expect(texts).toContain("Short Article Title");
        expect(texts).toContain("Written by Staff");
        expect(texts).not.toContain("Step 1");

        // Render and verify restoreParagraph cleans only the targeted container & updates state.
        portListeners[0]?.({
          type: "translateResult",
          requestId: req.requestId,
          results: req.paragraphs.map(({ id }) => ({ id, text: "已译内容" })),
          done: true,
        });
        const bodyP = document.getElementById("body-p")!;
        expect(bodyP.querySelector('[data-imt="target"]')).not.toBeNull();
        const totalBeforeRestore = controller.state().total;
        controller.restoreParagraph(bodyP);
        expect(bodyP.querySelector('[data-imt="target"]')).toBeNull();
        expect(controller.state().total).toBe(totalBeforeRestore - 1);

        // Adding a <title> dynamically when none existed at init must attach the title observer.
        const titleEl = document.createElement("title");
        titleEl.textContent = "Late Head Title";
        document.head.append(titleEl);
        await Promise.resolve();
        await vi.advanceTimersByTimeAsync(50);
        titleEl.textContent = "Updated Late Title";
        await Promise.resolve();
        await vi.advanceTimersByTimeAsync(50);
        const allSent = portPosts
          .filter((m): m is { type: "translate"; paragraphs: Array<{ text: string }> } => (m as { type?: string }).type === "translate")
          .flatMap((m) => m.paragraphs.map((p) => p.text));
        expect(allSent).toContain("Updated Late Title");
      } finally {
        controller.destroy();
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("handles Cloudflare wide-row buttons, root .notranslate shells, immediate->viewport toggle, Cloudflare bailout pathname, Yahoo/txt rules, SPA URL mode switch, and updateRule mutation exclusions", async () => {
    vi.useFakeTimers();

    // 1. Wide list-row buttons (e.g. Cloudflare policy rows) are NOT skipped as short buttons,
    //    and adjacent child text nodes separate words cleanly.
    const wideBtn = document.createElement("button");
    wideBtn.innerHTML = "<span>Start from scratch</span><span>Custom</span>";
    vi.spyOn(wideBtn, "getBoundingClientRect").mockReturnValue({
      width: 778,
      height: 42,
      top: 0,
      left: 0,
      right: 778,
      bottom: 42,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    expect(isShortInteractiveButton(wideBtn)).toBe(false);

    const multiWordBtn = document.createElement("button");
    multiWordBtn.innerHTML = "<span>Create additional tokens</span><span>1 permission</span>";
    expect(isShortInteractiveButton(multiWordBtn)).toBe(false);

    const compactBtn = document.createElement("button");
    compactBtn.textContent = "Reply";
    vi.spyOn(compactBtn, "getBoundingClientRect").mockReturnValue({
      width: 64,
      height: 32,
      top: 0,
      left: 0,
      right: 64,
      bottom: 32,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    expect(isShortInteractiveButton(compactBtn)).toBe(true);

    // 2. Cloudflare bailout only matches pathname, not query strings.
    expect(
      shouldBailoutFrame({
        location: {
          href: "https://example.com/search?q=/cdn-cgi/challenge-platform/",
          hostname: "example.com",
          pathname: "/search",
        },
        top: undefined,
      } as unknown as Window),
    ).toBe(false);
    expect(
      shouldBailoutFrame({
        location: {
          href: "https://example.com/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1",
          hostname: "example.com",
          pathname: "/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1",
        },
        top: undefined,
      } as unknown as Window),
    ).toBe(true);

    // 3. Root .notranslate wrappers (#app/#root/#__next) unlock in both main and whole modes.
    for (const rootId of ["app", "root", "__next"]) {
      document.body.innerHTML = `<div id="${rootId}" class="notranslate"><p>SPA root content paragraph.</p></div>`;
      const raw = matchRule("https://unlisted-spa.example/");
      const resolved = applySelectorCandidates(raw, document);
      expect(extractParagraphs(document.body, resolved).map((p) => p.text)).toEqual([
        "SPA root content paragraph.",
      ]);
    }

    // 4. Yahoo rule does not treat <body> as pre-like, and v1-txt does not exclude all body mutations.
    const yahooRule = matchRule("https://news.yahoo.com/story");
    expect(yahooRule.likePreSelectors ?? []).not.toContain("body");
    const txtRule = matchRule("https://example.com/notes.txt");
    expect(txtRule.mutationExcludeSelectors ?? []).not.toContain("body");

    // 5. Disabling immediate recreates viewport observer; SPA URL mode change re-applies rendered mode;
    //    updateRule() syncs mutationExcludeSelectors.
    const prevHref = window.location.href;
    window.history.replaceState({}, "", "/page-a");
    document.body.innerHTML = '<p id="spa-p">First visible English paragraph.</p><div class="ignore"></div>';
    const baseCfg: Config = {
      ...config(),
      translateToPageEndImmediately: true,
      translationMode: "dual",
      translationModeUrlPattern: {
        translationMatches: ["*/page-b*"],
        dualMatches: [],
      },
    };
    const ctrl = new TranslationController(baseCfg, { ...generalRule, isTranslateTitle: false });
    try {
      ctrl.start("whole");
      await vi.advanceTimersByTimeAsync(150);
      const req1 = portPosts.find(
        (m): m is { type: "translate"; requestId: string; paragraphs: Array<{ id: string }> } =>
          (m as { type?: string }).type === "translate",
      )!;
      portListeners[0]?.({
        type: "translateResult",
        requestId: req1.requestId,
        results: req1.paragraphs.map(({ id }) => ({ id, text: "第一段译文" })),
        done: true,
      });
      expect(document.documentElement.getAttribute("data-imt-mode")).toBe("dual");

      // Navigate to /page-b (translation-only URL pattern) & disable immediate translation.
      window.history.replaceState({}, "", "/page-b");
      ctrl.update(
        { ...baseCfg, translateToPageEndImmediately: false },
        { ...generalRule, isTranslateTitle: false },
      );
      expect(document.documentElement.getAttribute("data-imt-mode")).toBe("translation");
      expect(document.getElementById("spa-p")?.textContent).toBe("第一段译文");

      // After disabling immediate, viewport observer must be recreated and dispatch newly added paragraphs.
      portPosts.length = 0;
      const p2 = document.createElement("p");
      p2.textContent = "Second dynamically appended paragraph.";
      document.body.append(p2);
      await vi.advanceTimersByTimeAsync(400);
      const sentAfterToggle = portPosts
        .filter((m): m is { type: "translate"; paragraphs: Array<{ text: string }> } => (m as { type?: string }).type === "translate")
        .flatMap((m) => m.paragraphs.map((p) => p.text));
      expect(sentAfterToggle).toContain("Second dynamically appended paragraph.");

      // updateRule() reinstalls mutation observer with new mutationExcludeSelectors.
      portPosts.length = 0;
      ctrl.updateRule({
        ...generalRule,
        isTranslateTitle: false,
        mutationExcludeSelectors: [".ignore"],
      });
      const ignoredP = document.createElement("p");
      ignoredP.textContent = "Ignored mutation text inside excluded container.";
      document.querySelector(".ignore")!.append(ignoredP);
      await vi.advanceTimersByTimeAsync(400);
      const sentIgnored = portPosts
        .filter((m): m is { type: "translate"; paragraphs: Array<{ text: string }> } => (m as { type?: string }).type === "translate")
        .flatMap((m) => m.paragraphs.map((p) => p.text));
      expect(sentIgnored).not.toContain("Ignored mutation text inside excluded container.");
    } finally {
      ctrl.destroy();
      window.history.replaceState({}, "", prevHref);
    }
  });
});
