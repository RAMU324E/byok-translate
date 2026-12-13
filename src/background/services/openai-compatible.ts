import type {
  RateLimit,
  ReasoningEffort,
  TranslateRequest,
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
import {
  DEFAULT_PROMPTS,
  renderPromptTemplate,
} from "./prompts";
import {
  executeAiBatchTranslation,
  type AiBatchTranslateRequest,
  type AiBatchTranslateResult,
} from "./ai-batch";
import { buildYamlBatch, parseYamlBatch } from "./yaml-batch";
import { readSse } from "./stream";
import { assistantConversation, assistantInstruction } from "./assistant";

export { buildYamlBatch, parseYamlBatch };

export const DEFAULT_SYSTEM_PROMPT = DEFAULT_PROMPTS.default.system;
export const DEFAULT_USER_PROMPT = DEFAULT_PROMPTS.default.user;

const DEFAULT_REFUSAL_PATTERNS = [
  String.raw`抱歉[^\n]*(?:无法|不能)[^\n]*翻译`,
  String.raw`sorry[^\n]*(?:cannot|can't|unable to)[^\n]*translat`,
  String.raw`I (?:cannot|can't|am unable to) (?:assist|translate)`,
];

export interface OpenAICompatibleServiceOptions {
  id?: string;
  name?: string;
  apiKey?: string;
  baseUrl?: string;
  apiPath?: string;
  model?: string;
  prompt?: string;
  promptSystem?: string;
  promptUser?: string;
  temperature?: number;
  maxTokens?: number;
  headers?: Record<string, string>;
  extraHeaders?: Record<string, string>;
  ignoreResRegexs?: string[];
  timeoutMs?: number;
  stream?: boolean;
  reasoningEffort?: ReasoningEffort;
  maxBatchSize?: number;
  maxBatchChars?: number;
  rateLimit?: Partial<RateLimit>;
}

interface OpenAIUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: {
    cached_tokens?: number;
  };
  prompt_cache_hit_tokens?: number;
}

interface OpenAIResponse {
  choices?: Array<{
    message?: { content?: unknown };
    finish_reason?: string | null;
  }>;
  usage?: OpenAIUsage;
}

function finiteNonNegInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : undefined;
}

function mergeOpenAIUsage(target: OpenAIUsage, source?: OpenAIUsage): void {
  if (!source) return;
  const prompt = finiteNonNegInt(source.prompt_tokens);
  if (prompt !== undefined) {
    target.prompt_tokens = Math.max(target.prompt_tokens ?? 0, prompt);
  }
  const completion = finiteNonNegInt(source.completion_tokens);
  if (completion !== undefined) {
    target.completion_tokens = Math.max(
      target.completion_tokens ?? 0,
      completion,
    );
  }
  const cachedDetails = finiteNonNegInt(
    source.prompt_tokens_details?.cached_tokens,
  );
  if (cachedDetails !== undefined) {
    target.prompt_tokens_details = {
      cached_tokens: Math.max(
        target.prompt_tokens_details?.cached_tokens ?? 0,
        cachedDetails,
      ),
    };
  }
  const cacheHit = finiteNonNegInt(source.prompt_cache_hit_tokens);
  if (cacheHit !== undefined) {
    target.prompt_cache_hit_tokens = Math.max(
      target.prompt_cache_hit_tokens ?? 0,
      cacheHit,
    );
  }
}

