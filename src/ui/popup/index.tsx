import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import browser from "webextension-polyfill";

import { LANGUAGE_CODES } from "../../shared/lang";
import { sendToBackground } from "../../shared/messages";
import { sendTabMessageWithRecover } from "../../shared/tab-messaging";
import {
  PROMPT_PRESETS,
  resolvePromptPreset,
  type PromptPresetId,
} from "../../shared/prompt-presets";
import type {
  LangCode,
  MangaUpscaleModel,
  TranslationMode,
} from "../../shared/types";
import { Button, Select, Toggle } from "../shared/components";
import { HostPermissionBanner } from "../shared/host-permissions";
import {
  currentUiLocale,
  languageName,
  promptPresetLabel,
  promptPresetShortLabel,
  serviceName,
  setUiLocaleOverride,
  t,
} from "../shared/i18n";
import { useKConfig } from "../shared/k-config";
import {
  clearCache,
  getBrowserCommandBindings,
  getCacheCount,
} from "../shared/runtime";
import { getSelectableServiceEntries } from "../shared/service-options";
import { applyUiTheme, type UiTheme } from "../shared/theme";
import "../shared/styles.css";
import "./popup.css";

interface ActiveTab {
  id?: number;
  hostname?: string;
}

interface MenuStatus {
  text: string;
  isError?: boolean;
}

interface PopupMangaState {
  isMangaPage: boolean;
  chapterActive: boolean;
  chapterBusy?: boolean;
  chapterDone: number;
  chapterTotal: number;
  exportCount: number;
  activeUpscaleModel: MangaUpscaleModel;
  standaloneUpscaleActive: boolean;
  upscaleDone: number;
  upscaleSucceeded?: number;
  upscaleTotal: number;
  upscaleBusy: boolean;
}

const UPSCALE_OPTIONS: ReadonlyArray<{
  model: MangaUpscaleModel;
  labelKey:
    | "floatBall.upscaleOff"
    | "floatBall.upscaleArtcnn"
    | "floatBall.upscaleWaifu2x"
    | "floatBall.upscaleSpan";
}> = [
  { model: "off", labelKey: "floatBall.upscaleOff" },
  { model: "artcnn-c4f32", labelKey: "floatBall.upscaleArtcnn" },
  { model: "waifu2x-upconv7", labelKey: "floatBall.upscaleWaifu2x" },
  { model: "span-ludvae", labelKey: "floatBall.upscaleSpan" },
];

function isMangaUpscaleModel(value: unknown): value is MangaUpscaleModel {
  return (
    value === "off" ||
    value === "artcnn-c4f32" ||
    value === "waifu2x-upconv7" ||
    value === "span-ludvae"
  );
}

function parsePopupMangaState(raw: unknown): PopupMangaState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const candidate =
    "state" in raw &&
    typeof (raw as { state?: unknown }).state === "object" &&
    (raw as { state?: unknown }).state !== null
      ? (raw as { state: Record<string, unknown> }).state
      : (raw as Record<string, unknown>);
  if (typeof candidate.isMangaPage !== "boolean") return null;
  return {
    isMangaPage: candidate.isMangaPage,
    chapterActive: candidate.chapterActive === true,
    chapterBusy: candidate.chapterBusy === true,
    chapterDone:
      typeof candidate.chapterDone === "number" &&
      Number.isFinite(candidate.chapterDone)
        ? candidate.chapterDone
        : 0,
    chapterTotal:
      typeof candidate.chapterTotal === "number" &&
      Number.isFinite(candidate.chapterTotal)
        ? candidate.chapterTotal
        : 0,
    exportCount:
      typeof candidate.exportCount === "number" &&
      Number.isFinite(candidate.exportCount)
        ? candidate.exportCount
        : 0,
    activeUpscaleModel: isMangaUpscaleModel(candidate.activeUpscaleModel)
      ? candidate.activeUpscaleModel
      : "off",
    standaloneUpscaleActive: candidate.standaloneUpscaleActive === true,
    upscaleDone:
      typeof candidate.upscaleDone === "number" &&
      Number.isFinite(candidate.upscaleDone)
        ? candidate.upscaleDone
        : 0,
    upscaleSucceeded:
      typeof candidate.upscaleSucceeded === "number" &&
      Number.isFinite(candidate.upscaleSucceeded)
        ? candidate.upscaleSucceeded
        : undefined,
    upscaleTotal:
      typeof candidate.upscaleTotal === "number" &&
      Number.isFinite(candidate.upscaleTotal)
        ? candidate.upscaleTotal
        : 0,
    upscaleBusy: candidate.upscaleBusy === true,
  };
}

