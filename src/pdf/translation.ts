import {
  connectTranslatePort,
  type ContentTranslatePort,
  type ParagraphTranslationResult,
  type TranslatePortMessage,
  type TranslateResultMessage,
} from "../shared/messages";
import type {
  ConcretePromptPresetId,
  GlossaryEntry,
  LangCode,
  TranslateParagraph,
  TranslationContext,
} from "../shared/types";

const RECONNECT_DELAY_MS = 250;

export interface PdfTranslationRequest {
  paragraphs: TranslateParagraph[];
  from: LangCode;
  to: LangCode;
  service?: string;
  glossary?: GlossaryEntry[];
  context?: TranslationContext;
  promptPreset?: ConcretePromptPresetId;
  pageNumber?: number;
  priority?: "viewport" | "normal";
}

interface PendingRequest {
  message: TranslatePortMessage;
  remaining: Set<string>;
  pageNumber?: number;
}

type ResultHandler = (
  results: ParagraphTranslationResult[],
  done: boolean,
) => void;

/** Streaming translation client used by the extension PDF reader tab. */
export class PdfTranslationClient {
  private port?: ContentTranslatePort;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private sequence = 0;
  private disposed = false;
  private readonly requests = new Map<string, PendingRequest>();

  constructor(private readonly onResult: ResultHandler) {
    this.connect();
  }

  translate(request: PdfTranslationRequest): string | undefined {
    if (!request.paragraphs.length || this.disposed) return undefined;
    const requestId = `pdf-${Date.now().toString(36)}-${++this.sequence}`;
    const priority = request.priority ?? "viewport";
    const paragraphs = request.paragraphs.map((paragraph) => ({
      ...paragraph,
      priority: paragraph.priority ?? priority,
    }));
    const message: TranslatePortMessage = {
      type: "translate",
      requestId,
      paragraphs,
      from: request.from,
      to: request.to,
      service: request.service,
      glossary: request.glossary,
      context: request.context,
      ...(request.promptPreset ? { promptPreset: request.promptPreset } : {}),
      priority,
    };
    this.requests.set(requestId, {
      message,
      remaining: new Set(paragraphs.map(({ id }) => id)),
      pageNumber: request.pageNumber,
    });
    this.post(message);
    return requestId;
  }

  cancelOutsidePages(keepPages: ReadonlySet<number>): string[] {
    const cancelledIds: string[] = [];
    for (const [requestId, pending] of this.requests.entries()) {
      if (
        pending.pageNumber === undefined ||
        !keepPages.has(pending.pageNumber)
      ) {
        for (const id of pending.remaining) {
          cancelledIds.push(id);
        }
        this.requests.delete(requestId);
        this.postCancelIfConnected(requestId);
      }
    }
    return cancelledIds;
  }

  cancelAll(): void {
    const requestIds = Array.from(this.requests.keys());
    this.requests.clear();
    for (const requestId of requestIds) {
      this.postCancelIfConnected(requestId);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.cancelAll();
    if (this.reconnectTimer !== undefined) clearTimeout(this.reconnectTimer);
    this.port?.disconnect();
    this.port = undefined;
  }

  private connect(): void {
    if (this.disposed || this.port) return;
    try {
      const port = connectTranslatePort();
      this.port = port;
      port.onMessage((message) => this.handleMessage(message));
      port.onDisconnect(() => {
        if (this.port !== port) return;
        this.port = undefined;
        this.scheduleReconnect();
      });
      for (const request of this.requests.values()) {
        const paragraphs = request.message.paragraphs.filter(({ id }) =>
          request.remaining.has(id),
        );
        if (paragraphs.length) {
          port.postMessage({ ...request.message, paragraphs });
        }
      }
    } catch {
      this.port = undefined;
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer !== undefined) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.connect();
    }, RECONNECT_DELAY_MS);
  }

  private postCancelIfConnected(requestId: string): void {
    if (!this.port || !requestId) return;
    try {
      this.port.postMessage({ type: "cancel", requestId });
    } catch {
      this.port = undefined;
      this.scheduleReconnect();
    }
  }

  private post(
    message: Parameters<ContentTranslatePort["postMessage"]>[0],
  ): void {
    if (message.type === "cancel") {
      this.postCancelIfConnected(message.requestId ?? "");
      return;
    }
    if (!this.port) {
      this.connect();
      return;
    }
    try {
      this.port.postMessage(message);
    } catch {
      this.port = undefined;
      this.scheduleReconnect();
    }
  }

  private handleMessage(message: TranslateResultMessage): void {
    const request = this.requests.get(message.requestId);
    if (!request) return;
    for (const result of message.results) request.remaining.delete(result.id);

    let deliveredResults = message.results;
    if (message.done && request.remaining.size > 0) {
      const syntheticErrors: ParagraphTranslationResult[] = [];
      for (const unfulfilledId of request.remaining) {
        syntheticErrors.push({
          id: unfulfilledId,
          error: {
            code: "ABORTED",
            message: "Translation incomplete",
            retryable: true,
          },
        });
      }
      request.remaining.clear();
      deliveredResults = [...message.results, ...syntheticErrors];
    }

    this.onResult(deliveredResults, message.done);
    if (message.done || !request.remaining.size) {
      this.requests.delete(message.requestId);
    }
  }
}
