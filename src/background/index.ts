import browser from "webextension-polyfill";

import { init as initPdfInterception } from "../pdf/intercept";
import {
  CONFIG_STORAGE_KEY,
  DEFAULT_CONFIG,
  loadConfig,
  onConfigChange,
  saveConfig,
} from "../shared/config";
import {
  ASSISTANT_PORT_NAME,
  type AssistantRequest,
} from "../shared/k-assistant";
import {
  onTranslatePort,
  sendToTab,
  type BackgroundRequest,
  type ServiceInfo,
  type TranslateMessage,
} from "../shared/messages";
import { glossaryForDomain } from "../content/controller/patterns";
import {
  getPromptPresetMeta,
  resolvePromptPreset,
} from "../shared/prompt-presets";
import { sendTabMessageWithRecover } from "../shared/tab-messaging";
import type {
  Config,
  ConfigPatch,
  Rule,
  ServiceConfig,
  TranslationUsage,
} from "../shared/types";
import {
  clearRecentTranslationCache,
  clearTranslationCache,
  cleanupTranslationCache,
  getTranslationCacheCount,
} from "./cache";
import {
  isPageTranslationStateMessage,
  PageBadgeController,
  type BadgeActionApi,
} from "./badge";
import { routeExtensionCommand } from "./commands";
import { createContextMenus, routeContextMenuClick } from "./context-menus";
import { registerAsrBackgroundHandlers } from "./asr-service";
import {
  registerMangaBackgroundHandlers,
  registerMangaContextMenu,
} from "./manga-service";
import { matchRule, validateRule } from "./rules/match";
import { getRemoteRules, registerRemoteRules } from "./rules/remote-rules";
import { cancel, cancelTab, translate } from "./scheduler";
import {
  createService,
  getService,
  initTranslationServices,
  listServices,
} from "./services";
import { buildTranslateInstruction } from "./services/assistant";
import { TranslateError, type TranslationService } from "./services/base";
import { runServiceTest } from "./service-test";
import { clearUsageStats, getUsageStats, recordUsage } from "./usage-stats";

interface NativeSidePanelApi {
  open(options: { tabId: number }): Promise<void>;
  setPanelBehavior(options: { openPanelOnActionClick: boolean }): Promise<void>;
}

function sidePanelApi(): NativeSidePanelApi | undefined {
  return (
    globalThis as unknown as {
      chrome?: { sidePanel?: NativeSidePanelApi };
    }
  ).chrome?.sidePanel;
}

function actionApi(): BadgeActionApi {
  const native = (
    globalThis as unknown as { chrome?: { action?: BadgeActionApi } }
  ).chrome?.action;
  return native ?? (browser.action as unknown as BadgeActionApi);
}

const SENSITIVE_QUERY_PARAM_RE = /^(?:key|api[_-]?key|token|access_token)$/i;

function redactServiceBaseUrl(rawUrl?: string): string | undefined {
  if (!rawUrl) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    parsed.username = "";
    parsed.password = "";
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_PARAM_RE.test(key)) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch {
    return "";
  }
}

const CONTENT_ALLOWED_CONFIG_KEYS = new Set<string>([
  "translationMode",
  "alwaysTranslateSites",
  "neverTranslateSites",
  "floatBall",
  "uiTheme",
  "uiLanguage",
  "theme",
  "translationTheme",
  "hover",
  "selection",
  "input",
  "pdf",
  "subtitle",
  "manga",
]);

const LOCAL_LLM_DNR_RULE_IDS = [9029, 9030];

function getExtensionId(): string | undefined {
  const nativeId = (
    globalThis as unknown as { chrome?: { runtime?: { id?: string } } }
  ).chrome?.runtime?.id;
  return nativeId ?? browser.runtime?.id;
}

function getExtensionBaseUrl(): string {
  try {
    const nativeUrl = (
      globalThis as unknown as {
        chrome?: { runtime?: { getURL?: (path: string) => string } };
      }
    ).chrome?.runtime?.getURL?.("");
    if (nativeUrl) return nativeUrl;
  } catch {
    // ignore
  }
  try {
    return browser.runtime?.getURL?.("") ?? "";
  } catch {
    return "";
  }
}

