import {
  DEFAULT_MANGA_CONFIG,
  DEFAULT_SERVICES,
  migrateConfig,
  reasoningEffortSchema,
} from "../../shared/config";
import type { KConfig } from "../../shared/k-types";
import { normalizeLang } from "../../shared/lang";
import { DEFAULT_SUBTITLE_CONFIG } from "../../shared/subtitle-types";
import type {
  Config,
  GlossaryEntry,
  MangaConfig,
  ReasoningEffort,
  ServiceConfig,
  ServiceKind,
} from "../../shared/types";
import { t } from "./i18n";

export interface ImportedConfigResult {
  patch: Partial<Config>;
  /** Partial fields extracted for v1 lossless merge without clobbering untouched v2 defaults. */
  v1MangaPatch?: Partial<MangaConfig>;
  v1SubtitlePatch?: Partial<Config["subtitle"]>;
  sourceFormat: "v2" | "v1";
  summary: string;
}

const SENSITIVE_HEADER_NAMES = new Set<string>([
  "authorization",
  "x-authorization",
  "proxy-authorization",
  "x-api-key",
  "api-key",
  "x-goog-api-key",
  "cookie",
  "set-cookie",
  "token",
]);

const SENSITIVE_QUERY_KEYS = new Set<string>([
  "key",
  "api_key",
  "apikey",
  "token",
  "access_token",
]);

function isSensitiveHeaderName(name: string): boolean {
  return SENSITIVE_HEADER_NAMES.has(name.trim().toLowerCase());
}

function redactSensitiveHeaders(
  headers: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!headers) return undefined;
  const kept: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (!isSensitiveHeaderName(key)) {
      kept[key] = value;
    }
  }
  return Object.keys(kept).length > 0 ? kept : undefined;
}

function redactSensitiveUrlQuery(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || !trimmed.includes("?")) return rawUrl;
  try {
    const parsed = new URL(trimmed);
    let changed = false;
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
        changed = true;
      }
    }
    if (!changed) return rawUrl;
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

function mergeServicePreservingCredentials(
  existing: ServiceConfig | undefined,
  incoming: ServiceConfig,
): ServiceConfig {
  if (!existing) return incoming;
  const merged: ServiceConfig = { ...incoming };
  if (!merged.apiKey?.trim() && existing.apiKey?.trim()) {
    merged.apiKey = existing.apiKey;
  }
  if (!merged.secret?.trim() && existing.secret?.trim()) {
    merged.secret = existing.secret;
  }
  if (existing.headers) {
    const incomingHeaders = merged.headers ? { ...merged.headers } : {};
    const incomingLowerKeys = new Set(
      Object.entries(incomingHeaders)
        .filter(([, val]) => typeof val === "string" && val.trim().length > 0)
        .map(([key]) => key.trim().toLowerCase()),
    );
    let restoredHeader = false;
    for (const [key, value] of Object.entries(existing.headers)) {
      if (
        isSensitiveHeaderName(key) &&
        typeof value === "string" &&
        value.trim().length > 0 &&
        !incomingLowerKeys.has(key.trim().toLowerCase())
      ) {
        incomingHeaders[key] = value;
        restoredHeader = true;
      }
    }
    if (restoredHeader) {
      merged.headers = incomingHeaders;
    }
  }
  if (
    existing.baseUrl &&
    merged.baseUrl &&
    existing.baseUrl !== merged.baseUrl &&
    redactSensitiveUrlQuery(existing.baseUrl) === merged.baseUrl
  ) {
    merged.baseUrl = existing.baseUrl;
  }
  return merged;
}

const RECOGNIZED_V2_KEYS = new Set<string>([
  "targetLanguage",
  "sourceLanguage",
  "translationMode",
  "theme",
  "font",
  "service",
  "promptPreset",
  "services",
  "shortcuts",
  "alwaysTranslateSites",
  "neverTranslateSites",
  "alwaysTranslateLangs",
  "neverTranslateLangs",
  "glossaries",
  "userRules",
  "uiLanguage",
  "uiTheme",
  "input",
  "hover",
  "selection",
  "floatBall",
  "subtitle",
  "manga",
  "pdf",
  "sidePanel",
  "aiWriting",
  "translationModeUrlPattern",
  "translationModeLanguagePattern",
  "translationThemePatterns",
  "translateMainOnly",
  "translateWholePageControls",
  "translateToPageEndImmediately",
  "immediateTranslationConcurrency",
  "translationMask",
  "enableEditTranslation",
  "hoverTranslateDirectly",
  "videoSubtitlePreTranslation",
  "mainFrameMinTextCount",
  "contextWordLimit",
  "translationFontSize",
  "translationColor",
  "translationLineHeight",
  "globalCustomCss",
  "remoteRules",
  "searchEnhancement",
  "cache",
]);

const VALID_SERVICE_KINDS = new Set<string>([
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
]);

