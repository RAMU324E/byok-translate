import browser from "webextension-polyfill";
import { z } from "zod";

import {
  DEFAULT_AI_WRITING_PROMPTS,
  DEFAULT_INPUT_LANGUAGE_ALIASES,
} from "./k-types";
import { LANGUAGE_CODES } from "./lang";
import {
  DEFAULT_SUBTITLE_CONFIG,
  DEFAULT_SUBTITLE_MAX_WIDTH,
  DEFAULT_SUBTITLE_VERTICAL_MARGIN,
  SUBTITLE_FONT_SIZE_MAX,
  SUBTITLE_FONT_SIZE_MIN,
  SUBTITLE_MAX_WIDTH_MAX,
  SUBTITLE_MAX_WIDTH_MIN,
  SUBTITLE_VERTICAL_MARGIN_MAX,
  SUBTITLE_VERTICAL_MARGIN_MIN,
  type SubtitleConfig,
} from "./subtitle-types";
import { translationGapCss } from "./translation-gap";
import type { Config, ConfigPatch, Rule, ServiceConfig } from "./types";

/** Current persisted configuration format. */
export const CONFIG_VERSION = 3;

/** Storage key containing the complete configuration object. */
export const CONFIG_STORAGE_KEY = "config";

/** Strict allowlist of DOM attributes that rules may set via `globalAttributes`. */
export const SAFE_GLOBAL_ATTRIBUTES = new Set([
  "class",
  "translate",
  "style",
  "label",
  "dir",
  "lang",
]);

const safeGlobalAttributeNameSchema = z
  .string()
  .refine(
    (name) => SAFE_GLOBAL_ATTRIBUTES.has(name.toLowerCase()),
    "Unsupported globalAttributes attribute name",
  );

const langCodeSchema = z.enum(LANGUAGE_CODES);
const glossarySchema = z.object({
  k: z.string(),
  v: z.string(),
  domain: z.string().optional(),
});
const placeholderSchema = z.object({ open: z.string(), close: z.string() });
const rateLimitSchema = z.object({
  rps: z.number().positive().optional(),
  concurrency: z.number().int().positive().optional(),
});
export const reasoningEffortSchema = z.enum([
  "default",
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "max",
]);
const translationModePatternSchema = z.object({
  dualMatches: z.array(z.string()).default([]),
  translationMatches: z.array(z.string()).default([]),
});
function isHttpOrHttpsUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

const httpUrlSchema = z
  .string()
  .url()
  .refine(isHttpOrHttpsUrl, "URL must use HTTP or HTTPS");

const remoteRuleSubscriptionSchema = z.object({
  url: httpUrlSchema,
  enabled: z.boolean().default(true),
});

/** Runtime schema for persisted service settings. */
const serviceConfigObjectSchema = z.object({
  kind: z.enum([
    "openai-compatible",
    "openai-responses",
    "claude",
    "gemini",
    "google",
    "bing",
    "azure-translator",
    "deepl",
    "deepl-pro",
    "deeplx",
    "volc",
    "tencent",
    "baidu",
    "youdao",
    "caiyun",
    "aliyun",
    "papago",
    "yandex-free",
    "transmart",
    "niutrans",
    "openl",
    "azure-openai",
    "custom-http",
    "mock",
  ]),
  name: z.string().optional(),
  enabled: z.boolean().optional(),
  apiKey: z.string().optional(),
  baseUrl: httpUrlSchema.optional(),
  model: z.string().optional(),
  prompt: z.string().optional(),
  apiPath: z.string().optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().positive().optional(),
  timeoutMs: z.number().int().positive().optional(),
  method: z.string().optional(),
  maxBatchSize: z.number().int().positive().optional(),
  maxBatchChars: z.number().int().positive().optional(),
  rateLimit: rateLimitSchema.optional(),
  placeholder: placeholderSchema.optional(),
  fallbackService: z.string().optional(),
  ignoreResRegexs: z.array(z.string()).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  requestBodyTemplate: z.string().optional(),
  responseJsonPath: z.string().optional(),
  region: z.string().optional(),
  appId: z.string().optional(),
  secret: z.string().optional(),
  deployment: z.string().optional(),
  apiVersion: z.string().optional(),
  formality: z
    .enum(["default", "more", "less", "prefer_more", "prefer_less"])
    .optional(),
  promptSystem: z.string().optional(),
  promptUser: z.string().optional(),
  models: z.array(z.string()).optional(),
  stream: z.boolean().optional(),
  reasoningEffort: reasoningEffortSchema.optional(),
  reasoningEffortAssistant: reasoningEffortSchema.optional(),
});

