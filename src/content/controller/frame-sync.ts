import type {
  PageCommandId,
  PageTranslationState,
} from "../../shared/j-types";

const CHANNEL = "imt:page-controller";

interface FrameCommandEnvelope {
  channel: typeof CHANNEL;
  kind: "command";
  command: PageCommandId;
}

interface FrameStateEnvelope {
  channel: typeof CHANNEL;
  kind: "state";
  frameId: string;
  state: PageTranslationState;
}

type FrameEnvelope = FrameCommandEnvelope | FrameStateEnvelope;

export interface FrameSync {
  readonly isTop: boolean;
  broadcast(command: PageCommandId): void;
  report(state: PageTranslationState): void;
  pruneDisconnected(frameStates: Map<string, PageTranslationState>): boolean;
  dispose(): void;
}

function isEnvelope(value: unknown): value is FrameEnvelope {
  return (
    typeof value === "object" &&
    value !== null &&
    "channel" in value &&
    value.channel === CHANNEL &&
    "kind" in value
  );
}

export function frameHasEnoughText(doc: Document, minimum = 50): boolean {
  const length = (doc.body?.textContent ?? "").replace(/\s+/g, " ").trim().length;
  return length >= Math.max(0, minimum);
}

function collectChildIframes(root: Document | ShadowRoot): HTMLIFrameElement[] {
  const frames: HTMLIFrameElement[] = [];
  const seen = new Set<HTMLIFrameElement>();

  const visit = (node: ParentNode): void => {
    for (const frame of node.querySelectorAll("iframe")) {
      if (!seen.has(frame)) {
        seen.add(frame);
        frames.push(frame);
      }
    }
    for (const element of node.querySelectorAll("*")) {
      if (element.shadowRoot) {
        visit(element.shadowRoot);
      }
    }
  };

  visit(root);
  return frames;
}

export function createFrameSync(
  win: Window,
  onCommand: (command: PageCommandId) => void,
  onFrameState?: (frameId: string, state: PageTranslationState) => void,
): FrameSync {
  const isTop = win.top === win;
  const frameId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const frameSources = new Map<string, Window>();

  const broadcastToChildren = (command: PageCommandId): void => {
    const message: FrameCommandEnvelope = {
      channel: CHANNEL,
      kind: "command",
      command,
    };
    const doc = win.document;
    if (!doc) return;
    for (const frame of collectChildIframes(doc)) {
      try {
        frame.contentWindow?.postMessage(message, "*");
      } catch {
        // Ignore inaccessible child frames.
      }
    }
  };

  const listener = (event: MessageEvent<unknown>): void => {
    if (!isEnvelope(event.data)) return;
    if (
      !isTop &&
      event.data.kind === "command" &&
      event.source != null &&
      (event.source === win.parent || event.source === win.top)
    ) {
      onCommand(event.data.command);
      broadcastToChildren(event.data.command);
    } else if (isTop && event.data.kind === "state") {
      if (event.source && "closed" in event.source) {
        frameSources.set(event.data.frameId, event.source as Window);
      }
      onFrameState?.(event.data.frameId, event.data.state);
    }
  };
  win.addEventListener("message", listener);

  return {
    isTop,
    broadcast(command) {
      if (!isTop) return;
      broadcastToChildren(command);
    },
    report(state) {
      if (isTop) return;
      const message: FrameStateEnvelope = { channel: CHANNEL, kind: "state", frameId, state };
      win.top?.postMessage(message, "*");
    },
    pruneDisconnected(frameStates) {
      let pruned = false;
      for (const [id, sourceWin] of [...frameSources.entries()]) {
        let isClosed = false;
        try {
          isClosed = Boolean(sourceWin.closed);
        } catch {
          isClosed = true;
        }
        if (isClosed) {
          frameSources.delete(id);
          if (frameStates.delete(id)) pruned = true;
        }
      }
      return pruned;
    },
    dispose() {
      frameSources.clear();
      win.removeEventListener("message", listener);
    },
  };
}
