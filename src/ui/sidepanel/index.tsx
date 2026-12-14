import { render } from "preact";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";
import browser from "webextension-polyfill";

import {
  createAssistantClient,
  runAssistant,
  type AssistantChatMessage,
  type AssistantClient,
} from "../../shared/k-assistant";
import { LANGUAGE_CODES } from "../../shared/lang";
import type { LangCode } from "../../shared/types";
import { Button, Select } from "../shared/components";
import {
  currentUiLocale,
  languageName,
  serviceName,
  setUiLocaleOverride,
  t,
} from "../shared/i18n";
import { useKConfig } from "../shared/k-config";
import { getSelectableServiceEntries } from "../shared/service-options";
import { applyUiTheme, type UiTheme } from "../shared/theme";
import "../shared/styles.css";
import "./sidepanel.css";

const HISTORY_KEY = "kSidePanelHistory";

export interface TranslationHistoryItem {
  source: string;
  translation: string;
  from: LangCode;
  to: LangCode;
  service: string;
  createdAt: number;
}

interface SidePanelProps {
  assistant?: AssistantClient;
}

type PanelTab = "translate" | "chat";

export function SidePanel({ assistant }: SidePanelProps): preact.JSX.Element {
  const client = useMemo(
    () => assistant ?? createAssistantClient(),
    [assistant],
  );
  const { config, error, updateConfig } = useKConfig();
  const uiTheme = (config as { uiTheme?: UiTheme } | undefined)?.uiTheme;
  useEffect(() => {
    applyUiTheme(uiTheme);
  }, [uiTheme]);

  const [activeTab, setActiveTab] = useState<PanelTab>("translate");
  const [source, setSource] = useState("");
  const [output, setOutput] = useState("");
  const [copied, setCopied] = useState(false);
  const [working, setWorking] = useState(false);
  const [history, setHistory] = useState<TranslationHistoryItem[]>([]);
  const [historyReady, setHistoryReady] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [messages, setMessages] = useState<AssistantChatMessage[]>([]);
  const [status, setStatus] = useState<string>();

  const tabIdRef = useRef<number>();
  const windowIdRef = useRef<number>();
  const selfTabIdRef = useRef<number>();
  const pushedSelectionRef = useRef("");
  const copyTimerRef = useRef<number>();
  const outputRevision = useRef(0);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // An in-flight translation may still finish and enter history after an edit.
  const replaceOutput = (text = ""): void => {
    outputRevision.current++;
    setOutput(text);
    setCopied(false);
    setStatus(undefined);
  };

  useLayoutEffect(() => {
    replaceOutput();
  }, [
    config?.sourceLanguage,
    config?.sidePanel.targetLanguage ?? config?.targetLanguage,
    config?.sidePanel.service ?? config?.service,
  ]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== undefined) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const container = messagesEndRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages]);

  useEffect(() => {
    let disposed = false;
    let refreshSeq = 0;

    const refreshActiveTab = async (): Promise<void> => {
      const seq = ++refreshSeq;
      try {
        const selfTab = await (
          browser.tabs as unknown as {
            getCurrent?: () => Promise<{ id?: number; windowId?: number } | undefined>;
          }
        ).getCurrent?.().catch(() => undefined);
        if (!disposed && selfTab?.id !== undefined) {
          selfTabIdRef.current = selfTab.id;
        }
        if (!disposed && selfTab?.windowId !== undefined) {
          windowIdRef.current = selfTab.windowId;
        }

        const resolved = await resolveTargetBrowserTab(selfTab?.id);
        if (!disposed && seq === refreshSeq) {
          tabIdRef.current = resolved.id;
          if (resolved.windowId !== undefined) {
            windowIdRef.current = resolved.windowId;
          }
        }
      } catch {
        // Ignore transient tab query errors.
      }
    };

    void refreshActiveTab();
    void loadHistory().then((items) => {
      if (disposed) return;
      setHistory(items);
      setHistoryReady(true);
    });

    const onActivated = (activeInfo: {
      tabId: number;
      windowId?: number;
    }): void => {
      if (
        windowIdRef.current !== undefined &&
        activeInfo.windowId !== undefined &&
        activeInfo.windowId !== windowIdRef.current
      ) {
        return;
      }
      if (
        selfTabIdRef.current !== undefined &&
        activeInfo.tabId === selfTabIdRef.current
      ) {
        return;
      }
      ++refreshSeq;
      if (!disposed) {
        tabIdRef.current = activeInfo.tabId;
        pushedSelectionRef.current = "";
      }
    };

    const onUpdated = (
      updatedTabId: number,
      changeInfo: { status?: string; url?: string },
    ): void => {
      if (updatedTabId !== tabIdRef.current) return;
      if (changeInfo.url !== undefined && !disposed) {
        pushedSelectionRef.current = "";
      }
    };

    const listener = (message: unknown): void => {
      if (
        isRecord(message) &&
        message.type === "sidePanelSelection" &&
        typeof message.text === "string"
      ) {
        pushedSelectionRef.current = message.text.trim();
        setActiveTab("chat");
      }
    };

    browser.runtime.onMessage.addListener(listener);
    browser.tabs.onActivated?.addListener(onActivated);
    browser.tabs.onUpdated?.addListener(onUpdated);
    return () => {
      disposed = true;
      browser.runtime.onMessage.removeListener(listener);
      browser.tabs.onActivated?.removeListener(onActivated);
      browser.tabs.onUpdated?.removeListener(onUpdated);
    };
  }, []);

  const historyLimit = config?.sidePanel.historyLimit;
  useEffect(() => {
    if (!historyReady || historyLimit === undefined) return;
    if (history.length > historyLimit) {
      const trimmed = history.slice(0, historyLimit);
      setHistory(trimmed);
      void saveHistory(trimmed);
    }
  }, [history, historyLimit, historyReady]);

  if (!config) {
    return (
      <main class="side-shell">
        <p class={error ? "ui-status ui-status-error" : "ui-status"}>
          {error ? t("common.failed") : t("common.loading")}
        </p>
      </main>
    );
  }

  setUiLocaleOverride(config.uiLanguage);
  if (typeof document !== "undefined") {
    document.title = t("app.name");
    document.documentElement.lang = currentUiLocale();
  }

  const service = config.sidePanel.service ?? config.service;
  const targetLanguage =
    config.sidePanel.targetLanguage ?? config.targetLanguage;
  const serviceOptions = getSelectableServiceEntries(config.services, [
    service,
  ]).map(([id, svc]) => ({
    value: id,
    label: (svc as { name?: string }).name || serviceName(id),
  }));
  const languageOptions = LANGUAGE_CODES.filter((code) => code !== "auto").map(
    (code) => ({ value: code, label: languageName(code) }),
  );

  const translate = async (): Promise<void> => {
    const trimmed = source.trim();
    if (!trimmed || working) return;
    setWorking(true);
    replaceOutput();
    const revision = outputRevision.current;
    const showTranslation = (text: string): void => {
      if (revision === outputRevision.current) setOutput(text);
    };
    try {
      const translation = await runAssistant(
        client,
        {
          kind: "translate",
          text: trimmed,
          service,
          from: config.sourceLanguage,
          to: targetLanguage,
        },
        showTranslation,
      );
      showTranslation(translation);
      setHistory((items) => {
        const next = [
          {
            source: trimmed,
            translation,
            from: config.sourceLanguage,
            to: targetLanguage,
            service,
            createdAt: Date.now(),
          },
          ...items,
        ].slice(0, config.sidePanel.historyLimit);
        void saveHistory(next);
        return next;
      });
    } catch (cause) {
      if (revision === outputRevision.current) {
        setStatus(formatErrorMessage(cause));
      }
    } finally {
      setWorking(false);
    }
  };

  const copyOutput = async (): Promise<void> => {
    if (!output) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(output);
      }
      setCopied(true);
      if (copyTimerRef.current !== undefined) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 1500);
    } catch {
      setStatus(t("common.failed"));
    }
  };

  const sendChat = async (rawText = chatInput): Promise<void> => {
    const text = rawText.trim();
    if (!text || working) return;
    const prior = [...messages, { role: "user", content: text } as const];
    setMessages([...prior, { role: "assistant", content: "" }]);
    if (rawText === chatInput) {
      setChatInput("");
    }
    setWorking(true);
    setStatus(undefined);
    try {
      const response = await runAssistant(
        client,
        { kind: "chat", text, service, history: messages },
        (partial) =>
          setMessages([...prior, { role: "assistant", content: partial }]),
      );
      setMessages([...prior, { role: "assistant", content: response }]);
    } catch (cause) {
      setMessages(prior);
      setStatus(formatErrorMessage(cause));
    } finally {
      setWorking(false);
    }
  };

  const resolvePageSelection = async (): Promise<string> => {
    if (pushedSelectionRef.current) {
      const text = pushedSelectionRef.current;
      pushedSelectionRef.current = "";
      return text;
    }
    if (tabIdRef.current !== undefined) {
      return readSelection(tabIdRef.current);
    }
    return "";
  };

  const explainSelection = async (): Promise<void> => {
    if (working) return;
    const text = await resolvePageSelection();
    if (!text) {
      setStatus(t("side.noSelection"));
      return;
    }
    setActiveTab("chat");
    await sendChat(t("side.explainPrompt", { text }));
  };

  const summarizeSelection = async (): Promise<void> => {
    if (working) return;
    const text = await resolvePageSelection();
    if (!text) {
      setStatus(t("side.noSelection"));
      return;
    }
    setActiveTab("chat");
    await sendChat(t("side.quickSummarizePrompt", { text }));
  };

  return (
    <main class="side-shell">
      <header class="side-header">
        <div class="side-brand">
          <img
            src="../../../icons/icon-32.png"
            alt=""
            width="20"
            height="20"
            class="side-brand-icon"
          />
          <h1>{t("app.name")}</h1>
        </div>
        <div class="side-header-actions">
          <button
            type="button"
            class="side-explain-pill"
            disabled={working}
            onClick={() => void explainSelection()}
          >
            <svg
              aria-hidden="true"
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z" />
            </svg>
            <span>{t("side.explainSelection")}</span>
          </button>
          <button
            type="button"
            class="side-icon-btn"
            title={t("popup.settings")}
            aria-label={t("popup.settings")}
            onClick={() => void browser.runtime.openOptionsPage?.()}
          >
            <svg
              aria-hidden="true"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>
      </header>

      <nav class="side-tabs" role="tablist">
        <button
          id="side-tab-translate"
          type="button"
          role="tab"
          aria-selected={activeTab === "translate"}
          aria-controls="side-panel-translate"
          onClick={() => {
            setActiveTab("translate");
            setStatus(undefined);
          }}
        >
          {t("side.textTab")}
        </button>
        <button
          id="side-tab-chat"
          type="button"
          role="tab"
          aria-selected={activeTab === "chat"}
          aria-controls="side-panel-chat"
          onClick={() => {
            setActiveTab("chat");
            setStatus(undefined);
          }}
        >
          {t("side.chatTab")}
        </button>
      </nav>

      <div class="side-toolbar">
        <Select
          id="side-service"
          ariaLabel={t("popup.service")}
          value={service}
          options={serviceOptions}
          onChange={(next) =>
            void updateConfig((current) => ({
              sidePanel: { ...current.sidePanel, service: next },
            }))
          }
        />
        {activeTab === "translate" && (
          <>
            <span class="side-toolbar-arrow" aria-hidden="true">
              →
            </span>
            <Select
              id="side-language"
              ariaLabel={t("popup.targetLanguage")}
              value={targetLanguage}
              options={languageOptions}
              onChange={(next) =>
                void updateConfig((current) => ({
                  sidePanel: {
                    ...current.sidePanel,
                    targetLanguage: next as LangCode,
                  },
                }))
              }
            />
          </>
        )}
        {activeTab === "chat" && messages.length > 0 && (
          <button
            type="button"
            class="side-link-btn side-toolbar-action"
            disabled={working}
            onClick={() => {
              setMessages([]);
              setStatus(undefined);
            }}
          >
            {t("side.clearChat")}
          </button>
        )}
      </div>

      {status && (
        <p role="status" class="ui-status ui-status-error side-status">
          {status}
        </p>
      )}

      {activeTab === "translate" && (
        <section
          id="side-panel-translate"
          role="tabpanel"
          aria-labelledby="side-tab-translate"
          class="side-translate-panel"
        >
          <div class="side-composer-card">
            <textarea
              aria-label={t("side.sourceText")}
              placeholder={t("side.sourceText")}
              value={source}
              onInput={(event) => {
                setSource(event.currentTarget.value);
                replaceOutput();
              }}
              onKeyDown={(event) => {
                if (
                  !event.isComposing &&
                  (event.ctrlKey || event.metaKey) &&
                  event.key === "Enter"
                ) {
                  event.preventDefault();
                  void translate();
                }
              }}
            />
            <div class="side-composer-footer">
              <div class="side-composer-meta">
                <span class="side-shortcut-hint">{t("side.shortcutHint")}</span>
                {(source.length > 0 || output.length > 0) && (
                  <button
                    type="button"
                    class="side-link-btn"
                    disabled={working}
                    onClick={() => {
                      setSource("");
                      replaceOutput();
                    }}
                  >
                    {t("side.clearSource")}
                  </button>
                )}
              </div>
              <Button
                variant="primary"
                class="side-translate-btn"
                disabled={working || !source.trim()}
                onClick={() => void translate()}
              >
                {working ? t("side.translating") : t("side.translateAction")}
              </Button>
            </div>
          </div>

          {output && (
            <div class="side-output-card">
              <div class="side-output-header">
                <span class="side-output-label">{t("side.resultLabel")}</span>
                <button
                  type="button"
                  class={copied ? "side-copy-btn is-copied" : "side-copy-btn"}
                  onClick={() => void copyOutput()}
                >
                  {copied ? t("writing.copied") : t("common.copy")}
                </button>
              </div>
              <div class="side-output" aria-live="polite">
                {output}
              </div>
            </div>
          )}

          <div class="side-history-section">
            <div class="side-section-header">
              <h2>{t("side.history")}</h2>
              {history.length > 0 && (
                <button
                  type="button"
                  class="side-link-btn"
                  onClick={() => {
                    setHistory([]);
                    void saveHistory([]);
                  }}
                >
                  {t("side.clearHistory")}
                </button>
              )}
            </div>
            {history.length > 0 ? (
              <ol class="side-history">
                {history.slice(0, config.sidePanel.historyLimit).map((item) => (
                  <li key={`${item.createdAt}-${item.source}`}>
                    <button
                      type="button"
                      onClick={() => {
                        setSource(item.source);
                        replaceOutput(item.translation);
                      }}
                    >
                      <strong>{item.source}</strong>
                      <span>{item.translation}</span>
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <p class="ui-status side-empty-hint">{t("side.noHistory")}</p>
            )}
          </div>
        </section>
      )}

      {activeTab === "chat" && (
        <section
          id="side-panel-chat"
          role="tabpanel"
          aria-labelledby="side-tab-chat"
          class="side-chat"
        >
          <div
            ref={messagesEndRef}
            class="side-messages"
            aria-live="polite"
          >
            {messages.length === 0 ? (
              <div class="side-chat-empty">
                <div class="side-chat-empty-badge" aria-hidden="true">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                    <path d="M8 9h8" />
                    <path d="M8 13h5" />
                  </svg>
                </div>
                <h3>{t("side.chatEmptyTitle")}</h3>
                <p>{t("side.chatEmptyHint")}</p>
                <div class="side-chat-quick-actions">
                  <button
                    type="button"
                    class="side-quick-pill"
                    disabled={working}
                    onClick={() => void explainSelection()}
                  >
                    {t("side.explainSelection")}
                  </button>
                  <button
                    type="button"
                    class="side-quick-pill"
                    disabled={working}
                    onClick={() => void summarizeSelection()}
                  >
                    {t("side.quickSummarize")}
                  </button>
                </div>
              </div>
            ) : (
              messages.map((message, index) => (
                <div
                  key={`${message.role}-${index}`}
                  class={`side-message message-${message.role}`}
                >
                  {message.content || t("common.loading")}
                </div>
              ))
            )}
          </div>

          <div class="side-chat-composer">
            <textarea
              aria-label={t("side.ask")}
              placeholder={t("side.ask")}
              rows={2}
              value={chatInput}
              onInput={(event) => setChatInput(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (
                  !event.isComposing &&
                  (event.ctrlKey || event.metaKey) &&
                  event.key === "Enter"
                ) {
                  event.preventDefault();
                  void sendChat();
                }
              }}
            />
            <Button
              variant="primary"
              class="side-send-btn"
              disabled={working || !chatInput.trim()}
              onClick={() => void sendChat()}
            >
              {t("side.send")}
            </Button>
          </div>
        </section>
      )}
    </main>
  );
}

function readSourceTabIdFromQuery(): number | undefined {
  try {
    const raw = new URLSearchParams(window.location.search).get("sourceTabId");
    if (!raw) return undefined;
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function isExtensionTabUrl(url: string | undefined): boolean {
  if (!url) return false;
  return (
    url.startsWith("chrome-extension://") ||
    url.startsWith("moz-extension://") ||
    url.startsWith("extension://")
  );
}

function formatErrorMessage(cause: unknown): string {
  if (cause instanceof Error && cause.message.trim()) {
    return cause.message.trim();
  }
  if (typeof cause === "string" && cause.trim()) {
    return cause.trim();
  }
  return t("common.failed");
}

async function resolveTargetBrowserTab(
  selfTabId?: number,
): Promise<{ id?: number; windowId?: number }> {
  const querySourceTabId = readSourceTabIdFromQuery();
  const [activeTab] = await browser.tabs.query({
    active: true,
    currentWindow: true,
  });
  const activeWindowId = activeTab?.windowId;

  if (querySourceTabId !== undefined) {
    return { id: querySourceTabId, windowId: activeWindowId };
  }

  if (
    activeTab?.id !== undefined &&
    activeTab.id !== selfTabId &&
    !isExtensionTabUrl(activeTab.url)
  ) {
    return { id: activeTab.id, windowId: activeWindowId };
  }

  // Fallback when opened as a standalone extension tab (e.g. mobile browsers):
  // pick the most recently accessed non-extension tab in the current window.
  const windowTabs = await browser.tabs.query({ currentWindow: true });
  const candidates = windowTabs.filter(
    (tab) =>
      tab.id !== undefined &&
      tab.id !== selfTabId &&
      !isExtensionTabUrl(tab.url),
  );
  if (candidates.length === 0) {
    return { id: activeTab?.id, windowId: activeWindowId };
  }
  candidates.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
  const best = candidates[0]!;
  return { id: best.id, windowId: best.windowId ?? activeWindowId };
}

async function readSelection(tabId: number): Promise<string> {
  try {
    const response: unknown = await browser.tabs.sendMessage(tabId, {
      type: "getSelectionText",
    });
    return isRecord(response) && typeof response.text === "string"
      ? response.text.trim()
      : "";
  } catch {
    return "";
  }
}

export async function loadHistory(): Promise<TranslationHistoryItem[]> {
  const stored = await browser.storage.local.get(HISTORY_KEY);
  const value = stored[HISTORY_KEY];
  if (!Array.isArray(value)) return [];
  return value.filter(isHistoryItem);
}

export async function saveHistory(
  history: readonly TranslationHistoryItem[],
): Promise<void> {
  await browser.storage.local.set({ [HISTORY_KEY]: [...history] });
}

function isHistoryItem(value: unknown): value is TranslationHistoryItem {
  return (
    isRecord(value) &&
    typeof value.source === "string" &&
    typeof value.translation === "string" &&
    typeof value.from === "string" &&
    typeof value.to === "string" &&
    typeof value.service === "string" &&
    typeof value.createdAt === "number"
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const root = document.getElementById("app");
if (root) render(<SidePanel />, root);