export function isExtensionPageSender(
  sender?: browser.Runtime.MessageSender,
): boolean {
  if (!sender) return false;
  const extId = getExtensionId();
  if (extId && sender.id === extId && !sender.tab) {
    return true;
  }
  const extBase = getExtensionBaseUrl();
  return (
    typeof sender.url === "string" &&
    extBase.length > 0 &&
    sender.url.startsWith(extBase) &&
    (!extId || sender.id === extId)
  );
}

export function redactConfigForContent(config: Config): Config {
  const services: Record<string, ServiceConfig> = {};
  for (const [id, svc] of Object.entries(config.services)) {
    const { headers: _omittedHeaders, ...rest } = svc;
    services[id] = {
      ...rest,
      ...(svc.apiKey !== undefined ? { apiKey: "" } : {}),
      ...(svc.secret !== undefined ? { secret: "" } : {}),
      ...(svc.baseUrl !== undefined
        ? { baseUrl: redactServiceBaseUrl(svc.baseUrl) }
        : {}),
    };
  }
  return {
    ...config,
    services,
    subtitle: {
      ...config.subtitle,
      asrApiKey: "",
    },
  };
}

async function saveConfigForContent(patch: ConfigPatch): Promise<Config> {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
    throw new Error("Invalid config patch.");
  }
  const rawPatch = patch as Record<string, unknown>;
  for (const key of Object.keys(rawPatch)) {
    if (!CONTENT_ALLOWED_CONFIG_KEYS.has(key)) {
      throw new Error(
        `Content scripts are not allowed to modify config key: ${key}`,
      );
    }
  }

  const sanitized: Record<string, unknown> = { ...rawPatch };
  if ("subtitle" in sanitized) {
    const subRaw = sanitized.subtitle;
    if (typeof subRaw !== "object" || subRaw === null || Array.isArray(subRaw)) {
      throw new Error("Invalid subtitle config patch.");
    }
    const sub = subRaw as Record<string, unknown>;
    const current = await loadConfig();
    if (
      "asrApiKey" in sub &&
      sub.asrApiKey !== undefined &&
      sub.asrApiKey !== ""
    ) {
      throw new Error(
        "Content scripts are not allowed to modify subtitle.asrApiKey.",
      );
    }
    if (
      "asrApiUrl" in sub &&
      sub.asrApiUrl !== undefined &&
      sub.asrApiUrl !== current.subtitle.asrApiUrl
    ) {
      throw new Error(
        "Content scripts are not allowed to modify subtitle.asrApiUrl.",
      );
    }
    sanitized.subtitle = {
      ...current.subtitle,
      ...sub,
      asrApiUrl: current.subtitle.asrApiUrl,
      asrApiKey: current.subtitle.asrApiKey,
    };
  }
  if ("manga" in sanitized) {
    const mangaRaw = sanitized.manga;
    if (
      typeof mangaRaw !== "object" ||
      mangaRaw === null ||
      Array.isArray(mangaRaw)
    ) {
      throw new Error("Invalid manga config patch.");
    }
    const mangaPatch = mangaRaw as Record<string, unknown>;
    const validUpscaleModels = new Set([
      "off",
      "artcnn-c4f32",
      "waifu2x-upconv7",
      "span-ludvae",
    ]);
    const requestedUpscale = mangaPatch.upscaleModel;
    if (
      typeof requestedUpscale !== "string" ||
      !validUpscaleModels.has(requestedUpscale)
    ) {
      throw new Error(
        "Content scripts are only allowed to modify manga.upscaleModel.",
      );
    }
    const current = await loadConfig();
    sanitized.manga = {
      ...current.manga,
      upscaleModel: requestedUpscale,
    };
  }

  const saved = await saveConfig(sanitized as ConfigPatch);
  return redactConfigForContent(saved);
}