const OPENAI_PRESET_IDS = new Set([
  "deepseek",
  "qwen",
  "kimi",
  "zhipu",
  "siliconcloud",
  "groq",
  "openrouter",
  "grok",
  "ollama",
  "mistral",
  "doubao",
  "hunyuan",
  "lingyiwanwu",
  "stepfun",
  "qianfan",
  "minimax",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function stringList(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    const list = value
      .map((item) => nonEmptyString(item))
      .filter((item): item is string => Boolean(item));
    return list.length ? Array.from(new Set(list)) : undefined;
  }
  if (typeof value === "string") {
    const list = value
      .split(/[\r\n,]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    return list.length ? Array.from(new Set(list)) : undefined;
  }
  return undefined;
}

function parseReasoningEffort(value: unknown): ReasoningEffort | undefined {
  const parsed = reasoningEffortSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function splitApiUrl(rawUrl: string): { baseUrl?: string; apiPath?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return {};
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {};
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return {};

  const pathname = parsed.pathname.replace(/\/+$/, "");
  const suffixMatchers = [
    /\/chat\/completions$/i,
    /\/responses$/i,
    /\/messages$/i,
    /\/completions$/i,
  ];
  for (const matcher of suffixMatchers) {
    const match = pathname.match(matcher);
    if (match) {
      const apiPath = match[0];
      const prefix = pathname.slice(0, pathname.length - apiPath.length);
      return {
        baseUrl: `${parsed.origin}${prefix}`,
        apiPath,
      };
    }
  }

  const geminiModelMatch = pathname.match(/^(.*)\/models\/[^/]+(?::[a-z]+)?$/i);
  if (geminiModelMatch) {
    return {
      baseUrl: `${parsed.origin}${geminiModelMatch[1] ?? ""}`,
    };
  }

  return {
    baseUrl: `${parsed.origin}${pathname}`,
  };
}

function stripOAuthFields(
  services: Record<string, ServiceConfig>,
): Record<string, ServiceConfig> {
  return Object.fromEntries(
    Object.entries(services).map(([id, service]) => {
      const copy = { ...service } as Record<string, unknown>;
      delete copy.accessToken;
      delete copy.refreshToken;
      delete copy.idToken;
      delete copy.access_token;
      delete copy.refresh_token;
      delete copy.id_token;
      return [id, copy as unknown as ServiceConfig];
    }),
  );
}

function mapV1ServiceIdAndKind(
  rawId: string,
  rawConfig: Record<string, unknown>,
): { id: string; kind: ServiceKind } | undefined {
  const normalizedId = rawId.trim();
  if (!normalizedId) return undefined;
  const lower = normalizedId.toLowerCase();
  const explicitKind = nonEmptyString(
    rawConfig.kind ?? rawConfig.type ?? rawConfig.provider,
  )?.toLowerCase();

  if (explicitKind && VALID_SERVICE_KINDS.has(explicitKind)) {
    const targetId = lower === "openai" ? "openai-compatible" : normalizedId;
    return { id: targetId, kind: explicitKind as ServiceKind };
  }
  if (
    lower === "openai" ||
    lower === "openai-compatible" ||
    lower === "chatgpt"
  ) {
    return { id: "openai-compatible", kind: "openai-compatible" };
  }
  if (lower === "claude" || lower.includes("claude") || lower.includes("anthropic")) {
    return { id: lower === "claude" ? "claude" : normalizedId, kind: "claude" };
  }
  if (lower === "gemini" || lower.includes("gemini")) {
    return { id: lower === "gemini" ? "gemini" : normalizedId, kind: "gemini" };
  }
  if (OPENAI_PRESET_IDS.has(lower)) {
    return { id: lower, kind: "openai-compatible" };
  }
  if (
    lower.startsWith("custom-openai") ||
    lower.startsWith("openai-") ||
    /^custom\d*$/i.test(lower)
  ) {
    return { id: normalizedId, kind: "openai-compatible" };
  }
  if (lower === "custom-http" || explicitKind === "custom") {
    return { id: normalizedId, kind: "custom-http" };
  }
  if (VALID_SERVICE_KINDS.has(lower)) {
    return { id: lower, kind: lower as ServiceKind };
  }
  if (
    rawConfig.APIKEY !== undefined ||
    rawConfig.apiKey !== undefined ||
    rawConfig.apiUrl !== undefined ||
    rawConfig.baseUrl !== undefined ||
    rawConfig.model !== undefined
  ) {
    return { id: normalizedId, kind: "openai-compatible" };
  }
  return undefined;
}

function isV2Payload(obj: Record<string, unknown>): boolean {
  if (isRecord(obj.services)) {
    const entries = Object.values(obj.services);
    if (
      entries.some(
        (entry) => isRecord(entry) && typeof entry.kind === "string",
      )
    ) {
      return true;
    }
  }
  if (
    typeof obj.version === "number" &&
    !isV1Payload(obj) &&
    Object.keys(obj).some((key) => RECOGNIZED_V2_KEYS.has(key))
  ) {
    return true;
  }
  return false;
}

function isV1Payload(obj: Record<string, unknown>): boolean {
  if (isRecord(obj.terms) && Array.isArray(obj.terms.data)) {
    return true;
  }
  const v1Keys = [
    "translationServices",
    "userTranslationServices",
    "generalRule",
    "clientImageTranslationService",
    "translationTheme",
    "customMangaSites",
    "byokMangaCustomSites",
    "mangaCustomSites",
    "mangaConcurrency",
    "mangaTextDirection",
    "mangaFontFamily",
    "mangaFontScale",
    "mangaGlossary",
    "mangaPreloadScreens",
    "byokAsrApiUrl",
    "byokAsrApiKey",
    "byokAsrModel",
    "byokAsrLanguage",
    "asrApiUrl",
    "asrApiKey",
    "asrModel",
    "asrLanguage",
    "userConfig",
    "fullLocalUserConfig",
  ];
  return v1Keys.some((key) => key in obj);
}

function isStandaloneImmersiveTermsPayload(
  obj: Record<string, unknown>,
): boolean {
  return (
    Array.isArray(obj.data) &&
    obj.data.some(
      (group) => isRecord(group) && Array.isArray(group.glossaries),
    )
  );
}

function unwrapV1Root(obj: Record<string, unknown>): Record<string, unknown> {
  const fullLocal = isRecord(obj.fullLocalUserConfig)
    ? obj.fullLocalUserConfig
    : undefined;
  const userCfg = isRecord(obj.userConfig) ? obj.userConfig : undefined;
  if (!fullLocal && !userCfg) return obj;
  return {
    ...(fullLocal ?? {}),
    ...(userCfg ?? {}),
    ...obj,
  };
}

function stripBom(raw: string): string {
  return raw.replace(/^\uFEFF/, "");
}

function glossaryEntryKey(entry: Pick<GlossaryEntry, "k" | "domain">): string {
  return `${entry.k.trim().toLowerCase()}\0${(entry.domain ?? "").trim().toLowerCase()}`;
}

function dedupeGlossaryEntries(
  entries: readonly GlossaryEntry[],
): GlossaryEntry[] {
  const result: GlossaryEntry[] = [];
  const indexByKey = new Map<string, number>();
  for (const entry of entries) {
    const k = entry.k.trim();
    const v = entry.v.trim();
    if (!k || !v) continue;
    const domain = nonEmptyString(entry.domain);
    const normalized: GlossaryEntry = domain ? { k, v, domain } : { k, v };
    const key = glossaryEntryKey(normalized);
    const existingIdx = indexByKey.get(key);
    if (existingIdx !== undefined) {
      result[existingIdx] = normalized;
    } else {
      indexByKey.set(key, result.length);
      result.push(normalized);
    }
  }
  return result;
}

function extractConcreteHostname(pattern: string): string | undefined {
  let candidate = pattern.trim();
  if (!candidate) return undefined;
  const lower = candidate.toLowerCase();
  if (
    candidate === "*" ||
    lower === "<all_urls>" ||
    candidate === "*://*" ||
    candidate === "*://*/*"
  ) {
    return undefined;
  }
  // Skip regex literals or patterns with regex metacharacters
  if (
    (candidate.startsWith("/") && candidate.length > 1) ||
    /[\^$()[\]\\+]/.test(candidate)
  ) {
    return undefined;
  }

  if (candidate.startsWith("*://")) {
    candidate = `https://${candidate.slice(4)}`;
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    if (!/^https?:\/\//i.test(candidate)) return undefined;
  } else if (candidate.includes("://")) {
    return undefined;
  } else {
    candidate = `https://${candidate}`;
  }

  candidate = candidate.replace(/^(https?:\/\/)\*\./i, "$1");

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return undefined;
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || !host.includes(".") || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)) {
    return undefined;
  }
  return host;
}

function extractFallbackDomainFromMatches(
  matches: unknown,
): string | undefined {
  let items: string[];
  if (Array.isArray(matches)) {
    items = matches
      .map((item) => nonEmptyString(item))
      .filter((item): item is string => Boolean(item));
  } else {
    const single = nonEmptyString(matches);
    items = single ? [single] : [];
  }
  if (!items.length) return undefined;

  const hostnames = new Set<string>();
  for (const item of items) {
    const host = extractConcreteHostname(item);
    if (!host) return undefined;
    hostnames.add(host);
    if (hostnames.size > 1) return undefined;
  }
  return hostnames.size === 1 ? Array.from(hostnames)[0] : undefined;
}

function parseGlossaries(
  value: unknown,
  fallbackDomain?: string,
): GlossaryEntry[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const entries: GlossaryEntry[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const k = nonEmptyString(
      item.k ?? item.source ?? item.original ?? item.from ?? item.term,
    );
    const v = nonEmptyString(
      item.v ?? item.target ?? item.translation ?? item.to,
    );
    if (!k || !v) continue;
    const domain = nonEmptyString(item.domain) ?? fallbackDomain;
    entries.push(domain ? { k, v, domain } : { k, v });
  }
  return entries.length ? entries : undefined;
}

function parseImmersiveTermsData(data: unknown): GlossaryEntry[] {
  if (!Array.isArray(data)) return [];
  const groups = data.filter(
    (group): group is Record<string, unknown> =>
      isRecord(group) && Array.isArray(group.glossaries),
  );
  if (!groups.length) return [];
  const allInactive = groups.every((group) => group.active === false);

  const collected: GlossaryEntry[] = [];
  for (const group of groups) {
    if (!allInactive && group.active === false) continue;
    const fallbackDomain = extractFallbackDomainFromMatches(group.matches);
    const parsed = parseGlossaries(group.glossaries, fallbackDomain);
    if (parsed) {
      collected.push(...parsed);
    }
  }
  return collected;
}

function parseImmersiveTermsObject(value: unknown): GlossaryEntry[] {
  if (!isRecord(value) || !Array.isArray(value.data)) return [];
  return parseImmersiveTermsData(value.data);
}

const GLOSSARY_HEADER_PAIRS = new Set<string>([
  "k|v",
  "key|value",
  "source|target",
  "src|target",
  "src|dst",
  "original|translation",
  "from|to",
  "term|translation",
  "原文|译文",
  "原文|譯文",
  "原文|翻译",
  "原文|翻訳",
  "源语言|目标语言",
  "源語言|目標語言",
  "源文|译文",
]);

function hasUnquotedDelimiter(line: string, delimiter: string): boolean {
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && i + 1 < line.length && line[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && ch === delimiter) {
      return true;
    }
  }
  return false;
}

function parseDelimitedLine(line: string, delimiter: string): string[] {
  const fields: string[] = [];
  let i = 0;
  const len = line.length;

  while (i <= len) {
    let start = i;
    while (start < len && line[start] === " ") start += 1;

    if (start < len && line[start] === '"') {
      let value = "";
      i = start + 1;
      while (i < len) {
        const ch = line[i]!;
        if (ch === '"') {
          if (i + 1 < len && line[i + 1] === '"') {
            value += '"';
            i += 2;
          } else {
            i += 1;
            break;
          }
        } else {
          value += ch;
          i += 1;
        }
      }
      while (i < len && line[i] !== delimiter) {
        i += 1;
      }
      fields.push(value.trim());
    } else {
      let end = i;
      while (end < len && line[end] !== delimiter) {
        end += 1;
      }
      fields.push(line.slice(i, end).trim());
      i = end;
    }

    if (i < len && line[i] === delimiter) {
      i += 1;
      if (i === len) {
        fields.push("");
        break;
      }
    } else {
      break;
    }
  }

  return fields;
}

function parseGlossaryText(raw: string): GlossaryEntry[] {
  const lines = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const entries: GlossaryEntry[] = [];
  let sawDataRow = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    let cols: string[];
    if (hasUnquotedDelimiter(rawLine, "\t")) {
      cols = parseDelimitedLine(rawLine, "\t");
    } else if (hasUnquotedDelimiter(rawLine, ",")) {
      cols = parseDelimitedLine(rawLine, ",");
    } else {
      const eqIndex = trimmed.indexOf("=");
      if (eqIndex <= 0) continue;
      cols = [
        trimmed.slice(0, eqIndex).trim(),
        trimmed.slice(eqIndex + 1).trim(),
      ];
    }

    const k = nonEmptyString(cols[0]);
    const v = nonEmptyString(cols[1]);
    if (!k || !v) continue;

    if (!sawDataRow) {
      sawDataRow = true;
      if (GLOSSARY_HEADER_PAIRS.has(`${k.toLowerCase()}|${v.toLowerCase()}`)) {
        continue;
      }
    }

    const domain = nonEmptyString(cols[2]);
    entries.push(domain ? { k, v, domain } : { k, v });
  }

  return entries;
}

