import type {
  ParagraphTranslationResult,
  TranslateMessage,
  TranslateResultMessage,
} from "../shared/messages";
import type {
  ConcretePromptPresetId,
  Config,
  GlossaryEntry,
  LangCode,
  ServiceConfig,
  ServiceKind,
  TranslateParagraph,
  TranslationContext,
} from "../shared/types";
import { loadConfig } from "../shared/config";
import { appendByokLog } from "../shared/byok-debug";
import { filterGlossaryForTexts } from "../content/controller/page-context";
import { translationCache, type TranslationCacheKey } from "./cache";
import type { TranslationCache } from "./cache";
import {
  recordLocalCacheHit,
  recordUsage,
  type UsageScene,
} from "./usage-stats";
import {
  TranslateError,
  serializeTranslateError,
  type ServiceTranslateResult,
  type TranslationService,
} from "./services/base";
import type {
  AiBatchTranslateRequest,
  AiBatchTranslateResult,
} from "./services/ai-batch";
import { createService, getService } from "./services";

const RETRY_DELAY_MS = 250;
const MAX_RETRY_DELAY_MS = 10_000;
const MAX_RETRY_ATTEMPTS = 2;
const MAX_BISECTION_DEPTH = 5;
const MAX_BISECTION_BUDGET = 24;
const SLOW_TRANSLATE_LOG_MS = 15_000;

function logTranslateEvent(
  level: "info" | "warn" | "error",
  msg: string,
): void {
  void appendByokLog(level, "translate", msg).catch(() => {});
}

function summarizeErrorCodes(errors: Iterable<unknown>): string {
  const codes = new Set<string>();
  for (const err of errors) {
    if (!err) continue;
    codes.add(getErrorCode(err) ?? "UNKNOWN");
  }
  return codes.size ? [...codes].join(",") : "UNKNOWN";
}

function summarizeUnresolvedReasons(entries: Iterable<UnresolvedItem>): string {
  const codes = new Set<string>();
  for (const entry of entries) {
    if (entry.error) {
      codes.add(getErrorCode(entry.error) ?? "UNKNOWN");
    } else if (entry.sameText !== undefined) {
      codes.add("SAME_TEXT");
    }
  }
  return codes.size ? [...codes].join(",") : "UNKNOWN";
}

function describeServiceMeta(
  serviceId: string,
  config?: ServiceConfig,
): string {
  const parts = [`service=${serviceId}`];
  const model = config?.model?.trim();
  if (model) parts.push(`model=${model}`);
  if (config?.reasoningEffort && config.reasoningEffort !== "default") {
    parts.push(`effort=${config.reasoningEffort}`);
  }
  return parts.join(" ");
}

const AI_SERVICE_KINDS = new Set<ServiceKind>([
  "openai-compatible",
  "openai-responses",
  "claude",
  "gemini",
  "azure-openai",
]);

const NON_RETRYABLE_CODES = new Set([
  "ABORTED",
  "AUTH",
  "INVALID_CONFIG",
  "INVALID_REQUEST",
  "CONTENT_BLOCKED",
  "NOT_IMPLEMENTED",
]);

export interface SchedulerParagraph extends Omit<
  TranslateParagraph,
  "priority"
> {
  priority?: boolean;
}

export interface TranslateParagraphsRequest {
  tabId: number;
  requestId?: string;
  items: SchedulerParagraph[];
  from: LangCode;
  to: LangCode;
  serviceId: string;
  glossary?: GlossaryEntry[];
  context?: TranslationContext;
  promptPreset?: ConcretePromptPresetId;
  scene?: UsageScene;
  aiContextEnhancement?: boolean;
  onPartial?(serviceId: string, text: string): void | Promise<void>;
  onResult(
    batchResults: ParagraphTranslationResult[],
    newTerms?: GlossaryEntry[],
  ): void | Promise<void>;
  signal?: AbortSignal;
}

export interface TranslationSchedulerOptions {
  cache?: TranslationCache;
  services?: Iterable<TranslationService>;
  fallbackServices?: Record<string, string>;
  configProvider?: () => Promise<Config>;
  retryDelayMs?: number;
}

interface QueueJob<T> {
  signal: AbortSignal;
  run: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
  started: boolean;
  abort: () => void;
}

interface BatchValue {
  text?: string;
  error?: unknown;
}

interface BatchExecutionResult {
  values: BatchValue[];
  newTerms?: GlossaryEntry[];
}

interface UnresolvedItem {
  item: SchedulerParagraph;
  error?: unknown;
  sameText?: string;
  isolate?: boolean;
}

function getErrorCode(error: unknown): string | undefined {
  if (error instanceof TranslateError) return error.code;
  if (typeof error === "object" && error !== null) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return undefined;
}

function isBisectableError(error: unknown): boolean {
  const code = getErrorCode(error);
  return (
    code === "BAD_RESPONSE" ||
    code === "TIMEOUT" ||
    code === "CONTENT_BLOCKED"
  );
}

function isContentBlockedError(error: unknown): boolean {
  return getErrorCode(error) === "CONTENT_BLOCKED";
}

