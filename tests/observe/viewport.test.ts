import { afterEach, describe, expect, it, vi } from "vitest";

import { observeViewport } from "../../src/content/observe/viewport";

class FakeIntersectionObserver {
  static instance: FakeIntersectionObserver;

  readonly observed = new Set<Element>();
  readonly callback: IntersectionObserverCallback;
  readonly options?: IntersectionObserverInit;
  disconnected = false;

  constructor(
    callback: IntersectionObserverCallback,
    options?: IntersectionObserverInit,
  ) {
    this.callback = callback;
    this.options = options;
    FakeIntersectionObserver.instance = this;
  }

  observe(element: Element): void {
    this.observed.add(element);
  }

  unobserve(element: Element): void {
    this.observed.delete(element);
  }

  disconnect(): void {
    this.disconnected = true;
    this.observed.clear();
  }

  intersect(...elements: Element[]): void {
    this.callback(
      elements.map(
        (target) =>
          ({
            isIntersecting: true,
            target,
          }) as IntersectionObserverEntry,
      ),
      this as unknown as IntersectionObserver,
    );
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("observeViewport", () => {
  it("observes, batches visible ids, and supports add/remove/disconnect", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "IntersectionObserver",
      FakeIntersectionObserver as unknown as typeof IntersectionObserver,
    );
    vi.stubGlobal("requestIdleCallback", undefined);
    document.body.innerHTML =
      "<p id='one'></p><p id='two'></p><p id='three'></p>";
    const one = document.querySelector("#one")!;
    const two = document.querySelector("#two")!;
    const three = document.querySelector("#three")!;
    const onVisible = vi.fn();

    const viewport = observeViewport(
      [
        { id: "p1", container: one },
        { id: "p2", container: two },
      ],
      onVisible,
    );
    const fake = FakeIntersectionObserver.instance;
    expect(fake.options?.rootMargin).toBe("100%");
    expect(fake.observed).toEqual(new Set([one, two]));

    fake.intersect(one, two);
    await vi.advanceTimersByTimeAsync(99);
    expect(onVisible).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onVisible).toHaveBeenCalledWith(["p1", "p2"]);

    viewport.add(three, "p3");
    expect(fake.observed.has(three)).toBe(true);
    viewport.remove(three);
    expect(fake.observed.has(three)).toBe(false);

    viewport.disconnect();
    expect(fake.disconnected).toBe(true);
  });

  it("uses requestIdleCallback when the page provides it", () => {
    vi.stubGlobal(
      "IntersectionObserver",
      FakeIntersectionObserver as unknown as typeof IntersectionObserver,
    );
    let idleCallback: IdleRequestCallback | undefined;
    const cancelIdleCallback = vi.fn();
    vi.stubGlobal(
      "requestIdleCallback",
      vi.fn((callback: IdleRequestCallback) => {
        idleCallback = callback;
        return 7;
      }),
    );
    vi.stubGlobal("cancelIdleCallback", cancelIdleCallback);
    document.body.innerHTML = "<p id='a'></p><p id='b'></p>";
    const container = document.querySelector("#a")!;
    const second = document.querySelector("#b")!;
    const onVisible = vi.fn();
    const viewport = observeViewport(
      [
        { id: "p1", container },
        { id: "p2", container: second },
      ],
      onVisible,
    );

    FakeIntersectionObserver.instance.intersect(container);
    expect(globalThis.requestIdleCallback).toHaveBeenCalledWith(
      expect.any(Function),
      { timeout: 100 },
    );
    idleCallback?.({ didTimeout: false, timeRemaining: () => 10 });
    expect(onVisible).toHaveBeenCalledWith(["p1"]);

    // Intersecting an already-unobserved element must not re-fire or leak.
    FakeIntersectionObserver.instance.intersect(container);
    expect(globalThis.requestIdleCallback).toHaveBeenCalledTimes(1);

    FakeIntersectionObserver.instance.intersect(second);
    viewport.disconnect();
    expect(cancelIdleCallback).toHaveBeenCalledWith(7);
  });

