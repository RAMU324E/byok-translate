export interface ViewportContainer {
  id: string;
  container: Element;
}

export type ViewportContainerInput =
  Element | ViewportContainer | readonly [id: string, container: Element];

export interface ViewportObserver {
  add(container: ViewportContainerInput, id?: string): void;
  remove(container: Element | string): void;
  pruneDisconnected(): number;
  disconnect(): void;
}

export interface ViewportObserverOptions {
  rootMargin?: string;
}

function isElement(value: unknown): value is Element {
  return (
    typeof value === "object" &&
    value !== null &&
    "nodeType" in value &&
    value.nodeType === 1
  );
}

function normalizeContainer(
  input: ViewportContainerInput,
  explicitId?: string,
): ViewportContainer {
  if (isElement(input)) {
    const id = explicitId ?? input.getAttribute("data-imt-id") ?? input.id;
    if (!id) {
      throw new Error("A viewport container requires an id");
    }
    return { id, container: input };
  }
  if (Array.isArray(input)) {
    return { id: input[0], container: input[1] };
  }
  return input as ViewportContainer;
}

function isDisplayContents(element: Element): boolean {
  const inlineDisplay = (element as HTMLElement).style?.display
    ?.trim()
    .toLowerCase();
  if (inlineDisplay === "contents") return true;
  try {
    const computed = element.ownerDocument?.defaultView
      ?.getComputedStyle(element)
      .display?.trim()
      .toLowerCase();
    return computed === "contents";
  } catch {
    return false;
  }
}

function resolveObservableTarget(element: Element): Element | null {
  let current: Element | null =
    element.tagName.toUpperCase() === "OPTION"
      ? (element.closest("select") ?? element.parentElement)
      : element;
  while (current && isDisplayContents(current)) {
    current = current.parentElement;
  }
  return current;
}

/** Observe paragraph containers and batch ids once they approach the viewport. */
export function observeViewport(
  containers: Iterable<ViewportContainerInput>,
  onVisible: (ids: string[]) => void,
  options: ViewportObserverOptions = {},
): ViewportObserver {
  const idsByElement = new Map<Element, Set<string>>();
  const idsByOriginalContainer = new Map<Element, Set<string>>();
  const targetById = new Map<string, Element>();
  const originalById = new Map<string, Element>();
  const visibleIds = new Set<string>();
  let idleHandle: number | undefined;
  let timerHandle: ReturnType<typeof setTimeout> | undefined;
  let disconnected = false;

  const flush = (): void => {
    idleHandle = undefined;
    timerHandle = undefined;
    if (disconnected || visibleIds.size === 0) {
      return;
    }
    const ids = [...visibleIds];
    visibleIds.clear();
    onVisible(ids);
  };

  const schedule = (): void => {
    if (idleHandle !== undefined || timerHandle !== undefined) {
      return;
    }
    if (typeof globalThis.requestIdleCallback === "function") {
      idleHandle = globalThis.requestIdleCallback(flush, { timeout: 100 });
    } else {
      timerHandle = setTimeout(flush, 100);
    }
  };

  const cleanupIdTracking = (id: string): void => {
    targetById.delete(id);
    const original = originalById.get(id);
    if (original) {
      originalById.delete(id);
      const originalIds = idsByOriginalContainer.get(original);
      if (originalIds) {
        originalIds.delete(id);
        if (originalIds.size === 0) {
          idsByOriginalContainer.delete(original);
        }
      }
    }
  };

  const IntersectionObserverConstructor = globalThis.IntersectionObserver;
  const observer = IntersectionObserverConstructor
    ? new IntersectionObserverConstructor(
        (entries) => {
          let hasVisibleEntry = false;
          for (const entry of entries) {
            if (!entry.isIntersecting) {
              continue;
            }
            const ids = idsByElement.get(entry.target);
            if (!ids || ids.size === 0) {
              continue;
            }
            for (const id of ids) {
              visibleIds.add(id);
              cleanupIdTracking(id);
            }
            hasVisibleEntry = true;
            observer?.unobserve(entry.target);
            idsByElement.delete(entry.target);
          }
          if (hasVisibleEntry) {
            schedule();
          }
        },
        { rootMargin: options.rootMargin ?? "100%" },
      )
    : null;

  const add = (input: ViewportContainerInput, id?: string): void => {
    if (disconnected) {
      return;
    }
    const normalized = normalizeContainer(input, id);
    const observedTarget = resolveObservableTarget(normalized.container);
    if (!observedTarget || !observer) {
      visibleIds.add(normalized.id);
      schedule();
      return;
    }

    let ids = idsByElement.get(observedTarget);
    const alreadyObserved = ids !== undefined && ids.size > 0;
    if (!ids) {
      ids = new Set<string>();
      idsByElement.set(observedTarget, ids);
    }
    ids.add(normalized.id);
    targetById.set(normalized.id, observedTarget);
    originalById.set(normalized.id, normalized.container);
    let originalIds = idsByOriginalContainer.get(normalized.container);
    if (!originalIds) {
      originalIds = new Set<string>();
      idsByOriginalContainer.set(normalized.container, originalIds);
    }
    originalIds.add(normalized.id);

    if (!alreadyObserved) {
      observer.observe(observedTarget);
    }
  };

  const removeId = (id: string): void => {
    visibleIds.delete(id);
    const target = targetById.get(id);
    if (target) {
      const ids = idsByElement.get(target);
      if (ids) {
        ids.delete(id);
        if (ids.size === 0) {
          observer?.unobserve(target);
          idsByElement.delete(target);
        }
      }
    }
    cleanupIdTracking(id);
  };

  const remove = (containerOrId: Element | string): void => {
    if (isElement(containerOrId)) {
      const directIds = idsByElement.get(containerOrId);
      if (directIds) {
        for (const id of [...directIds]) {
          removeId(id);
        }
      }
      const mappedIds = idsByOriginalContainer.get(containerOrId);
      if (mappedIds) {
        for (const id of [...mappedIds]) {
          removeId(id);
        }
      }
      return;
    }

    removeId(containerOrId);
  };

  const pruneDisconnected = (): number => {
    let pruned = 0;
    const removedElements = new Set<Element>();
    for (const [original, ids] of [...idsByOriginalContainer.entries()]) {
      if (original.isConnected) continue;
      removedElements.add(original);
      for (const id of [...ids]) {
        removeId(id);
      }
      pruned += 1;
    }
    for (const [target, ids] of [...idsByElement.entries()]) {
      if (target.isConnected) continue;
      for (const id of [...ids]) {
        removeId(id);
      }
      if (!removedElements.has(target)) {
        pruned += 1;
      }
    }
    return pruned;
  };

  const disconnect = (): void => {
    disconnected = true;
    observer?.disconnect();
    idsByElement.clear();
    idsByOriginalContainer.clear();
    targetById.clear();
    originalById.clear();
    visibleIds.clear();
    if (idleHandle !== undefined) {
      globalThis.cancelIdleCallback?.(idleHandle);
    }
    if (timerHandle !== undefined) {
      clearTimeout(timerHandle);
    }
    idleHandle = undefined;
    timerHandle = undefined;
  };

  for (const container of containers) {
    add(container);
  }

  return { add, remove, pruneDisconnected, disconnect };
}