function isSameTextSuspect(
  source: string,
  translated: string | undefined,
  from: LangCode,
  to: LangCode,
): boolean {
  if (translated === undefined || from === to) return false;
  const trimmedSrc = source.trim();
  const trimmedOut = translated.trim();
  if (trimmedSrc.length < 2 || !/\p{L}/u.test(trimmedSrc)) return false;
  return trimmedOut.toLowerCase() === trimmedSrc.toLowerCase();
}

function isCacheableTranslation(
  source: string,
  translated: string | undefined,
  from: LangCode,
  to: LangCode,
): boolean {
  if (translated === undefined) return false;
  const trimmedOut = translated.trim();
  if (!trimmedOut) return false;
  const trimmedSrc = source.trim();
  if (
    from !== to &&
    trimmedSrc.length >= 2 &&
    trimmedOut.toLowerCase() === trimmedSrc.toLowerCase()
  ) {
    return false;
  }
  return true;
}

function inferUsageScene(
  scene?: UsageScene,
  requestId?: string,
): UsageScene {
  if (scene) return scene;
  if (requestId) {
    if (/^pdf[-:]/i.test(requestId)) return "pdf";
    if (/^epub[-:]/i.test(requestId)) return "epub";
    if (/^(?:sub|subtitle)[-:]/i.test(requestId)) return "subtitle";
    if (/^manga[-:]/i.test(requestId)) return "manga";
  }
  return "web";
}

function cancellationError(serviceId?: string): TranslateError {
  return new TranslateError("aborted", "Translation was cancelled.", {
    serviceId,
    retryable: false,
  });
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(cancellationError());
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    const abort = (): void => {
      clearTimeout(timeout);
      reject(cancellationError());
    };
    signal.addEventListener("abort", abort, { once: true });
  });
}

class ServiceQueue {
  private readonly high: QueueJob<unknown>[] = [];
  private readonly normal: QueueJob<unknown>[] = [];
  private active = 0;
  private nextStartAt = 0;
  private rpsTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly serviceId: string,
    private concurrency: number,
    private rps: number,
  ) {}

  updateLimits(concurrency: number, rps: number): void {
    const prevConcurrency = this.concurrency;
    const prevRps = this.rps;
    this.concurrency = concurrency;
    this.rps = rps;
    if (this.concurrency > prevConcurrency || this.rps > prevRps) {
      this.pump();
    }
  }

  enqueue<T>(
    run: () => Promise<T>,
    priority: boolean,
    signal: AbortSignal,
  ): Promise<T> {
    if (signal.aborted)
      return Promise.reject(cancellationError(this.serviceId));

    return new Promise<T>((resolve, reject) => {
      const abort = (): void => {
        if (job.started) return;
        const queue = priority ? this.high : this.normal;
        const index = queue.indexOf(job as QueueJob<unknown>);
        if (index >= 0) queue.splice(index, 1);
        if (
          this.high.length === 0 &&
          this.normal.length === 0 &&
          this.rpsTimer !== undefined
        ) {
          clearTimeout(this.rpsTimer);
          this.rpsTimer = undefined;
        }
        reject(cancellationError(this.serviceId));
      };
      const job: QueueJob<T> = {
        signal,
        run,
        resolve,
        reject,
        started: false,
        abort,
      };
      signal.addEventListener("abort", abort, { once: true });
      (priority ? this.high : this.normal).push(job as QueueJob<unknown>);
      this.pump();
    });
  }

  private pump(): void {
    while (
      this.active < Math.max(1, this.concurrency) &&
      (this.high.length || this.normal.length)
    ) {
      const now = Date.now();
      const wait = this.nextStartAt - now;
      if (wait >= 1) {
        if (this.rpsTimer === undefined) {
          this.rpsTimer = setTimeout(() => {
            this.rpsTimer = undefined;
            this.pump();
          }, Math.ceil(wait));
        }
        return;
      }

      const job = (this.high.shift() ??
        this.normal.shift()) as QueueJob<unknown>;
      if (job.signal.aborted) {
        job.signal.removeEventListener("abort", job.abort);
        job.reject(cancellationError(this.serviceId));
        continue;
      }

      const interval = 1000 / Math.max(this.rps, 0.001);
      this.nextStartAt = Math.max(now, this.nextStartAt) + interval;
      job.started = true;
      job.signal.removeEventListener("abort", job.abort);
      this.active += 1;
      void this.run(job);
    }
  }

  private async run(job: QueueJob<unknown>): Promise<void> {
    try {
      if (job.signal.aborted) throw cancellationError(this.serviceId);
      job.resolve(await job.run());
    } catch (error) {
      job.reject(error);
    } finally {
      this.active -= 1;
      this.pump();
    }
  }
}

function itemError(message: string, serviceId: string): TranslateError {
  return new TranslateError("parse", message, {
    serviceId,
    retryable: false,
  });
}

function isRetryable(error: unknown): boolean {
  if (error instanceof TranslateError) {
    if (NON_RETRYABLE_CODES.has(error.code)) return false;
    return error.retryable === true;
  }
  if (typeof error === "object" && error !== null) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && NON_RETRYABLE_CODES.has(code)) {
      return false;
    }
    const retryable = (error as { retryable?: unknown }).retryable;
    if (typeof retryable === "boolean") {
      return retryable;
    }
    return (
      code === "NETWORK" ||
      code === "RATE_LIMIT" ||
      code === "TIMEOUT" ||
      code === "SERVICE_UNAVAILABLE"
    );
  }
  return false;
}