/**
 * Parse glossary entries from Immersive Translate JSON exports (`terms.data`,
 * standalone `data`), flat/wrapped JSON arrays, or CSV / TSV / `k=v` text files.
 */
export function parseGlossaryFile(raw: string): GlossaryEntry[] {
  const cleaned = stripBom(raw).trim();
  if (!cleaned) return [];

  let parsedJson: unknown;
  let isJson = false;
  try {
    parsedJson = JSON.parse(cleaned);
    isJson = true;
  } catch {
    isJson = false;
  }

  if (isJson) {
    if (Array.isArray(parsedJson)) {
      return dedupeGlossaryEntries(parseGlossaries(parsedJson) ?? []);
    }
    if (!isRecord(parsedJson)) return [];

    const root = unwrapV1Root(parsedJson);
    const collected: GlossaryEntry[] = [];
    if (isRecord(root.terms) && Array.isArray(root.terms.data)) {
      collected.push(...parseImmersiveTermsObject(root.terms));
    }
    if (Array.isArray(root.data)) {
      collected.push(...parseImmersiveTermsData(root.data));
    }
    const flat = parseGlossaries(root.glossaries ?? root.customTerms);
    if (flat) {
      collected.push(...flat);
    }
    return dedupeGlossaryEntries(collected);
  }

  return dedupeGlossaryEntries(parseGlossaryText(cleaned));
}

