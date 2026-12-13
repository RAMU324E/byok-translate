import type {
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
import { assistantConversation, assistantInstruction } from "./assistant";

export interface ClaudeServiceOptions {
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
  ignoreResRegexs?: string[];
  timeoutMs?: number;
  stream?: boolean;
  reasoningEffort?: ReasoningEffort;
  maxBatchSize?: number;
  maxBatchChars?: number;
  rateLimit?: Partial<RateLimit>;
}

interface ClaudeUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

interface ClaudeResponse {
  content?: Array<{ type?: string; text?: unknown }>;
  stop_reason?: string | null;
  usage?: ClaudeUsage;
}

function finiteNonNegInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : undefined;
}

function mergeClaudeUsage(target: ClaudeUsage, source?: ClaudeUsage): void {
  if (!source) return;
  const input = finiteNonNegInt(source.input_tokens);
  if (input !== undefined) {
    target.input_tokens = Math.max(target.input_tokens ?? 0, input);
  }
  const output = finiteNonNegInt(source.output_tokens);
  if (output !== undefined) {
    target.output_tokens = Math.max(target.output_tokens ?? 0, output);
  }
  const cacheCreation = finiteNonNegInt(source.cache_creation_input_tokens);
  if (cacheCreation !== undefined) {
    target.cache_creation_input_tokens = Math.max(
      target.cache_creation_input_tokens ?? 0,
      cacheCreation,
    );
  }
  const cacheRead = finiteNonNegInt(source.cache_read_input_tokens);
  if (cacheRead !== undefined) {
    target.cache_read_input_tokens = Math.max(
      target.cache_read_input_tokens ?? 0,
      cacheRead,
    );
  }
}

