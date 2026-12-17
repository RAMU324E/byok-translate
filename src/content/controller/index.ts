import browser from "webextension-polyfill";

import {
  applySelectorCandidates,
  hasSelectorCandidates,
} from "../../background/rules/merge";
import { isBlockedSiteUrl } from "../../shared/blocked-sites";
import type {
  ControllerCommandMessage,
  PageCommandId,
  PageTranslationState,
  PageTranslationStateMessage,
} from "../../shared/j-types";
import { detectLang, normalizeLang } from "../../shared/lang";
import {
  connectTranslatePort,
  sendToBackground,
  type ContentTranslatePort,
  type Msg,
  type TranslatePortMessage,
  type TranslateResultMessage,
} from "../../shared/messages";
import { resolvePromptPreset } from "../../shared/prompt-presets";
import type { Config, Rule } from "../../shared/types";
import type { FeatureContext } from "../features/context";
import {
  init as initFloatBall,
  isFloatBallHiddenForCurrentPage,
} from "../features/float-ball";
import { init as initHoverTranslation } from "../features/hover-translate";
import { init as initInputTranslation } from "../features/input-translate";
import { init as initSelectionTranslation } from "../features/selection-translate";
import { init as initAiWriting } from "../features/ai-writing";
import { init as initArxivHelper } from "../features/arxiv-helper";
import { init as initSearchEnhancement } from "../features/search-enhancement";
import { initManga } from "../features/manga";
import {
  initSubtitles,
  isChineseTargetLanguage,
  matchesSubtitleSiteList,
} from "../features/subtitle";
import { detectPageLanguageEnhanced } from "../extract/language";
import { onUrlChange } from "../observe/url-change";
import { isPageCommandId, runPageCommand } from "./commands";
import { createFrameSync, frameHasEnoughText } from "./frame-sync";
import { controllerT, setUiLocaleOverride } from "./i18n";
import { mergePageStates } from "./page-state";
import { glossaryForDomain } from "./patterns";
import { TranslationController } from "./translation-controller";

export { TranslationController } from "./translation-controller";
export * from "./commands";

export interface ImtPhase3DebugState {
  readonly version: "phase3";
  ready: boolean;
  active: boolean;
  config?: Config;
  error?: unknown;
}

declare global {
  interface Window {
    __imt: ImtPhase3DebugState;
  }
}

let activeSelectionDismiss: (() => void) | undefined;

function resolveIsDarkTheme(config: Config): boolean {
  if (config.uiTheme === "dark") return true;
  if (config.uiTheme === "light") return false;
  return Boolean(
    window.matchMedia?.("(prefers-color-scheme: dark)")?.matches,
  );
}

function showSelectionTranslation(
  controller: TranslationController,
  text: string,
): void {
  const handled = !document.dispatchEvent(
    new CustomEvent("imt:translate-selection", {
      cancelable: true,
      detail: { text },
    }),
  );
  if (handled) return;

  activeSelectionDismiss?.();
  document.querySelector('[data-imt="context-menu"]')?.remove();

  const isDark = resolveIsDarkTheme(controller.config);
  const bg = isDark ? "#1f1b18" : "#faf6f0";
  const fg = isDark ? "#f3ede6" : "#241e1a";
  const border = isDark ? "rgba(212, 132, 106, 0.36)" : "rgba(181, 73, 53, 0.28)";
  const accent = isDark ? "#d4846a" : "#b54935";
  const muted = isDark ? "#b8aa9e" : "#78695e";
  const shadow = isDark
    ? "0 12px 32px rgba(0, 0, 0, 0.48)"
    : "0 10px 28px rgba(42, 26, 18, 0.16)";

  const host = document.createElement("aside");
  host.dataset.imt = "context-menu";
  host.style.cssText = [
    "position:fixed",
    "right:20px",
    "bottom:20px",
    "z-index:2147483647",
    "max-width:380px",
    "min-width:220px",
    "padding:12px 14px",
    `border:1px solid ${border}`,
    "border-radius:12px",
    `background:${bg}`,
    `color:${fg}`,
    `box-shadow:${shadow}`,
    "font:14px/1.55 system-ui,'PingFang SC',sans-serif",
    "box-sizing:border-box",
  ].join(";");

  const header = document.createElement("div");
  header.style.cssText = [
    "display:flex",
    "align-items:center",
    "justify-content:space-between",
    "gap:12px",
    "margin-bottom:6px",
    "padding-bottom:6px",
    `border-bottom:1px solid ${border}`,
  ].join(";");

  const title = document.createElement("span");
  title.textContent = "译 BYOK";
  title.style.cssText = `font-size:12px;font-weight:600;letter-spacing:0.02em;color:${accent};`;

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.textContent = "×";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.style.cssText = [
    "border:none",
    "background:transparent",
    `color:${muted}`,
    "font:600 18px/1 system-ui,sans-serif",
    "cursor:pointer",
    "padding:0 2px",
    "line-height:1",
  ].join(";");

  const body = document.createElement("div");
  body.dataset.imt = "context-menu-body";
  body.style.cssText = "white-space:pre-wrap;word-break:break-word;";
  body.textContent = controllerT("selectionTranslating");

  header.append(title, closeBtn);
  host.append(header, body);
  document.documentElement.append(host);

  let dismissed = false;
  let outsideAttached = false;
  let outsideTimer: ReturnType<typeof setTimeout> | undefined;

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      dismiss();
    }
  };
  const onPointerDown = (event: Event): void => {
    const target = event.target;
    if (target instanceof Node && !host.contains(target)) {
      dismiss();
    }
  };
  const dismiss = (): void => {
    if (dismissed) return;
    dismissed = true;
    if (outsideTimer !== undefined) {
      clearTimeout(outsideTimer);
      outsideTimer = undefined;
    }
    document.removeEventListener("keydown", onKeyDown, true);
    if (outsideAttached) {
      document.removeEventListener("pointerdown", onPointerDown, true);
      outsideAttached = false;
    }
    host.remove();
    if (activeSelectionDismiss === dismiss) {
      activeSelectionDismiss = undefined;
    }
  };

  activeSelectionDismiss = dismiss;
  closeBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    dismiss();
  });
  document.addEventListener("keydown", onKeyDown, true);
  outsideTimer = setTimeout(() => {
    outsideTimer = undefined;
    if (dismissed) return;
    outsideAttached = true;
    document.addEventListener("pointerdown", onPointerDown, true);
  }, 0);

  void controller
    .translateText(
      text,
      controller.config.sourceLanguage,
      controller.config.targetLanguage,
    )
    .then((translation) => {
      if (host.isConnected) body.textContent = translation;
    })
    .catch(() => {
      if (host.isConnected) body.textContent = controllerT("translationFailed");
    });
}

