import { useCallback, useEffect, useRef, useState } from "preact/hooks";

export const DEFAULT_SAVE_DEBOUNCE_MS = 250;

/**
 * Debounce rapid input/slider/color saves while guaranteeing pending writes
 * flush synchronously on blur or unmount (e.g. when switching tabs).
 */
export function useDebouncedCallback<T>(
  callback: (value: T) => void,
  delayMs = DEFAULT_SAVE_DEBOUNCE_MS,
): {
  schedule: (value: T) => void;
  flush: () => void;
  cancel: () => void;
  hasPending: () => boolean;
} {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingRef = useRef<{ has: boolean; value?: T }>({ has: false });

  const flush = useCallback(() => {
    if (timerRef.current !== undefined) {
      clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
    if (pendingRef.current.has) {
      const value = pendingRef.current.value as T;
      pendingRef.current = { has: false };
      callbackRef.current(value);
    }
  }, []);

  const cancel = useCallback(() => {
    if (timerRef.current !== undefined) {
      clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
    pendingRef.current = { has: false };
  }, []);

  const schedule = useCallback(
    (value: T) => {
      pendingRef.current = { has: true, value };
      if (timerRef.current !== undefined) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        timerRef.current = undefined;
        if (pendingRef.current.has) {
          const pendingValue = pendingRef.current.value as T;
          pendingRef.current = { has: false };
          callbackRef.current(pendingValue);
        }
      }, delayMs);
    },
    [delayMs],
  );

  const hasPending = useCallback(() => pendingRef.current.has, []);

  useEffect(() => {
    const onPageHide = (): void => {
      flush();
    };
    const onVisibilityChange = (): void => {
      if (document.visibilityState === "hidden") {
        flush();
      }
    };
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      flush();
    };
  }, [flush]);

  return { schedule, flush, cancel, hasPending };
}

/**
 * Controlled string field with immediate local echo, debounced persistence,
 * flush on blur/unmount, and automatic sync on external config updates.
 */
export function useDebouncedField(
  externalValue: string,
  onCommit: (value: string) => void,
  delayMs = DEFAULT_SAVE_DEBOUNCE_MS,
): {
  value: string;
  onFocus: () => void;
  onInput: (next: string) => void;
  onBlur: () => void;
  reset: (nextValue: string) => void;
} {
  const [draft, setDraft] = useState(externalValue);
  const focusedRef = useRef(false);
  const lastExternalRef = useRef(externalValue);
  const lastCommittedRef = useRef(externalValue);

  const { schedule, flush, cancel, hasPending } = useDebouncedCallback((val: string) => {
    lastCommittedRef.current = val;
    onCommit(val);
  }, delayMs);

  useEffect(() => {
    if (externalValue !== lastExternalRef.current) {
      lastExternalRef.current = externalValue;
      if (
        !focusedRef.current &&
        !hasPending() &&
        externalValue !== lastCommittedRef.current
      ) {
        lastCommittedRef.current = externalValue;
        setDraft(externalValue);
      }
    }
  }, [externalValue, hasPending]);

  const reset = useCallback(
    (nextValue: string) => {
      cancel();
      focusedRef.current = false;
      lastExternalRef.current = nextValue;
      lastCommittedRef.current = nextValue;
      setDraft(nextValue);
    },
    [cancel],
  );

  return {
    value: draft,
    onFocus: () => {
      focusedRef.current = true;
    },
    onInput: (next: string) => {
      setDraft(next);
      schedule(next);
    },
    onBlur: () => {
      focusedRef.current = false;
      flush();
    },
    reset,
  };
}