function extractRetryAfterMs(error: unknown): number {
  if (typeof error !== "object" || error === null) return 0;
  const direct = (error as { retryAfterMs?: unknown }).retryAfterMs;
  if (typeof direct === "number" && Number.isFinite(direct) && direct > 0) {
    return direct;
  }
  const details = (error as { details?: unknown }).details;
  if (typeof details === "object" && details !== null) {
    const nested = (details as { retryAfterMs?: unknown }).retryAfterMs;
    if (typeof nested === "number" && Number.isFinite(nested) && nested > 0) {
      return nested;
    }
  }
  return 0;
}

function computeRetryDelayMs(
  errors: readonly unknown[],
  attempt: number,
  baseDelayMs = RETRY_DELAY_MS,
): number {
  let retryAfter = 0;
  for (const err of errors) {
    const candidate = extractRetryAfterMs(err);
    if (candidate > retryAfter) retryAfter = candidate;
  }
  if (retryAfter > 0) {
    return Math.min(retryAfter, MAX_RETRY_DELAY_MS);
  }
  const base = baseDelayMs * Math.pow(2, attempt);
  const jitter = Math.floor(Math.random() * Math.min(100, base * 0.3));
  return Math.min(base + jitter, MAX_RETRY_DELAY_MS);
}

function unpackResult(
  result: ServiceTranslateResult,
  count: number,
  serviceId: string,
): BatchValue[] {
  return Array.from({ length: count }, (_, index) => {
    const error = result.errors?.[index];
    if (error) return { error };
    const text = result.texts[index];
    return text === undefined
      ? {
          error: itemError(
            `Translation response is missing item ${index + 1}.`,
            serviceId,
          ),
        }
      : { text };
  });
}

function groupItems(
  items: SchedulerParagraph[],
  maxBatchSize: number,
  maxBatchChars: number,
): SchedulerParagraph[][] {
  const groups: SchedulerParagraph[][] = [];
  let group: SchedulerParagraph[] = [];
  let chars = 0;

  for (const item of items) {
    const full = group.length >= maxBatchSize;
    const tooLong =
      group.length > 0 && chars + item.text.length > maxBatchChars;
    if (full || tooLong) {
      groups.push(group);
      group = [];
      chars = 0;
    }
    group.push(item);
    chars += item.text.length;
  }
  if (group.length) groups.push(group);
  return groups;
}

/** Receives each partial scheduler result in delivery order. */
export type TranslateResultEmitter = (message: TranslateResultMessage) => void;

/** Coordinates batching, limits, retries, fallback, and cancellation. */
export class TranslationScheduler {
  private readonly cache: TranslationCache;
  private readonly injectedServices = new Map<string, TranslationService>();
  private readonly fallbackServices: Record<string, string>;
  private readonly configProvider: () => Promise<Config>;
  private readonly retryDelayMs: number;
  private readonly queues = new Map<string, ServiceQueue>();
  private readonly operations = new Map<number, Map<string, AbortController>>();
  private operationSequence = 0;

  constructor(options: TranslationSchedulerOptions = {}) {
    this.cache = options.cache ?? translationCache;
    for (const service of options.services ?? []) {
      this.injectedServices.set(service.id, service);
    }
    this.fallbackServices = options.fallbackServices ?? {};
    this.configProvider = options.configProvider ?? loadConfig;
    this.retryDelayMs = Math.max(0, options.retryDelayMs ?? RETRY_DELAY_MS);
  }

  async translate(
    request: TranslateMessage,
    emit: TranslateResultEmitter,
  ): Promise<void> {
    const delivered = new Set<string>();
    try {
      const serviceId =
        request.service ?? (await this.configProvider()).service;
      await this.translateParagraphs({
        tabId: request.tabId,
        requestId: request.requestId,
        items: request.paragraphs.map((paragraph) => ({
          ...paragraph,
          priority:
            paragraph.priority !== undefined
              ? paragraph.priority !== "normal"
              : request.priority !== undefined && request.priority !== "normal",
        })),
        from: request.from,
        to: request.to,
        serviceId,
        glossary: request.glossary,
        context: request.context,
        promptPreset: request.promptPreset,
        scene: request.scene,
        onResult: (results, newTerms) => {
          for (const result of results) delivered.add(result.id);
          emit({
            type: "translateResult",
            requestId: request.requestId,
            results,
            done: false,
            ...(newTerms?.length ? { newTerms } : {}),
          });
        },
      });
      emit({
        type: "translateResult",
        requestId: request.requestId,
        results: [],
        done: true,
      });
    } catch (error) {
      emit({
        type: "translateResult",
        requestId: request.requestId,
        results: request.paragraphs
          .filter((paragraph) => !delivered.has(paragraph.id))
          .map((paragraph) => ({
            id: paragraph.id,
            error: serializeTranslateError(error, request.service),
          })),
        done: true,
      });
    }
  }

  cancel(tabId: number, requestId?: string): void {
    const requests = this.operations.get(tabId);
    if (!requests) return;
    if (requestId) {
      requests.get(requestId)?.abort();
      return;
    }
    for (const controller of requests.values()) controller.abort();
  }

  cancelTab(tabId: number): void {
    this.cancel(tabId);
  }

