/**
 * Background Whisper ASR service for on-demand video subtitle generation.
 * - Listens for `byok-asr-req` runtime ports from content scripts
 * - Reads `config.subtitle.asr*` settings
 * - Caches transcripts in IndexedDB (`imt_byok_asr_cache`, LRU 100 videos)
 * - Wakes `com.immersive.byok.asr` Native Messaging Host on demand (0 idle processes)
 */

import { loadConfig } from "../shared/config";
import {
  appendByokLog,
  BYOK_NATIVE_HOST_NAME,
  checkNativeMessagingAccess,
} from "../shared/byok-debug";

const ASR_DB_NAME = "imt_byok_asr_cache";
const ASR_DB_STORE = "tracks";
const ASR_DB_MAX = 100;
const NATIVE_ASR_TIMEOUT_MS = 180_000;

export interface AsrSubtitleItem {
  start: number;
  end: number;
  text: string;
}

interface CachedAsrRecord {
  key: string;
  ts: number;
  language: string;
  model: string;
  subtitleItems: AsrSubtitleItem[];
}

let asrDbPromise: Promise<IDBDatabase | null> | null = null;

function openAsrDb(): Promise<IDBDatabase | null> {
  if (asrDbPromise) return asrDbPromise;
  asrDbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") {
        asrDbPromise = null;
        resolve(null);
        return;
      }
      const req = indexedDB.open(ASR_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(ASR_DB_STORE)) {
          const store = db.createObjectStore(ASR_DB_STORE, { keyPath: "key" });
          store.createIndex("ts", "ts", { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          asrDbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        asrDbPromise = null;
        resolve(null);
      };
    } catch {
      asrDbPromise = null;
      resolve(null);
    }
  });
  return asrDbPromise;
}

const VOLATILE_ASR_QUERY_PARAMS = new Set([
  "t",
  "time",
  "start",
  "si",
  "fbclid",
  "gclid",
  "spm",
  "spm_id_from",
  "vd_source",
  "from",
  "share_source",
  "share_medium",
  "share_plat",
  "feature",
  "pp",
  "ab_channel",
  "index",
]);

function isVolatileAsrParam(key: string): boolean {
  const lower = key.toLowerCase();
  return lower.startsWith("utm_") || VOLATILE_ASR_QUERY_PARAMS.has(lower);
}

export function normalizeAsrCacheKey(
  pageUrl: string,
  model: string,
  language: string,
): string {
  try {
    const u = new URL(pageUrl);
    if (u.hash && !/^#[/!]/.test(u.hash)) {
      u.hash = "";
    }
    for (const key of Array.from(u.searchParams.keys())) {
      if (isVolatileAsrParam(key)) {
        u.searchParams.delete(key);
      }
    }
    u.searchParams.sort();
    const qs = u.searchParams.toString();
    const normUrl = `${u.origin}${u.pathname}${qs ? `?${qs}` : ""}${u.hash}`;
    return `${normUrl}|${model}|${language}`;
  } catch {
    return `${pageUrl}|${model}|${language}`;
  }
}

async function getCachedAsr(
  cacheKey: string,
): Promise<{
  ok: true;
  fromCache: true;
  language: string;
  model: string;
  subtitleItems: AsrSubtitleItem[];
} | null> {
  const db = await openAsrDb();
  if (!db) return null;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (
      value: {
        ok: true;
        fromCache: true;
        language: string;
        model: string;
        subtitleItems: AsrSubtitleItem[];
      } | null,
    ): void => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      const tx = db.transaction(ASR_DB_STORE, "readwrite");
      const store = tx.objectStore(ASR_DB_STORE);
      const req = store.get(cacheKey);
      req.onsuccess = () => {
        const rec = req.result as CachedAsrRecord | undefined;
        if (rec?.subtitleItems?.length) {
          rec.ts = Date.now();
          try {
            store.put(rec);
          } catch {
            // ignore
          }
          finish({
            ok: true,
            fromCache: true,
            language: rec.language,
            model: rec.model,
            subtitleItems: rec.subtitleItems,
          });
        } else {
          finish(null);
        }
      };
      req.onerror = () => finish(null);
      tx.onerror = () => finish(null);
      tx.onabort = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

async function setCachedAsr(
  cacheKey: string,
  language: string,
  model: string,
  subtitleItems: AsrSubtitleItem[],
): Promise<void> {
  const db = await openAsrDb();
  if (!db || !subtitleItems.length) return;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      resolve();
    };
    try {
      const tx = db.transaction(ASR_DB_STORE, "readwrite");
      const store = tx.objectStore(ASR_DB_STORE);
      store.put({
        key: cacheKey,
        ts: Date.now(),
        language,
        model,
        subtitleItems: subtitleItems.map((it) => ({
          start: Number(it.start) || 0,
          end: Number(it.end) || 0,
          text: String(it.text || ""),
        })),
      });
      const countReq = store.count();
      countReq.onsuccess = () => {
        const excess = (countReq.result || 0) - ASR_DB_MAX;
        if (excess > 0) {
          let removed = 0;
          const curReq = store.index("ts").openCursor();
          curReq.onsuccess = () => {
            const cursor = curReq.result;
            if (cursor && removed < excess) {
              cursor.delete();
              removed++;
              cursor.continue();
            }
          };
        }
      };
      tx.oncomplete = () => finish();
      tx.onerror = () => finish();
      tx.onabort = () => finish();
    } catch {
      finish();
    }
  });
}

