import browser from "webextension-polyfill";

import type {
  SubtitleCapture,
  SubtitleCapturePattern,
} from "../../../shared/subtitle-types";
import mainWorldScript from "./main-world?script&iife";

const CONTENT_SOURCE = "imt-subtitle-content";
const MAIN_SOURCE = "imt-subtitle-main";
const MAX_BUFFERED_CAPTURES = 50;

interface BridgeState {
  bridgeId: string;
  loaded: boolean;
  disposed: boolean;
  patterns: readonly SubtitleCapturePattern[];
  buffer: SubtitleCapture[];
  script: HTMLScriptElement | null;
  onMessage: (event: MessageEvent<unknown>) => void;
  onLoad: () => void;
  onReadyState?: () => void;
  subscriber?: (capture: SubtitleCapture) => void;
  pendingYouTubeProbe?: { videoId?: string };
}

let bridgeSequence = 0;
let earlyBridge: BridgeState | null = null;
let activeBridge: BridgeState | null = null;

function nextBridgeId(): string {
  bridgeSequence += 1;
  return `imt-bridge-${Date.now()}-${bridgeSequence}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCapture(value: unknown): value is SubtitleCapture {
  return (
    isRecord(value) &&
    typeof value.adapterId === "string" &&
    typeof value.format === "string" &&
    typeof value.url === "string" &&
    typeof value.body === "string"
  );
}

function appendScriptSafely(
  script: HTMLScriptElement,
  onDeferred?: (cleanup: () => void) => void,
): void {
  const mount = (): boolean => {
    const parent = document.head || document.documentElement;
    if (!parent) return false;
    parent.append(script);
    return true;
  };
  if (mount()) return;
  const onReady = (): void => {
    if (mount()) {
      document.removeEventListener("readystatechange", onReady);
      document.removeEventListener("DOMContentLoaded", onReady);
    }
  };
  document.addEventListener("readystatechange", onReady);
  document.addEventListener("DOMContentLoaded", onReady, { once: true });
  onDeferred?.(() => {
    document.removeEventListener("readystatechange", onReady);
    document.removeEventListener("DOMContentLoaded", onReady);
  });
}

function teardownBridge(state: BridgeState): void {
  if (state.disposed) return;
  state.disposed = true;
  if (activeBridge === state) {
    activeBridge = null;
  }
  window.removeEventListener("message", state.onMessage);
  state.script?.removeEventListener("load", state.onLoad);
  state.script?.remove();
  state.script = null;
  state.onReadyState?.();
  state.buffer.length = 0;
  state.subscriber = undefined;
  state.pendingYouTubeProbe = undefined;
  window.postMessage(
    { source: CONTENT_SOURCE, type: "dispose", bridgeId: state.bridgeId },
    "*",
  );
}

function createBridge(
  patterns: readonly SubtitleCapturePattern[],
  subscriber?: (capture: SubtitleCapture) => void,
): BridgeState {
  const script = document.createElement("script");
  script.dataset.imt = "subtitle-main";
  script.src = browser.runtime.getURL(mainWorldScript);

  const state: BridgeState = {
    bridgeId: nextBridgeId(),
    loaded: false,
    disposed: false,
    patterns,
    buffer: [],
    script,
    subscriber,
    onLoad: () => {
      if (state.disposed) {
        script.remove();
        state.script = null;
        return;
      }
      state.loaded = true;
      window.postMessage(
        {
          source: CONTENT_SOURCE,
          type: "configure",
          bridgeId: state.bridgeId,
          patterns: state.patterns,
        },
        "*",
      );
      if (state.pendingYouTubeProbe) {
        const probe = state.pendingYouTubeProbe;
        state.pendingYouTubeProbe = undefined;
        window.postMessage(
          {
            source: CONTENT_SOURCE,
            type: "probe-youtube-captions",
            bridgeId: state.bridgeId,
            videoId: probe.videoId,
          },
          "*",
        );
      }
      script.remove();
      state.script = null;
    },
    onMessage: (event: MessageEvent<unknown>) => {
      if (event.source !== window || !isRecord(event.data)) return;
      if (
        event.data.source === MAIN_SOURCE &&
        event.data.type === "captured" &&
        isCapture(event.data.capture)
      ) {
        if (state.subscriber) {
          state.subscriber(event.data.capture);
        } else {
          if (state.buffer.length >= MAX_BUFFERED_CAPTURES) {
            state.buffer.shift();
          }
          state.buffer.push(event.data.capture);
        }
      }
    },
  };

  script.addEventListener("load", state.onLoad, { once: true });
  window.addEventListener("message", state.onMessage);
  appendScriptSafely(script, (cleanup) => {
    state.onReadyState = cleanup;
  });
  return state;
}

/**
 * Inject the MAIN-world response interceptor as early as `document_start`
 * and buffer any subtitle responses captured before `initSubtitles` attaches.
 */
export function installEarlySubtitleCapture(
  patterns: readonly SubtitleCapturePattern[],
): () => void {
  if (!patterns.length) return () => undefined;
  if (earlyBridge) {
    earlyBridge.patterns = patterns;
    if (earlyBridge.loaded) {
      window.postMessage(
        {
          source: CONTENT_SOURCE,
          type: "configure",
          bridgeId: earlyBridge.bridgeId,
          patterns,
        },
        "*",
      );
    }
    return () => disposeEarlySubtitleCapture();
  }
  earlyBridge = createBridge(patterns);
  return () => disposeEarlySubtitleCapture();
}

/** Dispose any pending early subtitle bridge that was never adopted. */
export function disposeEarlySubtitleCapture(): void {
  if (!earlyBridge) return;
  const state = earlyBridge;
  earlyBridge = null;
  teardownBridge(state);
}

/** Inject and configure the MAIN-world response interceptor. */
export function installCaptureBridge(
  patterns: readonly SubtitleCapturePattern[],
  onCapture: (capture: SubtitleCapture) => void,
): () => void {
  if (!patterns.length) {
    disposeEarlySubtitleCapture();
    return () => undefined;
  }

  let state: BridgeState;
  if (earlyBridge) {
    state = earlyBridge;
    earlyBridge = null;
    state.patterns = patterns;
    state.subscriber = onCapture;
    if (state.loaded) {
      window.postMessage(
        {
          source: CONTENT_SOURCE,
          type: "configure",
          bridgeId: state.bridgeId,
          patterns,
        },
        "*",
      );
    }
    const allowedAdapters = new Set(patterns.map((p) => p.adapterId));
    const pending = state.buffer.splice(0, state.buffer.length);
    for (const capture of pending) {
      if (allowedAdapters.has(capture.adapterId)) {
        onCapture(capture);
      }
    }
  } else {
    state = createBridge(patterns, onCapture);
  }
  activeBridge = state;

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    teardownBridge(state);
  };
}

/**
 * Ask the MAIN-world bridge to perform a one-shot YouTube caption fallback
 * lookup when captions were already active before network interception attached.
 */
export function requestYouTubeCaptionProbe(videoId?: string): boolean {
  const state = activeBridge ?? earlyBridge;
  if (!state) return false;
  if (state.loaded) {
    window.postMessage(
      {
        source: CONTENT_SOURCE,
        type: "probe-youtube-captions",
        bridgeId: state.bridgeId,
        videoId,
      },
      "*",
    );
  } else {
    state.pendingYouTubeProbe = { videoId };
  }
  return true;
}