  async translateParagraphs(
    request: TranslateParagraphsRequest,
  ): Promise<void> {
    const operationId =
      request.requestId ?? `local-${++this.operationSequence}`;
    const controller = new AbortController();
    const externalAbort = (): void => controller.abort(request.signal?.reason);
    if (request.signal?.aborted) controller.abort(request.signal.reason);
    else
      request.signal?.addEventListener("abort", externalAbort, { once: true });

    let requests = this.operations.get(request.tabId);
    if (!requests) {
      requests = new Map();
      this.operations.set(request.tabId, requests);
    }
    requests.set(operationId, controller);

    try {
      if (controller.signal.aborted) throw cancellationError(request.serviceId);
      const supports = (
        service: TranslationService | undefined,
      ): service is TranslationService =>
        Boolean(
          service &&
          (service.supportsPair?.(request.from, request.to) ??
            service.supportsLangs?.(request.from, request.to) ??
            true),
        );
      let loadedConfig: Config | undefined;
      try {
        loadedConfig = await this.configProvider();
      } catch {
        // Unit tests injecting services may not mock extension storage.
      }
      const cacheEnabled = loadedConfig?.cache?.enabled !== false;
      const cacheMaxAgeDays = loadedConfig?.cache?.maxAgeDays;
      const aiContextEnhancement = Boolean(
        request.aiContextEnhancement ?? loadedConfig?.aiContextEnhancement,
      );
      let { primary, primaryConfig, fallback, fallbackConfig } =
        await this.resolveServices(request.serviceId, loadedConfig);
      const requestedServiceId = primary.id;
      let promotedFromFallback = false;
      if (!supports(primary)) {
        if (!supports(fallback)) {
          throw new TranslateError(
            "invalid_config",
            `No configured service supports ${request.from} to ${request.to}.`,
            { serviceId: requestedServiceId, retryable: false },
          );
        }
        primary = fallback;
        primaryConfig = fallbackConfig;
        fallback = undefined;
        fallbackConfig = undefined;
        promotedFromFallback = true;
      } else if (!supports(fallback)) {
        fallback = undefined;
        fallbackConfig = undefined;
      }
      const cacheKeys = cacheEnabled
        ? request.items.map((item) =>
            this.cacheKey(
              primary.id,
              request.from,
              request.to,
              item.text,
              request.glossary,
              request.context,
              request.promptPreset,
              primaryConfig,
              aiContextEnhancement,
            ),
          )
        : [];
      const cached = cacheEnabled
        ? await this.cache.getMany(cacheKeys, cacheMaxAgeDays)
        : [];
      if (controller.signal.aborted) throw cancellationError(primary.id);

      const hits: ParagraphTranslationResult[] = [];
      const misses: SchedulerParagraph[] = [];
      request.items.forEach((item, index) => {
        const value = cached[index];
        if (
          value &&
          isCacheableTranslation(item.text, value.text, request.from, request.to)
        ) {
          hits.push({ id: item.id, text: value.text });
        } else {
          misses.push(item);
        }
      });
      const usageScene = inferUsageScene(request.scene, request.requestId);
      if (hits.length) {
        recordLocalCacheHit({
          serviceId: primary.id,
          scene: usageScene,
          count: hits.length,
        });
        await request.onResult(hits);
      }

      const orderedMisses = misses
        .map((item, index) => ({ item, index }))
        .sort(
          (a, b) =>
            Number(Boolean(b.item.priority)) -
              Number(Boolean(a.item.priority)) || a.index - b.index,
        )
        .map(({ item }) => item);
      const batches = groupItems(
        orderedMisses,
        primary.maxBatchSize,
        primary.maxBatchChars,
      );
      if (promotedFromFallback && orderedMisses.length > 0) {
        logTranslateEvent(
          "warn",
          `fallback scene=${usageScene} from=${requestedServiceId} to=${primary.id} items=${orderedMisses.length} codes=UNSUPPORTED_PAIR`,
        );
      }

      const isAiPrimary = primaryConfig
        ? AI_SERVICE_KINDS.has(primaryConfig.kind)
        : false;
      const isAiFallback = fallbackConfig
        ? AI_SERVICE_KINDS.has(fallbackConfig.kind)
        : false;

      const cacheWrites: Array<Promise<void>> = [];

      const cacheAndDeliverSuccess = async (
        items: SchedulerParagraph[],
        texts: string[],
        serviceId: string,
        serviceConfig: ServiceConfig | undefined,
        newTerms?: GlossaryEntry[],
      ): Promise<void> => {
        if (!items.length) return;
        if (cacheEnabled) {
          const cacheEntries = items.flatMap((item, index) => {
            const text = texts[index];
            if (
              !isCacheableTranslation(
                item.text,
                text,
                request.from,
                request.to,
              )
            ) {
              return [];
            }
            return [
              {
                key: this.cacheKey(
                  serviceId,
                  request.from,
                  request.to,
                  item.text,
                  request.glossary,
                  request.context,
                  request.promptPreset,
                  serviceConfig,
                  aiContextEnhancement,
                ),
                value: { text: text!, ts: Date.now() },
              },
            ];
          });
          if (cacheEntries.length) {
            cacheWrites.push(this.cache.setMany(cacheEntries));
          }
        }
        await request.onResult(
          items.map((item, index) => ({
            id: item.id,
            text: texts[index] ?? "",
          })),
          newTerms,
        );
      };

      await Promise.all(
        batches.map(async (batch) => {
          const priority = batch.some((item) => item.priority);
          const budget = {
            remaining: Math.min(
              Math.max(batch.length * 2, 2),
              MAX_BISECTION_BUDGET,
            ),
          };
          const unresolved: UnresolvedItem[] = [];

          const runPrimarySlice = async (
            slice: SchedulerParagraph[],
            depth: number,
          ): Promise<void> => {
            if (!slice.length) return;
            if (controller.signal.aborted) throw cancellationError(primary.id);

            const execution = await this.executeWithRetry(
              primary,
              slice.map((item) => item.text),
              request,
              priority,
              controller.signal,
              {
                maxRetries: depth === 0 ? MAX_RETRY_ATTEMPTS : 1,
                skipTimeoutRetry: depth > 0,
                extractTerms: isAiPrimary && aiContextEnhancement,
                serviceConfig: primaryConfig,
                depth,
                isFallback: promotedFromFallback,
              },
            );
            if (controller.signal.aborted) throw cancellationError(primary.id);

            const validItems: SchedulerParagraph[] = [];
            const validTexts: string[] = [];
            const bisectableFailed: Array<{
              item: SchedulerParagraph;
              error: unknown;
            }> = [];

            for (let idx = 0; idx < slice.length; idx += 1) {
              const item = slice[idx]!;
              const value = execution.values[idx]!;
              if (!value.error) {
                if (
                  fallback &&
                  isSameTextSuspect(
                    item.text,
                    value.text,
                    request.from,
                    request.to,
                  )
                ) {
                  unresolved.push({
                    item,
                    sameText: value.text ?? "",
                    isolate: true,
                  });
                } else {
                  validItems.push(item);
                  validTexts.push(value.text ?? "");
                }
              } else if (isBisectableError(value.error)) {
                bisectableFailed.push({ item, error: value.error });
              } else {
                unresolved.push({ item, error: value.error });
              }
            }

            // Deliver valid results immediately before recovering failed items.
            if (validItems.length > 0) {
              await cacheAndDeliverSuccess(
                validItems,
                validTexts,
                primary.id,
                primaryConfig,
                execution.newTerms,
              );
            }

            if (!bisectableFailed.length) return;

            const sliceUniqueTextCount = new Set(
              slice.map((item) => item.text),
            ).size;
            const failedUniqueTexts: string[] = [];
            const failedByText = new Map<
              string,
              Array<{ item: SchedulerParagraph; error: unknown }>
            >();
            for (const entry of bisectableFailed) {
              const bucket = failedByText.get(entry.item.text);
              if (bucket) {
                bucket.push(entry);
              } else {
                failedUniqueTexts.push(entry.item.text);
                failedByText.set(entry.item.text, [entry]);
              }
            }

            if (failedUniqueTexts.length > 1) {
              if (depth < MAX_BISECTION_DEPTH && budget.remaining >= 2) {
                budget.remaining -= 2;
                const mid = Math.ceil(failedUniqueTexts.length / 2);
                const left = failedUniqueTexts
                  .slice(0, mid)
                  .flatMap((text) =>
                    failedByText.get(text)!.map((entry) => entry.item),
                  );
                const right = failedUniqueTexts
                  .slice(mid)
                  .flatMap((text) =>
                    failedByText.get(text)!.map((entry) => entry.item),
                  );
                logTranslateEvent(
                  "warn",
                  `bisect scene=${usageScene} service=${primary.id} depth=${depth + 1} failed=${failedUniqueTexts.length} split=${left.length}+${right.length} codes=${summarizeErrorCodes(bisectableFailed.map((entry) => entry.error))}`,
                );
                await Promise.all([
                  runPrimarySlice(left, depth + 1),
                  runPrimarySlice(right, depth + 1),
                ]);
                return;
              }
              for (const failedEntry of bisectableFailed) {
                unresolved.push({
                  item: failedEntry.item,
                  error: failedEntry.error,
                  isolate: isContentBlockedError(failedEntry.error),
                });
              }
              return;
            }

            // Exactly 1 unique text remains among bisectable failures.
            if (
              sliceUniqueTextCount > 1 &&
              depth < MAX_BISECTION_DEPTH &&
              budget.remaining >= 1
            ) {
              budget.remaining -= 1;
              logTranslateEvent(
                "warn",
                `isolate scene=${usageScene} service=${primary.id} depth=${depth + 1} items=${bisectableFailed.length} codes=${summarizeErrorCodes(bisectableFailed.map((entry) => entry.error))}`,
              );
              await runPrimarySlice(
                bisectableFailed.map((entry) => entry.item),
                depth + 1,
              );
              return;
            }

            for (const failedEntry of bisectableFailed) {
              unresolved.push({
                item: failedEntry.item,
                error: failedEntry.error,
                isolate: isContentBlockedError(failedEntry.error),
              });
            }
          };

          await runPrimarySlice(batch, 0);
          if (controller.signal.aborted) throw cancellationError(primary.id);
          if (!unresolved.length) return;

          if (fallback) {
            logTranslateEvent(
              "warn",
              `fallback scene=${usageScene} from=${primary.id} to=${fallback.id} items=${unresolved.length} codes=${summarizeUnresolvedReasons(unresolved)}`,
            );
            const isolated = unresolved.filter((entry) => entry.isolate);
            const grouped = unresolved.filter((entry) => !entry.isolate);

            const groupedEntryById = new Map<string, UnresolvedItem>();
            const groupedParagraphs = grouped.map((entry, idx) => {
              const key = String(idx);
              groupedEntryById.set(key, entry);
              return { ...entry.item, id: key };
            });
            const groupedChunks: UnresolvedItem[][] = groupItems(
              groupedParagraphs,
              fallback.maxBatchSize,
              fallback.maxBatchChars,
            ).map((chunk) =>
              chunk.map((chunkItem) => groupedEntryById.get(chunkItem.id)!),
            );
            const allChunks: UnresolvedItem[][] = [
              ...isolated.map((entry) => [entry]),
              ...groupedChunks,
            ];

            await Promise.all(
              allChunks.map(async (chunk) => {
                const fallbackExecution = await this.executeWithRetry(
                  fallback!,
                  chunk.map((entry) => entry.item.text),
                  request,
                  priority,
                  controller.signal,
                  {
                    maxRetries: MAX_RETRY_ATTEMPTS,
                    extractTerms: isAiFallback && aiContextEnhancement,
                    serviceConfig: fallbackConfig,
                    isFallback: true,
                  },
                );
                if (controller.signal.aborted) {
                  throw cancellationError(primary.id);
                }

                const fbValidItems: SchedulerParagraph[] = [];
                const fbValidTexts: string[] = [];
                const fbFinalResults: ParagraphTranslationResult[] = [];

                chunk.forEach((entry, idx) => {
                  const val = fallbackExecution.values[idx]!;
                  if (!val.error) {
                    fbValidItems.push(entry.item);
                    fbValidTexts.push(val.text ?? "");
                  } else if (entry.sameText !== undefined) {
                    fbFinalResults.push({
                      id: entry.item.id,
                      text: entry.sameText,
                    });
                  } else {
                    fbFinalResults.push({
                      id: entry.item.id,
                      error: serializeTranslateError(val.error, fallback!.id),
                    });
                  }
                });

                if (fbValidItems.length) {
                  await cacheAndDeliverSuccess(
                    fbValidItems,
                    fbValidTexts,
                    fallback!.id,
                    fallbackConfig,
                    fallbackExecution.newTerms,
                  );
                }
                if (controller.signal.aborted) {
                  throw cancellationError(primary.id);
                }
                if (fbFinalResults.length) {
                  await request.onResult(fbFinalResults);
                }
              }),
            );
            return;
          }

          await request.onResult(
            unresolved.map((entry) =>
              entry.sameText !== undefined
                ? { id: entry.item.id, text: entry.sameText }
                : {
                    id: entry.item.id,
                    error: serializeTranslateError(entry.error, primary.id),
                  },
            ),
          );
        }),
      );
      if (cacheWrites.length) {
        await Promise.all(cacheWrites);
      }
    } finally {
      request.signal?.removeEventListener("abort", externalAbort);
      const tabRequests = this.operations.get(request.tabId);
      if (tabRequests?.get(operationId) === controller) {
        tabRequests.delete(operationId);
      }
      if (!tabRequests?.size) this.operations.delete(request.tabId);
    }
  }

