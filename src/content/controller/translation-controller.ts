import browser from "webextension-polyfill";

import type {
  AdvancedPageConfig,
  AdvancedPageRule,
  AdvancedParagraph,
  PageTranslationState,
} from "../../shared/j-types";
import {
  connectTranslatePort,
  sendToBackground,
  type ContentTranslatePort,
  type ParagraphTranslationResult,
  type ServiceInfo,
  type TranslatePortMessage,
  type TranslateResultMessage,
} from "../../shared/messages";
import { normalizeLang } from "../../shared/lang";
import { resolvePromptPreset } from "../../shared/prompt-presets";
import type {
  Config,
  GlossaryEntry,
  LangCode,
  Paragraph,
  PlaceholderStyle,
  Rule,
  ServiceKind,
  TranslationMode,
  TranslationPriority,
} from "../../shared/types";
import {
  detectPageLanguage,
  detectTextLanguage,
  isParagraphTargetLanguage,
} from "../extract/language";
import {
  findMainContent,
  findMainHeadline,
  isShortChromeRegion,
} from "../extract/main-area";
import { joinPreLikeTranslation, splitPreLikeText } from "../extract/pre-like";
import {
  chromeHiddenReporter,
  extractParagraphs as scanParagraphs,
  extractTitle,
  isVisible,
  matchesExcludeRegexps,
  type ExtractParagraphsOptions,
} from "../extract/scanner";
import {
  createVisibilityCheck,
  parentElementCrossingShadow as parentCrossingShadow,
  shouldWatchHidden,
} from "../extract/visibility";
import {
  getActiveInputSnapshot,
  resolveInputTargetLanguage,
  writeTranslatedTextToField,
} from "../features/input-translate";
import { observeMutations } from "../observe/mutation";
import { translateImmediately } from "../observe/immediate";
import { observeViewport, type ViewportObserver } from "../observe/viewport";
import { decodePlaceholders, isEncodedStandaloneElement } from "../extract/placeholder";
import {
  ensureShadowStyles,
  hasConnectedRenderedTarget,
  injectStyles,
  isIntactInPlaceParagraph,
  isRunSeparatorElement,
  markTranslated,
  nodesOverlap,
  pruneDisconnectedStates,
  removeAll as removeRenderedTranslations,
  removeTranslation,
  renderTranslation,
  setError,
  setLoading,
  setMask as setRenderedMask,
  setMode as setRenderedMode,
  updateRenderedStyles,
} from "../render/inject";
import { controllerT, setUiLocaleOverride } from "./i18n";
import {
  installEditableTranslations,
  TranslationOverrideStore,
} from "./editable";
import { installDirectHoverTranslation } from "./hover-directly";
import { buildPageContext } from "./page-context";
import {
  glossaryForDomain,
  resolveTranslationMode,
  resolveTranslationTheme,
  shouldAutoTranslatePage,
} from "./patterns";
import { pageTranslationState } from "./page-state";
import {
  resolveServiceCommandId,
  type PageControllerActions,
} from "./commands";

const PLACEHOLDER_STYLE: PlaceholderStyle = { open: "{", close: "}" };
const RECONNECT_DELAY_MS = 250;
const REQUEST_TIMEOUT_MS = 35_000;
const IMMEDIATE_BATCH_SIZE = 10;
const PRUNE_INTERVAL_MS = 2_000;
const PRUNE_MIN_COOLDOWN_MS = 1_500;
const PRUNE_PARAGRAPH_THRESHOLD = 200;
const MAX_WATCHED_HIDDEN = 200;
const MAX_DYNAMIC_GLOSSARIES = 200;
const AI_CONTEXT_TIMEOUT_MS = 1_500;
const SAFE_GLOBAL_ATTRIBUTES = new Set([
  "class",
  "translate",
  "style",
  "label",
  "dir",
  "lang",
]);

const AI_SERVICE_KINDS = new Set<ServiceKind>([
  "openai-compatible",
  "openai-responses",
  "claude",
  "gemini",
  "azure-openai",
]);

const WHOLE_PAGE_CORE_SAFETY_SELECTORS: readonly string[] = [
  ".notranslate",
  "[translate='no']",
  "[translate='no' i]",
  '[contenteditable]:not([contenteditable="false"])',
];

const WHOLE_PAGE_SAFE_EXCLUDE_SELECTORS = new Set<string>([
  ...WHOLE_PAGE_CORE_SAFETY_SELECTORS,
  "h1 br",
  "h2 br",
  "h3 br",
  "h4 br",
  // Code block frameworks
  ".prism-code",
  ".enlighter-code",
  ".rc-CodeBlock",
  "[role='code']",
  "table.highlight",
  "div[class^='codeBlockContent']",
  "div[class^='codeBlockLines']",
  "div[class^='token-line']",
  "div[data-paste-markdown-skip]",
  // Icon fonts
  ".material-icons",
  "material-icon",
  "i.fa",
  "i[class^='fa-']",
  ".google-symbols",
  "span[class^='material-symbols-']",
  // Hidden / ruby / third-party overlays
  "rp",
  "rt",
  ".visuallyhidden",
  ".countdown",
  "#monica-content-root",
  "#omni-extension",
  ".omni-item",
  ".easyscholar-ranking",
  ".pdfViewer .textLayer span[role='presentation']",
  ".rpv-core__text-layer > span[role='presentation']",
  ".imt-notranslate",
  ".uacc-clickable",
  // Keep X account names and repost attribution intact even in whole-page mode.
  "[data-testid=User-Name]",
  "[data-testid=UserName]",
  "[data-testid=socialContext]",
  // Keep Gmail inbox chrome (sender, date, label chips, inline CTA pills, tab badges) intact even in whole-page mode.
  "tr.zA td.xW",
  "tr.zA td.yX",
  "tr.zA .yi",
  "tr.zA .aKS",
  "[role='tab'] .aDG",
  "[role='tab'] .aKs",
  // Media player internals and subtitle overlays
  "#movie_player",
  ".html5-video-player",
  ".ytp-chrome-bottom",
  ".ytp-popup",
  ".ytp-caption-window-container",
  ".imt-caption-container",
  ".ytp-sfn-content div :last-child",
]);

const WHOLE_PAGE_CONTROL_EXCLUDE_SELECTORS = new Set<string>([
  "ytd-button-renderer",
  "yt-button-shape",
  "ytd-comments-header-renderer",
  "yt-content-metadata-view-model",
  "yt-description-preview-view-model button",
  ".ytm-badge-and-byline-item-byline",
  ".post-menu",
  ".votecell",
  ".reply",
  ".comhead",
  ".subtext",
  ".s-post-summary--stats",
  ".s-post-summary--meta",
  "a.comment-user",
  "span.comment-date",
]);

const SHORT_BUTTON_IGNORED_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "SVG",
  "TEMPLATE",
]);
const SHORT_BUTTON_PROSE_CHILD_SELECTOR = "h1,h2,h3,h4,h5,h6,p,article,iframe";
const SHORT_BUTTON_COMPACT_SCRIPT_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const SHORT_BUTTON_MAX_WORDS = 4;
const SHORT_BUTTON_MAX_LATIN_CHARS = 36;
const SHORT_BUTTON_MAX_COMPACT_CHARS = 10;
const SHORT_BUTTON_SCAN_CAP = 64;
const SHORT_BUTTON_MAX_WIDTH_PX = 300;
const SHORT_BUTTON_MAX_HEIGHT_PX = 64;

function readVisibleButtonText(root: Element): string {
  let out = "";
  const appendSpaceIfNeeded = (): void => {
    if (out.length > 0 && !/\s$/.test(out)) {
      out += " ";
    }
  };
  const walk = (node: Node): void => {
    if (out.length > SHORT_BUTTON_SCAN_CAP) return;
    if (node.nodeType === 3) {
      const value = node.nodeValue ?? "";
      if (value) out += value;
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (SHORT_BUTTON_IGNORED_TAGS.has(el.tagName.toUpperCase())) return;
    if (el.hasAttribute("data-byok") || el.hasAttribute("data-byok-spinner")) {
      return;
    }
    const imt = el.getAttribute("data-imt");
    if (imt !== null && imt !== "source") return;
    if (el !== root && !isVisible(el)) {
      return;
    }
    if (el !== root) {
      appendSpaceIfNeeded();
    }
    for (const child of Array.from(el.childNodes)) {
      walk(child);
      if (out.length > SHORT_BUTTON_SCAN_CAP) return;
    }
    if (el.shadowRoot) {
      for (const child of Array.from(el.shadowRoot.childNodes)) {
        walk(child);
        if (out.length > SHORT_BUTTON_SCAN_CAP) return;
      }
    }
    if (el !== root) {
      appendSpaceIfNeeded();
    }
  };
  walk(root);
  return out.replace(/\s+/g, " ").trim();
}

export function isShortInteractiveButton(element: Element): boolean {
  const tag = element.tagName.toUpperCase();
  const role = element.getAttribute("role")?.trim().toLowerCase();
  const isButtonLike =
    tag === "BUTTON" ||
    role === "button" ||
    (tag === "INPUT" &&
      /^(?:button|submit|reset)$/i.test(element.getAttribute("type") ?? ""));
  if (!isButtonLike) return false;

  try {
    const rect = element.getBoundingClientRect();
    if (
      rect.width >= SHORT_BUTTON_MAX_WIDTH_PX ||
      rect.height >= SHORT_BUTTON_MAX_HEIGHT_PX
    ) {
      return false;
    }
  } catch {
    // Ignore detached nodes without layout geometry.
  }

  try {
    if (element.querySelector(SHORT_BUTTON_PROSE_CHILD_SELECTOR) !== null) {
      return false;
    }
  } catch {
    // Ignore selector errors on unusual nodes.
  }

  const text = readVisibleButtonText(element);
  if (!text) return true;
  if (SHORT_BUTTON_COMPACT_SCRIPT_RE.test(text)) {
    return text.length <= SHORT_BUTTON_MAX_COMPACT_CHARS;
  }
  if (text.length > SHORT_BUTTON_MAX_LATIN_CHARS) return false;
  const words = text
    .split(/\s+/)
    .filter((token) => /[\p{L}\p{N}]/u.test(token));
  return words.length <= SHORT_BUTTON_MAX_WORDS;
}

function createDispatchCheck(): (element: Element) => boolean {
  const visible = createVisibilityCheck("scan");
  return (element) =>
    element.isConnected && (element.tagName === "TITLE" || visible(element));
}

// Remember branches the scanner omitted (e.g. decorative icons). A new child
// under the same wrapper must be checked even if its text has also changed.
const omittedBranches = new WeakMap<Paragraph, WeakSet<Element>>();

function rememberInlineSources(paragraph: Paragraph): void {
  if (!paragraph.sourceElements?.length) {
    omittedBranches.delete(paragraph);
    return;
  }
  const sources = new Set(paragraph.sourceElements);
  const omitted = new WeakSet<Element>();
  for (const source of sources) {
    if (!source.childElementCount || isEncodedStandaloneElement(source)) continue;
    for (const child of source.children) {
      if (!sources.has(child)) omitted.add(child);
    }
  }
  omittedBranches.set(paragraph, omitted);
}

// Capture every run before the first asynchronous override lookup. A child
// inserted while storage is loading was never omitted by the scanner.
function extractParagraphs(...args: Parameters<typeof scanParagraphs>): Paragraph[] {
  const paragraphs = scanParagraphs(...args);
  paragraphs.forEach(rememberInlineSources);
  return paragraphs;
}

function hiddenSource(
  paragraph: Paragraph,
  visible: (element: Element) => boolean,
): Element | undefined {
  if (!visible(paragraph.container)) return paragraph.container;
  const hidden = paragraph.sourceElements?.find(element => !visible(element));
  if (hidden) return hidden;

  const omitted = omittedBranches.get(paragraph);
  const visit = (node: Node): Element | undefined => {
    if (node.nodeType === 3) {
      const parent = node.parentElement;
      if (parent && parent !== paragraph.container && !visible(parent)) return parent;
      return;
    }
    if (node.nodeType !== 1 || !omitted) return;
    const element = node as Element;
    if (
      omitted.has(element) ||
      element.hasAttribute("data-imt") ||
      element.hasAttribute("data-byok") ||
      element.hasAttribute("data-byok-spinner") ||
      isEncodedStandaloneElement(element)
    ) return;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      const blocked = visit(child);
      if (blocked) return blocked;
    }
  };
  for (const node of paragraph.nodes) {
    const blocked = visit(node);
    if (blocked) return blocked;
  }
  return undefined;
}