export async function sendNativeAsrRequest(
  payload: Record<string, unknown>,
  timeoutMs = NATIVE_ASR_TIMEOUT_MS,
): Promise<unknown> {
  const access = await checkNativeMessagingAccess();
  if (!access.ok) {
    if (access.reason === "permission_denied") {
      throw new Error(
        "尚未授权本地 Native Messaging 权限，请先在「设置 → 视频字幕」中点击「授权本地音频工具」（Options → Video Subtitles）",
      );
    }
    throw new Error("当前浏览器不支持 Native Messaging");
  }
  return new Promise((resolve, reject) => {
    if (!chrome.runtime?.sendNativeMessage) {
      reject(new Error("当前浏览器不支持 Native Messaging"));
      return;
    }
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("本地 ASR 转写超时，请稍后重试"));
    }, timeoutMs);
    const done = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    try {
      chrome.runtime.sendNativeMessage(
        BYOK_NATIVE_HOST_NAME,
        payload,
        (resp: unknown) => {
          const err = chrome.runtime?.lastError;
          if (err) {
            done(() =>
              reject(
                new Error(
                  err.message ||
                    "未检测到本地 ASR 主机，请先运行 native-asr/install-native-host.bat",
                ),
              ),
            );
            return;
          }
          done(() => resolve(resp));
        },
      );
    } catch (e) {
      done(() => reject(e));
    }
  });
}

export function registerAsrBackgroundHandlers(): void {
  try {
    chrome.runtime?.onConnect?.addListener((port) => {
      if (port.name !== "byok-asr-req") return;
      let disconnected = false;
      port.onDisconnect?.addListener(() => {
        void chrome.runtime.lastError;
        disconnected = true;
      });
      const safePostMessage = (payload: unknown): void => {
        if (disconnected) return;
        try {
          port.postMessage(payload);
        } catch {
          disconnected = true;
        }
      };

      port.onMessage.addListener((rawMsg: unknown) => {
        if (!rawMsg || typeof rawMsg !== "object") {
          safePostMessage({ ok: false, error: "Invalid ASR request payload" });
          return;
        }
        const msg = rawMsg as {
          url?: string;
          mediaUrl?: string;
          referer?: string;
          userAgent?: string;
          audioBase64?: string;
          force?: boolean;
        };
        if (!msg.url) {
          safePostMessage({ ok: false, error: "Missing video page URL" });
          return;
        }

        void (async () => {
          try {
            const config = await loadConfig();
            const sub = config.subtitle;
            const asrApiUrl = (
              sub.asrApiUrl ||
              "https://api.groq.com/openai/v1/audio/transcriptions"
            ).trim();
            const asrApiKey = (sub.asrApiKey || "").trim();
            const asrModel = (sub.asrModel || "whisper-large-v3-turbo").trim();
            const asrLanguage = (sub.asrLanguage || "auto").trim();

            if (!asrApiKey) {
              safePostMessage({
                ok: false,
                error: "请先在「设置 → 视频字幕」中填写 ASR API Key",
              });
              return;
            }

            const cacheSource =
              msg.mediaUrl && /^https?:\/\//i.test(msg.mediaUrl.trim())
                ? msg.mediaUrl.trim()
                : msg.url!;
            const cacheKey = normalizeAsrCacheKey(
              cacheSource,
              asrModel,
              asrLanguage,
            );
            if (!msg.force) {
              const cached = await getCachedAsr(cacheKey);
              if (cached) {
                void appendByokLog(
                  "info",
                  "asr:cache",
                  `hit ${cached.subtitleItems.length} cues`,
                );
                safePostMessage(cached);
                return;
              }
            }

            void appendByokLog(
              "info",
              "asr:req",
              `invoking native host model=${asrModel} lang=${asrLanguage}`,
            );
            const res = (await sendNativeAsrRequest({
              url: msg.url,
              mediaUrl: msg.mediaUrl || "",
              referer: msg.referer || "",
              userAgent: msg.userAgent || "",
              audioBase64: msg.audioBase64,
              asrApiUrl,
              asrApiKey,
              asrModel,
              asrLanguage,
            })) as
              | {
                  ok?: boolean;
                  subtitleItems?: AsrSubtitleItem[];
                  error?: string;
                }
              | undefined;

            if (res?.ok && Array.isArray(res.subtitleItems) && res.subtitleItems.length) {
              await setCachedAsr(
                cacheKey,
                asrLanguage,
                asrModel,
                res.subtitleItems,
              );
              void appendByokLog(
                "info",
                "asr:ok",
                `transcribed ${res.subtitleItems.length} cues`,
              );
            } else if (res?.error) {
              void appendByokLog("error", "asr:fail", res.error);
            }
            safePostMessage(
              res ?? { ok: false, error: "Empty native host response" },
            );
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            void appendByokLog("error", "asr:err", errMsg);
            safePostMessage({ ok: false, error: errMsg });
          }
        })();
      });
    });
  } catch {
    // ignore in tests
  }
}
