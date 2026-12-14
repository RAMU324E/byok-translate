// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { TranslationCache } from "../background/cache";
import type { DetectedBox } from "./detector";
import { detectWithCache, purgeDetectionCache } from "./detection-cache";

const image = "data:image/png;base64,QUJD";
const first: DetectedBox[] = [
  { label: 1, probability: 0.95, area: 150, bounding: [10, 20, 10, 15] },
];
const second: DetectedBox[] = [{ ...first[0]!, label: 2 }];

afterEach(async () => {
  vi.restoreAllMocks();
  await purgeDetectionCache();
});

describe("manga detection cache", () => {
  it("reports failed purges without breaking the next cache operation", async () => {
    vi.spyOn(TranslationCache.prototype, "clearRecent").mockRejectedValueOnce(new Error("recent failed"));
    vi.spyOn(TranslationCache.prototype, "clear").mockRejectedValueOnce(new Error("all failed"));
    await expect(purgeDetectionCache(30 * 60_000)).rejects.toThrow("recent failed");
    await expect(purgeDetectionCache()).rejects.toThrow("all failed");
    expect(await detectWithCache(image, async () => first)).toEqual(first);
    await purgeDetectionCache();
    expect(await detectWithCache(image, async () => second)).toEqual(second);
  });

  it("matches identical content, distinguishes changed bytes, and keeps boxes independent of rendering", async () => {
    const detect = vi.fn(async () => structuredClone(first));
    const boxes = await detectWithCache(image, detect);
    boxes[0]!.bounding[0] = 99;
    expect(await detectWithCache(image, detect)).toEqual(first);
    await detectWithCache(image.slice(0, -1) + "E", detect);
    expect(detect).toHaveBeenCalledTimes(2);
  });

  it("refreshes on hard retry and neither reads nor writes in incognito mode", async () => {
    await detectWithCache(image, async () => first);
    const detect = vi.fn(async () => second);
    expect(await detectWithCache(image, detect, { incognito: true })).toEqual(second);
    expect(await detectWithCache(image, detect)).toEqual(first);
    await detectWithCache(image, detect, { bypassCache: true });
    expect(await detectWithCache(image, async () => first)).toEqual(second);
    expect(detect).toHaveBeenCalledTimes(2);
  });

  it("never saves failed or inconclusive detections and tolerates unavailable storage", async () => {
    const detect = vi.fn<() => Promise<DetectedBox[]>>()
      .mockRejectedValueOnce(new Error("model error"))
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(first);
    await expect(detectWithCache(image, detect)).rejects.toThrow("model error");
    expect(await detectWithCache(image, detect)).toEqual([]);
    const write = vi.spyOn(TranslationCache.prototype, "set").mockRejectedValueOnce(new Error("quota"));
    expect(await detectWithCache(image, detect)).toEqual(first);
    expect(write).toHaveBeenCalledOnce();
  });

  it("purges only recent pages and prevents a pending detection from writing after a purge", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(10_000);
    await detectWithCache(image, async () => first);
    clock.mockReturnValue(20_000);
    const recent = image + "Z";
    await detectWithCache(recent, async () => first);
    await purgeDetectionCache(5_000);
    expect(await detectWithCache(image, async () => second)).toEqual(first);
    expect(await detectWithCache(recent, async () => second)).toEqual(second);

    let finish!: (value: DetectedBox[]) => void;
    const pending = new Promise<DetectedBox[]>((resolve) => { finish = resolve; });
    const detect = vi.fn(() => pending);
    const old = detectWithCache(image, detect, { bypassCache: true });
    await vi.waitFor(() => expect(detect).toHaveBeenCalledOnce());
    await purgeDetectionCache();
    finish(first);
    expect(await old).toEqual(first);
    expect(await detectWithCache(image, async () => second)).toEqual(second);
  });
});