function detached(node: Node): boolean {
  return !node.isConnected;
}

function findShortInteractiveButtonAncestor(element: Element): Element | null {
  let cursor: Element | null = element;
  while (cursor && cursor !== document.body && cursor !== document.documentElement) {
    if (isShortInteractiveButton(cursor)) return cursor;
    cursor = parentCrossingShadow(cursor);
  }
  return null;
}

function isDialogLike(element: Element): boolean {
  const tag = element.tagName.toUpperCase();
  return (
    tag === "DIALOG" ||
    element.getAttribute("role")?.toLowerCase() === "dialog" ||
    element.getAttribute("aria-modal")?.toLowerCase() === "true"
  );
}

function isShortNavRegion(element: Element, onHidden?: (el: Element) => void): boolean {
  const tag = element.tagName.toUpperCase();
  if (
    tag !== "NAV" &&
    element.getAttribute("role")?.toLowerCase() !== "navigation"
  ) {
    return false;
  }
  return isShortChromeRegion(element, onHidden);
}

function isInsideShortChromeRegion(
  element: Element,
  main: Element | null,
  onHidden?: (el: Element) => void,
): boolean {
  const boundary = main ?? document.body;
  const isShort = main ? isShortNavRegion : isShortChromeRegion;
  let cursor: Element | null = element;
  while (cursor && cursor !== boundary && cursor !== document.documentElement) {
    if (isDialogLike(cursor)) return false;
    if (isShort(cursor, onHidden)) return true;
    cursor = cursor.parentElement;
  }
  return false;
}

type SavedGlobalAttribute =
  | { kind: "attr"; previous: string | null }
  | { kind: "class"; removed: string[]; added: string[] };

interface PendingRequest {
  message: TranslatePortMessage;
  remaining: Set<string>;
  /** Synthetic line IDs in this batch all belong to one preformatted block. */
  lineSource?: AdvancedParagraph;
  resolve(): void;
}

interface TextWaiter {
  resolve(text: string): void;
  reject(error: Error): void;
}

export interface TranslationControllerOptions {
  reportState?(state: PageTranslationState): void;
}

/** Owns page extraction, scheduling, rendering, runtime modes, and state. */
export class TranslationController implements PageControllerActions {
  config: AdvancedPageConfig;
  rule: AdvancedPageRule;

  private active = false;
  private scope: "main" | "whole";
  private immediate: boolean;
  private mask: boolean;
  private hoverDirectly: boolean;
  private videoSubtitlePreTranslation: boolean;
  private runtimeService?: string;
  private runtimeMode?: TranslationMode;
  private lastEffectiveMode?: TranslationMode;
  private configuredTranslationMode: TranslationMode;
  private destroyed = false;
  private sequence = 0;
  private inputRequestId = 0;
  private generation = 0;
  private readonly framePrefix = Math.random().toString(36).slice(2, 8);
  private pageLanguage = detectPageLanguage(document);
  private port?: ContentTranslatePort;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private viewport?: ViewportObserver;
  private stopMutation?: () => void;
  private observedBody: HTMLElement | null = null;
  private bodySwapObserver?: MutationObserver;
  private titleObserver?: MutationObserver;
  private headTitleObserver?: MutationObserver;
  private observedTitleElement: Element | null = null;
  private lastOwnTitle?: string;
  private stopEditing?: () => void;
  private stopDirectHover?: () => void;
  private readonly shadowObservers = new Map<
    ShadowRoot,
    { host: Element; stop: () => void }
  >();
  private readonly adoptedIframes = new Map<
    Document,
    { iframe: HTMLIFrameElement; stop: () => void }
  >();
  private readonly watchedHidden = new Map<Element, () => void>();
  private sharedResizeObserver?: ResizeObserver;
  private readonly resizeCallbacks = new Map<Element, () => void>();
  private readonly strippedOptionLabels = new Map<Element, string>();
  private readonly serviceInfoMap = new Map<string, ServiceInfo>();
  private servicePlaceholdersReady?: Promise<void>;
  private readonly paragraphPlaceholderStyles = new Map<
    string,
    PlaceholderStyle
  >();
  private dynamicGlossaries: (GlossaryEntry & { sourceIds?: string[] })[] = [];
  private aiContext?: {
    summary: string;
    terms: GlossaryEntry[];
    sources: Paragraph[];
  };
  private aiContextAnalyzedUrl?: string;
  private readonly paragraphs = new Map<string, AdvancedParagraph>();
  private readonly paragraphsByContainer = new Map<Element, Set<string>>();
  private readonly pendingIds = new Set<string>();
  private readonly renderedIds = new Set<string>();
  private readonly skippedSameTextIds = new Set<string>();
  private readonly errorIds = new Set<string>();
  private readonly requests = new Map<string, PendingRequest>();
  private readonly textWaiters = new Map<string, TextWaiter>();
  private cachedMainTarget: { url: string; element: Element | null } | null =
    null;
  private lastKnownHref = window.location.href;
  private lastPruneAt = 0;
  private readonly appliedGlobalAttributes = new Map<
    Element,
    Map<string, SavedGlobalAttribute>
  >();
  private overrideStore = new TranslationOverrideStore(
    window.location.hostname,
  );
  private readonly reportState?: (state: PageTranslationState) => void;

  constructor(
    config: Config,
    rule: Rule,
    options: TranslationControllerOptions = {},
  ) {
    this.config = config as AdvancedPageConfig;
    this.rule = rule as AdvancedPageRule;
    this.configuredTranslationMode = this.config.translationMode;
    this.scope = this.config.translateMainOnly === false ? "whole" : "main";
    this.immediate = this.config.translateToPageEndImmediately === true;
    this.mask = this.config.translationMask === true;
    this.hoverDirectly = this.config.hoverTranslateDirectly === true;
    this.videoSubtitlePreTranslation = this.config.subtitle.preTranslation;
    this.reportState = options.reportState;
    setUiLocaleOverride(this.config.uiLanguage);
    this.refreshServicePlaceholders();
    this.installMutationObserver();
    this.installBodySwapObserver();
    this.installTitleObserver();
    this.installEditing();
    this.installDirectHover();
    window.addEventListener("pageshow", this.onPageShow);
    this.emitState();
  }

  setPageLanguage(lang: LangCode): void {
    if (lang && lang !== "auto") {
      this.pageLanguage = lang;
    }
  }

  isTranslated(): boolean {
    return this.active;
  }

  shouldAutoTranslate(): boolean {
    return shouldAutoTranslatePage(
      this.config,
      this.rule,
      window.location.hostname,
      this.pageLanguage,
    );
  }

  toggleTranslate(scope: "main" | "whole" = this.scope): void {
    if (this.active) this.removeAll();
    else this.start(scope);
  }

  togglePage(): void {
    this.toggleTranslate(this.scope);
  }

  toggleWholePage(): void {
    this.toggleTranslate("whole");
  }

  toggleMainPage(): void {
    this.toggleTranslate("main");
  }

  start(scope: "main" | "whole" = this.scope): void {
    if (this.active || this.destroyed) return;
    this.active = true;
    this.scope = scope;
    this.cachedMainTarget = null;
    this.lastKnownHref = window.location.href;
    this.lastPruneAt = Date.now();
    this.paragraphs.clear();
    this.paragraphsByContainer.clear();
    this.paragraphPlaceholderStyles.clear();
    this.pendingIds.clear();
    this.renderedIds.clear();
    this.skippedSameTextIds.clear();
    this.errorIds.clear();
    this.dynamicGlossaries = [];
    this.aiContext = undefined;
    this.aiContextAnalyzedUrl = undefined;
    this.disconnectDynamicObservers();
    this.restoreOptionLabels();
    this.syncTitleGuard(() => {
      removeRenderedTranslations(document);
    });
    this.cleanConfiguredShadowRoots();
    if (!this.stopMutation && document.body) {
      this.installMutationObserver();
    }
    this.syncModeAttribute(this.currentMode());
    this.notifyPageStateChanged();
    this.injectPageStyles();
    setRenderedMask(document, this.mask);
    if (!this.immediate) {
      this.viewport = observeViewport([], (ids) => {
        void this.translateParagraphIds(ids, "viewport");
      });
    }
    void this.rescan();
  }

  setMode(mode: TranslationMode): void {
    this.runtimeMode = mode;
    this.config = { ...this.config, translationMode: mode };
    if (this.active) {
      this.syncModeAttribute(mode);
    }
    this.syncTitleGuard(() => {
      setRenderedMode(document, mode);
    });
    for (const iframeDoc of this.adoptedIframes.keys()) {
      setRenderedMode(iframeDoc, mode);
    }
  }

  toggleOnlyTranslation(): void {
    const current = this.currentMode();
    this.setMode(current === "translation" ? "dual" : "translation");
  }

  togglePageEndImmediately(): void {
    if (this.active && this.immediate) {
      this.removeAll();
      return;
    }
    this.immediate = true;
    this.viewport?.disconnect();
    this.viewport = undefined;
    if (!this.active) this.start(this.scope);
    else void this.translateAllPending();
  }

  toggleMask(): void {
    this.mask = !this.mask;
    setRenderedMask(document, this.mask);
    for (const iframeDoc of this.adoptedIframes.keys()) {
      setRenderedMask(iframeDoc, this.mask);
    }
  }

  toggleHoverDirectly(): void {
    this.hoverDirectly = !this.hoverDirectly;
    this.installDirectHover();
  }

  toggleVideoSubtitlePreTranslation(): void {
    this.videoSubtitlePreTranslation = !this.videoSubtitlePreTranslation;
    document.dispatchEvent(
      new CustomEvent("imt:video-subtitle-pretranslation", {
        detail: { enabled: this.videoSubtitlePreTranslation },
      }),
    );
  }

  retryAllFailed(): void {
    if (!this.active || this.destroyed || this.errorIds.size === 0) return;
    const failedIds = [...this.errorIds].filter(
      (id) => this.paragraphs.has(id) && !this.pendingIds.has(id),
    );
    if (!failedIds.length) return;
    void this.translateParagraphIds(failedIds, "interactive");
  }

  translateWithService(serviceId: string): void {
    const scope = this.scope;
    this.removeAll();
    this.runtimeService = resolveServiceCommandId(
      serviceId,
      this.config.services,
    );
    this.refreshServicePlaceholders();
    this.start(scope);
  }

  private translationConfigFingerprint(
    config: AdvancedPageConfig,
    rule: AdvancedPageRule,
    scope: "main" | "whole",
    configuredTranslationMode: TranslationMode = config.translationMode,
  ): string {
    return JSON.stringify({
      service: config.service,
      services: config.services,
      sourceLanguage: config.sourceLanguage,
      targetLanguage: config.targetLanguage,
      translationLanguagePairs: config.translationLanguagePairs ?? [],
      promptPreset: config.promptPreset,
      glossaries: config.glossaries,
      translateMainOnly: config.translateMainOnly,
      translateWholePageControls:
        scope === "whole" ? config.translateWholePageControls : undefined,
      translationMode: configuredTranslationMode,
      translationModeUrlPattern: config.translationModeUrlPattern,
      translationModeLanguagePattern: config.translationModeLanguagePattern,
      rule,
    });
  }

