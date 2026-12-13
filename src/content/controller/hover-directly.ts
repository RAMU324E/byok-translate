import {
  buildHoverBlockTags,
  deepElementFromPoint,
  findHoverBlock,
  hasRenderedTranslationDom,
  isEditableElement,
  isExtensionUiElement,
  isPointOverText,
} from "../features/hover-target";

const HOVER_DELAY_MS = 200;

interface DirectPointerState {
  x: number;
  y: number;
  fallbackTarget: Element | null;
}

/** Install hover translation that does not require a modifier key. */
export function installDirectHoverTranslation(
  translate: (container: Element) => Promise<void>,
  blockTags: readonly string[],
): () => void {
  const blocks = buildHoverBlockTags(blockTags);
  // Map each translated block to whether a DOM translation marker was observed after translate().
  let translated = new WeakMap<Element, boolean>();
  let inFlight = new WeakSet<Element>();
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pendingHint: Element | null = null;
  let lastPointer: DirectPointerState | null = null;

  const clear = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    pendingHint = null;
  };

  const isAlreadyTranslated = (block: Element): boolean => {
    if (hasRenderedTranslationDom(block)) return true;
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
    const eventTarget = event.target instanceof Element ? event.target : null;
    let rawTarget: Element | null = eventTarget;
    if (
      (eventTarget && eventTarget.shadowRoot) ||
      typeof document.elementFromPoint !== "function"
    ) {
      const composed = event.composedPath?.()[0];
      if (composed instanceof Element) {
        rawTarget = composed;
      }
    }

    lastPointer = {
      x: event.clientX,
      y: event.clientY,
      fallbackTarget: rawTarget,
    };

    if (
      rawTarget instanceof Element &&
      (rawTarget.closest("[data-imt]") ||
        isExtensionUiElement(rawTarget) ||
        isEditableElement(rawTarget))
    ) {
      clear();
      return;
    }

    const hintBlock =
      rawTarget instanceof Element ? findHoverBlock(rawTarget, blocks) : null;

    if (hintBlock && hintBlock === pendingHint && timer !== undefined) {
      return;
    }

    if (!hintBlock && rawTarget instanceof Element && !rawTarget.shadowRoot) {
      clear();
      return;
    }

    clear();
    pendingHint = hintBlock;
    timer = setTimeout(() => {
      const pointer = lastPointer;
      clear();
      if (!pointer) return;

      const hasElementFromPoint =
        typeof document.elementFromPoint === "function";
      const { element: deep, shadowRoots } = deepElementFromPoint(
        pointer.x,
        pointer.y,
      );
      const target = hasElementFromPoint
        ? deep
        : pointer.fallbackTarget?.isConnected
          ? pointer.fallbackTarget
          : null;

      if (
        !(target instanceof Element) ||
        target.closest("[data-imt]") ||
        isExtensionUiElement(target) ||
        isEditableElement(target)
      ) {
        return;
      }

      if (!isPointOverText(pointer.x, pointer.y, shadowRoots, target)) {
        return;
      }

      const selected = findHoverBlock(target, blocks);
      if (
        !selected ||
        !selected.isConnected ||
        isExtensionUiElement(selected) ||
        isEditableElement(selected) ||
        inFlight.has(selected) ||
        isAlreadyTranslated(selected)
      ) {
        return;
      }

      const currentGen = generation;
      inFlight.add(selected);
      void translate(selected)
        .then(() => {
          if (currentGen !== generation) return;
          inFlight.delete(selected);
          translated.set(selected, hasRenderedTranslationDom(selected));
        })
        .catch(() => {
          if (currentGen !== generation) return;
          inFlight.delete(selected);
        });
    }, HOVER_DELAY_MS);
  };

  document.addEventListener("mousemove", onMove, {
    capture: true,
    passive: true,
  });
  window.addEventListener("imt:page-state-changed", onPageStateChanged);
  return () => {
    generation += 1;
    lastPointer = null;
    clear();
    document.removeEventListener("mousemove", onMove, true);
    window.removeEventListener("imt:page-state-changed", onPageStateChanged);
  };
}
