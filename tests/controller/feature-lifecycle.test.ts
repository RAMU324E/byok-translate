import { afterEach, describe, expect, it, vi } from "vitest";

const messageListeners = new Set<(message: unknown) => unknown>();
const featureSpies = vi.hoisted(() => ({
  floatBallDispose: vi.fn(),
  floatBallRefresh: vi.fn(),
  floatBallInit: vi.fn(),
  isFloatBallHiddenForCurrentPage: vi.fn(() => false),
  mangaDispose: vi.fn(),
  mangaInit: vi.fn(),
  subtitlesDispose: vi.fn(),
  subtitlesInit: vi.fn(),
  hoverDispose: vi.fn(),
  hoverInit: vi.fn(),
  selectionInit: vi.fn(() => vi.fn()),
  inputInit: vi.fn(() => vi.fn()),
  aiWritingInit: vi.fn(() => vi.fn()),
  arxivInit: vi.fn(() => vi.fn()),
  searchInit: vi.fn(() => vi.fn()),
  sendToBackground: vi.fn(),
}));

const browserMock = vi.hoisted(() => ({
  runtime: {
    sendMessage: vi.fn(async () => ({})),
    onMessage: {
      addListener: vi.fn((listener: (message: unknown) => unknown) =>
        messageListeners.add(listener),
      ),
      removeListener: vi.fn((listener: (message: unknown) => unknown) =>
        messageListeners.delete(listener),
      ),
    },
    connect: vi.fn(() => ({
      postMessage: vi.fn(),
      disconnect: vi.fn(),
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      onDisconnect: { addListener: vi.fn(), removeListener: vi.fn() },
    })),
  },
}));

vi.mock("webextension-polyfill", () => ({ default: browserMock }));
vi.mock("../../src/shared/messages", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/shared/messages")>();
  return {
    ...actual,
    sendToBackground: featureSpies.sendToBackground,
  };
});
vi.mock("../../src/content/features/float-ball", () => ({
  init: featureSpies.floatBallInit,
  isFloatBallHiddenForCurrentPage: featureSpies.isFloatBallHiddenForCurrentPage,
}));
vi.mock("../../src/content/features/manga", () => ({
  initManga: featureSpies.mangaInit,
}));
vi.mock("../../src/content/features/subtitle", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/content/features/subtitle")>();
  return {
    ...actual,
    initSubtitles: featureSpies.subtitlesInit,
  };
});
vi.mock("../../src/content/features/hover-translate", () => ({
  init: featureSpies.hoverInit,
}));
vi.mock("../../src/content/features/selection-translate", () => ({
  init: featureSpies.selectionInit,
}));
vi.mock("../../src/content/features/input-translate", () => ({
  init: featureSpies.inputInit,
}));
vi.mock("../../src/content/features/ai-writing", () => ({
  init: featureSpies.aiWritingInit,
}));
vi.mock("../../src/content/features/arxiv-helper", () => ({
  init: featureSpies.arxivInit,
}));
vi.mock("../../src/content/features/search-enhancement", () => ({
  init: featureSpies.searchInit,
}));

import { init } from "../../src/content/controller";
import type { FeatureContext } from "../../src/content/features/context";
import { DEFAULT_SUBTITLE_CONFIG } from "../../src/shared/subtitle-types";
import type { Config, Rule } from "../../src/shared/types";

function makeConfig(overrides: Partial<Config> = {}): Config {
  return {
    version: 1,
    targetLanguage: "zh-CN",
    sourceLanguage: "auto",
    translationMode: "dual",
    theme: "none",
    uiTheme: "system",
    service: "mock",
    promptPreset: "general",
    services: {},
    shortcuts: {},
    alwaysTranslateSites: [],
    neverTranslateSites: [],
    alwaysTranslateLangs: [],
    neverTranslateLangs: [],
    glossaries: [],
    userRules: [],
    uiLanguage: "zh-CN",
    input: {
      enabled: true,
      trigger: "//",
      triggerMode: "both",
      startingTriggerKey: "/",
      trailingTriggerKey: " ",
      trailingTriggerCount: 3,
      trailingTriggerTimeoutMs: 1500,
      languageAliases: {},
      showTargetBar: true,
      autoTargetLanguage: true,
    },
    hover: { enabled: true, holdKey: "Alt" },
    selection: {
      enabled: true,
      dictionary: true,
      autoRead: false,
      triggerMode: "icon-hover",
      enabledPatterns: [],
      voiceByLanguage: {},
    },
    floatBall: { enabled: true, position: "right" },
    subtitle: { ...DEFAULT_SUBTITLE_CONFIG },
    manga: {
      enabled: true,
      visionService: "mock",
      direction: "auto",
      fontFamily: "default",
      customFont: "",
      fontScale: 1,
      preloadScreens: "1",
      concurrency: 2,
      cpuThreads: 0,
      glossary: "",
      customSites: "",
      debugFileLog: false,
      upscaleModel: "off",
    },
    pdf: { interceptLinks: true, mode: "dual", theme: "none" },
    sidePanel: { enabled: true, historyLimit: 50 },
    aiWriting: {
      enabled: true,
      prompts: { summarize: "", polish: "", translate: "", suggestions: "" },
    },
    translationModeUrlPattern: { dualMatches: [], translationMatches: [] },
    translationModeLanguagePattern: { dualMatches: [], translationMatches: [] },
    translationThemePatterns: {},
    translateMainOnly: true,
    translateWholePageControls: false,
    translateToPageEndImmediately: false,
    immediateTranslationConcurrency: 3,
    translationMask: false,
    enableEditTranslation: false,
    hoverTranslateDirectly: false,
    videoSubtitlePreTranslation: true,
    mainFrameMinTextCount: 50,
    contextWordLimit: 80,
    globalCustomCss: "",
    remoteRules: [],
    searchEnhancement: { enabled: true },
    cache: { enabled: true, maxAgeDays: 7 },
    ...overrides,
  };
}

