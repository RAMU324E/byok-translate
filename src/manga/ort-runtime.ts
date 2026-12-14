import { env } from "onnxruntime-web/webgpu";

import type { MangaConfig } from "../shared/types";

export function resolveMangaThreads(preference: MangaConfig["cpuThreads"]): 1 | 2 | 4 {
  if (
    preference === 1 || !globalThis.crossOriginIsolated ||
    typeof SharedArrayBuffer === "undefined" || typeof Worker === "undefined"
  ) return 1;

  const cores = navigator.hardwareConcurrency || 1;
  if (preference === 4 && cores >= 4) return 4;
  if (preference && cores >= 2) return 2;
  if (cores < 4) return 1;
  // Keep automatic mode conservative on phones, even on big.LITTLE octa-cores.
  return cores >= 8 && !/Android|Mobile|iPhone|iPad/i.test(navigator.userAgent) ? 4 : 2;
}

// The detector and all three upscalers share one WASM runtime. ONNX reads
// these options only on first use. The background retires it between jobs
// when the user's preference changes.
let configured = false;
export function resetMangaOrtConfig(): void {
  configured = false;
}

export function configureMangaOrt(preference: MangaConfig["cpuThreads"] = 0): void {
  if (configured) return;
  if (typeof chrome !== "undefined" && chrome.runtime?.getURL) {
    env.wasm.wasmPaths = chrome.runtime.getURL("wasm/");
  }
  env.wasm.numThreads = resolveMangaThreads(preference);
  env.wasm.proxy = false;
  configured = true;
}
