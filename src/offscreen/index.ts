/**
 * MV3 Offscreen Document entry shell.
 * Delegates all manga inference, rendering, upscaling, and cache operations
 * to the shared runtime module so Firefox's background Event Page can run
 * the exact same pipeline in-process without chrome.offscreen.
 */

import {
  analyzeBoxColors,
  dispatchMangaRuntimeMessage,
  retireInProcessMangaRuntime,
} from "./runtime";

export {
  analyzeBoxColors,
  dispatchMangaRuntimeMessage,
  retireInProcessMangaRuntime,
};

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage?.addListener) {
  chrome.runtime.onMessage.addListener((msg: unknown, _sender, sendResponse) => {
    const handled = dispatchMangaRuntimeMessage(msg);
    if (!handled) return false;
    void handled.then((res) => sendResponse(res));
    return true;
  });
}
