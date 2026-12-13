import type {
  GlossaryEntry,
  LangCode,
  TranslateRequest,
  TranslationContext,
  TranslationUsage,
} from "../../shared/types";
import {
  TranslateError,
  type ServiceTranslateResult,
  type TranslationStreamOptions,
} from "./base";
import {
  DEFAULT_PROMPTS,
  renderPromptTemplate,
  requestPromptVariant,
} from "./prompts";
import { parseYamlBatchDetailed } from "./yaml-batch";

/** Detects any protocol marker tokens inside source texts that could collide with batch framing. */
export const MARKER_COLLISION_RE = /\[\[p\d+\]\]|\[\[terms\]\]|\[\[end\]\]/i;

export interface AiBatchTranslateContext extends TranslationContext {
  styleGuide?: string;
}

export interface AiBatchTranslateRequest extends TranslateRequest {
  context?: AiBatchTranslateContext;
  extractTerms?: boolean;
}

export interface AiBatchTranslateResult extends ServiceTranslateResult {
  newTerms?: GlossaryEntry[];
}

export interface LlmInvocationResult {
  content: string;
  usage?: TranslationUsage;
  truncated?: boolean;
}

export type LlmBatchInvoker = (
  systemText: string,
  userText: string,
  signal: AbortSignal,
  options?: TranslationStreamOptions,
) => Promise<LlmInvocationResult>;

export interface ParsedBatchPayload {
  format: "marker" | "json" | "yaml" | "none";
  items: Map<number, string>;
  duplicates: Set<number>;
  rawTerms: GlossaryEntry[];
  sawEndMarker: boolean;
}

export interface BatchItemValidationInput {
  index: number;
  source: string;
  translated?: string;
  duplicate?: boolean;
  truncated?: boolean;
  from?: LangCode;
  to?: LangCode;
  serviceId?: string;
}

export interface BatchItemValidationResult {
  ok: boolean;
  text: string;
  error?: TranslateError;
  reason?: "duplicate" | "missing" | "empty" | "ratio" | "truncated";
}

const OUTER_QUOTE_PAIRS: readonly (readonly [string, string])[] = [
  ['"', '"'],
  ["'", "'"],
  ["“", "”"],
  ["「", "」"],
  ["『", "』"],
  ["«", "»"],
];

const ANY_QUOTE_EDGE_RE = /^["'“‘「『«]|["'”’」』»]$/;
const CJK_SCRIPT_CHAR_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const ASCII_SHORT_TERM_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,3}$/;
const SINGLE_PLAIN_SYSTEM_RULE =
  "Return ONLY the translated text directly, with no markers, labels, outer quotes, or explanations.";
const MARKER_BATCH_SYSTEM_RULE =
  "Preserve every [[pN]] marker on its own line in exact order, translate each segment cleanly, and finish with [[end]]. Return ONLY the marked translations.";
const TERMS_EXTRACTION_RULE =
  'After [[end]], optionally add a [[terms]] section listing up to 8 key domain terms or proper nouns translated in this batch, one per line as "source => target".';

export function hasMarkerCollision(text: string): boolean {
  return MARKER_COLLISION_RE.test(text);
}

/** Partition a batch into marker-safe items and colliding items that must be isolated. */
export function partitionMarkerCollisions(texts: readonly string[]): {
  cleanIndexes: number[];
  collidingIndexes: number[];
} {
  const cleanIndexes: number[] = [];
  const collidingIndexes: number[] = [];
  for (let i = 0; i < texts.length; i += 1) {
    if (hasMarkerCollision(texts[i]!)) {
      collidingIndexes.push(i);
    } else {
      cleanIndexes.push(i);
    }
  }
  return { cleanIndexes, collidingIndexes };
}

/** Encode multiple segments using the line-isolated Marker protocol. */
export function buildMarkerBatch(texts: readonly string[]): string {
  const blocks = texts.map((text, index) => `[[p${index}]]\n${text}`);
  return `${blocks.join("\n")}\n[[end]]`;
}