function registerLocalLlmSessionRules(): void {
  const extId = getExtensionId();
  const dnr = (
    globalThis as unknown as {
      chrome?: {
        declarativeNetRequest?: {
          updateSessionRules?: (options: {
            removeRuleIds?: number[];
            addRules?: unknown[];
          }) => Promise<void> | void;
        };
      };
    }
  ).chrome?.declarativeNetRequest;
  if (!extId || !dnr?.updateSessionRules) return;

  void Promise.resolve(
    dnr.updateSessionRules({
      removeRuleIds: LOCAL_LLM_DNR_RULE_IDS,
      addRules: [
        {
          id: 9029,
          priority: 1,
          action: {
            type: "modifyHeaders",
            requestHeaders: [
              {
                header: "Origin",
                operation: "set",
                value: "http://127.0.0.1:11434",
              },
            ],
          },
          condition: {
            urlFilter: "http://*:11434/*",
            initiatorDomains: [extId],
            resourceTypes: ["xmlhttprequest", "other"],
          },
        },
        {
          id: 9030,
          priority: 1,
          action: {
            type: "modifyHeaders",
            requestHeaders: [
              {
                header: "Origin",
                operation: "set",
                value: "http://127.0.0.1:1234",
              },
            ],
          },
          condition: {
            urlFilter: "http://*:1234/*",
            initiatorDomains: [extId],
            resourceTypes: ["xmlhttprequest", "other"],
          },
        },
      ],
    }),
  ).catch((error: unknown) => {
    console.warn("[imt] Failed to register local LLM DNR session rules", error);
  });
}

initTranslationServices();
registerRemoteRules();
initPdfInterception();
registerMangaBackgroundHandlers();
registerAsrBackgroundHandlers();
registerLocalLlmSessionRules();
const pageBadges = new PageBadgeController(actionApi());

async function configuredRule(url: string): Promise<Rule> {
  const [config, remoteRules] = await Promise.all([
    loadConfig(),
    getRemoteRules(),
  ]);
  return matchRule(url, config.userRules, {
    remoteRules,
    baseOverrides: {
      translationMode: config.translationMode,
      theme: config.theme,
    },
  });
}

async function serviceList(): Promise<ServiceInfo[]> {
  const config = await loadConfig();
  const builtins = new Map(
    listServices().map((service) => [service.id, service]),
  );

  return Object.entries(config.services).map(([id, serviceConfig]) => {
    const service = builtins.get(id) ?? createService(id, serviceConfig);
    return {
      id,
      name: service.name,
      kind: serviceConfig.kind,
      enabled: serviceConfig.enabled === true,
      placeholder: service.placeholder,
    };
  });
}

async function configuredService(serviceId: string): Promise<{
  service: TranslationService;
  config: Awaited<ReturnType<typeof loadConfig>>;
}> {
  const config = await loadConfig();
  const serviceConfig = config.services[serviceId];
  if (serviceConfig && serviceConfig.enabled !== true) {
    throw new TranslateError(
      "invalid_config",
      `Translation service ${serviceId} is disabled.`,
      { serviceId, retryable: false },
    );
  }
  const service = serviceConfig
    ? createService(serviceId, serviceConfig)
    : getService(serviceId);
  if (!service) {
    throw new TranslateError(
      "invalid_config",
      `Translation service ${serviceId} is not configured.`,
      { serviceId, retryable: false },
    );
  }
  return { service, config };
}

async function openConfiguredSidePanel(tabId: number): Promise<boolean> {
  const config = await loadConfig();
  if (config.sidePanel.enabled === false) return false;
  const isMobileUa =
    typeof navigator !== "undefined" &&
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
  const api = sidePanelApi();
  if (!isMobileUa && api?.open) {
    try {
      await api.open({ tabId });
      return true;
    } catch {
      // Fall back to opening the panel as a normal tab on browsers without SidePanel (e.g. Android).
    }
  }
  await browser.tabs.create({
    url: browser.runtime.getURL("src/ui/sidepanel/index.html"),
  });
  return true;
}

function senderHostname(url?: string): string {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.hostname
      : "";
  } catch {
    return "";
  }
}

function recordAssistantServiceUsage(
  service: TranslationService,
  request: AssistantRequest,
): void {
  const consumer = service as TranslationService & {
    consumeAssistantUsage?: (
      req: AssistantRequest,
    ) => TranslationUsage | undefined;
  };
  const usage = consumer.consumeAssistantUsage?.(request);
  if (!usage) return;
  recordUsage({
    serviceId: request.service,
    scene: "assistant",
    inputTokens: usage.inputTokens,
    cachedTokens: usage.cachedTokens,
    outputTokens: usage.outputTokens,
    requests: 1,
  });
}