export function Popup(): preact.JSX.Element {
  const { config, error, updateConfig } = useKConfig();
  const [activeTab, setActiveTab] = useState<ActiveTab>({});
  const [translated, setTranslated] = useState(false);
  const [mangaState, setMangaState] = useState<PopupMangaState | null>(null);
  const [toggleError, setToggleError] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [menuStatus, setMenuStatus] = useState<MenuStatus>();
  const [serviceHint, setServiceHint] = useState<string>();
  const [clearCacheConfirmCount, setClearCacheConfirmCount] = useState<
    number | null
  >(null);
  const [commandShortcut, setCommandShortcut] = useState<{
    loaded: boolean;
    value: string;
  }>({ loaded: false, value: "" });
  const serviceSelectRef = useRef<HTMLSelectElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const mangaStateSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void getBrowserCommandBindings()
      .then((bindings) => {
        if (cancelled) return;
        const binding = bindings.find(
          (item) => item.name === "toggleTranslatePage",
        );
        if (binding) {
          setCommandShortcut({ loaded: true, value: binding.shortcut });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!moreOpen) return;
    const onOutsidePointer = (event: Event): void => {
      const target = event.target;
      if (target instanceof Node && moreRef.current?.contains(target)) return;
      setMoreOpen(false);
      setClearCacheConfirmCount(null);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMoreOpen(false);
        setClearCacheConfirmCount(null);
      }
    };
    document.addEventListener("pointerdown", onOutsidePointer);
    document.addEventListener("mousedown", onOutsidePointer);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onOutsidePointer);
      document.removeEventListener("mousedown", onOutsidePointer);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [moreOpen]);

  useEffect(() => {
    let cancelled = false;
    void getActiveTab()
      .then(async (tab) => {
        if (cancelled) return;
        setActiveTab(tab);
        if (tab.id === undefined) return;
        const seq = mangaStateSeqRef.current;
        const [pageState, mangaRaw] = await Promise.all([
          browser.tabs
            .sendMessage(tab.id, { type: "getPageState" })
            .catch(() => undefined),
          browser.tabs
            .sendMessage(tab.id, { type: "byok_manga_get_state" })
            .catch(() => undefined),
        ]);
        if (cancelled || !mountedRef.current) return;
        if (
          typeof pageState === "object" &&
          pageState !== null &&
          "translated" in pageState
        ) {
          setTranslated(
            (pageState as { translated?: unknown }).translated === true,
          );
        }
        if (seq !== mangaStateSeqRef.current) return;
        const parsedManga = parsePopupMangaState(mangaRaw);
        if (parsedManga) {
          setMangaState(parsedManga);
        }
      })
      .catch(console.error);
    return () => {
      cancelled = true;
    };
  }, []);

  const shouldPollManga = Boolean(
    activeTab.id !== undefined &&
      mangaState &&
      (mangaState.upscaleBusy ||
        mangaState.chapterBusy ||
        (mangaState.standaloneUpscaleActive &&
          mangaState.upscaleTotal > 0 &&
          mangaState.upscaleDone < mangaState.upscaleTotal) ||
        (mangaState.chapterActive &&
          mangaState.chapterTotal > 0 &&
          mangaState.chapterDone < mangaState.chapterTotal)),
  );

  useEffect(() => {
    const tabId = activeTab.id;
    if (!shouldPollManga || tabId === undefined) return;
    let cancelled = false;
    let inFlight = false;
    const timer = window.setInterval(() => {
      if (cancelled || inFlight) return;
      inFlight = true;
      const seq = mangaStateSeqRef.current;
      void browser.tabs
        .sendMessage(tabId, { type: "byok_manga_get_state" })
        .then((raw) => {
          if (
            cancelled ||
            !mountedRef.current ||
            seq !== mangaStateSeqRef.current
          ) {
            return;
          }
          const parsed = parsePopupMangaState(raw);
          if (parsed) setMangaState(parsed);
        })
        .catch(() => undefined)
        .finally(() => {
          inFlight = false;
        });
    }, 600);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeTab.id, shouldPollManga]);

  const uiTheme = (config as { uiTheme?: UiTheme } | undefined)?.uiTheme;
  useEffect(() => {
    applyUiTheme(uiTheme);
  }, [uiTheme]);

  if (!config) {
    return (
      <main class="popup-shell">
        <p class={error ? "ui-status ui-status-error" : "ui-status"}>
          {error ? t("common.saveFailed") : t("common.loading")}
        </p>
      </main>
    );
  }

  setUiLocaleOverride(config.uiLanguage);
  if (typeof document !== "undefined") {
    document.title = t("app.name");
    document.documentElement.lang = currentUiLocale();
  }

  const languageOptions = LANGUAGE_CODES.filter((code) => code !== "auto").map(
    (code) => ({
      value: code,
      label: languageName(code),
    }),
  );

  const hostname = activeTab.hostname;
  const always = hostname
    ? config.alwaysTranslateSites.includes(hostname)
    : false;
  const never = hostname
    ? config.neverTranslateSites.includes(hostname)
    : false;
  const services = getSelectableServiceEntries(config.services, [
    config.service,
  ]).map(([id, svc]) => ({
    value: id,
    label: (svc as { name?: string }).name || serviceName(id),
  }));

  const togglePage = async (): Promise<void> => {
    if (activeTab.id === undefined) {
      setToggleError(true);
      return;
    }
    try {
      await sendTabMessageWithRecover(activeTab.id, {
        type: "toggleTranslate",
        tabId: activeTab.id,
      });
      setTranslated((value) => !value);
      setToggleError(false);
    } catch {
      setToggleError(true);
    }
  };

  const closeMoreMenu = (): void => {
    setMoreOpen(false);
    setClearCacheConfirmCount(null);
  };

  const refreshMangaState = async (
    tabId: number,
    expectedSeq: number = mangaStateSeqRef.current,
  ): Promise<void> => {
    try {
      const raw = await browser.tabs.sendMessage(tabId, {
        type: "byok_manga_get_state",
      });
      if (!mountedRef.current || expectedSeq !== mangaStateSeqRef.current) {
        return;
      }
      const parsed = parsePopupMangaState(raw);
      if (parsed) setMangaState(parsed);
    } catch {
      // Ignore on restricted pages.
    }
  };

  const triggerManga = async (): Promise<void> => {
    if (activeTab.id === undefined) return;
    if (config.manga && !config.manga.enabled) {
      setMenuStatus({ text: t("floatBall.mangaDisabled"), isError: true });
      return;
    }
    const seq = ++mangaStateSeqRef.current;
    const wasChapterActive = mangaState?.chapterActive === true;
    try {
      const res = await sendTabMessageWithRecover(activeTab.id, {
        type: "byok_manga_toggle_chapter",
      });
      if (!mountedRef.current || seq !== mangaStateSeqRef.current) return;
      const parsed = parsePopupMangaState(res);
      if (parsed) {
        setMangaState(parsed);
      } else {
        void refreshMangaState(activeTab.id, seq);
      }
      const isNowActive = parsed ? parsed.chapterActive : !wasChapterActive;
      setMenuStatus(
        isNowActive ? { text: t("popup.mangaTriggered") } : undefined,
      );
    } catch {
      if (!mountedRef.current || seq !== mangaStateSeqRef.current) return;
      setMenuStatus({ text: t("popup.pageNotReady"), isError: true });
    }
  };

  const selectMangaUpscale = async (
    model: MangaUpscaleModel,
  ): Promise<void> => {
    if (activeTab.id === undefined) return;
    const seq = ++mangaStateSeqRef.current;
    const prevState = mangaState;
    setMangaState((prev) =>
      prev
        ? {
            ...prev,
            activeUpscaleModel: model,
            standaloneUpscaleActive: model !== "off" && !prev.chapterActive,
            upscaleBusy: model !== "off" && !prev.chapterActive,
            ...(model === "off"
              ? { upscaleDone: 0, upscaleSucceeded: 0, upscaleTotal: 0 }
              : {}),
          }
        : prev,
    );
    try {
      const res = await sendTabMessageWithRecover(activeTab.id, {
        type: "byok_manga_set_upscale",
        model,
      });
      if (!mountedRef.current || seq !== mangaStateSeqRef.current) return;
      const parsed = parsePopupMangaState(res);
      if (parsed) {
        setMangaState(parsed);
        return;
      }
      setMangaState(prevState);
      if (
        typeof res === "object" &&
        res !== null &&
        (res as { ok?: unknown }).ok === false
      ) {
        setMenuStatus({ text: t("popup.pageNotReady"), isError: true });
      } else {
        void refreshMangaState(activeTab.id, seq);
      }
    } catch {
      if (!mountedRef.current || seq !== mangaStateSeqRef.current) return;
      setMangaState(prevState);
      setMenuStatus({ text: t("popup.pageNotReady"), isError: true });
    }
  };

  const triggerMangaExport = async (format: "pdf" | "zip"): Promise<void> => {
    if (activeTab.id === undefined) return;
    try {
      await sendTabMessageWithRecover(activeTab.id, {
        type: "byok_manga_export",
        format,
      });
    } catch {
      setMenuStatus({ text: t("popup.pageNotReady"), isError: true });
    }
  };

  const triggerPickImage = async (): Promise<void> => {
    closeMoreMenu();
    if (activeTab.id === undefined) return;
    if (config.manga && !config.manga.enabled) {
      setMenuStatus({ text: t("floatBall.mangaDisabled"), isError: true });
      return;
    }
    try {
      await sendTabMessageWithRecover(activeTab.id, {
        type: "byok_manga_pick_image",
      });
      try {
        window.close?.();
      } catch {
        // Ignore in test or restricted environments.
      }
    } catch {
      setMenuStatus({ text: t("popup.pageNotReady"), isError: true });
    }
  };

  const requestClearCache = async (): Promise<void> => {
    try {
      const count = await getCacheCount();
      if (count === undefined) {
        closeMoreMenu();
        setMenuStatus({ text: t("data.cacheClearFailed"), isError: true });
        return;
      }
      setClearCacheConfirmCount(count);
    } catch {
      closeMoreMenu();
      setMenuStatus({ text: t("data.cacheClearFailed"), isError: true });
    }
  };

  const confirmClearCache = async (): Promise<void> => {
    closeMoreMenu();
    const [webCount, mangaRes] = await Promise.all([
      clearCache().catch(() => undefined),
      browser.runtime
        .sendMessage({
          type: "byok_purge_manga_cache",
          maxAgeMs: 0,
        })
        .catch(() => undefined) as Promise<
        { ok?: boolean; removed?: number } | undefined
      >,
    ]);
    const mangaCount =
      mangaRes?.ok === true && typeof mangaRes.removed === "number"
        ? mangaRes.removed
        : undefined;
    if (typeof webCount !== "number" || typeof mangaCount !== "number") {
      setMenuStatus({
        text:
          typeof webCount === "number"
            ? t("popup.clearRecentMangaFailed", { count: webCount })
            : typeof mangaCount === "number"
              ? t("popup.clearRecentWebFailed", { count: mangaCount })
              : t("data.cacheClearFailed"),
        isError: true,
      });
      return;
    }
    setMenuStatus({
      text:
        mangaCount > 0
          ? t("popup.cacheClearedWithManga", {
              count: webCount,
              mangaCount,
            })
          : t("popup.cacheCleared", { count: webCount }),
    });
  };

  const cycleTheme = (): void => {
    const order: UiTheme[] = ["system", "light", "dark"];
    const current = uiTheme ?? "system";
    const next = order[(order.indexOf(current) + 1) % order.length]!;
    void updateConfig({ uiTheme: next } as Partial<typeof config>).catch(
      console.error,
    );
  };

  const setSiteRule = (kind: "always" | "never", checked: boolean): void => {
    if (!hostname) return;
    void updateConfig((current) => {
      const withoutHost = (sites: string[]) =>
        sites.filter((site) => site !== hostname);
      return kind === "always"
        ? {
            alwaysTranslateSites: checked
              ? [...withoutHost(current.alwaysTranslateSites), hostname]
              : withoutHost(current.alwaysTranslateSites),
            neverTranslateSites: withoutHost(current.neverTranslateSites),
          }
        : {
            neverTranslateSites: checked
              ? [...withoutHost(current.neverTranslateSites), hostname]
              : withoutHost(current.neverTranslateSites),
            alwaysTranslateSites: withoutHost(current.alwaysTranslateSites),
          };
    }).catch(console.error);
  };

  const themeTitle =
    uiTheme === "dark"
      ? t("popup.themeDark")
      : uiTheme === "light"
        ? t("popup.themeLight")
        : t("popup.themeSystem");

  const mangaButtonLabel = mangaState?.chapterActive
    ? mangaState.chapterTotal > 0 &&
      mangaState.chapterDone < mangaState.chapterTotal
      ? t("popup.mangaProgress", {
          done: mangaState.chapterDone,
          total: mangaState.chapterTotal,
        })
      : t("popup.mangaRestore")
    : t("popup.manga");

  const showContextualManga = Boolean(
    config.manga?.enabled !== false &&
      mangaState &&
      (mangaState.isMangaPage ||
        mangaState.chapterActive ||
        mangaState.standaloneUpscaleActive ||
        mangaState.exportCount > 0),
  );

  const upscaleHeading =
    mangaState &&
    mangaState.standaloneUpscaleActive &&
    mangaState.upscaleTotal > 0
      ? mangaState.upscaleBusy ||
        mangaState.upscaleDone < mangaState.upscaleTotal
        ? t("floatBall.upscaleProgress", {
            done: mangaState.upscaleDone,
            total: mangaState.upscaleTotal,
          })
        : t("floatBall.upscaleDone", {
            count: mangaState.upscaleSucceeded ?? mangaState.upscaleDone,
          })
      : t("floatBall.upscaleLabel");

  return (
    <main class="popup-shell">
      <header class="popup-header">
        <div class="popup-brand">
          <img
            class="popup-brand-icon"
            src="icons/icon-32.png"
            alt=""
            width="22"
            height="22"
          />
          <h1>{t("app.name")}</h1>
        </div>
        <div class="popup-header-right">
          {hostname && <span class="popup-host">{hostname}</span>}
          <button
            type="button"
            class="popup-icon-btn"
            title={themeTitle}
            aria-label={themeTitle}
            onClick={cycleTheme}
          >
            {uiTheme === "dark" ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            ) : uiTheme === "light" ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="12" cy="12" r="5" />
                <line x1="12" y1="1" x2="12" y2="3" />
                <line x1="12" y1="21" x2="12" y2="23" />
                <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                <line x1="1" y1="12" x2="3" y2="12" />
                <line x1="21" y1="12" x2="23" y2="12" />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="2" y="3" width="20" height="14" rx="2" />
                <line x1="8" y1="21" x2="16" y2="21" />
                <line x1="12" y1="17" x2="12" y2="21" />
              </svg>
            )}
          </button>
          <button
            type="button"
            class="popup-icon-btn"
            title={t("popup.settings")}
            aria-label={t("popup.settings")}
            onClick={() => void browser.runtime.openOptionsPage()}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>
      </header>

      <HostPermissionBanner
        compact
        onGranted={() => {
          setToggleError(false);
          if (activeTab.id !== undefined) {
            void refreshMangaState(activeTab.id);
          }
        }}
      />

      <div class="popup-primary-actions">
        <Button
          variant="primary"
          class="popup-toggle-button"
          onClick={() => void togglePage()}
        >
          {translated ? t("popup.showOriginal") : t("popup.translate")}
        </Button>
        <Button
          variant="secondary"
          class={mangaState?.chapterActive ? "popup-manga-active" : undefined}
          aria-pressed={mangaState?.chapterActive ? true : undefined}
          title={t("popup.mangaTitle")}
          onClick={() => void triggerManga()}
        >
          {mangaButtonLabel}
        </Button>
        {config.sidePanel?.enabled !== false && (
          <Button
            variant="secondary"
            title={t("popup.textTitle")}
            onClick={() =>
              void openSidePanel(activeTab.id).then(() => {
                try {
                  window.close?.();
                } catch {
                  // Ignore in test or restricted environments.
                }
              })
            }
          >
            {t("popup.text")}
          </Button>
        )}
      </div>
      {toggleError && (
        <p role="alert" class="ui-status ui-status-error">
          {t("popup.toggleFailed")}
        </p>
      )}

      <div class="popup-fields">
        <div class="popup-row-field">
          <label for="popup-service">{t("popup.service")}</label>
          <Select
            id="popup-service"
            selectRef={serviceSelectRef}
            value={config.service}
            options={services}
            onChange={(nextService) => {
              const svc = config.services[nextService];
              const keyFreeKinds = new Set([
                "google",
                "bing",
                "ollama",
                "yandex-free",
                "transmart",
                "deeplx",
                "custom-http",
                "mock",
              ]);
              const appSecretKinds = new Set([
                "volc",
                "tencent",
                "baidu",
                "youdao",
                "aliyun",
                "papago",
              ]);
              const kind = svc?.kind ?? nextService;
              const keyFree =
                keyFreeKinds.has(nextService) || keyFreeKinds.has(kind);
              const needsAppSecret =
                appSecretKinds.has(nextService) || appSecretKinds.has(kind);
              const hasCustomHeaders = Boolean(
                svc?.headers && Object.keys(svc.headers).length > 0,
              );
              const hasCredentials = needsAppSecret
                ? Boolean(svc?.appId?.trim() && svc?.secret?.trim())
                : Boolean(svc?.apiKey?.trim()) || hasCustomHeaders;
              const isLocalEndpoint = Boolean(
                svc?.baseUrl &&
                  /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[^/]+\.local)(?::\d+)?(\/|$)/i.test(
                    svc.baseUrl.trim(),
                  ),
              );
              if (svc && !keyFree && !hasCredentials && !isLocalEndpoint) {
                setServiceHint(t("popup.apiKeyRequired"));
                if (serviceSelectRef.current) {
                  serviceSelectRef.current.value = config.service;
                }
                return;
              }
              setServiceHint(undefined);
              void updateConfig({ service: nextService }).catch(console.error);
            }}
          />
        </div>
        {serviceHint && (
          <p role="status" class="ui-status ui-status-error">
            {serviceHint}
          </p>
        )}
        <div class="popup-row-field">
          <label for="popup-target">{t("popup.targetLanguage")}</label>
          <Select
            id="popup-target"
            value={config.targetLanguage}
            options={languageOptions}
            onChange={(targetLanguage) => {
              void updateConfig({
                targetLanguage: targetLanguage as LangCode,
              }).catch(console.error);
            }}
          />
        </div>
        <div class="popup-row-field">
          <label for="popup-expert">{t("popup.expertPreset")}</label>
          <Select
            id="popup-expert"
            value={
              (config as { promptPreset?: PromptPresetId }).promptPreset ??
              "auto"
            }
            options={[
              {
                value: "auto",
                label: t("popup.expertAuto", {
                  preset: promptPresetShortLabel(
                    resolvePromptPreset("auto", hostname),
                  ),
                }),
              },
              ...PROMPT_PRESETS.map((preset) => ({
                value: preset.id,
                label: promptPresetLabel(preset.id),
              })),
            ]}
            onChange={(promptPreset) => {
              void updateConfig({
                promptPreset: promptPreset as PromptPresetId,
              } as Partial<typeof config>).catch(console.error);
            }}
          />
        </div>
      </div>

      <div class="popup-mode-bar">
        <div class="segmented" role="group" aria-label={t("popup.mode")}>
          {(["dual", "translation"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={config.translationMode === mode}
              onClick={() => {
                void updateConfig({
                  translationMode: mode as TranslationMode,
                }).catch(console.error);
              }}
            >
              {t(mode === "dual" ? "mode.dual" : "mode.translation")}
            </button>
          ))}
        </div>
      </div>

      {showContextualManga && mangaState && (
        <section
          class="popup-section popup-manga"
          aria-label={t("popup.mangaSection")}
        >
          <h2 class="popup-manga-heading">{upscaleHeading}</h2>
          <div
            class="segmented popup-upscale-segmented"
            role="group"
            aria-label={t("floatBall.upscaleLabel")}
          >
            {UPSCALE_OPTIONS.map((option) => (
              <button
                key={option.model}
                type="button"
                aria-pressed={mangaState.activeUpscaleModel === option.model}
                onClick={() => void selectMangaUpscale(option.model)}
              >
                {t(option.labelKey)}
              </button>
            ))}
          </div>
          <div class="popup-manga-actions">
            <button
              type="button"
              class="popup-manga-action-btn"
              onClick={() => void triggerPickImage()}
            >
              {t("popup.pickImageShort")}
            </button>
            {mangaState.exportCount > 0 && (
              <>
                <button
                  type="button"
                  class="popup-manga-action-btn"
                  onClick={() => void triggerMangaExport("pdf")}
                >
                  {t("popup.exportPdfShort", { count: mangaState.exportCount })}
                </button>
                <button
                  type="button"
                  class="popup-manga-action-btn"
                  onClick={() => void triggerMangaExport("zip")}
                >
                  {t("popup.exportZipShort", { count: mangaState.exportCount })}
                </button>
              </>
            )}
          </div>
        </section>
      )}

      <div class="popup-divider" />

      <section class="popup-section popup-site">
        <h2>{t("popup.currentSite")}</h2>
        {hostname ? (
          <>
            <Toggle
              checked={always}
              label={t("popup.alwaysTranslate")}
              onChange={(checked) => setSiteRule("always", checked)}
            />
            <Toggle
              checked={never}
              label={t("popup.neverTranslate")}
              onChange={(checked) => setSiteRule("never", checked)}
            />
          </>
        ) : (
          <p class="ui-status">{t("popup.noSite")}</p>
        )}
        <div class="popup-floatball-row">
          <Toggle
            checked={Boolean(config.floatBall?.enabled)}
            label={t("popup.showFloatBall")}
            onChange={(enabled) => {
              void updateConfig((current) => ({
                floatBall: { ...current.floatBall, enabled },
              })).catch(console.error);
              if (enabled && activeTab.id !== undefined) {
                void browser.tabs
                  .sendMessage(activeTab.id, {
                    type: "byok_float_ball_restore_page",
                  })
                  .catch(() => undefined);
              }
            }}
          />
        </div>
      </section>

      {error && (
        <p role="alert" class="ui-status ui-status-error">
          {t("common.saveFailed")}
        </p>
      )}

      <footer class="popup-footer">
        <div class="popup-footer-actions">
          <div class="popup-more" ref={moreRef}>
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              onClick={() => {
                setMoreOpen((open) => {
                  if (open) setClearCacheConfirmCount(null);
                  return !open;
                });
              }}
            >
              {t("popup.more")}
            </button>
            {moreOpen && (
              <div class="popup-more-menu" role="menu">
                <MenuButton
                  label={t("floatBall.pickImage")}
                  onClick={() => void triggerPickImage()}
                />
                <MenuButton
                  label={t("popup.settings")}
                  onClick={() => {
                    closeMoreMenu();
                    void browser.runtime.openOptionsPage();
                  }}
                />
                {config.sidePanel?.enabled !== false && (
                  <MenuButton
                    label={t("popup.openSidePanel")}
                    onClick={() => {
                      closeMoreMenu();
                      void openSidePanel(activeTab.id);
                    }}
                  />
                )}
                <MenuButton
                  label={t("popup.mangaStudio")}
                  onClick={() => {
                    closeMoreMenu();
                    void openExtensionPage("src/manga-studio/index.html");
                  }}
                />
                <MenuButton
                  label={t("popup.translatePdf")}
                  onClick={() => {
                    closeMoreMenu();
                    void openExtensionPage("src/pdf/index.html");
                  }}
                />
                <MenuButton
                  label={t("popup.translateEpub")}
                  onClick={() => {
                    closeMoreMenu();
                    void openExtensionPage("src/epub/index.html");
                  }}
                />
                <MenuButton
                  label={t("popup.translateSubtitle")}
                  onClick={() => {
                    closeMoreMenu();
                    void openExtensionPage("src/subtitle-file/index.html");
                  }}
                />
                <MenuButton
                  label={t("popup.shortcuts")}
                  onClick={() => {
                    closeMoreMenu();
                    void browser.tabs.create({
                      url: "chrome://extensions/shortcuts",
                    });
                  }}
                />
                {clearCacheConfirmCount !== null ? (
                  <div
                    class="popup-confirm-box"
                    role="group"
                    aria-label={t("popup.clearCache")}
                  >
                    <p class="popup-confirm-text">
                      {t("popup.clearCacheConfirm", {
                        count: clearCacheConfirmCount,
                      })}
                    </p>
                    <div class="popup-confirm-actions">
                      <button
                        type="button"
                        class="popup-confirm-danger"
                        onClick={() => void confirmClearCache()}
                      >
                        {t("common.confirm")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setClearCacheConfirmCount(null)}
                      >
                        {t("common.cancel")}
                      </button>
                    </div>
                  </div>
                ) : (
                  <MenuButton
                    label={t("popup.clearCache")}
                    onClick={() => void requestClearCache()}
                  />
                )}
                <MenuButton
                  label={t("popup.configTransfer")}
                  onClick={() => {
                    closeMoreMenu();
                    void openExtensionPage("options.html#data");
                  }}
                />
                <MenuButton
                  label={t("popup.feedback")}
                  onClick={() => {
                    closeMoreMenu();
                    void browser.tabs.create({
                      url: "https://github.com/RAMU324E/byok-translate/issues",
                    });
                  }}
                />
              </div>
            )}
          </div>
          <button
            type="button"
            title={t("popup.clearRecentCacheTitle")}
            onClick={() => {
              const thirtyMinutesMs = 30 * 60 * 1000;
              void Promise.all([
                browser.runtime
                  .sendMessage({
                    type: "clearCache",
                    maxAgeMs: thirtyMinutesMs,
                  })
                  .catch(() => undefined) as Promise<
                  { cleared?: number } | undefined
                >,
                browser.runtime
                  .sendMessage({
                    type: "byok_purge_manga_cache",
                    maxAgeMs: thirtyMinutesMs,
                  })
                  .catch(() => undefined) as Promise<
                  { ok?: boolean; removed?: number } | undefined
                >,
              ])
                .then(([webRes, mangaRes]) => {
                  const webCount = webRes?.cleared;
                  const mangaCount = mangaRes?.ok === true ? mangaRes.removed : undefined;
                  if (typeof webCount !== "number" || typeof mangaCount !== "number") {
                    setMenuStatus({
                      text:
                        typeof webCount === "number"
                          ? t("popup.clearRecentMangaFailed", { count: webCount })
                          : typeof mangaCount === "number"
                            ? t("popup.clearRecentWebFailed", { count: mangaCount })
                            : t("popup.clearRecentFailed"),
                      isError: true,
                    });
                    return;
                  }
                  if (webCount === 0 && mangaCount === 0) {
                    setMenuStatus({ text: t("popup.clearRecentEmpty") });
                  } else if (webCount > 0 && mangaCount > 0) {
                    setMenuStatus({
                      text: t("popup.clearRecentBoth", {
                        webCount,
                        mangaCount,
                      }),
                    });
                  } else if (mangaCount > 0) {
                    setMenuStatus({
                      text: t("popup.clearRecentManga", { count: mangaCount }),
                    });
                  } else {
                    setMenuStatus({
                      text: t("popup.clearRecentWeb", { count: webCount }),
                    });
                  }
                })
                .catch(() =>
                  setMenuStatus({
                    text: t("popup.clearRecentFailed"),
                    isError: true,
                  }),
                );
            }}
          >
            {t("popup.clearRecentCache")}
          </button>
        </div>
        <span>
          {t("popup.shortcut", {
            shortcut: commandShortcut.loaded
              ? commandShortcut.value || t("shortcuts.unknown")
              : config.shortcuts.toggleTranslatePage || t("shortcuts.unknown"),
          })}
        </span>
      </footer>
      {menuStatus && (
        <p
          role={menuStatus.isError ? "alert" : "status"}
          class={menuStatus.isError ? "ui-status ui-status-error" : "ui-status"}
        >
          {menuStatus.text}
        </p>
      )}
    </main>
  );
}

function MenuButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}): preact.JSX.Element {
  return (
    <button
      type="button"
      role="menuitem"
      class="popup-more-item"
      onClick={onClick}
    >
      {label}
    </button>
  );
}

async function openExtensionPage(path: string): Promise<void> {
  await browser.tabs.create({ url: browser.runtime.getURL(path) });
}

function sidePanelFallbackPath(tabId: number | undefined): string {
  return tabId !== undefined
    ? `src/ui/sidepanel/index.html?sourceTabId=${encodeURIComponent(String(tabId))}`
    : "src/ui/sidepanel/index.html";
}

async function openSidePanel(tabId: number | undefined): Promise<void> {
  // Mobile Chromium browsers (e.g. Android Edge Canary) expose chrome.sidePanel.open
  // as a silent no-op without visible side-panel UI; open as a dedicated tab instead.
  if (
    typeof navigator !== "undefined" &&
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "")
  ) {
    await openExtensionPage(sidePanelFallbackPath(tabId));
    return;
  }

  const sidebarAction =
    (
      browser as unknown as {
        sidebarAction?: { open?: () => Promise<void> };
      }
    ).sidebarAction ??
    (
      globalThis as unknown as {
        browser?: { sidebarAction?: { open?: () => Promise<void> } };
      }
    ).browser?.sidebarAction;
  if (typeof sidebarAction?.open === "function") {
    try {
      await sidebarAction.open();
      return;
    } catch {
      // Fall through to opening as an extension tab.
    }
  }

  const chromeApi = (
    globalThis as unknown as {
      chrome?: {
        sidePanel?: {
          open(options: { tabId?: number; windowId?: number }): Promise<void>;
        };
        windows?: {
          getCurrent(): Promise<{ id?: number }>;
        };
      };
    }
  ).chrome;

  if (tabId !== undefined) {
    if (chromeApi?.sidePanel?.open) {
      try {
        await chromeApi.sidePanel.open({ tabId });
        return;
      } catch {
        // Mobile browsers without Chrome SidePanel throw here; fall through to tab fallback.
      }
    }
    try {
      const res = await sendToBackground({ type: "openSidePanel", tabId });
      if (res?.opened !== false) return;
    } catch {
      // Fall through to opening as an extension tab.
    }
    await openExtensionPage(sidePanelFallbackPath(tabId));
    return;
  }

  if (chromeApi?.sidePanel?.open && chromeApi.windows?.getCurrent) {
    try {
      const currentWindow = await chromeApi.windows.getCurrent();
      if (currentWindow?.id !== undefined) {
        await chromeApi.sidePanel.open({ windowId: currentWindow.id });
        return;
      }
    } catch {
      // Fall through to opening as an extension tab.
    }
  }

  await openExtensionPage(sidePanelFallbackPath(tabId));
}

async function getActiveTab(): Promise<ActiveTab> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return {};
  return { id: tab.id, hostname: hostnameFromUrl(tab.url) };
}

function hostnameFromUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.hostname
      : undefined;
  } catch {
    return undefined;
  }
}

const root = document.getElementById("app");
if (root) render(<Popup />, root);