export const serviceConfigSchema: z.ZodType<ServiceConfig> =
  serviceConfigObjectSchema;

/** Runtime schema for built-in and user site rules. */
export const ruleSchema: z.ZodType<Rule> = z.object({
  id: z.string().optional(),
  matches: z.array(z.string()),
  excludeMatches: z.array(z.string()).optional(),
  selectorMatches: z.array(z.string()).optional(),
  selectors: z.array(z.string()).optional(),
  additionalSelectors: z.array(z.string()).optional(),
  excludeSelectors: z.array(z.string()).optional(),
  additionalExcludeSelectors: z.array(z.string()).optional(),
  stayOriginalSelectors: z.array(z.string()).optional(),
  additionalStayOriginalSelectors: z.array(z.string()).optional(),
  atomicBlockSelectors: z.array(z.string()).optional(),
  additionalAtomicBlockSelectors: z.array(z.string()).optional(),
  extraInlineSelectors: z.array(z.string()).optional(),
  additionalExtraInlineSelectors: z.array(z.string()).optional(),
  extraBlockSelectors: z.array(z.string()).optional(),
  additionalExtraBlockSelectors: z.array(z.string()).optional(),
  shadowRootSelectors: z.array(z.string()).optional(),
  additionalShadowRootSelectors: z.array(z.string()).optional(),
  mutationExcludeSelectors: z.array(z.string()).optional(),
  additionalMutationExcludeSelectors: z.array(z.string()).optional(),
  injectedCss: z.array(z.string()).optional(),
  additionalInjectedCss: z.array(z.string()).optional(),
  excludeTags: z.array(z.string()).optional(),
  excludeTagsRemove: z.array(z.string()).optional(),
  stayOriginalTags: z.array(z.string()).optional(),
  stayOriginalTagsRemove: z.array(z.string()).optional(),
  excludeSelectorsRemove: z.array(z.string()).optional(),
  excludeSelectorsRegexes: z.record(z.string(), z.array(z.string())).optional(),
  excludeRegexps: z.array(z.string()).optional(),
  globalAttributes: z
    .record(z.string(), z.record(safeGlobalAttributeNameSchema, z.string()))
    .optional(),
  urlChangeDelay: z.number().int().nonnegative().optional(),
  inlineTags: z.array(z.string()).optional(),
  allBlockTags: z.array(z.string()).optional(),
  isTranslateTitle: z.boolean().optional(),
  paragraphMinTextCount: z.number().int().nonnegative().optional(),
  paragraphMinWordCount: z.number().int().nonnegative().optional(),
  blockMinTextCount: z.number().int().nonnegative().optional(),
  blockMinWordCount: z.number().int().nonnegative().optional(),
  lineBreakMaxTextCount: z.number().int().nonnegative().optional(),
  targetWrapperTag: z.string().optional(),
  wrapperPrefix: z.string().optional(),
  wrapperSuffix: z.string().optional(),
  sameLangCheck: z.boolean().optional(),
  enableRichTranslate: z.boolean().optional(),
  glossaries: z.array(glossarySchema).optional(),
  additionalGlossaries: z.array(glossarySchema).optional(),
  translationMode: z.enum(["dual", "translation"]).optional(),
  theme: z.string().optional(),
  service: z.string().optional(),
  autoTranslate: z.boolean().optional(),
  mainFrameMinTextCount: z.number().int().nonnegative().optional(),
  likePreSelectors: z.array(z.string()).optional(),
  isTransformPreTagNewLine: z.boolean().optional(),
  advanceTransformPreTagNewLine: z.boolean().optional(),
  translationOnlySelectors: z.array(z.string()).optional(),
  aiStreamingSelectors: z.array(z.string()).optional(),
});

export const DEFAULT_MANGA_CONFIG = {
  enabled: true,
  visionService: "",
  direction: "vertical" as const,
  fontFamily: "default" as const,
  customFont: "",
  fontScale: 1,
  preloadScreens: "all",
  concurrency: 10,
  cpuThreads: 0 as const,
  glossary: "",
  customSites: "",
  debugFileLog: false,
  upscaleModel: "off" as const,
};