interface LiteTranslator {
  translateText(text: string, from: string, to: string): Promise<string>;
  dispose(): void;
}

/**
 * Lightweight background-backed text translator for video-only / image-only
 * iframes where full webpage prose extraction is intentionally skipped.
 */
function createLiteTranslator(
  getConfig: () => Config,
  getRule: () => Rule,
): LiteTranslator {
  let port: ContentTranslatePort | undefined;
  let disposed = false;
  let sequence = 0;
  const waiters = new Map<
    string,
    {
      requestId: string;
      resolve(text: string): void;
      reject(error: Error): void;
    }
  >();

  const ensurePort = (): ContentTranslatePort | undefined => {
    if (disposed) return undefined;
    if (port) return port;
    try {
      const next = connectTranslatePort();
      port = next;
      next.onMessage((message: TranslateResultMessage) => {
        for (const result of message.results) {
          const waiter = waiters.get(result.id);
          if (!waiter) continue;
          waiters.delete(result.id);
          if (result.error) waiter.reject(new Error(result.error.message));
          else waiter.resolve(result.text ?? "");
        }
        if (message.done) {
          for (const [id, waiter] of waiters) {
            if (waiter.requestId !== message.requestId) continue;
            waiters.delete(id);
            waiter.reject(new Error("Translation ended without a result."));
          }
        }
      });
      next.onDisconnect(() => {
        if (port === next) port = undefined;
        for (const [id, waiter] of waiters) {
          waiters.delete(id);
          waiter.reject(new Error("Translation port disconnected."));
        }
      });
      return next;
    } catch {
      port = undefined;
      return undefined;
    }
  };

  return {
    translateText(text, from, to) {
      if (disposed) {
        return Promise.reject(new Error("Translator disposed."));
      }
      const activePort = ensurePort();
      if (!activePort) {
        return Promise.reject(new Error("Translation port unavailable."));
      }
      const config = getConfig();
      const rule = getRule();
      const id = `lite-${Date.now().toString(36)}-${++sequence}`;
      const requestId = `lite-req-${Date.now().toString(36)}-${sequence}`;
      const message: TranslatePortMessage = {
        type: "translate",
        requestId,
        paragraphs: [{ id, text, priority: "interactive" }],
        from: normalizeLang(from),
        to: normalizeLang(to),
        service: rule.service ?? config.service,
        glossary: glossaryForDomain(
          [...config.glossaries, ...(rule.glossaries ?? [])],
          window.location.hostname,
        ).map(({ k, v }) => ({ k, v })),
        promptPreset: resolvePromptPreset(
          config.promptPreset,
          window.location.hostname,
        ),
        priority: "interactive",
      };
      return new Promise<string>((resolve, reject) => {
        waiters.set(id, { requestId, resolve, reject });
        try {
          activePort.postMessage(message);
        } catch (error) {
          waiters.delete(id);
          port = undefined;
          reject(
            error instanceof Error
              ? error
              : new Error("Failed to post translation request."),
          );
        }
      });
    },
    dispose() {
      disposed = true;
      for (const [id, waiter] of waiters) {
        waiters.delete(id);
        waiter.reject(new Error("Translator disposed."));
      }
      try {
        port?.disconnect();
      } catch {
        // Ignore invalidated extension context.
      }
      port = undefined;
    },
  };
}

