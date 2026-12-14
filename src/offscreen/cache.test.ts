import { afterEach, expect, it, vi } from "vitest";
import { purgeDetectionCache } from "../manga/detection-cache";

vi.mock("../manga/detection-cache", () => ({ purgeDetectionCache: vi.fn() }));
vi.mock("../manga/manga-vision.js", () => ({}));

afterEach(() => vi.unstubAllGlobals());

it("only confirms a manga purge when vision and detection caches both succeed", async () => {
  const addListener = vi.fn();
  vi.stubGlobal("chrome", { runtime: { onMessage: { addListener } } });
  await import("./index");
  const listener = addListener.mock.calls[0]![0];
  const maxAgeMs = 30 * 60_000;
  const purge = () => new Promise((resolve) => {
    listener({ type: "byok_offscreen_purge_manga_cache", maxAgeMs }, {}, resolve);
  });

  vi.stubGlobal("BYOKMangaVision", undefined);
  expect(await purge()).toMatchObject({ ok: false, error: expect.any(String) });
  expect(purgeDetectionCache).toHaveBeenCalledWith(maxAgeMs);

  const purgeVisionCache = vi.fn().mockResolvedValue({ ok: true, removed: 3 });
  vi.stubGlobal("BYOKMangaVision", { purgeVisionCache });
  vi.mocked(purgeDetectionCache).mockRejectedValueOnce(new Error("detection failed"));
  expect(await purge()).toEqual({ ok: false, error: "detection failed" });
  expect(await purge()).toEqual({ ok: true, removed: 3 });
  expect(purgeVisionCache).toHaveBeenCalledWith(maxAgeMs);
});