/**
 * Append non-duplicate glossary entries to `existing` while preserving order.
 */
export function mergeGlossaryEntries(
  existing: readonly GlossaryEntry[],
  incoming: readonly GlossaryEntry[],
): { merged: GlossaryEntry[]; addedCount: number } {
  const seen = new Set(existing.map((entry) => glossaryEntryKey(entry)));
  const additions: GlossaryEntry[] = [];

  for (const entry of incoming) {
    const k = entry.k.trim();
    const v = entry.v.trim();
    if (!k || !v) continue;
    const domain = nonEmptyString(entry.domain);
    const normalized: GlossaryEntry = domain ? { k, v, domain } : { k, v };
    const key = glossaryEntryKey(normalized);
    if (seen.has(key)) continue;
    seen.add(key);
    additions.push(normalized);
  }

  return {
    merged: [...existing, ...additions],
    addedCount: additions.length,
  };
}

export function serializeConfig(
  config: Config | KConfig,
  redactApiKeys: boolean,
): string {
  const services = Object.fromEntries(
    Object.entries(config.services).map(([id, service]) => {
      const copy = { ...service } as Record<string, unknown>;
      delete copy.accessToken;
      delete copy.refreshToken;
      delete copy.idToken;
      delete copy.access_token;
      delete copy.refresh_token;
      delete copy.id_token;
      if (redactApiKeys) {
        delete copy.apiKey;
        delete copy.secret;
        if (isRecord(copy.headers)) {
          const filtered = redactSensitiveHeaders(
            copy.headers as Record<string, string>,
          );
          if (filtered) {
            copy.headers = filtered;
          } else {
            delete copy.headers;
          }
        }
        if (typeof copy.baseUrl === "string") {
          copy.baseUrl = redactSensitiveUrlQuery(copy.baseUrl);
        }
      }
      return [id, copy];
    }),
  );
  const subtitle =
    redactApiKeys && config.subtitle
      ? {
          ...config.subtitle,
          asrApiKey: "",
          ...(typeof config.subtitle.asrApiUrl === "string"
            ? { asrApiUrl: redactSensitiveUrlQuery(config.subtitle.asrApiUrl) }
            : {}),
        }
      : config.subtitle;
  return JSON.stringify({ ...config, services, subtitle }, null, 2);
}