async function runAssistantRequest(
  request: AssistantRequest,
  signal = new AbortController().signal,
  tabUrl?: string,
): Promise<string> {
  const { service, config } = await configuredService(request.service);
  if (request.kind === "translate") {
    const host = senderHostname(tabUrl);
    const promptPreset = resolvePromptPreset(config.promptPreset, host || undefined);
    const domainGlossary = glossaryForDomain(config.glossaries, host).map(
      ({ k, v }) => ({ k, v }),
    );
    const result = await service.translate(
      {
        texts: [request.text],
        from: request.from ?? config.sourceLanguage,
        to: request.to ?? config.targetLanguage,
        glossary: domainGlossary,
        promptPreset,
        variant: "selection",
      },
      signal,
    );
    if (result.usage) {
      recordUsage({
        serviceId: request.service,
        scene: "assistant",
        inputTokens: result.usage.inputTokens,
        cachedTokens: result.usage.cachedTokens,
        outputTokens: result.usage.outputTokens,
        requests: 1,
      });
    }
    const error = result.errors?.[0];
    if (error) {
      throw new TranslateError("unknown", error.message, {
        serviceId: request.service,
        retryable: error.retryable,
      });
    }
    return result.texts[0] ?? "";
  }
  if (!service.completePrompt) {
    throw new TranslateError(
      "invalid_config",
      `Translation service ${request.service} does not support AI assistant actions.`,
      { serviceId: request.service, retryable: false },
    );
  }
  const text = await service.completePrompt(request, signal);
  recordAssistantServiceUsage(service, request);
  return text;
}

async function testService(serviceId: string, unsavedConfig?: ServiceConfig) {
  const config = await loadConfig();
  const serviceConfig = unsavedConfig ?? config.services[serviceId];
  if (!serviceConfig) {
    return {
      ok: false as const,
      latencyMs: 0,
      error: `未找到服务配置：${serviceId}`,
    };
  }
  return runServiceTest(serviceId, serviceConfig, {
    targetLanguage: config.targetLanguage,
  });
}

function runTranslation(request: TranslateMessage): void {
  void translate(request, (message) => {
    void sendToTab(request.tabId, message).catch(() => undefined);
  });
}

browser.runtime.onMessage.addListener(
  (message: unknown, sender: browser.Runtime.MessageSender) => {
    if (isPageTranslationStateMessage(message)) {
      return pageBadges.handleMessage(message, sender);
    }
    if (
      typeof message !== "object" ||
      message === null ||
      !("type" in message)
    ) {
      return undefined;
    }

    const request = message as BackgroundRequest;
    const isExtPage = isExtensionPageSender(sender);
    switch (request.type) {
      case "getRule":
        return configuredRule(request.url);
      case "getConfig":
        return isExtPage
          ? loadConfig()
          : loadConfig().then(redactConfigForContent);
      case "setConfig":
        return isExtPage
          ? saveConfig(request.patch)
          : saveConfigForContent(request.patch);
      case "translate": {
        const tabId = isExtPage
          ? (request.tabId ?? sender.tab?.id)
          : sender.tab?.id;
        if (tabId === undefined) {
          return Promise.resolve({ accepted: false });
        }
        runTranslation({ ...request, tabId });
        return Promise.resolve({ accepted: true });
      }
      case "cancel": {
        const tabId = isExtPage
          ? (request.tabId ?? sender.tab?.id)
          : sender.tab?.id;
        if (tabId === undefined) {
          return Promise.resolve({ cancelled: false });
        }
        cancel(tabId, request.requestId);
        return Promise.resolve({ cancelled: true });
      }
      case "getServices":
        return serviceList();
      case "testService":
        if (!isExtPage) {
          return Promise.reject(
            new Error("testService is restricted to extension pages."),
          );
        }
        return testService(request.serviceId, request.config);
      case "getCacheStats":
        return getTranslationCacheCount().then((count) => ({ count }));
      case "clearCache": {
        const maxAgeMs = (request as { maxAgeMs?: unknown }).maxAgeMs;
        if (typeof maxAgeMs === "number" && maxAgeMs > 0) {
          return clearRecentTranslationCache(maxAgeMs).then((cleared) => ({
            cleared,
          }));
        }
        return getTranslationCacheCount().then(async (cleared) => {
          await clearTranslationCache();
          return { cleared };
        });
      }
      case "getUsageStats":
        if (!isExtPage) {
          return Promise.reject(
            new Error("getUsageStats is restricted to extension pages."),
          );
        }
        return getUsageStats();
      case "clearUsageStats":
        if (!isExtPage) {
          return Promise.reject(
            new Error("clearUsageStats is restricted to extension pages."),
          );
        }
        return clearUsageStats().then(() => ({ cleared: true }));
      case "validateRule":
        return Promise.resolve(validateRule(request.rule));
      case "openOptions":
        return browser.runtime.openOptionsPage().then(() => ({ opened: true }));
      case "assistantRequest":
        return runAssistantRequest(
          request.request,
          undefined,
          sender?.tab?.url,
        ).then((text) => ({ text }));
      case "getAssistantCapabilities":
        return configuredService(request.serviceId).then(({ service }) => ({
          streaming: typeof service.onPartial === "function",
        }));
      case "openSidePanel": {
        const tabId = isExtPage
          ? (request.tabId ?? sender.tab?.id)
          : sender.tab?.id;
        if (tabId === undefined) {
          return Promise.resolve({ opened: false });
        }
        return openConfiguredSidePanel(tabId).then((opened) => ({
          opened,
        }));
      }
      default:
        return undefined;
    }
  },
);

