import { describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("webextension-polyfill", () => ({ default: { storage: { local: storage } } }));

import {
  CONFIG_VERSION,
  configSchema,
  DEFAULT_CONFIG,
  loadConfig,
  migrateConfig,
  saveConfig,
  serviceConfigSchema,
} from "../../src/shared/config";
import {
  mergeImportedConfig,
  parseImportedConfig,
  serializeConfig,
} from "../../src/ui/shared/config-transfer";

describe("configuration imports", () => {
  it.each([
    '{"services":{"google":{"enabled":true}}}',
    '{"services":{"google":{"kind":"google","enabled":true}}}',
  ])("preserves unmentioned providers through save and reload of %s", async (raw) => {
    const current = structuredClone(DEFAULT_CONFIG);
    current.services.google = { kind: "google", enabled: false, timeoutMs: 9000 };
    current.services["openai-compatible"].apiKey = "test-openai-key";
    current.services.custom = { kind: "claude", apiKey: "test-custom-key" };
    let stored = { config: current };
    storage.get.mockImplementation(async () => structuredClone(stored));
    storage.set.mockImplementation(async (next) => { stored = structuredClone(next); });

    const imported = parseImportedConfig(raw);
    expect(Object.keys(imported.patch.services ?? {})).toEqual(["google"]);
    await saveConfig(mergeImportedConfig(current, imported));
    const reloaded = await loadConfig();
    expect(reloaded.services["openai-compatible"].apiKey).toBe("test-openai-key");
    expect(reloaded.services.custom).toEqual(current.services.custom);
    expect(reloaded.services.google).toMatchObject({ enabled: true, timeoutMs: 9000 });
  });

  it("patches only valid supplied settings, with or without a version", () => {
    const current = structuredClone(DEFAULT_CONFIG);
    current.theme = "paper";
    current.globalCustomCss = ".imt-target { opacity: 0.9; }";
    current.glossaries = [{ k: "gap", v: "间距" }];
    current.services.custom = { kind: "openai-compatible", enabled: true };
    for (const metadata of [{}, { version: CONFIG_VERSION }]) {
      const parse = (translationGap: string) =>
        parseImportedConfig(JSON.stringify({ ...metadata, translationGap }));
      const patch = mergeImportedConfig(current, parse("6px"));
      expect(patch).toStrictEqual({ translationGap: "6px" });
      expect({ ...current, ...patch }).toEqual({ ...current, translationGap: "6px" });
      expect(() => parse("-1em")).toThrow();
    }
    const mixed = parseImportedConfig('{"theme":"marker","translationGap":"9999px"}');
    expect(mixed.patch).toStrictEqual({ theme: "marker" });
  });

  it("restores both custom and omitted default gaps from complete v2 backups", () => {
    const current = { ...DEFAULT_CONFIG, translationGap: "9px" };
    for (const translationGap of [undefined, 0, "0.8rem"]) {
      const backup = serializeConfig({ ...DEFAULT_CONFIG, translationGap }, true);
      const patch = mergeImportedConfig(current, parseImportedConfig(backup));
      expect({ ...current, ...patch }.translationGap).toBe(translationGap);
    }
  });
});

describe("configuration migration", () => {
  it("accepts non-negative translation gaps and drops invalid gaps without losing other settings", () => {
    for (const gap of [
      0, 6, "0", "0px", "6px", "0.45em", ".8rem", "0.8rem",
      64, "64", "64px", "4em", "4rem", "4REM",
    ]) {
      expect(configSchema.parse({ translationGap: gap }).translationGap).toBe(gap);
    }
    for (const gap of [
      -1, Infinity, NaN, "", "-1px", "6 px", "auto", "10%", "var(--gap)",
      64.01, "64.01", "64.01px", "4.01em", "4.01rem", "9999px", "9999rem", 1e24, "1e24",
      "calc(1em + 2px)", "6px; color: red", "url(https://example.org)", {},
    ]) {
      const raw = { translationGap: gap, translationLineHeight: 1.8 };
      expect(configSchema.safeParse(raw).success).toBe(false);
      const recovered = migrateConfig(raw);
      expect(recovered.translationGap).toBeUndefined();
      expect(recovered.translationLineHeight).toBe(1.8);
    }
  });

  it("defaults old or invalid manga thread settings to auto without changing concurrency", () => {
    for (const cpuThreads of [undefined, 3, "4", -1, null]) {
      const config = migrateConfig({
        version: CONFIG_VERSION,
        manga: { concurrency: 7, cpuThreads },
      });
      expect(config.manga).toMatchObject({ cpuThreads: 0, concurrency: 7 });
    }
  });

  it("applies and validates Big-3 reasoningEffort options", () => {
    expect(
      serviceConfigSchema.parse({
        kind: "openai-compatible",
        reasoningEffort: "medium",
      }),
    ).toMatchObject({
      kind: "openai-compatible",
      reasoningEffort: "medium",
    });
    expect(
      serviceConfigSchema.parse({
        kind: "gemini",
        reasoningEffort: "minimal",
      }),
    ).toMatchObject({
      kind: "gemini",
      reasoningEffort: "minimal",
    });
    expect(() =>
      serviceConfigSchema.parse({
        kind: "openai-compatible",
        reasoningEffort: "invalid-tier",
      }),
    ).toThrow();
  });

  it("upgrades legacy phase-one UI fields without losing service settings", () => {
    const migrated = migrateConfig({
      ...DEFAULT_CONFIG,
      version: 1,
      services: {
        google: { kind: "google", enabled: true },
        custom: {
          kind: "custom-http",
          enabled: true,
          baseUrl: "https://example.com/translate",
        },
      },
      shortcuts: {
        "toggle-translate": "Alt+Q",
        "toggle-whole-page": "Alt+E",
      },
      subtitle: {
        youtube: false,
        style: {
          mode: "translation",
          fontSize: 28,
          color: "#112233",
          background: "#010203",
          position: "top",
        },
      },
      pdf: { autoOpenOnline: true, translationMode: "translation" },
      globalCss: ".imt-target { color: red; }",
    });

    expect(migrated.version).toBe(CONFIG_VERSION);
    expect(migrated.services.custom).toMatchObject({
      kind: "custom-http",
      enabled: true,
    });
    expect(migrated.services.gemini).toMatchObject({
      kind: "gemini",
      enabled: false,
    });
    expect(migrated.services.chatgpt).toBeUndefined();
    expect(migrated.shortcuts.toggleTranslatePage).toBe("Alt+Q");
    expect(migrated.subtitle).toMatchObject({
      youtube: false,
      mode: "translation-only",
      fontSize: 28,
      sourceColor: "#112233",
      translationColor: "#112233",
      backgroundColor: "#010203",
      position: "top",
    });
    expect(migrated.pdf).toMatchObject({
      interceptLinks: true,
      mode: "translation",
    });
    expect(migrated.globalCustomCss).toContain("color: red");
  });

  it("strips legacy ChatGPT OAuth service and falls back to google during migration", () => {
    const migrated = migrateConfig({
      ...DEFAULT_CONFIG,
      version: 2,
      service: "chatgpt",
      services: {
        ...DEFAULT_CONFIG.services,
        chatgpt: { kind: "chatgpt", enabled: true, model: "gpt-5.5" },
      },
    });

    expect(migrated.service).toBe("google");
    expect(migrated.services.chatgpt).toBeUndefined();
    expect(migrated.manga.enabled).toBe(true);
    expect(migrated.manga.concurrency).toBe(10);
    expect(migrated.promptPreset).toBe("auto");
  });

  it("defaults promptPreset to auto for legacy configs and persists explicit presets", () => {
    const legacy = { ...DEFAULT_CONFIG } as Record<string, unknown>;
    delete legacy.promptPreset;
    expect(migrateConfig(legacy).promptPreset).toBe("auto");
    expect(migrateConfig({ ...DEFAULT_CONFIG, promptPreset: "tech" }).promptPreset).toBe(
      "tech",
    );
  });

  it("removes deprecated free bing service and migrates active pointers to google", () => {
    const migrated = migrateConfig({
      ...DEFAULT_CONFIG,
      service: "bing",
      sidePanel: { service: "bing" },
      aiWriting: { service: "bing" },
      services: {
        ...DEFAULT_CONFIG.services,
        bing: { kind: "bing", enabled: true },
        "openai-compatible": {
          kind: "openai-compatible",
          enabled: true,
          fallbackService: "bing",
        },
      },
      userRules: [{ matches: ["example.com"], service: "bing" }],
    });

    expect(migrated.services.bing).toBeUndefined();
    expect(migrated.service).toBe("google");
    expect(migrated.sidePanel.service).toBe("google");
    expect(migrated.aiWriting.service).toBe("google");
    expect(migrated.services["openai-compatible"]?.fallbackService).toBe("google");
    expect(migrated.userRules[0]?.service).toBe("google");

    // When google is disabled and another provider is enabled, migrate bing to the enabled provider
    const migratedToClaude = migrateConfig({
      ...DEFAULT_CONFIG,
      service: "bing",
      services: {
        ...DEFAULT_CONFIG.services,
        google: { kind: "google", enabled: false },
        bing: { kind: "bing", enabled: true },
        claude: { kind: "claude", enabled: true, apiKey: "sk-ant-test" },
      },
    });
    expect(migratedToClaude.services.bing).toBeUndefined();
    expect(migratedToClaude.service).toBe("claude");
  });
});