  private cacheKey(
    serviceId: string,
    from: LangCode,
    to: LangCode,
    text: string,
    glossary?: GlossaryEntry[],
    context?: TranslationContext,
    promptPreset?: ConcretePromptPresetId,
    serviceConfig?: ServiceConfig,
    aiContextEnhancement = false,
  ): TranslationCacheKey {
    const isAi = serviceConfig ? AI_SERVICE_KINDS.has(serviceConfig.kind) : true;
    const preset =
      isAi && promptPreset && promptPreset !== "general"
        ? promptPreset
        : undefined;
    const effectiveGlossary = filterGlossaryForTexts(glossary, [text]);
    const effectiveContext = isAi && aiContextEnhancement ? context : undefined;
    const aiDetails =
      isAi && serviceConfig
        ? {
            ...(serviceConfig.model ? { model: serviceConfig.model } : {}),
            ...(serviceConfig.prompt ? { prompt: serviceConfig.prompt } : {}),
            ...(serviceConfig.promptSystem
              ? { promptSystem: serviceConfig.promptSystem }
              : {}),
            ...(serviceConfig.promptUser
              ? { promptUser: serviceConfig.promptUser }
              : {}),
            ...(serviceConfig.reasoningEffort &&
            serviceConfig.reasoningEffort !== "default"
              ? { reasoningEffort: serviceConfig.reasoningEffort }
              : {}),
          }
        : {};
    const mtDetails =
      !isAi && serviceConfig?.formality && serviceConfig.formality !== "default"
        ? { formality: serviceConfig.formality }
        : {};
    const hasExtraDetails =
      Object.keys(aiDetails).length > 0 || Object.keys(mtDetails).length > 0;
    const variant =
      effectiveGlossary.length || effectiveContext || preset || hasExtraDetails
        ? JSON.stringify({
            glossary: effectiveGlossary,
            context: effectiveContext ?? null,
            ...(preset ? { preset } : {}),
            ...aiDetails,
            ...mtDetails,
          })
        : undefined;
    return { serviceId, from, to, text, ...(variant ? { variant } : {}) };
  }

