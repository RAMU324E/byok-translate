import type { AssistantRequest } from "../../shared/k-assistant";
import type {
  RateLimit,
  ReasoningEffort,
  TranslationUsage,
} from "../../shared/types";
import { assistantConversation, assistantInstruction } from "./assistant";
import {
  BaseService,
  TranslateError,
  fetchWithTimeout,
  parseJsonResponse,
  responseError,
  type TranslationStreamOptions,
} from "./base";
import {
  buildRefusalPatterns,
  isOpenAiReasoningModel,
  matchesRefusal,
} from "./openai-compatible";
import {
  executeAiBatchTranslation,
  type AiBatchTranslateRequest,
  type AiBatchTranslateResult,
} from "./ai-batch";
import { readSse } from "./stream";

export interface OpenAIResponsesServiceOptions {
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

interface ResponsesOutputPart {
  type?: string;
  text?: unknown;
}

interface ResponsesOutputItem {
  type?: string;
  content?: ResponsesOutputPart[];
}

interface ResponsesUsage {
  input_tokens?: number;
  output_tokens?: number;
  input_tokens_details?: {
    cached_tokens?: number;
  };
}

interface ResponsesApiPayload {
  status?: string;
  error?: { code?: string; message?: string } | null;
  incomplete_details?: { reason?: string } | null;
  output_text?: unknown;
  output?: ResponsesOutputItem[];
  usage?: ResponsesUsage;
}

function finiteNonNegInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : undefined;
}

function mergeResponsesUsage(
  target: ResponsesUsage,
  source?: ResponsesUsage,
): void {
  if (!source) return;
  const input = finiteNonNegInt(source.input_tokens);
  if (input !== undefined) {
    target.input_tokens = Math.max(target.input_tokens ?? 0, input);
  }
  const output = finiteNonNegInt(source.output_tokens);
  if (output !== undefined) {
    target.output_tokens = Math.max(target.output_tokens ?? 0, output);
  }
  const cached = finiteNonNegInt(source.input_tokens_details?.cached_tokens);
  if (cached !== undefined) {
    target.input_tokens_details = {
      cached_tokens: Math.max(
        target.input_tokens_details?.cached_tokens ?? 0,
        cached,
      ),
    };
  }
}

function extractResponsesUsage(
  raw?: ResponsesUsage,
): TranslationUsage | undefined {
  if (!raw) return undefined;
  const rawInput = finiteNonNegInt(raw.input_tokens);
  const rawOutput = finiteNonNegInt(raw.output_tokens);
  const rawCached = finiteNonNegInt(raw.input_tokens_details?.cached_tokens);
  if (
    rawInput === undefined &&
    rawOutput === undefined &&
    rawCached === undefined
  ) {
    return undefined;
  }
  const inputTokens = rawInput ?? rawCached ?? 0;
  const cachedTokens =
    rawCached !== undefined ? Math.min(rawCached, inputTokens) : undefined;
  return {
    inputTokens,
    outputTokens: rawOutput ?? 0,
    ...(cachedTokens !== undefined ? { cachedTokens } : {}),
  };
}

function mapResponsesReasoningEffort(
  effort?: ReasoningEffort,
): Exclude<ReasoningEffort, "default" | "none" | "max"> | undefined {
  if (!effort || effort === "default" || effort === "none") return undefined;
  return effort === "max" ? "high" : effort;
}

function shouldRetryResponsesParam400(bodyText: string): boolean {
  if (!bodyText.trim()) return true;
  if (
    /context_length_exceeded|maximum context length|model_not_found|does not exist|insufficient_quota|content_policy_violation|content_filter/i.test(
      bodyText,
    )
  ) {
    return false;
  }
  return /reasoning|temperature|effort|unsupported|unknown|unrecognized|not supported|extra_forbidden|unexpected|param/i.test(
    bodyText,
  );
}

function joinResponsesUrl(baseUrl: string, apiPath: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  if (/\/responses$/i.test(base)) return base;
  const path = apiPath.replace(/^\/+/, "");
  if (path && base.endsWith(`/${path}`)) return base;
  return `${base}/${path}`;
}

/** Extract assistant output text from an OpenAI Responses API JSON payload. */
export function extractResponsesOutputText(
  data: ResponsesApiPayload,
): string | undefined {
  if (typeof data.output_text === "string" && data.output_text.length > 0) {
    return data.output_text;
  }
  if (!Array.isArray(data.output)) return undefined;
  const chunks: string[] = [];
  for (const item of data.output) {
    if (!item || !Array.isArray(item.content)) continue;
    for (const part of item.content) {
      if (
        part &&
        (part.type === "output_text" || part.type === "text") &&
        typeof part.text === "string"
      ) {
        chunks.push(part.text);
      }
    }
  }
  return chunks.length ? chunks.join("") : undefined;
}

