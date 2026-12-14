import { env } from "onnxruntime-web/webgpu";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  configureMangaOrt,
  resetMangaOrtConfig,
  resolveMangaThreads,
} from "./ort-runtime";

afterEach(() => vi.unstubAllGlobals());

describe("manga CPU threads", () => {
  it("keeps automatic mode conservative on phones and supports a manual override", () => {
    vi.stubGlobal("crossOriginIsolated", true);
    vi.stubGlobal("Worker", class {});
    vi.stubGlobal("navigator", { hardwareConcurrency: 8, userAgent: "Android Mobile" });
    expect(resolveMangaThreads(0)).toBe(2);
    expect(resolveMangaThreads(4)).toBe(4);
    vi.stubGlobal("navigator", { hardwareConcurrency: 16, userAgent: "Windows" });
    expect(resolveMangaThreads(0)).toBe(4);
    expect(resolveMangaThreads(2)).toBe(2);
    expect(resolveMangaThreads(1)).toBe(1);
    vi.stubGlobal("navigator", { hardwareConcurrency: 2, userAgent: "Windows" });
    expect(resolveMangaThreads(0)).toBe(1);
    expect(resolveMangaThreads(4)).toBe(2);
  });

  it("cannot force multithreading without isolated, shareable memory", () => {
    vi.stubGlobal("crossOriginIsolated", false);
    vi.stubGlobal("Worker", class {});
    vi.stubGlobal("navigator", { hardwareConcurrency: 8, userAgent: "Windows" });
    expect(resolveMangaThreads(4)).toBe(1);
    vi.stubGlobal("crossOriginIsolated", true);
    vi.stubGlobal("SharedArrayBuffer", undefined);
    expect(resolveMangaThreads(4)).toBe(1);
  });

  it("applies updated thread preferences after resetMangaOrtConfig()", () => {
    vi.stubGlobal("crossOriginIsolated", true);
    vi.stubGlobal("Worker", class {});
    vi.stubGlobal("navigator", { hardwareConcurrency: 8, userAgent: "Windows" });

    resetMangaOrtConfig();
    configureMangaOrt(1);
    expect(env.wasm.numThreads).toBe(1);

    // Without reset, subsequent calls keep the latched setting
    configureMangaOrt(4);
    expect(env.wasm.numThreads).toBe(1);

    // After runtime retirement resets the flag, the updated preference takes effect
    resetMangaOrtConfig();
    configureMangaOrt(4);
    expect(env.wasm.numThreads).toBe(4);
    resetMangaOrtConfig();
  });
});