export const DEFAULT_SERVICES: Record<string, ServiceConfig> = {
  "openai-compatible": {
    kind: "openai-compatible",
    enabled: false,
    reasoningEffort: "medium",
  },
  "openai-responses": {
    kind: "openai-responses",
    enabled: false,
    apiPath: "/responses",
    reasoningEffort: "medium",
  },
  claude: { kind: "claude", enabled: false },
  gemini: { kind: "gemini", enabled: false, reasoningEffort: "medium" },
  google: { kind: "google", enabled: true },
};

const DEFAULT_SHORTCUTS: Record<string, string> = {
  toggleTranslatePage: "Alt+A",
  toggleTranslateTheWholePage: "Alt+W",
  toggleTranslateTheMainPage: "Alt+M",
  toggleOnlyTranslation: "Alt+T",
  toggleSidePanel: "Alt+S",
  translateInputBox: "Alt+I",
  openAiWritingModal: "",
};

const translationLanguagePairSchema = z.object({
  from: langCodeSchema,
  to: langCodeSchema,
});

const inputObjectSchema = z.object({
  enabled: z.boolean().default(true),
  trigger: z.enum(["//", "space3"]).default("//"),
  targetLanguage: langCodeSchema.optional(),
  triggerMode: z.enum(["prefix", "trailing", "both"]).default("both"),
  startingTriggerKey: z.string().min(1).default("/"),
  trailingTriggerKey: z.string().min(1).default(" "),
  trailingTriggerCount: z.number().int().positive().default(3),
  trailingTriggerTimeoutMs: z.number().int().positive().default(1500),
  languageAliases: z
    .record(z.string(), z.array(z.string()))
    .default(DEFAULT_INPUT_LANGUAGE_ALIASES),
  showTargetBar: z.boolean().default(false),
  autoTargetLanguage: z.boolean().default(false),
  mode: z.enum(["replace", "dual"]).optional(),
});

const hoverObjectSchema = z.object({
  enabled: z.boolean().default(false),
  holdKey: z.enum(["Alt", "Ctrl", "Shift"]).default("Alt"),
});

const selectionObjectSchema = z.object({
  enabled: z.boolean().default(true),
  dictionary: z.boolean().default(true),
  autoRead: z.boolean().default(false),
  triggerMode: z
    .enum(["icon-hover", "icon-click", "direct"])
    .default("icon-click"),
  enabledPatterns: z.array(z.string()).default(["<all_urls>"]),
  voiceByLanguage: z.record(z.string(), z.string()).default({}),
});

const floatBallObjectSchema = z.object({
  enabled: z.boolean().default(true),
  position: z.enum(["left", "right"]).default("right"),
  showMenuButton: z.boolean().default(false),
  showUpscaleButton: z.boolean().default(false),
});

const subtitleObjectSchema = z.object({
  enabled: z.boolean().default(true),
  youtube: z.boolean().default(true),
  preTranslation: z.boolean().default(true),
  mergeCues: z.boolean().default(false),
  fontSize: z.number().min(SUBTITLE_FONT_SIZE_MIN).max(SUBTITLE_FONT_SIZE_MAX).default(24),
  autoScaleFont: z.boolean().default(true),
  maxWidth: z
    .number()
    .min(SUBTITLE_MAX_WIDTH_MIN)
    .max(SUBTITLE_MAX_WIDTH_MAX)
    .default(DEFAULT_SUBTITLE_MAX_WIDTH),
  verticalMargin: z
    .number()
    .min(SUBTITLE_VERTICAL_MARGIN_MIN)
    .max(SUBTITLE_VERTICAL_MARGIN_MAX)
    .default(DEFAULT_SUBTITLE_VERTICAL_MARGIN),
  sourceColor: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .default("#ffffff"),
  translationColor: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .default("#ffffff"),
  backgroundColor: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .default("#080808"),
  backgroundOpacity: z.number().min(0).max(1).default(0.75),
  position: z.enum(["top", "center", "bottom"]).default("bottom"),
  mode: z.enum(["dual", "translation-only", "source-only"]).default("dual"),
  offsetX: z.number().default(0),
  offsetY: z.number().default(0),
  asrEnabled: z.boolean().default(true),
  asrApiUrl: z
    .string()
    .refine(
      (value) => value === "" || isHttpOrHttpsUrl(value),
      "ASR API URL must be empty or use HTTP or HTTPS",
    )
    .default("https://api.groq.com/openai/v1/audio/transcriptions"),
  asrApiKey: z.string().default(""),
  asrModel: z.string().default("whisper-large-v3-turbo"),
  asrLanguage: z.string().default("auto"),
});