  private syncMutationObserverIfNeeded(
    prevMutationExclude: string,
    prevAiStreaming: string,
  ): void {
    const nextMutationExclude = JSON.stringify(
      this.rule.mutationExcludeSelectors ?? [],
    );
    const nextAiStreaming = JSON.stringify(
      this.rule.aiStreamingSelectors ?? [],
    );
    if (
      !this.stopMutation ||
      nextMutationExclude !== prevMutationExclude ||
      nextAiStreaming !== prevAiStreaming
    ) {
      this.installMutationObserver();
    }
  }

  /**
   * Replace only the resolved rule (e.g., after re-evaluating `selectorMatches`
   * on a hydrated SPA) without resetting runtime toggles or enhanced page language,
   * while keeping mutation observer filters in sync.
   */
  updateRule(rule: Rule): void {
    const prevMutationExclude = JSON.stringify(
      this.rule.mutationExcludeSelectors ?? [],
    );
    const prevAiStreaming = JSON.stringify(
      this.rule.aiStreamingSelectors ?? [],
    );
    this.rule = rule as AdvancedPageRule;
    this.syncMutationObserverIfNeeded(prevMutationExclude, prevAiStreaming);
  }

  /** Trigger a lightweight rescan after a late rule update while active. */
  rescanActive(): void {
    if (!this.active) return;
    this.injectPageStyles();
    void this.rescan();
  }

  update(config: Config, rule: Rule): void {
    const nextConfig = config as AdvancedPageConfig;
    const nextRule = rule as AdvancedPageRule;
    const wasActive = this.active;
    const prevEffectiveMode = this.lastEffectiveMode;
    const prevTranslateMainOnly = this.config.translateMainOnly;
    const prevScope = this.scope;
    const nextScope: "main" | "whole" =
      nextConfig.translateMainOnly !== prevTranslateMainOnly
        ? nextConfig.translateMainOnly === false
          ? "whole"
          : "main"
        : prevScope;
    const prevEditEnabled = this.config.enableEditTranslation === true;
    const prevHoverDirectly = this.hoverDirectly;
    const prevImmediate = this.immediate;
    const prevMutationExclude = JSON.stringify(
      this.rule.mutationExcludeSelectors ?? [],
    );
    const prevAiStreaming = JSON.stringify(
      this.rule.aiStreamingSelectors ?? [],
    );
    const translationChanged =
      this.translationConfigFingerprint(
        this.config,
        this.rule,
        prevScope,
        this.configuredTranslationMode,
      ) !==
      this.translationConfigFingerprint(
        nextConfig,
        nextRule,
        nextScope,
        nextConfig.translationMode,
      );
    const currentHref = window.location.href;
    const urlChanged = currentHref !== this.lastKnownHref;
    if (urlChanged) {
      this.lastKnownHref = currentHref;
      this.cachedMainTarget = null;
      this.dynamicGlossaries = [];
      this.aiContext = undefined;
      this.aiContextAnalyzedUrl = undefined;
    }

    if (wasActive && translationChanged) {
      this.removeAll();
    }

    this.config = nextConfig;
    this.rule = nextRule;
    this.configuredTranslationMode = nextConfig.translationMode;
    setUiLocaleOverride(this.config.uiLanguage);
    this.refreshServicePlaceholders();

    if (this.config.translateMainOnly !== prevTranslateMainOnly) {
      this.scope = this.config.translateMainOnly === false ? "whole" : "main";
      this.cachedMainTarget = null;
    }
    this.overrideStore = new TranslationOverrideStore(window.location.hostname);
    this.pageLanguage = detectPageLanguage(document);
    this.immediate = this.config.translateToPageEndImmediately === true;
    this.mask = this.config.translationMask === true;
    this.hoverDirectly = this.config.hoverTranslateDirectly === true;
    this.videoSubtitlePreTranslation = this.config.subtitle.preTranslation;
    if (translationChanged) {
      this.runtimeMode = undefined;
      this.runtimeService = undefined;
    }

    this.syncMutationObserverIfNeeded(prevMutationExclude, prevAiStreaming);
    if ((this.config.enableEditTranslation === true) !== prevEditEnabled) {
      this.installEditing();
    }
    if (this.hoverDirectly !== prevHoverDirectly) {
      this.installDirectHover();
    }

    if (wasActive && translationChanged) {
      this.start(
        this.config.translateMainOnly !== prevTranslateMainOnly
          ? this.scope
          : prevScope,
      );
    } else if (wasActive) {
      const nextEffectiveMode = this.currentMode();
      this.syncModeAttribute(nextEffectiveMode);
      if (
        prevEffectiveMode !== undefined &&
        nextEffectiveMode !== prevEffectiveMode
      ) {
        this.syncTitleGuard(() => {
          setRenderedMode(document, nextEffectiveMode);
        });
        for (const iframeDoc of this.adoptedIframes.keys()) {
          setRenderedMode(iframeDoc, nextEffectiveMode);
        }
      }
      this.injectPageStyles();
      setRenderedMask(document, this.mask);
      const styleUpdate = {
        theme: this.currentTheme(),
        style: this.targetStyleOptions(),
      };
      updateRenderedStyles(document, styleUpdate);
      for (const iframeDoc of this.adoptedIframes.keys()) {
        injectStyles(iframeDoc, this.extraCss());
        setRenderedMask(iframeDoc, this.mask);
        updateRenderedStyles(iframeDoc, styleUpdate);
      }
      if (this.immediate && !prevImmediate) {
        this.viewport?.disconnect();
        this.viewport = undefined;
        void this.translateAllPending();
      } else if (!this.immediate && prevImmediate) {
        this.viewport?.disconnect();
        const untranslated = [...this.paragraphs.values()].filter(
          (p) => !this.pendingIds.has(p.id) && !this.renderedIds.has(p.id),
        );
        this.viewport = observeViewport(untranslated, (ids) => {
          void this.translateParagraphIds(ids, "viewport");
        });
      }
      if (urlChanged) {
        this.pruneDisconnected();
        void this.rescan();
      }
    }
  }

  async translateParagraph(container: Element): Promise<void> {
    if (this.servicePlaceholdersReady) {
      await this.servicePlaceholdersReady;
    }
    const hoverRule: AdvancedPageRule = { ...this.rule, selectors: [] };
    const placeholderStyle = this.currentPlaceholderStyle();
    const extracted = extractParagraphs(container, hoverRule, {
      placeholderStyle,
      onShadowRoot: (sr, host) => this.observeShadowRoot(sr, host),
    }) as AdvancedParagraph[];
    const directMatches = extracted.filter(
      (candidate) => candidate.container === container,
    );
    const targets = directMatches.length ? directMatches : extracted;
    if (!targets.length) return;

    this.injectPageStyles();
    setRenderedMask(document, this.mask);

    const queued: string[] = [];
    for (const paragraph of targets) {
      this.syncShadowStyles(paragraph);
      if (!this.registerParagraph(paragraph, placeholderStyle)) continue;
      const override = await this.overrideStore.get(paragraph.id);
      if (this.paragraphs.get(paragraph.id) !== paragraph) continue;
      if (override !== undefined) {
        this.renderText(paragraph, override, false);
      } else {
        queued.push(paragraph.id);
      }
    }
    if (queued.length) {
      await this.translateParagraphIds(queued, "interactive");
    }
  }

  restoreParagraph(container: Element): void {
    for (const [trackedContainer, ids] of [
      ...this.paragraphsByContainer.entries(),
    ]) {
      if (
        trackedContainer === container ||
        container.contains(trackedContainer)
      ) {
        for (const id of [...ids]) {
          const paragraph = this.paragraphs.get(id);
          if (paragraph) {
            this.retireParagraph(paragraph);
          }
        }
      }
    }
    removeRenderedTranslations(container);
    this.emitState();
  }

  translateText(text: string, from: string, to: string): Promise<string> {
    return this.requestText(text, from, to, "interactive");
  }

  translateActiveInput(): void {
    const input = getActiveInputSnapshot();
    if (!input?.text.trim()) return;
    const { field, text } = input;
    const requestId = ++this.inputRequestId;
    const targetLanguage = resolveInputTargetLanguage(
      field,
      text,
      this.config,
      window.location.hostname,
    );
    void this.translateText(text, this.config.sourceLanguage, targetLanguage)
      .then((translation) => {
        if (this.destroyed || requestId !== this.inputRequestId) return;
        const current = getActiveInputSnapshot();
        if (current?.field !== field || current.text !== text) return;
        writeTranslatedTextToField(field, translation, {
          mode: this.config.input.mode,
          originalText: text,
        });
      })
      .catch(() => undefined);
  }

  removeAll(): void {
    this.active = false;
    this.generation += 1;
    this.cachedMainTarget = null;
    this.viewport?.disconnect();
    this.viewport = undefined;
    if (this.reconnectTimer !== undefined) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    for (const [requestId, request] of this.requests) {
      this.post({ type: "cancel", requestId });
      request.resolve();
      for (const id of request.remaining) {
        this.textWaiters.get(id)?.reject(new Error("Translation cancelled."));
        this.textWaiters.delete(id);
      }
    }
    this.requests.clear();
    this.pendingIds.clear();
    this.renderedIds.clear();
    this.skippedSameTextIds.clear();
    this.errorIds.clear();
    this.paragraphs.clear();
    this.paragraphsByContainer.clear();
    this.paragraphPlaceholderStyles.clear();
    this.dynamicGlossaries = [];
    this.aiContext = undefined;
    this.aiContextAnalyzedUrl = undefined;
    this.syncTitleGuard(() => {
      removeRenderedTranslations(document);
    });
    this.cleanConfiguredShadowRoots();
    this.cleanAdoptedIframes();
    this.disconnectDynamicObservers();
    this.restoreOptionLabels();
    this.restoreGlobalAttributes();
    this.clearModeAttribute();
    setRenderedMask(document, false);
    this.emitState();
  }

  destroy(): void {
    this.destroyed = true;
    this.removeAll();
    this.stopMutation?.();
    this.bodySwapObserver?.disconnect();
    this.bodySwapObserver = undefined;
    this.titleObserver?.disconnect();
    this.titleObserver = undefined;
    this.headTitleObserver?.disconnect();
    this.headTitleObserver = undefined;
    this.observedTitleElement = null;
    this.stopEditing?.();
    this.stopDirectHover?.();
    if (this.reconnectTimer !== undefined) clearTimeout(this.reconnectTimer);
    window.removeEventListener("pageshow", this.onPageShow);
    this.disconnectPort();
  }

  private disconnectPort(): void {
    const port = this.port;
    this.port = undefined;
    try {
      port?.disconnect();
    } catch {
      // Extension context may already be invalidated.
    }
  }

  private readonly onPageShow = (event: PageTransitionEvent): void => {
    if (!event.persisted) return;
    // BFCache can close only the worker end. The restored port still accepts
    // postMessage without delivering it. Leave idle pages disconnected.
    this.disconnectPort();
    if (this.requests.size > 0) this.connect();
  };

  state(): PageTranslationState {
    return pageTranslationState({
      active: this.active,
      total: this.paragraphs.size,
      pending: this.pendingIds.size,
      translated: this.renderedIds.size,
      errors: this.errorIds.size,
    });
  }

  private activeServiceId(): string {
    return this.runtimeService ?? this.rule.service ?? this.config.service;
  }

  private currentPlaceholderStyle(): PlaceholderStyle {
    const serviceId = this.activeServiceId();
    const configured = this.config.services?.[serviceId]?.placeholder;
    if (configured?.open && configured?.close) {
      return configured;
    }
    const discovered = this.serviceInfoMap.get(serviceId)?.placeholder;
    if (discovered?.open && discovered?.close) {
      return discovered;
    }
    return PLACEHOLDER_STYLE;
  }