function extractOpenAIUsage(raw?: OpenAIUsage): TranslationUsage | undefined {
  if (!raw) return undefined;
  const rawInput = finiteNonNegInt(raw.prompt_tokens);
  const outputTokens = finiteNonNegInt(raw.completion_tokens);
  const rawCached =
    finiteNonNegInt(raw.prompt_tokens_details?.cached_tokens) ??
    finiteNonNegInt(raw.prompt_cache_hit_tokens);
  if (
    rawInput === undefined &&
    outputTokens === undefined &&
    rawCached === undefined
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

function compileRegex(pattern: string): RegExp {
  const literal = pattern.match(/^\/(.*)\/([dgimsuvy]*)$/);
  try {
    return literal
      ? new RegExp(literal[1], literal[2])
      : new RegExp(pattern, "i");
  } catch (error) {
    throw new TranslateError(
      "invalid_config",
      `Invalid refusal regex: ${pattern}`,
      {
        retryable: false,
        cause: error,
      },
    );
  }
}

export function buildRefusalPatterns(
  customPatterns: readonly string[] = [],
): RegExp[] {
  return [...DEFAULT_REFUSAL_PATTERNS, ...customPatterns].map(compileRegex);
}

export function matchesRefusal(
  content: string,
  patterns: readonly RegExp[],
): boolean {
  return patterns.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(content);
  });
}

/** Fill the supported prompt variables for backward-compatible callers. */
export function renderSystemPrompt(
  template: string,
  request: TranslateRequest,
): string {
  return renderPromptTemplate(template, request, "");
}

function joinUrl(baseUrl: string, apiPath: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  const path = apiPath.replace(/^\/+/, "");
  if (path && base.endsWith(`/${path}`)) return base;
  return `${base}/${path}`;
}

/** True for OpenAI o-series (o1/o3/o4/o5) and GPT-5 family reasoning models. */
export function isOpenAiReasoningModel(model: string): boolean {
  return /^(?:openai\/)?(?:o[1345](?:[-.]|$)|gpt-5(?:[-.]|$))/i.test(
    model.trim(),
  );
}

function isOfficialOpenAiUrl(url: string): boolean {
  try {
    return new URL(url).hostname.toLowerCase() === "api.openai.com";
  } catch {
    return false;
  }
}

function mapOpenAiReasoningEffort(
  effort?: ReasoningEffort,
): Exclude<ReasoningEffort, "default" | "max"> | undefined {
  if (!effort || effort === "default") return undefined;
  return effort === "max" ? "high" : effort;
}

function shouldRetryOpenAiParam400(bodyText: string): boolean {
  if (!bodyText.trim()) return true;
  if (
    /context_length_exceeded|maximum context length|model_not_found|does not exist|insufficient_quota|content_policy_violation|content_filter/i.test(
      bodyText,
    )
  ) {
    return false;
  }
  return /reasoning|temperature|max_completion_tokens|max_tokens|unsupported|unknown|unrecognized|not supported|extra_forbidden|unexpected|param/i.test(
    bodyText,
  );
}

/** OpenAI-compatible chat-completions adapter. */
export class OpenAICompatibleService extends BaseService {
  private readonly apiKey?: string;
  private readonly baseUrl: string;
  private readonly apiPath: string;
  private readonly model: string;
  private readonly promptSystem?: string;
  private readonly promptUser?: string;
  private readonly temperature?: number;
  private readonly maxTokens?: number;
  private readonly headers: Record<string, string>;
  private readonly refusalPatterns: RegExp[];
  private readonly timeoutMs: number;
  private readonly stream: boolean;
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

