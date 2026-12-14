import { TranslationCache, type TranslationCacheKey } from "../background/cache";
import type { DetectedBox } from "./detector";

// Bump when the model, thresholds, sliding windows or NMS change.
const DETECTOR_REVISION = "detector-v4-s-int8:0.35:tiles-v1:rows-v2";
const cache = new TranslationCache({
  databaseName: "byok-manga-detection",
  maxEntries: 200,
});
let generation = 0;
let writes = Promise.resolve();

async function detectionKey(imageDataUrl: string): Promise<TranslationCacheKey> {
  const bytes = new TextEncoder().encode(imageDataUrl);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return {
    serviceId: DETECTOR_REVISION,
    from: "auto",
    to: "auto",
    text: Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join(""),
  };
}

// Order purges after already-started writes without serializing inference.
function enqueueWrite(write: () => Promise<void>): Promise<void> {
  const pending = writes.then(write);
  writes = pending.catch(() => undefined);
  return pending;
}

export async function detectWithCache(
  imageDataUrl: string,
  detect: () => Promise<DetectedBox[]>,
  options: { bypassCache?: boolean; incognito?: boolean } = {},
): Promise<DetectedBox[]> {
  if (options.incognito || !imageDataUrl) return detect();

  const startGeneration = generation;
  const key = await detectionKey(imageDataUrl).catch(() => null);
  if (!key) return detect();
  if (!options.bypassCache) {
    await writes;
    const entry = await cache.get(key).catch(() => undefined);
    if (entry && startGeneration === generation) {
      try {
        const boxes: DetectedBox[] = JSON.parse(entry.text);
        if (Array.isArray(boxes)) return boxes;
      } catch {
        // A damaged entry is replaced by the next successful detection.
      }
    }
  }

  const boxes = await detect();
  if (boxes.length && startGeneration === generation) {
    await enqueueWrite(() =>
      cache.set(key, { text: JSON.stringify(boxes), ts: Date.now() }),
    ).catch(() => undefined);
  }
  return boxes;
}

export function purgeDetectionCache(maxAgeMs = 0): Promise<void> {
  generation++;
  return enqueueWrite(async () => {
    if (maxAgeMs > 0) await cache.clearRecent(maxAgeMs);
    else await cache.clear();
  });
}