/** Strip spurious outer quotation marks added by LLMs when the source was not quoted. */
export function stripSpuriousQuotes(source: string, translated: string): string {
  const trimmedOut = translated.trim();
  if (trimmedOut.length < 2) return trimmedOut;
  const trimmedSrc = source.trim();
  if (ANY_QUOTE_EDGE_RE.test(trimmedSrc)) return trimmedOut;

  for (const [open, close] of OUTER_QUOTE_PAIRS) {
    if (trimmedOut.startsWith(open) && trimmedOut.endsWith(close)) {
      const inner = trimmedOut.slice(open.length, trimmedOut.length - close.length);
      if (!inner.trim()) return trimmedOut;
      // Avoid stripping when the string actually contains two separate quoted spans, e.g. "A" and "B".
      if (open === close) {
        if (inner.includes(open)) return trimmedOut;
      } else {
        let depth = 0;
        let closedEarly = false;
        for (const ch of inner) {
          if (ch === open) depth += 1;
          else if (ch === close) {
            if (depth === 0) {
              closedEarly = true;
              break;
            }
            depth -= 1;
          }
        }
        if (closedEarly || depth !== 0) return trimmedOut;
      }
      return inner.trim();
    }
  }
  return trimmedOut;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Check whether a glossary term appears in a corpus, enforcing ASCII boundaries for short ASCII tokens. */
export function termAppearsInCorpus(term: string, corpus: string): boolean {
  const trimmed = term.trim();
  if (!trimmed || !corpus) return false;
  if (ASCII_SHORT_TERM_RE.test(trimmed)) {
    const pattern = new RegExp(
      `(?<![A-Za-z0-9])${escapeRegExp(trimmed)}(?![A-Za-z0-9])`,
      "i",
    );
    return pattern.test(corpus);
  }
  return corpus.toLowerCase().includes(trimmed.toLowerCase());
}

/**
 * Compute script-aware effective length so compact CJK scripts (Han/Kana/Hangul)
 * compare fairly against space-delimited Latin/other scripts.
 */
export function effectiveCharLength(text: string): number {
  let weight = 0;
  for (const ch of text.trim()) {
    weight += CJK_SCRIPT_CHAR_RE.test(ch) ? 2.5 : 1;
  }
  return weight;
}

/** Validate a single translated batch item against structural and hallucination gates. */
export function validateBatchItem(
  input: BatchItemValidationInput,
): BatchItemValidationResult {
  const { index, source, translated, duplicate, truncated, serviceId } = input;

  if (duplicate) {
    return {
      ok: false,
      text: "",
      reason: "duplicate",
      error: new TranslateError(
        "parse",
        `Translation response contained duplicate id ${index + 1}.`,
        { serviceId, retryable: false },
      ),
    };
  }

  if (translated === undefined) {
    return {
      ok: false,
      text: "",
      reason: "missing",
      error: new TranslateError(
        "parse",
        `Translation response is missing id ${index + 1}.`,
        { serviceId, retryable: false },
      ),
    };
  }

  if (truncated) {
    return {
      ok: false,
      text: "",
      reason: "truncated",
      error: new TranslateError(
        "parse",
        `Translation response was truncated at id ${index + 1}.`,
        { serviceId, retryable: false },
      ),
    };
  }

  const cleaned = stripSpuriousQuotes(source, translated);
  const rawInLen = source.trim().length;
  const rawOutLen = cleaned.trim().length;

  if (rawInLen > 0 && rawOutLen === 0) {
    return {
      ok: false,
      text: "",
      reason: "empty",
      error: new TranslateError(
        "parse",
        `Translation response returned empty text for id ${index + 1}.`,
        { serviceId, retryable: false },
      ),
    };
  }

  if (rawInLen > 0) {
    const inEff = effectiveCharLength(source);
    const outEff = effectiveCharLength(cleaned);
    const tooLong = outEff > Math.max(inEff * 4, 120);
    const tooShort = inEff >= 30 && outEff < inEff * 0.2;
    if (tooLong || tooShort) {
      return {
        ok: false,
        text: "",
        reason: "ratio",
        error: new TranslateError(
          "parse",
          `Translation output length ratio failed quality check for id ${index + 1}.`,
          { serviceId, retryable: false },
        ),
      };
    }
  }

  return { ok: true, text: cleaned };
}

function stripOuterFence(content: string): string {
  const trimmed = content.trim();
  const match = trimmed.match(/^```(?:[a-zA-Z0-9_-]+)?\s*\r?\n([\s\S]*?)\r?\n?```$/);
  return match ? match[1]! : trimmed;
}

function splitTermLine(line: string): [string, string] | undefined {
  let bestIdx = -1;
  let sepLen = 0;
  for (const sep of ["=>", "->", "→"]) {
    const idx = line.indexOf(sep);
    if (idx > 0 && (bestIdx < 0 || idx < bestIdx)) {
      bestIdx = idx;
      sepLen = sep.length;
    }
  }
  if (bestIdx <= 0) return undefined;
  return [line.slice(0, bestIdx), line.slice(bestIdx + sepLen)];
}

/** Parse optional `source => target` term lines from a [[terms]] section. */
export function parseTermsBlock(rawBlock: string): GlossaryEntry[] {
  const terms: GlossaryEntry[] = [];
  for (const rawLine of rawBlock.split(/\r?\n/)) {
    const line = rawLine.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim();
    if (!line || line.startsWith("#")) continue;
    if (/^\[\[(?:end|terms|p\d+)\]\]$/i.test(line)) break;
    const split = splitTermLine(line);
    if (!split) continue;
    const k = split[0].replace(/^["'`]+|["'`]+$/g, "").trim();
    const v = split[1].replace(/^["'`]+|["'`]+$/g, "").trim();
    if (!k || !v) continue;
    terms.push({ k, v });
  }
  return terms;
}

/**
 * Dual-side evidence verification for dynamically extracted glossary terms.
 * A term is accepted only if `source` appears in the batch inputs, `target` appears in the
 * translated outputs, `source.toLowerCase() !== target.toLowerCase()`, and it is not already
 * present in the static glossary.
 */
export function verifyExtractedTerms(
  candidates: readonly GlossaryEntry[],
  batchInputs: readonly string[],
  batchOutputs: readonly string[],
  staticGlossary: readonly GlossaryEntry[] = [],
  maxTerms = 16,
): GlossaryEntry[] {
  if (!candidates.length || !batchInputs.length || !batchOutputs.length) {
    return [];
  }
  const inputCorpus = batchInputs.join("\n");
  const outputCorpus = batchOutputs.join("\n");
  const seenKeys = new Set<string>(
    staticGlossary
      .map((entry) => entry.k.trim().toLowerCase())
      .filter((key) => key.length > 0),
  );

  const verified: GlossaryEntry[] = [];
  for (const candidate of candidates) {
    if (verified.length >= maxTerms) break;
    const k = candidate.k.trim();
    const v = candidate.v.trim();
    if (k.length < 2 || k.length > 80 || v.length < 1 || v.length > 80) {
      continue;
    }
    const lowerK = k.toLowerCase();
    const lowerV = v.toLowerCase();
    if (lowerK === lowerV) continue;
    if (seenKeys.has(lowerK)) continue;
    if (!termAppearsInCorpus(k, inputCorpus)) continue;
    if (!termAppearsInCorpus(v, outputCorpus)) continue;
    seenKeys.add(lowerK);
    verified.push({ k, v });
  }
  return verified;
}

/** Parse a Marker protocol response (`[[p0]]...[[end]]` plus optional `[[terms]]`). */
export function parseMarkerBatch(content: string): ParsedBatchPayload {
  const unwrapped = stripOuterFence(content);
  let bodyPart = unwrapped;
  let rawTerms: GlossaryEntry[] = [];

  const termsHeaderMatch = unwrapped.match(/^\s*\[\[terms\]\]\s*$/im);
  if (termsHeaderMatch && termsHeaderMatch.index !== undefined) {
    bodyPart = unwrapped.slice(0, termsHeaderMatch.index);
    const termsRaw = unwrapped.slice(
      termsHeaderMatch.index + termsHeaderMatch[0].length,
    );
    rawTerms = parseTermsBlock(termsRaw);
  }

  let sawEndMarker = false;
  const lines = bodyPart.split(/\r?\n/);
  const items = new Map<number, string>();
  const duplicates = new Set<number>();

  let currentId: number | undefined;
  let currentLines: string[] = [];

  const flush = (): void => {
    if (currentId === undefined) return;
    while (currentLines.length && currentLines[0] === "") {
      currentLines.shift();
    }
    while (currentLines.length && currentLines[currentLines.length - 1] === "") {
      currentLines.pop();
    }
    const text = currentLines.join("\n");
    if (items.has(currentId)) {
      duplicates.add(currentId);
    } else {
      items.set(currentId, text);
    }
    currentId = undefined;
    currentLines = [];
  };

  for (const line of lines) {
    if (/^\s*\[\[end\]\]\s*$/i.test(line)) {
      sawEndMarker = true;
      flush();
      break;
    }
    const markerMatch = line.match(/^\s*\[\[p(\d+)\]\]\s*(.*)$/i);
    if (markerMatch) {
      flush();
      currentId = Number(markerMatch[1]);
      const inlineText = markerMatch[2] ?? "";
      if (inlineText.length > 0) {
        currentLines.push(inlineText);
      }
      continue;
    }
    if (currentId !== undefined) {
      currentLines.push(line);
    }
  }
  flush();

  return {
    format: items.size > 0 || duplicates.size > 0 ? "marker" : "none",
    items,
    duplicates,
    rawTerms,
    sawEndMarker,
  };
}

/** Parse a JSON array or object fallback response into zero-based indices. */
export function parseJsonBatch(
  content: string,
  expectedCount: number,
): ParsedBatchPayload {
  const empty: ParsedBatchPayload = {
    format: "none",
    items: new Map(),
    duplicates: new Set(),
    rawTerms: [],
    sawEndMarker: true,
  };
  const trimmed = stripOuterFence(content).trim();
  if (!trimmed.startsWith("[") && !trimmed.startsWith("{")) {
    return empty;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return empty;
  }

  const items = new Map<number, string>();
  const duplicates = new Set<number>();
  let rawTerms: GlossaryEntry[] = [];

  const parseArray = (arr: unknown[]): boolean => {
    if (!arr.length) return false;
    if (arr.every((entry) => typeof entry === "string")) {
      arr.forEach((entry, index) => {
        items.set(index, entry as string);
      });
      return true;
    }

    const objects = arr.filter(
      (entry): entry is Record<string, unknown> =>
        typeof entry === "object" && entry !== null && !Array.isArray(entry),
    );
    if (!objects.length) return false;

    const rawIds: Array<{ id: number; text: string }> = [];
    for (const obj of objects) {
      const rawId = obj.id ?? obj.index;
      const rawText = obj.text ?? obj.translation ?? obj.value;
      if (typeof rawText !== "string") continue;
      const numericId =
        typeof rawId === "number"
          ? rawId
          : typeof rawId === "string" && /^p?\d+$/i.test(rawId.trim())
            ? Number(rawId.trim().replace(/^p/i, ""))
            : undefined;
      if (numericId === undefined || !Number.isInteger(numericId) || numericId < 0) {
        continue;
      }
      rawIds.push({ id: numericId, text: rawText });
    }
    if (!rawIds.length) return false;

    const hasZero = rawIds.some((entry) => entry.id === 0);
    const maxId = Math.max(...rawIds.map((entry) => entry.id));
    const oneBased = !hasZero && maxId === expectedCount;

    for (const entry of rawIds) {
      const idx = oneBased ? entry.id - 1 : entry.id;
      if (idx < 0) continue;
      if (items.has(idx)) {
        duplicates.add(idx);
      } else {
        items.set(idx, entry.text);
      }
    }
    return items.size > 0;
  };

  if (Array.isArray(parsed)) {
    if (!parseArray(parsed)) return empty;
    return { format: "json", items, duplicates, rawTerms, sawEndMarker: true };
  }

  if (typeof parsed === "object" && parsed !== null) {
    const record = parsed as Record<string, unknown>;
    if (Array.isArray(record.terms)) {
      rawTerms = record.terms
        .filter(
          (t): t is Record<string, unknown> =>
            typeof t === "object" && t !== null,
        )
        .map((t) => ({
          k: String(t.k ?? t.source ?? "").trim(),
          v: String(t.v ?? t.target ?? "").trim(),
        }))
        .filter((t) => t.k && t.v);
    }
    const listCandidate =
      record.translations ?? record.items ?? record.results ?? record.segments;
    if (Array.isArray(listCandidate) && parseArray(listCandidate)) {
      return { format: "json", items, duplicates, rawTerms, sawEndMarker: true };
    }

    const entries = Object.entries(record).filter(
      ([key, val]) => /^p?\d+$/i.test(key) && typeof val === "string",
    );
    if (entries.length) {
      const numericKeys = entries.map(([key]) =>
        Number(key.replace(/^p/i, "")),
      );
      const hasZero = numericKeys.includes(0);
      const maxKey = Math.max(...numericKeys);
      const oneBased = !hasZero && maxKey === expectedCount;
      for (const [key, val] of entries) {
        const numeric = Number(key.replace(/^p/i, ""));
        const idx = oneBased ? numeric - 1 : numeric;
        if (idx < 0) continue;
        if (items.has(idx)) duplicates.add(idx);
        else items.set(idx, val as string);
      }
      if (items.size > 0) {
        return { format: "json", items, duplicates, rawTerms, sawEndMarker: true };
      }
    }
  }

  return empty;
}

function normalizeMarkerPayload(
  marker: ParsedBatchPayload,
  expectedCount: number,
): ParsedBatchPayload {
  if (
    expectedCount <= 0 ||
    marker.items.has(0) ||
    marker.duplicates.has(0) ||
    !marker.items.has(expectedCount)
  ) {
    return marker;
  }

  const allKeys = [
    ...Array.from(marker.items.keys()),
    ...Array.from(marker.duplicates.values()),
  ];
  const strictlyOneBased = allKeys.every(
    (key) => key >= 1 && key <= expectedCount,
  );
  if (strictlyOneBased) {
    const shiftedItems = new Map<number, string>();
    const shiftedDuplicates = new Set<number>();
    for (const [id, text] of marker.items) {
      shiftedItems.set(id - 1, text);
    }
    for (const dupId of marker.duplicates) {
      shiftedDuplicates.add(dupId - 1);
    }
    return {
      ...marker,
      items: shiftedItems,
      duplicates: shiftedDuplicates,
    };
  }

  // Misaligned out-of-range keys when 0 is absent: reject batch so bisection recovers cleanly.
  return {
    ...marker,
    items: new Map(),
    duplicates: new Set(),
  };
}

/** Parse a multi-item batch response supporting Marker, JSON, and YAML fallbacks. */
export function parseAiBatchResponse(
  content: string,
  expectedCount: number,
): ParsedBatchPayload {
  const marker = parseMarkerBatch(content);
  if (marker.format === "marker") {
    return normalizeMarkerPayload(marker, expectedCount);
  }

  const json = parseJsonBatch(content, expectedCount);
  if (json.format === "json") {
    return json;
  }

  const yaml = parseYamlBatchDetailed(content);
  if (yaml.items.size > 0 || yaml.duplicates.size > 0) {
    const zeroBasedItems = new Map<number, string>();
    const zeroBasedDuplicates = new Set<number>();
    for (const [id, text] of yaml.items) {
      if (id >= 1) zeroBasedItems.set(id - 1, text);
    }
    for (const dupId of yaml.duplicates) {
      if (dupId >= 1) zeroBasedDuplicates.add(dupId - 1);
    }
    return {
      format: "yaml",
      items: zeroBasedItems,
      duplicates: zeroBasedDuplicates,
      rawTerms: marker.rawTerms,
      sawEndMarker: false,
    };
  }

  return marker;
}

/** Parse a single-item plain-text response, gracefully unwrapping Marker/YAML/JSON if returned. */
export function parseSinglePlainText(content: string, sourceText: string): string {
  const raw = sourceText.includes("```") ? content.trim() : stripOuterFence(content);

  if (!hasMarkerCollision(sourceText) && /\[\[p0\]\]/i.test(raw)) {
    const marker = parseMarkerBatch(raw);
    const text = marker.items.get(0);
    if (text !== undefined) {
      return stripSpuriousQuotes(sourceText, text);
    }
  }

  if (!/^\s*-\s*id\s*:/im.test(sourceText) && /^\s*-\s*id\s*:\s*["']?1["']?/im.test(raw)) {
    const yaml = parseYamlBatchDetailed(raw);
    const text = yaml.items.get(1);
    if (text !== undefined) {
      return stripSpuriousQuotes(sourceText, text);
    }
  }

  const trimmedSource = sourceText.trim();
  if (
    !trimmedSource.startsWith("[") &&
    !trimmedSource.startsWith("{") &&
    (raw.startsWith("[") || raw.startsWith("{"))
  ) {
    const json = parseJsonBatch(raw, 1);
    const text = json.items.get(0);
    if (text !== undefined) {
      return stripSpuriousQuotes(sourceText, text);
    }
  }

  return stripSpuriousQuotes(sourceText, raw);
}

function buildContextHeader(request: AiBatchTranslateRequest): string {
  const lines: string[] = [];
  const variant = requestPromptVariant(request);
  const titleLabel =
    variant === "subtitle"
      ? "Video title (untrusted context)"
      : "Page title (untrusted context)";
  const summaryLabel =
    variant === "subtitle"
      ? "Video summary (untrusted context)"
      : variant === "selection"
        ? "Context (untrusted context)"
        : "Page summary (untrusted context)";
  if (request.context?.title?.trim()) {
    lines.push(`${titleLabel}: ${request.context.title.trim()}`);
  }
  if (request.context?.summary?.trim()) {
    lines.push(`${summaryLabel}: ${request.context.summary.trim()}`);
  }
  return lines.join("\n");
}

function adaptDefaultSystemTemplate(
  baseTemplate: string,
  mode: "single" | "marker",
  extractTerms: boolean,
  extraStyleGuide?: string,
): string {
  const formatRule =
    mode === "single" ? SINGLE_PLAIN_SYSTEM_RULE : MARKER_BATCH_SYSTEM_RULE;
  let adapted = baseTemplate
    .replace(
      /- Return ONLY a YAML list with the exact input ids and item count\./,
      `- ${formatRule}`,
    )
    .replace(
      /Return ONLY a YAML list with matching ids and order\./,
      formatRule,
    )
    .replace(
      /Return ONLY a YAML list with the exact input ids and item count\./,
      formatRule,
    );

  if (mode === "marker" && extractTerms) {
    adapted = `${adapted}\n- ${TERMS_EXTRACTION_RULE}`;
  }
  if (extraStyleGuide?.trim()) {
    adapted = `${adapted}\nPage style guidance: ${extraStyleGuide.trim()}`;
  }
  return adapted;
}

/** Construct system and user prompts for either single-item plain-text or Marker batch mode. */
export function buildAiBatchPrompts(params: {
  request: AiBatchTranslateRequest;
  mode: "single" | "marker";
  extractTerms: boolean;
  customPromptSystem?: string;
  customPromptUser?: string;
}): { systemText: string; userText: string } {
  const { request, mode, extractTerms, customPromptSystem, customPromptUser } =
    params;
  const variant = requestPromptVariant(request);
  const defaults = DEFAULT_PROMPTS[variant];
  const payload =
    mode === "single" ? request.texts[0]! : buildMarkerBatch(request.texts);

  const systemTemplate = customPromptSystem
    ? customPromptSystem
    : adaptDefaultSystemTemplate(
        defaults.system,
        mode,
        extractTerms,
        request.context?.styleGuide,
      );

  let systemText = renderPromptTemplate(systemTemplate, request, payload);
  if (customPromptSystem && request.context?.styleGuide?.trim()) {
    systemText = `${systemText}\n\nPage style guidance: ${request.context.styleGuide.trim()}`;
  }
  if (customPromptSystem && mode === "marker" && extractTerms) {
    systemText = `${systemText}\n\n${TERMS_EXTRACTION_RULE}`;
  }

  let userText: string;
  if (customPromptUser) {
    userText = renderPromptTemplate(customPromptUser, request, payload);
  } else {
    const contextHeader = buildContextHeader(request);
    if (mode === "single") {
      userText = contextHeader
        ? `${contextHeader}\n\nTranslate ONLY the text below:\n${payload}`
        : payload;
    } else {
      const instruction =
        variant === "subtitle"
          ? "Translate this subtitle batch. Preserve every [[pN]] marker on its own line and finish with [[end]]."
          : "Translate these segments. Preserve every [[pN]] marker on its own line and finish with [[end]].";
      userText = contextHeader
        ? `${contextHeader}\n${instruction}\n${payload}`
        : `${instruction}\n${payload}`;
    }
  }

  return { systemText, userText };
}

function mergeTranslationUsage(
  a?: TranslationUsage,
  b?: TranslationUsage,
): TranslationUsage | undefined {
  if (!a && !b) return undefined;
  const aCached = (a as (TranslationUsage & { cachedTokens?: number }) | undefined)
    ?.cachedTokens;
  const bCached = (b as (TranslationUsage & { cachedTokens?: number }) | undefined)
    ?.cachedTokens;
  const inputTokens =
    a?.inputTokens !== undefined || b?.inputTokens !== undefined
      ? (a?.inputTokens ?? 0) + (b?.inputTokens ?? 0)
      : undefined;
  const outputTokens =
    a?.outputTokens !== undefined || b?.outputTokens !== undefined
      ? (a?.outputTokens ?? 0) + (b?.outputTokens ?? 0)
      : undefined;
  const cachedTokens =
    aCached !== undefined || bCached !== undefined
      ? (aCached ?? 0) + (bCached ?? 0)
      : undefined;
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(cachedTokens !== undefined ? { cachedTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
  };
}

/**
 * Shared AI batch translation pipeline used by all 4 LLM adapters:
 * - Single-item plain-text fast path (when length === 1 and no term extraction requested)
 * - Automatic marker collision isolation into single-item plain-text calls
 * - Line-isolated Marker batch framing with JSON/YAML fallback parsing
 * - Per-item quality validation (duplicate/empty/ratio/truncation/spurious quotes)
 * - Dual-side evidence verification for dynamically extracted [[terms]]
 */
export async function executeAiBatchTranslation(params: {
  serviceId: string;
  request: AiBatchTranslateRequest;
  signal: AbortSignal;
  options?: TranslationStreamOptions;
  refusalPatterns: readonly RegExp[];
  matchesRefusal: (content: string, patterns: readonly RegExp[]) => boolean;
  customPromptSystem?: string;
  customPromptUser?: string;
  invoke: LlmBatchInvoker;
}): Promise<AiBatchTranslateResult> {
  const {
    serviceId,
    request,
    signal,
    options,
    refusalPatterns,
    matchesRefusal,
    customPromptSystem,
    customPromptUser,
    invoke,
  } = params;

  if (!request.texts.length) return { texts: [] };

  const wantsTerms = Boolean(request.extractTerms);

  const runSinglePlain = async (
    text: string,
    streamOptions?: TranslationStreamOptions,
  ): Promise<{
    text: string;
    error?: TranslateError;
    usage?: TranslationUsage;
  }> => {
    const singleRequest: AiBatchTranslateRequest = {
      ...request,
      texts: [text],
      extractTerms: false,
    };
    const { systemText, userText } = buildAiBatchPrompts({
      request: singleRequest,
      mode: "single",
      extractTerms: false,
      customPromptSystem,
      customPromptUser,
    });
    const invoked = await invoke(systemText, userText, signal, streamOptions);
    if (matchesRefusal(invoked.content, refusalPatterns)) {
      throw new TranslateError(
        "refused",
        "Translation response matched a refusal pattern.",
        { serviceId, retryable: false },
      );
    }
    const parsed = parseSinglePlainText(invoked.content, text);
    const checked = validateBatchItem({
      index: 0,
      source: text,
      translated: parsed,
      truncated: invoked.truncated,
      from: request.from,
      to: request.to,
      serviceId,
    });
    return {
      text: checked.text,
      error: checked.error,
      usage: invoked.usage,
    };
  };

  // Single-item plain-text fast path (also used if single item collides with markers).
  if (
    request.texts.length === 1 &&
    (!wantsTerms || hasMarkerCollision(request.texts[0]!))
  ) {
    const single = await runSinglePlain(request.texts[0]!, options);
    return {
      texts: [single.text],
      ...(single.error ? { errors: [single.error] } : {}),
      ...(single.usage ? { usage: single.usage } : {}),
    };
  }

  // Isolate any items that contain literal marker syntax so they cannot break batch framing.
  const { cleanIndexes, collidingIndexes } = partitionMarkerCollisions(
    request.texts,
  );

  const texts = new Array<string>(request.texts.length).fill("");
  const errors = new Array<TranslateError | undefined>(request.texts.length).fill(
    undefined,
  );
  let totalUsage: TranslationUsage | undefined;
  let verifiedTerms: GlossaryEntry[] = [];

  if (cleanIndexes.length > 0) {
    const cleanTexts = cleanIndexes.map((idx) => request.texts[idx]!);
    if (cleanTexts.length === 1 && !wantsTerms) {
      const single = await runSinglePlain(
        cleanTexts[0]!,
        collidingIndexes.length === 0 ? options : undefined,
      );
      texts[cleanIndexes[0]!] = single.text;
      errors[cleanIndexes[0]!] = single.error;
      totalUsage = mergeTranslationUsage(totalUsage, single.usage);
    } else {
      const batchRequest: AiBatchTranslateRequest = {
        ...request,
        texts: cleanTexts,
      };
      const { systemText, userText } = buildAiBatchPrompts({
        request: batchRequest,
        mode: "marker",
        extractTerms: wantsTerms,
        customPromptSystem,
        customPromptUser,
      });
      const invoked = await invoke(
        systemText,
        userText,
        signal,
        collidingIndexes.length === 0 ? options : undefined,
      );
      totalUsage = mergeTranslationUsage(totalUsage, invoked.usage);

      if (matchesRefusal(invoked.content, refusalPatterns)) {
        throw new TranslateError(
          "refused",
          "Translation response matched a refusal pattern.",
          { serviceId, retryable: false },
        );
      }

      const parsed = parseAiBatchResponse(invoked.content, cleanTexts.length);
      const lastParsedIndex =
        parsed.items.size > 0
          ? Math.max(...Array.from(parsed.items.keys()))
          : -1;

      const validInputsForTerms: string[] = [];
      const validOutputsForTerms: string[] = [];

      for (let localIndex = 0; localIndex < cleanTexts.length; localIndex += 1) {
        const globalIndex = cleanIndexes[localIndex]!;
        const source = cleanTexts[localIndex]!;
        const isTruncatedTail =
          Boolean(invoked.truncated) &&
          !parsed.sawEndMarker &&
          localIndex === lastParsedIndex;
        const checked = validateBatchItem({
          index: globalIndex,
          source,
          translated: parsed.items.get(localIndex),
          duplicate: parsed.duplicates.has(localIndex),
          truncated: isTruncatedTail,
          from: request.from,
          to: request.to,
          serviceId,
        });
        texts[globalIndex] = checked.text;
        errors[globalIndex] = checked.error;
        if (checked.ok) {
          validInputsForTerms.push(source);
          validOutputsForTerms.push(checked.text);
        }
      }

      if (wantsTerms && parsed.rawTerms.length > 0 && validOutputsForTerms.length > 0) {
        verifiedTerms = verifyExtractedTerms(
          parsed.rawTerms,
          validInputsForTerms,
          validOutputsForTerms,
          request.glossary,
        );
      }
    }
  }

  for (const collidingIndex of collidingIndexes) {
    try {
      const single = await runSinglePlain(request.texts[collidingIndex]!);
      texts[collidingIndex] = single.text;
      errors[collidingIndex] = single.error;
      totalUsage = mergeTranslationUsage(totalUsage, single.usage);
    } catch (error) {
      if (signal.aborted) throw error;
      texts[collidingIndex] = "";
      errors[collidingIndex] =
        error instanceof TranslateError
          ? error
          : new TranslateError(
              "unknown",
              error instanceof Error ? error.message : String(error),
              { serviceId, retryable: false, cause: error },
            );
    }
  }

  return {
    texts,
    ...(errors.some(Boolean) ? { errors } : {}),
    ...(totalUsage ? { usage: totalUsage } : {}),
    ...(verifiedTerms.length ? { newTerms: verifiedTerms } : {}),
  };
}
