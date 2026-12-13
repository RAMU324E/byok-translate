interface UrlListener {
  callback: (url: string) => void;
  delayMs: number;
  lastUrl: string;
  timer?: ReturnType<typeof setTimeout>;
}

interface RuntimeMessageEvent {
  addListener(listener: (message: unknown) => void): void;
  removeListener(listener: (message: unknown) => void): void;
}

interface ChromeRuntimeLike {
  onMessage?: RuntimeMessageEvent;
}

interface NavigationApiLike {
  addEventListener?(type: string, listener: EventListener): void;
  removeEventListener?(type: string, listener: EventListener): void;
}

interface UrlController {
  listeners: Set<UrlListener>;
  originalPushState: History["pushState"];
  originalReplaceState: History["replaceState"];
  patchedPushState: History["pushState"];
  patchedReplaceState: History["replaceState"];
  notify: (hintUrl?: string) => void;
  eventNotify: EventListener;
  runtimeMessageListener?: (message: unknown) => void;
  runtimeOnMessage?: RuntimeMessageEvent;
  navigationApi?: NavigationApiLike;
}

const controllers = new WeakMap<Window, UrlController>();

function getRuntimeOnMessage(): RuntimeMessageEvent | undefined {
  try {
    const rt = (
      globalThis as unknown as {
        chrome?: { runtime?: ChromeRuntimeLike };
        browser?: { runtime?: ChromeRuntimeLike };
      }
    );
    return rt.chrome?.runtime?.onMessage ?? rt.browser?.runtime?.onMessage;
  } catch {
    return undefined;
  }
}

function getNavigationApi(win: Window): NavigationApiLike | undefined {
  try {
    const nav = (win as unknown as { navigation?: NavigationApiLike }).navigation;
    if (
      nav &&
      typeof nav.addEventListener === "function" &&
      typeof nav.removeEventListener === "function"
    ) {
      return nav;
    }
  } catch {
    // Ignore restricted Window access.
  }
  return undefined;
}

function createController(win: Window): UrlController {
  const history = win.history;
  const originalPushState = history.pushState;
  const originalReplaceState = history.replaceState;
  const listeners = new Set<UrlListener>();

  const notify = (hintUrl?: string): void => {
    for (const listener of listeners) {
      if (listener.timer !== undefined) {
        clearTimeout(listener.timer);
      }
      listener.timer = setTimeout(() => {
        listener.timer = undefined;
        const currentUrl = win.location.href;
        const url =
          currentUrl !== listener.lastUrl
            ? currentUrl
            : (hintUrl ?? currentUrl);
        if (url === listener.lastUrl) {
          return;
        }
        listener.lastUrl = url;
        listener.callback(url);
      }, listener.delayMs);
    }
  };

  const eventNotify: EventListener = () => {
    notify();
  };

  const patchedPushState: History["pushState"] = function (
    data: unknown,
    unused: string,
    url?: string | URL | null,
  ): void {
    originalPushState.call(history, data, unused, url);
    notify();
  };
  const patchedReplaceState: History["replaceState"] = function (
    data: unknown,
    unused: string,
    url?: string | URL | null,
  ): void {
    originalReplaceState.call(history, data, unused, url);
    notify();
  };

  const runtimeOnMessage = getRuntimeOnMessage();
  let runtimeMessageListener: ((message: unknown) => void) | undefined;
  if (runtimeOnMessage) {
    runtimeMessageListener = (message: unknown): void => {
      if (
        typeof message === "object" &&
        message !== null &&
        (message as { type?: unknown }).type === "imt:spa-url-changed"
      ) {
        const incomingUrl = (message as { url?: unknown }).url;
        notify(typeof incomingUrl === "string" ? incomingUrl : undefined);
      }
    };
    try {
      runtimeOnMessage.addListener(runtimeMessageListener);
    } catch {
      runtimeMessageListener = undefined;
    }
  }

  const navigationApi = getNavigationApi(win);
  if (navigationApi) {
    navigationApi.addEventListener?.("navigatesuccess", eventNotify);
    navigationApi.addEventListener?.("currententrychange", eventNotify);
  }

  const controller: UrlController = {
    listeners,
    originalPushState,
    originalReplaceState,
    patchedPushState,
    patchedReplaceState,
    notify,
    eventNotify,
    runtimeMessageListener,
    runtimeOnMessage,
    navigationApi,
  };
  history.pushState = patchedPushState;
  history.replaceState = patchedReplaceState;
  win.addEventListener("popstate", eventNotify);
  win.addEventListener("hashchange", eventNotify);
  controllers.set(win, controller);
  return controller;
}

/**
 * Trigger a URL check for any active `onUrlChange` listeners on `win`.
 * Used by mutation observers as a cross-browser fallback when MAIN-world
 * `history.pushState` is not intercepted by isolated-world monkey-patching.
 */
export function notifyUrlCheck(win: Window = window): void {
  const controller = controllers.get(win);
  if (!controller || controller.listeners.size === 0) return;
  let currentHref: string;
  try {
    currentHref = win.location.href;
  } catch {
    return;
  }
  const currentBase = currentHref.split("#")[0];
  for (const listener of controller.listeners) {
    if (listener.lastUrl.split("#")[0] !== currentBase) {
      controller.notify(currentHref);
      return;
    }
  }
}

/** Subscribe to debounced history, popstate, Navigation API, background SPA, and hash URL changes. */
export function onUrlChange(
  callback: (url: string) => void,
  delayMs = 500,
): () => void {
  const win = window;
  const controller = controllers.get(win) ?? createController(win);
  const listener: UrlListener = {
    callback,
    delayMs,
    lastUrl: win.location.href,
  };
  controller.listeners.add(listener);

  return () => {
    controller.listeners.delete(listener);
    if (listener.timer !== undefined) {
      clearTimeout(listener.timer);
    }
    if (controller.listeners.size > 0) {
      return;
    }

    win.removeEventListener("popstate", controller.eventNotify);
    win.removeEventListener("hashchange", controller.eventNotify);
    if (controller.navigationApi) {
      controller.navigationApi.removeEventListener?.(
        "navigatesuccess",
        controller.eventNotify,
      );
      controller.navigationApi.removeEventListener?.(
        "currententrychange",
        controller.eventNotify,
      );
    }
    if (controller.runtimeOnMessage && controller.runtimeMessageListener) {
      try {
        controller.runtimeOnMessage.removeListener(
          controller.runtimeMessageListener,
        );
      } catch {
        // Extension context may already be invalidated.
      }
    }
    if (win.history.pushState === controller.patchedPushState) {
      win.history.pushState = controller.originalPushState;
    }
    if (win.history.replaceState === controller.patchedReplaceState) {
      win.history.replaceState = controller.originalReplaceState;
    }
    controllers.delete(win);
  };
}
