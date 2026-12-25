import { beforeEach, describe, expect, it, vi } from "vitest";

const portState = vi.hoisted(() => ({
  messageListener: undefined as ((message: unknown) => void) | undefined,
  disconnectListener: undefined as (() => void) | undefined,
}));

const rawPort = vi.hoisted(() => ({
  name: "imt:translate",
  sender: { tab: { id: 4 } },
  postMessage: vi.fn(),
  disconnect: vi.fn(),
  onMessage: {
    addListener: vi.fn((listener) => {
      portState.messageListener = listener;
    }),
    removeListener: vi.fn(),
  },
  onDisconnect: {
    addListener: vi.fn((listener) => {
      portState.disconnectListener = listener;
    }),
    removeListener: vi.fn(),
  },
}));

const browserMock = vi.hoisted(() => ({
  runtime: {
    connect: vi.fn(() => rawPort),
    onConnect: { addListener: vi.fn(), removeListener: vi.fn() },
  },
  tabs: { sendMessage: vi.fn() },
}));

vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import { PdfTranslationClient } from "../../src/pdf/translation";

beforeEach(() => {
  rawPort.postMessage.mockReset();
  rawPort.disconnect.mockReset();
  portState.messageListener = undefined;
});

describe("PdfTranslationClient", () => {
  it("uses the shared translate port, sets priority on message and paragraphs, and forwards streamed results", () => {
    const onResult = vi.fn();
    const client = new PdfTranslationClient(onResult);
    const requestId = client.translate({
      paragraphs: [{ id: "pdf-1-1-1", text: "Hello" }],
      from: "en",
      to: "zh-CN",
      service: "google",
      pageNumber: 1,
    });

    expect(rawPort.postMessage).toHaveBeenCalledWith({
      type: "translate",
      requestId,
      paragraphs: [{ id: "pdf-1-1-1", text: "Hello", priority: "viewport" }],
      from: "en",
      to: "zh-CN",
      service: "google",
      glossary: undefined,
      context: undefined,
      priority: "viewport",
    });

    const preloadId = client.translate({
      paragraphs: [{ id: "pdf-1-2-1", text: "World" }],
      from: "en",
      to: "zh-CN",
      service: "google",
      pageNumber: 2,
      priority: "normal",
    });

    expect(rawPort.postMessage).toHaveBeenCalledWith({
      type: "translate",
      requestId: preloadId,
      paragraphs: [{ id: "pdf-1-2-1", text: "World", priority: "normal" }],
      from: "en",
      to: "zh-CN",
      service: "google",
      glossary: undefined,
      context: undefined,
      priority: "normal",
    });

    portState.messageListener?.({
      type: "translateResult",
      requestId,
      results: [{ id: "pdf-1-1-1", text: "你好" }],
      done: true,
    });
    expect(onResult).toHaveBeenCalledWith(
      [{ id: "pdf-1-1-1", text: "你好" }],
      true,
    );
    client.dispose();
    expect(rawPort.disconnect).toHaveBeenCalledOnce();
  });

  it("cancels pending requests outside keepPages and returns only unfulfilled cancelled paragraph IDs", () => {
    const onResult = vi.fn();
    const client = new PdfTranslationClient(onResult);

    const reqPage1 = client.translate({
      paragraphs: [
        { id: "p1#0", text: "First" },
        { id: "p1#1", text: "Second" },
      ],
      from: "en",
      to: "zh-CN",
      pageNumber: 1,
      priority: "viewport",
    });

    const reqPage2 = client.translate({
      paragraphs: [{ id: "p2#0", text: "Page two" }],
      from: "en",
      to: "zh-CN",
      pageNumber: 2,
      priority: "normal",
    });

    const reqPage8 = client.translate({
      paragraphs: [{ id: "p8#0", text: "Page eight" }],
      from: "en",
      to: "zh-CN",
      pageNumber: 8,
      priority: "viewport",
    });

    // Fulfill p1#0 partially before jumping away from page 1.
    portState.messageListener?.({
      type: "translateResult",
      requestId: reqPage1,
      results: [{ id: "p1#0", text: "第一段" }],
      done: false,
    });

    rawPort.postMessage.mockClear();

    const cancelledIds = client.cancelOutsidePages(new Set([8, 9, 10]));
    expect(cancelledIds).toEqual(["p1#1", "p2#0"]);
    expect(rawPort.postMessage).toHaveBeenCalledTimes(2);
    expect(rawPort.postMessage).toHaveBeenCalledWith({
      type: "cancel",
      requestId: reqPage1,
    });
    expect(rawPort.postMessage).toHaveBeenCalledWith({
      type: "cancel",
      requestId: reqPage2,
    });

    // Page 8 remains active and receives its result cleanly.
    portState.messageListener?.({
      type: "translateResult",
      requestId: reqPage8,
      results: [{ id: "p8#0", text: "第八页" }],
      done: true,
    });
    expect(onResult).toHaveBeenLastCalledWith(
      [{ id: "p8#0", text: "第八页" }],
      true,
    );

    client.dispose();
  });

  it("synthesizes retryable ABORTED errors for unfulfilled remaining IDs when done: true arrives early", () => {
    const onResult = vi.fn();
    const client = new PdfTranslationClient(onResult);

    const requestId = client.translate({
      paragraphs: [
        { id: "p1#0", text: "Alpha" },
        { id: "p1#1", text: "Beta" },
      ],
      from: "en",
      to: "zh-CN",
      pageNumber: 1,
    });

    portState.messageListener?.({
      type: "translateResult",
      requestId,
      results: [{ id: "p1#0", text: "阿尔法" }],
      done: true,
    });

    expect(onResult).toHaveBeenCalledWith(
      [
        { id: "p1#0", text: "阿尔法" },
        {
          id: "p1#1",
          error: {
            code: "ABORTED",
            message: "Translation incomplete",
            retryable: true,
          },
        },
      ],
      true,
    );

    client.dispose();
  });

  it("does not reconnect or re-send cancelled translate requests when cancelAll / cancelOutsidePages runs while disconnected", () => {
    vi.useFakeTimers();
    try {
      const onResult = vi.fn();
      const client = new PdfTranslationClient(onResult);
      browserMock.runtime.connect.mockClear();

      client.translate({
        paragraphs: [{ id: "p1#0", text: "Page one" }],
        from: "en",
        to: "zh-CN",
        pageNumber: 1,
      });
      client.translate({
        paragraphs: [{ id: "p2#0", text: "Page two" }],
        from: "en",
        to: "zh-CN",
        pageNumber: 2,
      });

      rawPort.postMessage.mockClear();

      // Simulate BFCache / worker port disconnect.
      portState.disconnectListener?.();

      // Cancel page 1 while disconnected, then cancelAll while still disconnected.
      const cancelled = client.cancelOutsidePages(new Set([2]));
      expect(cancelled).toEqual(["p1#0"]);
      client.cancelAll();

      // Neither cancel call may eagerly reconnect or re-send any translate message!
      expect(browserMock.runtime.connect).not.toHaveBeenCalled();
      expect(rawPort.postMessage).not.toHaveBeenCalled();

      // Even after the 250ms scheduled reconnect fires, 0 translate messages are re-sent.
      vi.advanceTimersByTime(300);
      expect(rawPort.postMessage).not.toHaveBeenCalled();

      client.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
