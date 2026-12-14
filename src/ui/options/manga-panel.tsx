import { useEffect, useState } from "preact/hooks";
import browser from "webextension-polyfill";

import {
  requestNativeMessagingPermission,
  subscribeNativeMessagingPermission,
} from "../../shared/byok-debug";
import type { KConfig } from "../../shared/k-types";
import type { MangaConfig, MangaUpscaleModel } from "../../shared/types";
import { Button, Card, Field, Select, Toggle } from "../shared/components";
import { serviceName, t } from "../shared/i18n";
import type { KConfigUpdater } from "../shared/k-config";
import { useDebouncedField } from "./use-debounced-save";

interface MangaPanelProps {
  config: KConfig;
  onPatch: KConfigUpdater;
}

const AI_VISION_KINDS = new Set([
  "openai-compatible",
  "openai-responses",
  "claude",
  "gemini",
]);

export function MangaPanel({
  config,
  onPatch,
}: MangaPanelProps): preact.JSX.Element {
  const manga = config.manga;
  const [cacheStatus, setCacheStatus] = useState<{
    text: string;
    kind: "info" | "success" | "error";
  } | null>(null);
  const [logText, setLogText] = useState<string>("");
  const [fileSinkEnabled, setFileSinkEnabled] = useState<boolean>(false);
  const [fileSinkStatus, setFileSinkStatus] = useState<{
    text: string;
    kind: "info" | "success" | "error";
  } | null>(null);
  const [copyStatus, setCopyStatus] = useState<string>("");
  const [upscaleRuntime, setUpscaleRuntime] = useState<
    "probing" | "webgpu" | "wasm" | null
  >("probing");
  const [autoThreads, setAutoThreads] = useState<number>();

  const updateManga = (patch: Partial<MangaConfig>): void => {
    void onPatch((current) => ({
      manga: { ...current.manga, ...patch },
    })).catch(console.error);
  };

  const concurrencyField = useDebouncedField(
    String(manga.concurrency),
    (raw) => {
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 1 && n <= 20) {
        updateManga({ concurrency: Math.round(n) });
      }
    },
  );
  const customFontField = useDebouncedField(manga.customFont, (customFont) =>
    updateManga({ customFont }),
  );
  const fontScaleField = useDebouncedField(String(manga.fontScale), (raw) => {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0.75 && parsed <= 1.35) {
      updateManga({ fontScale: parsed });
    }
  });
  const customSitesField = useDebouncedField(manga.customSites, (customSites) =>
    updateManga({ customSites }),
  );
  const glossaryField = useDebouncedField(manga.glossary, (glossary) =>
    updateManga({ glossary }),
  );

  const loadDebugLogs = async (): Promise<void> => {
    try {
      const res = (await browser.runtime.sendMessage({
        type: "byok_debug_get",
      })) as
        | { ok?: boolean; text?: string; fileSinkEnabled?: boolean }
        | undefined;
      if (res?.ok) {
        setLogText(res.text || "");
        setFileSinkEnabled(Boolean(res.fileSinkEnabled));
      }
    } catch {
      // ignore in tests
    }
  };

  useEffect(() => {
    let alive = true;
    void loadDebugLogs();
    void (async () => {
      try {
        const res = (await browser.runtime.sendMessage({
          type: "byok_probe_upscale_runtime",
        })) as { ok?: boolean; webgpuAvailable?: boolean; autoThreads?: number } | undefined;
        if (!alive) return;
        if (res?.ok) {
          setAutoThreads(res.autoThreads);
          setUpscaleRuntime(res.webgpuAvailable ? "webgpu" : "wasm");
        } else {
          setUpscaleRuntime(null);
        }
      } catch {
        if (alive) setUpscaleRuntime(null);
      }
    })();
    const unsubscribe = subscribeNativeMessagingPermission((granted) => {
      if (!granted) {
        setFileSinkEnabled(false);
      }
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  const upscaleModelOptions = [
    { value: "off", label: t("manga.upscaleOff") },
    { value: "artcnn-c4f32", label: t("manga.upscaleArtcnn") },
    { value: "waifu2x-upconv7", label: t("manga.upscaleWaifu2x") },
    { value: "span-ludvae", label: t("manga.upscaleSpan") },
  ];

  const fontPresetOptions = [
    { value: "default", label: t("manga.fontDefault") },
    { value: "rounded", label: t("manga.fontRounded") },
    { value: "serif", label: t("manga.fontSerif") },
    { value: "yahei", label: t("manga.fontYahei") },
    { value: "custom", label: t("manga.fontCustom") },
  ];

  const preloadScopeOptions = [
    { value: "all", label: t("manga.preloadAll") },
    { value: "20", label: t("manga.preload20") },
    { value: "10", label: t("manga.preload10") },
    { value: "6", label: t("manga.preload6") },
  ];

  const visionServiceOptions = [
    { value: "", label: t("manga.visionServiceAuto") },
    ...Object.entries(config.services)
      .filter(([id, svc]) => {
        if (!AI_VISION_KINDS.has(svc.kind || id)) return false;
        return svc.enabled === true || config.manga.visionService === id;
      })
      .map(([id, svc]) => ({
        value: id,
        label: (svc as { name?: string }).name || serviceName(id),
      })),
  ];

  const purgeCache = async (maxAgeMs: number): Promise<void> => {
    setCacheStatus({ text: t("manga.purging"), kind: "info" });
    try {
      const res = (await browser.runtime.sendMessage({
        type: "byok_purge_manga_cache",
        maxAgeMs,
      })) as { ok?: boolean; removed?: number; error?: string } | undefined;
      if (res?.ok) {
        const range =
          maxAgeMs > 0
            ? t("manga.purgeRangeRecent")
            : t("manga.purgeRangeAll");
        setCacheStatus({
          text: t("manga.purgeDone", {
            range,
            count: String(res.removed ?? 0),
          }),
          kind: "success",
        });
      } else {
        setCacheStatus({
          text: res?.error || t("manga.purgeFailed"),
          kind: "error",
        });
      }
    } catch {
      setCacheStatus({ text: t("manga.purgeFailed"), kind: "error" });
    }
  };

  const toggleFileSink = async (enabled: boolean): Promise<void> => {
    if (enabled) {
      // Request optional permission synchronously inside the user click/change gesture.
      const permPromise = requestNativeMessagingPermission();
      setFileSinkStatus({ text: t("manga.fileSinkChecking"), kind: "info" });
      const perm = await permPromise;
      if (!perm.supported) {
        setFileSinkEnabled(false);
        updateManga({ debugFileLog: false });
        setFileSinkStatus({
          text: t("manga.fileSinkPermissionUnsupported"),
          kind: "error",
        });
        return;
      }
      if (!perm.granted) {
        setFileSinkEnabled(false);
        updateManga({ debugFileLog: false });
        setFileSinkStatus({
          text: t("manga.fileSinkPermissionDenied"),
          kind: "error",
        });
        return;
      }
    } else {
      setFileSinkStatus({ text: t("manga.fileSinkChecking"), kind: "info" });
    }
    try {
      const res = (await browser.runtime.sendMessage({
        type: "byok_debug_file_toggle",
        enabled,
      })) as
        | {
            ok?: boolean;
            fileSinkEnabled?: boolean;
            logPath?: string;
            error?: string;
          }
        | undefined;
      setFileSinkEnabled(Boolean(res?.fileSinkEnabled));
      updateManga({ debugFileLog: Boolean(res?.fileSinkEnabled) });
      if (!enabled) {
        setFileSinkStatus({ text: t("manga.fileSinkOff"), kind: "info" });
      } else if (res?.ok) {
        setFileSinkStatus({
          text: t("manga.fileSinkOn", { path: res.logPath || "debug.log" }),
          kind: "success",
        });
      } else {
        setFileSinkStatus({
          text: t("manga.fileSinkMissing", { detail: res?.error || "" }),
          kind: "error",
        });
      }
    } catch {
      setFileSinkEnabled(false);
      setFileSinkStatus({ text: t("manga.fileSinkFailed"), kind: "error" });
    }
  };

  return (
    <div class="options-stack">
      <Card
        title={t("manga.engineTitle")}
        subtitle={t("manga.engineSubtitle")}
        actions={
          <Button
            onClick={() =>
              void browser.tabs.create({
                url: browser.runtime.getURL("src/manga-studio/index.html"),
              })
            }
          >
            {t("manga.openStudio")}
          </Button>
        }
      >
        <div class="setting-rows">
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("manga.enableLabel")}</span>
              <small>{t("manga.enableDesc")}</small>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={manga.enabled}
                label={t("manga.enableToggle")}
                hideLabel
                onChange={(enabled) => updateManga({ enabled })}
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="manga-vision-service">{t("manga.visionService")}</label>
              <small>{t("manga.visionServiceDesc")}</small>
            </div>
            <div class="setting-row-control-wide">
              <Select
                id="manga-vision-service"
                value={manga.visionService}
                options={visionServiceOptions}
                onChange={(visionService) => updateManga({ visionService })}
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="manga-direction">{t("manga.direction")}</label>
              <small>{t("manga.directionDesc")}</small>
            </div>
            <div class="setting-row-control">
              <Select
                id="manga-direction"
                value={manga.direction}
                options={[
                  { value: "vertical", label: t("manga.directionVertical") },
                  { value: "horizontal", label: t("manga.directionHorizontal") },
                  { value: "auto", label: t("manga.directionAuto") },
                ]}
                onChange={(direction) =>
                  updateManga({
                    direction: direction as MangaConfig["direction"],
                  })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="manga-preload-scope">{t("manga.preloadScope")}</label>
              <small>{t("manga.preloadScopeDesc")}</small>
            </div>
            <div class="setting-row-control">
              <Select
                id="manga-preload-scope"
                value={manga.preloadScreens}
                options={preloadScopeOptions}
                onChange={(preloadScreens) => updateManga({ preloadScreens })}
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="manga-concurrency">{t("manga.concurrency")}</label>
              <small>{t("manga.concurrencyDesc")}</small>
            </div>
            <div class="setting-row-control">
              <input
                id="manga-concurrency"
                type="number"
                min="1"
                max="20"
                value={concurrencyField.value}
                onFocus={concurrencyField.onFocus}
                onInput={(e) => concurrencyField.onInput(e.currentTarget.value)}
                onBlur={concurrencyField.onBlur}
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="manga-cpu-threads">{t("manga.cpuThreads")}</label>
              <small>{t("manga.cpuThreadsDesc")}</small>
            </div>
            <div class="setting-row-control">
              <Select
                id="manga-cpu-threads"
                value={String(manga.cpuThreads ?? 0)}
                options={[
                  {
                    value: "0",
                    label: autoThreads
                      ? t("manga.cpuAutoCount", {
                          threads: autoThreads === 1
                            ? t("manga.cpuThreadSingle")
                            : t("manga.cpuThreadCount", { count: autoThreads }),
                        })
                      : t("manga.cpuThreadsAuto"),
                  },
                  { value: "1", label: t("manga.cpuThreadSingle") },
                  { value: "2", label: t("manga.cpuThreadCount", { count: 2 }) },
                  { value: "4", label: t("manga.cpuThreadCount", { count: 4 }) },
                ]}
                onChange={(value) =>
                  updateManga({ cpuThreads: Number(value) as MangaConfig["cpuThreads"] })
                }
              />
            </div>
          </div>
        </div>
      </Card>

      <Card title={t("manga.fontCardTitle")}>
        <div class="setting-rows">
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="manga-font-family">{t("manga.fontFamily")}</label>
            </div>
            <div class="setting-row-control-wide">
              <Select
                id="manga-font-family"
                value={manga.fontFamily}
                options={fontPresetOptions}
                onChange={(fontFamily) =>
                  updateManga({
                    fontFamily: fontFamily as MangaConfig["fontFamily"],
                  })
                }
              />
            </div>
          </div>
          {manga.fontFamily === "custom" && (
            <div class="setting-row">
              <div class="setting-row-label">
                <label for="manga-custom-font">{t("manga.customFont")}</label>
              </div>
              <div class="setting-row-control-wide">
                <input
                  id="manga-custom-font"
                  type="text"
                  placeholder={t("manga.customFontPlaceholder")}
                  value={customFontField.value}
                  onFocus={customFontField.onFocus}
                  onInput={(e) =>
                    customFontField.onInput(e.currentTarget.value)
                  }
                  onBlur={customFontField.onBlur}
                />
              </div>
            </div>
          )}
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="manga-font-scale">
                {t("manga.fontScale", {
                  percent: String(
                    Math.round((Number(fontScaleField.value) || manga.fontScale) * 100),
                  ),
                })}
              </label>
              <small>{t("manga.fontScaleDesc")}</small>
            </div>
            <div class="setting-row-control">
              <input
                id="manga-font-scale"
                type="range"
                min="0.75"
                max="1.35"
                step="0.05"
                value={fontScaleField.value}
                onFocus={fontScaleField.onFocus}
                onInput={(e) => fontScaleField.onInput(e.currentTarget.value)}
                onBlur={fontScaleField.onBlur}
              />
            </div>
          </div>
        </div>
        <div
          class="form-stack"
          style={{
            marginTop: "10px",
            paddingTop: "12px",
            borderTop: "1px solid var(--ui-border)",
          }}
        >
          <Field
            label={t("manga.upscaleModel")}
            htmlFor="manga-upscale-model"
            hint={t("manga.upscaleHint")}
          >
            <Select
              id="manga-upscale-model"
              value={manga.upscaleModel ?? "off"}
              options={upscaleModelOptions}
              onChange={(upscaleModel) =>
                updateManga({
                  upscaleModel: upscaleModel as MangaUpscaleModel,
                })
              }
            />
          </Field>
          {upscaleRuntime === "probing" && (
            <p role="status" class="ui-status">
              {t("manga.upscaleProbing")}
            </p>
          )}
          {upscaleRuntime === "webgpu" && (
            <p role="status" class="ui-status ui-status-success">
              {t("manga.upscaleWebgpuReady")}
            </p>
          )}
          {upscaleRuntime === "wasm" && (
            <p role="status" class="ui-status">
              {t("manga.upscaleWasmFallback")}
            </p>
          )}
        </div>
      </Card>

      <Card
        title={t("manga.sitesCardTitle")}
        subtitle={t("manga.sitesCardSubtitle")}
      >
        <div class="form-stack">
          <Field
            label={t("manga.customSitesLabel")}
            htmlFor="manga-custom-sites"
          >
            <textarea
              id="manga-custom-sites"
              placeholder={"manga.example.com\n*.my-manga-site.com\n-news.example.com"}
              value={customSitesField.value}
              onFocus={customSitesField.onFocus}
              onInput={(e) => customSitesField.onInput(e.currentTarget.value)}
              onBlur={customSitesField.onBlur}
            />
          </Field>
          <Field
            label={t("manga.glossaryLabel")}
            htmlFor="manga-glossary"
          >
            <textarea
              id="manga-glossary"
              placeholder={t("manga.glossaryPlaceholder")}
              value={glossaryField.value}
              onFocus={glossaryField.onFocus}
              onInput={(e) => glossaryField.onInput(e.currentTarget.value)}
              onBlur={glossaryField.onBlur}
            />
          </Field>
        </div>
      </Card>

      <Card title={t("manga.cacheCardTitle")}>
        <div class="form-stack">
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("manga.cacheTitle")}</span>
              <small>{t("manga.cacheDesc")}</small>
            </div>
            <div class="byok-inline-actions">
              <Button onClick={() => void purgeCache(30 * 60 * 1000)}>
                {t("manga.purgeRecent")}
              </Button>
              <Button variant="danger" onClick={() => void purgeCache(0)}>
                {t("manga.purgeAll")}
              </Button>
            </div>
          </div>
          {cacheStatus && (
            <p
              role={cacheStatus.kind === "error" ? "alert" : "status"}
              class={
                cacheStatus.kind === "error"
                  ? "ui-status ui-status-error"
                  : cacheStatus.kind === "success"
                    ? "ui-status ui-status-success"
                    : "ui-status"
              }
            >
              {cacheStatus.text}
            </p>
          )}

          <details class="ui-disclosure">
            <summary>{t("manga.debugTitle")}</summary>
            <div class="ui-disclosure-body">
              <div class="byok-inline-actions">
                <Button onClick={() => void loadDebugLogs()}>
                  {t("manga.debugRefresh")}
                </Button>
                <Button
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(logText || t("manga.debugEmptyClip"))
                      .then(() => setCopyStatus(t("manga.debugCopied")))
                      .catch(() => setCopyStatus(t("manga.debugCopyFailed")));
                  }}
                >
                  {t("manga.debugCopy")}
                </Button>
                <Button
                  variant="quiet"
                  onClick={() => {
                    void browser.runtime
                      .sendMessage({ type: "byok_debug_clear" })
                      .then(() => {
                        setLogText("");
                        setCopyStatus(t("manga.debugCleared"));
                      })
                      .catch(() => undefined);
                  }}
                >
                  {t("manga.debugClear")}
                </Button>
                {copyStatus && <span class="ui-status">{copyStatus}</span>}
              </div>
              <pre class="byok-log-box">{logText || t("manga.debugEmpty")}</pre>
              <Toggle
                checked={fileSinkEnabled}
                label={t("manga.fileSinkToggle")}
                onChange={(checked) => void toggleFileSink(checked)}
              />
              {fileSinkStatus && (
                <p
                  role={fileSinkStatus.kind === "error" ? "alert" : "status"}
                  class={
                    fileSinkStatus.kind === "error"
                      ? "ui-status ui-status-error"
                      : fileSinkStatus.kind === "success"
                        ? "ui-status ui-status-success"
                        : "ui-status"
                  }
                >
                  {fileSinkStatus.text}
                </p>
              )}
            </div>
          </details>
        </div>
      </Card>
    </div>
  );
}