function extractClaudeUsage(raw?: ClaudeUsage): TranslationUsage | undefined {
  if (!raw) return undefined;
  const baseInput = finiteNonNegInt(raw.input_tokens);
  const cacheCreation = finiteNonNegInt(raw.cache_creation_input_tokens);
  const cacheRead = finiteNonNegInt(raw.cache_read_input_tokens);
  const outputTokens = finiteNonNegInt(raw.output_tokens);

  const hasInputTokens =
    baseInput !== undefined ||
    cacheCreation !== undefined ||
    cacheRead !== undefined;
  if (!hasInputTokens && outputTokens === undefined) return undefined;

  const inputTokens = hasInputTokens
    ? (baseInput ?? 0) + (cacheCreation ?? 0) + (cacheRead ?? 0)
    : undefined;
  const cachedTokens =
    cacheRead !== undefined && inputTokens !== undefined
      ? Math.min(cacheRead, inputTokens)
      : undefined;

  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(cachedTokens !== undefined ? { cachedTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
  };
}

export function resolveClaudeThinkingBudget(
  effort?: ReasoningEffort,
): number | undefined {
  if (!effort || effort === "default" || effort === "none") return undefined;
  switch (effort) {
    case "minimal":
    case "low":
      return 1_024;
    case "medium":
      return 2_048;
    case "high":
      return 4_096;
    case "max":
      return 8_192;
  }
}

function claudeMaxTokensCap(model: string): number | undefined {
  if (/claude-3[-.]5/i.test(model)) return 8_192;
  if (/claude-3-(?:opus|sonnet|haiku)/i.test(model)) return 4_096;
  return undefined;
}

function shouldRetryClaude400(bodyText: string): boolean {
  if (!bodyText.trim()) return true;
  if (
    /prompt is too long|credit balance|authentication|invalid_api_key|model.*not found/i.test(
      bodyText,
    )
  ) {
    return false;
  }
  return /cache_control|thinking|budget|max_tokens|unsupported|not supported|invalid|unknown|extra_forbidden|unexpected/i.test(
    bodyText,
  );
}

function parseClaudeSseChunk(
  event: string,
  serviceId: string,
  usageAcc?: ClaudeUsage,
  metaAcc?: { truncated: boolean },
): string | undefined {
  try {
    const chunk = JSON.parse(event) as {
      type?: string;
      delta?: { type?: string; text?: unknown; stop_reason?: string | null };
      error?: { type?: string; message?: string };
      message?: { usage?: ClaudeUsage };
      usage?: ClaudeUsage;
    };
    if (chunk.type === "error") {
      const errType = chunk.error?.type ?? "";
      const errMsg =
        chunk.error?.message || "Claude stream returned an error.";
      const kind =
        errType === "authentication_error" || errType === "permission_error"
          ? "auth"
          : errType === "rate_limit_error" || errType === "overloaded_error"
            ? "rate_limit"
            : "network";
      const retryable =
        errType === "rate_limit_error" ||
        errType === "overloaded_error" ||
        errType === "api_error";
      throw new TranslateError(kind, errMsg, { serviceId, retryable });
    }
    if (chunk.type === "message_delta" && chunk.delta?.stop_reason === "max_tokens") {
      if (metaAcc) metaAcc.truncated = true;
    }
    if (usageAcc) {
      if (chunk.type === "message_start" && chunk.message?.usage) {
        mergeClaudeUsage(usageAcc, chunk.message.usage);
      } else if (chunk.type === "message_delta" && chunk.usage) {
        mergeClaudeUsage(usageAcc, chunk.usage);
      }
    }
    return chunk.type === "content_block_delta" &&
      chunk.delta?.type === "text_delta" &&
      typeof chunk.delta.text === "string"
      ? chunk.delta.text
      : undefined;
  } catch (error) {
    if (error instanceof TranslateError) throw error;
    throw new TranslateError("parse", "Claude stream returned invalid JSON.", {
      serviceId,
      retryable: false,
      cause: error,
    });
  }
}

/** Anthropic Claude Messages API adapter. */
export class ClaudeService extends BaseService {
  private readonly apiKey?: string;
  private readonly baseUrl: string;
  private readonly apiPath: string;
  private readonly model: string;
  private readonly promptSystem?: string;
  private readonly promptUser?: string;
  private readonly temperature?: number;
  private readonly maxTokens: number;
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

  constructor(options: ClaudeServiceOptions = {}) {
    super({
      id: options.id ?? "claude",
      name: options.name ?? "Claude",
      maxBatchSize: options.maxBatchSize ?? 20,
      maxBatchChars: options.maxBatchChars ?? 12_000,
      rateLimit: {
        rps: options.rateLimit?.rps ?? 2,
        concurrency: options.rateLimit?.concurrency ?? 2,
      },
      placeholder: { open: "{", close: "}" },
    });
    this.apiKey = options.apiKey;
    this.baseUrl = options.baseUrl ?? "https://api.anthropic.com/v1";
    this.apiPath = options.apiPath ?? "/messages";
    this.model = options.model ?? "claude-sonnet-4-6";
    this.promptSystem = options.promptSystem ?? options.prompt;
    this.promptUser = options.promptUser;
    this.temperature = options.temperature;
    this.maxTokens = options.maxTokens ?? 4096;
    this.headers = options.headers ?? {};
    this.refusalPatterns = buildRefusalPatterns(options.ignoreResRegexs);
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.stream = options.stream ?? false;
    this.reasoningEffort = options.reasoningEffort;
    this.onPartial = (request, emitCumulativeText, signal) =>
      this.runAssistant(request, signal, { onPartial: emitCumulativeText });
  }

  private endpointUrl(): string {
    const base = this.baseUrl.replace(/\/+$/, "");
    const path = this.apiPath.replace(/^\/+/, "");
    return path && base.endsWith(`/${path}`) ? base : `${base}/${path}`;
  }

  private buildHeaders(): Record<string, string> {
    return {
      "Content-Type": "application/json",
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
      ...(this.apiKey ? { "x-api-key": this.apiKey } : {}),
      ...this.headers,
    };
  }

  private buildMessagesBody(params: {
    systemText: string;
    messages: Array<{ role: "user" | "assistant"; content: string }>;
    useStream: boolean;
    useCacheControl: boolean;
    includeThinking: boolean;
  }): Record<string, unknown> {
    const cap = claudeMaxTokensCap(this.model);
    let budget = params.includeThinking
      ? resolveClaudeThinkingBudget(this.reasoningEffort)
      : undefined;
    let maxTokens =
      budget !== undefined
        ? Math.max(this.maxTokens, budget + 2_048)
        : this.maxTokens;
    if (cap !== undefined) {
      maxTokens = Math.min(maxTokens, cap);
      if (budget !== undefined) {
        if (cap <= 2_048) {
          budget = undefined;
        } else if (budget >= maxTokens) {
          budget = Math.max(1_024, maxTokens - 1_024);
        }
      }
    }
    const system =
      params.useCacheControl && params.systemText.length > 0
        ? [
            {
              type: "text",
              text: params.systemText,
              cache_control: { type: "ephemeral" },
            },
          ]
        : params.systemText;

    return {
      model: this.model,
      max_tokens: maxTokens,
      system,
      messages: params.messages,
      ...(params.useStream ? { stream: true } : {}),
      ...(budget !== undefined
        ? { thinking: { type: "enabled", budget_tokens: budget } }
        : {}),
      ...(this.temperature !== undefined && budget === undefined
        ? { temperature: this.temperature }
        : {}),
    };
  }

  private async postMessagesWithFallback(
    params: {
      systemText: string;
      messages: Array<{ role: "user" | "assistant"; content: string }>;
      useStream: boolean;
    },
    signal: AbortSignal,
  ): Promise<Response> {
    const url = this.endpointUrl();
    const headers = this.buildHeaders();
    const hasCacheOrThinking =
      params.systemText.length > 0 ||
      resolveClaudeThinkingBudget(this.reasoningEffort) !== undefined;

    let response = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers,
        body: JSON.stringify(
          this.buildMessagesBody({
            ...params,
            useCacheControl: true,
            includeThinking: true,
          }),
        ),
      },
      signal,
      this.timeoutMs,
      this.id,
    );

    if (!response.ok && response.status === 400 && hasCacheOrThinking) {
      const errBody = await response.clone().text().catch(() => "");
      if (shouldRetryClaude400(errBody)) {
        response = await fetchWithTimeout(
          url,
          {
            method: "POST",
            headers,
            body: JSON.stringify(
              this.buildMessagesBody({
                ...params,
                useCacheControl: false,
                includeThinking: false,
              }),
            ),
          },
          signal,
          this.timeoutMs,
          this.id,
        );
      }
    }

    if (!response.ok) throw await responseError(response, this.id);
    return response;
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
    const response = await this.postMessagesWithFallback(
      {
        systemText: assistantInstruction(request),
        messages: assistantConversation(request),
        useStream,
      },
      signal,
    );

    const streamUsage: ClaudeUsage = {};
    let content: string | undefined;
    let rawUsage: ClaudeUsage | undefined;
    if (useStream) {
      content = await readSse(
        response,
        this.id,
        (event) => parseClaudeSseChunk(event, this.id, streamUsage),
        { ...options, signal, idleTimeoutMs: this.timeoutMs },
      );
      rawUsage = streamUsage;
    } else {
      const data = (await parseJsonResponse(
        response,
        this.id,
      )) as ClaudeResponse;
      rawUsage = data.usage;
      content = data.content
        ?.filter(
          (block) => block.type === "text" && typeof block.text === "string",
        )
        .map((block) => block.text as string)
        .join("\n");
    }
    const usage = extractClaudeUsage(rawUsage);
    if (usage) this.assistantUsage.set(request, usage);
    if (!content) {
      throw new TranslateError(
        "parse",
        "Claude response is missing text content.",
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

  private async invokeTranslationMessages(
    systemText: string,
    userText: string,
    signal: AbortSignal,
    options?: TranslationStreamOptions,
  ): Promise<{ content: string; usage?: TranslationUsage; truncated?: boolean }> {
    const response = await this.postMessagesWithFallback(
      {
        systemText,
        messages: [{ role: "user", content: userText }],
        useStream: this.stream,
      },
      signal,
    );

    let data: ClaudeResponse = {};
    let content: string | undefined;
    let truncated = false;
    if (this.stream) {
      const streamUsage: ClaudeUsage = {};
      const streamMeta = { truncated: false };
      content = await readSse(
        response,
        this.id,
        (event) => parseClaudeSseChunk(event, this.id, streamUsage, streamMeta),
        { ...options, signal, idleTimeoutMs: this.timeoutMs },
      );
      data.usage = streamUsage;
      truncated = streamMeta.truncated;
    } else {
      data = (await parseJsonResponse(response, this.id)) as ClaudeResponse;
      truncated = data.stop_reason === "max_tokens";
      content = data.content
        ?.filter(
          (block) => block.type === "text" && typeof block.text === "string",
        )
        .map((block) => block.text as string)
        .join("\n");
    }
    if (!content) {
      throw new TranslateError(
        "parse",
        "Claude response is missing text content.",
        {
          serviceId: this.id,
          retryable: false,
        },
      );
    }

    return {
      content,
      usage: extractClaudeUsage(data.usage),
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
        this.invokeTranslationMessages(
          systemText,
          userText,
          invokeSignal,
          invokeOptions,
        ),
    });
  }
}
