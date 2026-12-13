const HOVER_DELAY_MS = 200;

function isShadowRootNode(node: Node | null | undefined): node is ShadowRoot {
  return Boolean(
    node &&
      node.nodeType === 11 &&
      "host" in node &&
      (node as ShadowRoot).host instanceof Element,
  );
}

function deepElementFromPoint(x: number, y: number): Element | null {
  if (typeof document.elementFromPoint !== "function") return null;
  let el = document.elementFromPoint(x, y);
  const visited = new Set<Element>();
  while (el && !visited.has(el)) {
    visited.add(el);
    const shadow = el.shadowRoot;
    if (!shadow || typeof shadow.elementFromPoint !== "function") break;
    const inner = shadow.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  return el;
}

function nearestBlock(target: Element, blockTags: ReadonlySet<string>): Element | null {
  let current: Element | null = target;
  while (current) {
    if (
      !current.hasAttribute("data-imt") &&
      blockTags.has(current.tagName.toUpperCase())
    ) {
      return current;
    }
    if (current.parentElement) {
      current = current.parentElement;
    } else {
      const root = current.getRootNode();
      current = isShadowRootNode(root) ? root.host : null;
    }
  }
  return null;
}

function hasTranslationMarker(container: Element): boolean {
  return (
    container.hasAttribute("data-imt-id") ||
    container.hasAttribute("data-imt-inplace") ||
    container.hasAttribute("data-imt-mixed-mode") ||
    container.querySelector('[data-imt="target"]') !== null ||
    Boolean(container.shadowRoot?.querySelector('[data-imt="target"]'))
  );
}

/** Install hover translation that does not require a modifier key. */
export function installDirectHoverTranslation(
  translate: (container: Element) => Promise<void>,
  blockTags: readonly string[],
): () => void {
  const blocks = new Set(blockTags.map((tag) => tag.toUpperCase()));
  // Map each translated block to whether a DOM translation marker was observed after translate().
  let translated = new WeakMap<Element, boolean>();
  let inFlight = new WeakSet<Element>();
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Element | null = null;

  const clear = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    pending = null;
  };

  const isAlreadyTranslated = (block: Element): boolean => {
    if (hasTranslationMarker(block)) return true;
    const trackedHadMarker = translated.get(block);
    if (trackedHadMarker === undefined) return false;
    if (trackedHadMarker) {
      // Previously marked in DOM, now restored/cleared -> allow re-translating.
      translated.delete(block);
      return false;
    }
    return true;
  };

  const onPageStateChanged = (event: Event): void => {
    const detail =
      event instanceof CustomEvent
        ? (event.detail as { active?: unknown } | undefined)
        : undefined;
    if (detail?.active === false) {
      generation += 1;
      translated = new WeakMap<Element, boolean>();
      inFlight = new WeakSet<Element>();
      clear();
    }
  };

  const onMove = (event: MouseEvent): void => {
    const deep = deepElementFromPoint(event.clientX, event.clientY);
    const composed = event.composedPath?.()[0];
    const target =
      deep ?? (composed instanceof Element ? composed : event.target);
    if (!(target instanceof Element) || target.closest("[data-imt]")) {
      clear();
      return;
    }
    const block = nearestBlock(target, blocks);
    if (
      !block ||
      inFlight.has(block) ||
      isAlreadyTranslated(block) ||
      pending === block
    ) {
      return;
    }
    clear();
    pending = block;
    timer = setTimeout(() => {
      const selected = pending;
      clear();
      if (!selected || inFlight.has(selected) || isAlreadyTranslated(selected)) {
        return;
      }
      const currentGen = generation;
      inFlight.add(selected);
      void translate(selected)
        .then(() => {
          if (currentGen !== generation) return;
          inFlight.delete(selected);
          translated.set(selected, hasTranslationMarker(selected));
        })
        .catch(() => {
          if (currentGen !== generation) return;
          inFlight.delete(selected);
        });
    }, HOVER_DELAY_MS);
  };

  document.addEventListener("mousemove", onMove, true);
  window.addEventListener("imt:page-state-changed", onPageStateChanged);
  return () => {
    generation += 1;
    clear();
    document.removeEventListener("mousemove", onMove, true);
    window.removeEventListener("imt:page-state-changed", onPageStateChanged);
  };
}
