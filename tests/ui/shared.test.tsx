import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const browserMock = vi.hoisted(() => ({
  runtime: {
    sendMessage: vi.fn(),
  },
  storage: {
    local: {
      get: vi.fn(),
      set: vi.fn(),
    },
    onChanged: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
  },
}));

vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import { DEFAULT_CONFIG } from "../../src/shared/config";
import { Button, Card, Field, Select, Toggle } from "../../src/ui/shared";
import {
  mergeImportedConfig,
  parseImportedConfig,
  serializeConfig,
} from "../../src/ui/shared/config-transfer";
import {
  languageName,
  normalizeUiLocale,
  serviceName,
  setUiLocaleOverride,
  t,
} from "../../src/ui/shared/i18n";
import { serviceFields } from "../../src/ui/shared/service-fields";
import {
  clearCache,
  getCacheCount,
  testServiceConnection,
} from "../../src/ui/shared/runtime";
import { useConfig } from "../../src/ui/shared/use-config";

beforeEach(() => {
  browserMock.runtime.sendMessage.mockReset();
  browserMock.storage.local.get.mockReset();
  browserMock.storage.local.set.mockReset();
  browserMock.storage.onChanged.addListener.mockReset();
  browserMock.storage.onChanged.removeListener.mockReset();
});

afterEach(cleanup);