  constructor(options: OpenAICompatibleServiceOptions = {}) {
    super({
      id: options.id ?? "openai-compatible",
      name: options.name ?? "OpenAI Compatible",
      maxBatchSize: options.maxBatchSize ?? 20,
      maxBatchChars: options.maxBatchChars ?? 12_000,
      rateLimit: {
        rps: options.rateLimit?.rps ?? 2,
        concurrency: options.rateLimit?.concurrency ?? 2,
      },
      placeholder: { open: "{", close: "}" },
    });
    this.apiKey = options.apiKey;
    this.baseUrl = options.baseUrl ?? "https://api.openai.com/v1";
    this.apiPath = options.apiPath ?? "/chat/completions";
    this.model = options.model ?? "gpt-4o-mini";
    this.promptSystem = options.promptSystem ?? options.prompt;
    this.promptUser = options.promptUser;
    this.temperature = options.temperature;
    this.maxTokens = options.maxTokens;
    this.headers = { ...options.headers, ...options.extraHeaders };
    this.refusalPatterns = buildRefusalPatterns(options.ignoreResRegexs);
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.stream = options.stream ?? false;
    this.reasoningEffort = options.reasoningEffort;
    this.onPartial = (request, emitCumulativeText, signal) =>
      this.runAssistant(request, signal, { onPartial: emitCumulativeText });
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

  private buildChatBody(
    messages: Array<{ role: string; content: string }>,
    useStream: boolean,
    url: string,
  ): Record<string, unknown> {
    const isReasoning = isOpenAiReasoningModel(this.model);
    const allowTemperature =
      this.temperature !== undefined &&
      (!isReasoning || this.temperature === 1);
    const mappedEffort = mapOpenAiReasoningEffort(this.reasoningEffort);
    const includeStreamUsage = useStream && isOfficialOpenAiUrl(url);
    return {
      model: this.model,
      messages,
      ...(useStream ? { stream: true } : {}),
      ...(includeStreamUsage
        ? { stream_options: { include_usage: true } }
        : {}),
      ...(allowTemperature ? { temperature: this.temperature } : {}),
      ...(this.maxTokens !== undefined
        ? isReasoning
          ? { max_completion_tokens: this.maxTokens }
          : { max_tokens: this.maxTokens }
        : {}),
      ...(mappedEffort ? { reasoning_effort: mappedEffort } : {}),
    };
  }

  private async postChatWithFallback(
    url: string,
    headers: Record<string, string>,
    body: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<Response> {
    let response = await fetchWithTimeout(
      url,
      { method: "POST", headers, body: JSON.stringify(body) },
      signal,
      this.timeoutMs,
      this.id,
    );
    if (
      !response.ok &&
      response.status === 400 &&
      ("reasoning_effort" in body ||
        "temperature" in body ||
        "max_completion_tokens" in body)
    ) {
      const errBody = await response.clone().text().catch(() => "");
      if (shouldRetryOpenAiParam400(errBody)) {
        const fallbackBody: Record<string, unknown> = { ...body };
        delete fallbackBody.reasoning_effort;
        delete fallbackBody.temperature;
        if (
          "max_completion_tokens" in fallbackBody &&
          (!isOfficialOpenAiUrl(url) || /max_completion_tokens/i.test(errBody))
        ) {
          fallbackBody.max_tokens = fallbackBody.max_completion_tokens;
          delete fallbackBody.max_completion_tokens;
        }
        response = await fetchWithTimeout(
          url,
          { method: "POST", headers, body: JSON.stringify(fallbackBody) },
          signal,
          this.timeoutMs,
          this.id,
        );
      }
    }
    if (!response.ok) throw await responseError(response, this.id);
    return response;
  }

  private async runAssistant(
    request: AssistantRequest,
    signal: AbortSignal,
    options?: TranslationStreamOptions,
  ): Promise<string> {
    this.assistantUsage.delete(request);
    const useStream = Boolean(options?.onPartial || this.stream);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
      ...this.headers,
    };
    const url = joinUrl(this.baseUrl, this.apiPath);
    const body = this.buildChatBody(
      [
        { role: "system", content: assistantInstruction(request) },
        ...assistantConversation(request),
      ],
      useStream,
      url,
    );
    const response = await this.postChatWithFallback(
      url,
      headers,
      body,
      signal,
    );

    let rawUsage: OpenAIUsage | undefined;
    let content: unknown;
    if (useStream) {
      const streamUsage: OpenAIUsage = {};
      content = await readSse(
        response,
        this.id,
        (event) => {
          try {
            const chunk = JSON.parse(event) as {
              error?: { message?: string };
              choices?: Array<{ delta?: { content?: unknown } }>;
              usage?: OpenAIUsage;
            };
            if (chunk.error) {
              throw new TranslateError(
                "network",
                chunk.error.message || "OpenAI stream returned an error.",
                { serviceId: this.id, retryable: false },
              );
            }
            if (chunk.usage) mergeOpenAIUsage(streamUsage, chunk.usage);
            const delta = chunk.choices?.[0]?.delta?.content;
            return typeof delta === "string" ? delta : undefined;
          } catch (error) {
            if (error instanceof TranslateError) throw error;
            throw new TranslateError(
              "parse",
              "OpenAI stream returned invalid JSON.",
              { serviceId: this.id, retryable: false, cause: error },
            );
          }
        },
        { ...options, signal, idleTimeoutMs: this.timeoutMs },
      );
      rawUsage = streamUsage;
    } else {
      const data = (await parseJsonResponse(
        response,
        this.id,
      )) as OpenAIResponse;
      rawUsage = data.usage;
      content = data.choices?.[0]?.message?.content;
    }
    const usage = extractOpenAIUsage(rawUsage);
    if (usage) this.assistantUsage.set(request, usage);
    if (typeof content !== "string") {
      throw new TranslateError(
        "parse",
        "OpenAI response is missing message content.",
        { serviceId: this.id, retryable: false },
      );
    }
    if (matchesRefusal(content, this.refusalPatterns)) {
      throw new TranslateError(
        "refused",
        "Assistant response matched a refusal pattern.",
        { serviceId: this.id, retryable: false },
      );
    }
    return content;
  }

  private async invokeTranslationChat(
    systemText: string,
    userText: string,
    signal: AbortSignal,
    options?: TranslationStreamOptions,
  ): Promise<{ content: string; usage?: TranslationUsage; truncated?: boolean }> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
      ...this.headers,
    };
    const url = joinUrl(this.baseUrl, this.apiPath);
    const body = this.buildChatBody(
      [
        { role: "system", content: systemText },
        { role: "user", content: userText },
      ],
      this.stream,
      url,
    );
    const response = await this.postChatWithFallback(
      url,
      headers,
      body,
      signal,
    );

