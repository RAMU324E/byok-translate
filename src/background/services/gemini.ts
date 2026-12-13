import type {
  JsonValue,
  LangCode,
  RateLimit,
  ReasoningEffort,
  TranslationUsage,
} from "../../shared/types";
import type { AssistantRequest } from "../../shared/k-assistant";
import {
  BaseService,
  type TranslationStreamOptions,
  TranslateError,
  fetchWithTimeout,
  parseJsonResponse,
  responseError,
} from "./base";
import { LANGUAGE_MAPS } from "./language-pairs";
import {
  buildRefusalPatterns,
  matchesRefusal,
} from "./openai-compatible";
import {
  executeAiBatchTranslation,
  type AiBatchTranslateRequest,
  type AiBatchTranslateResult,
} from "./ai-batch";
import { readSse } from "./stream";
import { supportsPair } from "./mt-utils";
import { assistantConversation, assistantInstruction } from "./assistant";

export interface GeminiServiceOptions {
  id?: string;
  name?: string;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  prompt?: string;
  promptSystem?: string;
  promptUser?: string;
  temperature?: number;
  maxTokens?: number;
  headers?: Record<string, string>;
  stream?: boolean;
  reasoningEffort?: ReasoningEffort;
  ignoreResRegexs?: string[];
  timeoutMs?: number;
  maxBatchSize?: number;
  maxBatchChars?: number;
  rateLimit?: Partial<RateLimit>;
}

interface GeminiUsageMetadata {
  promptTokenCount?: number;
  cachedContentTokenCount?: number;
  candidatesTokenCount?: number;
}

interface GeminiResponse {
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
  promptFeedback?: {
    blockReason?: string;
    blockReasonMessage?: string;
  };
  candidates?: Array<{
    content?: { parts?: Array<{ text?: unknown; thought?: unknown }> };
    finishReason?: string;
  }>;
  usageMetadata?: GeminiUsageMetadata;
}

function finiteNonNegInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : undefined;
}

function mergeGeminiUsage(
  target: GeminiUsageMetadata,
  source?: GeminiUsageMetadata,
): void {
  if (!source) return;
  const prompt = finiteNonNegInt(source.promptTokenCount);
  if (prompt !== undefined) {
    target.promptTokenCount = Math.max(target.promptTokenCount ?? 0, prompt);
  }
  const cached = finiteNonNegInt(source.cachedContentTokenCount);
  if (cached !== undefined) {
    target.cachedContentTokenCount = Math.max(
      target.cachedContentTokenCount ?? 0,
      cached,
    );
  }
  const candidates = finiteNonNegInt(source.candidatesTokenCount);
  if (candidates !== undefined) {
    target.candidatesTokenCount = Math.max(
      target.candidatesTokenCount ?? 0,
      candidates,
    );
  }
}