/**
 * Merge a parsed v1 or v2 import into the user's current config while preserving
 * existing saved API keys, secrets, auth headers, and query-param credentials
 * whenever the imported backup has them redacted/empty.
 */
export function mergeImportedConfig(
  current: Config,
  imported: ImportedConfigResult,
): Partial<Config> {
  const { version: _version, ...patch } = imported.patch as Partial<KConfig>;
  void _version;

  if (imported.sourceFormat === "v1") {
    const mergedServices = patch.services
      ? {
          ...current.services,
          ...Object.fromEntries(
            Object.entries(patch.services).map(([id, svc]) => [
              id,
              mergeServicePreservingCredentials(current.services[id], svc),
            ]),
          ),
        }
      : current.services;
    const mergedSubtitle = imported.v1SubtitlePatch
      ? {
          ...current.subtitle,
          ...imported.v1SubtitlePatch,
          asrApiKey:
            imported.v1SubtitlePatch.asrApiKey?.trim()
              ? imported.v1SubtitlePatch.asrApiKey
              : current.subtitle.asrApiKey,
        }
      : current.subtitle;
    return {
      ...patch,
      ...(patch.glossaries
        ? {
            glossaries: mergeGlossaryEntries(
              current.glossaries,
              patch.glossaries,
            ).merged,
          }
        : {}),
      services: mergedServices,
      manga: imported.v1MangaPatch
        ? { ...current.manga, ...imported.v1MangaPatch }
        : current.manga,
      subtitle: mergedSubtitle,
    };
  }

  const mergedServices = patch.services
    ? Object.fromEntries(
        Object.entries(patch.services).map(([id, svc]) => [
          id,
          mergeServicePreservingCredentials(current.services[id], svc),
        ]),
      )
    : undefined;

  let mergedSubtitle = patch.subtitle;
  if (mergedSubtitle && current.subtitle) {
    const preserveAsrKey =
      !mergedSubtitle.asrApiKey?.trim() &&
      Boolean(current.subtitle.asrApiKey?.trim());
    const preserveAsrUrl =
      Boolean(current.subtitle.asrApiUrl) &&
      Boolean(mergedSubtitle.asrApiUrl) &&
      current.subtitle.asrApiUrl !== mergedSubtitle.asrApiUrl &&
      redactSensitiveUrlQuery(current.subtitle.asrApiUrl) ===
        mergedSubtitle.asrApiUrl;
    if (preserveAsrKey || preserveAsrUrl) {
      mergedSubtitle = {
        ...mergedSubtitle,
        ...(preserveAsrKey ? { asrApiKey: current.subtitle.asrApiKey } : {}),
        ...(preserveAsrUrl ? { asrApiUrl: current.subtitle.asrApiUrl } : {}),
      };
    }
  }

  return {
    ...patch,
    ...(mergedServices ? { services: mergedServices } : {}),
    ...(mergedSubtitle ? { subtitle: mergedSubtitle } : {}),
  };
}

/**
 * Parse either a v2 exported config or a legacy v1 / BYOK config JSON string
 * into a safe partial v2 config patch with a human-readable, secret-free summary.
 */
