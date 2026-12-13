import type {
  SubtitleCapture,
  SubtitleCapturePattern,
} from "../../../shared/subtitle-types";

const CONTENT_SOURCE = "imt-subtitle-content";
const MAIN_SOURCE = "imt-subtitle-main";
const INSTALLATION_KEY = "__imtSubtitleInterceptorDispose";
const MAX_CAPTURE_CHARS = 8_000_000;

interface CompiledPattern {
  definition: SubtitleCapturePattern;
  regex: RegExp;
}

type InterceptorWindow = Window &
  typeof globalThis & {
    [INSTALLATION_KEY]?: () => void;
  };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function compileCapturePatterns(
  patterns: readonly SubtitleCapturePattern[],
): CompiledPattern[] {
  return patterns.flatMap((definition) => {
    try {
      return [{ definition, regex: new RegExp(definition.urlPattern, "i") }];
    } catch {
      return [];
    }
  });
}

export function matchCapturePatterns(
  url: string,
  patterns: readonly CompiledPattern[],
): SubtitleCapturePattern[] {
  return patterns.flatMap(({ definition, regex }) =>
    regex.test(url) ? [definition] : [],
  );
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string" || input instanceof URL) return String(input);
  return input.url;
}

function resolveUrl(rawUrl: string, baseHref: string): string {
  if (!rawUrl) return "";
  try {
    return new URL(rawUrl, baseHref).href;
  } catch {
    return rawUrl;
  }
}

/** Install a non-blocking fetch/XHR subtitle response tap in the page world. */
export function installMainWorldInterceptor(
  pageWindow: InterceptorWindow = window as InterceptorWindow,
): () => void {
  const installed = pageWindow[INSTALLATION_KEY];
  if (installed) return installed;

  let patterns: CompiledPattern[] = [];
  let activeBridgeId: string | undefined;
  let disposed = false;
  const postCaptures = (url: string, body: string): void => {
    if (disposed || !body || body.length > MAX_CAPTURE_CHARS) return;
    for (const pattern of matchCapturePatterns(url, patterns)) {
      const capture: SubtitleCapture = {
        adapterId: pattern.adapterId,
        format: pattern.format,
        url,
        body,
      };
      pageWindow.postMessage(
        { source: MAIN_SOURCE, type: "captured", capture },
        "*",
      );
    }
  };

  const onMessage = (event: MessageEvent<unknown>): void => {
    if (event.source !== pageWindow || !isRecord(event.data)) return;
    if (event.data.source !== CONTENT_SOURCE) return;
    const incomingBridgeId =
      typeof event.data.bridgeId === "string" && event.data.bridgeId
        ? event.data.bridgeId
        : undefined;
    if (event.data.type === "dispose") {
      if (activeBridgeId && incomingBridgeId && incomingBridgeId !== activeBridgeId) {
        return;
      }
      dispose();
      return;
    }
    if (
      event.data.type !== "configure" ||
      !Array.isArray(event.data.patterns)
    ) {
      return;
    }
    if (incomingBridgeId) {
      activeBridgeId = incomingBridgeId;
    }
    patterns = compileCapturePatterns(
      event.data.patterns.filter(
        (value): value is SubtitleCapturePattern =>
          isRecord(value) &&
          typeof value.adapterId === "string" &&
          typeof value.urlPattern === "string" &&
          typeof value.format === "string",
      ),
    );
  };
  pageWindow.addEventListener("message", onMessage);

  const originalFetch = pageWindow.fetch;
  const patchedFetch: typeof pageWindow.fetch = async (input, init) => {
    const resolvedUrl = resolveUrl(
      requestUrl(input),
      pageWindow.location.href,
    );
    const response = await Reflect.apply(originalFetch, pageWindow, [
      input,
      init,
    ]);
    if (response.ok) {
      const effectiveUrl = resolveUrl(
        response.url || resolvedUrl,
        pageWindow.location.href,
      );
      if (matchCapturePatterns(effectiveUrl, patterns).length) {
        void response
          .clone()
          .text()
          .then((body) => postCaptures(effectiveUrl, body))
          .catch(() => undefined);
      }
    }
    return response;
  };
  if (typeof originalFetch === "function") pageWindow.fetch = patchedFetch;

  const xhrPrototype = pageWindow.XMLHttpRequest.prototype;
  const originalOpen = xhrPrototype.open;
  const originalSend = xhrPrototype.send;
  const urls = new WeakMap<XMLHttpRequest, string>();

  const patchedOpen: typeof xhrPrototype.open = function (
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    async = true,
    username?: string | null,
    password?: string | null,
  ): void {
    urls.set(this, resolveUrl(String(url), pageWindow.location.href));
    Reflect.apply(originalOpen, this, [method, url, async, username, password]);
  };
  const patchedSend: typeof xhrPrototype.send = function (
    this: XMLHttpRequest,
    body?: XMLHttpRequestBodyInit | Document | null,
  ): void {
    const url = urls.get(this) ?? "";
    if (matchCapturePatterns(url, patterns).length) {
      this.addEventListener(
        "load",
        () => {
          if (this.status < 200 || this.status >= 300) return;
          const effectiveUrl = resolveUrl(
            this.responseURL || url,
            pageWindow.location.href,
          );
          try {
            if (this.responseType === "" || this.responseType === "text") {
              if (typeof this.responseText === "string") {
                postCaptures(effectiveUrl, this.responseText);
              }
            } else if (this.responseType === "json") {
              if (this.response !== null && this.response !== undefined) {
                postCaptures(effectiveUrl, JSON.stringify(this.response));
              }
            } else if (this.responseType === "arraybuffer") {
              const res: unknown = this.response;
              if (
                res instanceof ArrayBuffer ||
                ArrayBuffer.isView(res) ||
                Object.prototype.toString.call(res) === "[object ArrayBuffer]"
              ) {
                const view = ArrayBuffer.isView(res)
                  ? new Uint8Array(res.buffer, res.byteOffset, res.byteLength)
                  : new Uint8Array(res as ArrayBuffer);
                const decoded = new TextDecoder("utf-8").decode(view);
                postCaptures(effectiveUrl, decoded);
              }
            } else if (this.responseType === "blob") {
              const blob = this.response as Blob | null;
              if (blob && typeof blob.text === "function") {
                void blob
                  .text()
                  .then((text) => postCaptures(effectiveUrl, text))
                  .catch(() => undefined);
              }
            }
          } catch {
            // Cross-origin or unreadable XHR responses may not expose text.
          }
        },
        { once: true },
      );
    }
    Reflect.apply(originalSend, this, [body]);
  };
  xhrPrototype.open = patchedOpen;
  xhrPrototype.send = patchedSend;

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    pageWindow.removeEventListener("message", onMessage);
    if (pageWindow.fetch === patchedFetch) pageWindow.fetch = originalFetch;
    if (xhrPrototype.open === patchedOpen) xhrPrototype.open = originalOpen;
    if (xhrPrototype.send === patchedSend) xhrPrototype.send = originalSend;
    delete pageWindow[INSTALLATION_KEY];
  }

  pageWindow[INSTALLATION_KEY] = dispose;
  return dispose;
}