type FeatureId =
  | "floatBall"
  | "hover"
  | "selection"
  | "input"
  | "aiWriting"
  | "arxivHelper"
  | "searchEnhancement"
  | "manga"
  | "subtitles";

type FeatureDisposer = (() => void) & { refresh?: () => void };

interface MountedFeature {
  key: string;
  dispose: FeatureDisposer;
}

const MAX_URL_CHANGE_DELAY_MS = 3000;
const FRAME_TEXT_POLL_MAX_MS = 2500;
const FRAME_TEXT_POLL_INTERVAL_MS = 250;

const BAILOUT_HOSTS: readonly string[] = [
  "challenges.cloudflare.com",
  "login.dingtalk.com",
  "open.weixin.qq.com",
  "js.stripe.com",
  "doubleclick.net",
  "googlesyndication.com",
  "pubmatic.com",
  "criteo.com",
  "taboola.com",
  "outbrain.com",
  "imasdk.googleapis.com",
];

function hostMatchesDomain(hostname: string, domain: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === domain || lower.endsWith(`.${domain}`);
}

/**
 * Fast early bailout check for challenge pages, OAuth/payment/ad/tracking
 * iframes, and 1x1 hidden tracking frames before full controller init.
 */
export function shouldBailoutFrame(win: Window = window): boolean {
  let href = "";
  let hostname = "";
  let pathname = "";
  try {
    href = win.location?.href ?? "";
    hostname = win.location?.hostname ?? "";
    pathname = win.location?.pathname ?? "";
    if (!pathname && href) {
      pathname = new URL(href).pathname;
    }
  } catch {
    return true;
  }

  if (pathname.startsWith("/cdn-cgi/challenge-platform/")) {
    return true;
  }

  if (hostname) {
    for (const domain of BAILOUT_HOSTS) {
      if (hostMatchesDomain(hostname, domain)) {
        return true;
      }
    }
  }

  try {
    if (win.top !== win && win.frameElement) {
      const fe = win.frameElement as HTMLElement;
      if (fe.clientWidth <= 1 || fe.clientHeight <= 1) {
        return true;
      }
    }
  } catch {
    // Cross-origin frameElement access throws SecurityError; do not bail out.
  }

  return false;
}

/**
 * Resolve the effective document URL for `about:blank`, `about:srcdoc`, or
 * `blob:` child frames so rule lookup and blocked-site checks inherit parent origin.
 */
export function resolveEffectiveFrameUrl(
  win: Window = window,
  doc: Document = document,
): string {
  const href = win.location?.href ?? "";
  if (
    href &&
    href !== "about:blank" &&
    href !== "about:srcdoc" &&
    !href.startsWith("about:") &&
    !href.startsWith("blob:")
  ) {
    return href;
  }

  try {
    const ancestorOrigin = win.location?.ancestorOrigins?.[0];
    if (ancestorOrigin && ancestorOrigin !== "null") {
      try {
        const parentHref = win.parent?.location?.href;
        if (
          parentHref &&
          !parentHref.startsWith("about:") &&
          !parentHref.startsWith("blob:")
        ) {
          return parentHref;
        }
      } catch {
        // Cross-origin parent; fall back to ancestorOrigin below.
      }
      return `${ancestorOrigin}/`;
    }
  } catch {
    // ancestorOrigins unavailable.
  }

  try {
    const parentHref = win.parent?.location?.href;
    if (
      parentHref &&
      !parentHref.startsWith("about:") &&
      !parentHref.startsWith("blob:")
    ) {
      return parentHref;
    }
  } catch {
    // Cross-origin parent.
  }

  if (
    doc.referrer &&
    !doc.referrer.startsWith("about:") &&
    !doc.referrer.startsWith("blob:")
  ) {
    return doc.referrer;
  }

  return href;
}