describe("shared UI primitives", () => {
  it("renders fields and reports Select and Toggle changes", () => {
    const onSelect = vi.fn();
    const onToggle = vi.fn();
    render(
      <Card title="Card">
        <Field label="Choice" htmlFor="choice">
          <Select
            id="choice"
            value="one"
            options={[
              { value: "one", label: "One" },
              { value: "two", label: "Two" },
            ]}
            onChange={onSelect}
          />
        </Field>
        <Toggle checked={false} label="Switch" onChange={onToggle} />
        <Button>Save</Button>
      </Card>,
    );

    fireEvent.change(screen.getByLabelText("Choice"), {
      target: { value: "two" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Switch" }));

    expect(onSelect).toHaveBeenCalledWith("two");
    expect(onToggle).toHaveBeenCalledWith(true);
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });

  it("renders Toggle with explicit label class and preserves control markup when hideLabel is set", () => {
    const onVisibleToggle = vi.fn();
    const onHiddenToggle = vi.fn();
    const { container } = render(
      <div>
        <Toggle
          checked={false}
          label="Visible Switch"
          onChange={onVisibleToggle}
        />
        <Toggle
          checked={true}
          label="Compact Switch"
          hideLabel
          onChange={onHiddenToggle}
        />
      </div>,
    );

    const toggles = container.querySelectorAll("label.ui-toggle");
    expect(toggles).toHaveLength(2);

    const visibleToggle = toggles[0]!;
    expect(visibleToggle.querySelector(".ui-toggle-label")?.textContent).toBe(
      "Visible Switch",
    );
    expect(visibleToggle.querySelector(".ui-toggle-control")).toBeTruthy();
    expect(visibleToggle.querySelector(".ui-toggle-track")).toBeTruthy();

    const compactToggle = toggles[1]!;
    expect(compactToggle.querySelector(".ui-toggle-label")).toBeNull();
    const control = compactToggle.querySelector(".ui-toggle-control");
    expect(control).toBeTruthy();
    expect(control?.classList.contains("ui-toggle-label")).toBe(false);
    expect(control?.querySelector(".ui-toggle-track")).toBeTruthy();

    const compactInput = screen.getByRole("checkbox", {
      name: "Compact Switch",
    }) as HTMLInputElement;
    expect(compactInput.checked).toBe(true);
    fireEvent.click(compactInput);
    expect(onHiddenToggle).toHaveBeenCalledWith(false);
  });
});

describe("i18n", () => {
  it("uses Chinese by default and supports English and placeholders", () => {
    setUiLocaleOverride("auto");
    expect(t("popup.translate")).toBe("翻译");
    expect(t("popup.shortcut", { shortcut: "Alt+A" })).toContain("Alt+A");
    expect(t("popup.translate", {}, "en")).toBe("Translate");
    expect(languageName("zh-CN")).toBe("简体中文");
    expect(serviceName("custom-service")).toBe("custom-service");
  });

  it("supports Traditional Chinese and Japanese locale tables", () => {
    expect(t("popup.translate", {}, "zh-TW")).toBe("翻譯");
    expect(t("popup.translate", {}, "ja")).toBe("翻訳");
    expect(t("app.name", {}, "ja")).toBe("訳 BYOK");
    expect(t("manga.sitesCardSubtitle", {}, "zh-CN")).toContain("434");
    expect(t("manga.sitesCardSubtitle", {}, "en")).toContain("434");
    expect(t("manga.redrawing", {}, "zh-CN")).toBe("重绘中…");
    expect(t("manga.redrawing", {}, "en")).toBe("Redrawing…");
    expect(t("manga.redrawing", {}, "zh-TW")).toBe("重繪中…");
    expect(t("manga.redrawing", {}, "ja")).toBe("再描画中…");
    expect(t("glossary.importFile", {}, "zh-CN")).toBe("导入术语表");
    expect(t("glossary.importFile", {}, "en")).toBe("Import glossary");
    expect(t("glossary.importFile", {}, "zh-TW")).toBe("匯入術語表");
    expect(t("glossary.importFile", {}, "ja")).toBe("用語集をインポート");
    expect(t("configTransfer.v1TermsOnlySummary", { count: 3 }, "zh-CN")).toBe(
      "已导入沉浸式翻译术语库（3 条术语）",
    );
    expect(t("configTransfer.v1TermsOnlySummary", { count: 3 }, "en")).toBe(
      "Imported Immersive Translate glossary (3 terms)",
    );
    expect(t("configTransfer.v1TermsOnlySummary", { count: 3 }, "zh-TW")).toBe(
      "已匯入沉浸式翻譯術語庫（3 條術語）",
    );
    expect(t("configTransfer.v1TermsOnlySummary", { count: 3 }, "ja")).toBe(
      "Immersive Translate 用語集をインポートしました（3 件）",
    );
    expect(normalizeUiLocale("zh-HK")).toBe("zh-TW");
    expect(normalizeUiLocale("ja-JP")).toBe("ja");
    expect(normalizeUiLocale("fr-FR")).toBe("en");
  });
});

describe("service field descriptors", () => {
  it("drives AI and custom HTTP credential forms", () => {
    expect(
      serviceFields("openai-compatible").map(({ name }) => name),
    ).toContain("model");
    expect(serviceFields("custom-http").map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "headers",
        "requestBodyTemplate",
        "responseJsonPath",
      ]),
    );
    expect(serviceFields("google").map(({ name }) => name)).not.toContain(
      "apiKey",
    );
  });
});

describe("configuration transfer", () => {
  it("redacts API keys and validates imported JSON", () => {
    const config = {
      ...DEFAULT_CONFIG,
      services: {
        ...DEFAULT_CONFIG.services,
        "openai-compatible": {
          ...DEFAULT_CONFIG.services["openai-compatible"]!,
          apiKey: "secret",
        },
      },
    };

    expect(serializeConfig(config, true)).not.toContain("secret");
    expect(serializeConfig(config, false)).toContain("secret");
    const unsafeConfig = structuredClone(config);
    const unsafeServices = unsafeConfig.services as unknown as Record<
      string,
      Record<string, unknown>
    >;
    Object.assign(unsafeServices["openai-compatible"]!, {
      accessToken: "oauth-access-secret",
      refresh_token: "oauth-refresh-secret",
    });
    expect(serializeConfig(unsafeConfig, false)).not.toContain("oauth-");
    expect(() => parseImportedConfig("not json")).toThrow();
    expect(() => parseImportedConfig('{"unknown":"only"}')).toThrow();
    const parsed = parseImportedConfig(JSON.stringify(config));
    expect(parsed.sourceFormat).toBe("v2");
    const redacted = serializeConfig(config, true);
    const merged = mergeImportedConfig(config, parseImportedConfig(redacted));
    expect(merged.services?.["openai-compatible"]?.apiKey).toBe("secret");
  });
});

describe("temporary runtime adapter", () => {
  it("validates service-test and cache responses", async () => {
    browserMock.runtime.sendMessage
      .mockResolvedValueOnce({ ok: true, latencyMs: 9, sample: "你好" })
      .mockResolvedValueOnce({ count: 12 })
      .mockResolvedValueOnce({ cleared: 12 });

    await expect(
      testServiceConnection("google", { kind: "google" }),
    ).resolves.toEqual({ ok: true, latencyMs: 9, sample: "你好" });
    await expect(getCacheCount()).resolves.toBe(12);
    await expect(clearCache()).resolves.toBe(12);
    expect(browserMock.runtime.sendMessage).toHaveBeenNthCalledWith(1, {
      type: "testService",
      serviceId: "google",
      config: { kind: "google" },
    });
  });

  it("rejects malformed responses", async () => {
    browserMock.runtime.sendMessage.mockResolvedValue({ count: -1 });
    await expect(getCacheCount()).resolves.toBeUndefined();
  });
});

describe("useConfig", () => {
  it("loads, saves, and unsubscribes from storage", async () => {
    let stored = structuredClone(DEFAULT_CONFIG);
    browserMock.storage.local.get.mockImplementation(async () => ({
      config: stored,
    }));
    browserMock.storage.local.set.mockImplementation(async (value) => {
      stored = value.config;
    });

    function Harness(): preact.JSX.Element {
      const { config, updateConfig } = useConfig();
      return config ? (
        <button
          type="button"
          onClick={() => void updateConfig({ targetLanguage: "ja" })}
        >
          {config.targetLanguage}
        </button>
      ) : (
        <span>loading</span>
      );
    }

    const view = render(<Harness />);
    const button = await screen.findByRole("button", { name: "zh-CN" });
    fireEvent.click(button);

    await waitFor(() => expect(stored.targetLanguage).toBe("ja"));
    expect(screen.getByRole("button", { name: "ja" })).toBeTruthy();
    expect(browserMock.storage.onChanged.addListener).toHaveBeenCalledOnce();

    view.unmount();
    expect(browserMock.storage.onChanged.removeListener).toHaveBeenCalledOnce();
  });
});
