import { removeAll } from "../render/inject";
import type { FeatureContext } from "./context";
import {
  buildHoverBlockTags,
  deepElementFromPoint,
  findHoverBlock,
  hasRenderedTranslationDom,
  isEditableElement,
  isExtensionUiElement,
  isPointOverText,
} from "./hover-target";

const HOVER_DEBOUNCE_MS = 200;

interface PointerState {
  x: number;
  y: number;
  fallbackTarget: Element | null;
}

function isHoldKeyName(
  holdKey: FeatureContext["config"]["hover"]["holdKey"],
  key: string,
): boolean {
  if (holdKey === "Ctrl") return key === "Control";
  return key === holdKey;
}

function holdKeyMatches(
  holdKey: FeatureContext["config"]["hover"]["holdKey"],
  event: KeyboardEvent | MouseEvent,
): boolean {
  if (holdKey === "Alt") return event.altKey;
  if (holdKey === "Ctrl") return event.ctrlKey;
  return event.shiftKey;
}

function hasOtherModifier(
  holdKey: FeatureContext["config"]["hover"]["holdKey"],
  event: KeyboardEvent | MouseEvent,
): boolean {
  if (holdKey === "Alt") {
    return event.ctrlKey || event.shiftKey || event.metaKey;
  }
  if (holdKey === "Ctrl") {
    return event.altKey || event.shiftKey || event.metaKey;
  }
  return event.ctrlKey || event.altKey || event.metaKey;
}