/** Register the phase-3 page controller. The content entry calls this once. */
export async function init(): Promise<() => void> {
  if (shouldBailoutFrame(window)) {
    return () => undefined;
  }
  const initialEffectiveUrl = resolveEffectiveFrameUrl(window, document);
  if (isBlockedSiteUrl(initialEffectiveUrl)) {
    return () => undefined;
  }
  document.documentElement?.setAttribute("data-imt-frame-managed", "1");

  const debugState: ImtPhase3DebugState = {
    version: "phase3",
    ready: false,
    active: false,
  };
  (window as unknown as { __imt: ImtPhase3DebugState }).__imt = debugState;

  let controller: TranslationController | undefined;
  let liteTranslator: LiteTranslator | undefined;
  let currentConfig: Config | undefined;
  let currentRule: Rule | undefined;
  let currentRawRule: Rule | undefined;
  const mountedFeatures = new Map<FeatureId, MountedFeature>();
  let refreshQueue = Promise.resolve();
  let urlChangeTimer: ReturnType<typeof setTimeout> | undefined;
  let frameTextPollTimer: ReturnType<typeof setTimeout> | undefined;
  let frameRecoveryObserver: MutationObserver | undefined;
  let hydrationObserver: MutationObserver | undefined;
  let hydrationDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  let hydrationExpiryTimer: ReturnType<typeof setTimeout> | undefined;
  let manuallyStopped = false;
  let disposed = false;
  const clearUrlChangeTimer = (): void => {
    if (urlChangeTimer !== undefined) {
      clearTimeout(urlChangeTimer);
      urlChangeTimer = undefined;
    }
  };
  const clearFrameTextPollTimer = (): void => {
    if (frameTextPollTimer !== undefined) {
      clearTimeout(frameTextPollTimer);
      frameTextPollTimer = undefined;
    }
  };
  const clearFrameRecoveryObserver = (): void => {
    frameRecoveryObserver?.disconnect();
    frameRecoveryObserver = undefined;
  };
  const clearHydrationWatcher = (): void => {
    hydrationObserver?.disconnect();
    hydrationObserver = undefined;
    if (hydrationDebounceTimer !== undefined) {
      clearTimeout(hydrationDebounceTimer);
      hydrationDebounceTimer = undefined;
    }
    if (hydrationExpiryTimer !== undefined) {
      clearTimeout(hydrationExpiryTimer);
      hydrationExpiryTimer = undefined;
    }
  };
  const waitForFrameText = (minimum: number): Promise<boolean> => {
    if (frameHasEnoughText(document, minimum)) {
      return Promise.resolve(true);
    }
    const deadline = Date.now() + FRAME_TEXT_POLL_MAX_MS;
    return new Promise<boolean>((resolve) => {
      const check = (): void => {
        frameTextPollTimer = undefined;
        if (disposed) {
          resolve(false);
          return;
        }
        if (frameHasEnoughText(document, minimum)) {
          resolve(true);
          return;
        }
        if (Date.now() >= deadline) {
          resolve(false);
          return;
        }
        frameTextPollTimer = setTimeout(check, FRAME_TEXT_POLL_INTERVAL_MS);
      };
      frameTextPollTimer = setTimeout(check, FRAME_TEXT_POLL_INTERVAL_MS);
    });
  };
  let ownState: PageTranslationState = {
    status: "idle",
    total: 0,
    pending: 0,
    translated: 0,
    errors: 0,
  };
  const frameStates = new Map<string, PageTranslationState>();

  const disposeFeature = (id: FeatureId): void => {
    const entry = mountedFeatures.get(id);
    if (!entry) return;
    mountedFeatures.delete(id);
    try {
      entry.dispose();
    } catch {
      // Isolate feature teardown errors.
    }
  };

  const disposeLiteTranslator = (): void => {
    if (!liteTranslator) return;
    const active = liteTranslator;
    liteTranslator = undefined;
    try {
      active.dispose();
    } catch {
      // Isolate translator teardown errors.
    }
  };

  const disposeFeatures = (): void => {
    for (const id of [...mountedFeatures.keys()]) {
      disposeFeature(id);
    }
    disposeLiteTranslator();
  };

  const liveContext: FeatureContext = {
    get config(): Config {
      return controller?.config ?? (currentConfig as Config);
    },
    get rule(): Rule {
      return controller?.rule ?? (currentRule as Rule);
    },
    translateText: (text, from, to) => {
      if (controller) return controller.translateText(text, from, to);
      if (liteTranslator) return liteTranslator.translateText(text, from, to);
      return Promise.reject(new Error("Translator unavailable."));
    },
    translateParagraph: (container) =>
      controller ? controller.translateParagraph(container) : Promise.resolve(),
    toggleTranslate: () => {
      if (!controller) return;
      const wasTranslated = controller.isTranslated();
      if (!wasTranslated) {
        manuallyStopped = false;
        syncSelectorRuleBeforeCommand();
      }
      controller.toggleTranslate();
      if (wasTranslated && !controller.isTranslated()) {
        manuallyStopped = true;
        clearHydrationWatcher();
      }
    },
    isTranslated: () => controller?.isTranslated() ?? false,
    retryAllFailed: () => {
      controller?.retryAllFailed();
      frameSync.broadcast("retryAllFailed");
    },
    getPageState: () =>
      mergePageStates(
        controller?.state() ?? {
          status: "idle",
          total: 0,
          pending: 0,
          translated: 0,
          errors: 0,
        },
        frameStates.values(),
      ),
    restoreParagraph: (container) => {
      controller?.restoreParagraph(container);
    },
  };

  const syncFeature = (
    id: FeatureId,
    key: string,
    mount: (ctx: FeatureContext) => FeatureDisposer,
  ): void => {
    const existing = mountedFeatures.get(id);
    if (existing && existing.key === key) {
      try {
        existing.dispose.refresh?.();
      } catch {
        // Isolate feature refresh errors.
      }
      return;
    }
    if (existing) {
      disposeFeature(id);
    }
    mountedFeatures.set(id, { key, dispose: mount(liveContext) });
  };

  let initialRefreshDone = false;
  let initialRefreshPromise: Promise<void> = Promise.resolve();
  const runWhenReady = (fn: () => void): void => {
    if (initialRefreshDone) {
      fn();
    } else {
      void initialRefreshPromise.then(fn);
    }
  };
  let pendingDomReadyListener: (() => void) | undefined;
  const clearDomReadyListener = (): void => {
    if (pendingDomReadyListener) {
      document.removeEventListener("DOMContentLoaded", pendingDomReadyListener);
      pendingDomReadyListener = undefined;
    }
  };

  const sendState = (): void => {
    if (!frameSync.isTop) {
      frameSync.report(ownState);
      return;
    }
    frameSync.pruneDisconnected(frameStates);
    const message: PageTranslationStateMessage = {
      type: "pageTranslationState",
      state: mergePageStates(ownState, frameStates.values()),
    };
    try {
      void browser.runtime.sendMessage(message).catch(() => undefined);
    } catch {
      // Extension context invalidated.
    }
  };
  const NON_TRANSLATION_START_COMMANDS = new Set<PageCommandId>([
    "toggleTranslationMask",
    "toggleMouseHoverTranslateDirectly",
    "toggleVideoSubtitlePreTranslation",
    "retryAllFailed",
  ]);
  const syncSelectorRuleBeforeCommand = (): void => {
    if (
      !controller ||
      !currentRawRule ||
      !hasSelectorCandidates(currentRawRule)
    ) {
      return;
    }
    const reevaluated = applySelectorCandidates(currentRawRule, document);
    if (JSON.stringify(reevaluated) !== JSON.stringify(controller.rule)) {
      currentRule = reevaluated;
      controller.updateRule(reevaluated);
    }
  };
  const runCommand = (command: PageCommandId): void => {
    if (!controller) return;
    const wasTranslated = controller.isTranslated();
    if (!wasTranslated && !NON_TRANSLATION_START_COMMANDS.has(command)) {
      manuallyStopped = false;
      syncSelectorRuleBeforeCommand();
    }
    runPageCommand(command, controller);
    const nowTranslated = controller.isTranslated();
    if (wasTranslated && !nowTranslated) {
      manuallyStopped = true;
      clearHydrationWatcher();
    }
    debugState.active = nowTranslated;
  };
  const frameSync = createFrameSync(
    window,
    (command) => {
      runWhenReady(() => runCommand(command));
    },
    (frameId, state) => {
      frameStates.set(frameId, state);
      sendState();
    },
  );

  const mountFeatures = (current: TranslationController): void => {
    disposeLiteTranslator();
    currentConfig = current.config;
    currentRule = current.rule;
    const config = current.config;
    const rule = current.rule;
    const hostname = window.location.hostname;
    const pageKey = `${hostname}${window.location.pathname}`;
    const floatBallRouteKey =
      (window as Window & { __byokFloatBallHiddenOnPage?: boolean })
        .__byokFloatBallHiddenOnPage || isFloatBallHiddenForCurrentPage()
        ? pageKey
        : hostname;

    syncFeature(
      "floatBall",
      JSON.stringify([
        config.floatBall?.enabled,
        config.floatBall?.position,
        config.uiLanguage,
        floatBallRouteKey,
      ]),
      initFloatBall,
    );
    syncFeature(
      "hover",
      JSON.stringify([
        config.hover?.enabled,
        config.hover?.holdKey,
        rule.allBlockTags ?? [],
        pageKey,
      ]),
      initHoverTranslation,
    );
    syncFeature(
      "selection",
      JSON.stringify([
        config.selection?.enabled,
        config.selection?.triggerMode,
        config.selection?.dictionary,
        config.selection?.autoRead,
        config.selection?.enabledPatterns ?? [],
        config.selection?.voiceByLanguage ?? {},
        config.service,
        config.services,
        config.sourceLanguage,
        config.targetLanguage,
        config.uiLanguage,
        config.uiTheme,
        pageKey,
      ]),
      initSelectionTranslation,
    );
    syncFeature(
      "input",
      JSON.stringify([
        config.input?.enabled,
        config.input?.trigger,
        config.input?.triggerMode,
        config.input?.startingTriggerKey,
        config.input?.trailingTriggerKey,
        config.input?.trailingTriggerCount,
        config.input?.trailingTriggerTimeoutMs,
        config.input?.showTargetBar,
        config.input?.autoTargetLanguage,
        config.input?.targetLanguage,
        config.input?.languageAliases ?? {},
        config.service,
        config.services,
        config.sourceLanguage,
        config.targetLanguage,
        config.uiLanguage,
        pageKey,
      ]),
      initInputTranslation,
    );
    syncFeature(
      "aiWriting",
      JSON.stringify([config.aiWriting?.enabled, config.uiLanguage, pageKey]),
      initAiWriting,
    );
    syncFeature(
      "arxivHelper",
      JSON.stringify([config.uiLanguage, pageKey]),
      initArxivHelper,
    );
    syncFeature(
      "searchEnhancement",
      JSON.stringify([
        config.searchEnhancement?.enabled,
        config.uiLanguage,
        config.targetLanguage,
        pageKey,
        window.location.search,
      ]),
      initSearchEnhancement,
    );
    syncFeature(
      "manga",
      JSON.stringify([
        config.manga?.enabled,
        config.manga?.customSites ?? "",
        config.uiLanguage,
        hostname,
      ]),
      initManga,
    );
    const isNeverSite = matchesSubtitleSiteList(
      hostname,
      config.neverTranslateSites,
    );
    const isAlwaysSite = matchesSubtitleSiteList(
      hostname,
      config.alwaysTranslateSites,
    );
    syncFeature(
      "subtitles",
      JSON.stringify([
        config.subtitle?.enabled,
        config.subtitle?.youtube,
        config.subtitle?.asrEnabled,
        config.subtitle?.asrApiUrl,
        config.subtitle?.asrModel,
        config.subtitle?.asrLanguage,
        config.service,
        config.services,
        config.sourceLanguage,
        config.targetLanguage,
        isNeverSite,
        isAlwaysSite,
        isChineseTargetLanguage(config.targetLanguage),
        config.uiLanguage,
        hostname,
      ]),
      initSubtitles,
    );
  };

  const mountLiteMediaFeatures = (config: Config, rule: Rule): void => {
    currentConfig = config;
    currentRule = rule;
    for (const id of [
      "floatBall",
      "hover",
      "selection",
      "input",
      "aiWriting",
      "arxivHelper",
      "searchEnhancement",
    ] as const) {
      disposeFeature(id);
    }
    if (!liteTranslator) {
      liteTranslator = createLiteTranslator(
        () => currentConfig as Config,
        () => currentRule as Rule,
      );
    }
    const hostname = window.location.hostname;
    const pageKey = `${hostname}${window.location.pathname}`;
    const isNeverSite = matchesSubtitleSiteList(
      hostname,
      config.neverTranslateSites,
    );
    const isAlwaysSite = matchesSubtitleSiteList(
      hostname,
      config.alwaysTranslateSites,
    );
    syncFeature(
      "manga",
      JSON.stringify([
        config.manga?.enabled,
        config.manga?.customSites ?? "",
        config.uiLanguage,
        hostname,
      ]),
      initManga,
    );
    syncFeature(
      "subtitles",
      JSON.stringify([
        config.subtitle?.enabled,
        config.subtitle?.youtube,
        config.subtitle?.asrEnabled,
        config.subtitle?.asrApiUrl,
        config.subtitle?.asrModel,
        config.subtitle?.asrLanguage,
        config.service,
        config.services,
        config.sourceLanguage,
        config.targetLanguage,
        isNeverSite,
        isAlwaysSite,
        isChineseTargetLanguage(config.targetLanguage),
        config.uiLanguage,
        hostname,
      ]),
      initSubtitles,
    );
  };

  const refresh = async (incomingConfig?: Config): Promise<void> => {
    if (disposed) return;
    const effectiveUrl = resolveEffectiveFrameUrl(window, document);
    if (isBlockedSiteUrl(effectiveUrl)) {
      controller?.destroy();
      controller = undefined;
      disposeFeatures();
      ownState = {
        status: "idle",
        total: 0,
        pending: 0,
        translated: 0,
        errors: 0,
      };
      sendState();
      debugState.ready = true;
      debugState.active = false;
      return;
    }
    const [config, rawRule] = await Promise.all([
      incomingConfig ?? sendToBackground({ type: "getConfig" }),
      sendToBackground({ type: "getRule", url: effectiveUrl }),
    ]);
    if (disposed) return;
    setUiLocaleOverride(config.uiLanguage);
    clearDomReadyListener();
    clearFrameRecoveryObserver();
    clearHydrationWatcher();
    currentRawRule = rawRule;
    const rule = applySelectorCandidates(rawRule, document);
    if (document.readyState === "loading" && hasSelectorCandidates(rawRule)) {
      const capturedHref = window.location.href;
      pendingDomReadyListener = () => {
        pendingDomReadyListener = undefined;
        if (disposed || window.location.href !== capturedHref) return;
        const reevaluated = applySelectorCandidates(rawRule, document);
        if (JSON.stringify(reevaluated) !== JSON.stringify(currentRule)) {
          enqueueRefresh(currentConfig);
        }
      };
      document.addEventListener("DOMContentLoaded", pendingDomReadyListener, {
        once: true,
      });
    }
    const minimum =
      (rule as { mainFrameMinTextCount?: number }).mainFrameMinTextCount ??
      (config as { mainFrameMinTextCount?: number }).mainFrameMinTextCount ??
      50;
    if (!frameSync.isTop) {
      const hasEnoughText = await waitForFrameText(minimum);
      if (disposed) return;
      if (!hasEnoughText) {
        controller?.destroy();
        controller = undefined;
        // Keep exclusive frame ownership while waiting for dynamic content so the
        // parent controller does not simultaneously adopt and double-translate it.
        mountLiteMediaFeatures(config, rule);
        ownState = {
          status: "idle",
          total: 0,
          pending: 0,
          translated: 0,
          errors: 0,
        };
        sendState();
        debugState.ready = true;
        debugState.active = false;
        debugState.config = config;
        if (typeof MutationObserver === "function" && document.documentElement) {
          const capturedHref = window.location.href;
          frameRecoveryObserver = new MutationObserver(() => {
            if (disposed || window.location.href !== capturedHref) {
              clearFrameRecoveryObserver();
              return;
            }
            if (frameHasEnoughText(document, minimum)) {
              clearFrameRecoveryObserver();
              enqueueRefresh(currentConfig);
            }
          });
          frameRecoveryObserver.observe(document.documentElement, {
            childList: true,
            subtree: true,
            characterData: true,
          });
        }
        return;
      }
    }
    if (!controller) {
      controller = new TranslationController(config, rule, {
        reportState(state) {
          ownState = state;
          debugState.active = state.status !== "idle";
          sendState();
        },
      });
    } else {
      controller.update(config, rule);
    }
    const enhancedLang = await detectPageLanguageEnhanced(document).catch(
      () => "auto" as const,
    );
    if (disposed) return;
    if (enhancedLang !== "auto") {
      controller.setPageLanguage(enhancedLang);
    }
    mountFeatures(controller);
    if (!manuallyStopped && !controller.isTranslated() && controller.shouldAutoTranslate())
      controller.start();

    // Bounded hydration watcher: catches late SPA mounts of selector-gated rules
    // (e.g. `<div id="root" translate="no">` or `autoTranslate: true` candidates)
    // and language-based auto-translate when substantial content arrives post-load.
    const needsSelectorWatch = hasSelectorCandidates(rawRule);
    const needsLanguageAutoWatch =
      !manuallyStopped &&
      !controller.isTranslated() &&
      ((config.alwaysTranslateLangs?.length ?? 0) > 0 ||
        (config.alwaysTranslateSites?.length ?? 0) > 0);
    if (
      frameSync.isTop &&
      !manuallyStopped &&
      (needsSelectorWatch || needsLanguageAutoWatch) &&
      typeof MutationObserver === "function" &&
      document.documentElement
    ) {
      const capturedHref = window.location.href;
      const runHydrationCheck = (): void => {
        hydrationDebounceTimer = undefined;
        if (
          disposed ||
          manuallyStopped ||
          !controller ||
          window.location.href !== capturedHref
        ) {
          clearHydrationWatcher();
          return;
        }
        let ruleChanged = false;
        if (currentRawRule && hasSelectorCandidates(currentRawRule)) {
          const reevaluated = applySelectorCandidates(currentRawRule, document);
          if (JSON.stringify(reevaluated) !== JSON.stringify(controller.rule)) {
            currentRule = reevaluated;
            controller.updateRule(reevaluated);
            ruleChanged = true;
          }
        }
        if (controller.isTranslated()) {
          if (ruleChanged) {
            controller.rescanActive();
          }
          return;
        }
        if (ruleChanged && controller.shouldAutoTranslate()) {
          controller.start();
          return;
        }
        if (!needsLanguageAutoWatch) {
          return;
        }
        void detectPageLanguageEnhanced(document)
          .catch(() => "auto" as const)
          .then((lang) => {
            if (
              disposed ||
              manuallyStopped ||
              !controller ||
              window.location.href !== capturedHref
            ) {
              return;
            }
            if (lang !== "auto") {
              controller.setPageLanguage(lang);
            }
            if (!controller.isTranslated() && controller.shouldAutoTranslate()) {
              controller.start();
            }
          });
      };
      hydrationObserver = new MutationObserver(() => {
        if (disposed || window.location.href !== capturedHref) {
          clearHydrationWatcher();
          return;
        }
        if (hydrationDebounceTimer !== undefined) {
          clearTimeout(hydrationDebounceTimer);
        }
        hydrationDebounceTimer = setTimeout(runHydrationCheck, 150);
      });
      hydrationObserver.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["translate", "class", "lang", "id"],
      });
      hydrationExpiryTimer = setTimeout(clearHydrationWatcher, 12_000);
    }
    debugState.ready = true;
    debugState.error = undefined;
    debugState.config = config;
    debugState.active = controller.isTranslated();
  };

  const enqueueRefresh = (incomingConfig?: Config): void => {
    refreshQueue = refreshQueue
      .catch(() => undefined)
      .then(() => refresh(incomingConfig))
      .catch(() => undefined);
  };

  const runtimeListener = (message: unknown): unknown => {
    if (
      typeof message !== "object" ||
      message === null ||
      !("type" in message)
    ) {
      return undefined;
    }
    const type = (message as { type: unknown }).type;
    if (type === "pageControllerCommand") {
      const command = (message as ControllerCommandMessage).command;
      if (frameSync.isTop && isPageCommandId(command)) {
        runWhenReady(() => {
          runCommand(command);
          frameSync.broadcast(command);
        });
      }
      return undefined;
    }

    const incoming = message as Msg;
    if (incoming.type === "getPageState") {
      return initialRefreshPromise.then(async () => {
        const detectedLanguage = await detectPageLanguageEnhanced(document).catch(
          () => detectLang(document.body?.innerText.slice(0, 2_000) ?? ""),
        );
        return {
          title: document.title,
          url: location.href,
          translated: controller?.isTranslated() ?? false,
          detectedLanguage,
        };
      });
    }
    if (incoming.type === "getSelectionText") {
      const active = document.activeElement;
      const text =
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement
          ? active.value.slice(
              active.selectionStart ?? 0,
              active.selectionEnd ?? 0,
            )
          : (window.getSelection()?.toString() ?? "");
      return Promise.resolve({ text: text.trim() });
    }
    if (incoming.type === "toggleTranslate" && frameSync.isTop) {
      const command =
        incoming.scope === "whole"
          ? "toggleTranslateTheWholePage"
          : incoming.scope === "main"
            ? "toggleTranslateTheMainPage"
            : "toggleTranslatePage";
      runWhenReady(() => {
        runCommand(command);
        frameSync.broadcast(command);
      });
    } else if (incoming.type === "translateInput" && frameSync.isTop) {
      runWhenReady(() => {
        controller?.translateActiveInput();
      });
    } else if (incoming.type === "translateSelection" && frameSync.isTop) {
      runWhenReady(() => {
        if (controller) showSelectionTranslation(controller, incoming.text);
      });
    } else if (incoming.type === "configChanged") {
      enqueueRefresh(incoming.config);
    }
    return undefined;
  };
  browser.runtime.onMessage.addListener(runtimeListener);
  const stopUrl = onUrlChange(() => {
    manuallyStopped = false;
    frameStates.clear();
    sendState();
    clearUrlChangeTimer();
    const rawDelay = controller?.rule.urlChangeDelay ?? 0;
    const delay = Math.min(MAX_URL_CHANGE_DELAY_MS, Math.max(0, rawDelay));
    if (delay > 0) {
      urlChangeTimer = setTimeout(() => {
        urlChangeTimer = undefined;
        if (disposed) return;
        enqueueRefresh();
      }, delay);
    } else {
      enqueueRefresh();
    }
  });

  initialRefreshPromise = (async () => {
    try {
      await refresh();
    } catch (error) {
      debugState.error = error;
      console.error("[imt] Content initialization failed", error);
    } finally {
      initialRefreshDone = true;
    }
  })();
  await initialRefreshPromise;

  return () => {
    disposed = true;
    document.documentElement?.removeAttribute("data-imt-frame-managed");
    clearDomReadyListener();
    clearUrlChangeTimer();
    clearFrameTextPollTimer();
    clearFrameRecoveryObserver();
    clearHydrationWatcher();
    browser.runtime.onMessage.removeListener(runtimeListener);
    stopUrl();
    frameSync.dispose();
    activeSelectionDismiss?.();
    controller?.destroy();
    disposeFeatures();
  };
}

/** Alias for hosts that use register naming. */
export const register = init;
