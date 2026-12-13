import { afterEach, describe, expect, it, vi } from "vitest";

import { observeMutations } from "../../src/content/observe/mutation";
import { onUrlChange } from "../../src/content/observe/url-change";

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("observeMutations", () => {
  it("ignores extension nodes and debounces ordinary additions", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<main></main>";
    const root = document.querySelector("main")!;
    const onChanged = vi.fn();
    const stop = observeMutations(root, onChanged, { debounceMs: 100 });

    const ownNode = document.createElement("font");
    ownNode.dataset.imt = "target";
    root.append(ownNode);
    ownNode.append("ignored");
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(100);
    expect(onChanged).not.toHaveBeenCalled();

    const first = document.createElement("p");
    const second = document.createElement("p");
    root.append(first);
    root.append(second);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(99);
    expect(onChanged).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onChanged).toHaveBeenCalledOnce();
    expect(onChanged).toHaveBeenCalledWith([first, second]);

    stop();
  });

  it("ignores configured subtrees and character changes inside extension nodes", async () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      "<main><section class='ticker'>old</section><font data-imt='target'>old</font><p>old</p></main>";
    const root = document.querySelector("main")!;
    const onChanged = vi.fn();
    const stop = observeMutations(root, onChanged, {
      debounceMs: 100,
      excludeSelectors: [".ticker"],
    });

    document.querySelector(".ticker")!.firstChild!.textContent = "new";
    document.querySelector('[data-imt="target"]')!.firstChild!.textContent =
      "new";
    const sourceText = document.querySelector("p")!.firstChild!;
    sourceText.textContent = "new";
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(100);

    expect(onChanged).toHaveBeenCalledOnce();
    expect(onChanged).toHaveBeenCalledWith([sourceText]);
    stop();
  });

  it("coalesces a changed subtree to its highest pending node", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<main></main>";
    const root = document.querySelector("main")!;
    const onChanged = vi.fn();
    const stop = observeMutations(root, onChanged);
    const parent = document.createElement("section");
    const child = document.createElement("p");

    root.append(parent);
    parent.append(child);
    child.append("new");
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(100);

    expect(onChanged).toHaveBeenCalledWith([parent]);
    stop();
  });

  it("delays monotonically growing streaming text until stable while keeping static additions fast", async () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      "<main><div id='feed'></div><p id='ai'>Hello</p></main>";
    const root = document.querySelector("main")!;
    const feed = document.querySelector("#feed")!;
    const ai = document.querySelector("#ai")!;
    const onChanged = vi.fn();
    const stop = observeMutations(root, onChanged, {
      debounceMs: 100,
      streamingStableMs: 800,
    });

    // Chunk 1 -> starts fast debounce (100ms).
    ai.firstChild!.nodeValue = "Hello world";
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(50);

    // Chunk 2 arrives within 1500ms with greater length -> enters streaming stability window (800ms).
    ai.firstChild!.nodeValue = "Hello world from";
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(100);
    // Must NOT have flushed at the 100ms debounce mark while streaming!
    expect(onChanged).not.toHaveBeenCalled();

    // Newly appended static post in infinite scroll still flushes at fast 100ms debounce!
    const staticPost = document.createElement("article");
    staticPost.textContent = "A newly appended static post in the feed.";
    feed.append(staticPost);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(100);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenLastCalledWith([staticPost]);

    // Chunk 3 resets the 800ms streaming timer.
    ai.firstChild!.nodeValue = "Hello world from AI assistant.";
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(799);
    expect(onChanged).toHaveBeenCalledTimes(1);

    // 800ms after final chunk -> flushes ONCE with the stabilized container.
    await vi.advanceTimersByTimeAsync(1);
    expect(onChanged).toHaveBeenCalledTimes(2);
    expect(onChanged).toHaveBeenLastCalledWith([ai]);

    stop();
  });

  it("marks rapidly oscillating small-delta clocks/counters with data-imt-dynamic-skip", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<main><span id='clock'>12:00:00</span></main>";
    const root = document.querySelector("main")!;
    const clock = document.querySelector("#clock")!;
    const onChanged = vi.fn();
    const stop = observeMutations(root, onChanged, {
      debounceMs: 100,
      streamingStableMs: 800,
    });

    const ticks = [
      "12:00:01",
      "12:00:02",
      "12:00:03",
      "12:00:04",
      "12:00:05",
      "12:00:06",
    ];
    for (const tick of ticks) {
      clock.firstChild!.nodeValue = tick;
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(500);
    }

    expect(clock.getAttribute("data-imt-dynamic-skip")).toBe("true");
    const callsAfterFlag = onChanged.mock.calls.length;

    // Subsequent ticks must be ignored completely.
    clock.firstChild!.nodeValue = "12:00:07";
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(1000);
    expect(onChanged).toHaveBeenCalledTimes(callsAfterFlag);

    stop();
  });

  it("marks 1Hz (1005ms interval with timer jitter) live counters with data-imt-dynamic-skip", async () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      "<main><span id='countdown'>Remaining: 01:00</span></main>";
    const root = document.querySelector("main")!;
    const countdown = document.querySelector("#countdown")!;
    const onChanged = vi.fn();
    const stop = observeMutations(root, onChanged, {
      debounceMs: 100,
      streamingStableMs: 800,
    });

    const ticks = [
      "Remaining: 00:59",
      "Remaining: 00:58",
      "Remaining: 00:57",
      "Remaining: 00:56",
      "Remaining: 00:55",
      "Remaining: 00:54",
    ];
    for (const tick of ticks) {
      countdown.firstChild!.nodeValue = tick;
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(1005);
    }

    expect(countdown.getAttribute("data-imt-dynamic-skip")).toBe("true");
    const callsAfterFlag = onChanged.mock.calls.length;

    countdown.firstChild!.nodeValue = "Remaining: 00:53";
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(1005);
    expect(onChanged).toHaveBeenCalledTimes(callsAfterFlag);

    stop();
  });

  it("extends stability wait when aiStreamingSelectors match a live indicator", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <main>
        <div id="claude-turn" data-is-streaming="true"><p id="reply">Hello</p></div>
      </main>
      <div id="composer"><button data-testid="stop-button">Stop</button></div>`;
    const root = document.querySelector("main")!;
    const turn = document.querySelector("#claude-turn")!;
    const reply = document.querySelector("#reply")!;
    const stopButton = document.querySelector('[data-testid="stop-button"]')!;
    const onChanged = vi.fn();
    const stop = observeMutations(root, onChanged, {
      debounceMs: 100,
      streamingStableMs: 800,
      aiStreamingSelectors: ['[data-is-streaming="true"]', '[data-testid="stop-button"]'],
    });

    reply.firstChild!.nodeValue = "Hello world streaming response";
    await Promise.resolve();
    // Must not fire at normal 100ms debounce or 800ms standard streaming window while indicator is active.
    await vi.advanceTimersByTimeAsync(1200);
    expect(onChanged).not.toHaveBeenCalled();

    // Once streaming indicator clears, the next stability check flushes cleanly.
    turn.setAttribute("data-is-streaming", "false");
    stopButton.remove();
    await vi.advanceTimersByTimeAsync(500);
    expect(onChanged).toHaveBeenCalledOnce();
    expect(onChanged).toHaveBeenLastCalledWith([reply]);

    stop();
  });

  it("detects base URL changes during mutation batches as a cross-world SPA fallback", async () => {
    vi.useFakeTimers();
    const originalPath = window.location.pathname + window.location.search;
    document.body.innerHTML = "<main></main>";
    const root = document.querySelector("main")!;
    const onChanged = vi.fn();
    const onMutUrl = vi.fn();
    const onUrl = vi.fn();
    const stopUrl = onUrlChange(onUrl, 50);
    const stopMut = observeMutations(root, onChanged, {
      debounceMs: 50,
      onUrlChange: onMutUrl,
    });

    try {
      // Simulate MAIN-world pushState bypassing isolated-world history patch.
      History.prototype.pushState.call(window.history, {}, "", "/spa-mutated-route");
      const p = document.createElement("p");
      p.textContent = "New route content";
      root.append(p);
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(60);

      expect(onMutUrl).toHaveBeenCalledWith(expect.stringContaining("/spa-mutated-route"));
      expect(onUrl).toHaveBeenCalledWith(expect.stringContaining("/spa-mutated-route"));
    } finally {
      stopMut();
      stopUrl();
      History.prototype.replaceState.call(window.history, {}, "", originalPath || "/");
    }
  });

  it("ignores mutations inside [data-byok] and [data-byok-spinner] extension overlays", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "<main></main>";
    const root = document.querySelector("main")!;
    const onChanged = vi.fn();
    const stop = observeMutations(root, onChanged, { debounceMs: 50 });

    const byokEl = document.createElement("div");
    byokEl.setAttribute("data-byok", "live-caption-tr");
    byokEl.textContent = "Caption overlay";
    const spinner = document.createElement("span");
    spinner.setAttribute("data-byok-spinner", "1");
    spinner.textContent = "Loading";
    root.append(byokEl, spinner);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(100);

    expect(onChanged).not.toHaveBeenCalled();
    stop();
  });
});