/** Install modifier-key hover translation. */
export function init(ctx: FeatureContext): () => void {
  if (!ctx.config.hover.enabled) return () => undefined;

  const holdKey = ctx.config.hover.holdKey;
  const blockTags = buildHoverBlockTags(ctx.rule.allBlockTags);

  let translated = new WeakSet<Element>();
  let inFlight = new WeakSet<Element>();
  let generation = 0;
  let held = false;
  let cleanTap = false;
  let comboCancelled = false;
  let suppressedAltMenu = false;
  let lastPointer: PointerState | null = null;
  let pending: Element | null = null;
  let lastActionContainer: Element | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clearPending = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    pending = null;
  };

  const isContainerTranslated = (container: Element): boolean =>
    translated.has(container) || hasRenderedTranslationDom(container);

  const resolveContainerAtPointer = (
    pointer: PointerState | null,
  ): Element | null => {
    if (!pointer) return null;

    const hasElementFromPoint = typeof document.elementFromPoint === "function";
    const { element: deepPointed, shadowRoots } = deepElementFromPoint(
      pointer.x,
      pointer.y,
    );
    const pointed = hasElementFromPoint
      ? deepPointed
      : pointer.fallbackTarget?.isConnected
        ? pointer.fallbackTarget
        : null;

    if (
      !(pointed instanceof Element) ||
      isExtensionUiElement(pointed) ||
      isEditableElement(pointed)
    ) {
      return null;
    }

    if (!isPointOverText(pointer.x, pointer.y, shadowRoots, pointed)) {
      return null;
    }

    const container = findHoverBlock(pointed, blockTags);
    if (
      !container ||
      isExtensionUiElement(container) ||
      isEditableElement(container)
    ) {
      return null;
    }

    return container;
  };

  const executeContainerAction = (
    selected: Element,
    fromHold = false,
  ): void => {
    if (
      !selected.isConnected ||
      isExtensionUiElement(selected) ||
      isEditableElement(selected) ||
      inFlight.has(selected)
    ) {
      return;
    }

    // Consume the current gesture so releasing the modifier after a stationary
    // hold or hold+move action never double-toggles the same paragraph.
    cleanTap = false;
    if (fromHold && holdKey === "Alt") {
      suppressedAltMenu = true;
    }

    // Second-hover / hotkey toggle-restore for already-translated paragraphs.
    if (isContainerTranslated(selected)) {
      const ctxWithRestore = ctx as FeatureContext & {
        restoreParagraph?: (container: Element) => void;
      };
      if (typeof ctxWithRestore.restoreParagraph === "function") {
        ctxWithRestore.restoreParagraph(selected);
      } else {
        removeAll(selected);
      }
      translated.delete(selected);
      lastActionContainer = selected;
      return;
    }

    const currentGen = generation;
    inFlight.add(selected);
    lastActionContainer = selected;
    void ctx
      .translateParagraph(selected)
      .then(() => {
        if (currentGen !== generation) return;
        inFlight.delete(selected);
        if (hasRenderedTranslationDom(selected)) {
          translated.add(selected);
        }
      })
      .catch(() => {
        if (currentGen !== generation) return;
        inFlight.delete(selected);
        if (lastActionContainer === selected) {
          lastActionContainer = null;
        }
      });
  };

  const scheduleHoverAtPointer = (
    pointer: PointerState | null,
    resolvedContainer?: Element | null,
  ): void => {
    const container =
      resolvedContainer !== undefined
        ? resolvedContainer
        : resolveContainerAtPointer(pointer);
    if (!container || inFlight.has(container)) {
      if (container !== lastActionContainer) {
        lastActionContainer = null;
      }
      clearPending();
      return;
    }

    // Deduplicate continuous pointer motion within the same paragraph until
    // the user moves off the paragraph or releases and re-presses the hold key.
    if (container === lastActionContainer) {
      clearPending();
      return;
    }

    if (lastActionContainer && lastActionContainer !== container) {
      lastActionContainer = null;
    }

    if (pending === container) return;

    clearPending();
    pending = container;
    timer = setTimeout(() => {
      timer = undefined;
      const selected = pending;
      pending = null;
      if (!selected) return;
      executeContainerAction(selected, true);
    }, HOVER_DEBOUNCE_MS);
  };

  const onPageStateChanged = (event: Event): void => {
    const detail =
      event instanceof CustomEvent
        ? (event.detail as { active?: unknown } | undefined)
        : undefined;
    const restoredToOriginal =
      detail && typeof detail.active === "boolean"
        ? detail.active === false
        : !ctx.isTranslated();
    if (restoredToOriginal) {
      generation += 1;
      translated = new WeakSet<Element>();
      inFlight = new WeakSet<Element>();
      lastActionContainer = null;
      clearPending();
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (isHoldKeyName(holdKey, event.key)) {
      if (hasOtherModifier(holdKey, event)) {
        held = true;
        cleanTap = false;
        comboCancelled = true;
        suppressedAltMenu = false;
        clearPending();
        return;
      }
      if (held || event.repeat) {
        if (holdKey === "Alt" && suppressedAltMenu) {
          event.preventDefault();
        }
        return;
      }
      held = true;
      cleanTap = true;
      comboCancelled = false;
      suppressedAltMenu = false;
      lastActionContainer = null;
      const initialContainer = resolveContainerAtPointer(lastPointer);
      if (holdKey === "Alt" && initialContainer !== null) {
        event.preventDefault();
        suppressedAltMenu = true;
      }
      scheduleHoverAtPointer(lastPointer, initialContainer);
      return;
    }

    // Self-heal if a previous holdKey keyup was swallowed and the live
    // modifier flag shows holdKey is no longer actually pressed.
    if (held && !holdKeyMatches(holdKey, event)) {
      held = false;
      cleanTap = false;
      comboCancelled = false;
      suppressedAltMenu = false;
      lastActionContainer = null;
      clearPending();
      return;
    }

    // Any other key pressed while holdKey is active (e.g. Ctrl+C, Ctrl+V,
    // Ctrl+F, Ctrl+T, Alt+Tab, Shift+A) invalidates clean-tap and pending hold.
    if (held || holdKeyMatches(holdKey, event)) {
      cleanTap = false;
      comboCancelled = true;
      suppressedAltMenu = false;
      clearPending();
    }
  };

  const onKeyUp = (event: KeyboardEvent): void => {
    if (!isHoldKeyName(holdKey, event.key)) {
      return;
    }

    const shouldTriggerTap = cleanTap && !comboCancelled;
    const wasSuppressedAltMenu = suppressedAltMenu;
    held = false;
    cleanTap = false;
    comboCancelled = false;
    suppressedAltMenu = false;
    clearPending();

    const tapContainer = shouldTriggerTap
      ? resolveContainerAtPointer(lastPointer)
      : null;
    const willTriggerTap = Boolean(
      tapContainer && tapContainer !== lastActionContainer,
    );

    if (holdKey === "Alt" && (wasSuppressedAltMenu || willTriggerTap)) {
      event.preventDefault();
    }

    if (willTriggerTap && tapContainer) {
      executeContainerAction(tapContainer, false);
    }

    lastActionContainer = null;
  };

  const onPointerAction = (
    event: MouseEvent | PointerEvent | WheelEvent,
  ): void => {
    cleanTap = false;
    if (held || holdKeyMatches(holdKey, event)) {
      comboCancelled = true;
      suppressedAltMenu = false;
    }
    clearPending();
  };

  const onBlur = (): void => {
    held = false;
    cleanTap = false;
    comboCancelled = false;
    suppressedAltMenu = false;
    lastActionContainer = null;
    clearPending();
  };

  const onVisibilityChange = (): void => {
    if (document.hidden) {
      onBlur();
    }
  };

  const onMouseMove = (event: MouseEvent): void => {
    let fallbackTarget: Element | null = null;
    if (typeof document.elementFromPoint !== "function") {
      const composedTarget = event.composedPath?.()[0];
      fallbackTarget =
        composedTarget instanceof Element
          ? composedTarget
          : event.target instanceof Element
            ? event.target
            : null;
    }
    lastPointer = {
      x: event.clientX,
      y: event.clientY,
      fallbackTarget,
    };

    if (!holdKeyMatches(holdKey, event)) {
      held = false;
      cleanTap = false;
      comboCancelled = false;
      suppressedAltMenu = false;
      lastActionContainer = null;
      clearPending();
      return;
    }

    if (hasOtherModifier(holdKey, event)) {
      cleanTap = false;
      comboCancelled = true;
      suppressedAltMenu = false;
      clearPending();
      return;
    }

    if (comboCancelled) {
      clearPending();
      return;
    }

    scheduleHoverAtPointer(lastPointer);
  };

  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("keyup", onKeyUp, true);
  document.addEventListener("mousemove", onMouseMove, {
    capture: true,
    passive: true,
  });
  document.addEventListener("mousedown", onPointerAction, true);
  document.addEventListener("pointerdown", onPointerAction, true);
  document.addEventListener("wheel", onPointerAction, {
    capture: true,
    passive: true,
  });
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("blur", onBlur);
  window.addEventListener("imt:page-state-changed", onPageStateChanged);

  return () => {
    generation += 1;
    suppressedAltMenu = false;
    clearPending();
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("keyup", onKeyUp, true);
    document.removeEventListener("mousemove", onMouseMove, true);
    document.removeEventListener("mousedown", onPointerAction, true);
    document.removeEventListener("pointerdown", onPointerAction, true);
    document.removeEventListener("wheel", onPointerAction, true);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("imt:page-state-changed", onPageStateChanged);
  };
}