onTranslatePort((port) => {
  const tabId = port.sender?.tab?.id;
  if (tabId === undefined) {
    port.disconnect();
    return;
  }

  const requestIds = new Set<string>();
  let disconnected = false;
  port.onMessage((message) => {
    if (message.type === "cancel") {
      cancel(tabId, message.requestId);
      if (message.requestId) requestIds.delete(message.requestId);
      return;
    }

    const request: TranslateMessage = { ...message, tabId };
    requestIds.add(request.requestId);
    void translate(request, (response) => {
      if (response.done) requestIds.delete(request.requestId);
      if (!disconnected) port.postMessage(response);
    });
  });

  port.onDisconnect(() => {
    disconnected = true;
    for (const requestId of requestIds) cancel(tabId, requestId);
    requestIds.clear();
  });
});

browser.runtime.onConnect.addListener((port) => {
  if (port.name !== ASSISTANT_PORT_NAME) return;
  const controllers = new Map<string, AbortController>();
  let disconnected = false;
  port.onMessage.addListener((message: unknown) => {
    if (
      typeof message !== "object" ||
      message === null ||
      !("type" in message)
    ) {
      return;
    }
    if (message.type === "cancel") {
      const cancelId =
        "requestId" in message && typeof message.requestId === "string"
          ? message.requestId
          : undefined;
      if (cancelId) {
        const existing = controllers.get(cancelId);
        if (existing) {
          existing.abort();
          controllers.delete(cancelId);
        }
      } else {
        for (const controller of controllers.values()) controller.abort();
        controllers.clear();
      }
      return;
    }
    if (
      message.type !== "assistantRequest" ||
      !("requestId" in message) ||
      typeof message.requestId !== "string" ||
      !("request" in message)
    ) {
      return;
    }
    const requestId = message.requestId;
    const request = message.request as AssistantRequest;
    const existing = controllers.get(requestId);
    if (existing) {
      existing.abort();
      controllers.delete(requestId);
    }
    const controller = new AbortController();
    controllers.set(requestId, controller);
    void configuredService(request.service)
      .then(async ({ service, config }) => {
        const emit = (text: string): void => {
          if (!disconnected && !controller.signal.aborted) {
            port.postMessage({
              type: "assistantPartial",
              requestId,
              text,
              done: false,
            });
          }
        };
        const host = senderHostname(port.sender?.tab?.url);
        const promptPreset = resolvePromptPreset(
          config.promptPreset,
          host || undefined,
        );
        const presetMeta =
          promptPreset !== "general"
            ? getPromptPresetMeta(promptPreset)
            : undefined;
        const domainGlossary = glossaryForDomain(config.glossaries, host).map(
          ({ k, v }) => ({ k, v }),
        );
        const streamingRequest: AssistantRequest =
          request.kind === "translate" && !request.instruction?.trim()
            ? {
                ...request,
                instruction: buildTranslateInstruction(
                  request.from ?? config.sourceLanguage,
                  request.to ?? config.targetLanguage,
                  presetMeta,
                  domainGlossary,
                ),
              }
            : request;
        const text = service.onPartial
          ? await service.onPartial(streamingRequest, emit, controller.signal)
          : await runAssistantRequest(
              request,
              controller.signal,
              port.sender?.tab?.url,
            );
        if (service.onPartial) {
          recordAssistantServiceUsage(service, streamingRequest);
        }
        if (!disconnected && !controller.signal.aborted) {
          port.postMessage({
            type: "assistantPartial",
            requestId,
            text,
            done: true,
          });
        }
      })
      .catch((error: unknown) => {
        if (!disconnected && !controller.signal.aborted) {
          port.postMessage({
            type: "assistantPartial",
            requestId,
            done: true,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      })
      .finally(() => {
        if (controllers.get(requestId) === controller) {
          controllers.delete(requestId);
        }
      });
  });
  port.onDisconnect.addListener(() => {
    disconnected = true;
    for (const controller of controllers.values()) controller.abort();
    controllers.clear();
  });
});

async function dispatchPageCommand(
  command: string,
  targetTabId?: number,
): Promise<void> {
  const tabId =
    targetTabId ??
    (await browser.tabs.query({ active: true, currentWindow: true }))[0]?.id;
  if (tabId === undefined) return;
  await sendTabMessageWithRecover(
    tabId,
    { type: "pageControllerCommand", command },
    { frameId: 0 },
  );
}

browser.commands.onCommand.addListener((command) => {
  void routeExtensionCommand(command, {
    async getActiveTabId() {
      const [tab] = await browser.tabs.query({
        active: true,
        currentWindow: true,
      });
      return tab?.id;
    },
    sendControllerCommand: (tabId, command) =>
      dispatchPageCommand(command, tabId),
    async sendTabMessage(tabId, message) {
      await sendTabMessageWithRecover(tabId, message, { frameId: 0 });
    },
    async openSidePanel(tabId) {
      await openConfiguredSidePanel(tabId);
    },
    async isSidePanelEnabled() {
      return (await loadConfig()).sidePanel.enabled !== false;
    },
  }).catch(() => undefined);
});

browser.contextMenus.onClicked.addListener((info, tab) => {
  void routeContextMenuClick(info, tab, {
    sendControllerCommand: (tabId, command) =>
      dispatchPageCommand(command, tabId),
    async sendTabMessage(tabId, message) {
      await sendTabMessageWithRecover(tabId, message, { frameId: 0 });
    },
    async openExtensionPage(path) {
      await browser.tabs.create({ url: browser.runtime.getURL(path) });
    },
    async openSidePanel(tabId) {
      await openConfiguredSidePanel(tabId);
    },
  }).catch(() => undefined);
});

browser.runtime.onInstalled.addListener(() => {
  void (async () => {
    const stored = await browser.storage.local.get(CONFIG_STORAGE_KEY);
    if (stored[CONFIG_STORAGE_KEY] === undefined) {
      await browser.storage.local.set({ [CONFIG_STORAGE_KEY]: DEFAULT_CONFIG });
    } else {
      await browser.storage.local.set({
        [CONFIG_STORAGE_KEY]: await loadConfig(),
      });
    }
    const config = await loadConfig();
    await cleanupTranslationCache(config.cache.maxAgeDays);
    await sidePanelApi()?.setPanelBehavior({
      openPanelOnActionClick: false,
    });
    await createContextMenus(
      browser.contextMenus as unknown as Parameters<
        typeof createContextMenus
      >[0],
    );
    registerMangaContextMenu();
    registerLocalLlmSessionRules();
  })().catch((error: unknown) => {
    console.error("[imt] Installation setup failed", error);
  });
});

onConfigChange((config) => {
  const extBase = getExtensionBaseUrl();
  const redacted = redactConfigForContent(config);
  void browser.tabs
    .query({})
    .then((tabs) =>
      Promise.all(
        tabs.map((tab) => {
          if (tab.id === undefined) return Promise.resolve();
          const isExtTab =
            typeof tab.url === "string" &&
            extBase.length > 0 &&
            tab.url.startsWith(extBase);
          return sendToTab(tab.id, {
            type: "configChanged",
            config: isExtTab ? config : redacted,
          }).catch(() => undefined);
        }),
      ),
    );
});

browser.webNavigation.onCommitted.addListener((details) => {
  if (details.frameId === 0) {
    void pageBadges.clear(details.tabId).catch(() => undefined);
  }
});

browser.webNavigation.onHistoryStateUpdated?.addListener((details) => {
  if (details.frameId !== 0) return;
  void browser.tabs
    .sendMessage(
      details.tabId,
      { type: "imt:spa-url-changed", url: details.url },
      { frameId: 0 },
    )
    .catch(() => undefined);
});

browser.tabs.onRemoved.addListener((tabId) => {
  cancelTab(tabId);
  pageBadges.forget(tabId);
});