  it("observes and emits every paragraph id sharing one container", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "IntersectionObserver",
      FakeIntersectionObserver as unknown as typeof IntersectionObserver,
    );
    vi.stubGlobal("requestIdleCallback", undefined);
    document.body.innerHTML = "<div id='shared'>Line 1<br>Line 2</div>";
    const shared = document.querySelector("#shared")!;
    const onVisible = vi.fn();

    const viewport = observeViewport(
      [
        { id: "p1", container: shared },
        { id: "p2", container: shared },
      ],
      onVisible,
    );

    FakeIntersectionObserver.instance.intersect(shared);
    await vi.advanceTimersByTimeAsync(100);
    expect(onVisible).toHaveBeenCalledWith(["p1", "p2"]);
    expect(FakeIntersectionObserver.instance.observed.has(shared)).toBe(false);

    viewport.disconnect();
  });

  it("prunes disconnected containers and clears their pending visible ids", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "IntersectionObserver",
      FakeIntersectionObserver as unknown as typeof IntersectionObserver,
    );
    vi.stubGlobal("requestIdleCallback", undefined);
    document.body.innerHTML = "<p id='keep'></p><p id='gone'></p>";
    const keep = document.querySelector("#keep")!;
    const gone = document.querySelector("#gone")!;
    const onVisible = vi.fn();

    const viewport = observeViewport(
      [
        { id: "p-keep", container: keep },
        { id: "p-gone", container: gone },
      ],
      onVisible,
    );
    const fake = FakeIntersectionObserver.instance;
    expect(fake.observed.has(gone)).toBe(true);

    gone.remove();
    expect(viewport.pruneDisconnected()).toBe(1);
    expect(fake.observed.has(gone)).toBe(false);
    expect(fake.observed.has(keep)).toBe(true);

    fake.intersect(keep);
    await vi.advanceTimersByTimeAsync(100);
    expect(onVisible).toHaveBeenCalledWith(["p-keep"]);

    viewport.disconnect();
  });

  it("climbs display:contents wrappers to the nearest observable ancestor and triggers immediately if none exists", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "IntersectionObserver",
      FakeIntersectionObserver as unknown as typeof IntersectionObserver,
    );
    vi.stubGlobal("requestIdleCallback", undefined);
    document.body.innerHTML = `
      <section id="host"><div id="contents-wrap" style="display: contents">Text</div></section>`;
    const host = document.querySelector("#host")!;
    const contentsWrap = document.querySelector("#contents-wrap")!;
    const onVisible = vi.fn();

    const viewport = observeViewport(
      [{ id: "p-contents", container: contentsWrap }],
      onVisible,
    );
    const fake = FakeIntersectionObserver.instance;
    expect(fake.observed.has(contentsWrap)).toBe(false);
    expect(fake.observed.has(host)).toBe(true);

    fake.intersect(host);
    await vi.advanceTimersByTimeAsync(100);
    expect(onVisible).toHaveBeenCalledWith(["p-contents"]);

    // Detached display:contents element with no observable ancestor triggers immediately.
    const orphan = document.createElement("div");
    orphan.style.display = "contents";
    viewport.add(["p-orphan", orphan]);
    await vi.advanceTimersByTimeAsync(100);
    expect(onVisible).toHaveBeenLastCalledWith(["p-orphan"]);

    viewport.disconnect();
  });

  it("observes parent <select> for <option> elements inside closed dropdowns", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "IntersectionObserver",
      FakeIntersectionObserver as unknown as typeof IntersectionObserver,
    );
    vi.stubGlobal("requestIdleCallback", undefined);
    document.body.innerHTML =
      '<select id="sel"><option id="opt">Save changes</option></select>';
    const select = document.querySelector("#sel")!;
    const option = document.querySelector("#opt")!;
    const onVisible = vi.fn();

    const viewport = observeViewport([{ id: "p-opt", container: option }], onVisible);
    const fake = FakeIntersectionObserver.instance;
    expect(fake.observed.has(option)).toBe(false);
    expect(fake.observed.has(select)).toBe(true);

    fake.intersect(select);
    await vi.advanceTimersByTimeAsync(100);
    expect(onVisible).toHaveBeenCalledWith(["p-opt"]);

    viewport.disconnect();
  });
});