const mangaObjectSchema = z.object({
  enabled: z.boolean().default(true),
  visionService: z.string().default(""),
  direction: z.enum(["vertical", "horizontal", "auto"]).default("vertical"),
  fontFamily: z
    .enum(["default", "rounded", "serif", "yahei", "custom"])
    .default("default"),
  customFont: z.string().default(""),
  fontScale: z.number().min(0.75).max(1.35).default(1),
  preloadScreens: z.string().default("all"),
  concurrency: z.number().int().min(1).max(20).default(10),
  cpuThreads: z.literal([0, 1, 2, 4]).catch(0).default(0),
  glossary: z.string().default(""),
  customSites: z.string().default(""),
  debugFileLog: z.boolean().default(false),
  upscaleModel: z
    .enum(["off", "artcnn-c4f32", "waifu2x-upconv7", "span-ludvae"])
    .default("off"),
});

const pdfObjectSchema = z.object({
  interceptLinks: z.boolean().default(false),
  mode: z.enum(["dual", "translation"]).default("dual"),
  theme: z.string().default("none"),
});

const sidePanelObjectSchema = z.object({
  enabled: z.boolean().default(true),
  service: z.string().optional(),
  targetLanguage: langCodeSchema.optional(),
  historyLimit: z.number().int().positive().default(50),
});

const aiWritingObjectSchema = z.object({
  enabled: z.boolean().default(true),
  service: z.string().optional(),
  targetLanguage: langCodeSchema.optional(),
  prompts: z
    .object({
      summarize: z.string().default(DEFAULT_AI_WRITING_PROMPTS.summarize),
      polish: z.string().default(DEFAULT_AI_WRITING_PROMPTS.polish),
      translate: z.string().default(DEFAULT_AI_WRITING_PROMPTS.translate),
      suggestions: z.string().default(DEFAULT_AI_WRITING_PROMPTS.suggestions),
    })
    .default(DEFAULT_AI_WRITING_PROMPTS),
});

const searchEnhancementObjectSchema = z.object({
  enabled: z.boolean().default(false),
});

const cacheObjectSchema = z.object({
  enabled: z.boolean().default(true),
  maxAgeDays: z.number().int().positive().default(30),
});

const configObjectSchema = z.object({
  version: z.number().int().nonnegative().default(CONFIG_VERSION),
  targetLanguage: langCodeSchema.default("zh-CN"),
  sourceLanguage: langCodeSchema.default("auto"),
  translationLanguagePairs: z.array(translationLanguagePairSchema).optional(),
  translationMode: z.enum(["dual", "translation"]).default("dual"),
  theme: z.string().default("none"),
  uiTheme: z.enum(["system", "light", "dark"]).default("system"),
  font: z.string().optional(),
  service: z.string().default("google"),
  promptPreset: z
    .enum([
      "auto",
      "general",
      "tech",
      "academic",
      "social",
      "fiction",
      "acg",
      "news",
    ])
    .default("auto"),
  services: z.record(z.string(), serviceConfigSchema).default(DEFAULT_SERVICES),
  shortcuts: z.record(z.string(), z.string()).default(DEFAULT_SHORTCUTS),
  alwaysTranslateSites: z.array(z.string()).default([]),
  neverTranslateSites: z.array(z.string()).default([]),
  alwaysTranslateLangs: z.array(langCodeSchema).default([]),
  neverTranslateLangs: z.array(langCodeSchema).default([]),
  glossaries: z.array(glossarySchema).default([]),
  userRules: z.array(ruleSchema).default([]),
  uiLanguage: z.enum(["auto", "zh-CN", "zh-TW", "ja", "en"]).default("auto"),
  input: inputObjectSchema.default({
    enabled: true,
    trigger: "//",
    triggerMode: "both",
    startingTriggerKey: "/",
    trailingTriggerKey: " ",
    trailingTriggerCount: 3,
    trailingTriggerTimeoutMs: 1500,
    languageAliases: DEFAULT_INPUT_LANGUAGE_ALIASES,
    showTargetBar: false,
    autoTargetLanguage: false,
  }),
  hover: hoverObjectSchema.default({ enabled: false, holdKey: "Alt" }),
  selection: selectionObjectSchema.default({
    enabled: true,
    dictionary: true,
    autoRead: false,
    triggerMode: "icon-click",
    enabledPatterns: ["<all_urls>"],
    voiceByLanguage: {},
  }),
  floatBall: floatBallObjectSchema.default({
    enabled: true,
    position: "right",
    showMenuButton: false,
    showUpscaleButton: false,
  }),
  subtitle: subtitleObjectSchema.default(DEFAULT_SUBTITLE_CONFIG),
  manga: mangaObjectSchema.default(DEFAULT_MANGA_CONFIG),
  pdf: pdfObjectSchema.default({
    interceptLinks: false,
    mode: "dual",
    theme: "none",
  }),
  sidePanel: sidePanelObjectSchema.default({
    enabled: true,
    historyLimit: 50,
  }),
  aiWriting: aiWritingObjectSchema.default({
    enabled: true,
    prompts: DEFAULT_AI_WRITING_PROMPTS,
  }),
  translationModeUrlPattern: translationModePatternSchema.default({
    dualMatches: [],
    translationMatches: [],
  }),
  translationModeLanguagePattern: translationModePatternSchema.default({
    dualMatches: [],
    translationMatches: [],
  }),
  translationThemePatterns: z
    .record(z.string(), z.array(z.string()))
    .default({}),
  translateMainOnly: z.boolean().default(true),
  translateWholePageControls: z.boolean().default(false),
  translateToPageEndImmediately: z.boolean().default(false),
  immediateTranslationConcurrency: z.number().int().positive().default(4),
  translationMask: z.boolean().default(false),
  enableEditTranslation: z.boolean().default(false),
  hoverTranslateDirectly: z.boolean().default(false),
  videoSubtitlePreTranslation: z.boolean().default(false),
  mainFrameMinTextCount: z.number().int().nonnegative().default(50),
  contextWordLimit: z.number().int().positive().default(80),
  aiContextEnhancement: z.boolean().default(false),
  translationFontSize: z.union([z.string(), z.number()]).optional(),
  translationColor: z.string().optional(),
  translationLineHeight: z.union([z.string(), z.number()]).optional(),
  translationGap: z
    .union([z.string().trim(), z.number()])
    .refine((value) => translationGapCss(value) !== undefined)
    .optional(),
  globalCustomCss: z.string().default(""),
  remoteRules: z.array(remoteRuleSubscriptionSchema).default([]),
  searchEnhancement: searchEnhancementObjectSchema.default({ enabled: false }),
  cache: cacheObjectSchema.default({ enabled: true, maxAgeDays: 30 }),
});