const defaultRule: Rule = {
  id: "general",
  matches: ["<all_urls>"],
};

async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  messageListeners.clear();
  vi.clearAllMocks();
});

describe("content controller feature lifecycle", () => {
  it("preserves manga, subtitles, and floatBall across unrelated configChanged broadcasts and refreshes floatBall in place", async () => {
    let latestMangaCtx: FeatureContext | undefined;
    let latestSubtitleCtx: FeatureContext | undefined;
    featureSpies.floatBallInit.mockImplementation(() => {
      const dispose = (() => featureSpies.floatBallDispose()) as (() => void) & {
        refresh?: () => void;
      };
      dispose.refresh = () => featureSpies.floatBallRefresh();
      return dispose;
    });
    featureSpies.mangaInit.mockImplementation((ctx: FeatureContext) => {
      latestMangaCtx = ctx;
      return () => featureSpies.mangaDispose();
    });
    featureSpies.subtitlesInit.mockImplementation((ctx: FeatureContext) => {
      latestSubtitleCtx = ctx;
      return () => featureSpies.subtitlesDispose();
    });
    featureSpies.hoverInit.mockImplementation(() => () =>
      featureSpies.hoverDispose(),
    );

    const initialConfig = makeConfig();
    featureSpies.sendToBackground.mockImplementation(
      async (msg: { type: string }) => {
        if (msg.type === "getConfig") return initialConfig;
        if (msg.type === "getRule") return defaultRule;
        return {};
      },
    );

    const disposeController = await init();
    expect(featureSpies.floatBallInit).toHaveBeenCalledTimes(1);
    expect(featureSpies.mangaInit).toHaveBeenCalledTimes(1);
    expect(featureSpies.subtitlesInit).toHaveBeenCalledTimes(1);
    expect(featureSpies.hoverInit).toHaveBeenCalledTimes(1);

    // Cross-tab mode toggle + unrelated site list change + hover toggle
    const updatedConfig = makeConfig({
      translationMode: "translation",
      uiTheme: "dark",
      alwaysTranslateSites: ["other-tab.example"],
      neverTranslateSites: ["unrelated.example"],
      hover: { enabled: false, holdKey: "Alt" },
    });
    for (const listener of messageListeners) {
      listener({ type: "configChanged", config: updatedConfig });
    }
    await flushMicrotasks();

    // Manga, subtitles, and floatBall MUST NOT be disposed or recreated
    expect(featureSpies.mangaDispose).not.toHaveBeenCalled();
    expect(featureSpies.mangaInit).toHaveBeenCalledTimes(1);
    expect(featureSpies.subtitlesDispose).not.toHaveBeenCalled();
    expect(featureSpies.subtitlesInit).toHaveBeenCalledTimes(1);
    expect(featureSpies.floatBallDispose).not.toHaveBeenCalled();
    expect(featureSpies.floatBallInit).toHaveBeenCalledTimes(1);
    expect(featureSpies.floatBallRefresh).toHaveBeenCalledTimes(1);

    // Live context getters expose the updated config without remounting
    expect(latestMangaCtx?.config.translationMode).toBe("translation");
    expect(latestSubtitleCtx?.config.uiTheme).toBe("dark");

    // Hover changed, so only hover remounts
    expect(featureSpies.hoverDispose).toHaveBeenCalledTimes(1);
    expect(featureSpies.hoverInit).toHaveBeenCalledTimes(2);

    // Adding the CURRENT host to neverTranslateSites remounts ONLY subtitles immediately
    const neverCurrentHostConfig = makeConfig({
      translationMode: "translation",
      neverTranslateSites: [window.location.hostname],
    });
    for (const listener of messageListeners) {
      listener({ type: "configChanged", config: neverCurrentHostConfig });
    }
    await flushMicrotasks();

    expect(featureSpies.subtitlesDispose).toHaveBeenCalledTimes(1);
    expect(featureSpies.subtitlesInit).toHaveBeenCalledTimes(2);
    expect(featureSpies.mangaDispose).not.toHaveBeenCalled();
    expect(featureSpies.floatBallDispose).not.toHaveBeenCalled();

    // Changing floatBall position remounts ONLY floatBall
    const movedDockConfig = makeConfig({
      translationMode: "translation",
      neverTranslateSites: [window.location.hostname],
      floatBall: { enabled: true, position: "left" },
    });
    for (const listener of messageListeners) {
      listener({ type: "configChanged", config: movedDockConfig });
    }
    await flushMicrotasks();

    expect(featureSpies.floatBallDispose).toHaveBeenCalledTimes(1);
    expect(featureSpies.floatBallInit).toHaveBeenCalledTimes(2);
    expect(featureSpies.mangaDispose).not.toHaveBeenCalled();
    expect(featureSpies.subtitlesDispose).toHaveBeenCalledTimes(1);

    // Changing manga.customSites remounts ONLY manga
    const customMangaConfig = makeConfig({
      translationMode: "translation",
      neverTranslateSites: [window.location.hostname],
      floatBall: { enabled: true, position: "left" },
      manga: { ...initialConfig.manga, customSites: "custom-manga.example" },
    });
    for (const listener of messageListeners) {
      listener({ type: "configChanged", config: customMangaConfig });
    }
    await flushMicrotasks();

    expect(featureSpies.mangaDispose).toHaveBeenCalledTimes(1);
    expect(featureSpies.mangaInit).toHaveBeenCalledTimes(2);
    expect(featureSpies.floatBallDispose).toHaveBeenCalledTimes(1);
    expect(featureSpies.subtitlesDispose).toHaveBeenCalledTimes(1);

    // Changing service or subtitle styles remounts selection, input, and subtitles live
    const selectionBefore = featureSpies.selectionInit.mock.calls.length;
    const inputBefore = featureSpies.inputInit.mock.calls.length;
    const serviceChangedConfig = makeConfig({
      translationMode: "translation",
      neverTranslateSites: [window.location.hostname],
      floatBall: { enabled: true, position: "left" },
      manga: { ...initialConfig.manga, customSites: "custom-manga.example" },
      service: "google",
    });
    for (const listener of messageListeners) {
      listener({ type: "configChanged", config: serviceChangedConfig });
    }
    await flushMicrotasks();

    expect(featureSpies.selectionInit.mock.calls.length).toBe(
      selectionBefore + 1,
    );
    expect(featureSpies.inputInit.mock.calls.length).toBe(inputBefore + 1);
    expect(featureSpies.subtitlesInit).toHaveBeenCalledTimes(3);

    // Same-host SPA chapter navigation (e.g. Suwayomi /chapter/13 -> /chapter/14)
    // must NOT tear down or remount manga / floatBall (prevents cross-chapter blink & orphan state).
    const origHref = window.location.href;
    const mangaDisposeBefore = featureSpies.mangaDispose.mock.calls.length;
    const mangaInitBefore = featureSpies.mangaInit.mock.calls.length;
    const fbDisposeBefore = featureSpies.floatBallDispose.mock.calls.length;
    const fbInitBefore = featureSpies.floatBallInit.mock.calls.length;
    try {
      window.history.replaceState({}, "", "/manga/7508/chapter/14");
      for (const listener of messageListeners) {
        listener({ type: "configChanged", config: serviceChangedConfig });
      }
      await flushMicrotasks();
      expect(featureSpies.mangaDispose).toHaveBeenCalledTimes(mangaDisposeBefore);
      expect(featureSpies.mangaInit).toHaveBeenCalledTimes(mangaInitBefore);
      expect(featureSpies.floatBallDispose).toHaveBeenCalledTimes(fbDisposeBefore);
      expect(featureSpies.floatBallInit).toHaveBeenCalledTimes(fbInitBefore);

      // Revisiting a pathname previously hidden via per-page hide must remount floatBall
      featureSpies.isFloatBallHiddenForCurrentPage.mockReturnValue(true);
      window.history.replaceState({}, "", "/hidden-page");
      for (const listener of messageListeners) {
        listener({ type: "configChanged", config: serviceChangedConfig });
      }
      await flushMicrotasks();
      expect(featureSpies.floatBallDispose).toHaveBeenCalledTimes(fbDisposeBefore + 1);
      expect(featureSpies.floatBallInit).toHaveBeenCalledTimes(fbInitBefore + 1);
      expect(featureSpies.mangaDispose).toHaveBeenCalledTimes(mangaDisposeBefore);
    } finally {
      featureSpies.isFloatBallHiddenForCurrentPage.mockReturnValue(false);
      window.history.replaceState({}, "", origHref);
    }

    disposeController();
  });
});