  private queueFor(service: TranslationService): ServiceQueue {
    let queue = this.queues.get(service.id);
    if (!queue) {
      queue = new ServiceQueue(
        service.id,
        service.rateLimit.concurrency,
        service.rateLimit.rps,
      );
      this.queues.set(service.id, queue);
    } else {
      queue.updateLimits(
        service.rateLimit.concurrency,
        service.rateLimit.rps,
      );
    }
    return queue;
  }

  private async executeWithRetry(
    service: TranslationService,
    texts: string[],
    request: Pick<
      TranslateParagraphsRequest,
      | "from"
      | "to"
      | "glossary"
      | "context"
      | "promptPreset"
      | "onPartial"
      | "scene"
      | "requestId"
    >,
    priority: boolean,
    signal: AbortSignal,
    options: {
      maxRetries?: number;
      skipTimeoutRetry?: boolean;
      extractTerms?: boolean;
      serviceConfig?: ServiceConfig;
      depth?: number;
      isFallback?: boolean;
    } = {},
  ): Promise<BatchExecutionResult> {
    const usageScene = inferUsageScene(request.scene, request.requestId);
    const maxRetries = options.maxRetries ?? MAX_RETRY_ATTEMPTS;
    const serviceMeta = describeServiceMeta(service.id, options.serviceConfig);
    const depth = options.depth ?? 0;
    const collectedTerms: GlossaryEntry[] = [];
    const seenTermKeys = new Set<string>();

    const collectTerms = (terms?: GlossaryEntry[]): void => {
      if (!terms?.length) return;
      for (const term of terms) {
        const lower = term.k.trim().toLowerCase();
        if (!lower || seenTermKeys.has(lower)) continue;
        seenTermKeys.add(lower);
        collectedTerms.push(term);
      }
    };

    const call = async (
      callTexts: string[],
      attempt: number,
    ): Promise<BatchValue[]> => {
      // Deduplicate identical strings within one batch so each unique text is translated once.
      const uniqueTexts: string[] = [];
      const uniqueIndexByText = new Map<string, number>();
      const mapping: number[] = [];
      for (const text of callTexts) {
        let uniqueIndex = uniqueIndexByText.get(text);
        if (uniqueIndex === undefined) {
          uniqueIndex = uniqueTexts.length;
          uniqueIndexByText.set(text, uniqueIndex);
          uniqueTexts.push(text);
        }
        mapping.push(uniqueIndex);
      }

      const chars = uniqueTexts.reduce((sum, text) => sum + text.length, 0);
      const filteredGlossary = filterGlossaryForTexts(
        request.glossary,
        uniqueTexts,
      );
      const translatePayload: AiBatchTranslateRequest = {
        texts: uniqueTexts,
        from: request.from,
        to: request.to,
        ...(filteredGlossary.length ? { glossary: filteredGlossary } : {}),
        context: request.context,
        ...(request.promptPreset ? { promptPreset: request.promptPreset } : {}),
        ...(options.extractTerms ? { extractTerms: true } : {}),
      };

      const enqueuedAt = Date.now();
      let startedAt = enqueuedAt;
      try {
        const result = (await this.queueFor(service).enqueue(
          () => {
            startedAt = Date.now();
            return service.translate(translatePayload, signal, {
              onPartial: request.onPartial
                ? (text) => request.onPartial?.(service.id, text)
                : undefined,
            });
          },
          priority,
          signal,
        )) as AiBatchTranslateResult;
        const finishedAt = Date.now();
        const queueMs = Math.max(0, startedAt - enqueuedAt);
        const apiMs = Math.max(0, finishedAt - startedAt);
        const totalMs = Math.max(0, finishedAt - enqueuedAt);
        if (result.usage) {
          const cachedTokens = (
            result.usage as { cachedTokens?: number }
          ).cachedTokens;
          recordUsage({
            serviceId: service.id,
            scene: usageScene,
            inputTokens: result.usage.inputTokens,
            cachedTokens,
            outputTokens: result.usage.outputTokens,
            requests: 1,
          });
        }
        collectTerms(result.newTerms);
        if (signal.aborted) throw cancellationError(service.id);
        const unpacked = unpackResult(result, uniqueTexts.length, service.id);
        const failedValues = unpacked.filter((entry) => entry.error);
        const parts = [
          `batch scene=${usageScene}`,
          serviceMeta,
          `items=${callTexts.length}/${uniqueTexts.length}`,
          `chars=${chars}`,
          `queue=${queueMs}ms`,
          `api=${apiMs}ms`,
          `total=${totalMs}ms`,
        ];
        if (result.usage) {
          parts.push(
            `tok=${result.usage.inputTokens ?? 0}/${result.usage.outputTokens ?? 0}`,
          );
        }
        if (depth > 0) parts.push(`depth=${depth}`);
        if (attempt > 0) parts.push(`attempt=${attempt}`);
        if (options.isFallback) parts.push("fallback=1");
        if (failedValues.length > 0) {
          parts.push(
            `failed=${failedValues.length} codes=${summarizeErrorCodes(failedValues.map((entry) => entry.error))}`,
          );
        }
        logTranslateEvent(
          failedValues.length > 0 || totalMs >= SLOW_TRANSLATE_LOG_MS
            ? "warn"
            : "info",
          parts.join(" "),
        );
        return mapping.map((uniqueIndex) => unpacked[uniqueIndex]!);
      } catch (error) {
        if (signal.aborted) throw cancellationError(service.id);
        const finishedAt = Date.now();
        const queueMs = Math.max(0, startedAt - enqueuedAt);
        const apiMs = Math.max(0, finishedAt - startedAt);
        const totalMs = Math.max(0, finishedAt - enqueuedAt);
        const parts = [
          `batch scene=${usageScene}`,
          serviceMeta,
          `items=${callTexts.length}/${uniqueTexts.length}`,
          `chars=${chars}`,
          `queue=${queueMs}ms`,
          `api=${apiMs}ms`,
          `total=${totalMs}ms`,
          `err=${getErrorCode(error) ?? "UNKNOWN"}`,
        ];
        if (depth > 0) parts.push(`depth=${depth}`);
        if (attempt > 0) parts.push(`attempt=${attempt}`);
        if (options.isFallback) parts.push("fallback=1");
        logTranslateEvent("warn", parts.join(" "));
        return callTexts.map(() => ({ error }));
      }
    };

    let merged = await call(texts, 0);
    for (let attempt = 0; attempt < maxRetries; attempt += 1) {
      const retryIndexes = merged
        .map((value, index) => {
          if (!value.error || !isRetryable(value.error)) return -1;
          if (
            options.skipTimeoutRetry &&
            getErrorCode(value.error) === "TIMEOUT"
          ) {
            return -1;
          }
          return index;
        })
        .filter((index) => index >= 0);
      if (!retryIndexes.length) break;

      const delayMs = computeRetryDelayMs(
        retryIndexes.map((index) => merged[index]!.error),
        attempt,
        this.retryDelayMs,
      );
      logTranslateEvent(
        "warn",
        `retry scene=${usageScene} service=${service.id} attempt=${attempt + 1}/${maxRetries} items=${retryIndexes.length} delay=${delayMs}ms codes=${summarizeErrorCodes(retryIndexes.map((index) => merged[index]!.error))}`,
      );
      await abortableDelay(delayMs, signal);
      const retried = await call(
        retryIndexes.map((index) => texts[index]!),
        attempt + 1,
      );
      merged = [...merged];
      retryIndexes.forEach((originalIndex, retryIndex) => {
        merged[originalIndex] = retried[retryIndex]!;
      });
    }
    return {
      values: merged,
      ...(collectedTerms.length ? { newTerms: collectedTerms } : {}),
    };
  }