/** Runtime schema for the complete local configuration, including defaults. */
export const configSchema: z.ZodType<Config> = configObjectSchema;

/** Defaults used when no configuration has been stored. */
export const DEFAULT_CONFIG: Config = configSchema.parse({});

/** A synchronous migration from one persisted version to the next. */
export type ConfigMigration = (
  config: Record<string, unknown>,
) => Record<string, unknown>;

const migrationHooks = new Map<number, ConfigMigration>();

/** Register a migration that upgrades `fromVersion` to `fromVersion + 1`. */
export function registerConfigMigration(
  fromVersion: number,
  migrate: ConfigMigration,
): void {
  migrationHooks.set(fromVersion, migrate);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function migrateSubtitle(config: Record<string, unknown>): SubtitleConfig {
  const raw = isRecord(config.subtitle) ? config.subtitle : {};
  const style = isRecord(raw.style) ? raw.style : {};
  const oldMode = style.mode;
  const oldBackground = style.background;
  return {
    ...DEFAULT_SUBTITLE_CONFIG,
    ...raw,
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
    youtube: typeof raw.youtube === "boolean" ? raw.youtube : true,
    preTranslation:
      typeof raw.preTranslation === "boolean"
        ? raw.preTranslation
        : typeof config.videoSubtitlePreTranslation === "boolean"
          ? config.videoSubtitlePreTranslation
          : DEFAULT_SUBTITLE_CONFIG.preTranslation,
    mergeCues: typeof raw.mergeCues === "boolean" ? raw.mergeCues : false,
    fontSize:
      typeof raw.fontSize === "number"
        ? raw.fontSize
        : typeof style.fontSize === "number"
          ? style.fontSize
          : DEFAULT_SUBTITLE_CONFIG.fontSize,
    sourceColor:
      typeof raw.sourceColor === "string"
        ? raw.sourceColor
        : typeof style.color === "string"
          ? style.color
          : DEFAULT_SUBTITLE_CONFIG.sourceColor,
    translationColor:
      typeof raw.translationColor === "string"
        ? raw.translationColor
        : typeof style.color === "string"
          ? style.color
          : DEFAULT_SUBTITLE_CONFIG.translationColor,
    backgroundColor:
      typeof raw.backgroundColor === "string"
        ? raw.backgroundColor
        : typeof oldBackground === "string" &&
            /^#[0-9a-f]{6}$/i.test(oldBackground)
          ? oldBackground
          : DEFAULT_SUBTITLE_CONFIG.backgroundColor,
    backgroundOpacity:
      typeof raw.backgroundOpacity === "number"
        ? raw.backgroundOpacity
        : DEFAULT_SUBTITLE_CONFIG.backgroundOpacity,
    position:
      raw.position === "top" ||
      raw.position === "center" ||
      raw.position === "bottom"
        ? raw.position
        : style.position === "top"
          ? "top"
          : "bottom",
    mode:
      raw.mode === "translation-only" ||
      raw.mode === "source-only" ||
      raw.mode === "dual"
        ? raw.mode
        : oldMode === "translation"
          ? "translation-only"
          : oldMode === "source"
            ? "source-only"
            : "dual",
    offsetX: typeof raw.offsetX === "number" ? raw.offsetX : 0,
    offsetY: typeof raw.offsetY === "number" ? raw.offsetY : 0,
    maxWidth:
      typeof raw.maxWidth === "number" &&
      raw.maxWidth >= SUBTITLE_MAX_WIDTH_MIN &&
      raw.maxWidth <= SUBTITLE_MAX_WIDTH_MAX
        ? Math.round(raw.maxWidth)
        : DEFAULT_SUBTITLE_MAX_WIDTH,
    verticalMargin:
      typeof raw.verticalMargin === "number" &&
      raw.verticalMargin >= SUBTITLE_VERTICAL_MARGIN_MIN &&
      raw.verticalMargin <= SUBTITLE_VERTICAL_MARGIN_MAX
        ? Math.round(raw.verticalMargin)
        : DEFAULT_SUBTITLE_VERTICAL_MARGIN,
  };
}

registerConfigMigration(0, (config) => ({ ...config, version: 1 }));
registerConfigMigration(1, (config) => {
  const oldPdf = isRecord(config.pdf) ? config.pdf : {};
  const oldShortcuts = isRecord(config.shortcuts) ? config.shortcuts : {};
  const subtitle = migrateSubtitle(config);
  return {
    ...config,
    version: 2,
    services: {
      ...DEFAULT_SERVICES,
      ...(isRecord(config.services) ? config.services : {}),
    },
    shortcuts: {
      ...DEFAULT_SHORTCUTS,
      ...oldShortcuts,
      toggleTranslatePage:
        typeof oldShortcuts.toggleTranslatePage === "string"
          ? oldShortcuts.toggleTranslatePage
          : typeof oldShortcuts["toggle-translate"] === "string"
            ? oldShortcuts["toggle-translate"]
            : DEFAULT_SHORTCUTS.toggleTranslatePage,
      toggleTranslateTheWholePage:
        typeof oldShortcuts.toggleTranslateTheWholePage === "string"
          ? oldShortcuts.toggleTranslateTheWholePage
          : typeof oldShortcuts["toggle-whole-page"] === "string"
            ? oldShortcuts["toggle-whole-page"]
            : DEFAULT_SHORTCUTS.toggleTranslateTheWholePage,
    },
    subtitle,
    videoSubtitlePreTranslation: subtitle.preTranslation,
    pdf: {
      interceptLinks:
        typeof oldPdf.interceptLinks === "boolean"
          ? oldPdf.interceptLinks
          : oldPdf.autoOpenOnline === true,
      mode:
        oldPdf.mode === "translation" ||
        oldPdf.translationMode === "translation"
          ? "translation"
          : "dual",
      theme:
        typeof oldPdf.theme === "string" && oldPdf.theme
          ? oldPdf.theme
          : "underline",
    },
    globalCustomCss:
      typeof config.globalCustomCss === "string" && config.globalCustomCss
        ? config.globalCustomCss
        : typeof config.globalCss === "string"
          ? config.globalCss
          : "",
  };
});

registerConfigMigration(2, (config) => {
  const services = isRecord(config.services) ? { ...config.services } : {};
  delete services.chatgpt;
  const activeService = config.service === "chatgpt" ? "google" : config.service;
  return {
    ...config,
    version: 3,
    service: activeService,
    services,
  };
});

const RECOVERABLE_OBJECT_SHAPES: Record<
  string,
  Record<string, z.ZodTypeAny>
> = {
  input: inputObjectSchema.shape,
  hover: hoverObjectSchema.shape,
  selection: selectionObjectSchema.shape,
  floatBall: floatBallObjectSchema.shape,
  subtitle: subtitleObjectSchema.shape,
  manga: mangaObjectSchema.shape,
  pdf: pdfObjectSchema.shape,
  sidePanel: sidePanelObjectSchema.shape,
  aiWriting: aiWritingObjectSchema.shape,
  translationModeUrlPattern: translationModePatternSchema.shape,
  translationModeLanguagePattern: translationModePatternSchema.shape,
  searchEnhancement: searchEnhancementObjectSchema.shape,
  cache: cacheObjectSchema.shape,
};

const RECOVERABLE_ARRAY_ITEMS: Record<string, z.ZodTypeAny> = {
  userRules: ruleSchema,
  remoteRules: remoteRuleSubscriptionSchema,
  glossaries: glossarySchema,
  translationLanguagePairs: translationLanguagePairSchema,
  alwaysTranslateLangs: langCodeSchema,
  neverTranslateLangs: langCodeSchema,
};

function recoverObjectFields(
  shape: Record<string, z.ZodTypeAny>,
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const recovered: Record<string, unknown> = {};
  for (const [key, fieldSchema] of Object.entries(shape)) {
    if (!Object.hasOwn(raw, key)) continue;
    const res = fieldSchema.safeParse(raw[key]);
    if (res.success) {
      recovered[key] = res.data;
    }
  }
  return recovered;
}

/** Validate partial imports without materializing defaults for missing keys. */
export function parseConfigPatch(raw: Record<string, unknown>): ConfigPatch {
  const { services, ...fields } = raw;
  const patch = recoverObjectFields(configObjectSchema.shape, fields);
  delete patch.version;
  if (isRecord(services)) {
    const entries: [string, ServiceConfig][] = [];
    for (const [id, value] of Object.entries(services)) {
      if (!isRecord(value)) continue;
      // A built-in can be toggled by id alone. Never fill in other provider defaults.
      const result = serviceConfigSchema.safeParse({
        kind: DEFAULT_SERVICES[id]?.kind,
        ...value,
      });
      if (!result.success) continue;
      if (!Object.hasOwn(value, "kind") && Object.keys(result.data).length === 1) continue;
      entries.push([id, result.data]);
    }
    if (entries.length) patch.services = Object.fromEntries(entries);
  }
  return patch;
}

function recoverServiceEntry(raw: unknown): ServiceConfig | undefined {
  const full = serviceConfigObjectSchema.safeParse(raw);
  if (full.success) return full.data;
  if (!isRecord(raw)) return undefined;
  const kindRes = serviceConfigObjectSchema.shape.kind.safeParse(raw.kind);
  if (!kindRes.success) return undefined;
  const partial = recoverObjectFields(serviceConfigObjectSchema.shape, raw);
  const reparsed = serviceConfigObjectSchema.safeParse(partial);
  return reparsed.success ? reparsed.data : undefined;
}

function ensureDefaultServices(parsed: Config): Config {
  for (const [id, fallback] of Object.entries(DEFAULT_SERVICES)) {
    if (!(id in parsed.services)) {
      parsed.services[id] = { ...fallback };
    }
  }
  // Remove deprecated free Bing Edge translator (endpoint returns 404) and migrate active pointers to Google.
  const deprecatedBingIds = new Set<string>();
  for (const [id, svc] of Object.entries(parsed.services)) {
    if (id === "bing" || svc.kind === "bing") {
      deprecatedBingIds.add(id);
      delete parsed.services[id];
    }
  }
  const replacementServiceId = (() => {
    if (parsed.services.google?.enabled === true) return "google";
    const enabledOther = Object.entries(parsed.services).find(
      ([, svc]) => svc.enabled === true,
    )?.[0];
    if (enabledOther) return enabledOther;
    if (parsed.services.google) {
      parsed.services.google.enabled = true;
    }
    return "google";
  })();
  const replaceDeprecated = (id: string | undefined): string | undefined =>
    id && (id === "bing" || deprecatedBingIds.has(id))
      ? replacementServiceId
      : id;
  if (parsed.service === "bing" || deprecatedBingIds.has(parsed.service)) {
    parsed.service = replacementServiceId;
  }
  for (const svc of Object.values(parsed.services)) {
    if (svc.fallbackService) {
      svc.fallbackService = replaceDeprecated(svc.fallbackService);
    }
  }
  if (parsed.sidePanel?.service) {
    parsed.sidePanel.service = replaceDeprecated(parsed.sidePanel.service);
  }
  if (parsed.aiWriting?.service) {
    parsed.aiWriting.service = replaceDeprecated(parsed.aiWriting.service);
  }
  if (parsed.userRules) {
    for (const rule of parsed.userRules) {
      if (rule.service) {
        rule.service = replaceDeprecated(rule.service);
      }
    }
  }
  return parsed;
}

/** Upgrade unknown stored data and validate it as the current configuration. */
export function migrateConfig(value: unknown): Config {
  let current: Record<string, unknown> = isRecord(value) ? { ...value } : {};
  let version =
    typeof current.version === "number" &&
    Number.isInteger(current.version) &&
    current.version >= 0
      ? current.version
      : 0;

  while (version < CONFIG_VERSION) {
    const migrate = migrationHooks.get(version);
    try {
      current = migrate ? migrate(current) : { ...current, version: version + 1 };
    } catch {
      current = { ...current, version: version + 1 };
    }
    version += 1;
    current.version = version;
  }

  const fast = configObjectSchema.safeParse(current);
  if (fast.success) {
    return ensureDefaultServices(fast.data);
  }

  const recovered: Record<string, unknown> = {};
  for (const [key, fieldSchema] of Object.entries(configObjectSchema.shape)) {
    if (!(key in current)) continue;
    const rawValue = current[key];
    const direct = (fieldSchema as z.ZodTypeAny).safeParse(rawValue);
    if (direct.success) {
      recovered[key] = direct.data;
      continue;
    }

    if (key === "services" && isRecord(rawValue)) {
      const services: Record<string, ServiceConfig> = {};
      for (const [svcId, svcRaw] of Object.entries(rawValue)) {
        const recoveredSvc = recoverServiceEntry(svcRaw);
        if (recoveredSvc) {
          services[svcId] = recoveredSvc;
        }
      }
      recovered.services = services;
      continue;
    }

    const nestedShape = RECOVERABLE_OBJECT_SHAPES[key];
    if (nestedShape && isRecord(rawValue)) {
      const partialObj = recoverObjectFields(nestedShape, rawValue);
      const reparsed = (fieldSchema as z.ZodTypeAny).safeParse(partialObj);
      if (reparsed.success) {
        recovered[key] = reparsed.data;
      }
      continue;
    }

    const itemSchema = RECOVERABLE_ARRAY_ITEMS[key];
    if (itemSchema && Array.isArray(rawValue)) {
      const validItems = rawValue
        .map((item) => itemSchema.safeParse(item))
        .filter((res) => res.success)
        .map((res) => res.data);
      const reparsed = (fieldSchema as z.ZodTypeAny).safeParse(validItems);
      if (reparsed.success) {
        recovered[key] = reparsed.data;
      }
    }
  }

  const parsed = configObjectSchema.parse(recovered);
  return ensureDefaultServices(parsed);
}

/** Read, migrate, default, and validate configuration from local storage. */
export async function loadConfig(): Promise<Config> {
  const stored = await browser.storage.local.get(CONFIG_STORAGE_KEY);
  return migrateConfig(stored[CONFIG_STORAGE_KEY]);
}

/** Merge and persist a validated top-level configuration patch. */
export async function saveConfig(patch: ConfigPatch): Promise<Config> {
  const current = await loadConfig();
  const next = configSchema.parse({
    ...current,
    ...patch,
    version: CONFIG_VERSION,
  });
  await browser.storage.local.set({ [CONFIG_STORAGE_KEY]: next });
  return next;
}

/** Reset stored configuration cleanly back to factory defaults. */
export async function resetConfig(): Promise<Config> {
  const fresh = structuredClone(configSchema.parse({}));
  await browser.storage.local.set({ [CONFIG_STORAGE_KEY]: fresh });
  return fresh;
}

/** Subscribe to validated configuration changes; returns an unsubscribe function. */
export function onConfigChange(
  callback: (config: Config, previousConfig?: Config) => void,
): () => void {
  const listener = (
    changes: Record<string, browser.Storage.StorageChange>,
    areaName: string,
  ): void => {
    const change = changes[CONFIG_STORAGE_KEY];
    if (areaName !== "local" || !change) return;

    try {
      const next = migrateConfig(change.newValue);
      const previous = change.oldValue
        ? migrateConfig(change.oldValue)
        : undefined;
      callback(next, previous);
    } catch (error) {
      console.error("[imt] Ignoring invalid config change", error);
    }
  };

  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}