  private isActiveServiceAi(): boolean {
    const serviceId = this.activeServiceId();
    const kind =
      this.config.services?.[serviceId]?.kind ??
      this.serviceInfoMap.get(serviceId)?.kind;
    return kind !== undefined && AI_SERVICE_KINDS.has(kind);
  }

  private refreshServicePlaceholders(): void {
    if (typeof browser?.runtime?.sendMessage !== "function") {
      return;
    }
    const pending = sendToBackground({ type: "getServices" })
      .then((services) => {
        if (!Array.isArray(services)) return;
        this.serviceInfoMap.clear();
        for (const info of services) {
          if (info?.id) {
            this.serviceInfoMap.set(info.id, info);
          }
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (this.servicePlaceholdersReady === pending) {
          this.servicePlaceholdersReady = undefined;
        }
      });
    this.servicePlaceholdersReady = pending;
  }

  private wholePageSkipSubtree(): ((element: Element) => boolean) | undefined {
    if (
      this.scope === "whole" &&
      this.config.translateWholePageControls !== true
    ) {
      return isShortInteractiveButton;
    }
    return undefined;
  }

  private extractionRule(): AdvancedPageRule {
    if (this.scope !== "whole") {
      return this.rule;
    }
    const skipControls = this.config.translateWholePageControls !== true;
    const hasExplicitExcludes = Array.isArray(this.rule.excludeSelectors);
    const existingSafe = (this.rule.excludeSelectors ?? []).filter(
      (selector) =>
        WHOLE_PAGE_SAFE_EXCLUDE_SELECTORS.has(selector) ||
        (skipControls && WHOLE_PAGE_CONTROL_EXCLUDE_SELECTORS.has(selector)),
    );
    const baseSafety = hasExplicitExcludes
      ? ['[contenteditable]:not([contenteditable="false"])']
      : WHOLE_PAGE_CORE_SAFETY_SELECTORS;
    const excludeSelectors = Array.from(
      new Set([...baseSafety, ...existingSafe]),
    );
    return {
      ...this.rule,
      selectors: [],
      excludeSelectors,
      excludeSelectorsRegexes: undefined,
    };
  }

  private syncModeAttribute(mode: TranslationMode): void {
    this.lastEffectiveMode = mode;
    document.documentElement?.setAttribute("data-imt-mode", mode);
    for (const iframeDoc of this.adoptedIframes.keys()) {
      iframeDoc.documentElement?.setAttribute("data-imt-mode", mode);
    }
  }

  private clearModeAttribute(): void {
    this.lastEffectiveMode = undefined;
    document.documentElement?.removeAttribute("data-imt-mode");
    for (const iframeDoc of this.adoptedIframes.keys()) {
      iframeDoc.documentElement?.removeAttribute("data-imt-mode");
    }
  }

  private syncTitleGuard<T>(fn: () => T): T {
    try {
      return fn();
    } finally {
      this.lastOwnTitle = document.title;
    }
  }

  private currentMode(): TranslationMode {
    return (
      this.runtimeMode ??
      resolveTranslationMode(
        this.config,
        this.rule,
        window.location.href,
        this.pageLanguage,
      )
    );
  }

  private currentTheme(): string {
    return resolveTranslationTheme(
      this.config,
      this.rule,
      window.location.href,
    );
  }

  private targetStyleOptions() {
    return {
      font: this.config.font,
      fontSize:
        typeof this.config.translationFontSize === "number"
          ? `${this.config.translationFontSize}px`
          : this.config.translationFontSize,
      color: this.config.translationColor,
      lineHeight: this.config.translationLineHeight,
      gap: this.config.translationGap,
    };
  }

  private extraCss(): string[] {
    return [
      ...(this.rule.injectedCss ?? []),
      this.config.globalCustomCss ?? "",
    ].filter(Boolean);
  }

  private injectPageStyles(): void {
    injectStyles(document, this.extraCss());
  }

  private syncShadowStyles(paragraph: Paragraph): void {
    const css = this.extraCss();
    ensureShadowStyles(paragraph.container, css);
    const firstNode = paragraph.nodes[0];
    if (firstNode) {
      ensureShadowStyles(firstNode, css);
    }
  }

  private mutationObserverOptions() {
    return {
      excludeSelectors: this.rule.mutationExcludeSelectors,
      aiStreamingSelectors: this.rule.aiStreamingSelectors,
    };
  }

  private installMutationObserver(): void {
    this.stopMutation?.();
    this.stopMutation = undefined;
    this.observedBody = document.body;
    if (!document.body) return;
    this.stopMutation = observeMutations(
      document.body,
      (nodes) => {
        if (this.active) void this.rescan(nodes);
      },
      this.mutationObserverOptions(),
    );
  }

  private installBodySwapObserver(): void {
    this.bodySwapObserver?.disconnect();
    this.bodySwapObserver = undefined;
    if (!document.documentElement || typeof MutationObserver === "undefined") {
      return;
    }
    this.bodySwapObserver = new MutationObserver(() => {
      if (this.destroyed) return;
      if (
        (!this.headTitleObserver && document.head) ||
        document.querySelector("title") !== this.observedTitleElement
      ) {
        this.installTitleObserver();
      }
      if (document.body && document.body !== this.observedBody) {
        this.installMutationObserver();
        this.cachedMainTarget = null;
        if (this.active) {
          this.pruneDisconnected();
          void this.rescan();
        }
      }
    });
    this.bodySwapObserver.observe(document.documentElement, {
      childList: true,
    });
  }

  private attachTitleElementObserver(): void {
    this.titleObserver?.disconnect();
    this.titleObserver = undefined;
    const titleEl = document.querySelector("title");
    this.observedTitleElement = titleEl;
    if (!titleEl || typeof MutationObserver === "undefined") return;
    this.lastOwnTitle = document.title;
    this.titleObserver = new MutationObserver(() => {
      this.handleExternalTitleChange();
    });
    this.titleObserver.observe(titleEl, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  }

  private installTitleObserver(): void {
    this.headTitleObserver?.disconnect();
    this.headTitleObserver = undefined;
    this.attachTitleElementObserver();
    if (!document.head || typeof MutationObserver === "undefined") return;
    this.headTitleObserver = new MutationObserver(() => {
      if (this.destroyed) return;
      const currentTitle = document.querySelector("title");
      if (currentTitle !== this.observedTitleElement) {
        this.attachTitleElementObserver();
        this.handleExternalTitleChange();
      }
    });
    this.headTitleObserver.observe(document.head, { childList: true });
  }

  private handleExternalTitleChange(): void {
    if (!this.active || this.destroyed) return;
    if (this.rule.isTranslateTitle === false) return;
    const nextTitle = document.title;
    if (nextTitle === this.lastOwnTitle) return;
    this.lastOwnTitle = nextTitle;

    const titleEl = document.querySelector("title");
    if (!titleEl) return;

    // Retire previous title paragraph while preserving the SPA's newly written title.
    const existingIds = this.paragraphsByContainer.get(titleEl);
    if (existingIds) {
      for (const id of [...existingIds]) {
        const prev = this.paragraphs.get(id);
        if (prev) {
          this.syncTitleGuard(() => {
            this.retireParagraph(prev);
            document.title = nextTitle;
          });
        }
      }
    }
    titleEl.removeAttribute("data-imt-id");

    const titleParagraph = extractTitle(document, this.extractionRule());
    if (!titleParagraph) return;
    const placeholderStyle = this.currentPlaceholderStyle();
    if (!this.registerParagraph(titleParagraph as AdvancedParagraph, placeholderStyle)) {
      return;
    }
    void this.translateParagraphIds([titleParagraph.id], "viewport");
  }

  private observeShadowRoot(shadowRoot: ShadowRoot, host: Element): void {
    if (this.destroyed || !this.active || this.shadowObservers.has(shadowRoot)) {
      return;
    }
    const stop = observeMutations(
      shadowRoot,
      (nodes) => {
        if (this.active) void this.rescan(nodes);
      },
      this.mutationObserverOptions(),
    );
    this.shadowObservers.set(shadowRoot, { host, stop });
  }

  private adoptIframe(iframe: HTMLIFrameElement, iframeDoc: Document): void {
    if (this.destroyed || !this.active || this.adoptedIframes.has(iframeDoc)) {
      return;
    }
    injectStyles(iframeDoc, this.extraCss());
    setRenderedMask(iframeDoc, this.mask);
    iframeDoc.documentElement?.setAttribute("data-imt-mode", this.currentMode());
    const stop = iframeDoc.body
      ? observeMutations(
          iframeDoc.body,
          (nodes) => {
            if (this.active) void this.rescan(nodes);
          },
          this.mutationObserverOptions(),
        )
      : () => undefined;
    this.adoptedIframes.set(iframeDoc, { iframe, stop });
  }

  private ensureSharedResizeObserver(): ResizeObserver | undefined {
    if (this.sharedResizeObserver) return this.sharedResizeObserver;
    if (typeof globalThis.ResizeObserver !== "function") return undefined;
    try {
      this.sharedResizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const cb = this.resizeCallbacks.get(entry.target);
          cb?.();
        }
      });
      return this.sharedResizeObserver;
    } catch {
      return undefined;
    }
  }

  private watchHiddenElement(element: Element, rescanRoot = element): void {
    if (this.destroyed || !this.active || this.watchedHidden.has(element)) {
      return;
    }
    if (this.watchedHidden.size >= MAX_WATCHED_HIDDEN) {
      for (const [el, stop] of [...this.watchedHidden.entries()]) {
        if (!el.isConnected) {
          stop();
          this.watchedHidden.delete(el);
        }
      }
      if (this.watchedHidden.size >= MAX_WATCHED_HIDDEN) return;
    }

    const unwatch = (): void => {
      const stop = this.watchedHidden.get(element);
      if (stop) {
        this.watchedHidden.delete(element);
        stop();
      }
    };

    const checkVisible = (): void => {
      if (this.destroyed || !this.active) {
        unwatch();
        return;
      }
      if (!element.isConnected) {
        unwatch();
        return;
      }
      if (isVisible(element)) {
        unwatch();
        void this.rescan([rescanRoot]);
      }
    };

    const resizeObserver = this.ensureSharedResizeObserver();
    if (resizeObserver) {
      try {
        this.resizeCallbacks.set(element, checkVisible);
        resizeObserver.observe(element);
      } catch {
        this.resizeCallbacks.delete(element);
      }
    }

    let attrObserver: MutationObserver | undefined;
    if (typeof MutationObserver !== "undefined") {
      attrObserver = new MutationObserver(() => {
        checkVisible();
      });
      const attrOptions: MutationObserverInit = {
        attributes: true,
        attributeFilter: ["class", "style", "hidden", "aria-hidden", "open"],
      };
      attrObserver.observe(element, attrOptions);
      let ancestor = element.parentElement;
      for (
        let depth = 0;
        depth < 2 && ancestor && ancestor !== document.documentElement;
        depth += 1
      ) {
        attrObserver.observe(ancestor, attrOptions);
        ancestor = ancestor.parentElement;
      }
    }

    this.watchedHidden.set(element, () => {
      this.resizeCallbacks.delete(element);
      try {
        this.sharedResizeObserver?.unobserve(element);
      } catch {
        // Ignore already-unobserved elements.
      }
      attrObserver?.disconnect();
    });
  }

  private disconnectDynamicObservers(): void {
    for (const { stop } of this.shadowObservers.values()) {
      stop();
    }
    this.shadowObservers.clear();
    for (const { stop } of this.adoptedIframes.values()) {
      stop();
    }
    this.adoptedIframes.clear();
    for (const stop of this.watchedHidden.values()) {
      stop();
    }
    this.watchedHidden.clear();
    this.sharedResizeObserver?.disconnect();
    this.sharedResizeObserver = undefined;
    this.resizeCallbacks.clear();
  }

  private cleanAdoptedIframes(): void {
    for (const iframeDoc of this.adoptedIframes.keys()) {
      try {
        removeRenderedTranslations(iframeDoc);
        setRenderedMask(iframeDoc, false);
        iframeDoc.documentElement?.removeAttribute("data-imt-mode");
      } catch {
        // Ignore detached/inaccessible iframe documents.
      }
    }
  }

  private restoreOptionLabel(element: Element): void {
    const saved = this.strippedOptionLabels.get(element);
    if (saved === undefined) return;
    this.strippedOptionLabels.delete(element);
    try {
      element.setAttribute("label", saved);
    } catch {
      // Ignore detached elements.
    }
  }

  private restoreOptionLabels(): void {
    for (const element of [...this.strippedOptionLabels.keys()]) {
      this.restoreOptionLabel(element);
    }
  }

  private installEditing(): void {
    this.stopEditing?.();
    this.stopEditing = installEditableTranslations(document, {
      enabled: this.config.enableEditTranslation === true,
      save: (id, translation) => this.overrideStore.set(id, translation),
    });
  }

  private installDirectHover(): void {
    this.stopDirectHover?.();
    this.stopDirectHover = undefined;
    if (!this.hoverDirectly) return;
    this.stopDirectHover = installDirectHoverTranslation(
      (container) => this.translateParagraph(container),
      this.rule.allBlockTags ?? [],
    );
  }

  private applyGlobalAttributes(): void {
    for (const element of this.appliedGlobalAttributes.keys()) {
      if (!element.isConnected) {
        this.appliedGlobalAttributes.delete(element);
      }
    }
    const attrsMap = this.rule.globalAttributes;
    if (!attrsMap) return;
    for (const [selector, attrs] of Object.entries(attrsMap)) {
      let elements: NodeListOf<Element>;
      try {
        elements = document.querySelectorAll(selector);
      } catch {
        continue;
      }
      for (const element of elements) {
        for (const [rawName, value] of Object.entries(attrs)) {
          const name = rawName.toLowerCase();
          if (!SAFE_GLOBAL_ATTRIBUTES.has(name)) continue;

          let saved = this.appliedGlobalAttributes.get(element);
          if (!saved) {
            saved = new Map<string, SavedGlobalAttribute>();
            this.appliedGlobalAttributes.set(element, saved);
          }

          if (name === "class") {
            const targetTokens = value.split(/\s+/).filter(Boolean);
            const targetSet = new Set(targetTokens);
            let record = saved.get("class");
            if (!record || record.kind !== "class") {
              record = { kind: "class", removed: [], added: [] };
              saved.set("class", record);
            }
            try {
              if (
                !targetSet.has("notranslate") &&
                element.classList.contains("notranslate")
              ) {
                element.classList.remove("notranslate");
                const addedIdx = record.added.indexOf("notranslate");
                if (addedIdx >= 0) {
                  record.added.splice(addedIdx, 1);
                } else if (!record.removed.includes("notranslate")) {
                  record.removed.push("notranslate");
                }
              }
              for (const token of targetTokens) {
                if (!element.classList.contains(token)) {
                  element.classList.add(token);
                  const removedIdx = record.removed.indexOf(token);
                  if (removedIdx >= 0) {
                    record.removed.splice(removedIdx, 1);
                  } else if (!record.added.includes(token)) {
                    record.added.push(token);
                  }
                }
              }
            } catch {
              // Ignore invalid class tokens.
            }
            continue;
          }

          if (!saved.has(name)) {
            saved.set(name, {
              kind: "attr",
              previous: element.getAttribute(name),
            });
          }
          try {
            element.setAttribute(name, value);
          } catch {
            // Ignore invalid attribute names.
          }
        }
      }
    }
  }

  private restoreGlobalAttributes(): void {
    for (const [element, saved] of this.appliedGlobalAttributes) {
      for (const [name, entry] of saved) {
        try {
          if (entry.kind === "class") {
            for (const token of entry.added) element.classList.remove(token);
            for (const token of entry.removed) element.classList.add(token);
          } else if (entry.previous === null) {
            element.removeAttribute(name);
          } else {
            element.setAttribute(name, entry.previous);
          }
        } catch {
          // Ignore detached or invalid elements.
        }
      }
    }
    this.appliedGlobalAttributes.clear();
  }

  private cleanConfiguredShadowRoots(
    root: Document | ShadowRoot = document,
    visited = new Set<ShadowRoot>(),
  ): void {
    if (root === document) {
      for (const [shadow, entry] of this.shadowObservers) {
        if (visited.has(shadow)) continue;
        visited.add(shadow);
        removeRenderedTranslations(shadow);
        entry.host.classList.remove("imt-translation-mask");
        this.cleanConfiguredShadowRoots(shadow, visited);
      }
    }
    const selectors = this.rule.shadowRootSelectors;
    if (!selectors?.length) return;
    for (const selector of selectors) {
      let hosts: NodeListOf<Element>;
      try {
        hosts = root.querySelectorAll(selector);
      } catch {
        continue;
      }
      for (const host of hosts) {
        const shadow = host.shadowRoot;
        if (!shadow || visited.has(shadow)) continue;
        visited.add(shadow);
        removeRenderedTranslations(shadow);
        host.classList.remove("imt-translation-mask");
        this.cleanConfiguredShadowRoots(shadow, visited);
      }
    }
  }

  private promoteToTrackedAncestor(
    element: Element,
    boundary: Element | null,
  ): Element {
    const isBlockBoundary = isRunSeparatorElement(element);
    let cursor: Element | null = element;
    while (cursor && cursor !== document.documentElement) {
      const ids = this.paragraphsByContainer.get(cursor);
      if (ids && ids.size > 0) {
        if (cursor === element) return cursor;
        for (const id of ids) {
          const prev = this.paragraphs.get(id);
          if (!prev) continue;
          if (
            nodesOverlap(prev.nodes, [element]) ||
            (!isBlockBoundary && nodesOverlap(prev.nodes, [element], cursor))
          ) {
            return cursor;
          }
        }
      }
      if ((boundary && cursor === boundary) || cursor === document.body) {
        break;
      }
      cursor = cursor.parentElement;
    }
    return element;
  }

  private scanOptions(
    placeholderStyle: PlaceholderStyle,
    shouldSkipSubtree?: ExtractParagraphsOptions["shouldSkipSubtree"],
  ): ExtractParagraphsOptions {
    return {
      placeholderStyle,
      shouldSkipSubtree,
      onSkippedHidden: this.active
        ? (el) => this.watchHiddenElement(el)
        : undefined,
      onShadowRoot: this.active
        ? (sr, host) => this.observeShadowRoot(sr, host)
        : undefined,
      onAdoptableIframe: this.active
        ? (iframe, doc) => this.adoptIframe(iframe, doc)
        : undefined,
    };
  }

  private extractFromMutatedNodes(
    mutatedNodes: readonly Node[],
    rule: AdvancedPageRule,
    mainTarget: Element | null,
    placeholderStyle: PlaceholderStyle,
  ): AdvancedParagraph[] {
    const results: AdvancedParagraph[] = [];
    const seenIds = new Set<string>();
    const seenTargets = new Set<Element>();
    const pushAll = (items: Paragraph[]): void => {
      for (const item of items) {
        if (seenIds.has(item.id)) continue;
        seenIds.add(item.id);
        results.push(item as AdvancedParagraph);
      }
    };

    const selectors = rule.selectors ?? [];
    const noSelectorRule: AdvancedPageRule = selectors.length
      ? { ...rule, selectors: [] }
      : rule;
    const isSubtractiveMainMode = this.scope === "main" && !selectors.length;
    const wholeSkipSubtree = this.wholePageSkipSubtree();
    const outerOpts = this.scanOptions(
      placeholderStyle,
      isSubtractiveMainMode ? isShortChromeRegion : wholeSkipSubtree,
    );
    const reportHidden = chromeHiddenReporter(rule, outerOpts.onSkippedHidden);
    const mainOpts = this.scanOptions(
      placeholderStyle,
      isSubtractiveMainMode ? isShortNavRegion : wholeSkipSubtree,
    );

    for (const node of mutatedNodes) {
      if (!node.isConnected) continue;

      const rawTarget =
        node.nodeType === Node.ELEMENT_NODE
          ? (node as Element)
          : node.parentElement;
      if (!rawTarget) continue;

      const shortBtn = wholeSkipSubtree
        ? findShortInteractiveButtonAncestor(rawTarget)
        : null;
      if (shortBtn) {
        const affectedParents = this.retireTrackedSubtree(shortBtn);
        for (const parent of affectedParents) {
          if (seenTargets.has(parent)) continue;
          seenTargets.add(parent);
          pushAll(extractParagraphs(parent, rule, outerOpts));
        }
        continue;
      }

      const insideMain = Boolean(mainTarget && mainTarget.contains(rawTarget));
      const boundary = insideMain ? mainTarget : null;
      if (isSubtractiveMainMode && isInsideShortChromeRegion(rawTarget, boundary, reportHidden)) {
        continue;
      }
      const target = this.promoteToTrackedAncestor(rawTarget, boundary);
      if (seenTargets.has(target)) continue;
      seenTargets.add(target);
      const opts = insideMain ? mainOpts : outerOpts;

      if (selectors.length) {
        const insideSelectorRoot = selectors.some((sel) => {
          try {
            return target.closest(sel) !== null;
          } catch {
            return false;
          }
        });
        if (insideSelectorRoot) {
          pushAll(extractParagraphs(target, noSelectorRule, opts));
        } else {
          pushAll(extractParagraphs(target, rule, opts));
        }
      } else {
        pushAll(extractParagraphs(target, rule, opts));
      }
    }

    return results;
  }

  /** Evict detached paragraph containers from controller, viewport, and render state. */
  pruneDisconnected(): number {
    let pruned = 0;
    for (const paragraph of [...this.paragraphs.values()]) {
      if (!paragraph.container.isConnected) {
        this.retireParagraph(paragraph);
        pruned += 1;
      }
    }
    for (const [container, ids] of [...this.paragraphsByContainer.entries()]) {
      if (!container.isConnected) {
        for (const id of ids) {
          this.pendingIds.delete(id);
          this.renderedIds.delete(id);
          this.skippedSameTextIds.delete(id);
          this.errorIds.delete(id);
          this.paragraphPlaceholderStyles.delete(id);
          this.viewport?.remove(id);
        }
        this.paragraphsByContainer.delete(container);
      }
    }
    for (const [shadow, entry] of [...this.shadowObservers.entries()]) {
      if (!entry.host.isConnected) {
        entry.stop();
        this.shadowObservers.delete(shadow);
      }
    }
    for (const [iframeDoc, entry] of [...this.adoptedIframes.entries()]) {
      if (!entry.iframe.isConnected) {
        entry.stop();
        this.adoptedIframes.delete(iframeDoc);
      }
    }
    for (const [el, stop] of [...this.watchedHidden.entries()]) {
      if (!el.isConnected) {
        stop();
        this.watchedHidden.delete(el);
      }
    }
    this.viewport?.pruneDisconnected();
    pruneDisconnectedStates();
    this.lastPruneAt = Date.now();
    return pruned;
  }

  private maybePruneDisconnected(): void {
    if (this.paragraphs.size === 0) return;
    const elapsed = Date.now() - this.lastPruneAt;
    if (elapsed < PRUNE_MIN_COOLDOWN_MS) return;
    if (
      this.paragraphs.size > PRUNE_PARAGRAPH_THRESHOLD ||
      elapsed >= PRUNE_INTERVAL_MS
    ) {
      this.pruneDisconnected();
    }
  }

  private resolveMainTarget(isMutationRescan: boolean): Element | null {
    if (this.scope !== "main" || this.rule.selectors?.length) {
      return null;
    }
    const href = window.location.href;
    if (
      isMutationRescan &&
      this.cachedMainTarget &&
      this.cachedMainTarget.url === href &&
      this.cachedMainTarget.element?.isConnected
    ) {
      return this.cachedMainTarget.element;
    }
    const element = findMainContent(document);
    this.cachedMainTarget = { url: href, element };
    return element;
  }

  private async rescan(mutatedNodes?: readonly Node[]): Promise<void> {
    if (!this.active || !document.body) return;
    const generation = this.generation;
    if (this.servicePlaceholdersReady) {
      await this.servicePlaceholdersReady;
    }
    if (!this.active || generation !== this.generation || !document.body) return;

    this.maybePruneDisconnected();
    this.applyGlobalAttributes();
    const rule = this.extractionRule();
    const placeholderStyle = this.currentPlaceholderStyle();
    const isMutationRescan = Boolean(mutatedNodes && mutatedNodes.length > 0);
    const mainTarget = this.resolveMainTarget(isMutationRescan);

    let found: AdvancedParagraph[];
    if (mutatedNodes && mutatedNodes.length > 0) {
      found = this.extractFromMutatedNodes(
        mutatedNodes,
        rule,
        mainTarget,
        placeholderStyle,
      );
    } else if (this.scope === "main" && !rule.selectors?.length) {
      const seenIds = new Set<string>();
      found = [];
      const appendUnique = (items: Paragraph[]): void => {
        for (const item of items) {
          if (seenIds.has(item.id)) continue;
          seenIds.add(item.id);
          found.push(item as AdvancedParagraph);
        }
      };

      const title = extractTitle(document, rule);
      if (title) appendUnique([title]);

      const headline = mainTarget
        ? findMainHeadline(document, mainTarget, rule.excludeSelectors ?? [])
        : null;
      if (headline) {
        appendUnique(
          extractParagraphs(headline, rule, this.scanOptions(placeholderStyle)),
        );
      }
      if (mainTarget) {
        appendUnique(
          extractParagraphs(
            mainTarget,
            rule,
            this.scanOptions(placeholderStyle, isShortNavRegion),
          ),
        );
      }
      // Subtractive pass: scan remaining document.body subtrees (comments,
      // multi-section content, author bios, portaled modals) while skipping
      // already-visited mainTarget/headline and short UI chrome landmarks.
      appendUnique(
        extractParagraphs(
          document.body,
          rule,
          this.scanOptions(
            placeholderStyle,
            (el, onHidden) =>
              el === mainTarget ||
              el === headline ||
              isShortChromeRegion(el, onHidden),
          ),
        ),
      );
    } else {
      found = extractParagraphs(
        document.body,
        rule,
        this.scanOptions(placeholderStyle, this.wholePageSkipSubtree()),
      ) as AdvancedParagraph[];
      const title = extractTitle(document, rule);
      if (title) found.unshift(title as AdvancedParagraph);
    }

    if (!isMutationRescan) {
      this.maybeTriggerAiContextAnalysis(found, generation);
    }

    const queued: string[] = [];
    for (const paragraph of found) {
      this.syncShadowStyles(paragraph);
      if (!this.registerParagraph(paragraph, placeholderStyle)) continue;
      const override = await this.overrideStore.get(paragraph.id);
      if (!this.active || generation !== this.generation) return;
      if (this.paragraphs.get(paragraph.id) !== paragraph) continue;
      if (override !== undefined) this.renderText(paragraph, override, false);
      else queued.push(paragraph.id);
    }
    if (!this.active || generation !== this.generation) return;
    if (this.immediate) {
      await this.translateIdsImmediately(queued);
    } else {
      for (const id of queued) {
        const paragraph = this.paragraphs.get(id);
        if (paragraph) this.viewport?.add([id, paragraph.container]);
      }
    }
    if (generation !== this.generation) return;
    this.emitState();
  }

  private retireTrackedSubtree(root: Element): Element[] {
    const affectedParents: Element[] = [];
    for (const [container, ids] of [...this.paragraphsByContainer.entries()]) {
      if (container === root || root.contains(container)) {
        for (const id of [...ids]) {
          const paragraph = this.paragraphs.get(id);
          if (paragraph) this.retireParagraph(paragraph);
        }
        continue;
      }
      if (container.contains(root)) {
        let retired = false;
        for (const id of [...ids]) {
          const paragraph = this.paragraphs.get(id);
          if (paragraph && nodesOverlap(paragraph.nodes, [root], container)) {
            this.retireParagraph(paragraph);
            retired = true;
          }
        }
        if (retired) {
          affectedParents.push(container);
        }
      }
    }
    return affectedParents;
  }

  private retireParagraph(prev: AdvancedParagraph): void {
    this.paragraphs.delete(prev.id);
    this.paragraphPlaceholderStyles.delete(prev.id);
    this.pendingIds.delete(prev.id);
    this.renderedIds.delete(prev.id);
    this.skippedSameTextIds.delete(prev.id);
    this.errorIds.delete(prev.id);
    const containerIds = this.paragraphsByContainer.get(prev.container);
    if (containerIds) {
      containerIds.delete(prev.id);
      if (containerIds.size === 0) {
        this.paragraphsByContainer.delete(prev.container);
      }
    }
    for (const [requestId, request] of this.requests) {
      if (request.remaining.delete(prev.id) && request.remaining.size === 0) {
        this.requests.delete(requestId);
        this.post({ type: "cancel", requestId });
        request.resolve();
      }
    }
    this.viewport?.remove(prev.id);
    this.restoreOptionLabel(prev.container);
    removeTranslation(prev);
  }

  private isStaleOrDetached(existing: AdvancedParagraph): boolean {
    if (!existing.container.isConnected) {
      return true;
    }
    if (
      existing.container.tagName.toUpperCase() !== "TITLE" &&
      this.renderedIds.has(existing.id) &&
      !this.skippedSameTextIds.has(existing.id) &&
      !hasConnectedRenderedTarget(existing)
    ) {
      return true;
    }
    return false;
  }

  private findOverlappingParagraphs(
    paragraph: AdvancedParagraph,
  ): AdvancedParagraph[] {
    const matches: AdvancedParagraph[] = [];
    const seenIds = new Set<string>();
    const addMatch = (prev: AdvancedParagraph): void => {
      if (seenIds.has(prev.id)) return;
      seenIds.add(prev.id);
      matches.push(prev);
    };

    // 1. Same container overlap
    const sameIds = this.paragraphsByContainer.get(paragraph.container);
    if (sameIds && sameIds.size > 0) {
      for (const id of sameIds) {
        const prev = this.paragraphs.get(id);
        if (!prev) continue;
        if (nodesOverlap(prev.nodes, paragraph.nodes, paragraph.container)) {
          addMatch(prev);
        }
      }
    }

    // 2. Ancestor container overlap (e.g., inline <span> inside an already-tracked <p>)
    let ancestor: Element | null = paragraph.container.parentElement;
    while (ancestor && ancestor !== document.documentElement) {
      const ancestorIds = this.paragraphsByContainer.get(ancestor);
      if (ancestorIds && ancestorIds.size > 0) {
        for (const id of ancestorIds) {
          const prev = this.paragraphs.get(id);
          if (!prev) continue;
          if (
            nodesOverlap(prev.nodes, [paragraph.container]) ||
            nodesOverlap(prev.nodes, paragraph.nodes)
          ) {
            addMatch(prev);
          }
        }
      }
      if (ancestor === document.body) break;
      ancestor = ancestor.parentElement;
    }

    // 3. Descendant container overlap (e.g., outer <p> wrapping an already-tracked inline <span>)
    if (this.paragraphsByContainer.size > 0) {
      const checkDescendant = (el: Element): void => {
        if (el === paragraph.container) return;
        const descIds = this.paragraphsByContainer.get(el);
        if (!descIds || descIds.size === 0) return;
        for (const id of descIds) {
          const prev = this.paragraphs.get(id);
          if (!prev) continue;
          if (
            nodesOverlap(prev.nodes, paragraph.nodes) ||
            nodesOverlap([el], paragraph.nodes)
          ) {
            addMatch(prev);
          }
        }
      };
      for (const node of paragraph.nodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const el = node as Element;
        checkDescendant(el);
        for (const desc of el.querySelectorAll("*")) {
          checkDescendant(desc);
        }
      }
    }

    return matches;
  }

  private liveRuns({ container, id }: Paragraph): Paragraph[] {
    return extractParagraphs(
      container,
      { ...this.extractionRule(), selectors: [] },
      {
        placeholderStyle: this.paragraphPlaceholderStyles.get(id),
        shouldSkipSubtree: this.wholePageSkipSubtree(),
      },
    ).filter(p => p.container === container);
  }

  // Preserve the identity held by the viewport, pending batches and AI sample
  // only when the same run survives. Never replay different text under its id.
  private adoptMatchingRun(paragraph: Paragraph, runs: Paragraph[]): boolean {
    const matches = runs.filter(p => p.container === paragraph.container && p.text === paragraph.text);
    const fresh = matches.length === 1 ? matches[0] : matches.find(p => p.id === paragraph.id);
    if (!fresh) return false;
    paragraph.nodes = fresh.nodes;
    paragraph.placeholders = fresh.placeholders;
    paragraph.sourceElements = fresh.sourceElements;
    const omitted = omittedBranches.get(fresh);
    if (omitted) omittedBranches.set(paragraph, omitted);
    else omittedBranches.delete(paragraph);
    return true;
  }

  private refreshSources(paragraph: Paragraph, fresh?: Paragraph): boolean {
    if (!paragraph.container.isConnected) return false;
    if (
      !paragraph.nodes.some(detached) &&
      !paragraph.sourceElements?.some(detached) &&
      (!paragraph.placeholders.size || !Array.from(paragraph.placeholders.values()).some(detached))
    ) return true;

    return this.adoptMatchingRun(paragraph, fresh ? [fresh] : this.liveRuns(paragraph));
  }

  private registerParagraph(
    paragraph: AdvancedParagraph,
    placeholderStyle: PlaceholderStyle = this.currentPlaceholderStyle(),
  ): boolean {
    if (
      this.paragraphs.has(paragraph.id) ||
      this.pendingIds.has(paragraph.id) ||
      this.renderedIds.has(paragraph.id)
    ) {
      const existing = this.paragraphs.get(paragraph.id);
      if (existing && this.isStaleOrDetached(existing)) {
        this.retireParagraph(existing);
      } else {
        if (existing) this.refreshSources(existing, paragraph);
        return false;
      }
    }

    const overlapping = this.findOverlappingParagraphs(paragraph);
    const retiredIds = new Set<string>();
    for (const prev of overlapping) {
      if (
        this.renderedIds.has(prev.id) &&
        isIntactInPlaceParagraph(prev, paragraph.nodes)
      ) {
        return false;
      }
      if (
        prev.text === paragraph.text &&
        (this.paragraphs.has(prev.id) ||
          this.pendingIds.has(prev.id) ||
          this.renderedIds.has(prev.id))
      ) {
        if (this.isStaleOrDetached(prev)) {
          this.retireParagraph(prev);
          retiredIds.add(prev.id);
          continue;
        }
        this.refreshSources(prev, paragraph);
        return false;
      }
    }

    for (const prev of overlapping) {
      if (!retiredIds.has(prev.id)) {
        this.retireParagraph(prev);
      }
    }

    const detected = detectTextLanguage(paragraph.text);
    paragraph.lang = detected;
    if (
      this.rule.sameLangCheck !== false &&
      isParagraphTargetLanguage(
        paragraph.text,
        this.config.targetLanguage,
        this.config.translationLanguagePairs,
        {
          sourceLanguage: this.config.sourceLanguage,
          pageLanguage: this.pageLanguage,
        },
      )
    ) {
      return false;
    }
    this.paragraphs.set(paragraph.id, paragraph);
    this.paragraphPlaceholderStyles.set(paragraph.id, placeholderStyle);
    let containerIds = this.paragraphsByContainer.get(paragraph.container);
    if (!containerIds) {
      containerIds = new Set<string>();
      this.paragraphsByContainer.set(paragraph.container, containerIds);
    }
    containerIds.add(paragraph.id);
    return true;
  }

  private async translateAllPending(): Promise<void> {
    const ids = [...this.paragraphs.keys()].filter(
      (id) => !this.pendingIds.has(id) && !this.renderedIds.has(id),
    );
    await this.translateIdsImmediately(ids);
  }

  private translateIdsImmediately(ids: readonly string[]): Promise<void> {
    const chunks: string[][] = [];
    for (let index = 0; index < ids.length; index += IMMEDIATE_BATCH_SIZE) {
      chunks.push(ids.slice(index, index + IMMEDIATE_BATCH_SIZE));
    }
    return translateImmediately(
      chunks,
      (chunk) => this.translateParagraphIds(chunk, "normal"),
      { concurrency: this.config.immediateTranslationConcurrency ?? 4 },
    );
  }

  private canDispatch(
    paragraph: AdvancedParagraph,
    visible: (el: Element) => boolean,
  ): boolean {
    if (visible(paragraph.container) && !this.refreshSources(paragraph)) {
      // The old run no longer exists. Let normal scanning register changed
      // prose and watch newly hidden descendants instead of sending stale text.
      this.retireParagraph(paragraph);
      void this.rescan([paragraph.container]);
      return false;
    }
    const hidden = hiddenSource(paragraph, visible);
    if (!hidden) return true;
    // A newly inserted decoration can be invisible without hiding any of
    // the queued prose. Let the scanner omit it and refresh the placeholders.
    const live = hidden !== paragraph.container ? this.liveRuns(paragraph) : [];
    if (this.adoptMatchingRun(paragraph, live)) return true;
    // The viewport observer has consumed this id. Drop the stale snapshot
    // so the reveal scan can register fresh text, even under the same id.
    this.retireParagraph(paragraph);
    if (hidden.isConnected) {
      // A single hidden wrapper can cover many pending paragraphs.
      let target = hidden;
      let parent = parentCrossingShadow(target);
      while (parent && !visible(parent)) {
        target = parent;
        parent = parentCrossingShadow(target);
      }
      if (shouldWatchHidden(target)) {
        // Inline text belongs to the original run. Re-extract the whole run
        // on reveal rather than translating the newly visible word alone.
        this.watchHiddenElement(
          target,
          hidden === paragraph.container ? target : paragraph.container,
        );
      }
    }
    // Changed text needs its own id, override lookup and scheduling.
    if (live.length) void this.rescan([paragraph.container]);
    return false;
  }

  private async translateParagraphIds(
    ids: readonly string[],
    priority: TranslationPriority,
  ): Promise<void> {
    const visible = createDispatchCheck();
    const paragraphs = ids.flatMap((id) => {
      const paragraph = this.paragraphs.get(id);
      if (!paragraph || this.pendingIds.has(id) || this.renderedIds.has(id)) return [];
      return this.canDispatch(paragraph, visible) ? [paragraph] : [];
    });
    if (!paragraphs.length) return;
    const preformatted = paragraphs.filter(
      (paragraph) => paragraph.preformatted,
    );
    const regular = paragraphs.filter((paragraph) => !paragraph.preformatted);
    await Promise.all([
      regular.length
        ? this.requestParagraphs(regular, priority, visible)
        : Promise.resolve(),
      ...preformatted.map((paragraph) =>
        this.translatePreformatted(paragraph, priority),
      ),
    ]);
  }

  private requestParagraphs(
    paragraphs: readonly AdvancedParagraph[],
    priority: TranslationPriority,
    visible: (el: Element) => boolean,
  ): Promise<void> {
    const context = this.requestContext(visible);
    for (const paragraph of paragraphs) {
      this.pendingIds.add(paragraph.id);
      this.errorIds.delete(paragraph.id);
      setLoading(paragraph);
    }
    const requestId = this.newRequestId();
    const message: TranslatePortMessage = {
      type: "translate",
      requestId,
      paragraphs: paragraphs.map(({ id, text }) => ({ id, text, priority })),
      from: this.config.sourceLanguage,
      to: this.config.targetLanguage,
      service: this.runtimeService ?? this.rule.service ?? this.config.service,
      ...context,
      promptPreset: this.promptPreset(),
      priority,
    };
    this.emitState();
    return new Promise((resolve) => {
      this.requests.set(requestId, {
        message,
        remaining: new Set(paragraphs.map(({ id }) => id)),
        resolve,
      });
      this.post(message);
    });
  }

  private async translatePreformatted(
    paragraph: AdvancedParagraph,
    priority: TranslationPriority,
  ): Promise<void> {
    const generation = this.generation;
    this.pendingIds.add(paragraph.id);
    this.errorIds.delete(paragraph.id);
    setLoading(paragraph);
    this.emitState();
    try {
      const lines = splitPreLikeText(paragraph.text);
      // Keep standalone tags in the original line without sending them to the model.
      for (const line of lines) {
        if (line.text && matchesExcludeRegexps(line.text, this.rule.excludeRegexps)) {
          line.leading += line.text;
          line.text = "";
        }
      }
      const sources = lines
        .filter((line) => line.text)
        .map((line) => line.text);
      const translations = sources.length
        ? await this.requestTextsBatch(
            paragraph,
            sources,
            this.config.sourceLanguage,
            this.config.targetLanguage,
            priority,
          )
        : [];
      if (
        generation !== this.generation ||
        this.paragraphs.get(paragraph.id) !== paragraph
      ) {
        return;
      }
      this.renderText(
        paragraph,
        joinPreLikeTranslation(lines, translations),
        false,
      );
    } catch {
      if (
        generation !== this.generation ||
        this.paragraphs.get(paragraph.id) !== paragraph
      ) {
        return;
      }
      this.pendingIds.delete(paragraph.id);
      this.errorIds.add(paragraph.id);
      setError(paragraph, controllerT("translationFailed"), () => {
        void this.translateParagraphIds([paragraph.id], "interactive");
      });
      this.emitState();
    }
  }

  private requestTextsBatch(
    lineSource: AdvancedParagraph,
    texts: readonly string[],
    from: string,
    to: string,
    priority: TranslationPriority,
  ): Promise<string[]> {
    if (!texts.length) return Promise.resolve([]);
    if (this.isContextInvalidated()) {
      return Promise.reject(
        new Error("扩展已更新，请刷新当前页面后重试"),
      );
    }
    const entries = texts.map((text) => ({
      id: `text-${this.framePrefix}-${Date.now().toString(36)}-${++this.sequence}`,
      text,
      priority,
    }));
    const requestId = this.newRequestId();
    const message: TranslatePortMessage = {
      type: "translate",
      requestId,
      paragraphs: entries,
      from: normalizeLang(from),
      to: normalizeLang(to),
      service: this.runtimeService ?? this.rule.service ?? this.config.service,
      ...this.requestContext(),
      promptPreset: this.promptPreset(),
      priority,
    };
    let settledCount = 0;
    const total = entries.length;
    const timer = setTimeout(() => {
      let timedOut = false;
      for (const { id } of entries) {
        const waiter = this.textWaiters.get(id);
        if (!waiter) continue;
        this.textWaiters.delete(id);
        timedOut = true;
        waiter.reject(new Error("翻译超时，请重试"));
      }
      if (timedOut) {
        this.requests.delete(requestId);
        this.post({ type: "cancel", requestId });
      }
    }, REQUEST_TIMEOUT_MS);

    const markSettled = (): void => {
      settledCount += 1;
      if (settledCount >= total) {
        clearTimeout(timer);
      }
    };

    const promises = entries.map(
      ({ id }) =>
        new Promise<string>((resolve, reject) => {
          this.textWaiters.set(id, {
            resolve: (value) => {
              markSettled();
              resolve(value);
            },
            reject: (reason) => {
              markSettled();
              reject(reason);
            },
          });
        }),
    );
    this.requests.set(requestId, {
      message,
      lineSource,
      remaining: new Set(entries.map(({ id }) => id)),
      resolve: () => {
        clearTimeout(timer);
      },
    });
    this.post(message);
    return Promise.all(promises);
  }

  private requestText(
    text: string,
    from: string,
    to: string,
    priority: TranslationPriority,
  ): Promise<string> {
    if (this.isContextInvalidated()) {
      return Promise.reject(
        new Error("扩展已更新，请刷新当前页面后重试"),
      );
    }
    const id = `text-${this.framePrefix}-${Date.now().toString(36)}-${++this.sequence}`;
    const requestId = this.newRequestId();
    const message: TranslatePortMessage = {
      type: "translate",
      requestId,
      paragraphs: [{ id, text, priority }],
      from: normalizeLang(from),
      to: normalizeLang(to),
      service: this.runtimeService ?? this.rule.service ?? this.config.service,
      ...this.requestContext(),
      promptPreset: this.promptPreset(),
      priority,
    };
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.textWaiters.has(id)) return;
        this.textWaiters.delete(id);
        this.requests.delete(requestId);
        this.post({ type: "cancel", requestId });
        reject(new Error("翻译超时，请重试"));
      }, REQUEST_TIMEOUT_MS);
      this.textWaiters.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (reason) => {
          clearTimeout(timer);
          reject(reason);
        },
      });
      this.requests.set(requestId, {
        message,
        remaining: new Set([id]),
        resolve: () => undefined,
      });
      this.post(message);
    });
  }

  private isContextInvalidated(error?: unknown): boolean {
    if (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/Extension context invalidated/i.test(msg)) return true;
    }
    try {
      const rt = (
        globalThis as unknown as { chrome?: { runtime?: { id?: string } } }
      ).chrome?.runtime;
      return Boolean(rt && !rt.id);
    } catch {
      return true;
    }
  }

  private failAllPending(reason: string): void {
    if (this.reconnectTimer !== undefined) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    const error = new Error(reason);
    for (const waiter of this.textWaiters.values()) {
      waiter.reject(error);
    }
    this.textWaiters.clear();
    for (const request of this.requests.values()) {
      for (const id of request.remaining) {
        this.pendingIds.delete(id);
        const paragraph = this.paragraphs.get(id);
        if (paragraph) {
          this.errorIds.add(id);
          setError(paragraph, reason, () => {
            void this.translateParagraphIds([id], "interactive");
          });
        }
      }
      request.resolve();
    }
    this.requests.clear();
    this.emitState();
  }

  private mergeDynamicTerms(
    terms?: readonly GlossaryEntry[],
    destination = this.dynamicGlossaries,
    sourceIds?: string[],
  ): void {
    if (!terms?.length) return;
    if (destination.length >= MAX_DYNAMIC_GLOSSARIES) return;
    const seen = new Set(
      destination.map((entry) => entry.k.trim().toLowerCase()),
    );
    for (const raw of terms) {
      if (destination.length >= MAX_DYNAMIC_GLOSSARIES) break;
      const k = raw?.k?.trim();
      const v = raw?.v?.trim();
      if (!k || !v || k.length > 80 || v.length > 120) continue;
      const keyLower = k.toLowerCase();
      if (keyLower === v.toLowerCase() || seen.has(keyLower)) continue;
      seen.add(keyLower);
      destination.push({ k, v, sourceIds });
    }
  }

  private maybeTriggerAiContextAnalysis(
    found: readonly AdvancedParagraph[],
    generation: number,
  ): void {
    if (this.config.aiContextEnhancement !== true) return;
    if (!this.isActiveServiceAi()) return;
    if (typeof browser?.runtime?.sendMessage !== "function") return;
    const href = window.location.href;
    if (this.aiContextAnalyzedUrl === href) return;
    const visible = createDispatchCheck();
    const sources: Paragraph[] = [];
    let sample = "";
    for (const paragraph of found) {
      if (hiddenSource(paragraph, visible)) continue;
      sources.push(paragraph);
      sample += paragraph.text + "\n";
      if (sample.length >= 2_000) break;
    }
    sample = sample.slice(0, 2_000).trim();
    if (!sample) return;
    this.aiContextAnalyzedUrl = href;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), AI_CONTEXT_TIMEOUT_MS);
    });
    const requestPromise = sendToBackground({
      type: "analyzePageContext",
      title: document.title,
      sample,
      to: this.config.targetLanguage,
      service: this.activeServiceId(),
    }).catch(() => null);

    void Promise.race([requestPromise, timeoutPromise]).then((result) => {
      if (timer !== undefined) clearTimeout(timer);
      if (
        !result ||
        this.destroyed ||
        !this.active ||
        generation !== this.generation ||
        window.location.href !== href
      ) {
        return;
      }
      const summary = [result.summary?.trim(), result.styleGuide?.trim()]
        .filter(Boolean)
        .join("\n");
      const terms: GlossaryEntry[] = [];
      this.mergeDynamicTerms(result.terms, terms);
      if (summary || terms.length) this.aiContext = { summary, sources, terms };
    });
  }

  private glossary(
    readable: (paragraph: Paragraph) => boolean,
    aiTerms: readonly GlossaryEntry[] = [],
  ): Array<{ k: string; v: string }> {
    const base = glossaryForDomain(
      [...this.config.glossaries, ...(this.rule.glossaries ?? [])],
      window.location.hostname,
    ).map(({ k, v }) => ({ k, v }));
    if (!this.dynamicGlossaries.length && !aiTerms.length) return base;
    const seen = new Set(base.map((entry) => entry.k.trim().toLowerCase()));
    const merged = [...base];
    const dynamic = this.dynamicGlossaries.filter(({ sourceIds }) =>
      !sourceIds || sourceIds.every(id => {
        const source = this.paragraphs.get(id);
        return source && readable(source);
      }),
    );
    for (const entry of [...aiTerms, ...dynamic]) {
      if (merged.length - base.length >= MAX_DYNAMIC_GLOSSARIES) break;
      const key = entry.k.trim().toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        merged.push({ k: entry.k, v: entry.v });
      }
    }
    return merged;
  }

  private *visibleSourceTexts(readable: (p: Paragraph) => boolean): Iterable<string> {
    for (const paragraph of this.paragraphs.values()) {
      if (readable(paragraph)) yield paragraph.text;
    }
  }

  private requestContext(visible = createDispatchCheck()) {
    const checked = new Map<Paragraph, boolean>();
    const readable = (p: Paragraph) => {
      const cached = checked.get(p);
      if (cached !== undefined) return cached;
      const ok = this.refreshSources(p) && !hiddenSource(p, visible);
      checked.set(p, ok);
      return ok;
    };
    // Both generated summaries and terms can quote a now-hidden inline source.
    const ai = this.aiContext;
    const usable = ai?.sources.every(readable) ? ai : undefined;
    const context = buildPageContext(
      document,
      this.visibleSourceTexts(readable),
      usable?.summary ? 0 : this.config.contextWordLimit ?? 80,
    );
    if (usable?.summary) context.summary = usable.summary;
    return { context, glossary: this.glossary(readable, usable?.terms) };
  }

  private promptPreset() {
    return resolvePromptPreset(
      this.config.promptPreset,
      window.location.hostname,
    );
  }

  private newRequestId(): string {
    return `request-${this.framePrefix}-${Date.now().toString(36)}-${++this.sequence}`;
  }

  private connect(freshRequestId?: string): void {
    if (this.destroyed || this.port) return;
    if (this.isContextInvalidated()) {
      this.failAllPending("扩展已更新，请刷新当前页面后重试");
      return;
    }
    try {
      const port = connectTranslatePort();
      this.port = port;
      port.onMessage((message) => {
        if (this.port === port) this.handleResult(message);
      });
      port.onDisconnect(() => {
        if (this.port !== port) return;
        this.port = undefined;
        if (this.isContextInvalidated()) {
          this.failAllPending("扩展已更新，请刷新当前页面后重试");
          return;
        }
        if (!this.destroyed && this.requests.size > 0) {
          this.scheduleReconnect();
        }
      });
      const visible = createDispatchCheck();
      for (const request of this.requests.values()) {
        if (request.message.requestId === freshRequestId) {
          port.postMessage(request.message);
          continue;
        }
        const source = request.lineSource;
        if (
          source &&
          (this.paragraphs.get(source.id) !== source || !this.canDispatch(source, visible))
        ) {
          // No line from this snapshot may be replayed. Settle the batch
          // locally; the original paragraph has already been retired.
          this.requests.delete(request.message.requestId);
          for (const id of request.remaining) {
            this.textWaiters.get(id)?.reject(new Error("Preformatted source retired."));
            this.textWaiters.delete(id);
          }
          request.resolve();
          continue;
        }
        const paragraphs = request.message.paragraphs.filter(({ id }) => {
          if (!request.remaining.has(id)) return false;
          const registered = this.paragraphs.get(id);
          return !registered || this.canDispatch(registered, visible);
        });
        if (paragraphs.length) {
          port.postMessage({
            ...request.message,
            paragraphs,
            ...this.requestContext(visible),
          });
        }
      }
    } catch (error) {
      this.port = undefined;
      if (this.isContextInvalidated(error)) {
        this.failAllPending("扩展已更新，请刷新当前页面后重试");
        return;
      }
      if (this.requests.size > 0) {
        this.scheduleReconnect();
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.destroyed || this.reconnectTimer !== undefined) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.connect();
    }, RECONNECT_DELAY_MS);
  }

  private post(
    message: Parameters<ContentTranslatePort["postMessage"]>[0],
  ): void {
    if (!this.port) {
      if (message.type === "translate") this.connect(message.requestId);
      return;
    }
    try {
      this.port.postMessage(message);
    } catch {
      this.port = undefined;
      if (message.type === "translate") this.scheduleReconnect();
    }
  }

  private handleResult(message: TranslateResultMessage): void {
    const request = this.requests.get(message.requestId);
    if (!request) return;
    if (message.newTerms?.length) {
      // Terms are attributed to a response batch, not individual results.
      const sourceIds = request.lineSource
        ? [request.lineSource.id]
        : message.results.map(r => r.id).filter(id => !this.textWaiters.has(id));
      this.mergeDynamicTerms(message.newTerms, this.dynamicGlossaries, sourceIds);
    }
    for (const result of message.results) {
      request.remaining.delete(result.id);
      const waiter = this.textWaiters.get(result.id);
      if (waiter) {
        this.textWaiters.delete(result.id);
        if (result.error) waiter.reject(new Error(result.error.message));
        else waiter.resolve(result.text ?? "");
      } else {
        this.renderResult(result);
      }
    }
    if (!request.remaining.size) {
      this.requests.delete(message.requestId);
      request.resolve();
      return;
    }
    if (!message.done) return;
    for (const id of request.remaining) {
      this.pendingIds.delete(id);
      const waiter = this.textWaiters.get(id);
      if (waiter) {
        waiter.reject(new Error("Translation ended without a result."));
        this.textWaiters.delete(id);
      } else {
        const paragraph = this.paragraphs.get(id);
        if (paragraph) {
          this.errorIds.add(id);
          setError(paragraph, controllerT("translationFailed"), () => {
            void this.translateParagraphIds([id], "interactive");
          });
        }
      }
    }
    this.requests.delete(message.requestId);
    request.resolve();
    this.emitState();
  }

  private renderResult(result: ParagraphTranslationResult): void {
    this.pendingIds.delete(result.id);
    const paragraph = this.paragraphs.get(result.id);
    if (!paragraph) return;
    if (result.error) {
      this.errorIds.add(result.id);
      setError(paragraph, controllerT("translationFailed"), () => {
        void this.translateParagraphIds([result.id], "interactive");
      });
      this.emitState();
      return;
    }
    this.renderText(paragraph, result.text ?? "", true);
  }

  private renderText(
    paragraph: AdvancedParagraph,
    text: string,
    decode: boolean,
  ): void {
    if (this.paragraphs.get(paragraph.id) !== paragraph) {
      return;
    }
    try {
      const mode = this.currentMode();
      const normalizeCompare = (value: string) =>
        value.replace(/\s+/g, " ").trim().toLowerCase();
      if (
        mode === "dual" &&
        normalizeCompare(text) === normalizeCompare(paragraph.text)
      ) {
        removeTranslation(paragraph as Paragraph);
        this.pendingIds.delete(paragraph.id);
        this.errorIds.delete(paragraph.id);
        this.renderedIds.add(paragraph.id);
        this.skippedSameTextIds.add(paragraph.id);
        this.emitState();
        return;
      }
      const placeholderStyle =
        this.paragraphPlaceholderStyles.get(paragraph.id) ??
        this.currentPlaceholderStyle();
      const ownerDoc = paragraph.container.ownerDocument ?? document;
      const fragment = decode
        ? decodePlaceholders(text, paragraph.placeholders, placeholderStyle)
        : ownerDoc.createDocumentFragment();
      if (!decode) fragment.append(text);

      // Clear redundant `label` attribute on `<option>` so translated text displays in Chrome dropdowns.
      if (paragraph.container.tagName.toUpperCase() === "OPTION") {
        const optionLabel = paragraph.container.getAttribute("label");
        if (
          optionLabel !== null &&
          optionLabel.trim() === paragraph.text.trim()
        ) {
          if (!this.strippedOptionLabels.has(paragraph.container)) {
            this.strippedOptionLabels.set(paragraph.container, optionLabel);
          }
          paragraph.container.removeAttribute("label");
        }
      }

      const sourceLang =
        paragraph.lang && paragraph.lang !== "auto"
          ? paragraph.lang
          : this.pageLanguage;
      const render = () =>
        renderTranslation(paragraph as Paragraph, fragment, {
          mode,
          theme: this.currentTheme(),
          wrapperTag: this.rule.targetWrapperTag === "span" ? "span" : "font",
          prefix: this.rule.wrapperPrefix ?? "smart",
          blockMinTextCount: this.rule.blockMinTextCount,
          blockMinWordCount: this.rule.blockMinWordCount,
          wrapperSuffix: this.rule.wrapperSuffix,
          preformatted: paragraph.preformatted,
          lang: normalizeLang(this.config.targetLanguage),
          sourceLang,
          translationOnlySelectors: this.rule.translationOnlySelectors,
          style: this.targetStyleOptions(),
        });
      if (paragraph.container.tagName.toUpperCase() === "TITLE") {
        this.syncTitleGuard(render);
      } else {
        render();
      }
      markTranslated(paragraph.container, paragraph.id);
      this.pendingIds.delete(paragraph.id);
      this.errorIds.delete(paragraph.id);
      this.skippedSameTextIds.delete(paragraph.id);
      this.renderedIds.add(paragraph.id);
    } catch {
      this.pendingIds.delete(paragraph.id);
      this.errorIds.add(paragraph.id);
      setError(paragraph, controllerT("invalidTranslation"), () => {
        void this.translateParagraphIds([paragraph.id], "interactive");
      });
    }
    this.emitState();
  }

  private notifyPageStateChanged(): void {
    if (typeof window === "undefined" || typeof CustomEvent === "undefined") {
      return;
    }
    try {
      window.dispatchEvent(
        new CustomEvent("imt:page-state-changed", {
          detail: { active: this.active },
        }),
      );
    } catch {
      // Ignore dispatch failures in detached contexts.
    }
  }

  private emitState(): void {
    this.notifyPageStateChanged();
    this.reportState?.(this.state());
  }
}