export function parseImportedConfig(raw: string): ImportedConfigResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripBom(raw));
  } catch {
    throw new Error(t("configTransfer.invalidJson"));
  }
  if (!isRecord(parsed)) {
    throw new Error(t("configTransfer.mustBeObject"));
  }

  if (isStandaloneImmersiveTermsPayload(parsed) && !isV1Payload(parsed)) {
    const glossaries = dedupeGlossaryEntries(
      parseImmersiveTermsData(parsed.data),
    );
    if (!glossaries.length) {
      throw new Error(t("configTransfer.unrecognizedFormat"));
    }
    return {
      patch: { glossaries },
      sourceFormat: "v1",
      summary: t("configTransfer.v1TermsOnlySummary", {
        count: glossaries.length,
      }),
    };
  }

  if (isV2Payload(parsed)) {
    const migrated = migrateConfig(parsed);
    const { version: _version, ...rest } = migrated;
    const patch: Partial<Config> = {
      ...rest,
      services: stripOAuthFields(migrated.services),
    };
    const enabledCount = Object.values(migrated.services).filter(
      (svc) => svc.enabled,
    ).length;
    const sections = [
      t("configTransfer.enabledServices", { count: enabledCount }),
    ];
    if (migrated.manga?.customSites) {
      sections.push(t("configTransfer.sectionMangaSites"));
    }
    if (migrated.subtitle?.asrApiKey || migrated.subtitle?.asrApiUrl) {
      sections.push(t("configTransfer.sectionAsr"));
    }
    return {
      patch,
      sourceFormat: "v2",
      summary: t("configTransfer.v2SummaryWithSections", {
        sections: sections.join(t("configTransfer.listSeparator")),
      }),
    };
  }

  if (!isV1Payload(parsed)) {
    const hasRecognizedKey = Object.keys(parsed).some((key) =>
      RECOGNIZED_V2_KEYS.has(key),
    );
    if (!hasRecognizedKey) {
      throw new Error(t("configTransfer.unrecognizedFormat"));
    }
    // Attempt v2 schema validation for minimal partial v2 objects (e.g. targetLanguage / theme)
    const migrated = migrateConfig(parsed);
    const { version: _version, ...rest } = migrated;
    return {
      patch: {
        ...rest,
        services: stripOAuthFields(migrated.services),
      },
      sourceFormat: "v2",
      summary: t("configTransfer.v2Summary"),
    };
  }

  const root = unwrapV1Root(parsed);
  const patch: Partial<Config> = {};
  const summaryParts: string[] = [];
  const serviceSummaryLabels = new Set<string>();

  // 1. Services from translationServices / userTranslationServices
  const importedServices: Record<string, ServiceConfig> = {};
  let importedAnyService = false;
  const rawServiceBuckets: Array<Record<string, unknown>> = [];
  if (isRecord(root.translationServices)) {
    rawServiceBuckets.push(root.translationServices);
  }
  if (isRecord(root.userTranslationServices)) {
    rawServiceBuckets.push(root.userTranslationServices);
  }

  for (const bucket of rawServiceBuckets) {
    for (const [rawId, rawEntry] of Object.entries(bucket)) {
      if (!isRecord(rawEntry)) continue;
      const mapped = mapV1ServiceIdAndKind(rawId, rawEntry);
      if (!mapped) continue;

      const apiKey = nonEmptyString(
        rawEntry.APIKEY ?? rawEntry.apiKey ?? rawEntry.key,
      );
      const rawUrl = nonEmptyString(
        rawEntry.apiUrl ?? rawEntry.baseUrl ?? rawEntry.url,
      );
      const splitUrl = rawUrl ? splitApiUrl(rawUrl) : {};
      const explicitPath = nonEmptyString(rawEntry.apiPath);
      const model = nonEmptyString(rawEntry.model);
      const name = nonEmptyString(
        rawEntry.name ?? rawEntry.label ?? rawEntry.displayName,
      );
      const promptSystem = nonEmptyString(
        rawEntry.promptSystem ?? rawEntry.systemPrompt ?? rawEntry.prompt,
      );
      const promptUser = nonEmptyString(
        rawEntry.promptUser ?? rawEntry.userPrompt,
      );
      const temperature = finiteNumber(rawEntry.temperature);
      const maxTokensRaw = finiteNumber(rawEntry.maxTokens);
      const maxTokens =
        maxTokensRaw !== undefined && maxTokensRaw > 0
          ? Math.round(maxTokensRaw)
          : undefined;
      const reasoningEffort = parseReasoningEffort(rawEntry.reasoningEffort);
      const hasCredentialsOrEndpoint = Boolean(
        apiKey || splitUrl.baseUrl || model || promptSystem,
      );
      if (!hasCredentialsOrEndpoint && rawEntry.enabled !== true) continue;

      const existing = importedServices[mapped.id] ?? DEFAULT_SERVICES[mapped.id];
      const nextService: ServiceConfig = {
        ...(existing ?? {}),
        kind: mapped.kind,
        enabled:
          typeof rawEntry.enabled === "boolean"
            ? rawEntry.enabled
            : hasCredentialsOrEndpoint,
      };
      if (name) nextService.name = name;
      if (apiKey) nextService.apiKey = apiKey;
      if (splitUrl.baseUrl) nextService.baseUrl = splitUrl.baseUrl;
      if (explicitPath ?? splitUrl.apiPath) {
        nextService.apiPath = explicitPath ?? splitUrl.apiPath;
      }
      if (model) nextService.model = model;
      if (promptSystem) {
        nextService.prompt = promptSystem;
        nextService.promptSystem = promptSystem;
      }
      if (promptUser) nextService.promptUser = promptUser;
      if (temperature !== undefined) nextService.temperature = temperature;
      if (maxTokens !== undefined) nextService.maxTokens = maxTokens;
      if (reasoningEffort) nextService.reasoningEffort = reasoningEffort;

      importedServices[mapped.id] = nextService;
      importedAnyService = true;

      if (mapped.id === "deepseek") {
        serviceSummaryLabels.add(t("configTransfer.serviceDeepSeek"));
      } else if (mapped.kind === "claude") {
        serviceSummaryLabels.add(t("configTransfer.serviceClaude"));
      } else if (mapped.kind === "gemini") {
        serviceSummaryLabels.add(t("configTransfer.serviceGemini"));
      } else if (mapped.kind === "openai-compatible") {
        serviceSummaryLabels.add(t("configTransfer.serviceOpenAICompat"));
      } else {
        serviceSummaryLabels.add(t("configTransfer.serviceGeneric"));
      }
    }
  }

  if (importedAnyService) {
    patch.services = importedServices;
    summaryParts.push(...serviceSummaryLabels);
  }

  const rawActiveService = nonEmptyString(
    root.translationService ??
      (isRecord(root.userTranslationServices)
        ? root.userTranslationServices.translationService
        : undefined),
  );
  if (rawActiveService) {
    const normalizedService =
      rawActiveService.toLowerCase() === "openai"
        ? "openai-compatible"
        : rawActiveService;
    if (
      importedServices[normalizedService] ||
      DEFAULT_SERVICES[normalizedService]
    ) {
      patch.service = normalizedService;
    }
  }

  // 2. General translation preferences
  const preferenceImported: string[] = [];
  const rawTargetLang = nonEmptyString(root.targetLanguage);
  if (rawTargetLang) {
    const normalized = normalizeLang(rawTargetLang);
    if (normalized !== "auto") {
      patch.targetLanguage = normalized;
      preferenceImported.push("targetLanguage");
    }
  }
  const rawSourceLang = nonEmptyString(root.sourceLanguage);
  if (rawSourceLang) {
    patch.sourceLanguage = normalizeLang(rawSourceLang);
  }
  const rawMode = nonEmptyString(root.translationMode)?.toLowerCase();
  if (rawMode === "dual") {
    patch.translationMode = "dual";
    preferenceImported.push("translationMode");
  } else if (rawMode === "translation" || rawMode === "only") {
    patch.translationMode = "translation";
    preferenceImported.push("translationMode");
  }
  const rawTheme = nonEmptyString(root.translationTheme ?? root.theme);
  if (rawTheme) {
    patch.theme = rawTheme;
    preferenceImported.push("theme");
  }
  if (
    root.uiTheme === "system" ||
    root.uiTheme === "light" ||
    root.uiTheme === "dark"
  ) {
    patch.uiTheme = root.uiTheme;
  }
  if (preferenceImported.length) {
    summaryParts.push(t("configTransfer.sectionPreferences"));
  }

  // 3. Manga settings
  const generalRule = isRecord(root.generalRule) ? root.generalRule : {};
  const imageRuleBase = isRecord(generalRule.imageRule)
    ? generalRule.imageRule
    : {};
  const imageRuleAdd = isRecord(generalRule["imageRule.add"])
    ? generalRule["imageRule.add"]
    : {};
  const mangaRaw = isRecord(root.manga) ? root.manga : {};
  const mangaSources = [imageRuleBase, imageRuleAdd, mangaRaw, root];

  const pickManga = (...keys: string[]): unknown => {
    for (let i = mangaSources.length - 1; i >= 0; i -= 1) {
      const source = mangaSources[i]!;
      for (const key of keys) {
        if (source[key] !== undefined && source[key] !== null) {
          return source[key];
        }
      }
    }
    return undefined;
  };

  const mangaPatch: Partial<MangaConfig> = {};
  const rawVisionService = nonEmptyString(
    pickManga("clientImageTranslationService", "visionService") ??
      (isRecord(root.userTranslationServices)
        ? root.userTranslationServices.clientImageTranslationService
        : undefined),
  );
  if (rawVisionService) {
    mangaPatch.visionService =
      rawVisionService.toLowerCase() === "openai"
        ? "openai-compatible"
        : rawVisionService;
  }

  const rawCustomSites = pickManga(
    "customMangaSites",
    "byokMangaCustomSites",
    "mangaCustomSites",
    "customSites",
  );
  if (Array.isArray(rawCustomSites)) {
    const joined = rawCustomSites
      .map((s) => nonEmptyString(s))
      .filter((s): s is string => Boolean(s))
      .join("\n");
    if (joined) mangaPatch.customSites = joined;
  } else {
    const str = nonEmptyString(rawCustomSites);
    if (str) mangaPatch.customSites = str;
  }

  const rawConcurrency = finiteNumber(
    pickManga("mangaConcurrency", "concurrency"),
  );
  if (rawConcurrency !== undefined) {
    mangaPatch.concurrency = Math.min(20, Math.max(1, Math.round(rawConcurrency)));
  }

  const rawDirection = nonEmptyString(
    pickManga("mangaTextDirection", "mangaDirection", "direction"),
  )?.toLowerCase();
  if (
    rawDirection === "vertical" ||
    rawDirection === "horizontal" ||
    rawDirection === "auto"
  ) {
    mangaPatch.direction = rawDirection;
  }

  const rawFontFamily = nonEmptyString(
    pickManga("mangaFontFamily", "fontFamily"),
  )?.toLowerCase();
  if (
    rawFontFamily === "default" ||
    rawFontFamily === "rounded" ||
    rawFontFamily === "serif" ||
    rawFontFamily === "yahei" ||
    rawFontFamily === "custom"
  ) {
    mangaPatch.fontFamily = rawFontFamily;
  }

  const rawCustomFont = nonEmptyString(
    pickManga("mangaCustomFont", "customFont"),
  );
  if (rawCustomFont) mangaPatch.customFont = rawCustomFont;

  const rawFontScale = finiteNumber(pickManga("mangaFontScale", "fontScale"));
  if (rawFontScale !== undefined) {
    mangaPatch.fontScale = Math.min(1.35, Math.max(0.75, rawFontScale));
  }

  const rawMangaGlossary = pickManga("mangaGlossary", "glossary");
  if (Array.isArray(rawMangaGlossary)) {
    const joined = rawMangaGlossary
      .map((s) => nonEmptyString(s))
      .filter((s): s is string => Boolean(s))
      .join("\n");
    if (joined) mangaPatch.glossary = joined;
  } else {
    const str = nonEmptyString(rawMangaGlossary);
    if (str) mangaPatch.glossary = str;
  }

  const rawPreloadScreens = pickManga("mangaPreloadScreens", "preloadScreens");
  if (typeof rawPreloadScreens === "number" && Number.isFinite(rawPreloadScreens)) {
    mangaPatch.preloadScreens = String(rawPreloadScreens);
  } else {
    const str = nonEmptyString(rawPreloadScreens);
    if (str) mangaPatch.preloadScreens = str;
  }

  let v1MangaPatch: Partial<MangaConfig> | undefined;
  if (Object.keys(mangaPatch).length > 0) {
    v1MangaPatch = mangaPatch;
    patch.manga = {
      ...DEFAULT_MANGA_CONFIG,
      ...mangaPatch,
    };
    if (mangaPatch.customSites) {
      summaryParts.push(t("configTransfer.sectionMangaSites"));
    }
    if (
      Object.keys(mangaPatch).some((key) => key !== "customSites")
    ) {
      summaryParts.push(t("configTransfer.sectionMangaSettings"));
    }
  }

  // 4. Video ASR settings
  const subtitleRuleBase = isRecord(generalRule.subtitleRule)
    ? generalRule.subtitleRule
    : {};
  const subtitleRuleAdd = isRecord(generalRule["subtitleRule.add"])
    ? generalRule["subtitleRule.add"]
    : {};
  const subtitleRaw = isRecord(root.subtitle) ? root.subtitle : {};
  const subtitleSources = [subtitleRuleBase, subtitleRuleAdd, subtitleRaw, root];

  const pickAsr = (...keys: string[]): string | undefined => {
    for (let i = subtitleSources.length - 1; i >= 0; i -= 1) {
      const source = subtitleSources[i]!;
      for (const key of keys) {
        const val = nonEmptyString(source[key]);
        if (val) return val;
      }
    }
    return undefined;
  };

  const pickAsrBool = (...keys: string[]): boolean | undefined => {
    for (let i = subtitleSources.length - 1; i >= 0; i -= 1) {
      const source = subtitleSources[i]!;
      for (const key of keys) {
        if (typeof source[key] === "boolean") return source[key] as boolean;
      }
    }
    return undefined;
  };

  const asrEnabledExplicit = pickAsrBool("byokAsrEnabled", "asrEnabled");
  const asrApiUrl = pickAsr("byokAsrApiUrl", "asrApiUrl");
  const asrApiKey = pickAsr("byokAsrApiKey", "asrApiKey");
  const asrModel = pickAsr("byokAsrModel", "asrModel");
  const asrLanguage = pickAsr("byokAsrLanguage", "asrLanguage");

  let v1SubtitlePatch: Partial<Config["subtitle"]> | undefined;
  if (
    asrEnabledExplicit !== undefined ||
    asrApiUrl ||
    asrApiKey ||
    asrModel ||
    asrLanguage
  ) {
    v1SubtitlePatch = {
      ...(asrEnabledExplicit !== undefined
        ? { asrEnabled: asrEnabledExplicit }
        : asrApiUrl || asrApiKey
          ? { asrEnabled: true }
          : {}),
      ...(asrApiUrl ? { asrApiUrl } : {}),
      ...(asrApiKey ? { asrApiKey } : {}),
      ...(asrModel ? { asrModel } : {}),
      ...(asrLanguage ? { asrLanguage } : {}),
    };
    patch.subtitle = {
      ...DEFAULT_SUBTITLE_CONFIG,
      ...v1SubtitlePatch,
    };
    summaryParts.push(t("configTransfer.sectionAsr"));
  }

  // 5. Always / Never translate sites & glossaries
  const urlPattern = isRecord(generalRule.translationUrlPattern)
    ? generalRule.translationUrlPattern
    : {};
  const alwaysSites = stringList(
    root.alwaysTranslateSites ?? urlPattern.matches,
  );
  const neverSites = stringList(
    root.neverTranslateSites ?? urlPattern.excludeMatches,
  );
  if (alwaysSites) patch.alwaysTranslateSites = alwaysSites;
  if (neverSites) patch.neverTranslateSites = neverSites;
  if (alwaysSites || neverSites) {
    summaryParts.push(t("configTransfer.sectionSiteRules"));
  }

  const glossariesFromTerms = parseImmersiveTermsObject(root.terms);
  const glossariesFromFlat =
    parseGlossaries(root.glossaries ?? root.customTerms) ?? [];
  const glossaries = dedupeGlossaryEntries([
    ...glossariesFromTerms,
    ...glossariesFromFlat,
  ]);
  if (glossaries.length) {
    patch.glossaries = glossaries;
    summaryParts.push(t("configTransfer.sectionGlossary"));
  }

  // Validate merged result through migrateConfig so downstream saveConfig never fails
  migrateConfig({
    ...patch,
    services: {
      ...DEFAULT_SERVICES,
      ...(patch.services ?? {}),
    },
  });

  const uniqueSummary = Array.from(new Set(summaryParts));
  const summary = uniqueSummary.length
    ? t("configTransfer.v1SummaryWithSections", {
        sections: uniqueSummary.join(t("configTransfer.listSeparator")),
      })
    : t("configTransfer.v1Summary");

  return {
    patch,
    ...(v1MangaPatch ? { v1MangaPatch } : {}),
    ...(v1SubtitlePatch ? { v1SubtitlePatch } : {}),
    sourceFormat: "v1",
    summary,
  };
}