function extractGeminiUsage(
  meta?: GeminiUsageMetadata,
): TranslationUsage | undefined {
  if (!meta) return undefined;
  const rawInput = finiteNonNegInt(meta.promptTokenCount);
  const rawCached = finiteNonNegInt(meta.cachedContentTokenCount);
  const outputTokens = finiteNonNegInt(meta.candidatesTokenCount);
  if (
    rawInput === undefined &&
    rawCached === undefined &&
    outputTokens === undefined
  ) {
    return undefined;
  }
  const inputTokens = rawInput ?? rawCached;
  const cachedTokens =
    rawCached !== undefined && inputTokens !== undefined
      ? Math.min(rawCached, inputTokens)
      : undefined;
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(cachedTokens !== undefined ? { cachedTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
  };
}

const GEMINI_BLOCKED_FINISH_REASONS = new Set([
  "SAFETY",
  "RECITATION",
  "PROHIBITED_CONTENT",
  "BLOCKLIST",
  "SPII",
]);

function checkGeminiResponse(data: GeminiResponse, serviceId: string): void {
  if (data.error) {
    const code = data.error.code;
    const kind =
      code === 401 || code === 403
        ? "auth"
        : code === 429
          ? "rate_limit"
          : "network";
    const retryable =
      code === 429 || (typeof code === "number" && code >= 500);
    throw new TranslateError(
      kind,
      data.error.message || data.error.status || "Gemini returned an error.",
      {
        serviceId,
        retryable,
        details: data.error as unknown as JsonValue,
      },
    );
  }
  const blockReason = data.promptFeedback?.blockReason;
  if (blockReason && blockReason !== "BLOCK_REASON_UNSPECIFIED") {
    throw new TranslateError(
      "refused",
      `Gemini blocked the prompt (${blockReason}).`,
      { serviceId, retryable: false },
    );
  }
  const finishReason = data.candidates?.[0]?.finishReason;
  if (
    finishReason &&
    GEMINI_BLOCKED_FINISH_REASONS.has(finishReason.toUpperCase())
  ) {
    throw new TranslateError(
      "refused",
      `Gemini blocked the response (${finishReason}).`,
      { serviceId, retryable: false },
    );
  }
}

function responseText(data: GeminiResponse): string | undefined {
  const content = data.candidates?.[0]?.content?.parts
    ?.filter((part) => part.thought !== true)
    .map((part) => part.text)
    .filter((text): text is string => typeof text === "string")
    .join("");
  return content || undefined;
}

export function isGeminiThinkingModel(model: string): boolean {
  return /gemini-(?:2\.5|[34])|thinking/i.test(model);
}

export interface GeminiThinkingResolution {
  thinkingConfig:
    | { thinkingLevel: "MINIMAL" | "LOW" | "MEDIUM" | "HIGH" }
    | { thinkingBudget: number };
  reserveTokens: number;
}

export function resolveGeminiThinking(
  model: string,
  effort?: ReasoningEffort,
): GeminiThinkingResolution | undefined {
  if (!effort || effort === "default" || !isGeminiThinkingModel(model)) {
    return undefined;
  }
  if (/gemini-[34]/i.test(model)) {
    const isPro = /pro/i.test(model);
    switch (effort) {
      case "none":
      case "minimal":
        return isPro
          ? {
              thinkingConfig: { thinkingLevel: "LOW" },
              reserveTokens: 1_024,
            }
          : {
              thinkingConfig: { thinkingLevel: "MINIMAL" },
              reserveTokens: 0,
            };
      case "low":
        return {
          thinkingConfig: { thinkingLevel: "LOW" },
          reserveTokens: 1_024,
        };
      case "medium":
        return {
          thinkingConfig: { thinkingLevel: "MEDIUM" },
          reserveTokens: 4_096,
        };
      case "high":
      case "max":
        return {
          thinkingConfig: { thinkingLevel: "HIGH" },
          reserveTokens: 8_192,
        };
    }
  }

  let budget: number;
  switch (effort) {
    case "none":
      budget = /gemini-2\.5-pro/i.test(model) ? 128 : 0;
      break;
    case "minimal":
      budget = 256;
      break;
    case "low":
      budget = 1_024;
      break;
    case "medium":
      budget = 4_096;
      break;
    case "high":
    case "max":
      budget = 8_192;
      break;
  }
  return {
    thinkingConfig: { thinkingBudget: budget },
    reserveTokens: budget,
  };
}

function shouldRetryGeminiThinking400(bodyText: string): boolean {
  if (!bodyText.trim()) return true;
  if (
    /api[_ -]?key|permission|quota|token count exceeds|exceeds the maximum number of tokens/i.test(
      bodyText,
    )
  ) {
    return false;
  }
  return /thinking|budget|level|unknown name|unrecognized|not supported|invalid|bad param/i.test(
    bodyText,
  );
}

/** Gemini generateContent adapter with optional SSE streaming. */
export class GeminiService extends BaseService {
  private readonly apiKey?: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly promptSystem?: string;
  private readonly promptUser?: string;
  private readonly temperature?: number;
  private readonly maxTokens: number;
  private readonly headers: Record<string, string>;
  private readonly stream: boolean;
  private readonly refusalPatterns: RegExp[];
  private readonly timeoutMs: number;
  private readonly reasoningEffort?: ReasoningEffort;
  private readonly assistantUsage = new WeakMap<
    AssistantRequest,
    TranslationUsage
  >();
  readonly onPartial?: (
    request: AssistantRequest,
    emitCumulativeText: (text: string) => void,
    signal: AbortSignal,
  ) => Promise<string>;

  constructor(options: GeminiServiceOptions = {}) {
    super({
      id: options.id ?? "gemini",
      name: options.name ?? "Gemini",
      maxBatchSize: options.maxBatchSize ?? 20,
      maxBatchChars: options.maxBatchChars ?? 12_000,
      rateLimit: {
        rps: options.rateLimit?.rps ?? 2,
        concurrency: options.rateLimit?.concurrency ?? 2,
      },
      placeholder: { open: "{", close: "}" },
    });
    this.apiKey = options.apiKey;
    this.baseUrl =
      options.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta";
    this.model = options.model ?? "gemini-2.5-flash";
    this.promptSystem = options.promptSystem ?? options.prompt;
    this.promptUser = options.promptUser;
    this.temperature = options.temperature;
    this.maxTokens = options.maxTokens ?? 4_096;
    this.headers = options.headers ?? {};
    this.stream = options.stream ?? false;
    this.refusalPatterns = buildRefusalPatterns(options.ignoreResRegexs);
    this.timeoutMs = options.timeoutMs ?? 101_000;
    this.reasoningEffort = options.reasoningEffort;
    this.onPartial = (request, emitCumulativeText, signal) =>
      this.runAssistant(request, signal, { onPartial: emitCumulativeText });
  }

  override supportsPair(from: LangCode, to: LangCode): boolean {
    return supportsPair(from, to, LANGUAGE_MAPS.ai);
  }

  async completePrompt(
    request: AssistantRequest,
    signal: AbortSignal,
  ): Promise<string> {
    return this.runAssistant(request, signal);
  }

  consumeAssistantUsage(
    request: AssistantRequest,
  ): TranslationUsage | undefined {
    const usage = this.assistantUsage.get(request);
    if (usage) this.assistantUsage.delete(request);
    return usage;
  }

  private endpointUrl(method: string, query: string): string {
    const normalizedBase = this.baseUrl
      .replace(/\/+$/, "")
      .replace(/\/models$/i, "");
    return `${normalizedBase}/models/${encodeURIComponent(this.model)}:${method}${query}`;
  }

  private buildHeaders(): Record<string, string> {
    return {
      "Content-Type": "application/json",
      ...(this.apiKey ? { "x-goog-api-key": this.apiKey } : {}),
      ...this.headers,
    };
  }

  private resolvedTemperature(): number | undefined {
    if (this.temperature !== undefined) return this.temperature;
    // Gemini 3+ models warn against forcing temperature: 0.
    return /gemini-[34]/i.test(this.model) ? undefined : 0;
  }

  private async runAssistant(
    request: AssistantRequest,
    signal: AbortSignal,
    options?: TranslationStreamOptions,
  ): Promise<string> {
    this.assistantUsage.delete(request);
    const useStream = Boolean(options?.onPartial || this.stream);
    const method = useStream ? "streamGenerateContent" : "generateContent";
    const params = new URLSearchParams();
    if (useStream) params.set("alt", "sse");
    const query = params.size ? `?${params}` : "";
    const url = this.endpointUrl(method, query);
    const headers = this.buildHeaders();
    const resolvedThinking = resolveGeminiThinking(
      this.model,
      this.reasoningEffort,
    );
    const temperature = this.resolvedTemperature();
    const buildBody = (includeThinking: boolean): string => {
      const thinking = includeThinking ? resolvedThinking : undefined;
      const maxOutputTokens =
        thinking && thinking.reserveTokens > 0
          ? Math.max(this.maxTokens, thinking.reserveTokens + 2_048)
          : this.maxTokens;
      return JSON.stringify({
        system_instruction: {
          parts: [{ text: assistantInstruction(request) }],
        },
        contents: assistantConversation(request).map((message) => ({
          role: message.role === "assistant" ? "model" : "user",
          parts: [{ text: message.content }],
        })),
        generationConfig: {
          ...(temperature !== undefined ? { temperature } : {}),
          maxOutputTokens,
          ...(thinking !== undefined
            ? { thinkingConfig: thinking.thinkingConfig }
            : {}),
        },
      });
    };

    let response = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers,
        body: buildBody(true),
      },
      signal,
      this.timeoutMs,
      this.id,
    );
    if (response.status === 400 && resolvedThinking !== undefined) {
      const errBody = await response.clone().text().catch(() => "");
      if (shouldRetryGeminiThinking400(errBody)) {
        response = await fetchWithTimeout(
          url,
          {
            method: "POST",
            headers,
            body: buildBody(false),
          },
          signal,
          this.timeoutMs,
          this.id,
        );
      }
    }
    if (!response.ok) throw await responseError(response, this.id);

    let usageMeta: GeminiUsageMetadata | undefined;
    let finalContent: string | undefined;
    if (useStream) {
      const streamUsage: GeminiUsageMetadata = {};
      finalContent = await readSse(
        response,
        this.id,
        (event) => {
          try {
            const parsed = JSON.parse(event) as GeminiResponse;
            checkGeminiResponse(parsed, this.id);
            if (parsed.usageMetadata) {
              mergeGeminiUsage(streamUsage, parsed.usageMetadata);
            }
            return responseText(parsed);
          } catch (error) {
            if (error instanceof TranslateError) throw error;
            throw new TranslateError(
              "parse",
              "Gemini stream returned invalid JSON.",
              { serviceId: this.id, retryable: false, cause: error },
            );
          }
        },
        { ...options, signal, idleTimeoutMs: this.timeoutMs },
      );
      usageMeta = streamUsage;
    } else {
      const parsed = (await parseJsonResponse(
        response,
        this.id,
      )) as GeminiResponse;
      checkGeminiResponse(parsed, this.id);
      usageMeta = parsed.usageMetadata;
      finalContent = responseText(parsed);
    }
    const usage = extractGeminiUsage(usageMeta);
    if (usage) this.assistantUsage.set(request, usage);
    if (!finalContent) {
      throw new TranslateError(
        "parse",
        "Gemini response is missing text content.",
        { serviceId: this.id, retryable: false },
      );
    }
    if (matchesRefusal(finalContent, this.refusalPatterns)) {
      throw new TranslateError(
        "refused",
        "Assistant response matched a refusal pattern.",
        { serviceId: this.id, retryable: false },
      );
    }
    return finalContent;
  }

  private async invokeTranslationGenerate(
    systemText: string,
    userText: string,
    signal: AbortSignal,
    options?: TranslationStreamOptions,
  ): Promise<{ content: string; usage?: TranslationUsage; truncated?: boolean }> {
    const method = this.stream ? "streamGenerateContent" : "generateContent";
    const params = new URLSearchParams();
    if (this.stream) params.set("alt", "sse");
    const query = params.size ? `?${params}` : "";
    const url = this.endpointUrl(method, query);
    const headers = this.buildHeaders();
    const resolvedThinking = resolveGeminiThinking(
      this.model,
      this.reasoningEffort,
    );
    const temperature = this.resolvedTemperature();
    const buildTranslateBody = (includeThinking: boolean): string => {
      const thinking = includeThinking ? resolvedThinking : undefined;
      const maxOutputTokens =
        thinking && thinking.reserveTokens > 0
          ? Math.max(this.maxTokens, thinking.reserveTokens + 2_048)
          : this.maxTokens;
      return JSON.stringify({
        system_instruction: {
          parts: [{ text: systemText }],
        },
        contents: [
          {
            role: "user",
            parts: [{ text: userText }],
          },
        ],
        generationConfig: {
          ...(temperature !== undefined ? { temperature } : {}),
          maxOutputTokens,
          ...(thinking !== undefined
            ? { thinkingConfig: thinking.thinkingConfig }
            : {}),
        },
      });
    };

    let response = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers,
        body: buildTranslateBody(true),
      },
      signal,
      this.timeoutMs,
      this.id,
    );
    if (response.status === 400 && resolvedThinking !== undefined) {
      const errBody = await response.clone().text().catch(() => "");
      if (shouldRetryGeminiThinking400(errBody)) {
        response = await fetchWithTimeout(
          url,
          {
            method: "POST",
            headers,
            body: buildTranslateBody(false),
          },
          signal,
          this.timeoutMs,
          this.id,
        );
      }
    }
    if (!response.ok) throw await responseError(response, this.id);

    let data: GeminiResponse = {};
    let content: string | undefined;
    let truncated = false;
    if (this.stream) {
      const streamUsage: GeminiUsageMetadata = {};
      content = await readSse(
        response,
        this.id,
        (event) => {
          try {
            const parsed = JSON.parse(event) as GeminiResponse;
            checkGeminiResponse(parsed, this.id);
            if (parsed.usageMetadata) {
              mergeGeminiUsage(streamUsage, parsed.usageMetadata);
            }
            if (
              parsed.candidates?.[0]?.finishReason?.toUpperCase() ===
              "MAX_TOKENS"
            ) {
              truncated = true;
            }
            return responseText(parsed);
          } catch (error) {
            if (error instanceof TranslateError) throw error;
            throw new TranslateError(
              "parse",
              "Gemini stream returned invalid JSON.",
              {
                serviceId: this.id,
                retryable: false,
                cause: error,
              },
            );
          }
        },
        { ...options, signal, idleTimeoutMs: this.timeoutMs },
      );
      data.usageMetadata = streamUsage;
    } else {
      data = (await parseJsonResponse(response, this.id)) as GeminiResponse;
      checkGeminiResponse(data, this.id);
      truncated =
        data.candidates?.[0]?.finishReason?.toUpperCase() === "MAX_TOKENS";
      content = responseText(data);
    }
    if (!content) {
      throw new TranslateError(
        "parse",
        "Gemini response is missing text content.",
        {
          serviceId: this.id,
          retryable: false,
        },
      );
    }

    return {
      content,
      usage: extractGeminiUsage(data.usageMetadata),
      truncated,
    };
  }

  async translate(
    request: AiBatchTranslateRequest,
    signal: AbortSignal,
    options?: TranslationStreamOptions,
  ): Promise<AiBatchTranslateResult> {
    return executeAiBatchTranslation({
      serviceId: this.id,
      request,
      signal,
      options,
      refusalPatterns: this.refusalPatterns,
      matchesRefusal,
      customPromptSystem: this.promptSystem,
      customPromptUser: this.promptUser,
      invoke: (systemText, userText, invokeSignal, invokeOptions) =>
        this.invokeTranslationGenerate(
          systemText,
          userText,
          invokeSignal,
          invokeOptions,
        ),
    });
  }
}
