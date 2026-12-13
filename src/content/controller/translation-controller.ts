import type {
  AdvancedPageConfig,
  AdvancedPageRule,
  AdvancedParagraph,
  PageTranslationState,
} from "../../shared/j-types";
import {
  connectTranslatePort,
  type ContentTranslatePort,
  type ParagraphTranslationResult,
  type TranslatePortMessage,
  type TranslateResultMessage,
} from "../../shared/messages";
import { normalizeLang } from "../../shared/lang";
import { resolvePromptPreset } from "../../shared/prompt-presets";
import type {
  Config,
  Paragraph,
  Rule,
  TranslationMode,
  TranslationPriority,
} from "../../shared/types";
import {
  detectPageLanguage,
  detectTextLanguage,
  isParagraphTargetLanguage,
} from "../extract/language";
import { findMainContent, findMainHeadline } from "../extract/main-area";
import { joinPreLikeTranslation, splitPreLikeText } from "../extract/pre-like";
import { extractParagraphs, extractTitle } from "../extract/scanner";
import { resolveInputTargetLanguage } from "../features/input-translate";
import { observeMutations } from "../observe/mutation";
import { translateImmediately } from "../observe/immediate";
import { observeViewport, type ViewportObserver } from "../observe/viewport";
import { decodePlaceholders } from "../extract/placeholder";
import {
  ensureShadowStyles,
  injectStyles,
  isRunSeparatorElement,
  markTranslated,
  nodesOverlap,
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

const PLACEHOLDER_STYLE = { open: "{", close: "}" } as const;
const RECONNECT_DELAY_MS = 250;
const REQUEST_TIMEOUT_MS = 35_000;
const IMMEDIATE_BATCH_SIZE = 10;
const SAFE_GLOBAL_ATTRIBUTES = new Set([
  "class",
  "translate",
  "style",
  "label",
  "dir",
  "lang",
]);

type SavedGlobalAttribute =
  | { kind: "attr"; previous: string | null }
  | { kind: "class"; removed: string[]; added: string[] };

interface PendingRequest {
  message: TranslatePortMessage;
  remaining: Set<string>;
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
  private destroyed = false;
  private sequence = 0;
  private generation = 0;
  private readonly framePrefix = Math.random().toString(36).slice(2, 8);
  private pageLanguage = detectPageLanguage(document);
  private port?: ContentTranslatePort;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private viewport?: ViewportObserver;
  private stopMutation?: () => void;
  private stopEditing?: () => void;
  private stopDirectHover?: () => void;
  private readonly paragraphs = new Map<string, AdvancedParagraph>();
  private readonly paragraphsByContainer = new Map<Element, Set<string>>();
  private readonly pendingIds = new Set<string>();
  private readonly renderedIds = new Set<string>();
  private readonly errorIds = new Set<string>();
  private readonly requests = new Map<string, PendingRequest>();
  private readonly textWaiters = new Map<string, TextWaiter>();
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
    this.scope = this.config.translateMainOnly === false ? "whole" : "main";
    this.immediate = this.config.translateToPageEndImmediately === true;
    this.mask = this.config.translationMask === true;
    this.hoverDirectly = this.config.hoverTranslateDirectly === true;
    this.videoSubtitlePreTranslation = this.config.subtitle.preTranslation;
    this.reportState = options.reportState;
    setUiLocaleOverride(this.config.uiLanguage);
    this.installMutationObserver();
    this.installEditing();
    this.installDirectHover();
    this.emitState();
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
    this.paragraphs.clear();
    this.paragraphsByContainer.clear();
    this.pendingIds.clear();
    this.renderedIds.clear();
    this.errorIds.clear();
    removeRenderedTranslations(document);
    this.cleanConfiguredShadowRoots();
    if (!this.stopMutation && document.body) {
      this.installMutationObserver();
    }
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
    setRenderedMode(document, mode);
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

  translateWithService(serviceId: string): void {
    const scope = this.scope;
    this.removeAll();
    this.runtimeService = resolveServiceCommandId(
      serviceId,
      this.config.services,
    );
    this.start(scope);
  }

  private translationConfigFingerprint(
    config: AdvancedPageConfig,
    rule: AdvancedPageRule,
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
      translationMode: config.translationMode,
      translationModeUrlPattern: config.translationModeUrlPattern,
      translationModeLanguagePattern: config.translationModeLanguagePattern,
      rule,
    });
  }

  update(config: Config, rule: Rule): void {
    const nextConfig = config as AdvancedPageConfig;
    const nextRule = rule as AdvancedPageRule;
    const wasActive = this.active;
    const prevTranslateMainOnly = this.config.translateMainOnly;
    const prevScope = this.scope;
    const prevEditEnabled = this.config.enableEditTranslation === true;
    const prevHoverDirectly = this.hoverDirectly;
    const prevImmediate = this.immediate;
    const prevMutationExclude = JSON.stringify(
      this.rule.mutationExcludeSelectors ?? [],
    );
    const translationChanged =
      this.translationConfigFingerprint(this.config, this.rule) !==
      this.translationConfigFingerprint(nextConfig, nextRule);

    if (wasActive && translationChanged) {
      this.removeAll();
    }

    this.config = nextConfig;
    this.rule = nextRule;
    setUiLocaleOverride(this.config.uiLanguage);

    if (this.config.translateMainOnly !== prevTranslateMainOnly) {
      this.scope = this.config.translateMainOnly === false ? "whole" : "main";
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

    const nextMutationExclude = JSON.stringify(
      this.rule.mutationExcludeSelectors ?? [],
    );
    if (!this.stopMutation || nextMutationExclude !== prevMutationExclude) {
      this.installMutationObserver();
    }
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
      this.injectPageStyles();
      setRenderedMask(document, this.mask);
      updateRenderedStyles(document, {
        theme: this.currentTheme(),
        style: this.targetStyleOptions(),
      });
      if (this.immediate && !prevImmediate) {
        this.viewport?.disconnect();
        this.viewport = undefined;
        void this.translateAllPending();
      }
    }
  }

  async translateParagraph(container: Element): Promise<void> {
    const hoverRule: AdvancedPageRule = { ...this.rule, selectors: [] };
    const extracted = extractParagraphs(container, hoverRule) as AdvancedParagraph[];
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
      if (!this.registerParagraph(paragraph)) continue;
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

  translateText(text: string, from: string, to: string): Promise<string> {
    return this.requestText(text, from, to, "interactive");
  }

  translateActiveInput(): void {
    const field = document.activeElement;
    if (!(
      field instanceof HTMLInputElement ||
      field instanceof HTMLTextAreaElement ||
      (field instanceof HTMLElement && field.isContentEditable)
    ))
      return;
    const text =
      field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
        ? field.value
        : (field.textContent ?? "");
    if (!text.trim()) return;
    const targetLanguage = resolveInputTargetLanguage(
      field,
      text,
      this.config,
      window.location.hostname,
    );
    void this.translateText(text, this.config.sourceLanguage, targetLanguage)
      .then((translation) => {
        if (
          field instanceof HTMLInputElement ||
          field instanceof HTMLTextAreaElement
        ) {
          field.value = translation;
        } else {
          field.textContent = translation;
        }
        field.dispatchEvent(new InputEvent("input", { bubbles: true }));
      })
      .catch(() => undefined);
  }

  removeAll(): void {
    this.active = false;
    this.generation += 1;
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
    this.errorIds.clear();
    this.paragraphs.clear();
    this.paragraphsByContainer.clear();
    removeRenderedTranslations(document);
    this.cleanConfiguredShadowRoots();
    this.restoreGlobalAttributes();
    setRenderedMask(document, false);
    this.emitState();
  }

  destroy(): void {
    this.destroyed = true;
    this.removeAll();
    this.stopMutation?.();
    this.stopEditing?.();
    this.stopDirectHover?.();
    if (this.reconnectTimer !== undefined) clearTimeout(this.reconnectTimer);
    try {
      this.port?.disconnect();
    } catch {
      // Extension context may already be invalidated.
    }
    this.port = undefined;
  }

  state(): PageTranslationState {
    return pageTranslationState({
      active: this.active,
      total: this.paragraphs.size,
      pending: this.pendingIds.size,
      translated: this.renderedIds.size,
      errors: this.errorIds.size,
    });
  }

  private extractionRule(): AdvancedPageRule {
    return this.scope === "whole" ? { ...this.rule, selectors: [] } : this.rule;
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

  private installMutationObserver(): void {
    this.stopMutation?.();
    this.stopMutation = undefined;
    if (!document.body) return;
    this.stopMutation = observeMutations(
      document.body,
      (nodes) => {
        if (this.active) void this.rescan(nodes);
      },
      { excludeSelectors: this.rule.mutationExcludeSelectors },
    );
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

  private extractFromMutatedNodes(
    mutatedNodes: readonly Node[],
    rule: AdvancedPageRule,
    mainTarget: Element | null,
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

    for (const node of mutatedNodes) {
      if (!node.isConnected) continue;
      if (mainTarget) {
        if (node === mainTarget || node.contains(mainTarget)) {
          if (!seenTargets.has(mainTarget)) {
            seenTargets.add(mainTarget);
            pushAll(extractParagraphs(mainTarget, rule));
          }
          continue;
        }
        if (!mainTarget.contains(node)) continue;
      }

      const rawTarget =
        node.nodeType === Node.ELEMENT_NODE
          ? (node as Element)
          : node.parentElement;
      if (!rawTarget) continue;

      const target = this.promoteToTrackedAncestor(rawTarget, mainTarget);
      if (seenTargets.has(target)) continue;
      seenTargets.add(target);

      if (selectors.length) {
        const insideSelectorRoot = selectors.some((sel) => {
          try {
            return target.closest(sel) !== null;
          } catch {
            return false;
          }
        });
        if (insideSelectorRoot) {
          pushAll(extractParagraphs(target, noSelectorRule));
        } else {
          pushAll(extractParagraphs(target, rule));
        }
      } else {
        pushAll(extractParagraphs(target, rule));
      }
    }

    return results;
  }

  private async rescan(mutatedNodes?: readonly Node[]): Promise<void> {
    if (!this.active || !document.body) return;
    const generation = this.generation;
    this.applyGlobalAttributes();
    const rule = this.extractionRule();
    const mainTarget =
      this.scope === "main" && !this.rule.selectors?.length
        ? findMainContent(document)
        : null;

    let found: AdvancedParagraph[];
    if (mutatedNodes && mutatedNodes.length > 0) {
      found = this.extractFromMutatedNodes(mutatedNodes, rule, mainTarget);
    } else {
      const scanRoot = mainTarget ?? document.body;
      found = extractParagraphs(scanRoot, rule) as AdvancedParagraph[];
      if (mainTarget) {
        const headline = findMainHeadline(
          document,
          mainTarget,
          rule.excludeSelectors ?? [],
        );
        if (headline) {
          const headlineParagraphs = extractParagraphs(
            headline,
            rule,
          ) as AdvancedParagraph[];
          if (headlineParagraphs.length) {
            found.unshift(...headlineParagraphs);
          }
        }
      }
      const title = extractTitle(document, rule);
      if (title) found.unshift(title as AdvancedParagraph);
    }

    const queued: string[] = [];
    for (const paragraph of found) {
      this.syncShadowStyles(paragraph);
      if (!this.registerParagraph(paragraph)) continue;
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

  private retireParagraph(prev: AdvancedParagraph): void {
    this.paragraphs.delete(prev.id);
    this.pendingIds.delete(prev.id);
    this.renderedIds.delete(prev.id);
    this.errorIds.delete(prev.id);
    const containerIds = this.paragraphsByContainer.get(prev.container);
    if (containerIds) {
      containerIds.delete(prev.id);
      if (containerIds.size === 0) {
        this.paragraphsByContainer.delete(prev.container);
      }
    }
    this.viewport?.remove(prev.id);
    removeTranslation(prev);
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

  private registerParagraph(paragraph: AdvancedParagraph): boolean {
    if (
      this.paragraphs.has(paragraph.id) ||
      this.pendingIds.has(paragraph.id) ||
      this.renderedIds.has(paragraph.id)
    ) {
      return false;
    }

    const overlapping = this.findOverlappingParagraphs(paragraph);
    for (const prev of overlapping) {
      if (
        prev.text === paragraph.text &&
        (this.paragraphs.has(prev.id) ||
          this.pendingIds.has(prev.id) ||
          this.renderedIds.has(prev.id))
      ) {
        return false;
      }
    }

    for (const prev of overlapping) {
      this.retireParagraph(prev);
    }

    const detected = detectTextLanguage(paragraph.text);
    paragraph.lang = detected;
    if (
      this.rule.sameLangCheck !== false &&
      isParagraphTargetLanguage(
        paragraph.text,
        this.config.targetLanguage,
        this.config.translationLanguagePairs,
      )
    ) {
      return false;
    }
    this.paragraphs.set(paragraph.id, paragraph);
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

  private async translateParagraphIds(
    ids: readonly string[],
    priority: TranslationPriority,
  ): Promise<void> {
    const paragraphs = ids.flatMap((id) => {
      const paragraph = this.paragraphs.get(id);
      return paragraph && !this.pendingIds.has(id) && !this.renderedIds.has(id)
        ? [paragraph]
        : [];
    });
    if (!paragraphs.length) return;
    const preformatted = paragraphs.filter(
      (paragraph) => paragraph.preformatted,
    );
    const regular = paragraphs.filter((paragraph) => !paragraph.preformatted);
    await Promise.all([
      regular.length
        ? this.requestParagraphs(regular, priority)
        : Promise.resolve(),
      ...preformatted.map((paragraph) =>
        this.translatePreformatted(paragraph, priority),
      ),
    ]);
  }

  private requestParagraphs(
    paragraphs: readonly AdvancedParagraph[],
    priority: TranslationPriority,
  ): Promise<void> {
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
      glossary: this.glossary(),
      context: this.context(),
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
      const sources = lines
        .filter((line) => line.text)
        .map((line) => line.text);
      const translations = sources.length
        ? await this.requestTextsBatch(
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
      glossary: this.glossary(),
      context: this.context(),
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
      glossary: this.glossary(),
      context: this.context(),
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

  private glossary(): Array<{ k: string; v: string }> {
    return glossaryForDomain(
      [...this.config.glossaries, ...(this.rule.glossaries ?? [])],
      window.location.hostname,
    ).map(({ k, v }) => ({ k, v }));
  }

  private context() {
    return buildPageContext(
      document,
      [...this.paragraphs.values()].map((paragraph) => paragraph.text),
      this.config.contextWordLimit ?? 80,
    );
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

  private connect(): void {
    if (this.destroyed || this.port) return;
    if (this.isContextInvalidated()) {
      this.failAllPending("扩展已更新，请刷新当前页面后重试");
      return;
    }
    try {
      const port = connectTranslatePort();
      this.port = port;
      port.onMessage((message) => this.handleResult(message));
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
      for (const request of this.requests.values()) {
        const paragraphs = request.message.paragraphs.filter(({ id }) =>
          request.remaining.has(id),
        );
        if (paragraphs.length)
          port.postMessage({ ...request.message, paragraphs });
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
      if (message.type === "translate") this.connect();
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
        this.emitState();
        return;
      }
      const fragment = decode
        ? decodePlaceholders(text, paragraph.placeholders, PLACEHOLDER_STYLE)
        : document.createDocumentFragment();
      if (!decode) fragment.append(text);
      renderTranslation(paragraph as Paragraph, fragment, {
        mode,
        theme: this.currentTheme(),
        wrapperTag: "font",
        prefix:
          this.rule.wrapperPrefix === "block" ||
          this.rule.wrapperPrefix === "inline"
            ? this.rule.wrapperPrefix
            : "smart",
        preformatted: paragraph.preformatted,
        lang: normalizeLang(this.config.targetLanguage),
        style: this.targetStyleOptions(),
      });
      markTranslated(paragraph.container, paragraph.id);
      this.pendingIds.delete(paragraph.id);
      this.errorIds.delete(paragraph.id);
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