  private async resolveServices(
    serviceId: string,
    preloadedConfig?: Config,
  ): Promise<{
    primary: TranslationService;
    primaryConfig?: ServiceConfig;
    fallback?: TranslationService;
    fallbackConfig?: ServiceConfig;
  }> {
    const injected = this.injectedServices.get(serviceId);
    const explicitFallback = this.fallbackServices[serviceId];
    if (injected) {
      const validFallbackId =
        explicitFallback && explicitFallback !== serviceId
          ? explicitFallback
          : undefined;
      return {
        primary: injected,
        fallback: validFallbackId
          ? (this.injectedServices.get(validFallbackId) ??
            getService(validFallbackId))
          : undefined,
      };
    }

    const config = preloadedConfig ?? (await this.configProvider());
    const serviceConfig = config.services[serviceId];
    if (serviceConfig && serviceConfig.enabled !== true) {
      throw new TranslateError(
        "invalid_config",
        `Translation service ${serviceId} is disabled.`,
        { serviceId, retryable: false },
      );
    }
    const primary = serviceConfig
      ? createService(serviceId, serviceConfig)
      : getService(serviceId);
    if (!primary) {
      throw new TranslateError(
        "invalid_config",
        `Translation service ${serviceId} is not configured.`,
        { serviceId, retryable: false },
      );
    }

    const fallbackId = explicitFallback ?? serviceConfig?.fallbackService;
    if (!fallbackId || fallbackId === serviceId) {
      return { primary, primaryConfig: serviceConfig };
    }
    const injectedFallback = this.injectedServices.get(fallbackId);
    if (injectedFallback) {
      return {
        primary,
        primaryConfig: serviceConfig,
        fallback: injectedFallback,
      };
    }
    const fallbackConfig = config.services[fallbackId];
    if (fallbackConfig && fallbackConfig.enabled !== true) {
      return { primary, primaryConfig: serviceConfig };
    }
    return {
      primary,
      primaryConfig: serviceConfig,
      fallback: fallbackConfig
        ? createService(fallbackId, fallbackConfig)
        : getService(fallbackId),
      fallbackConfig,
    };
  }
}

const defaultScheduler = new TranslationScheduler();

export async function translateParagraphs(
  request: TranslateParagraphsRequest,
): Promise<void> {
  await defaultScheduler.translateParagraphs(request);
}

export async function translate(
  request: TranslateMessage,
  emit: TranslateResultEmitter,
): Promise<void> {
  await defaultScheduler.translate(request, emit);
}

export function cancel(tabId: number, requestId?: string): void {
  defaultScheduler.cancel(tabId, requestId);
}

export function cancelTab(tabId: number): void {
  defaultScheduler.cancelTab(tabId);
}