    let data: OpenAIResponse = {};
    let content: unknown;
    let truncated = false;
    if (this.stream) {
      const streamUsage: OpenAIUsage = {};
      content = await readSse(
        response,
        this.id,
        (event) => {
          try {
            const chunk = JSON.parse(event) as {
              error?: { message?: string };
              choices?: Array<{
                delta?: { content?: unknown };
                finish_reason?: string | null;
              }>;
              usage?: OpenAIUsage;
            };
            if (chunk.error) {
              throw new TranslateError(
                "network",
                chunk.error.message || "OpenAI stream returned an error.",
                { serviceId: this.id, retryable: false },
              );
            }
            if (chunk.usage) mergeOpenAIUsage(streamUsage, chunk.usage);
            if (chunk.choices?.[0]?.finish_reason === "length") {
              truncated = true;
            }
            const delta = chunk.choices?.[0]?.delta?.content;
            return typeof delta === "string" ? delta : undefined;
          } catch (error) {
            if (error instanceof TranslateError) throw error;
            throw new TranslateError(
              "parse",
              "OpenAI stream returned invalid JSON.",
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
      data.usage = streamUsage;
    } else {
      data = (await parseJsonResponse(response, this.id)) as OpenAIResponse;
      content = data.choices?.[0]?.message?.content;
      truncated = data.choices?.[0]?.finish_reason === "length";
    }
    if (typeof content !== "string") {
      throw new TranslateError(
        "parse",
        "OpenAI response is missing message content.",
        {
          serviceId: this.id,
          retryable: false,
        },
      );
    }

    return {
      content,
      usage: extractOpenAIUsage(data.usage),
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
        this.invokeTranslationChat(
          systemText,
          userText,
          invokeSignal,
          invokeOptions,
        ),
    });
  }
}