/** OpenAI Responses API (/v1/responses) adapter for reasoning & frontier models. */
export class OpenAIResponsesService extends BaseService {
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

  constructor(options: OpenAIResponsesServiceOptions = {}) {
    super({
      id: options.id ?? "openai-responses",
      name: options.name ?? "OpenAI Responses",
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
    this.apiPath = options.apiPath ?? "/responses";
    this.model = options.model ?? "gpt-5-mini";
    this.promptSystem = options.promptSystem ?? options.prompt;
    this.promptUser = options.promptUser;
    this.temperature = options.temperature;
    this.maxTokens = options.maxTokens;
    this.headers = { ...options.headers, ...options.extraHeaders };
    this.refusalPatterns = buildRefusalPatterns(options.ignoreResRegexs);
    this.timeoutMs = options.timeoutMs ?? 45_000;
    this.stream = options.stream ?? false;
    this.reasoningEffort = options.reasoningEffort;
    this.onPartial = (request, emitCumulativeText, signal) =>
      this.runAssistant(request, signal, { onPartial: emitCumulativeText });
  }

  private buildHeaders(): Record<string, string> {
    return {
      "Content-Type": "application/json",
      ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
      ...this.headers,
    };
  }

  private async postWithReasoningFallback(
    body: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<Response> {
    const url = joinResponsesUrl(this.baseUrl, this.apiPath);
    const headers = this.buildHeaders();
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
      ("reasoning" in body || "temperature" in body)
    ) {
      const errBody = await response.clone().text().catch(() => "");
      if (shouldRetryResponsesParam400(errBody)) {
        const fallback = { ...body };
        delete fallback.reasoning;
        delete fallback.temperature;
        response = await fetchWithTimeout(
          url,
          { method: "POST", headers, body: JSON.stringify(fallback) },
          signal,
          this.timeoutMs,
          this.id,
        );
      }
    }
    if (!response.ok) throw await responseError(response, this.id);
    return response;
  }

  private async readResponseText(
    response: Response,
    signal: AbortSignal,
    options?: TranslationStreamOptions,
    useStream = this.stream,
  ): Promise<{ content: string; data: ResponsesApiPayload; truncated?: boolean }> {
    if (useStream) {
      const streamUsage: ResponsesUsage = {};
      let truncated = false;
      let streamedChars = 0;
      const content = await readSse(
        response,
        this.id,
        (event) => {
          try {
            const chunk = JSON.parse(event) as {
              type?: string;
              delta?: unknown;
              message?: string;
              code?: string;
              error?: { code?: string; message?: string };
              usage?: ResponsesUsage;
              response?: {
                error?: { code?: string; message?: string };
                incomplete_details?: { reason?: string };
                usage?: ResponsesUsage;
              };
            };
            if (chunk.type === "response.refusal.delta") {
              throw new TranslateError(
                "refused",
                typeof chunk.delta === "string" && chunk.delta.trim()
                  ? chunk.delta
                  : "OpenAI Responses refused the request.",
                { serviceId: this.id, retryable: false },
              );
            }
            if (chunk.type === "response.failed") {
              const errMsg =
                chunk.response?.error?.message ||
                chunk.error?.message ||
                "OpenAI Responses request failed.";
              throw new TranslateError("network", errMsg, {
                serviceId: this.id,
                retryable: false,
              });
            }
            if (chunk.type === "error") {
              const errCode = chunk.error?.code ?? chunk.code ?? "";
              const errMsg =
                chunk.error?.message ||
                chunk.message ||
                "OpenAI Responses stream error.";
              const kind =
                errCode === "rate_limit_exceeded"
                  ? "rate_limit"
                  : errCode === "invalid_api_key"
                    ? "auth"
                    : "network";
              throw new TranslateError(kind, errMsg, {
                serviceId: this.id,
                retryable: kind === "rate_limit",
              });
            }
            if (chunk.type === "response.incomplete") {
              if (chunk.response?.usage) {
                mergeResponsesUsage(streamUsage, chunk.response.usage);
              } else if (chunk.usage) {
                mergeResponsesUsage(streamUsage, chunk.usage);
              }
              const reason =
                chunk.response?.incomplete_details?.reason ?? "unknown";
              if (reason === "content_filter") {
                throw new TranslateError(
                  "refused",
                  "OpenAI Responses output was blocked by content filter.",
                  { serviceId: this.id, retryable: false },
                );
              }
              if (reason === "max_output_tokens" && streamedChars > 0) {
                truncated = true;
                return undefined;
              }
              throw new TranslateError(
                "parse",
                `OpenAI Responses stream ended incomplete (${reason}).`,
                { serviceId: this.id, retryable: true },
              );
            }
            if (
              (chunk.type === "response.completed" ||
                chunk.type === "response.done") &&
              chunk.response?.usage
            ) {
              mergeResponsesUsage(streamUsage, chunk.response.usage);
            } else if (chunk.usage) {
              mergeResponsesUsage(streamUsage, chunk.usage);
            }
            if (
              chunk.type === "response.output_text.delta" &&
              typeof chunk.delta === "string"
            ) {
              streamedChars += chunk.delta.length;
              return chunk.delta;
            }
            return undefined;
          } catch (error) {
            if (error instanceof TranslateError) throw error;
            throw new TranslateError(
              "parse",
              "OpenAI Responses stream returned invalid JSON.",
              { serviceId: this.id, retryable: false, cause: error },
            );
          }
        },
        { ...options, signal, idleTimeoutMs: this.timeoutMs },
      );
      return { content, data: { usage: streamUsage }, truncated };
    }

    const data = (await parseJsonResponse(
      response,
      this.id,
    )) as ResponsesApiPayload;
    if (data.error || data.status === "failed") {
      throw new TranslateError(
        "network",
        data.error?.message || "OpenAI Responses request failed.",
        { serviceId: this.id, retryable: false },
      );
    }
    if (data.status === "incomplete") {
      const reason = data.incomplete_details?.reason ?? "unknown";
      if (reason === "content_filter") {
        throw new TranslateError(
          "refused",
          "OpenAI Responses output was blocked by content filter.",
          { serviceId: this.id, retryable: false },
        );
      }
      const partialContent = extractResponsesOutputText(data);
      if (reason === "max_output_tokens" && partialContent) {
        return { content: partialContent, data, truncated: true };
      }
      throw new TranslateError(
        "parse",
        `OpenAI Responses output was incomplete (${reason}).`,
        { serviceId: this.id, retryable: true },
      );
    }
    const content = extractResponsesOutputText(data);
    if (typeof content !== "string") {
      throw new TranslateError(
        "parse",
        "OpenAI Responses payload is missing output text.",
        { serviceId: this.id, retryable: false },
      );
    }
    return { content, data, truncated: false };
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

  private async runAssistant(
    request: AssistantRequest,
    signal: AbortSignal,
    options?: TranslationStreamOptions,
  ): Promise<string> {
    this.assistantUsage.delete(request);
    const useStream = Boolean(options?.onPartial || this.stream);
    const isReasoningModel = isOpenAiReasoningModel(this.model);
    const mappedEffort = mapResponsesReasoningEffort(this.reasoningEffort);
    const hasReasoning = Boolean(mappedEffort);
    const allowTemperature =
      this.temperature !== undefined && !isReasoningModel && !hasReasoning;
    const body: Record<string, unknown> = {
      model: this.model,
      instructions: assistantInstruction(request),
      input: assistantConversation(request).map((msg) => ({
        role: msg.role,
        content: msg.content,
      })),
      store: false,
      ...(useStream ? { stream: true } : {}),
      ...(hasReasoning ? { reasoning: { effort: mappedEffort } } : {}),
      ...(allowTemperature ? { temperature: this.temperature } : {}),
      ...(this.maxTokens !== undefined
        ? { max_output_tokens: this.maxTokens }
        : {}),
    };

    const response = await this.postWithReasoningFallback(body, signal);
    const { content, data } = await this.readResponseText(
      response,
      signal,
      options,
      useStream,
    );
    const usage = extractResponsesUsage(data.usage);
    if (usage) this.assistantUsage.set(request, usage);
    if (matchesRefusal(content, this.refusalPatterns)) {
      throw new TranslateError(
        "refused",
        "Assistant response matched a refusal pattern.",
        { serviceId: this.id, retryable: false },
      );
    }
    return content;
  }

  private async invokeTranslationResponses(
    systemText: string,
    userText: string,
    signal: AbortSignal,
    options?: TranslationStreamOptions,
  ): Promise<{ content: string; usage?: TranslationUsage; truncated?: boolean }> {
    const isReasoningModel = isOpenAiReasoningModel(this.model);
    const mappedEffort = mapResponsesReasoningEffort(this.reasoningEffort);
    const hasReasoning = Boolean(mappedEffort);
    const allowTemperature =
      this.temperature !== undefined && !isReasoningModel && !hasReasoning;
    const body: Record<string, unknown> = {
      model: this.model,
      instructions: systemText,
      input: userText,
      store: false,
      ...(this.stream ? { stream: true } : {}),
      ...(hasReasoning ? { reasoning: { effort: mappedEffort } } : {}),
      ...(allowTemperature ? { temperature: this.temperature } : {}),
      ...(this.maxTokens !== undefined
        ? { max_output_tokens: this.maxTokens }
        : {}),
    };

    const response = await this.postWithReasoningFallback(body, signal);
    const { content, data, truncated } = await this.readResponseText(
      response,
      signal,
      options,
    );
    return {
      content,
      usage: extractResponsesUsage(data.usage),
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
        this.invokeTranslationResponses(
          systemText,
          userText,
          invokeSignal,
          invokeOptions,
        ),
    });
  }
}
